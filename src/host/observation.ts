/**
 * INT-206 Observation: DSH session discovery → rules/LLM proposal → unified
 * Task v3 ledger. Read-only over session logs; only the ledger is written via
 * TaskCenterService.store (the single serialized ledger writer).
 *
 * Two sources are supported: v4 JSONL logs (`.zstd` or plain) and the DSH
 * SQLite v3 segment store (application_id 0x44535043, user_version 3).
 */
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { zstdDecompressSync } from "node:zlib";

import type { TaskV3 } from "../shared/task-v3.js";
import { applyAgentProposal } from "../shared/task-domain.js";
import type { TaskCenterService } from "./task-center.js";

export interface ObservedUserMessage { text: string; seq: number; time: number }
export interface ObservedTodo { text: string; done: boolean }
export interface ObservedSession {
  id: string;
  source: "v4" | "sqlite";
  file?: string;
  sigKey: string;
  lastSeq: number;
  lastActivityAt: number;
  title?: string;
  cwd?: string;
  workspaceId: string;
  userMessages: ObservedUserMessage[];
  todos: ObservedTodo[];
  eventCount: number;
}
export interface ObservationProposal {
  title?: string;
  description?: string;
  goal?: Record<string, unknown>;
  progress?: number | null;
  keyFacts?: Array<Record<string, unknown>>;
  nextSteps?: string[];
  artifacts?: Array<Record<string, unknown>>;
  issues?: Array<Record<string, unknown>>;
  evidence?: Array<Record<string, unknown>>;
  subtasks?: Array<Record<string, unknown>>;
  attention?: string | null;
  review?: Record<string, unknown> | null;
}
export interface ObservationScanOptions {
  dshHome: string;
  mode?: "incremental" | "full";
  signal?: AbortSignal;
  aiEnabled?: boolean | (() => boolean);
  maxAiCalls?: number | (() => number);
  llm?: (session: ObservedSession) => Promise<ObservationProposal | undefined | null> | ObservationProposal | undefined | null;
  now?: () => number;
}
export interface ObservationScanReport {
  state: "done" | "cancelled" | "error";
  mode: "incremental" | "full";
  total: number; processed: number; created: number; updated: number; skipped: number;
  aiCalls: number; aiFallbacks: number; aiBudgetSkipped: number;
  recovered: boolean;
  errors: string[];
}

const isRecord = (v: unknown): v is Record<string, any> => typeof v === "object" && v !== null && !Array.isArray(v);
const sha = (value: string | Buffer): string => createHash("sha256").update(value).digest("hex");
const textOf = (content: unknown): string => {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content.map((part) => typeof part === "string" ? part : isRecord(part) && typeof part.text === "string" ? part.text : "")
      .filter(Boolean).join("\n").trim();
  }
  return "";
};
export const redactSecrets = (text: string): string => text
  .replace(/\b(?:sk-[A-Za-z0-9_-]{8,}|gh[pousr]_[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]{10,})\b/g, "[REDACTED]")
  .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, "$1[REDACTED]")
  .replace(/((?:token|password|secret|api[_-]?key)\s*[=:]\s*)[^\s,;]+/gi, "$1[REDACTED]");

interface WorkspaceIndex { bySession: Map<string, string>; byPath: Array<{ path: string; id: string }> }
function readWorkspaceIndex(dshHome: string): WorkspaceIndex {
  const index: WorkspaceIndex = { bySession: new Map(), byPath: [] };
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(dshHome, "storages", "workspace.json"), "utf8"));
    const table = isRecord(raw?.tables?.workspaces) ? raw.tables.workspaces : {};
    const ids = Array.isArray(raw?.global?.workspaceIds) ? raw.global.workspaceIds : Object.keys(table);
    for (const id of ids) {
      const entry = isRecord(table[id]) ? table[id] : undefined;
      if (entry === undefined || typeof entry.path !== "string") continue;
      if (Array.isArray(entry.sessionIds)) for (const sid of entry.sessionIds) if (typeof sid === "string") index.bySession.set(sid, String(id));
      index.byPath.push({ id: String(id), path: entry.path });
    }
  } catch { /* no registry: sessions still get "unassigned" */ }
  index.byPath.sort((a, b) => b.path.length - a.path.length);
  return index;
}

