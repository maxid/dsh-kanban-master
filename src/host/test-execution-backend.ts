/** Test-only deterministic ExecutionBackend for isolated host smoke tests (not for production). */
import type { ExecutionBackend } from "./execution.js";

export function createDeterministicTestExecutionBackend(): ExecutionBackend {
  let counter = 0;
  const alive = new Set<string>();
  return {
    async start() {
      const sessionId = `test-backend-${++counter}`;
      alive.add(sessionId);
      const completion = Promise.resolve({ ok: true }).finally(() => { alive.delete(sessionId); });
      return { sessionId, completion, cancel: async () => { alive.delete(sessionId); } };
    },
    isAlive: (sessionId: string) => alive.has(sessionId),
  };
}
