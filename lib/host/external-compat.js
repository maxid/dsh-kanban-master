/** INT-401 external-sync compatibility: normalized connection config, credential boundary and sync records. */
export const EXTERNAL_SYNC_DEFAULTS = Object.freeze({
    externalSessionsAutoInclude: false, jiraToolsEnabled: false, intervalMinutes: 30,
});
export const EXTERNAL_PROVIDERS = ["jira", "zentao", "tapd"];
const isRecord = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
/** Do not let secrets enter the public connection object; credentials are returned separately. */
export function normalizeExternalConnection(raw) {
    if (!isRecord(raw))
        throw new Error("invalid external connection");
    const provider = raw.provider;
    if (!EXTERNAL_PROVIDERS.includes(provider))
        throw new Error("unsupported external provider");
    if (typeof raw.baseUrl !== "string" || raw.baseUrl.trim() === "")
        throw new Error("external baseUrl is required");
    let url;
    try {
        url = new URL(raw.baseUrl.trim());
    }
    catch {
        throw new Error("invalid external baseUrl");
    }
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash)
        throw new Error("baseUrl must be http(s) without credentials/query/hash");
    const account = typeof raw.account === "string" ? raw.account.trim() : "";
    if (provider !== "jira" && account === "")
        throw new Error("sync account is required");
    const id = typeof raw.id === "string" && raw.id.trim() ? raw.id.trim() : `ext_${provider}_${url.hostname.replace(/[^a-z0-9]/gi, "_")}`;
    const interval = raw.intervalMinutes === undefined ? EXTERNAL_SYNC_DEFAULTS.intervalMinutes : Number(raw.intervalMinutes);
    if (!Number.isFinite(interval) || interval < 1 || interval > 10080)
        throw new Error("intervalMinutes must be 1..10080");
    const mappings = Array.isArray(raw.mappings) ? raw.mappings.flatMap((entry) => {
        if (!isRecord(entry) || typeof entry.projectId !== "string" || typeof entry.workspaceId !== "string")
            return [];
        return [{ projectId: entry.projectId, workspaceId: entry.workspaceId }];
    }) : [];
    const credentials = {};
    if (isRecord(raw.credentials))
        for (const [key, value] of Object.entries(raw.credentials))
            if (typeof value === "string" && value.length > 0)
                credentials[key] = value;
    const settings = {};
    if (isRecord(raw.settings))
        for (const [key, value] of Object.entries(raw.settings))
            if (typeof value === "string")
                settings[key] = value;
    const connection = {
        id, provider, baseUrl: url.href.replace(/\/$/, ""), account,
        authMode: typeof raw.authMode === "string" && raw.authMode.trim() ? raw.authMode.trim() : "token",
        itemTypes: Array.isArray(raw.itemTypes) ? raw.itemTypes.filter((item) => typeof item === "string").slice(0, 20) : [],
        mappings, settings,
        since: typeof raw.since === "string" ? raw.since : "",
        intervalMinutes: Math.round(interval),
        importStatus: raw.importStatus === "backlog" ? "backlog" : "todo",
        ...(raw.mappingMode === "project" || raw.mappingMode === "execution" ? { mappingMode: raw.mappingMode } : {}),
        ...(raw.includeUnmapped === true ? { includeUnmapped: true } : {}),
    };
    return { connection, credentials };
}
/** For API responses/logs: never include credential values. */
export function publicExternalConnection(connection, credentials) {
    return { ...connection, credentialKeys: Object.keys(credentials ?? {}) };
}
/** Defaults are opt-in: external sessions and Jira tools are OFF unless the user explicitly enables them. */
export function readExternalSyncPolicy(settings) {
    const unified = isRecord(settings) && isRecord(settings.unified) ? settings.unified : isRecord(settings) ? settings : {};
    return { externalSessionsAutoInclude: unified.externalSessionsAutoInclude === true, jiraToolsEnabled: unified.jiraToolsEnabled === true };
}
export function normalizeExternalSyncRecords(raw) {
    if (!isRecord(raw))
        return {};
    const out = {};
    for (const [id, value] of Object.entries(raw)) {
        if (!isRecord(value))
            continue;
        const links = {};
        if (isRecord(value.links))
            for (const [key, link] of Object.entries(value.links))
                if (typeof link === "string")
                    links[key] = link;
        const ignored = Array.isArray(value.ignored) ? [...new Set(value.ignored.filter((item) => typeof item === "string"))] : [];
        const row = { links, ignored };
        if (isRecord(value.lastResult) && ["created", "updated", "unchanged", "conflicts", "ignored", "at"].every((key) => typeof value.lastResult[key] === "number" && Number.isFinite(value.lastResult[key]))) {
            row.lastResult = { created: value.lastResult.created, updated: value.lastResult.updated, unchanged: value.lastResult.unchanged, conflicts: value.lastResult.conflicts, ignored: value.lastResult.ignored, at: value.lastResult.at };
        }
        if (typeof value.lastError === "string")
            row.lastError = value.lastError.slice(0, 500);
        if (typeof value.lastAttemptAt === "number" && Number.isFinite(value.lastAttemptAt))
            row.lastAttemptAt = value.lastAttemptAt;
        out[id] = row;
    }
    return out;
}
//# sourceMappingURL=external-compat.js.map