function chooseWorkspace(index: WorkspaceIndex, id: string, cwd?: string): string {
  const known = index.bySession.get(id);
  if (known !== undefined) return known;
  if (typeof cwd === "string") {
    for (const entry of index.byPath) {
      if (cwd === entry.path || cwd.startsWith(entry.path.endsWith("/") ? entry.path : entry.path + "/")) return entry.id;
    }
  }
  return "unassigned";
}

function collectEvents(id: string, rawEvents: any[], source: "v4" | "sqlite", file: string, sigKey: string, index: WorkspaceIndex, header?: Record<string, any>): ObservedSession {
  let title: string | undefined = typeof header?.title === "string" ? header.title : undefined;
  const users: ObservedUserMessage[] = [];
  const todos: ObservedTodo[] = [];
  let lastSeq = 0, lastActivityAt = 0;
  for (const event of rawEvents) {
    if (!isRecord(event) || typeof event.type !== "string") continue;
    const seq = Number(event.seq) || 0;
    const time = Number(event.time) || 0;
    lastSeq = Math.max(lastSeq, seq); lastActivityAt = Math.max(lastActivityAt, time);
    const data = isRecord(event.data) ? event.data : {};
    if (event.type === "session/title" && typeof data.title === "string") title = data.title;
    if (event.type === "user/message") {
      const text = textOf(data.content ?? data.text) || (typeof data.message === "string" ? data.message : "");
      if (text.trim()) users.push({ text: text.trim(), seq, time });
    }
    if (event.type === "todo/write" && Array.isArray(data.todos)) {
      for (const todo of data.todos) {
        if (!isRecord(todo)) continue;
        const text = typeof todo.content === "string" ? todo.content : typeof todo.text === "string" ? todo.text : "";
        if (!text.trim()) continue;
        todos.push({ text: text.trim(), done: todo.done === true || todo.status === "completed" || todo.status === "done" });
      }
    }
  }
  const cwd = typeof header?.cwd === "string" ? header.cwd : undefined;
  return {
    id, source, file, sigKey, lastSeq, lastActivityAt: lastActivityAt || Number(header?.createdAt) || 0,
    title, cwd, workspaceId: chooseWorkspace(index, id, cwd), userMessages: users, todos, eventCount: rawEvents.length,
  };
}

function readV4File(file: string, index: WorkspaceIndex): ObservedSession | undefined {
  const bytes = fs.readFileSync(file);
  const text = file.endsWith(".zstd") ? zstdDecompressSync(bytes).toString("utf8") : bytes.toString("utf8");
  const events: any[] = [];
  let header: Record<string, any> | undefined;
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    let event: any;
    try { event = JSON.parse(line); } catch { continue; }
    events.push(event);
    if (event?.type === "session") header = isRecord(event.data) ? event.data : event;
  }
  const id = typeof header?.id === "string" && header.id.length > 0 ? header.id : path.basename(path.dirname(file));
  return collectEvents(id, events, "v4", file, "v4:" + sha(bytes), index, header);
}

