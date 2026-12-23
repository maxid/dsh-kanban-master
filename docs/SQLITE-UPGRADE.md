# v0.1.0 → v0.2.0 SQLite 账本升级与回滚

v0.2.0 将持久化存储从单文件 JSON 切换为 SQLite，但 Task v3 数据模型、HTTP 命令/查询结构、
导出导入格式和备份恢复语义保持兼容。升级与降级都由本插件提供自动迁移、校验和回滚工具，不需要手工转换账本。

## 文件位置

| 用途 | 路径 |
| --- | --- |
| 当前 SQLite 账本 | `$DSH_HOME/dsh-kanban-master.sqlite`（运行时可能伴随 `-wal` / `-shm`） |
| v0.1.0 旧 JSON 账本 | `$DSH_HOME/dsh-kanban-master.json`（迁移后保留原样，不再写入） |
| 迁移完成标记 | `$DSH_HOME/dsh-kanban-master.json.migrated.json` |
| 自动/回滚备份目录 | `$DSH_HOME/backups/` |

未设置 `DSH_HOME` 时按现有规则使用默认 DSH 目录（通常为 `~/.dsh`）。生产入口 `openLedgerStore`
总是打开 SQLite；只有显式构造 JSON `LedgerStore` 的测试或兼容场景才继续使用 JSON。

## 自动迁移（v0.1.0 → v0.2.0）

v0.2.0 首次启动时：

1. 若目标 SQLite 文件尚不存在且发现旧 `dsh-kanban-master.json`，自动执行一次性迁移。
2. 先严格解析并校验旧 v3 JSON；旧 JSON 损坏或 schema 不支持时拒绝迁移，旧文件保持原样。
3. 把旧 JSON 按字节写入备份目录：
   `backups/dsh-kanban-master.json.<revision>.<timestamp>.pre-sqlite.bak.json`。
4. 在临时 SQLite 文件中以单个事务写入完整账本（任务、revision、settings 及顶层层字段），完成
   checkpoint 后逐项读回校验（任务数、ID 顺序、revision、每个任务内容和 settings），再原子
   rename 到 `dsh-kanban-master.sqlite`。
5. 写入 `.migrated.json` 标记，记录源 JSON 路径、sha256、备份路径、revision 和任务数。
6. 原 `dsh-kanban-master.json` 字节保持不变，但此后不再作为写入源，避免双写分叉。

迁移是幂等的：同一份旧 JSON（sha256 相同）重复探测会返回已迁移结果，不重复写任务、不重置
revision。若已存在非空 SQLite 账本且并非由同一份 JSON 迁移而来，迁移器返回
`migration-conflict` 并保持两边文件不变，需要人工确认处理，不会静默覆盖。

迁移不会把原本排队/运行中的执行记录、租约、重试预算、`waitingForHuman`、自动执行策略、执行组或
`settings` 丢弃或重置；迁移只改变存储后端。迁移后的启动恢复继续走现有 `RunSupervisor` /
`ExecutionEngine` reconcile 流程。

## 备份与恢复

- SQLite 账本使用 `VACUUM INTO` 生成一致的 `.bak.sqlite` 快照；默认最小间隔 5 分钟，保留最近 8 份
  SQLite 备份。空账本在出现任务或设置前不生成自动备份。
- 导入（`import.*`）和恢复备份前强制生成当前快照。
- `backup.list` 同时列出 `.bak.json`（v0.1.0 及 JSON 兼容存储遗留）和 `.bak.sqlite`；
  `backup.restore` 两种格式都接受，并校验路径必须位于备份目录内。
- 恢复前若存在排队/运行中的执行会拒绝覆盖；恢复成功后按既有规则暂停未结束执行组、把旧执行记录
  标为中断，并递增 revision。恢复前同样先备份当前状态。
- `/export` 输出与存储无关的 v3 JSON envelope；SQLite 账本导出的 JSON 可被 v0.1.0 导入，
  v0.1.0 导出的 JSON 也可导入 SQLite 账本。

## 增量读取与旧接口兼容

- v0.2.0 新增 `/kanban-master/api/tasks?limit=…&cursor=…` 分页和
  `/kanban-master/api/changes?since=<revision>` 增量变更接口；浏览器 SSE `change` 后优先增量
  patch 变化任务，settings/顶层层变更或历史缺口会收到 `resync:true` 并回退完整 `/state`。
- 不带分页参数的 `GET /tasks` 和完整 `GET /state` 响应结构保持不变，旧客户端无需同步升级。
- SSE `/events` 事件格式、`Last-Event-ID`/`?since=` 语义和旧前缀只读兼容层保持不变。
- 兼容窗口：旧 JSON 和 `.bak.json` 备份至少保留一个发布版本，不自动删除。v0.2.x 期间旧只读入口
  继续可用。

## 回滚 / 导出为 v0.1.0 JSON

回滚会读取当前 SQLite 账本，校验后导出为 v3 JSON（可被 v0.1.0 直接读取），备份现有 JSON，再在
校验成功后删除 SQLite 文件、`-wal`/`-shm` 和迁移标记。

**先停止 DSH 进程，再执行回滚**，避免 v0.2.0 在回滚后继续写入 SQLite，或 v0.1.0 读取到过期 JSON：

```bash
# 回滚到 $DSH_HOME/dsh-kanban-master.json（会删除 sqlite 及标记）
npm run migrate:rollback-sqlite -- --dsh-home "$DSH_HOME"

# 只导出 JSON 到指定文件，不改动或删除 SQLite
npm run migrate:rollback-sqlite -- --dsh-home "$DSH_HOME" --out /tmp/kanban-export.json

# 对指定文件操作
node scripts/rollback-sqlite.mjs --sqlite /path/dsh-kanban-master.sqlite --json /path/dsh-kanban-master.json --backup-dir /path/backups
```

回滚命令输出 JSON 结果（`out`、`revision`、`taskCount`、`backupPath`、`removedSqlite`）。
被覆盖的旧 JSON 会备份为
`backups/dsh-kanban-master.json.<revision>.<timestamp>.pre-rollback.bak.json`。如果校验失败，
SQLite 文件保持不动。

降级后 v0.1.0 会重新以 `dsh-kanban-master.json` 为主存储；v0.2.0 中新增的数据已经包含在导出的
JSON 里，但 v0.1.0 不识别 SQLite 才有的存储层元数据。若之后再次升级到 v0.2.0，会按同一自动迁移
流程从这份 JSON 重新建立 SQLite 账本。

## 兼容性注意事项

- 不要同时运行 v0.1.0 与 v0.2.0 两个写入方指向同一个 `$DSH_HOME`；迁移后 v0.1.0 看到的是被冻结的
  旧 JSON，不会收到新写入。升级前先停旧进程，降级前先停 v0.2.0 并回滚。
- 当前 SQLite 存储保留整份 Task v3 JSON 在 `tasks.payload` 列，同时把看板常用字段建列并建立索引；
  评论/执行历史尚未拆成独立表，任务历史特别大时后续版本可继续拆分。
- 当前依赖 Node 内置 `node:sqlite`，Node 运行时会打印一次 `ExperimentalWarning: SQLite is an
  experimental feature` 警告，不影响功能。
- 基准结果与 10k/100k 任务验证记录见 [SQLITE-BENCH.md](./SQLITE-BENCH.md)。
