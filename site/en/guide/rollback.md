# Rollback

This reverses a [migration](./migration) applied with `apply`, not ordinary task edits. For deleted tasks, try the recycle bin in Maintenance first.

::: danger Rollback overwrites files
Stop DSH and all writers. Save a separate copy of the current data directory. Rollback restores the original files and removes a unified ledger created by migration. Later edits are not merged into the old boards.
:::

Check that `DSH_HOME` points to the migrated directory and that the manifest and backups are intact. From the same repository, run:

```bash
node scripts/migrate-v3.mjs rollback --yes --dsh-home "$DSH_HOME"
```

Wait for file verification to succeed before disabling the new plugin and re-enabling the old boards. Check familiar tasks, prerequisites and comments before resuming edits. If verification fails, preserve the files and backups.
