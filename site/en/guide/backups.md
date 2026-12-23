# Backup and restore

For a single deleted card, open **Maintenance → Recycle bin** and click **Restore** on that task. Other tasks and settings stay intact.

## Restore a whole board

Starting in v0.2.0, the ledger is stored in `$DSH_HOME/dsh-kanban-master.sqlite`; on first start a v0.1.0 JSON ledger is migrated automatically with a byte-for-byte backup kept. The SQLite ledger takes automatic snapshots periodically (at most once every five minutes by default) and forces a backup before imports and restores. **Maintenance → Backup and restore** shows recent backups (8 kept by default), newest first. Save a separate [JSON export](./transfer) for long-term storage.

1. Stop queued and running tasks and export the current board to keep a copy.
2. Use the revision and timestamp in the filename to find a backup from before the unwanted change.
3. Click **Restore**. **This immediately replaces the entire ledger**, including tasks and settings. The plugin backs up the current state first and assigns a new revision to the restored ledger.

For a backup from a different device, use [Import and export](./transfer), select **Replace the entire ledger** and preview before confirming.

## What to check afterwards

- Check workspaces, tasks and dependencies. Restoring the board does not restore files in your workspace.
- Unfinished batches are paused. Queued, running and retrying attempts are marked interrupted. Check the original session before retrying.
- Verify scheduled times and settings before clearing the hold on scheduled to-do tasks.
