# 回滚

如果迁入新账本后需要退回旧插件：

```bash
node scripts/migrate-v3.mjs rollback --yes --dsh-home "$DSH_HOME"
```

迁移器会按备份逐字节恢复 SK/TB 旧源文件并核对 sha256；如果统一账本在迁移前不存在，会删除它。`rollback` 之前请先备份/导出新账本——apply 之后的新改动会丢失。

完整步骤与兼容矩阵见 `docs/MIGRATION-GUIDE.md`。
