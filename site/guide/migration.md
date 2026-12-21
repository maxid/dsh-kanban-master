# 从 Taskboard 和 Super Kanban 迁移

迁移器读取两个旧插件的账本，生成 `dsh-kanban-master.json`。迁移后新旧账本各自独立，不能把旧插件当成同步副本。

## 先在副本预演

关闭 DSH 并备份整个数据目录。进入已构建的插件仓库，把 `DSH_HOME` 指向**副本**。请确认目录里有旧看板的数据，例如 `dsh-taskboard.json` 或 `storages/super-kanban/state.json`。

```bash
node scripts/migrate-v3.mjs dry-run --dsh-home "$DSH_HOME"
```

预演不写文件。核对 `report.counts`、`report.issues`，如果数量异常或有错误，先检查数据目录和来源。

## 确认写入

正式迁移前，将 `DSH_HOME` 切回目标目录，再预演一次。确认结果、备份和路径无误，所有写入已停止，再执行：

```bash
node scripts/migrate-v3.mjs apply --yes --dsh-home "$DSH_HOME"
```

保留生成的迁移记录和备份。只启用新看板，抽查工作区、任务、依赖、评论和清单。遇到差异先停止编辑，再按[回滚说明](./rollback)恢复。
