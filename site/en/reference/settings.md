# Settings reference

Open Maintenance → Unified settings and save your changes. Try `read-only` for a first run. Setting a model does not enable AI analysis during scans.

## Defaults

| Key | Default |
| --- | --- |
| `locale` | `zh` |
| `theme` | `auto` |
| `model` | `""` (follow default) |
| `maxConcurrent` | `3` (1–16, subject to workspace isolation) |
| `defaultPermission` | `workspace-write` |
| `defaultIsolation` | `none` |
| `scanEnabled` | `true` |
| `aiEnabled` | `false` |
| `aiBudget` | `10` (0–100) |
| `doneColumnLimit` | `50` (10–500, display only) |
| `dataPath` | `""` (reserved; does not relocate the ledger) |

## Update via the API

`settings.get` returns current and default values. Send this example to the [command endpoint](./api) to change only the default permissions for new tasks:

```json
{ "op": "settings.update", "payload": { "patch": { "defaultPermission": "read-only" } } }
```

Unknown keys, incorrect types or out-of-range values reject the entire update. Values are saved in `ledger.settings.unified`.
