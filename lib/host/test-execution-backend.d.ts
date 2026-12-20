/** Test-only deterministic ExecutionBackend for isolated host smoke tests (not for production). */
import type { ExecutionBackend } from "./execution.js";
export declare function createDeterministicTestExecutionBackend(): ExecutionBackend;
