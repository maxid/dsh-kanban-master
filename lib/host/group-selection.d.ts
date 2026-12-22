import type { TaskLedgerV3 } from "../shared/ledger-v3.js";
import type { TaskV3 } from "../shared/task-v3.js";
import { type TaskSortBy } from "../shared/task-order.js";
export declare function eligibleForGroup(task: TaskV3): boolean;
/** Imported or restored snapshots are data, not a request to resume a batch. */
export declare function pauseRestoredWork(ledger: TaskLedgerV3): void;
/** Freeze the same dependency-first order for preview and dispatch. Never pull in work outside the workspace. */
export declare function groupCandidates(ledger: TaskLedgerV3, workspaceId: string, sortBy?: TaskSortBy): TaskV3[];
