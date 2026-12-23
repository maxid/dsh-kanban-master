# Reference

The board and agents share one task ledger but have different permissions. Use the host interfaces instead of editing live ledger databases or files.

## Choose an interface

- **Building a client?** Use the [HTTP API](./api) to query tasks, send commands and subscribe to changes. `revision` identifies a ledger snapshot; `version` protects edits to a single card.
- **Working in a DSH session?** Use [agent tools](./tools) to list and claim tasks, check criteria and submit reports. Agents cannot approve their own work.
- **Changing defaults?** See [settings](./settings) for execution models, optional AI analysis and concurrency limits.

Read [security and privacy](./security) before connecting a client. See [architecture](../architecture) for the data flow from sessions to acceptance.
