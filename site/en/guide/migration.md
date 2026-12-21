# Migrate from Taskboard and Super Kanban

The migrator reads the old boards and creates `dsh-kanban-master.json`. The ledgers are independent after migration. Changes in one will not appear in the others.

## Preview on a copy

Stop DSH and back up its entire data directory. From the built repository, point `DSH_HOME` to a **copy**. Check that it contains your legacy data, such as `dsh-taskboard.json` or `storages/super-kanban/state.json`.

```bash
node scripts/migrate-v3.mjs dry-run --dsh-home "$DSH_HOME"
```

This does not write files. Check `report.counts` and `report.issues`. If counts differ or errors appear, verify the source files and directory before proceeding.

## Apply and verify

Set `DSH_HOME` to the intended destination and repeat the preview. Confirm the path, backup and results. Keep all writers stopped, then run:

```bash
node scripts/migrate-v3.mjs apply --yes --dsh-home "$DSH_HOME"
```

Keep the migration manifest and backups. Enable only the new board and verify workspaces, tasks, dependencies, comments and checklists. If anything is missing, stop editing and consult the [rollback procedure](./rollback).
