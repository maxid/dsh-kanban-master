# M3 可靠性故障注入与恢复演练（INT-315，部分）

**可重放命令**：`npm run drill:reliability` → `scripts/reliability-drill.mjs`，机器可读结果 `docs/reports/reliability-drill-results.json`。
**环境**：Node 确定性 fixture（纯 `retry-policy` + `RunSupervisor` + temp LedgerStore）；**不是真实 DSH 0.3.0-rc.4 宿主故障演练**。以下是 2026-12-20 运行输出（recoveryMs 每次略变）。

## 默认阈值

| 项 | 值 |
| --- | --- |
| 瞬态重试上限 | 3 次（不含 DSH provider 内部重试） |
| 退避 | 30s → 2m → 10m，±20% 抖动；random=0.5 取中心值 |
| 自动续跑 `maxAutoContinuations` | 5 |
| 无进展阈值 `noProgressLimit` | 3 |
| 租约 TTL | 30s（RunSupervisor 默认） |

## 故障分类注入结果

| 案例 | category | 结果 | 数字 |
| --- | --- | --- | --- |
| 429 / timeout / stream interrupted / empty response / 5xx | transient | 3 次 retry 后 wait_human | retry 3，waitingForHuman=true |
| context-overflow / max-tokens / goal-rounds | context | 5 次 continue 后 wait_human | continuation 5 |
| no-progress | no_progress | 3 次 continue 后 wait_human | continuation 3 |
| config permission 403 | config_permission | 直接 wait_human，0 重试 | retry 0 |
| user cancel | user_cancel | stop，waitingForHuman=false | retry 0 |

## 租约过期恢复（temp ledger）

- 1 条 running run、lease expired、backend.isAlive=false → `reconcile` 后 `outcome:"interrupted"`；任务数 1→1（不丢）；waitingForHuman=true；`history` 有 `run_interrupted`；`recoveryMs ≈ 18.8`（进程墙钟，含第一次 store 写）；人工接管次数=1。
- live agent adopt / 并发 lease acquire 只有一个 owner / shutdown 中断 / autoResume 预算与 session-auto-resume 让渡 / checkpoint handoff 等由 `tests/run-supervisor.test.mjs`（4）、`tests/checkpoint.test.mjs`（4）、`tests/retry-policy.test.mjs`（4）、`tests/execution-group.test.mjs`（4）覆盖。
- “重复副作用数”在可重放 lease 并发用例中为 0（两个 supervisor 并发 acquire 仅一个获租约，没有 second dispatch）；未在生产/真实宿主上测量。

## 未完成 / 已知限制（必须明确）

- **没有在真实隔离 DSH 0.3.0-rc.4 上进行中断→恢复→继续→in_review 的演练**（清单4未勾）。以上均为纯模块/临时账本 fixture。
- 故障只是字符串分类器/策略测试，没有真实 HTTP 断网、429、5xx、空响应、流中断的注入适配；无 network fault proxy。
- RunSupervisor、retry-policy、checkpoint、execution-group 都没有接进 ExecutionEngine/index.ts，所以“恢复后任务不丢/不重放已完成/无永久 running”只在单元/规划 fixture 层面成立，不是完整端到端证明 (清单2未勾)。
- 没有“全部故障类别”的单一自动化矩阵覆盖（部分类别仅分类器命中，没有实际执行流程）。
- 指标只有 recoveryMs、人工接管次数；没有持久化运行报告/耗时分布/审计日志导出。
- 测量墙钟受机器负载影响，不能当作 SLA。

## 真实宿主验证所需下一步

接真实 ExecutionBackend/agent session、把 RunSupervisor/lease/retry 接进执行派发链路，然后在隔离 DSH home 做 interrupt→restart→resume→report→in_review 演练并记录恢复耗时、重复副作用、人工接管。
