# Observation 引擎（INT-206）

`src/host/observation.ts` 把 DSH 会话发现/研判写入统一 Task v3 账本。只读取会话来源；
所有写入都经 `TaskCenterService.store` 的单一串行 ledger writer。

## 会话来源

- **v4 JSONL**：递归扫描 `$DSH_HOME/sessions` 下的 `session.v4.jsonl` 与
  `session.v4.jsonl.zstd`（zstd 解压）。首个 `session` 事件（或文件夹名）给出 id，
  `cwd`/header 用于 workspace 映射。
- **SQLite v3**：`$DSH_HOME/sessions/**/sessions.sqlite`（DSH segment store）。先校验
  `PRAGMA application_id = 0x44535043` 与 `PRAGMA user_version = 3`，再从 `sessions` 读 header、
  `session_events` 读事件；`codec=1` 用 zstd 逐条解压。
- workspace 映射：`$DSH_HOME/storages/workspace.json` 的 `tables.workspaces[*].sessionIds`；
  找不到 sessionId 时按 cwd 最长路径前缀匹配；再找不到为 `unassigned`。同时兼容
  v2 的 `workspaces[*].path` 与 DSH 0.4 v3 的 `environments[defaultEnvironmentId].resources`
  （取第一条 `dir` 资源作为工作区主目录）。
- 按 session id 去重，SQLite 分段存储优先于同 id 的旧文件。跳过冷存储、来源不明的副本、继承的历史消息和已识别的子会话。损坏的来源不会中断整个扫描。

## 增量、状态、取消

- `ledger.observation.cache[sessionId]` 保存来源签名、工作区、事件位置及人工修改判断所需的字段摘要。v4 用文件标识、长度和时间戳，原生 SQLite 用分段标识及事件水位，同时考虑会话投影及工作区映射。增量跳过未变来源，全量重读指定范围。
- `ledger.observation.scan` 记录 `state`（`running|done|cancelled|error`）、`mode`、`total`、
  `processed`、`created`、`updated`、`skipped`、`aiCalls`/`aiFallbacks`/`aiBudgetSkipped`、
  `startedAt`/`finishedAt`、`errors`、`recovered`。规则扫描最多每批 32 条提交一次，进度经 SSE 推送；无变化的正常增量不写盘。
- 新 scan 遇到上次 `state:"running"` 会标记 `recovered:true` 并继续（重启恢复），不重复任务。
- 取消：`runObservationScan(..., {signal})` 在会话循环检查 AbortSignal；
  `createObservationRunner(service, options)` 返回 `start(mode, workspaceId?)/cancel()/running`，一次只允许
  一个扫描。host 把它挂在 `service.observationRunner` 上，可通过 service 命令
  `observation.scan.start` / `observation.scan.cancel` 调用（`POST /kanban-master/api/command`）。
  取消后 state=cancelled，已完成会话的 cache 保留，下一次 incremental 继续未完成部分。

## 规则与 LLM 研判

- 规则（始终可用）：标题来自会话标题或首条用户消息；description、goal、`progress`（todo 进度）、
  `subtasks`、`nextSteps`（未完成 todo）、`keyFacts`、`evidence`（用户消息 quote + seq/time）、
  `attention:"review"`（有未完成 todo）、`sessions`、`primarySessionId`。
- LLM：`options.llm(session)` 可返回与上面同名的字段（`ObservationProposal`），合并覆盖规则字段。
  `aiEnabled` 默认 = 是否提供 llm。`maxAiCalls` 是本轮预算（默认 20）。
  - `aiEnabled:false` → 不调用模型，规则建卡；
  - 有 `aiEnabled` 但无 `llm`（无模型）→ 规则 + `aiFallbacks`；
  - llm 抛错 → 该会话走规则 + `aiFallbacks`；
  - 超预算 → 规则 + `aiBudgetSkipped`。
  任何降级都不会阻塞看板或中断整个扫描。`ledger.observation.ai.calls` 累计实际调用数。
- 脱敏：`redactSecrets` 对常见 sk-/ghp_/xox-/Bearer/token=/password= 形式替换 `[REDACTED]`；
  规则 proposal 的 title/description/evidence 等均使用脱敏后的文本。证据 quote 来自实际消息
  （脱敏后与原消息同一文本转换），seq/time/sessionId 一并保存。
- **人工修改保护**：更新既有任务用 `applyAgentProposal`，不覆盖 `lockedFields` 或状态。比较上次提案摘要，保留人工修改的标题、描述和关注标记。执行卡和迁移卡已有内容不被会话提案替换。

## 去重与 INT-101 规则

一个会话被以下任一引用命中即视为已有任务，不新建卡：
`primarySessionId`、`sessions[].id`、`claimedBy`、`executions[].sessionId`、
`execution.reuseSessionId`/`autoReuseSessionId`。此时用 `applyAgentProposal` **补充**该任务的
未锁字段，合并 `sessions`；不会复制卡。
没有统一任务引用、但同 `$DSH_HOME/dsh-taskboard.json`（schemaVersion 1）执行会话集合命中
（executions/claimedBy/reuse）时，视为旧插件的执行会话：**跳过自动建卡**，与 INT-101 的去重规则
一致。该 legacy 账本只读。

## 限制（M2）

- 观察只产生/更新 `origin:"session"` 的 backlog 任务，不改用户/执行任务状态；没有多任务拆分或
  完整 SK 的 merge-scoring/title-heuristics。
- `/kanban-master/api/command` 的 `observation.scan.start` 在当前实现中会等待扫描完成再返回；
  cancel 从另一路 HTTP 并发调用可中止（一次只能一个扫描）。

## LLM 绑定与自动扫描（2026-12-21）

- `src/host/observation-llm.ts` 用宿主 `llm.stream({provider, model, system, messages, maxTokens, signal})` 生成 JSON 提案；provider/model 来自 `settings.unified.model`（"provider/model"），失败/非法 JSON 回退规则提案。
- 宿主 `settings.unified.aiEnabled` 默认关闭。只有明确开启、配置模型且预算为正时才调用 LLM。扫描取消和单次调用超时会向宿主传递中止信号；模型等待期间来源变化则丢弃过期结果。
- 宿主入口在 `scanEnabled` 为真时每 5 分钟触发一次增量自动扫描（`DSH_KANBAN_MASTER_SCAN_INTERVAL_MS` 可覆盖，测试用）。
