# API reference

The `task-center` owner-only HTTP API (all routes need an owner session):

| Route | Meaning |
| --- | --- |
| `GET /kanban-master/api/health` | `{ok:true,revision}` |
| `GET /kanban-master/api/state` | `{ok,revision,ledger}` |
| `GET /kanban-master/api/tasks` | optional `status`/`workspaceId` filters |
| `GET /kanban-master/api/tasks/:id` | one task |
| `GET /kanban-master/api/events` | SSE: `hello`/`snapshot`/`change`, `id: revision`, supports `Last-Event-ID`/`?since=` |
| `POST /kanban-master/api/command` | `{op,payload}` → `{ok,data,revision}` |

Common ops: `task.create/update/move/claim/comment_add/checklist/accept/reject/release/delete`, `execution.start/stop/retry/resume`, `settings.get/update`, `observation.scan.start/cancel`.
Legacy prefixes `/super-kanban/api/state` and `/dsh-taskboard/state`: read-only 200; non-GET 405 `read-only-compat`. Full contract: `docs/CONTRACT.md`.
