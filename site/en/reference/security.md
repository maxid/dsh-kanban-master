# Security and data boundaries

The ledger can contain session excerpts, prompts, workspace paths and reports. Protect it, exports and migration backups as you would your source code.

## When does the plugin use a model?

Scans use local rules by default. A scan can send related content to a model only when AI analysis is enabled, a model is configured and the budget is positive. Running an agent is separate: it still uses the host model when scan analysis is off. Redaction cannot guarantee that all sensitive data is removed.

## Permissions and acceptance

The board uses same-origin HTTP and event streams with a DSH owner session. Legacy compatibility endpoints are read-only. Session tools cannot approve work on a user's behalf.

Start with read-only permissions. For writes, verify the working directory and isolation settings. A Git worktree separates directories, not operating system privileges.
