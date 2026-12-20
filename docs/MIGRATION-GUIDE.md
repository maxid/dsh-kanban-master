# 从旧插件迁移到 dsh-kanban-master（INT-403）

适用：从 `dsh-super-kanban`（SK）与 `dsh-taskboard`（TB）两个旧插件迁到统一插件 `dsh-kanban-master`。迁移器详细设计见 [MIGRATION.md](./MIGRATION.md)。

## 0. 兼容窗口（至少一个版本）

- **新插件不修改旧账本文件**：SK 的 `$DSH_HOME/storages/super-kanban/state.json` 与 TB 的 `$DSH_HOME/dsh-taskboard.json` 始终是迁移器的只读输入；迁移备份/目标账本路径见 [MIGRATION.md](./MIGRATION.md#文件位置)。
- **旧入口只读兼容**：新插件 HTTP 提供 `GET /super-kanban/api/state`、`GET /dsh-taskboard/state` 的只读 200 兼容响应与 `x-task-center-compat: read-only` 头；非 GET 返回 405 `read-only-compat`。
- **兼容窗口**：从 0.1.0 起至少保留一个发布版本，不删除旧源账本、不要求卸载旧插件才能用新插件。旧插件若继续运行并写旧账本，**不会自动同步进新账本**——请只保留一个写入方（建议停用旧插件）。
- 旧 UI 的完整功能没有全部迁移（见表），只读接口不是旧 UI 的完整替代。

## 1. 备份（必须）

1. 关闭 DSH，或至少停止旧看板的所有写入（扫描、认领、外部同步、快聊转任务）。
2. 复制整个 `$DSH_HOME`（至少包括两份旧账本和 `storages/`）到安全位置；迁移器会再次强制生成字节级备份。
3. 记下 `$DSH_HOME` 的实际路径（DSH 默认 `~/.dsh`）。
4. 建议先在 `DSH_HOME` 的副本上演练，首选的只读预演命令如下。

```bash
cd /path/to/dsh-kanban-master
npm run build
node scripts/migrate-v3.mjs dry-run --dsh-home "$DSH_HOME"
```

期望：`ok:true`、`report.counts` 与当前旧账本一致（2026-12-20 演练夹具为 SK 6 + TB 8 + 其余 = 14 个统一任务）、`report.issues` 只有 warning / 无 error。`dry-run` 不写文件。也可 `npm run migrate:dry-run -- --dsh-home "$DSH_HOME"`。

## 2. 应用

确认 DSH/旧插件已停止写入：

```bash
node scripts/migrate-v3.mjs apply --yes --dsh-home "$DSH_HOME"
```

- 迁移器：备份 → manifest → 通过 LedgerStore 写 `$DSH_HOME/dsh-kanban-master.json` → 抽样复核 count/id → manifest=applied。
- 幂等：再次 apply 同一目标返回 `alreadyApplied:true` 且 `identicalBytes:true`，不重复造任务。
- 失败/中断：从 manifest 续跑；`error` 时源与目标保持不变（详见 MIGRATION.md）。

## 3. 验证后停用旧插件

1. 在新 UI/API 检查：任务数量/ID、`legacyRefs`、blockedBy、checklist、comments、execution 记录、settings 命名空间。
2. 停用（disable 或 uninstall）旧插件。**旧插件卸载不会删除新账本**——新账本路径属新插件；但请保留旧账本文件直到兼容窗口结束，不要清空。
3. 仅让新插件作为写入方；旧插件再写旧账本也不影响新账本（不会自动合并）。
4. 旧插件→新插件的差异见下面兼容矩阵与公开差异清单。

## 4. 回滚一次（已验证可重放）

如果想回到迁移前：

```bash
node scripts/migrate-v3.mjs rollback --yes --dsh-home "$DSH_HOME"
```

- 恢复两份旧源文件并核对 sha256；迁移时新建的目标账本（若原先不存在）删除；manifest 记 `rolled-back`。
- 结果字段：`skRestored` / `tbRestored` / `targetRemoved` / `auxUntouched`。
- **注意**：apply 之后在新账本里做的新改动会被回滚丢弃；回滚前请先备份/导出新账本。
- 2026-12-20 重放（`npm run rehearsal`，临时 home）：dry-run ok、apply ok、secondApply `alreadyApplied+identicalBytes`、rollback ok（sk/tb restored、targetRemoved、auxUntouched）。旧模板/附件文件为 `templatesAssets: "not migrated by INT-202 (out of ledger scope; left unchanged)"`，不被碰。

## 兼容矩阵（0.1.0）

| 能力 | 旧 SK/TB | 新插件 | 说明 |
| --- | --- | --- | --- |
| 任务/字段迁移（Task v3） | 账本 v2/schema1 | ✅ 迁移器 v3 | 保留 ID、legacyRefs、未映射字段进 legacy.unmapped |
| 旧只读 API 前缀 | 旧读写 | ✅ 只读 GET /state；写→405 | 只读兼容窗口，非完整旧 API |
| 旧 UI 全功能 | 有 | ⚠️ 部分 | 统一看板/详情/验收/部分多形态入口有；审批、便签、快聊、续做草稿未迁入 |
| 模板、图片附件、CSV 导入导出 | 有 | ❌ 未迁移 | INT-202 明确只迁任务账本（templatesAssets not migrated）；留在原处 |
| 外部同步 Jira/禅道/TAPD、外部会话纳入 | 有 | ❌ 未迁移（INT-401 待办） | 不承诺 |
| 介绍/安装/开发文档 | 两旧站 | 新 docs + 站点（文档站建设中） | README 链接各设计文档 |
| 旧插件卸载后新数据安全 | — | 文档策略 + 不同路径 | 新插件不读写旧源账本；真实卸载流程尚缺端到端测试 |

## 已知差异清单（公开）

1. 统一任务 ID 可能新增；原任务以 `legacyRefs` 保留旧 ID/来源。
2. 不回写旧插件；单一写入方为新插件。
3. 未知旧字段不丢弃，进 `legacy.unmapped`（迁移报告 warning）。
4. SK `sessions-cache.json` 与 TB 模板/附件不迁；旧 path 保留。
5. 旧 UI 的部分专属功能未迁（见矩阵）。
6. 旧只读 API 只提供 state 读取，其他路径 404/405。
7. 迁移不按标题去重，只出 `dedupeCandidates`。

## 验证命令

- `npm test`（2026-12-20 发布前复跑 119/119）
- `npm run rehearsal`
- 迁移器测试 `tests/ledger-migration.test.mjs`、`tests/migration-fixtures.test.mjs`
- 旧只读兼容 `tests/task-center-api.test.mjs`


## 旧插件停用/卸载后的新数据独立性（补测）

`tests/ledger-migration.test.mjs` 新增：apply 成功→删除 SK/TB 两个旧源文件（模拟旧插件卸载清理）→统一 ledger 字节内容不变，且新 `LedgerStore.load()` 仍读出 14 个任务。说明新账本不再依赖旧源文件。注意这是文件级模拟测试，未在真实 DSH profile 中实际卸载旧插件（真实 GUI 卸载流程未验证）。
