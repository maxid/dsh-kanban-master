# 统一设置（INT-310，部分）

`src/shared/settings.ts` 定义 `UnifiedSettings`（locale/theme/model/maxConcurrent/defaultPermission/defaultIsolation/scanEnabled/aiBudget/dataPath）与 `DEFAULT_UNIFIED_SETTINGS`。设置存于 `ledger.settings.unified`，旧迁移命名空间（`taskboard`/`superKanban`）不受影响。

- `readUnifiedSettings(ledger)`：读取并逐字段校验，缺失/非法字段回退默认；没有 unified 块的旧账本可直接用。
- `applySettingsPatch(current, patch)`：严格 patch—unknown key、类型/范围错误全部拒绝，绝不部分写入。
- 命令 `settings.get`（返回 `{settings,defaults,revision}`）与 `settings.update {patch}`（`LedgerStore.mutate` 串行事务、版本递增）。并发 patch 不丢更新；无效 patch 400 invalid-input 且不改 revision。

## 测试

`tests/settings.test.mjs` 3 项：默认/旧账本/非法值回退；update→get 持久化、legacy settings 保留、无效 patch 原子拒绝、新 service 读回；并发 3 个 patch 串行不丢。

## 仍未完成（本任务缺口）

- 统一设置面板 UI 尚未加入 client（仍只在 host command/test 层）。
- i18n 字典/语言切换、英文文案检查未做（client 仍中文硬编码）。
- 深色主题/减少动效的自动检查未补；已有 CSS media query 与 390px、焦点、Tab trap 的 Chrome 验证。

## 设置面板 UI（补口）

- 在「维护」视图新增 `SettingsPanel`：模型、最大并发、默认权限/隔离、扫描启用、AI 预算、数据存储位置、语言、主题；保存调 `settings.update {patch}`。成功 toast「设置已保存。」，非法值 toast「设置未保存：…」，不会写非法值。
- Chrome 测试新增第7例：`?view=maintenance` → fill maxConcurrent 5 / aiBudget 7 / uncheck scan / locale en → 保存 → `service.snapshot().settings.unified` 相等；再填 99 保存 → 显示设置未保存，maxConcurrent 仍 5。
- 服务端 settings 已有测试；npm test 130/130。
- 仍未做：i18n 文案切换（locale 值已保存但 UI 未翻译）、主题字段未消费到 UI、settings 对执行默认行为未应用。
