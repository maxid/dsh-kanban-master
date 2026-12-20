/** INT-401 fixture-friendly external item sync core (no real vendor accounts required). */
import { createHash } from "node:crypto";
export function externalItemKey(connectionId, item) {
    return JSON.stringify([connectionId, item.projectId, item.type, item.id]);
}
function externalTaskId(key) { return `t_ext_${createHash("sha1").update(key).digest("hex").slice(0, 16)}`; }
/** Sync one connection's items. On adapter failure the existing ledger is left unchanged. */
export async function syncExternalItems(service, connection, credentials, adapter, now = Date.now()) {
    if (adapter.provider !== connection.provider)
        return { ok: false, created: 0, updated: 0, unchanged: 0, skipped: 0, conflicts: 0, error: `adapter provider mismatch: ${adapter.provider}`, links: {} };
    let items;
    try {
        items = await adapter.fetch(connection, credentials);
    }
    catch (error) {
        return { ok: false, created: 0, updated: 0, unchanged: 0, skipped: 0, conflicts: 0, error: error instanceof Error ? error.message : String(error), links: {} };
    }
    const byProject = new Map((connection.mappings ?? []).map((mapping) => [mapping.projectId, mapping.workspaceId]));
    const links = {};
    let created = 0, updated = 0, unchanged = 0, skipped = 0, conflicts = 0;
    try {
        await service.store.mutate("external.sync", (draft) => {
            const tasks = draft.tasks;
            for (const item of items) {
                if (typeof item?.id !== "string" || typeof item?.title !== "string" || typeof item?.projectId !== "string") {
                    skipped += 1;
                    continue;
                }
                const workspaceId = byProject.get(item.projectId);
                if (workspaceId === undefined) {
                    skipped += 1;
                    continue;
                }
                const key = externalItemKey(connection.id, item);
                let task = tasks.find((candidate) => candidate?.externalKey === key);
                if (task === undefined) {
                    const id = externalTaskId(key);
                    task = { schemaVersion: 3, id, title: item.title.slice(0, 300), description: (item.description ?? "").slice(0, 8000), prompt: "", workspaceId,
                        status: connection.importStatus === "backlog" ? "backlog" : "todo", blocked: false, priority: item.urgency === "urgent" ? "P0" : item.urgency === "relaxed" ? "P3" : "P2",
                        tags: ["external"], origin: "external", lockedFields: [], comments: [], executions: [], version: 1, createdAt: now, updatedAt: now,
                        externalKey: key, externalSource: { connectionId: connection.id, provider: connection.provider, url: item.url ?? null, status: item.status, assignedTo: item.assignedTo ?? null } };
                    tasks.push(task);
                    created += 1;
                    links[key] = id;
                    continue;
                }
                links[key] = task.id;
                let changed = false;
                const locked = new Set(Array.isArray(task.lockedFields) ? task.lockedFields : []);
                if (!locked.has("title") && task.title !== item.title.slice(0, 300)) {
                    task.title = item.title.slice(0, 300);
                    changed = true;
                }
                if (!locked.has("description") && task.description !== (item.description ?? "").slice(0, 8000)) {
                    task.description = (item.description ?? "").slice(0, 8000);
                    changed = true;
                }
                const urgency = item.urgency === "urgent" ? "P0" : item.urgency === "relaxed" ? "P3" : "P2";
                if (!locked.has("priority") && typeof item.urgency === "string" && task.priority !== urgency) {
                    task.priority = urgency;
                    changed = true;
                }
                const externalSource = { connectionId: connection.id, provider: connection.provider, url: item.url ?? null, status: item.status, assignedTo: item.assignedTo ?? null };
                if (JSON.stringify(task.externalSource ?? null) !== JSON.stringify(externalSource)) {
                    task.externalSource = externalSource;
                    changed = true;
                }
                if (changed) {
                    task.updatedAt = now;
                    task.version = (Number(task.version) || 1) + 1;
                    updated += 1;
                }
                else
                    unchanged += 1;
            }
        });
    }
    catch (error) {
        return { ok: false, created: 0, updated: 0, unchanged: 0, skipped: 0, conflicts, error: error instanceof Error ? error.message : String(error), links: {} };
    }
    return { ok: true, created, updated, unchanged, skipped, conflicts, links };
}
//# sourceMappingURL=external-sync.js.map