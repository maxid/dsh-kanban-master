# Architecture

The unified task center is made of a Task v3 ledger, TaskCenterService, the HTTP/SSE contract, taskboard_* tools, an observation engine, ExecutionEngine, scheduler, dependency gates, Git isolation and the unified UI.

- **One source of truth**: `$DSH_HOME/dsh-kanban-master.json`.
- **Write gate**: version checks and serialized writes; only a human may move a task to done.
- **Compatibility window**: old API prefixes are read-only 200; writes return 405.

Full design and task specs live in the repository `docs/design/`.
