# Tool reference

The plugin registers 10 `taskboard_*` tools (schemas and permission/gates in `docs/TOOLS.md`):

`taskboard_list` · `taskboard_get` · `taskboard_create` · `taskboard_update` · `taskboard_move` · `taskboard_comment_add` · `taskboard_comments` · `taskboard_delete` · `taskboard_checklist` · `taskboard_execution_report`

- Transitions are state-machine checked; an agent can never set a task to done.
- Unmet dependencies return `dependency_blocked`; stale versions return `version_conflict`.
- Observation scans/LLM proposals must respect locked fields and source audit.
