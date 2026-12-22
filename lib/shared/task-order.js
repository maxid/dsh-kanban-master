export const DEFAULT_TASK_SORT = "updated";
export function normalizeTaskSort(value) {
    return value === "updated" || value === "priority" || value === "title" ? value : undefined;
}
/** The last board sort selected by the user, defaulting to the UI's newest-first order. */
export function readTaskSort(ledger) {
    return normalizeTaskSort(ledger?.settings?.progressSort) ?? DEFAULT_TASK_SORT;
}
const PRIORITY_RANK = { P0: 0, P1: 1, P2: 2, P3: 3 };
/** Mirrors the board comparator in client.js so preview and dispatch match the visible lane order. */
export function compareTaskLaneOrder(a, b, sortBy) {
    if (sortBy === "title")
        return String(a.title || "").localeCompare(String(b.title || ""));
    if (sortBy === "priority") {
        return (PRIORITY_RANK[a.priority] ?? 9) - (PRIORITY_RANK[b.priority] ?? 9)
            || Number(b.updatedAt || 0) - Number(a.updatedAt || 0);
    }
    return Number(b.updatedAt || 0) - Number(a.updatedAt || 0);
}
export function sortTasksForLane(tasks, sortBy) {
    return [...tasks].sort((a, b) => compareTaskLaneOrder(a, b, sortBy));
}
//# sourceMappingURL=task-order.js.map