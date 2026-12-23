# 双账本 → 统一 v3 账本迁移手册（INT-202）

> 迁移器读取 Super Kanban `state.json`（version 2）与 dsh-taskboard `dsh-taskboard.json`（schemaVersion 1），生成统一 Task v3 账本。默认路径为 `$DSH_HOME`（未设置时为 `~/.dsh`）。**dry-run 不写文件**；apply/rollback 需要 `--yes`。

## 文件位置

| 用途 | 路径 |
| --- | --- |
| SK 源账本（只读） | `$DSH_HOME/storages/super-kanban/state.json` |
| TB 源账本（只读） | `$DSH_HOME/dsh-taskboard.json` |
| 迁移后的统一账本（v0.1.0） | `$DSH_HOME/dsh-kanban-master.json`（v0.2.0 首次启动会自动迁移到 `$DSH_HOME/dsh-kanban-master.sqlite`，见 [SQLITE-UPGRADE.md](./SQLITE-UPGRADE.md)） |
| 备份 | `$DSH_HOME/storages/dsh-kanban-master/migration/backups/super-kanban-state.backup.json`、`.../dsh-taskboard.backup.json` |
| 清单/日志 | `$DSH_HOME/storages/dsh-kanban-master/migration/manifest.json` |

## 命令

```bash
npm run build
node scripts/migrate-v3.mjs dry-run --dsh-home ~/.dsh
node scripts/migrate-v3.mjs apply --yes --dsh-home ~/.dsh
# 需要退回时：
node scripts/migrate-v3.mjs rollback --yes --dsh-home ~/.dsh
```

`npm run migrate:v3 -- dry-run --dsh-home ~/.dsh` 等价。`dry-run --json` 会额外输出将要写入的 ledger，便于审阅。

## 推荐操作步骤

1. 先停止正在对两块旧看板进行写入的操作（关闭 DSH 或至少停止扫描/认领），并自行备份整个 `$DSH_HOME`（迁移器自己的备份也强制生成）。
2. 运行 `dry-run`，检查 `report.counts`（6 个 SK 任务、8 个 dsh-taskboard 任务、14 个统一任务）与 `report.issues`：`warning` 表示未知枚举/未知字段/孤儿 blockedBy（不阻止迁移）；`error` 会阻止迁移并保持所有原文件不变。
3. 运行 `apply --yes`。它会：生成 manifest 与逐字节备份 → 通过唯一的 `LedgerStore.mutate` 写目标账本 → 抽样复核任务数与 ID → 把 manifest 置为 `applied`。
4. 如失败或想撤销，运行 `rollback --yes`：两个源文件按备份逐字节恢复并用 manifest 的 sha256 核对；本次新写的目标账本（原来不存在时）被删除；manifest 置为 `rolled-back`。

## 幂等与中断

- 同一个 `dry-run` 两次输出一致（确定性映射，无随机值）。
- 再次 `apply` 已成功的目标时返回 `alreadyApplied: true`，不会重复任务、不会改文件。
- 如果进程在 manifest `prepared` 后中断：重跑 `apply` 从备份/manifest 续跑；如果目标已写出但 manifest 还没更新，会被识别为已迁移并补写 `applied`。

## 映射与保真

- 状态、优先级、字段按 `docs/design/task-v3-field-mapping.md`（INT-002）；Task v3 记录与 INT-003 golden 一致。
- 保留原任务 ID 与 `legacyRefs` / `legacy`；未知任务字段进入 `legacy.unmapped` 并在报告列出。
- 顶层 `settings` 暂时分命名空间：`settings.superKanban` / `settings.taskboard`；`projects/ideas/usage/scan/...` 按映射表原样保留，`externalSync` 保留。
- 不会按标题自动合并：只输出 `report.dedupeCandidates`；任务数量不因标题重复减少。
- 不支持/冲突输入（旧版本不匹配、未知 TB 状态、跨源重复 ID、非法 JSON、已有不同统一账本等）会带 `error` 返回，**源文件与目标文件保持不变**。
- 本阶段只迁移任务账本；SK `sessions-cache.json`、TB 模板/附件仍留在原处（后续里程碑处理）。

## 演练

- `npm run rehearsal`：临时 home 上重放 dry-run → apply → 第二次 apply → rollback 并打印 JSON。
- 实测（2026-12-20）：见 [m2-migration-rehearsal.md](./archive/design/m2-migration-rehearsal.md)、[真实宿主验证](./archive/design/m2-host-validation.md)、[回归差异](./archive/design/m2-regression-report.md)。
