import type { TaskLedgerV3 } from "../shared/ledger-v3.js";
import type { ExecutionEngine } from "./execution.js";
import type { TaskCenterService } from "./task-center.js";
/** The maintenance view must explain the same limits that the dispatcher applies. */
export declare function activeGroupPlans(ledger: TaskLedgerV3, engineLimit?: number): import("./execution-group.js").GroupPlan[];
/** Run after engine reconciliation. Only committed ledger changes wake the runner; the engine owns retries. */
export declare function startGroupRunner(service: TaskCenterService, engine: ExecutionEngine): () => void;