function readSqliteFile(file: string, index: WorkspaceIndex): ObservedSession[] {
  let db: any;
  try {
    const sqlite = (process as any).getBuiltinModule("node:sqlite") as { DatabaseSync: new (...args: any[]) => any };
    db = new sqlite.DatabaseSync(file, { readOnly: true });
    db.exec("PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=250;");
    if (db.prepare("PRAGMA application_id").get().application_id !== 0x44535043 ||
        db.prepare("PRAGMA user_version").get().user_version !== 3) return [];
    const rows = db.prepare("SELECT session_id, header FROM sessions").all();
    const out: ObservedSession[] = [];
    for (const row of rows) {
      try {
        const id = String(row.session_id);
        const header = JSON.parse(String(row.header));
        if (header.id !== id || header.version !== 4) continue;
        const stored = db.prepare("SELECT seq, type, time, codec, data FROM session_events WHERE session_id=? ORDER BY seq").all(id);
        const events: any[] = [];
        for (const item of stored) {
          let text: string;
          if (item.codec === 0 && typeof item.data === "string") text = item.data;
          else if (item.codec === 1 && item.data != null) text = zstdDecompressSync(Buffer.from(item.data)).toString("utf8");
          else continue;
          let data: unknown;
          try { data = JSON.parse(text); } catch { continue; }
          events.push({ seq: item.seq, type: item.type, time: item.time, data });
        }
        const sig = "sqlite:" + sha(JSON.stringify([row.header, events.length, events.at(-1)?.seq ?? 0, events.at(-1)?.time ?? 0]));
        out.push(collectEvents(id, events, "sqlite", file, sig, index, header));
      } catch { /* one bad SQLite row must not hide other sessions */ }
    }
    return out;
  } catch { return []; }
  finally { try { db?.close(); } catch { /* ignore */ } }
}

function walkFiles(directory: string, out: string[] = []): string[] {
  let entries: fs.Dirent[];
  try { entries = fs.readdirSync(directory, { withFileTypes: true }); } catch { return out; }
  for (const entry of entries) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) walkFiles(full, out);
    else if (entry.isFile() && (entry.name === "sessions.sqlite" || entry.name === "session.v4.jsonl" || entry.name === "session.v4.jsonl.zstd")) out.push(full);
  }
  return out;
}

/** Discover sessions from both DSH source formats. Dedupe by id, SQLite wins. */
export function discoverSessionSources(dshHome: string): { sessions: ObservedSession[]; issues: string[] } {
  const index = readWorkspaceIndex(dshHome);
  const map = new Map<string, ObservedSession>();
  const issues: string[] = [];
  for (const file of walkFiles(path.join(dshHome, "sessions"))) {
    try {
      if (file.endsWith("sessions.sqlite")) {
        for (const session of readSqliteFile(file, index)) map.set(session.id, session);
      } else {
        const session = readV4File(file, index);
        if (session !== undefined && !map.has(session.id)) map.set(session.id, session);
      }
    } catch { issues.push("unreadable-session-source"); }
  }
  return { sessions: [...map.values()].sort((a, b) => a.id.localeCompare(b.id)), issues };
}

/** Legacy dsh-taskboard execution sessions are not auto-created (INT-101 rule). */
export function readLegacyTaskboardExecutionSessions(dshHome: string): Set<string> {
  const out = new Set<string>();
  try {
    const doc = JSON.parse(fs.readFileSync(path.join(dshHome, "dsh-taskboard.json"), "utf8"));
    if (doc?.schemaVersion !== 1 || !Array.isArray(doc.tasks)) return out;
    for (const task of doc.tasks) {
      if (!isRecord(task)) continue;
      if (typeof task.claimedBy === "string" && task.claimedBy) out.add(task.claimedBy);
      if (Array.isArray(task.executions)) for (const e of task.executions) if (isRecord(e) && typeof e.sessionId === "string") out.add(e.sessionId);
      for (const key of ["reuseSessionId", "autoReuseSessionId"]) {
        const id = task.execution?.[key];
        if (typeof id === "string" && id) out.add(id);
      }
    }
  } catch { /* no legacy ledger */ }
  return out;
}

function taskReferencesSession(task: TaskV3, id: string): boolean {
  if (task.primarySessionId === id || task.claimedBy === id) return true;
  if (Array.isArray(task.sessions) && task.sessions.some((entry) => entry?.id === id)) return true;
  if (Array.isArray(task.executions) && task.executions.some((e: any) => e?.sessionId === id)) return true;
  const execution = task.execution as Record<string, unknown> | undefined;
  return execution?.reuseSessionId === id || execution?.autoReuseSessionId === id;
}

