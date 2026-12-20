# 设置参考

`ledger.settings.unified` 保存统一设置（`docs/SETTINGS.md`）：

| 键 | 默认 |
| --- | --- |
| `locale` | `zh` |
| `theme` | `auto` |
| `model` | `""`（跟随默认） |
| `maxConcurrent` | `1`（1..16） |
| `defaultPermission` | `workspace-write` |
| `defaultIsolation` | `none` |
| `scanEnabled` | `true` |
| `aiBudget` | `10`（0..100） |
| `dataPath` | `""` |

命令：`settings.get`、`settings.update {patch}`（严格校验，非法 patch 400 invalid-input 且不写入）；并发串行不丢。**设置面板 UI 尚未实现。**
