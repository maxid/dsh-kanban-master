/** INT-402 JSON export/import preview, CSV export and attachment metadata guard. */
import { createHash } from "node:crypto";
import { LEDGER_SCHEMA_VERSION, parseLedgerV3 } from "../shared/ledger-v3.js";
import type { TaskLedgerV3 } from "../shared/ledger-v3.js";
import type { LedgerStore } from "./ledger-store.js";
import { pauseRestoredWork } from "./group-selection.js";
import { readExecutionGroups } from "./execution-group.js";

export const EXPORT_FORMAT = "dsh-kanban-master/export@1";
export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
const INLINE_ATTACHMENT_KEYS = ["data", "base64", "content", "bytes"];
const isRecord = (value: unknown): value is Record<string, any> => typeof value === "object" && value !== null && !Array.isArray(value);

export interface ExportEnvelope { format: typeof EXPORT_FORMAT; exportedAt: string; attachmentsIncluded: false; attachmentsOmitted: number; ledger: TaskLedgerV3 }
export interface ParsedImport { ok: boolean; ledger?: TaskLedgerV3; error?: string; attachmentsOmitted?: number; warnings?: string[] }
export interface ImportPreview { ok: boolean; mode: "merge" | "replace"; error?: string; incomingTasks?: number; removedCount?: number; added?: string[]; updated?: string[]; unchanged?: string[]; attachmentsOmitted?: number; warnings?: string[] }
export interface ImportResult { ok: true; mode: "merge" | "replace"; revision: number; added: string[]; updated: string[]; unchanged: string[]; backup: string | null }

export function validateAttachmentMetadata(value: unknown): { errors: string[]; count: number } {
  const errors: string[] = []; let count = 0;
  if (value === undefined) return { errors, count };
  if (!Array.isArray(value)) return { errors: ["attachments must be an array"], count: 0 };
  for (const [index, attachment] of value.entries()) {
    count += 1;
    if (!isRecord(attachment)) { errors.push(`attachments[${index}] must be an object`); continue; }
    for (const key of INLINE_ATTACHMENT_KEYS) if (key in attachment) errors.push(`attachments[${index}] must not inline binary field "${key}"; JSON carries metadata only`);
    if (typeof attachment.sha256 !== "string" || !/^[0-9a-f]{64}$/i.test(attachment.sha256)) errors.push(`attachments[${index}].sha256 must be a 64-hex hash`);
    if (!Number.isInteger(attachment.size) || attachment.size < 0 || attachment.size > MAX_ATTACHMENT_BYTES) errors.push(`attachments[${index}].size must be 0..${MAX_ATTACHMENT_BYTES}`);
  }
  return { errors, count };
}

/** Hash raw bytes (never place bytes in the JSON export). Returns metadata only. */
export function fingerprintAttachment(bytes: Uint8Array, name = "attachment"): { name: string; sha256: string; size: number } {
  if (bytes.byteLength > MAX_ATTACHMENT_BYTES) throw new Error(`attachment exceeds max size ${MAX_ATTACHMENT_BYTES}`);
  return { name, sha256: createHash("sha256").update(bytes).digest("hex"), size: bytes.byteLength };
}

export function exportLedger(ledger: TaskLedgerV3, now = new Date()): string {
  let count = 0;
  for (const task of ledger.tasks ?? []) count += Array.isArray((task as any).attachments) ? (task as any).attachments.length : 0;
  return JSON.stringify({ format: EXPORT_FORMAT, exportedAt: now.toISOString(), attachmentsIncluded: false, attachmentsOmitted: count, ledger } satisfies ExportEnvelope, null, 2) + "\n";
}

/** Accepts either the INT-402 envelope or a raw TaskLedgerV3 JSON. Never mutates anything. */
export function parseImport(input: string | unknown): ParsedImport {
  try {
    const value: unknown = typeof input === "string" ? JSON.parse(input) : input;
    const wrapped = isRecord(value) && value.format === EXPORT_FORMAT;
    if (!wrapped && (!isRecord(value) || "format" in value || value.schemaVersion !== LEDGER_SCHEMA_VERSION)) {
      return { ok: false, error: "仅支持 Kanban Master 导出的 JSON 或本插件的 v3 台账备份。" };
    }
    if (wrapped && value.attachmentsIncluded === true) return { ok: false, error: "attachments are not carried inside JSON; export metadata only" };
    const ledgerInput = wrapped ? value.ledger : value;
    const ledger = parseLedgerV3(ledgerInput);
    const warnings: string[] = [];
    for (const task of ledger.tasks) {
      const metadata = validateAttachmentMetadata((task as any).attachments);
      if (metadata.errors.length) warnings.push(`${task.id}: ${metadata.errors.join("; ")}`);
    }
    const attachmentsOmitted = wrapped && Number.isInteger(value.attachmentsOmitted) ? Number(value.attachmentsOmitted) : ledger.tasks.reduce((sum, task) => sum + (Array.isArray((task as any).attachments) ? (task as any).attachments.length : 0), 0);
    return { ok: true, ledger, ...(wrapped ? { attachmentsOmitted } : { attachmentsOmitted }), ...(warnings.length ? { warnings } : {}) };
  } catch (error) { return { ok: false, error: error instanceof Error ? error.message : String(error) }; }
}

