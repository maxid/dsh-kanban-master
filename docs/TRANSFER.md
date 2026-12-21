# 导入导出与附件元数据

「维护 → 导入 / 导出」通过 `GET /kanban-master/api/export` 下载 JSON 或 CSV。只有本插件导出的 JSON 和 v3 台账备份支持导入。`POST /kanban-master/api/import/preview` 与 `/import/apply` 共用解析器，不转换第三方看板。详见[操作说明](../site/guide/transfer.md)与[备份恢复](../site/guide/backups.md)。

`src/host/transfer.ts`：

- `EXPORT_FORMAT = "dsh-kanban-master/export@1"`。`exportLedger(ledger, now?)` 输出 envelope：`{format, exportedAt, attachmentsIncluded:false, attachmentsOmitted, ledger}`；JSON 只带附件元数据、不带字节。
- `parseImport(input)`：接受 envelope 或裸 TaskLedgerV3 JSON；用 `parseLedgerV3` 严格验证；envelope 若 `attachmentsIncluded:true` 直接拒绝；对 attachment 元数据做校验（sha256 64-hex、size 0..5MiB、禁止 `data/base64/content/bytes` 内联字段），有 inline 字段的附件返回 warning（preview 将拒绝）。
- `validateAttachmentMetadata(value)`、`fingerprintAttachment(bytes,name?)`：sha256 + size（≤5MiB，超限抛错），返回 metadata only。
- `previewImport(current,input,mode:"merge"|"replace")`：不写文件；返回 added/updated/unchanged/removedCount/attachmentsOmitted/warnings；不合法返回 `{ok:false,error}`。合并的移除数始终为 0。
- `applyImport(store,input,mode)`：先 parse+preview 验证，再经 `LedgerStore.mutate` 串行写入；merge 按 id 更新或新增任务，不改设置；replace 替换整个台账。返回备份路径和新 revision。无效输入不改台账与 revision。
- `exportCsv(ledger)`：id,title,status,blocked,priority,workspaceId,version,updatedAt；逗号/引号/换行按 CSV 转义。

## 测试

`tests/transfer.test.mjs` 覆盖 JSON 往返、附件校验、CSV 转义、导入与恢复时的执行保护。`tests/task-center-api.test.mjs` 验证不支持的格式不会写入，`tests/ui-browser.test.mjs` 验证下载、预览失效和确认导入。
