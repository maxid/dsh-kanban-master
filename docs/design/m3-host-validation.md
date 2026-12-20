# M3 隔离 DSH 真实宿主验证（INT-316 / 部分）

- 日期：2026-12-20
- 宿主：DSH 0.3.0-rc.4，macOS arm64，Node v24.14.1
- 隔离 home：`/tmp/dsh-km-home`（临时，非用户 `~/.dsh`）；web profile 的 `dsh-kanban-master` 链接到当前 checkout
- 端口：56793（验证后已停止，lsof 无监听）
- 启动：`DSH_HOME=/tmp/dsh-km-home ... dsh --profile web --port 56793 --host 127.0.0.1 --no-open`；日志显示 `[dsh-kanban-master] loaded (M2 task center)`，没有插件加载警告。
- 认证：从临时 home 的启动 URL token 获得 owner cookie；`GET /task-center/api/health` → `{ok:true,revision:7}`；`GET /state` → 15 tasks。

## 真实宿主执行尝试（成功到 Agent 创建，模型调用未成功）

1. 用 `task.create` 创建合成任务 `t_c9315925b52b4ed2`（title「INT-316 真实宿主 backend 验证」、`workspaceId:"ws-sk-fixture"`、status todo、无 model），revision 8。
2. `POST /task-center/api/command {"op":"execution.start","payload":{"id":"t_c9315925b52b4ed2","ifVersion":1}}` → **200 `{ok:true,data:{executionId:"e_9b281d9727a742",state:"queued"},revision:9}`**。这证明真实宿主里 `ctx.inject(["agents"])` 回调已执行，`ExecutionEngine` 已挂上真实 `ExecutionBackend`（否则应为 501 `not-configured`）。
3. 数秒后 `GET /state`：任务 status `in_progress`、waitingForHuman=true、waitingReason `Execution failed: UNKNOWN: agent "aed736f0-…" has no provider/model: set AgentOptions.provider and AgentOptions.model or record a model selection`；execution outcome=failed，sessionId 为真实生成的 UUID（aed736f0-…），有 startedAt/endedAt。说明 `agents.create`、`agent.followup`、`whenIdle` 与 turn/end 失败读取在真实 DSH 走通。
4. 接着创建带 `model:{provider:"dsh-opencode-go",model:"deepseek-v4.1-flash",reasoningEffort:"high"}` 的任务 `t_93e7ba2e4ac24316`，`execution.start` → queued；结果 failed，waitingReason `Execution failed: NO_ADAPTER: no adapter registered for provider "dsh-opencode-go"`，真实 sessionId `6395437b-…`。
5. 再试 `model:{provider:"deepseek",model:"deepseek-chat"}` 的任务 `t_760e78ff0ba04a01` → 同样 queued 后 failed：`NO_ADAPTER: no adapter registered for provider "deepseek"`。隔离 home 没有安装/配置 provider adapter 与 API 凭据，故**未能跑出成功的模型回复/ in_review 闭环**；这是环境限制，未把失败写成成功。

## 已由此次真实宿主证明

- 新真实 backend 模块 + `ExecutionEngine` 在 DSH 0.3.0-rc.4 中装配成功，`execution.start` 不再 501；
- 真实 `ctx.agents.create` 的 sessionId、真实 `agent.followup`、真实 `whenIdle`、真实 turn/end 结果读取能走；失败被写为 outcome=failed + waitingForHuman。
- 停止后无残留监听（端口 56793）。

## 未证明（缺口仍开放）

- **没有真实模型的成功执行**（无 provider adapter/凭据）；因此 real host 的 `execution.start → succeeded → in_review → task.accept → done` 完整闭环未完成。
- 未在真实宿主验证 stop/retry/resume 与 `agent.cancel`；未验证真实权限/preset 策略；RunSupervisor lease/heartbeat/retry/checkpoint 未接入该 Engine。
- 临时 home 里因测试创建了 3 条合成任务（非生产数据）；全部使用 `/tmp/dsh-km-home`，未触碰用户 profile。

## 后续 provider 尝试（仍失败）

- 为隔离 web profile 手工加入 `dsh-opencode-go`（`package.json` dependencies link + `dsh.profile.bundles` + `node_modules` symlink 到 desktop 已安装包）后重启（日志仍 `[dsh-kanban-master] loaded`）。新建任务 `t_705a03dc0b44416f`（model `dsh-opencode-go/deepseek-v4.1-flash` high），`execution.start` → queued → 仍 `outcome failed`，`errorMessage: NO_ADAPTER: no adapter registered for provider "dsh-opencode-go"`。说明手工 bundle link 未让 provider adapter 注册（或该 provider 还需配置/依赖）；未继续修改用户真实 profile。没有成功的模型回复、in_review、done 宿主闭环。
- 随后在隔离 web profile 执行 `pnpm install --offline`（成功，already up to date）并重启宿主，再建任务 `t_0f062f161b6d4daa`（同 model）；仍 `NO_ADAPTER`。未继续更改真实 profile；宿主已停止。

## INT-315 真实宿主重启恢复（2026-12-21）

- 在隔离 home 的 ledger 中预置合成任务 `t_8d3eb90554154355`：`status:in_progress`、`claimedBy:sess-lost-host`、execution `e-orphan-host` outcome running，lease owner `dead-host`（expiresAt 已过期）。
- **修复**：`RunSupervisor.reconcile()` 在快照前补 `await this.service.ready()`。否则 index 新顺序（supervisor.reconcile 先于 engine.reconcile）会在 ledger 未加载时抛错被 catch 吞掉，导致重启后 running 残留；真实宿主第一次启动即复现了该问题。
- 重启 DSH 0.3.0-rc.4（端口 56793）后：任务仍 `in_progress` 但 `waitingForHuman:true`、waitingReason `Execution was interrupted by a host restart; retry or resume it.`、claimedBy 清空；execution outcome `interrupted`、lease 清空；history 出现 `run_interrupted`。**真实宿主重启恢复对账成功**（running 不再永久残留）。
- 通过真实 HTTP `POST /task-center/command task.retry_continue`（带 version 1）→ 200，创建了新 execution（attempt2）并真实调用 ctx.agents.create 得到新 sessionId；因为隔离 home 没有 provider/model，新 execution `failed`，waitingReason `无法自动分类的错误：UNKNOWN: agent "... has no provider/model..."`（retry policy 的 unknown → wait_human）。所以“恢复→继续”的派发与策略生效，但真实模型成功仍缺 provider 配置。
- 宿主已停止。相关修复：`tests/run-supervisor.test.mjs` 新增 reconcile before ready 测试（5 项全过）；`tests/engine-lease-integration.test.mjs` 6 项通过；npm test 138 tests / 137 pass / 1 skip（截图 env-gated）。
- 仍缺：真实成功模型执行、真实跨主机 lease 竞争、checkpoint lastSeq 等。
