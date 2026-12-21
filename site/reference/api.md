# API 参考

从已有的 DSH 所有者会话访问同源接口。要列出待办，用 `GET /kanban-master/api/tasks?status=todo`；如果还需要设置、扫描状态和执行组，读取完整快照。

## 读取和订阅

| 路由 | 说明 |
| --- | --- |
| `GET /kanban-master/api/health` | `{ok:true,revision}` |
| `GET /kanban-master/api/state` | 账本、版本及 `dependencyBlocks`（按任务列出的未满足前置条件，与 `task.blocked` 手动标记分开） |
| `GET /kanban-master/api/workspaces` | 宿主工作区列表 |
| `GET /kanban-master/api/tasks` | 可按 `status`/`workspaceId` 过滤 |
| `GET /kanban-master/api/tasks/:id` | 单个任务 |
| `GET /kanban-master/api/events` | SSE：`hello`/`snapshot`/`change`，`id: revision`，支持 `Last-Event-ID`/`?since=` |
| `POST /kanban-master/api/command` | `{op,payload}` → `{ok,data,revision}` |

## 命令示例

向 `/kanban-master/api/command` 发送 JSON。将示例 ID 换成实际工作区 ID。预览不会启动任务。

```json
{ "op": "group.preview", "payload": { "workspaceId": "demo-workspace" } }
```

- **任务**：`task.create`、`task.update`、`task.move`、`task.accept`、`task.reject`、`task.delete`、`task.restore`。修改已有卡片时按命令要求传入其 `ifVersion`。版本冲突时先重新读取。
- **运行**：`execution.start`、`execution.stop`、`execution.retry`、`execution.resume`。执行组使用 `group.create`、`group.update` 和 `group.cancel`。规划不等于派发，详见[确认范围](../guide/execution)。
- **扫描和设置**：`observation.scan.start`、`observation.scan.cancel`、`settings.get`、[`settings.update`](./settings)。

旧接口 `/super-kanban/api/state` 和 `/dsh-taskboard/state` 仅提供只读兼容，非 GET 请求返回 405。
