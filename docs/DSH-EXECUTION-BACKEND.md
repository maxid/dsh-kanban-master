# 真实 DSH Agent ExecutionBackend（INT-316）

`src/host/dsh-execution-backend.ts` 实现 `ExecutionBackend`，直接使用 DSH 的 `ctx.agents`（来自 `@deepseek-ai/dsh-agent`）：

- `start(request)`：有 `resumeSessionId` 时先调 `agents.resume({resumeSessionId, agentOptions})`；失败回退到 `agents.create({sessionId: randomUUID(), meta:{cwd, agentPreset?}, agentOptions})`。
  - `agentOptions` 来自 `task.model.{provider,model,reasoningEffort}`；`meta.cwd` 取 `task.workspacePath`（或 options.cwdForTask）；`task.presetId` 时放 `meta.agentPreset`。
  - `agent.followup({content:[{type:'text',text:request.prompt}],source:{kind:'user'}})`。
  - `completion = agent.whenIdle()` 后读取 `agent.session.snapshotEvents()` 最后一条 `turn/end`，`completionFromSessionEvents` 映射：
    - completed → `{ok:true}`；
    - error → `{ok:false,error: "<code>: <message>"}`（含 429 等）；
    - max-tokens → 含 "max-tokens" 的失败；aborted(user/disposed/…) → 对应文案；无 turn/end → 失败。
  - 完成/异常都尝试 `handle.dispose()`（finally）。
  - `cancel` → `agent.cancel({kind:"user"})`；`isAlive(sessionId)` → `agents.get(sessionId) !== undefined`。
- `src/index.ts`：`ctx.inject(["agents"], …)` 时创建 `createDshExecutionBackend({agents})` + `ExecutionEngine({service, backend, maxConcurrent:3})`，设置 `service.executionEngine`，并调用 `engine.reconcile()`（接回 queued、对失联 running 置 interrupted）。没有 `agents` 时什么都不做（安全降级）；在 effect dispose 时清除 `service.executionEngine`。
- 这使 `execution.start/stop/retry/resume` 与 UI 的执行按钮在真实 DSH 宿主中有了可用的 backend 路径；仍不会自动接 RunSupervisor/retry policy 等模块。

## 测试

`tests/dsh-execution-backend.test.mjs` 5 项：事件结果映射；create/followup/cancel/isAlive/完成/dispose；resume 优先 & resume 失败回退 create；fake-agents 的 Engine 端到端（execution.start→in_review→accept→done；error outcome→failed+waitingForHuman+reason 含 429）。
`tests/task-center-api.test.mjs` 的 host entry 测试更新了 agents 注入分支（无 agents 时安全降级）。
`npm test` 115/115。

## 仍未验证/限制

- **没有在真实 DSH 宿主上实际跑一次带模型的 execution**：fake agents 只验证接口调用形状；真实模型/provider/权限/preset 可用性和 `turn/end` 事件细节尚未在运行中的隔离宿主验证。`ctx.inject(["agents"])` 与真正的 `ctx.agents` 回调也在测试中用的是结构 stub（host-entry stub 无 agents）。
- Agent preset/permission 实际策略未被 backend 强制执行/验证；仅把 presetId 放入 meta，permission 字段未映射到 DSH 的审批/权限系统。
- 取消后 completion 会以 `{ok:false,error:"user cancelled"}` resolve；ExecutionEngine 的 stop 已先把 outcome 置 canceled，settle 会忽略，但真实宿主仍应确认。
- RunSupervisor lease/heartbeat、retry policy、checkpoint 还没有接入这条新路径。
- `agents.resume` 失败一律回退新会话；没有区分上下文满/会话不可用，也没有验证新会话是否收到 INT-312 handoff prompt。


## 隔离真实宿主尝试（2026-12-20）

见 [m3-host-validation.md](./design/m3-host-validation.md)：DSH 0.3.0-rc.4 / 端口 56793 加载插件并 `execution.start` 成功 queued，真实 `ctx.agents.create` 生成 session、真实 turn/end 失败映射；三个合成任务都因 isolate home 无 provider adapter/凭据而 failed（`UNKNOWN: ... no provider/model`、`NO_ADAPTER`）。未得到成功模型回复，未完成 real host in_review→done 闭环。

## Goal 自动执行（INT-322）

- `createDshExecutionBackend` 新选项 `goals`（service 或 getter；index 通过 `agentCtx.get("goals")` 取 DSH `ctx.goals`）。
- 启动：若 goals 可用，先 `goals.get(agent)`：若已有非 complete goal 且可 clear，则 `goals.clear(agent,{id,revision})`；随后 `goals.create(agent,{objective: request.prompt, maxGoalRounds:20})` **不再调用 `agent.followup`**，让 dsh-goal-round-driver 自动授予后续 round。goals 不可用/创建失败时回退旧 followup 路径。
- 完成：`waitForGoalCompletion(agent, goals,{pollMs,idleGraceMs})` 在每个 `agent.whenIdle()` 后读 goal；`complete`→`{ok:true}`；`blocked`→error `goal blocked: <code> — <message>`；`paused/其它`→error；active armed 则等待下一轮；active disarmed 或 10s 无进展→返回 undefined，交给 `completionFromSessionEvents` 旧逻辑分类。
- options：`goalMaxRounds` (默认20)、`goalPollMs` (100)、`goalIdleGraceMs` (10000)。
- 测试 `tests/dsh-execution-backend.test.mjs` 第6项：已有 paused goal 被 clear → create(objective=prompt,max20)、followup 不调用；active 时 completion 不提前完成；goal 变 complete 后 completion `{ok:true}`、dispose=1。另 Chrome 测会话链接/执行按钮 primary 通过；npm test 152 tests/151 pass/1 skip。
- 注意：未在真实会话中实际点「立即执行」触发模型 goal 多轮（仅 fake goals 单元测试；`ctx.goals` 经 cordis_inspect 确认存在）；若宿主无 goal-round-driver，active armed 在 10s 无进展会回退 last turn/end（没有 turn/end 则 failed），不会有 followup 兜底。需要实测。
