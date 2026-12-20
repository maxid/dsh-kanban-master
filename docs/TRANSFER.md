# 模板、附件、导入导出（INT-402，部分）

`src/host/transfer.ts`：

- `EXPORT_FORMAT = "dsh-kanban-master/export@1"`。`exportLedger(ledger, now?)` 输出 envelope：`{format, exportedAt, attachmentsIncluded:false, attachmentsOmitted, ledger}`；JSON 只带附件元数据、不带字节。
- `parseImport(input)`：接受 envelope 或裸 TaskLedgerV3 JSON；用 `parseLedgerV3` 严格验证；envelope 若 `attachmentsIncluded:true` 直接拒绝；对 attachment 元数据做校验（sha256 64-hex、size 0..5MiB、禁止 `data/base64/content/bytes` 内联字段），有 inline 字段的附件返回 warning（preview 将拒绝）。
- `validateAttachmentMetadata(value)`、`fingerprintAttachment(bytes,name?)`：sha256 + size（≤5MiB，超限抛错），返回 metadata only。
- `previewImport(current,input,mode:"merge"|"replace")`：不写文件；返回 added/updated/unchanged/attachmentsOmitted/warnings；不合法返回 `{ok:false,error}`。
- `applyImport(store,input,mode)`：先 parse+preview 验证，再经 `LedgerStore.mutate` 串行写入；merge 按 id upsert，replace 替换顶层账本字段；store 自动写备份，返回新增 backup 路径、旧/新 revision。无效/损坏输入在 mutate 前抛错，原账本与 revision 不变；损坏 ledger 由 parseLedgerV3 拒绝。
- `exportCsv(ledger)`：id,title,status,blocked,priority,workspaceId,version,updatedAt；逗号/引号/换行按 CSV 转义。

## 测试

`tests/transfer.test.mjs` 4 项：envelope + 裸 ledger 往返、preview 全 unchanged、CSV 转义；附件 metadata 保留、`attachmentsOmitted`、fingerprint sha256/上限、inline 附件拒绝且不改 revision；损坏 JSON/缺字段 ledger 不覆盖；valid merge 自动产生 backup 并更新任务；replace 只保留导入任务。`npm test` 106/106。

## 未完成

- 任务模板（templates）与模板 CRUD/应用未实现。
- 图片附件的实际二进制存储/读取/回收未实现（只有 metadata 校验+hash）。
- 设置导入导出/回收站/归档/健康诊断的 UI/API 未做。
- 没有接 UI 导入预览/导出按钮、没有 HTTP command。
- CSV 只有导出，没有导入。
- “旧格式”只接受裸 v3 ledger；INT-202 的旧 v2 账本迁移仍走 `migrate-v3`，不由此模块自动转换。