export function previewImport(current: TaskLedgerV3, input: string | unknown, mode: "merge" | "replace"): ImportPreview {
  const parsed = parseImport(input);
  if (!parsed.ok || !parsed.ledger) return { ok: false, mode, error: parsed.error ?? "invalid import" };
  if (parsed.warnings?.some((warning) => /must not inline binary/.test(warning))) {
    return { ok: false, mode, error: `attachments must not be embedded in JSON: ${parsed.warnings.join(" | ")}` };
  }
  if (mode !== "merge" && mode !== "replace") return { ok: false, mode: mode as any, error: "mode must be merge | replace" };
  const byId = new Map(current.tasks.map((task) => [task.id, task]));
  const added: string[] = [], updated: string[] = [], unchanged: string[] = [];
  for (const incoming of parsed.ledger.tasks) {
    const existing = byId.get(incoming.id);
    if (!existing) added.push(incoming.id);
    else if (JSON.stringify(existing) === JSON.stringify(incoming)) unchanged.push(incoming.id);
    else updated.push(incoming.id);
  }
  const removedCount = mode === "replace" ? byId.size - updated.length - unchanged.length : 0;
  return { ok: true, mode, incomingTasks: parsed.ledger.tasks.length, removedCount, added, updated, unchanged, attachmentsOmitted: parsed.attachmentsOmitted, ...(parsed.warnings ? { warnings: parsed.warnings } : {}) };
}

/** Apply previewed import through LedgerStore's serial write lane. Invalid input throws before any write. */
export async function applyImport(store: LedgerStore, input: string | unknown, mode: "merge" | "replace"): Promise<ImportResult> {
  const parsed = parseImport(input);
  if (!parsed.ok || !parsed.ledger) throw new Error(parsed.error ?? "invalid import");
  const incomingLedger = structuredClone(parsed.ledger);
  const before = previewImport(store.snapshot, input, mode);
  if (!before.ok) throw new Error(before.error ?? "invalid import");
  const beforeBackups = new Set(await store.listBackups());
  const out = await store.mutate(`import.${mode}`, (draft) => {
    if (mode === "merge") {
      const current = new Map(draft.tasks.map((task) => [task.id, task]));
      incomingLedger.tasks = incomingLedger.tasks.filter((task) => JSON.stringify(current.get(task.id)) !== JSON.stringify(task));
    }
    const imported = new Set(incomingLedger.tasks.map((task) => task.id));
    if (draft.tasks.some((task) => (mode === "replace" || imported.has(task.id)) && task.executions.some((run) => run.outcome === "queued" || run.outcome === "running"))) {
      throw new Error("请先停止正在排队或执行的任务，再导入台账");
    }
    if (mode === "merge" && readExecutionGroups(draft).some((group) => group.startedAt !== undefined &&
      group.finishedAt === undefined && group.cancelledAt === undefined && group.taskIds.some((id) => imported.has(id)))) {
      throw new Error("导入会改写已确认的执行组任务，请先取消对应执行组");
    }
    pauseRestoredWork(incomingLedger);
    if (mode === "replace") {
      const currentRevision = draft.revision;
      for (const key of Object.keys(draft)) if (key !== "revision" && key !== "schemaVersion") delete (draft as any)[key];
      Object.assign(draft, incomingLedger);
      draft.revision = currentRevision;
    } else {
      const index = new Map(draft.tasks.map((task, i) => [task.id, i]));
      for (const incoming of incomingLedger.tasks) {
        const existing = index.get(incoming.id);
        if (existing === undefined) { index.set(incoming.id, draft.tasks.length); draft.tasks.push(structuredClone(incoming)); }
        else draft.tasks[existing] = structuredClone(incoming);
      }
    }
    return { added: before.added ?? [], updated: before.updated ?? [], unchanged: before.unchanged ?? [] };
  });
  const afterBackups = await store.listBackups();
  const backup = afterBackups.find((file) => !beforeBackups.has(file)) ?? null;
  return { ok: true, mode, revision: out.revision, ...out.result, backup };
}

function csvCell(value: unknown): string {
  const text = value === undefined || value === null ? "" : typeof value === "string" ? value : JSON.stringify(value);
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}
export function exportCsv(ledger: TaskLedgerV3): string {
  const header = ["id", "title", "status", "blocked", "priority", "workspaceId", "version", "updatedAt"];
  const rows = ledger.tasks.map((task) => [task.id, task.title, task.status, task.blocked, task.priority, task.workspaceId, task.version, task.updatedAt].map(csvCell).join(","));
  return [header.join(","), ...rows].join("\n") + "\n";
}