const PROPOSAL_FIELDS = ["title", "description", "goal", "progress", "keyFacts", "nextSteps", "artifacts", "issues", "evidence", "subtasks", "attention", "review"] as const;
function pickProposal(value: unknown): ObservationProposal {
  if (!isRecord(value)) return {};
  const out: Record<string, unknown> = {};
  for (const field of PROPOSAL_FIELDS) if (value[field] !== undefined) out[field] = value[field];
  return out as ObservationProposal;
}

export function rulesProposal(session: ObservedSession): ObservationProposal | undefined {
  const first = session.userMessages[0];
  const rawTitle = (session.title ?? first?.text?.split("\n")[0] ?? "").trim();
  if (!first && rawTitle.length === 0) return undefined;
  const title = redactSecrets(rawTitle || "未命名会话").slice(0, 80);
  const description = redactSecrets(session.userMessages.map((message) => message.text).join("\n\n")).slice(0, 8000);
  const pending = session.todos.filter((todo) => !todo.done).map((todo) => redactSecrets(todo.text));
  const done = session.todos.filter((todo) => todo.done).length;
  const progress = session.todos.length > 0 ? Math.round((done / session.todos.length) * 100) : 0;
  return {
    title,
    description,
    goal: { text: title, status: "active", source: "session" },
    progress,
    nextSteps: pending,
    subtasks: session.todos.map((todo, index) => ({
      id: `obs-sub-${index}`, text: redactSecrets(todo.text), done: todo.done, sessionId: session.id, source: "session",
    })),
    keyFacts: session.userMessages.slice(0, 3).map((message, index) => ({
      id: `obs-fact-${index}`, text: redactSecrets(message.text).slice(0, 500), kind: "user", sessionId: session.id, seq: message.seq,
    })),
    evidence: session.userMessages.slice(0, 5).map((message, index) => ({
      id: `obs-ev-${index}`, kind: "user", text: redactSecrets(message.text).slice(0, 1000),
      quote: redactSecrets(message.text).slice(0, 500), seq: message.seq, time: message.time, sessionId: session.id,
    })),
    issues: [], artifacts: [],
    attention: pending.length > 0 ? "review" : null,
  };
}

function stableObservationTaskId(sessionId: string): string {
  return `t_obs_${createHash("sha1").update("session:" + sessionId).digest("hex").slice(0, 10)}`;
}

function newObservationTask(session: ObservedSession, proposal: ObservationProposal, now: number): TaskV3 {
  const base: TaskV3 = {
    schemaVersion: 3, id: stableObservationTaskId(session.id),
    title: String(proposal.title ?? session.title ?? "Observed session").slice(0, 200),
    description: String(proposal.description ?? ""), prompt: "",
    workspaceId: session.workspaceId || "unassigned", status: "backlog", blocked: false,
    priority: "P2", tags: [], origin: "session", lockedFields: [], comments: [], executions: [],
    version: 1, createdAt: now, updatedAt: now, createdBy: { kind: "system" }, updatedBy: { kind: "system" },
    primarySessionId: session.id, sessions: [{ id: session.id, title: session.title ?? String(proposal.title ?? ""), seqEnd: session.lastSeq }],
  };
  const target = base as unknown as Record<string, unknown>;
  for (const field of PROPOSAL_FIELDS) if (proposal[field] !== undefined) target[field] = structuredClone(proposal[field]);
  return base;
}

function ensureObservation(draft: any): any {
  if (!isRecord(draft.observation)) draft.observation = {};
  const observation = draft.observation;
  if (!isRecord(observation.cache)) observation.cache = {};
  return observation;
}

const countKeys = ["processed", "created", "updated", "skipped", "aiCalls", "aiFallbacks", "aiBudgetSkipped"] as const;

