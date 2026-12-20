export function createDeterministicTestExecutionBackend() {
    let counter = 0;
    const alive = new Set();
    return {
        async start() {
            const sessionId = `test-backend-${++counter}`;
            alive.add(sessionId);
            const completion = Promise.resolve({ ok: true }).finally(() => { alive.delete(sessionId); });
            return { sessionId, completion, cancel: async () => { alive.delete(sessionId); } };
        },
        isAlive: (sessionId) => alive.has(sessionId),
    };
}
//# sourceMappingURL=test-execution-backend.js.map