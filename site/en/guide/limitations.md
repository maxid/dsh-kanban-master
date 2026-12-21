# Known limitations

This is a technical preview. Try model access, file permissions and manual review in a test workspace before using it for daily work.

## Before a run

- Execution depends on a working host model, configuration and permissions. Isolated tests cannot verify your model setup.
- Parallel runs still queue when tasks share a non-isolated directory. Check the Git workspace if isolation fails.
- Schedule shows the next known recurrence. The scheduler does not run while the host is off. Check for missed windows after restarting.

## Data and interface

- [Import](./transfer) accepts only Kanban Master JSON exports and native v3 ledger backups. CSV is for inspection only. JSON excludes attachment files.
- [Restoring a backup](./backups) does not replay earlier runs. Check paused batches, unfinished work and schedules.
- Approvals, quick chat and English interface coverage are incomplete.
