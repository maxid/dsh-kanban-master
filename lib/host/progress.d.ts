import type { TaskLedgerV3 } from "../shared/ledger-v3.js";
import type { TaskV3 } from "../shared/task-v3.js";
import { type TaskSortBy } from "../shared/task-order.js";
import { type GroupPolicy } from "./execution-group.js";
export declare const MAX_PROGRESS_RECOVERIES = 3;
export declare function progressPolicy(ledger: TaskLedgerV3, workspaceId: string): GroupPolicy | undefined;
/** A failed run waiting for (or being handed off to) its scheduled retry still owns the workspace slot. */
export declare function hasPendingRetry(task: TaskV3): boolean;
/** Network connectivity failures pause automatic progress in the workspace until a retry can run. */
export declare function hasPendingNetworkRetry(task: TaskV3): boolean;
export declare function workspaceWaitingForNetwork(ledger: TaskLedgerV3, workspaceId: string): boolean;
/** A completed, failed or explicitly stopped card is not an invitation to run it again. */
export declare function progressCandidate(ledger: TaskLedgerV3, task: TaskV3): boolean;
export declare function progressCandidates(ledger: TaskLedgerV3, workspaceId?: string, sortBy?: TaskSortBy): TaskV3[];
export declare function progressPreview(ledger: TaskLedgerV3, workspaceId: string, sortBy?: TaskSortBy): TaskV3[];
/** Serial dispatch may never overtake an earlier active/pending card in the same lane. */
export declare function serialLaneBlocker(ledger: TaskLedgerV3, task: TaskV3): TaskV3 | undefined;
/** Never clear a human hold, even on a machine restart. */
export declare function markInterruption(ledger: TaskLedgerV3, task: TaskV3, defer?: boolean): void;
/** Count starting sessions too: the backend may not yet have published its session ID. */
export declare function progressSlotAvailable(ledger: TaskLedgerV3, task: TaskV3, occupied: TaskV3[]): boolean;
