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

## Engine 接入（INT-318，main 之后）

- `ExecutionEngine.supervisor?: RunSupervisor`。`#dispatch` 在 backend.start 前 `supervisor.acquire(executionId)`；acquired=false → 抛 "execution lease is held by another instance" → 走失败结算（不启动 backend，不双派发）。
- 获取成功后每 `Math.max(1000, leaseMs/3)` ms 调 `supervisor.heartbeat(executionId)`（timer unref）；`#settle` finally / `stop` / backend.start 失败 / 外层异常都会 `supervisor.release(executionId)` 并清 heartbeat timer。
- `index.ts`：创建 `RunSupervisor({service, engine, backend})` 并赋给 `engine.supervisor`；`engine.reconcile()` 后再 `await supervisor.reconcile()`，然后 `schedulePendingRetries`。
- 测试：`tests/engine-lease-integration.test.mjs` 5 项：dispatch lease owner/expires、运行中 heartbeat 续期（clock 从 1000→5000，expiresAt 5300）、settle 后 lease 清、stop 清 lease、foreign live lease 阻止 dispatch（backend 0 request、failed/lease error）、host entry wiring 挂 supervisor。`npm test` 127/127。
- 仍缺：真实多实例/跨进程租约竞争未演练；lease 冲突被记为 failed+waitingForHuman（未自动重排重试）；RunSupervisor 的 reconcile 之后只 adopt 现有 running/isAlive，不会把 expired 后需 resume 的队列自动排队（沿用 engine reconcile）。

## reconcile 顺序与 foreign lease 保护（补口）

- index.ts 改为 `supervisor.reconcile()` 先于 `engine.reconcile()`，避免引擎旧 reconcile 绕过 lease 先中断别的主机仍有效的运行。
- `ExecutionEngine.reconcile` 现在：若 running execution 有 foreign lease 且 `expiresAt > now`，直接跳过（不调用 isAlive、不改 outcome）。
- 测试新增：running execution + foreign live lease → `engine.reconcile()` 后仍 running、lease owner 不变。`tests/engine-lease-integration.test.mjs` 6 项；npm test 137 tests / 136 pass / 1 skip（截图用例）。


## `service.ready()` 修复（INT-315 真实宿主重启恢复）

`RunSupervisor.reconcile()` 先 `await this.service.ready()` 再读快照；否则 index 新顺序（supervisor 先于 engine）会在 ledger 未加载时抛错被吞，导致 running 永远残留。真实 DSH 0.3.0-rc.4 隔离宿主里预置过期 lease 的 running execution → 重启后变成 interrupted + waitingForHuman + history run_interrupted + lease/claim 清空；再调用 task.retry_continue 产生新 execution 并真正调用 agents.create（隔离 home 无 provider/model 所以 failed/unknown→wait_human）。见 docs/archive/design/m3-host-validation.md。
