# Settings reference

`ledger.settings.unified` stores unified settings (`docs/SETTINGS.md`):

| Key | Default |
| --- | --- |
| `locale` | `zh` |
| `theme` | `auto` |
| `model` | `""` (follow default) |
| `maxConcurrent` | `1` (1..16) |
| `defaultPermission` | `workspace-write` |
| `defaultIsolation` | `none` |
| `scanEnabled` | `true` |
| `aiBudget` | `10` (0..100) |
| `dataPath` | `""` |

Commands: `settings.get`, `settings.update {patch}` (strict validation; invalid patch → 400 invalid-input with no write); concurrent patches are serialized. **A settings panel UI is not implemented yet.**
