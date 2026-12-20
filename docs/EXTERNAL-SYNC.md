# 外部同步兼容（INT-401，部分）

`src/host/external-compat.ts` 处理旧 dsh-taskboard 外部同步数据的配置/凭据边界与默认开关：

- `EXTERNAL_SYNC_DEFAULTS = {externalSessionsAutoInclude:false, jiraToolsEnabled:false, intervalMinutes:30}`；`readExternalSyncPolicy(settings)` 只有显式 `true` 才开启（`unified` 子块或顶层设置）。
- `normalizeExternalConnection(raw)` → `{connection, credentials}`:
  - provider 仅 `jira|zentao|tapd`；baseUrl 必须 http(s)，禁止 username/password/query/hash（去掉尾部 `/`）；非 Jira 需 account；intervalMinutes 1..10080。
  - `connection` 只含公开字段（id/provider/baseUrl/account/authMode/itemTypes/mappings/settings/since/intervalMinutes/importStatus/可选 mappingMode/includeUnmapped），`credentials` 单独返回；`publicExternalConnection()` 输出仅 credentialKeys，不带值。
- `normalizeExternalSyncRecords(raw)`：只保留字符串 links、去重 ignored、合法 lastResult 数值、lastError（截 500）、lastAttemptAt；非法条目/target 丢弃。
- 旧外部同步块保留在账本 `ledger.externalSync`（测试经 LedgerStore 重启读回 records/connections 且本地任务未丢）。迁移器此前就把 `externalSync` 原样带入。

## 测试

`tests/external-compat.test.mjs` 4 项：凭据分离/URL/provider 校验；默认外部会话与 Jira 工具 opt-in；sync records 归一化；externalSync 跨重启保留、本地任务仍在。`npm test` 110/110。

## 未完成（不得视为完整 INT-401）

- **没有迁移/实现任何真实 Jira / 禅道 / TAPD provider 适配器、客户端、拉取/写入/回写/冲突处理**；没有外部会话自动纳入观察。
- 没有 settings/HTTP 命令/UI 开关；只有纯函数默认值与兼容规范化。
- “失败可恢复、不丢本地任务”只覆盖本地账本字段保留/规范化；没有真实同步失败重试或部分写入事务。
- 凭据未接入 DSH secret store/OS keychain；模块仅拆分对象，未实现持久化加密。
- 旧版具体差异说明只在 docs；没有 provider 级 settings 映射/凭据字段表。
- 如需要完整外部同步，需把旧 taskboard 的 external-provider/sync/jira 客户端移植为独立适配器，并做真实/夹具端到端测试。

## 适配器夹具与同步核心（清单1/2 补口）

`src/host/external-sync.ts`：
- `ExternalAdapter` 接口 `{provider, fetch(connection, credentials): Promise<ExternalItem[]>}`；`syncExternalItems(service, connection, credentials, adapter, now?)`。
- Fixture adapter 可完全离线测试，无真实外部账号。
- 同步：用 `externalItemKey(connectionId, projectId, type, id)` + task.externalKey 查找；新任务按 mappings 的 projectId→workspaceId 创建（origin external、tags ["external"]、externalSource url/status/assignedTo、status importStatus/backlog|todo、urgency→P0/P1/P2）；已有任务只更新未锁定字段（title/description/priority/externalSource），版本 +1，更新锁字段不改。
- 失败：adapter.fetch 抛错时返回 `{ok:false,error}`，**不调用 store.mutate**、ledger 字节不变。无映射 project 计 skipped。
- 凭据只传给 adapter 的 fetch，不序列化进 ledger / externalSource（测试包含 secret token 不存在于 snapshot JSON）。
- `tests/external-sync.test.mjs` 2 项：fixture 创建2个（本地任务保留）→再同步 unchanged 2→改 title/urgency 更新2、本地任务不动；adapter 抛错 ledger 不变、locked title 不改、未映射跳过。`npm test` 141 tests / 140 pass / 1 skip。
- 仍缺：没有真实 Jira/禅道/TAPD HTTP client；没有设置/HTTP/UI 触发入口；同步无自动重试/调度；`external sessions auto include` 仍未实现；credential store 仍未加密保存。
