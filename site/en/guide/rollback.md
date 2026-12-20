# Rollback

To return to the old plugins after applying the new ledger:

```bash
node scripts/migrate-v3.mjs rollback --yes --dsh-home "$DSH_HOME"
```

The migrator byte-restores the SK/TB source files from backups and verifies sha256; it deletes the unified ledger if it did not exist before migration. Back up/export new-ledger changes first — rollback discards them.

Full steps and compatibility matrix: `docs/MIGRATION-GUIDE.md`.
