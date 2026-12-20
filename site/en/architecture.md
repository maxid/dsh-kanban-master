# Architecture

The unified task center is made of a Task v3 ledger, TaskCenterService, the HTTP/SSE contract, taskboard_* tools, an observation engine, ExecutionEngine, scheduler, dependency gates, Git isolation and the unified UI.

- **One source of truth**: `$DSH_HOME/dsh-kanban-master.json`.
- **Write gate**: version checks and serialized writes; only a human may move a task to done.
- **Compatibility window**: old API prefixes are read-only 200; writes return 405.

Full design and task specs live in the repository `docs/design/`.


<figure>
<img src="/architecture.svg" alt="Unified task center architecture: TaskCenterService, HTTP/SSE, UI, observation, execution and Git isolation on one ledger." width="1200" height="680" loading="lazy">
<figcaption>新绘制架构图；合成设计图，无真实数据。</figcaption>
</figure>
