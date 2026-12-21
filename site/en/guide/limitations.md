# Known limitations

This is a source preview. Try model access, file permissions and manual review in a test workspace before using it for daily work.

## Before a run

- Execution depends on a working host model, configuration and permissions. Isolated tests cannot verify your model setup.
- Parallel runs still queue when tasks share a non-isolated directory. Check the Git workspace if isolation fails.
- Schedule shows the next known recurrence. The scheduler does not run while the host is off. Check for missed windows after restarting.

## Before migrating

- Old and new boards do not stay in sync. Import and restore do not replay historical runs. Review paused groups and unfinished work after restoring.
- Approvals, quick chat, binary attachments and complete English coverage are not at parity with the original plugins. Use CSV for inspection and JSON for backup.

See [migration](./migration) and [rollback precautions](./rollback).
