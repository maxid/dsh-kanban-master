import type { TaskLedgerV3 } from "../shared/ledger-v3.js";
import type { LedgerStoreLike } from "./ledger-store.js";
export declare const EXPORT_FORMAT = "dsh-kanban-master/export@1";
export declare const MAX_ATTACHMENT_BYTES: number;
export interface ExportEnvelope {
    format: typeof EXPORT_FORMAT;
    exportedAt: string;
    attachmentsIncluded: false;
    attachmentsOmitted: number;
    ledger: TaskLedgerV3;
}
export interface ParsedImport {
    ok: boolean;
    ledger?: TaskLedgerV3;
    error?: string;
    attachmentsOmitted?: number;
    warnings?: string[];
}
export interface ImportWorkspaceUsage {
    id: string;
    count: number;
}
export interface ImportPreview {
    ok: boolean;
    mode: "merge" | "replace";
    error?: string;
    incomingTasks?: number;
    removedCount?: number;
    added?: string[];
    updated?: string[];
    unchanged?: string[];
    workspaces?: ImportWorkspaceUsage[];
    attachmentsOmitted?: number;
    warnings?: string[];
}
export interface ImportResult {
    ok: true;
    mode: "merge" | "replace";
    revision: number;
    added: string[];
    updated: string[];
    unchanged: string[];
    backup: string | null;
}
export declare function validateAttachmentMetadata(value: unknown): {
    errors: string[];
    count: number;
};
/** Hash raw bytes (never place bytes in the JSON export). Returns metadata only. */
export declare function fingerprintAttachment(bytes: Uint8Array, name?: string): {
    name: string;
    sha256: string;
    size: number;
};
export declare function exportLedger(ledger: TaskLedgerV3, now?: Date): string;
/** Accepts either the INT-402 envelope or a raw TaskLedgerV3 JSON. Never mutates anything. */
export declare function parseImport(input: string | unknown): ParsedImport;
/** Validate an optional map of imported workspace ID -> local workspace ID. */
export declare function parseWorkspaceMap(value: unknown): Record<string, string> | undefined;
export declare function previewImport(current: TaskLedgerV3, input: string | unknown, mode: "merge" | "replace", workspaceMap?: unknown): ImportPreview;
/** Apply previewed import through LedgerStore's serial write lane. Invalid input throws before any write. */
export declare function applyImport(store: LedgerStoreLike, input: string | unknown, mode: "merge" | "replace", workspaceMap?: unknown): Promise<ImportResult>;
export declare function exportCsv(ledger: TaskLedgerV3): string;
