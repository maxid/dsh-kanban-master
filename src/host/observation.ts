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
import { isDeepStrictEqual } from "node:util";
import { zstdDecompressSync } from "node:zlib";

import type { TaskV3 } from "../shared/task-v3.js";
import type { TaskLedgerV3 } from "../shared/ledger-v3.js";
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
  workspaceId?: string;
  mode?: "incremental" | "full";
  signal?: AbortSignal;
  aiEnabled?: boolean | (() => boolean);
  maxAiCalls?: number | (() => number);
  llm?: (session: ObservedSession, signal?: AbortSignal) => Promise<ObservationProposal | undefined | null> | ObservationProposal | undefined | null;
  now?: () => number;
}
export interface ObservationScanReport {
  workspaceId?: string;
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
  const parts = Array.isArray(content) ? content : [content];
  return parts.map((part) => {
    const raw = typeof part === "string" ? part : part?.type === "text" ? part.text : undefined;
    let text = typeof raw === "string" ? raw.trim() : "";
    // DSH injects reminders ahead of the owner's text, sometimes in the same block.
    while (/^<system-reminder[\s>]/i.test(text)) {
      const end = /<\/system-reminder\s*>/i.exec(text);
      if (!end) return "";
      text = text.slice(end.index + end[0].length).trimStart();
    }
    return text;
  }).filter(Boolean).join("\n");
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

interface Projection { title?: string; cwd?: string }
function readProjection(home: string, id: string, children: Set<string>): Projection {
  const file = path.join(home, "storages", "session_projcache", "sessions", `${id}.json`);
  try {
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!stat?.isFile() || stat.size > 4 * 1024 * 1024) return {};
    const { record } = JSON.parse(fs.readFileSync(file, "utf8"));
    const rows = record?.rows;
    const catalog = rows?.subagentCatalog?.val?.head?.values;
    const team = rows?.agentTeam?.val?.members;
    if (Array.isArray(catalog)) for (const child of catalog) if (child?.childId) children.add(child.childId);
    if (Array.isArray(team)) for (const member of team) if (member?.id) children.add(member.id);
    const cwd = record?.identity?.cwd ?? rows?.workingDirectory?.val;
    return { title: typeof rows?.title?.val === "string" ? rows.title.val : undefined, cwd: typeof cwd === "string" ? cwd : undefined };
  } catch { return {}; }
}

