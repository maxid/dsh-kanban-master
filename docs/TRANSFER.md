# 导入导出与附件元数据

「维护 → 导入 / 导出」通过 `GET /kanban-master/api/export` 下载 JSON 或 CSV。只有本插件导出的 JSON 和 v3 台账备份支持导入。`POST /kanban-master/api/import/preview` 与 `/import/apply` 共用解析器，不转换第三方看板。详见[操作说明](../site/guide/transfer.md)与[备份恢复](../site/guide/backups.md)。

`src/host/transfer.ts`：

- `EXPORT_FORMAT = "dsh-kanban-master/export@1"`。`exportLedger(ledger, now?)` 输出 envelope：`{format, exportedAt, attachmentsIncluded:false, attachmentsOmitted, ledger}`；JSON 只带附件元数据、不带字节。
- `parseImport(input)`：接受 envelope 或裸 TaskLedgerV3 JSON；用 `parseLedgerV3` 严格验证；envelope 若 `attachmentsIncluded:true` 直接拒绝；对 attachment 元数据做校验（sha256 64-hex、size 0..5MiB、禁止 `data/base64/content/bytes` 内联字段），有 inline 字段的附件返回 warning（preview 将拒绝）。
- `validateAttachmentMetadata(value)`、`fingerprintAttachment(bytes,name?)`：sha256 + size（≤5MiB，超限抛错），返回 metadata only。
- `previewImport(current,input,mode:"merge"|"replace",workspaceMap?)`：不写文件；返回 added/updated/unchanged/removedCount/workspaces（`{id,count}[]`）/attachmentsOmitted/warnings；不合法返回 `{ok:false,error}`。合并的移除数始终为 0。`workspaceMap` 为 `{导入ID: 本机ID}`，在 diff 前重写导入任务的 `workspaceId`、清除旧 `workspacePath`/`workspaceTitle`，并迁移 `progressPolicies`/执行组的 workspaceId；不是非空字符串映射时返回 `ok:false`。
- `applyImport(store,input,mode,workspaceMap?)`：先 parse+preview 验证，再经 `LedgerStore.mutate` 串行写入；merge 按 id 更新或新增任务，不改设置；replace 替换整个台账。返回备份路径和新 revision。无效输入不改台账与 revision。对于 SQLite 存储，导入前强制生成 `.bak.sqlite` 快照。
- 导出的 JSON（`export@1` envelope 或裸 TaskLedgerV3）与存储后端无关：SQLite 存储导出后可被 v0.1.0 JSON 存储导入，v0.1.0 导出的 JSON 也可被 SQLite 存储导入。
- HTTP `/import/preview` 额外返回 `missingWorkspaces`：当宿主提供工作区列表（`workspaces` provider）时，列出导入任务中出现但本机注册表不存在的工作区（按映射后计算）。UI 会要求逐个选择「合并到已有工作区」或「创建新工作区」（调用 `workspace.create` 后映射到新 ID）才允许确认导入。新工作区路径输入旁的「选择目录」按钮调用宿主原生目录选择器（`uiWorkspace.pickDirectory()`），也可手动输入。
- `exportCsv(ledger)`：id,title,status,blocked,priority,workspaceId,version,updatedAt；逗号/引号/换行按 CSV 转义。

## 测试

`tests/transfer.test.mjs` 覆盖 JSON 往返、附件校验、CSV 转义、导入与恢复时的执行保护。`tests/workspace-mapping.test.mjs` 覆盖 `workspaceMap` 重写、`missingWorkspaces`、`workspace.create` 与 `workspace.reassign`。`tests/task-center-api.test.mjs` 验证不支持的格式不会写入，`tests/ui-browser.test.mjs` 验证下载、预览失效、确认导入以及项目和导入界面的工作区合并/新建流程。
