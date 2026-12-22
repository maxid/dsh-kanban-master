/** Board lane ordering shared by the browser UI and serial dispatch. */
import type { TaskLedgerV3 } from "./ledger-v3.js";
import type { TaskV3 } from "./task-v3.js";
export type TaskSortBy = "updated" | "priority" | "title";
export declare const DEFAULT_TASK_SORT: TaskSortBy;
export declare function normalizeTaskSort(value: unknown): TaskSortBy | undefined;
/** The last board sort selected by the user, defaulting to the UI's newest-first order. */
export declare function readTaskSort(ledger: Pick<TaskLedgerV3, "settings"> | undefined | null): TaskSortBy;
/** Mirrors the board comparator in client.js so preview and dispatch match the visible lane order. */
export declare function compareTaskLaneOrder(a: TaskV3, b: TaskV3, sortBy: TaskSortBy): number;
export declare function sortTasksForLane<T extends TaskV3>(tasks: readonly T[], sortBy: TaskSortBy): T[];
