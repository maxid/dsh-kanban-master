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
  找不到 sessionId 时按 cwd 最长路径前缀匹配；再找不到为 `unassigned`。
- 按 session id 去重，SQLite 覆盖同 id 的 v4 文件。单个坏行/坏文件不阻塞其它会话。

## 增量、状态、取消

- `ledger.observation.cache[sessionId] = { sigKey, lastSeq, lastActivityAt }`；incremental 扫描
  跳过 `sigKey` 未变的会话，full 重跑全部。v4 的 sigKey 是文件字节 sha256，SQLite 是
  `[header, event count, last seq, last time]` 的 sha256。
- `ledger.observation.scan` 记录 `state`（`running|done|cancelled|error`）、`mode`、`total`、
  `processed`、`created`、`updated`、`skipped`、`aiCalls`/`aiFallbacks`/`aiBudgetSkipped`、
  `startedAt`/`finishedAt`、`errors`、`recovered`。每次进度都写 ledger ⇒ revision 增长，
  `/kanban-master/api/events` 的 `change` 事件即进度信号。
- 新 scan 遇到上次 `state:"running"` 会标记 `recovered:true` 并继续（重启恢复），不重复任务。
- 取消：`runObservationScan(..., {signal})` 在会话循环检查 AbortSignal；
  `createObservationRunner(service, options)` 返回 `start(mode)/cancel()/running`，一次只允许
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
- **锁定字段**：更新既有任务用 `applyAgentProposal`（INT-203）——`lockedFields` 中的字段不被规则/
  LLM 覆盖；`status` 不会被本引擎改写。新任务由 base Task v3 + proposal 字段组成。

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
- 尚无真正的 LLM provider 绑定；调用方注入 `llm` 函数（测试使用假实现）。

## LLM 绑定与自动扫描（2026-12-21）

- `src/host/observation-llm.ts` 用宿主 `llm.stream({provider, model, system, messages, maxTokens, signal})` 生成 JSON 提案；provider/model 来自 `settings.unified.model`（"provider/model"），失败/非法 JSON 回退规则提案。
- 扫描选项 `aiEnabled` / `maxAiCalls` 支持函数形式，按 `settings.unified.aiBudget` 动态预算；未配置 model 或预算为 0 时不调用 LLM。
- 宿主入口在 `scanEnabled` 为真时每 5 分钟触发一次增量自动扫描（`DSH_KANBAN_MASTER_SCAN_INTERVAL_MS` 可覆盖，测试用）。
