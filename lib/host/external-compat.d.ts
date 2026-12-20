/** INT-401 external-sync compatibility: normalized connection config, credential boundary and sync records. */
export declare const EXTERNAL_SYNC_DEFAULTS: Readonly<{
    externalSessionsAutoInclude: false;
    jiraToolsEnabled: false;
    intervalMinutes: 30;
}>;
export declare const EXTERNAL_PROVIDERS: readonly ["jira", "zentao", "tapd"];
export interface ExternalConnectionConfig {
    id: string;
    provider: typeof EXTERNAL_PROVIDERS[number];
    baseUrl: string;
    account: string;
    authMode: string;
    itemTypes: string[];
    mappings: Array<{
        projectId: string;
        workspaceId: string;
    }>;
    settings: Record<string, string>;
    since: string;
    intervalMinutes: number;
    importStatus: "backlog" | "todo";
    mappingMode?: "project" | "execution";
    includeUnmapped?: boolean;
}
export interface NormalizedExternalConnection {
    connection: ExternalConnectionConfig;
    credentials: Record<string, string>;
}
export interface ExternalSyncRecord {
    links: Record<string, string>;
    ignored: string[];
    lastResult?: {
        created: number;
        updated: number;
        unchanged: number;
        conflicts: number;
        ignored: number;
        at: number;
    };
    lastError?: string;
    lastAttemptAt?: number;
}
/** Do not let secrets enter the public connection object; credentials are returned separately. */
export declare function normalizeExternalConnection(raw: unknown): NormalizedExternalConnection;
/** For API responses/logs: never include credential values. */
export declare function publicExternalConnection(connection: ExternalConnectionConfig, credentials?: Record<string, string>): ExternalConnectionConfig & {
    credentialKeys: string[];
};
/** Defaults are opt-in: external sessions and Jira tools are OFF unless the user explicitly enables them. */
export declare function readExternalSyncPolicy(settings: unknown): {
    externalSessionsAutoInclude: boolean;
    jiraToolsEnabled: boolean;
};
export declare function normalizeExternalSyncRecords(raw: unknown): Record<string, ExternalSyncRecord>;
