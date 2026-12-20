# Run lease / 启动对账（INT-311，部分）

`src/host/run-supervisor.ts` 新增 `RunSupervisor`：

- `acquire(executionId,{ifVersion?})`：原子写入 `execution.lease = {id, ownerInstance, acquiredAt, heartbeatAt, expiresAt, generation}`；只在 queued/running 可获取；其他所有者未过期租约不可抢占；传 ifVersion 时用 `assertTaskVersion` CAS。
- `heartbeat(executionId)`：只有 lease.ownerInstance 匹配时续期（expiresAt=now+leaseMs），他主 false。
- `release(executionId)`：只能释放自己的 lease。
- `reconcile({autoResume?})`：遍历 running run；有效 foreign lease → skipped；backend.isAlive(sessionId)=true → adopt（改 lease owner 为本实例，task.history `run_adopted`，不再次 dispatch）；否则 → interrupted（清 lease，清 claim，waitingForHuman/reason，history `run_interrupted`，errorCategory `host-interrupted`）；可选 `autoResume` 通过 engine.resume 最多 `maxAutoResumes` 条。
- `sessionAutoResume:true` 时不做自己的 resume，只在 history 记 `auto_resume_deferred`（由 DSH session-auto-resume 作为唯一续跑者）。
- `shutdown()`：本实例 lease 的 running run → interrupted、errorCategory `host-shutdown`、清 lease、history `run_shutdown_interrupted`。
- 与 INT-301 已有的 ExecutionEngine.reconcile 并存但**尚未被 index.ts 或 ExecutionEngine 自动调用**（需要后续接线；否则正常引擎路径不会写入 lease）。

## 测试

`tests/run-supervisor.test.mjs` 4 项：过期 lease → interrupted + 审计 + 不卡 in_progress；live agent → adopt、不二次 dispatch、foreign 未过期 lease 被跳过；并发 acquire 仅一个 owner、heartbeat 仅 owner、graceful shutdown → interrupted；autoResume 预算 1、canceled 不触碰、sessionAutoResume 时让渡且不增加 resumeCalls。`npm test` 需全绿（90 预期）。

## 仍未完成

- checkpoint 持久化/派生、nextRetryAt 调度、错误分类细分（目前只有 host-interrupted / host-shutdown tag）未做。
- 与 ExecutionEngine 派发路径的 lease 校验（dispatch 前 acquire+心跳、CAS 双派发防护）未接入；RunSupervisor 目前独立模块。
- 真实 DSH session-auto-resume 的接口对接只是选项级仲裁，未验证真实宿主行为。
- 现有 ExecutionEngine.reconcile 逻辑与 supervisor.reconcile 未合并。
