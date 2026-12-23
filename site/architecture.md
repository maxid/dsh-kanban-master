# 架构

同一张任务卡会出现在看板、日程和时间线里。这些视图都从本地账本 `$DSH_HOME/dsh-kanban-master.sqlite` 获取数据（首次启动会自动迁移 v0.1.0 的 JSON 台账并保留备份），不需要在视图之间复制任务。

<img src="/architecture.svg" alt="DSH 会话进入本地任务账本，Agent 执行后交由人验收" width="1200" height="520">

## 写入与刷新

扫描器从 DSH 会话提取任务和证据。看板使用 [HTTP 命令](./reference/api)，会话使用 [`kanban_` 工具](./reference/tools)。写入经 `LedgerStore` 排队，按任务版本检测冲突。客户端通过 SSE 收到变更后增量刷新变化任务；设置等全局变更或历史缺口会回退完整快照。

## 调度与验收

调度器检查运行时间，执行组检查已确认的任务、依赖和可用名额。`ExecutionEngine` 负责入队、启动宿主会话、记录尝试和重试。会话结果和执行报告回到卡片，只有[人工验收](./guide/execution)才会把任务标为完成。
