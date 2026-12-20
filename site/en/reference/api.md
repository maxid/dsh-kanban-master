# API reference

The `task-center` owner-only HTTP API (all routes need an owner session):

| Route | Meaning |
| --- | --- |
| `GET /task-center/api/health` | `{ok:true,revision}` |
| `GET /task-center/api/state` | `{ok,revision,ledger}` |
| `GET /task-center/api/tasks` | optional `status`/`workspaceId` filters |
| `GET /task-center/api/tasks/:id` | one task |
| `GET /task-center/api/events` | SSE: `hello`/`snapshot`/`change`, `id: revision`, supports `Last-Event-ID`/`?since=` |
| `POST /task-center/api/command` | `{op,payload}` → `{ok,data,revision}` |

Common ops: `task.create/update/move/claim/comment_add/checklist/accept/reject/release/delete`, `execution.start/stop/retry/resume`, `settings.get/update`, `observation.scan.start/cancel`.
Legacy prefixes `/super-kanban/api/state` and `/dsh-taskboard/state`: read-only 200; non-GET 405 `read-only-compat`. Full contract: `docs/CONTRACT.md`.