export async function runObservationScan(service: TaskCenterService, options: ObservationScanOptions): Promise<ObservationScanReport> {
  await service.ready();
  const now = options.now ?? (() => Date.now());
  const mode = options.mode === "full" ? "full" : "incremental";
  const before = service.snapshot() as any;
  const recovered = before.observation?.scan?.state === "running";
  const started = now();

  let discovery: { sessions: ObservedSession[]; issues: string[] };
  try { discovery = discoverSessionSources(options.dshHome); }
  catch { discovery = { sessions: [], issues: ["discovery-failed"] }; }
  const excluded = readLegacyTaskboardExecutionSessions(options.dshHome);
  const report: ObservationScanReport = {
    state: "done", mode, total: discovery.sessions.length, processed: 0, created: 0, updated: 0, skipped: 0,
    aiCalls: 0, aiFallbacks: 0, aiBudgetSkipped: 0, recovered, errors: [...discovery.issues],
  };

  await service.store.mutate("observation.scan.start", (draft) => {
    const obs = ensureObservation(draft);
    obs.scan = {
      state: "running", mode, startedAt: started, total: report.total, processed: 0, created: 0, updated: 0,
      skipped: 0, aiCalls: 0, aiFallbacks: 0, aiBudgetSkipped: 0, errors: [...report.errors], recovered,
    };
    if (!isRecord(obs.ai)) obs.ai = { calls: 0 };
  });

  const snapshotProgress = async (): Promise<void> => {
    await service.store.mutate("observation.scan.progress", (draft) => {
      const scan = ensureObservation(draft).scan;
      if (isRecord(scan)) Object.assign(scan, Object.fromEntries(countKeys.map((key) => [key, report[key]])));
    });
  };

  let aborted = Boolean(options.signal?.aborted);
  try {
    for (const session of discovery.sessions) {
      if (aborted) break;
      const cache = (service.snapshot() as any).observation?.cache?.[session.id];
      if (mode !== "full" && cache?.sigKey === session.sigKey) {
        report.skipped += 1; report.processed += 1;
        await snapshotProgress();
        continue;
      }
      if (session.userMessages.length === 0 && !session.title) { report.skipped += 1; report.processed += 1; continue; }

      const rules = rulesProposal(session) ?? {};
      let proposal = rules;
      const aiEnabled = typeof options.aiEnabled === "function"
        ? options.aiEnabled() : (options.aiEnabled ?? Boolean(options.llm));
      if (aiEnabled) {
        const aiBudget = typeof options.maxAiCalls === "function" ? options.maxAiCalls() : (options.maxAiCalls ?? 20);
        if (typeof options.llm !== "function") report.aiFallbacks += 1;
        else if (report.aiCalls >= aiBudget) report.aiBudgetSkipped += 1;
        else {
          report.aiCalls += 1;
          try {
            const result = await options.llm(session);
            if (isRecord(result)) proposal = { ...rules, ...pickProposal(result) };
            else report.aiFallbacks += 1;
          } catch { report.aiFallbacks += 1; }
        }
      }
      if (options.signal?.aborted) { aborted = true; break; }

      const outcome = await applyObservation(service, session, proposal, { now, excluded: excluded.has(session.id) });
      report.processed += 1;
      if (outcome.status === "created") report.created += 1;
      else if (outcome.status === "updated") report.updated += 1;
      else report.skipped += 1;
      await snapshotProgress();
    }
  } catch (error) {
    report.state = "error";
    report.errors.push(error instanceof Error ? error.message : String(error));
  }
  if (report.state === "done" && (aborted || options.signal?.aborted)) report.state = "cancelled";

  await service.store.mutate("observation.scan.finish", (draft) => {
    const obs = ensureObservation(draft);
    obs.scan = {
      ...(isRecord(obs.scan) ? obs.scan : {}), state: report.state, mode, finishedAt: now(), total: report.total,
      processed: report.processed, created: report.created, updated: report.updated, skipped: report.skipped,
      aiCalls: report.aiCalls, aiFallbacks: report.aiFallbacks, aiBudgetSkipped: report.aiBudgetSkipped,
      errors: [...report.errors], recovered,
    };
    obs.ai = { ...(isRecord(obs.ai) ? obs.ai : {}), calls: (Number(obs.ai?.calls) || 0) + report.aiCalls };
  });
  return report;
}

