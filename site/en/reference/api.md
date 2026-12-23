# API reference

Use the same-origin API from a DSH owner session. List Todo cards with `GET /kanban-master/api/tasks?status=todo`. Read the full snapshot when you also need settings, scan state and execution groups.

## Queries and subscriptions

| Route | Meaning |
| --- | --- |
| `GET /kanban-master/api/health` | `{ok:true,revision}` |
| `GET /kanban-master/api/state` | ledger, revision and `dependencyBlocks` (unmet prerequisites per task, separate from the manual `task.blocked` flag) |
| `GET /kanban-master/api/workspaces` | available host workspaces |
| `GET /kanban-master/api/tasks` | optional `status`/`workspaceId` filters; with `limit` (1..500)/`cursor` returns paged `{tasks,total,nextCursor}`, otherwise the legacy full `{tasks}` response |
| `GET /kanban-master/api/tasks/:id` | one task |
| `GET /kanban-master/api/changes?since=<revision>` | incremental changes: `{resync,tasks,deleted,dependencyBlocks}`; fall back to `/state` when `resync:true` |
| `GET /kanban-master/api/events` | SSE: `hello`/`snapshot`/`change`, `id: revision`, supports `Last-Event-ID`/`?since=`; after `change`, call `/changes?since=` with the old revision for an incremental patch |
| `POST /kanban-master/api/command` | `{op,payload}` → `{ok,data,revision}` |

## Command example

POST JSON to `/kanban-master/api/command`. Replace the sample ID with a real workspace ID. This preview does not start any tasks.

```json
{ "op": "group.preview", "payload": { "workspaceId": "demo-workspace" } }
```

- **Cards:** `task.create`, `task.update`, `task.move`, `task.accept`, `task.reject`, `task.delete` and `task.restore`. Supply `ifVersion` when required. Reread the card on conflict.
- **Runs:** `execution.start`, `execution.stop`, `execution.retry` and `execution.resume`. Manage groups with `group.create`, `group.update` and `group.cancel`. A plan alone does not dispatch work. See [batch confirmation](../guide/execution).
- **In progress automation:** call `progress.preview` for a workspace, then `progress.update` with `workspaceId`, `policy` (`serial` or `parallel`) and the ordered `confirmed` array of `id` and `version` pairs. Use `manual` to pause the automatic queue.
- **Scans and configuration:** `observation.scan.start`, `observation.scan.cancel`, `settings.get` and [`settings.update`](./settings).

Compatibility endpoints `/super-kanban/api/state` and `/dsh-taskboard/state` are read-only. Non-GET requests return 405.

## Import, export and backups

- `GET /kanban-master/api/export?format=json` downloads the Kanban Master ledger. Use `format=csv` for an export-only task summary.
- `POST /kanban-master/api/import/preview` accepts `{input, mode}`. Supply a Kanban Master JSON export or native v3 ledger backup and choose `merge` or `replace`. Check `preview.ok` and `preview.removedCount`. HTTP 200 alone does not indicate a valid file.
- `POST /kanban-master/api/import/apply` revalidates the same request body before writing. Unsupported formats return 400.
- Send `backup.list` to `/kanban-master/api/command` to list backups (legacy `.bak.json` and SQLite `.bak.sqlite`). Use `backup.restore` with `{file}` to [restore the entire ledger](../guide/backups).
