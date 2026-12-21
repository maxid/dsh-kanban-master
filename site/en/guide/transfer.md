# Import and export

Use **Maintenance → Import / Export** to save a board or move tasks to another device. Exports cover all workspaces, regardless of your current filters.

## Choose an export format

- **JSON** includes tasks, dependencies, comments, execution history and settings. You can import it again. Attachments include metadata only, not file contents.
- **CSV** lists fields such as title, status and priority for spreadsheets. It cannot be imported.

Exports may contain session excerpts and local paths. [Keep them private](../reference/security).

## Preview an import

1. Save a JSON export of the current board. Select a Kanban Master JSON export or a native v3 ledger backup, or paste its JSON.
2. Choose a mode and click **Preview import**. Previewing does not change the board.
3. Check how many tasks will be added, updated, left unchanged or removed. Click **Confirm import**. Editing the input or switching modes requires a new preview.

**Merge tasks** overwrites matching task IDs and adds new tasks. It keeps other tasks and current settings.

**Replace the entire ledger** overwrites settings and removes tasks missing from the file. Choose this only to restore a complete snapshot.

Stop affected queued and running tasks first. Cancel a confirmed batch before merging changes to its tasks. After import, [check schedules and unfinished runs](./backups).
