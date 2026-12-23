# SQLite 账本基准（1k / 10k / 100k 任务）

- 日期：2026-12-23
- 环境：macOS Darwin 27.2.0（arm64），Node.js v24.14.1，内置 `node:sqlite`
- 命令：`npm run bench:ledger:sqlite`（等价于 `node scripts/bench-ledger-sqlite.mjs --counts=1000,10000,100000`）
- 数据：临时目录中生成合成基础任务（无评论/执行历史/产出），不读取或写入任何真实用户数据。

## 结果

| 任务数 | SQLite 文件 | JSON 体积 | 冷加载 | 单任务更新中位数 / P95 | settings 更新 | 分页第 1/2 页 | `/changes` 增量 | 迁移（JSON→SQLite） | RSS |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1,000 | 0.64 MB | 0.54 MB | 3.3 ms | 0.1 / 0.2 ms | 0.1 ms | 0.3 / 0.1 ms | 0.42 ms | 52.1 ms | 73 MB |
| 10,000 | 6.09 MB | 5.38 MB | 25.4 ms | 0.1 / 0.2 ms | 0.1 ms | 0.2 / 0.2 ms | 0.57 ms | 162.9 ms | 167 MB |
| 100,000 | 61.07 MB | 53.91 MB | 315.1 ms | 0.2 / 0.3 ms | 0.2 ms | 0.2 / 0.1 ms | 3.57 ms | 1,362.8 ms | 823 MB |

补充指标：

- `seedMs`（通过一次写入生成全部任务）：1k 13.6 ms、10k 109 ms、100k 1,031.5 ms。
- WAL 文件：约 0.96-0.98 MB（最后一次提交后、关闭连接前观测）。
- 100k 任务时单任务更新和 settings 更新均低于 1 ms；客户端 SSE 刷新不再拉取 54 MB 全量 JSON。

### 与 v0.1.0 JSON 基线对比（同一类合成任务，历史记录）

| 任务数 | v0.1.0 JSON 体积 | JSON 冷加载 | JSON 单任务修改中位数 |
|---:|---:|---:|---:|
| 1,000 | 0.56 MB | 2.2 ms | 26 ms |
| 10,000 | 5.3 MB | 14 ms | 69 ms |
| 100,000 | 53.2 MB | 131 ms | 442 ms |

SQLite 版本把写入成本从整本台账重写降为变化任务行 + 小体积 meta/变更日志；100k 任务时单次更新延迟从约 442 ms 降到 0.2 ms 量级。

## 实现要点

- **写路径**：`SqliteLedgerStore` 复用现有 `LedgerStore` 单写者串行队列。`createCowDraft` 使用 copy-on-write proxy，只物化被修改的分支；`changes.directKeys/dirtyKeys` 提供脏节点索引，普通任务属性更新无需扫描全部 100k 任务，直接定位变化行写入 SQLite 事务。
- **读路径**：`/tasks?limit=&cursor=` 走游标分页；`/changes?since=` 从 `task_changes` 读取净变化并通过索引 `Map` / `getTask(id)` O(1) 取任务；`/state` 保留完整快照作为兼容与回退入口。
- **迁移路径**：JSON 解析与校验 → 逐字节备份 → 临时 SQLite 单事务写入 → 读回全量 `deepEqual` 校验 → checkpoint/rename → `.migrated.json` 标记。迁移耗时包含上述全部步骤。
- **备份**：SQLite 使用 `VACUUM INTO` 生成一致快照；自动备份最小间隔 5 分钟、保留最近 8 份；导入和恢复前强制生成。无法生成备份时不会继续写入。

## 说明与限制

- 合成任务仅有少量基础字段；真实任务带长描述、评论、执行报告和产出时，SQLite 文件、加载时间、RSS 和迁移耗时会相应增加。
- 当前每个任务仍以完整 Task v3 JSON 存在 `tasks.payload` 列，同时对看板常用字段建列与索引；评论/执行历史拆表与保留策略尚未实现。
- 基准使用 `backupIntervalMs = 24h`，避免周期备份影响单次写延迟；实际默认 5 分钟周期备份在触发时会额外执行 `VACUUM INTO`。
- Node.js 运行内置 `node:sqlite` 会打印一次 `ExperimentalWarning`，属于运行时提示，不影响功能。
