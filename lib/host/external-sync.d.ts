import type { TaskCenterService } from "./task-center.js";
import type { ExternalConnectionConfig } from "./external-compat.js";
export type ExternalUrgency = "urgent" | "normal" | "relaxed";
export interface ExternalItem {
    id: string;
    projectId: string;
    type: string;
    url?: string;
    title: string;
    description: string;
    urgency: ExternalUrgency;
    status: string;
    priority?: string;
    assignedTo?: string;
    closed?: boolean;
}
export interface ExternalAdapter {
    readonly provider: string;
    /** May throw; a throw must leave the local ledger untouched. */
    fetch(connection: ExternalConnectionConfig, credentials: Record<string, string>): Promise<ExternalItem[]>;
}
export interface ExternalSyncResult {
    ok: boolean;
    created: number;
    updated: number;
    unchanged: number;
    skipped: number;
    conflicts: number;
    error?: string;
    links: Record<string, string>;
}
export declare function externalItemKey(connectionId: string, item: Pick<ExternalItem, "projectId" | "type" | "id">): string;
/** Sync one connection's items. On adapter failure the existing ledger is left unchanged. */
export declare function syncExternalItems(service: TaskCenterService, connection: ExternalConnectionConfig, credentials: Record<string, string>, adapter: ExternalAdapter, now?: number): Promise<ExternalSyncResult>;
