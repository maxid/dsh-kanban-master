# 设置参考

在「维护 → 统一设置」调整默认值并保存。第一次体验可把默认权限切换为 `read-only`。设置模型不会自动开启扫描时的 AI 研判。

## 默认值

| 键 | 默认 |
| --- | --- |
| `locale` | `zh` |
| `theme` | `auto` |
| `model` | `""`（跟随默认） |
| `maxConcurrent` | `3`（1–16，受工作区隔离限制） |
| `defaultPermission` | `workspace-write` |
| `defaultIsolation` | `none` |
| `scanEnabled` | `true` |
| `aiEnabled` | `false` |
| `aiBudget` | `10`（0–100） |
| `doneColumnLimit` | `50`（10–500，只限制已完成列展示） |
| `dataPath` | `""`（保留字段，修改它不会搬迁账本） |

## 通过接口修改

`settings.get` 返回当前设置及默认值。向[命令接口](./api)发送以下内容，只更改新任务的默认权限：

```json
{ "op": "settings.update", "payload": { "patch": { "defaultPermission": "read-only" } } }
```

未知字段、类型错误或数值越界会导致整次更新失败，不会部分保存。配置保存在 `ledger.settings.unified` 中。
