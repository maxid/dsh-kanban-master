/** Board lane ordering shared by the browser UI and serial dispatch. */
import type { TaskLedgerV3 } from "./ledger-v3.js";
import type { TaskV3 } from "./task-v3.js";

export type TaskSortBy = "updated" | "priority" | "title";
export const DEFAULT_TASK_SORT: TaskSortBy = "updated";

export function normalizeTaskSort(value: unknown): TaskSortBy | undefined {
  return value === "updated" || value === "priority" || value === "title" ? value : undefined;
}

/** The last board sort selected by the user, defaulting to the UI's newest-first order. */
export function readTaskSort(ledger: Pick<TaskLedgerV3, "settings"> | undefined | null): TaskSortBy {
  return normalizeTaskSort(ledger?.settings?.progressSort) ?? DEFAULT_TASK_SORT;
}

const PRIORITY_RANK: Record<string, number> = { P0: 0, P1: 1, P2: 2, P3: 3 };

/** Mirrors the board comparator in client.js so preview and dispatch match the visible lane order. */
export function compareTaskLaneOrder(a: TaskV3, b: TaskV3, sortBy: TaskSortBy): number {
  if (sortBy === "title") return String(a.title || "").localeCompare(String(b.title || ""));
  if (sortBy === "priority") {
    return (PRIORITY_RANK[a.priority] ?? 9) - (PRIORITY_RANK[b.priority] ?? 9)
      || Number(b.updatedAt || 0) - Number(a.updatedAt || 0);
  }
  return Number(b.updatedAt || 0) - Number(a.updatedAt || 0);
}

export function sortTasksForLane<T extends TaskV3>(tasks: readonly T[], sortBy: TaskSortBy): T[] {
  return [...tasks].sort((a, b) => compareTaskLaneOrder(a, b, sortBy));
}
