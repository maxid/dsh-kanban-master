# Agent tools

The DSH host registers these tools under `kanban_` to keep them distinct from the old `taskboard_` tools. Read the card before editing so a recent user change is not overwritten.

## Typical sequence

1. Filter tasks by workspace and status with `kanban_list`. Call `kanban_get` for details, version and checklist item IDs.
2. Use `kanban_create` to add a card and `kanban_update` to edit it. Claim a Todo task with `kanban_move` to In progress.
3. Read discussion with `kanban_comments`, append notes with `kanban_comment_add` and add or check criteria with `kanban_checklist`.
4. Submit a summary, changed files, checks and risks with `kanban_execution_report`. Move the task to In review for a human decision.
5. To remove a task, `kanban_delete` sends it to the recycle bin.

## Common responses

- `version_conflict`: reread the task, compare changes and submit the new `ifVersion`.
- `dependency_blocked`: inspect pending prerequisites.
- `forbidden`: check ownership and permissions. Agents cannot set `done`, even with a complete checklist.
