# Security and data boundaries

- Every HTTP API is owner-only: without an owner session it returns 401/403 (tested).
- Legacy prefixes are read-only compatibility; no write/bypass channel.
- The UI only calls same-origin `/kanban-master/api/state` and `/command`; Chrome tests assert no external requests.
- Observation and checkpoint/handoff redact `sk-…`/Bearer/password and similar secrets.
- AI calls can be disabled; without a key or on failure we fall back to local rules.
- A full dependency-license audit and real-host interruption recovery are still missing.

See `docs/M4-RELEASE-READINESS.md`.