function collectEvents(id: string, rawEvents: any[], source: "v4" | "sqlite", file: string, sigKey: string,
  index: WorkspaceIndex, projection: Projection, header: Record<string, any> = {}): ObservedSession {
  const branch = header.origin === "side" || header.origin === "rewind" ||
    (header.isSeeded === true && !header.origin && !header.delegationDepth);
  const delegated = header.origin === "subagent" || Number(header.delegationDepth) > 0 || (header.parentSession && !branch);
  const seeded = header.isSeeded === true && header.origin !== "rewind";
  const cut = seeded ? rawEvents.findLastIndex((e) => e?.type === "session/end-seed" && e.data?.inherited === true) : -1;
  let title: string | undefined = typeof header.title === "string" ? header.title : seeded ? undefined : projection.title;
  let titleRank = 0, assistantSeen = false, maintenance = false;
  const users: ObservedUserMessage[] = [];
  const todos: ObservedTodo[] = [];
  let lastSeq = 0, lastActivityAt = 0;
  for (const [pos, event] of rawEvents.entries()) {
    if (delegated || (seeded && (cut < 0 || pos < cut))) continue;
    if (!isRecord(event) || typeof event.type !== "string") continue;
    const seq = Number.isSafeInteger(event.seq) ? event.seq : pos;
    const time = Number.isFinite(event.time) ? event.time : 0;
    lastSeq = Math.max(lastSeq, seq); lastActivityAt = Math.max(lastActivityAt, time);
    const data = isRecord(event.data) ? event.data : {};
    if (event.type === "session/title" && typeof data.title === "string" && data.title.trim()) {
      const rank = data.source?.kind === "user" ? 3 : data.source?.kind === "provider" ? 2 : 1;
      if (rank >= titleRank) { title = data.title.trim(); titleRank = rank; }
    }
    if (event.type === "assistant/message") assistantSeen = true;
    if (event.type === "user/message") {
      if (data.source?.kind !== undefined && data.source.kind !== "user") continue;
      const text = textOf(data.content ?? data.text ?? data.message);
      if (!text) continue;
      if (!assistantSeen && !users.length && /^\[dsh-[a-z0-9-]+:delegated\s+[a-z][\w-]*\][ \t]*(?:\r?\n|$)/i.test(text)) {
        maintenance = true;
      }
      if (maintenance && !assistantSeen) continue;
      users.push({ text: redactSecrets(text), seq, time });
    }
    if (event.type === "todo/write") {
      // A write replaces the plan, including an explicit empty list.
      todos.length = 0;
      if (!Array.isArray(data.todos)) continue;
      for (const todo of data.todos) {
        if (!isRecord(todo)) continue;
        const text = typeof todo.content === "string" ? todo.content : typeof todo.text === "string" ? todo.text : "";
        if (!text.trim()) continue;
        todos.push({ text: redactSecrets(text.trim()), done: todo.done === true || todo.status === "completed" || todo.status === "done" });
      }
    }
  }
  const cwd = typeof header.cwd === "string" ? header.cwd : projection.cwd;
  return {
    id, source, file, sigKey, lastSeq, lastActivityAt: lastActivityAt || Number(header?.createdAt) || 0,
    title: title ? redactSecrets(title) : undefined, cwd, workspaceId: chooseWorkspace(index, id, cwd), userMessages: users, todos, eventCount: rawEvents.length,
  };
}

const MAX_STORED = 64 * 1024 * 1024;
const MAX_DECODED = 128 * 1024 * 1024;

// Each append is a separate frame. Node stops at the first frame, and may
// return a partial prefix at EOF. A probe byte detects an uncommitted tail.
function decodeFrames(bytes: Buffer): string {
  const input = Buffer.concat([bytes, Buffer.alloc(1)]);
  const parts: Buffer[] = [];
  let offset = 0, size = 0;
  while (offset < bytes.length) {
    if (parts.length >= 65_536 || size >= MAX_DECODED) throw new Error("session-log-too-large");
    const { buffer, engine } = zstdDecompressSync(input.subarray(offset), {
      info: true, maxOutputLength: MAX_DECODED - size,
    }) as unknown as { buffer: Buffer; engine: { bytesWritten: number } };
    if (!engine.bytesWritten || offset + engine.bytesWritten > bytes.length) break;
    offset += engine.bytesWritten;
    size += buffer.length;
    parts.push(buffer);
  }
  if (!parts.length) throw new Error("incomplete-session-log");
  return Buffer.concat(parts, size).toString("utf8");
}

function v4Signature(file: string): string {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.size > MAX_STORED) throw new Error("invalid-session-file");
  return "v4:" + sha(JSON.stringify([stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs]));
}

function readV4File(file: string, id: string, sig: string, index: WorkspaceIndex, projection: Projection): ObservedSession {
  const bytes = fs.readFileSync(file);
  const text = file.endsWith(".zstd") ? decodeFrames(bytes) : bytes.subarray(0, bytes.lastIndexOf(10) + 1).toString("utf8");
  const events: any[] = [];
  let header: Record<string, any> | undefined;
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    let event: any;
    try { event = JSON.parse(line.trim()); } catch { continue; }
    if (!isRecord(event) || typeof event.type !== "string") continue;
    if (event.type === "session") {
      const data = isRecord(event.data) ? event.data : event;
      if (header || (data.id != null && data.id !== id)) throw new Error("session-identity-mismatch");
      header = data;
    }
    if (!Number.isSafeInteger(event.seq)) event.seq = events.length;
    events.push(event);
  }
  events.sort((a, b) => a.seq - b.seq);
  return collectEvents(id, events, "v4", file, sig, index, projection, header);
}

