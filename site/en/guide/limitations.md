# Known limitations

**Status: work in progress; not release-ready.** The 2026-12-20 M4 readiness report concludes “not shippable”. Main gaps:

- No real DSH agent ExecutionBackend wired into ExecutionEngine / index.ts; no real-host end-to-end loop verified.
- RunSupervisor/retry/checkpoint/execution-group are not connected to Engine dispatch; groups have no UI/API; leases and retries do not run automatically.
- INT-309 approvals, notes, quick chat and resume drafts are not ported; i18n/dark a11y checks and settings UI are incomplete.
- External sync (Jira/ZenTao/TAPD) is not ported; templates, binary attachments, health diagnostics, settings import/export and CSV import are missing.
- No real-host interruption drill and no real old-plugin uninstall test; DOC-03~05 are pending.
- Wait for human acceptance before production use.

Full list: [M4-RELEASE-READINESS.md](https://github.com/maxid/dsh-kanban-master/blob/main/docs/M4-RELEASE-READINESS.md).
