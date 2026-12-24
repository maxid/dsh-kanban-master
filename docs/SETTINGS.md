# 统一设置（INT-310，部分）

`src/shared/settings.ts` 定义 `UnifiedSettings` 与 `DEFAULT_UNIFIED_SETTINGS`。设置存于 `ledger.settings.unified`，旧迁移命名空间（`taskboard`/`superKanban`）不受影响。

- `readUnifiedSettings(ledger)`：读取并逐字段校验，缺失/非法字段回退默认；没有 unified 块的旧账本可直接用。
- `applySettingsPatch(current, patch)`：严格 patch—unknown key、类型/范围错误全部拒绝，绝不部分写入。
- 命令 `settings.get`（返回 `{settings,defaults,revision}`）与 `settings.update {patch}`（`LedgerStore.mutate` 串行事务、版本递增）。并发 patch 不丢更新；无效 patch 400 invalid-input 且不改 revision。

## 测试

`tests/settings.test.mjs` 3 项：默认/旧账本/非法值回退；update→get 持久化、legacy settings 保留、无效 patch 原子拒绝、新 service 读回；并发 3 个 patch 串行不丢。

## 设置面板

- 在「维护」中配置执行模型、最大并发、默认权限/隔离、自动扫描、AI 研判与预算、语言、主题。`dataPath` 只保留旧数据兼容性，面板不会更改宿主的台账位置。
- Chrome 测试新增第7例：`?view=maintenance` → fill maxConcurrent 5 / aiBudget 7 / uncheck scan / locale en → 保存 → `service.snapshot().settings.unified` 相等；再填 99 保存 → 显示设置未保存，maxConcurrent 仍 5。

## 消费端接线（2026-12-21）

- `model`：ExecutionEngine 派发时 task.model 优先，缺失则解析 `provider/model` 作为请求 model。
- `maxConcurrent`：ExecutionEngine 并发上限（未显式设置时回退到宿主构造参数 3）。
- `defaultPermission` / `defaultIsolation`：`task.create` 缺省填充。
- `scanEnabled` 控制自动增量扫描，默认开；手动扫描独立可用。`aiEnabled` 默认关，开启且配置 `provider/model`、`aiBudget>0` 才允许扫描调用模型。预算按单次扫描计算。
- `doneColumnLimit`（新增，10..500，默认 50）：完成列在当前时间范围（默认最近 1 天，可切换 1 周/1 月/全部）内的渲染上限（搜索时豁免），可“显示全部”或折叠；范围外更早完成的任务默认隐藏，可一键移入回收站。
- `locale` 切换外壳标签，部分内容仍为中文；`theme` 可跟随系统或指定浅色、深色。
