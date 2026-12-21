# API reference

Use the same-origin API from a DSH owner session. List Todo cards with `GET /kanban-master/api/tasks?status=todo`. Read the full snapshot when you also need settings, scan state and execution groups.

## Queries and subscriptions

| Route | Meaning |
| --- | --- |
| `GET /kanban-master/api/health` | `{ok:true,revision}` |
| `GET /kanban-master/api/state` | ledger, revision and `dependencyBlocks` (unmet prerequisites per task, separate from the manual `task.blocked` flag) |
| `GET /kanban-master/api/workspaces` | available host workspaces |
| `GET /kanban-master/api/tasks` | optional `status`/`workspaceId` filters |
| `GET /kanban-master/api/tasks/:id` | one task |
| `GET /kanban-master/api/events` | SSE: `hello`/`snapshot`/`change`, `id: revision`, supports `Last-Event-ID`/`?since=` |
| `POST /kanban-master/api/command` | `{op,payload}` → `{ok,data,revision}` |

## Command example

POST JSON to `/kanban-master/api/command`. Replace the sample ID with a real workspace ID. This preview does not start any tasks.

```json
{ "op": "group.preview", "payload": { "workspaceId": "demo-workspace" } }
```

- **Cards:** `task.create`, `task.update`, `task.move`, `task.accept`, `task.reject`, `task.delete` and `task.restore`. Supply `ifVersion` when required. Reread the card on conflict.
- **Runs:** `execution.start`, `execution.stop`, `execution.retry` and `execution.resume`. Manage groups with `group.create`, `group.update` and `group.cancel`. A plan alone does not dispatch work. See [batch confirmation](../guide/execution).
- **Scans and configuration:** `observation.scan.start`, `observation.scan.cancel`, `settings.get` and [`settings.update`](./settings).

Legacy endpoints `/super-kanban/api/state` and `/dsh-taskboard/state` are read-only. Non-GET requests return 405.
