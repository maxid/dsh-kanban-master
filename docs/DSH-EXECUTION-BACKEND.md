# 真实 DSH Agent ExecutionBackend（INT-316）

`src/host/dsh-execution-backend.ts` 实现 `ExecutionBackend`，直接使用 DSH 的 `ctx.agents`（来自 `@deepseek-ai/dsh-agent`）：

- `src/index.ts` 注入 `agents` 后装配执行引擎、租约、重试、定时器及执行组。无 `agents` 时不能派发。启动对账后恢复队列、重试计时和已确认的执行组。
- 任务指定模型优先，其次是统一设置中的 `provider/model` 和 DSH 的 `agentDefaultModel.currentSelection()`。每次派发重新读取，并在 Goal 或 followup 前设置和核对模型。执行记录保存本次模型，不改任务默认值。没有可用配置时只允许沿用续跑会话已记录的模型，不创建缺失模型的新会话。
- 从 `agentPresets.resolve` 获取 preset，创建和恢复时通过 `setup` 实际挂载。向 Goal 或 followup 传递提示之前，宿主通过 `permissionPresets.set` 设置会话权限，失败则终止。
- 取得 `sessions.get(agent.id)` 的活动会话，使用 `sessionTitle.rename` 写入任务标题。续跑仅补齐空标题；标题服务不可用时仍可执行。启动 Goal 或发送首条消息前先落账会话、模型和认领信息，再检查取消状态。
- `progressPolicies` 按工作区启用持续调度。宿主重启后，仍有有效租约或正在由 `sessionAutoResume` 恢复、等待用户决策的任务暂不接管，之后每 10 秒复查。对存活的会话重新监听结果；已中断的任务通过检查点自动续跑，最多 3 次，手动停止不续跑。
- 普通会话使用工作区主目录并尝试 `attachSession`：DSH 0.4 通过工作区的 `defaultEnvironmentId` 调用 `workspaceRegistry.environments.mainDirectory()` 读取主目录，DSH 0.3 回退到 `Workspace.path`。成功准备的隔离任务使用 worktree 作为 cwd；DSH 0.3 要求注册根目录与 cwd 一致，这类会话从任务详情按 ID 打开（DSH 0.4 按工作区 id 归属会话，仍保持 worktree 会话不加入原工作区）。执行组或自动执行工作区的隔离准备失败时不回退到原目录；手动模式单任务保留原有非 Git 降级行为。
- 从待规划或待办拖到进行中、立即执行：任务已有执行记录及会话 ID 时复用该会话（按手动重试语义写入 `retryFrom`，暂停的 Goal 会按 `goalId` 恢复），只有首次执行才新建独立会话。`primarySessionId`、`createdBy.sessionId` 只用来追溯来源。
- 手动重试、自动重试、继续并重置预算、续跑以及带历史会话的立即执行/拖入进行中，都沿用最近一次执行的会话 ID。桌面端已打开的空闲会话直接复用，不接管其生命周期；否则用 `agents.resume` 恢复。原会话仍忙、被锁定或临时读取失败时不另开会话。没有原会话、会话已归档或删除、cwd 或 preset 不兼容时才新建；后续重试沿用替代会话。
- 任务执行完成或被用户停止后，backend 不再 dispose 仍归插件所有的 DSH 会话句柄：DSH 在 `session/disposed` 时会从桌面侧栏移除会话行，提前释放会让会话“消失”并迫使下一次重试重新打开。句柄由 `backend.dispose()` 在插件卸载时统一释放；桌面端自己持有的会话保持借用、不触碰其生命周期。

- 任务指定 `subagent`（`codex` / `claude-code`）时，执行提示词要求 DSH 父会话调用对应原生委派工具（`subagent_codex` / `subagent_claude_code`）完成主体工作；DSH 子智能体为一次性外部执行，不继承父会话上下文，完成后以通知返回父会话。子智能体权限与模型由 DSH 子智能体插件配置决定，看板 `permission`/`model` 仍作用于父会话。任务修改 `subagent` 后重试/续跑会新建会话，而不是恢复旧委派目标的 Goal。

## 测试

`tests/dsh-execution-backend.test.mjs` 使用模拟 agents、goals 和宿主服务，覆盖创建、恢复、权限、挂载、取消与结果判定。真实 provider 成功回复及其权限边界仍需本机验收。


## 隔离真实宿主尝试（2026-12-20）

见 [m3-host-validation.md](./archive/design/m3-host-validation.md)：DSH 0.3.0-rc.4 / 端口 56793 加载插件并 `execution.start` 成功 queued，真实 `ctx.agents.create` 生成 session、真实 turn/end 失败映射；三个合成任务都因 isolate home 无 provider adapter/凭据而 failed（`UNKNOWN: ... no provider/model`、`NO_ADAPTER`）。未得到成功模型回复，未完成 real host in_review→done 闭环。

## Goal 自动执行（INT-322）

- `createDshExecutionBackend` 新选项 `goals`（service 或 getter；index 通过 `agentCtx.get("goals")` 取 DSH `ctx.goals`）。
- 启动：优先 `goals.create(agent,{objective: request.prompt, maxGoalRounds:20})`。没有可用 Goal 服务或创建失败且没有已激活的 Goal 时，仅发送一次带 id 和 role 的 `followup`。
- 重试：DSH 在 `agent/error` 后可能保留 `active + disarmed` 的「待继续的目标」。结算时记录 `goalId`，下次在同一执行会话核对目标归属（旧记录按提示中的任务 ID 匹配），落账后复查版本，用 `goals.resume(agent, {id, revision})` 重新激活。由 DSH 继续下一轮，不清除目标、不重发提示。版本冲突或恢复失败时保留原目标，等待人工。
- 自动重试不会恢复暂停、阻塞、已激活或轮次耗尽的目标。手动重试可恢复仍有轮次的暂停或阻塞目标。「继续并重置预算」只重置看板预算，不重置 DSH 目标轮次。
- 完成：只检查此次派发之后的事件。使用 Goal 时必须是同一个 Goal 达到 `complete` 且本次没有失败轮次；暂停、阻塞、失去目标、解除激活或空闲期间长期无进展均按失败处理。普通 followup 则按本次 `turn/end` 判定。
- 停止：先落账取消（记录当前 `goalId` 供重试恢复），再通过 `goals.pause(agent, {id, revision})` 把本次 Goal 持久暂停（phase=paused、activation=disarmed；服务不支持 pause 时退回 disarm）并调用 `agent.cancel({kind:"user"},{keepInbox:true})` 取消当前 turn；会话不归档也不 dispose，左侧工作区会话列表保持可见，任务保持在原泳道；迟到的成功不能覆盖用户取消。手动重试可按 `goalId` 恢复该暂停目标。
- options：`goalMaxRounds` (默认20)、`goalPollMs` (100)、`goalIdleGraceMs` (10000)。
