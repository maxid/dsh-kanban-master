# Execution and acceptance

- State machine: `todo → in_progress → in_review → done`; only `task.accept` (user) can enter `done`.
- **Accept**: `task.accept {id, ifVersion, confirmUnchecked?}`. Unchecked checklist items without `confirmUnchecked:true` return 409 `unchecked-checklist`; success writes `completionBasis:"user"`, `review.acceptedBy/reportExecutionId` and an `accepted` history entry.
- **Reject**: `task.reject {reason}` → `in_review → in_progress`; the next execution prompt includes the rejection reason.
- **Execution actions**: `execution.start / stop / retry / resume` require `service.executionEngine`; without it they return 501 `not-configured`.
- **Execution groups**: serial/parallel planning exists (`docs/EXECUTION-GROUPS.md`) but is not wired to UI/API/Engine.
- **Reliability**: lease/adopt, checkpoint/handoff and retry policies are standalone modules — **not yet connected to the ExecutionEngine dispatch** (see limitations).
