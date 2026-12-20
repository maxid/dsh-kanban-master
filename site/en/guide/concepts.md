# Core concepts

- **Task v3 ledger**: single source of truth at `$DSH_HOME/dsh-kanban-master.json`; every task carries `version`; writes compare `ifVersion`; one serialized writer.
- **Status**: `backlog → todo → in_progress → in_review → done` (plus canceled / archived / trash). Only a human can move a task to `done`; agents cannot.
- **Observation**: session sources → local rules / optional AI → task proposals; `completionBasis:"ai-suggestion"` must be shown as pending human confirmation.
- **Execution**: injectable ExecutionEngine backend + FIFO queue; scheduler supports cron/runAt, missed-window skips and periodic policies.
- **Gates**: `blockedBy` prerequisites, `waitingForHuman` (independent from blocked), and agent/manual/scheduled/review dependency gates.
- **Acceptance**: when checklist items are unchecked, acceptance needs `confirmUnchecked`; the rejection reason goes to the next execution prompt.

Sources: `docs/CONTRACT.md`, `docs/GATES.md`, `docs/EXECUTION.md`.