type VisitSource = (id: string, signature: string, load: (sig: string, projection: Projection, index: WorkspaceIndex) => ObservedSession) => void;

function readSqliteFile(file: string, visit: VisitSource, claimed: Set<string>, issues: string[], onlyId?: string): void {
  let db: any;
  try {
    const sqlite = (process as any).getBuiltinModule("node:sqlite") as { DatabaseSync: new (...args: any[]) => any };
    db = new sqlite.DatabaseSync(file, { readOnly: true });
    db.exec("PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=250; BEGIN");
    if (db.prepare("PRAGMA application_id").get().application_id !== 0x44535043 ||
        db.prepare("PRAGMA user_version").get().user_version !== 3) throw new Error("unsupported-session-store");
    // Native segments are immutable. Check their identity and watermark before
    // decoding any payload. Older flat stores lack these views; hash their rows.
    const segmented = db.prepare("SELECT 1 FROM sqlite_schema WHERE name='session_heads'").get();
    const heads = segmented ? `SELECT h.session_id, h.header, h.head_segment_uuid, h.event_count,
        h.inherited_count, s.last_event_time, c.segment_id AS cold FROM session_heads h
        LEFT JOIN session_summary s USING (session_id) LEFT JOIN cold_segments c ON c.segment_id=h.head_segment_id`
      : "SELECT session_id, header FROM sessions";
    const rows = onlyId ? db.prepare(heads + " WHERE session_id=?").all(onlyId) : db.prepare(heads).all();
    const query = db.prepare("SELECT seq, type, time, codec, data FROM session_events WHERE session_id=? ORDER BY seq");
    for (const row of rows) {
      const id = row.session_id;
      if (claimed.has(id)) continue;
      claimed.add(id); // Even a cold or damaged head supersedes its old file.
      try {
        const header = JSON.parse(String(row.header));
        if (row.cold != null) continue;
        if (header.id !== id || header.version !== 4 || row.event_count > 500_000) throw new Error("invalid-head");
        const load = () => {
          const events: any[] = [];
          let decoded = 0, cut: number | undefined;
          for (const item of query.iterate(id)) {
            if (segmented && item.seq !== events.length) throw new Error("missing-session-event");
            let text: string;
            if (item.codec === 0 && typeof item.data === "string") text = item.data;
            else if (item.codec === 1 && item.data instanceof Uint8Array) {
              text = zstdDecompressSync(item.data, { maxOutputLength: MAX_DECODED - decoded }).toString("utf8");
            } else throw new Error("invalid-event-codec");
            decoded += Buffer.byteLength(text);
            if (decoded > MAX_DECODED) throw new Error("session-log-too-large");
            const data = JSON.parse(text);
            if (item.type === "session/end-seed" && data?.inherited === true) cut = item.seq;
            events.push({ seq: item.seq, type: item.type, time: item.time, data });
          }
          if (segmented && (events.length !== row.event_count || cut !== (header.isSeeded ? row.inherited_count : undefined))) {
            throw new Error("invalid-session-segment");
          }
          return events;
        };
        const flat = segmented ? undefined : load();
        visit(id, "sqlite:" + sha(JSON.stringify([row, flat])), (sig, projection, index) =>
          collectEvents(id, flat ?? load(), "sqlite", file, sig, index, projection, header));
      } catch { issues.push("unreadable-sqlite-session"); }
    }
  } finally { db?.close(); }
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

function scanSources(dshHome: string, cache?: Record<string, { sigKey: string; workspaceId?: string }>, workspaceId?: string) {
  const index = readWorkspaceIndex(dshHome);
  const sessions: ObservedSession[] = [];
  const issues: string[] = [];
  const children = new Set<string>(), claimed = new Set<string>();
  let cached = 0;
  const visit: VisitSource = (id, signature, load) => {
    if (typeof id !== "string" || !id || /[/\\\p{Cc}]/u.test(id) || Object.hasOwn(Object.prototype, id)) {
      throw new Error("invalid-session-id");
    }
    const projection = readProjection(dshHome, id, children);
    const mapping = index.bySession.get(id) ?? index.byPath;
    const sig = signature + ":" + sha(JSON.stringify([projection, mapping]));
    const entry = cache?.[id];
    if (entry?.sigKey === sig && (!workspaceId || entry.workspaceId)) {
      if (!workspaceId || entry.workspaceId === workspaceId) cached++;
      return;
    }
    if (workspaceId && index.bySession.has(id) && index.bySession.get(id) !== workspaceId) return;
    const session = load(sig, projection, index);
    if (!workspaceId || session.workspaceId === workspaceId) sessions.push(session);
  };
  const files = walkFiles(path.join(dshHome, "sessions"));
  for (const file of files.filter((name) => name.endsWith("sessions.sqlite"))) {
    try { readSqliteFile(file, visit, claimed, issues); }
    catch { issues.push("unreadable-sqlite-source"); }
  }
  const logs = new Map<string, string | null>();
  for (const file of files) {
    if (file.endsWith("sessions.sqlite")) continue;
    const id = path.basename(path.dirname(file)).replace(/~([0-9A-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
    if (claimed.has(id) || fs.existsSync(path.join(dshHome, "sessions", ".segments", sha(id) + ".json"))) continue;
    // Two encodings may be stale copies; file order cannot establish ownership.
    logs.set(id, logs.has(id) ? null : file);
  }
  for (const [id, file] of logs) {
    if (!file) { issues.push("ambiguous-session-source"); continue; }
    try {
      visit(id, v4Signature(file), (sig, projection) => readV4File(file, id, sig, index, projection));
    } catch { issues.push("unreadable-session-source"); }
  }
  return { sessions: sessions.filter((s) => !children.has(s.id)).sort((a, b) => a.id.localeCompare(b.id)), issues, cached };
}

// An LLM call can take a minute. Do not checkpoint an obsolete answer or
// import a log that was removed/replaced during the call.
function sourceStillCurrent(session: ObservedSession): boolean {
  const file = session.file;
  if (!file) return false;
  try {
    if (session.source === "v4") {
      const other = file.endsWith(".zstd") ? file.slice(0, -5) : file + ".zstd";
      return !fs.existsSync(other) && session.sigKey.startsWith(v4Signature(file) + ":");
    }
    let matches = false;
    readSqliteFile(file, (_, key) => {
      matches = session.sigKey.startsWith(key + ":");
    }, new Set(), [], session.id);
    return matches;
  } catch { return false; }
}

/** Discover both formats without consulting the ledger's incremental cache. */
export function discoverSessionSources(dshHome: string): { sessions: ObservedSession[]; issues: string[] } {
  const { sessions, issues } = scanSources(dshHome);
  return { sessions, issues };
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
/** Reject malformed model fields before they can invalidate the whole ledger mutation. */
function modelProposal(value: unknown, session: ObservedSession): ObservationProposal | undefined {
  if (!isRecord(value)) return;
  const out: ObservationProposal = {};
  if (typeof value.title === "string" && value.title.trim()) out.title = redactSecrets(value.title.trim()).slice(0, 200);
  if (typeof value.description === "string" && value.description.trim()) out.description = redactSecrets(value.description).slice(0, 8000);
  if (value.progress === null || (Number.isFinite(value.progress) && value.progress >= 0 && value.progress <= 100)) out.progress = value.progress;
  if (isRecord(value.goal) && typeof value.goal.text === "string") {
    out.goal = { text: redactSecrets(value.goal.text), status: ["done", "none"].includes(value.goal.status) ? value.goal.status : "active" };
  }
  if (typeof value.attention === "string") out.attention = redactSecrets(value.attention);
  if (value.attention === null) out.attention = null;
  if (isRecord(value.review) || value.review === null) out.review = JSON.parse(redactJson(value.review));
  if (Array.isArray(value.nextSteps) && value.nextSteps.every((step: unknown) => typeof step === "string")) {
    out.nextSteps = value.nextSteps.map(redactSecrets);
  }
  for (const field of ["keyFacts", "issues", "subtasks", "artifacts"] as const) {
    const items = value[field];
    const key = field === "artifacts" ? "name" : "text";
    if (!Array.isArray(items) || !items.every((item) => isRecord(item) && typeof item[key] === "string")) continue;
    out[field] = items.map((item, i) => ({
      id: `obs-${field}-${i}`, sessionId: session.id, [key]: redactSecrets(item[key]),
      ...(field === "subtasks" ? { done: item.done === true } : {}),
      ...(field === "artifacts" && typeof item.path === "string" ? { path: redactSecrets(item.path) } : {}),
    }));
  }
  // A model cannot establish the quote, session or time of a source event.
  // Keep the rule evidence unless a citation matches real owner input.
  if (Array.isArray(value.evidence)) {
    const evidence = value.evidence.flatMap((item, i) => {
      if (!isRecord(item) || typeof item.quote !== "string" || !item.quote.trim()) return [];
      const quote = redactSecrets(item.quote);
      const source = session.userMessages.find((m) => (item.seq == null || m.seq === item.seq) && m.text.includes(quote));
      return source ? [{ id: `obs-ev-${i}`, kind: "user", sessionId: session.id, seq: source.seq, time: source.time,
        quote, text: typeof item.text === "string" ? redactSecrets(item.text) : quote }] : [];
    });
    if (evidence.length) out.evidence = evidence;
  }
  return Object.keys(out).length ? out : undefined;
}

function redactJson(value: unknown): string {
  return JSON.stringify(value, (_, v) => typeof v === "string" ? redactSecrets(v) : v);
}

export function rulesProposal(session: ObservedSession): ObservationProposal | undefined {
  const first = session.userMessages[0];
  const rawTitle = (session.title ?? first?.text?.split("\n")[0] ?? "").trim();
  if (!first) return undefined;
  const title = redactSecrets(rawTitle || "未命名会话").slice(0, 80);
  const all = redactSecrets(session.userMessages.map((message) => message.text).join("\n\n"));
  const description = all.length <= 8000 ? all : `${all.slice(0, 3998)}\n…\n${all.slice(-3998)}`;
  const recent = (limit: number) => session.userMessages.length <= limit ? session.userMessages : [first, ...session.userMessages.slice(1 - limit)];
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
    keyFacts: recent(3).map((message, index) => ({
      id: `obs-fact-${index}`, text: redactSecrets(message.text).slice(0, 500), kind: "user", sessionId: session.id, seq: message.seq,
    })),
    evidence: recent(5).map((message, index) => ({
      id: `obs-ev-${index}`, kind: "user", text: redactSecrets(message.text).slice(0, 1000),
      quote: redactSecrets(message.text).slice(0, 500), seq: message.seq, time: message.time, sessionId: session.id,
    })),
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
    lastActivityAt: session.lastActivityAt,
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

// Resolve again inside the serialized write: the user can trash or claim a
// card while a model call is pending. Never pick an arbitrary split sibling.
function observationTarget(ledger: TaskLedgerV3, session: ObservedSession, excluded: Set<string>): TaskV3 | "create" | "skip" {
  const id = session.id;
  const settings = ledger.settings?.superKanban;
  if ((Array.isArray(ledger.ignoredSessions) && ledger.ignoredSessions.includes(id)) ||
      (Array.isArray(ledger.suppressedSessions) && ledger.suppressedSessions.includes(id)) ||
      (isRecord(settings) && Array.isArray(settings.excludeWorkspaces) && settings.excludeWorkspaces.includes(session.workspaceId))) return "skip";
  const matches = ledger.tasks.filter((task) => taskReferencesSession(task, id));
  if (!matches.length) return excluded.has(id) ? "skip" : "create";
  const active = matches.filter((task) => task.trashedAt == null && !["archived", "done", "canceled"].includes(task.status));
  return active.length === 1 ? active[0] : "skip";
}

export async function runObservationScan(service: TaskCenterService, options: ObservationScanOptions): Promise<ObservationScanReport> {
  await service.ready();
  const now = options.now ?? (() => Date.now());
  const mode = options.mode === "full" ? "full" : "incremental";
  const before = service.snapshot() as any;
  const recovered = before.observation?.scan?.state === "running";
  const started = now();

  let discovery: ReturnType<typeof scanSources>;
  try { discovery = scanSources(options.dshHome, mode === "incremental" ? before.observation?.cache : undefined, options.workspaceId); }
  catch { discovery = { sessions: [], issues: ["discovery-failed"], cached: 0 }; }
  const excluded = readLegacyTaskboardExecutionSessions(options.dshHome);
  const candidates = discovery.sessions.filter((s) => s.userMessages.length && observationTarget(before, s, excluded) !== "skip");
  const total = discovery.cached + discovery.sessions.length;
  const skipped = total - candidates.length;
  const report: ObservationScanReport = {
    ...(options.workspaceId ? { workspaceId: options.workspaceId } : {}),
    state: "done", mode, total, processed: skipped, created: 0, updated: 0, skipped,
    aiCalls: 0, aiFallbacks: 0, aiBudgetSkipped: 0, recovered, errors: [...discovery.issues],
  };
  // The periodic timer must not rotate all user backups on an idle board.
  const lastScan = before.observation?.scan;
  if (!candidates.length && mode === "incremental" && !options.signal?.aborted &&
      (!lastScan || lastScan.state === "done") && isDeepStrictEqual(lastScan?.errors ?? [], report.errors)) return report;

  await service.store.mutate("observation.scan.start", (draft) => {
    const obs = ensureObservation(draft);
    obs.scan = {
      ...report, state: "running", startedAt: started, errors: [...report.errors],
    };
    if (!isRecord(obs.ai)) obs.ai = { calls: 0 };
  });

  // Batch rule-only imports and commit progress alongside the cards. Each
  // store mutation clones, backs up and fsyncs the entire ledger.
  const pending: Array<{ session: ObservedSession; proposal: ObservationProposal }> = [];
  const flush = async (): Promise<void> => {
    if (!pending.length) return;
    const { result } = await service.store.mutate("observation.apply", (draft) => {
      const counts = { processed: report.processed, created: report.created, updated: report.updated, skipped: report.skipped };
      for (const { session, proposal } of pending) {
        counts[applyObservation(draft, session, proposal, now, excluded)]++;
        counts.processed++;
      }
      Object.assign(ensureObservation(draft).scan, { ...report, state: "running", ...counts, errors: [...report.errors] });
      return counts;
    });
    Object.assign(report, result);
    pending.length = 0;
  };

  try {
    for (const session of candidates) {
      if (options.signal?.aborted) break;
      const rules = rulesProposal(session)!;
      let proposal = rules;
      const aiEnabled = typeof options.aiEnabled === "function"
        ? options.aiEnabled() : (options.aiEnabled ?? Boolean(options.llm));
      if (aiEnabled) {
        const aiBudget = typeof options.maxAiCalls === "function" ? options.maxAiCalls() : (options.maxAiCalls ?? 20);
        if (typeof options.llm !== "function") report.aiFallbacks += 1;
        else if (report.aiCalls >= aiBudget) report.aiBudgetSkipped += 1;
        else {
          await flush();
          if (options.signal?.aborted) break;
          if (observationTarget(service.snapshot(), session, excluded) === "skip") {
            report.skipped++; report.processed++; continue;
          }
          report.aiCalls += 1;
          try {
            const result = modelProposal(await options.llm(session, options.signal), session);
            if (result) proposal = { ...rules, ...result };
            else report.aiFallbacks += 1;
          } catch { report.aiFallbacks += 1; }
          if (options.signal?.aborted) break;
          if (!sourceStillCurrent(session)) {
            report.skipped++; report.processed++; continue;
          }
        }
      }
      if (options.signal?.aborted) break;
      pending.push({ session, proposal });
      if (pending.length >= 32) await flush();
    }
    await flush();
  } catch (error) {
    report.state = "error";
    report.errors.push(error instanceof Error ? error.message : String(error));
  }
  if (report.state === "done" && options.signal?.aborted) report.state = "cancelled";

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

function applyObservation(draft: TaskLedgerV3, session: ObservedSession, proposal: ObservationProposal,
  now: () => number, excluded: Set<string>): "created" | "updated" | "skipped" {
  const original = observationTarget(draft, session, excluded);
  if (original === "skip") return "skipped";
  const cache = ensureObservation(draft).cache;
  const previous = cache[session.id];
  // The update API historically allowed editing these fields without locking.
  // Retain fingerprints, not duplicate copies of the owner's text.
  const baseline: Record<string, string> = {};
  for (const key of ["title", "description", "attention"] as const) {
    baseline[key] = sha(JSON.stringify(proposal[key] ?? null));
  }
  cache[session.id] = { sigKey: session.sigKey, workspaceId: session.workspaceId, lastSeq: session.lastSeq, lastActivityAt: session.lastActivityAt, baseline };
  if (original === "create") {
    let task = newObservationTask(session, proposal, now());
    let suffix = 1;
    while (draft.tasks.some((candidate: TaskV3) => candidate.id === task.id)) {
      task = { ...task, id: `${stableObservationTaskId(session.id)}-${suffix++}` };
    }
    draft.tasks.push(task);
    return "created";
  }

  const primary = original.primarySessionId == null || original.primarySessionId === session.id;
  const managed = primary && original.origin === "session" && !original.legacyRefs?.length;
  const patch: Record<string, unknown> = {};
  for (const field of PROPOSAL_FIELDS) {
    const current = original[field];
    const value = proposal[field];
    if (value === undefined || isDeepStrictEqual(current, value) || original.lockedFields.includes(field)) continue;
    if (!managed && current !== undefined && current !== "") continue;
    if (managed && field in baseline) {
      const old = previous?.baseline?.[field];
      const edited = old ? old !== sha(JSON.stringify(current ?? null)) : original.updatedBy?.kind === "user" || original.originEdited;
      if (edited) { baseline[field] = old ?? baseline[field]; continue; }
    }
    patch[field] = value;
  }
  if (original.primarySessionId == null) patch.primarySessionId = session.id;
  const known = Array.isArray(original.sessions) ? original.sessions : [];
  const ref = { id: session.id, title: session.title ?? proposal.title ?? "", seqEnd: session.lastSeq };
  const refs = known.some((entry) => entry.id === session.id)
    ? known.map((entry) => entry.id === session.id ? { ...entry, ...ref } : entry)
    : [...known, ref];
  if (!isDeepStrictEqual(known, refs)) patch.sessions = refs;
  if (session.lastActivityAt > (original.lastActivityAt ?? 0)) patch.lastActivityAt = session.lastActivityAt;
  // A later registry entry can resolve an orphan, but must not relocate a
  // running or already assigned task (its execution uses the task workspace).
  if (managed && original.status === "backlog" && original.workspaceId === "unassigned" && session.workspaceId !== "unassigned") {
    patch.workspaceId = session.workspaceId;
  }
  const result = applyAgentProposal(original, patch, { actor: "agent", now: now() });
  if (result.task.version === original.version) return "skipped";
  draft.tasks[draft.tasks.indexOf(original)] = result.task;
  return "updated";
}

/** Read the latest observation/scan state from the ledger (no writes). */
export function observationState(service: TaskCenterService): Record<string, unknown> | undefined {
  const ledger = service.snapshot() as any;
  return isRecord(ledger.observation?.scan) ? ledger.observation.scan : undefined;
}

export interface ObservationRunner {
  start(mode?: "incremental" | "full", workspaceId?: string): Promise<ObservationScanReport>;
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
    start(mode = "incremental", workspaceId) {
      if (current !== undefined) return Promise.reject(new Error("observation scan already running"));
      const controller = new AbortController();
      const promise = runObservationScan(service, { ...options, mode, workspaceId, signal: controller.signal })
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