interface ObservationOutcome { status: "created" | "updated" | "unchanged" | "skipped"; taskId?: string; reason?: string; skippedLocked?: string[] }

async function applyObservation(
  service: TaskCenterService, session: ObservedSession, proposal: ObservationProposal,
  context: { now: () => number; excluded: boolean },
): Promise<ObservationOutcome> {
  const outcome = await service.store.mutate("observation.apply", (draft: any) => {
    const observation = ensureObservation(draft);
    observation.cache[session.id] = { sigKey: session.sigKey, lastSeq: session.lastSeq, lastActivityAt: session.lastActivityAt };
    const index = draft.tasks.findIndex((task: TaskV3) => task.trashedAt === undefined && taskReferencesSession(task, session.id));
    if (index >= 0) {
      const original = draft.tasks[index] as TaskV3;
      const patch: Record<string, unknown> = pickProposal(proposal) as Record<string, unknown>;
      if (original.primarySessionId === undefined) patch.primarySessionId = session.id;
      const known = Array.isArray(original.sessions) ? original.sessions : [];
      if (!known.some((entry) => entry.id === session.id)) {
        patch.sessions = [...known, { id: session.id, title: session.title ?? String(proposal.title ?? ""), seqEnd: session.lastSeq }];
      }
      const result = applyAgentProposal(original, patch, { actor: "agent", now: context.now() });
      if (result.skippedLocked.length === 0 && result.task === original) return { status: "unchanged", taskId: original.id };
      draft.tasks[index] = result.task;
      return { status: "updated", taskId: original.id, skippedLocked: result.skippedLocked };
    }
    if (context.excluded) return { status: "skipped", reason: "taskboard-execution-session" };
    if (!proposal.title && !session.title) return { status: "skipped", reason: "no-proposal" };
    let task = newObservationTask(session, proposal, context.now());
    let suffix = 1;
    while (draft.tasks.some((candidate: TaskV3) => candidate.id === task.id)) {
      task = { ...task, id: `${stableObservationTaskId(session.id)}-${suffix++}` };
    }
    draft.tasks.push(task);
    return { status: "created", taskId: task.id };
  });
  return outcome.result as ObservationOutcome;
}

/** Read the latest observation/scan state from the ledger (no writes). */
export function observationState(service: TaskCenterService): Record<string, unknown> | undefined {
  const ledger = service.snapshot() as any;
  return isRecord(ledger.observation?.scan) ? ledger.observation.scan : undefined;
}

export interface ObservationRunner {
  start(mode?: "incremental" | "full"): Promise<ObservationScanReport>;
  cancel(): boolean;
  readonly running: boolean;
}

/** Wire the scanner to a TaskCenterService; one scan at a time, cancel via AbortSignal. */
export function createObservationRunner(
  service: TaskCenterService,
  options: Omit<ObservationScanOptions, "mode" | "signal">,
): ObservationRunner {
  let current: { controller: AbortController; promise: Promise<ObservationScanReport> } | undefined;
  const runner: ObservationRunner = {
    get running() { return current !== undefined; },
    start(mode = "incremental") {
      if (current !== undefined) return Promise.reject(new Error("observation scan already running"));
      const controller = new AbortController();
      const promise = runObservationScan(service, { ...options, mode, signal: controller.signal })
        .finally(() => { if (current?.controller === controller) current = undefined; });
      current = { controller, promise };
      return promise;
    },
    cancel() {
      if (current === undefined) return false;
      current.controller.abort();
      return true;
    },
  };
  return runner;
}
