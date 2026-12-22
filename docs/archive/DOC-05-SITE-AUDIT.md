# DOC-05 站点验收记录（部分）

日期 2026-12-20。脚本：`node site/scripts/site-audit.mjs`（root `npm run audit:site`），结果 JSON：[site-audit-results.json](../reports/site-audit-results.json)。**不是完整 Lighthouse / WCAG 审计，也不是人类内容负责人评审。**

## 范围

使用本机 Chrome（Playwright channel chrome）打开本地 built site（129/390 px）：
`/dsh-kanban-master/`、`/guide/`、`/en/`、`/guide/execution`、`/guide/limitations`。

## 已通过的基础检查

| 项目 | 结果 |
| --- | --- |
| 每页一个 h1 | 5/5 页面 `h1 === 1` |
| 页面 `<html lang>` | zh=zh-CN、en=en-US |
| img 缺 alt | 5 页 `imagesWithoutAlt === 0`（当前站无图片资产） |
| 空链接（无 text/aria-label/alt） | 0 |
| 移动端 390px 横向溢出 | 5 页 `overflow:false` |
| 暗色 `prefers-color-scheme:dark` | html.dark=true，body bg=rgb(29,26,22)，brand #b93d26 |
| 键盘 | 首页首个 Tab 焦点 = `A Skip to content`，outlineStyle = auto |
| 中英结构 | site/guide/*.html 8 个 = site/en/guide/*.html 8 个；execution 页含 acceptance/todo/done；limitations 页存在 |
| canonical/SEO | 见 DOC-04 质量门（32 sitemap URLs，33 HTML pages） |

## 尚未完成的验收（不得宣称通过）

- **Lighthouse 未运行**：没有 Lighthouse/PSI 分数。目标（待真实测量）：Performance ≥ 90（mobile）、Accessibility ≥ 95、SEO ≥ 95、Best Practices ≥ 90；需在线上 Pages URL 测一次并记录报告。
- 只有第一个 Tab 焦点探测；没有完整键盘流程/焦点陷阱/modal/焦点可见性人工走查。
- 对比度未做自动或人工 WCAG 审计（只是从 CSS 变量读取颜色）；未运行 axe-core。
- 无逐页 aria-label/heading 顺序/landmark 检查；无屏幕阅读器测试。
- 内容负责人（human）评审未做，只有 AI 校对；术语表未建。
- 中文/英文页面数量相等，但未逐段翻译一致性审校；次级页 SEO/description 未逐页检查。
- 没有截图/OG 图/favicon（DOC-03 未做）；该缺口影响 “站点视觉资产” 验收。
- 站点尚未真实部署到 https://maxid.github.io/dsh-kanban-master/（DOC-04 未实际触发 Actions）。

## 结论

基础结构/移动/暗色/基础 a11y 自动检查可用；**DOC-05 完整验收未通过**，需补 Lighthouse 实测、完整 a11y 审核、人工内容评审与 DOC-03 资产。


## Lighthouse 实测（补口）

- 2026-12-20：`npm install --save-dev lighthouse`（13.9.1），`npm run docs:build`，本地 `vite preview`（built site）。
- 移动端 Lighthouse（Chrome headless，`--only-categories=performance,accessibility,best-practices,seo`）；结果 JSON 已存 [lighthouse-mobile.json](../reports/lighthouse-mobile.json)。
- 初轮 score：performance 100 / accessibility 98 / best-practices 100 / seo 100；唯一 a11y 失败 = `landmark-one-main`（VitePress `VPContent` 是 div）。
- 修复：`site/.vitepress/config.mts` 加 `transformHtml` 给 `id="VPContent"` 加 `role="main"`（构建期所有页）。重启 preview 后重测：**100 / 100 / 100 / 100**。
- 注：第一次重测 best-practices 96 是 preview server 仍 serve 旧 index（assets 404 console error），重启 preview 后恢复 100；重测步骤与分数已记录。
- 这满足清单3的「Lighthouse 性能/SEO/可访问性结果目标记录」（移动端本次本地成绩；未测 desktop profile / 线上 Pages URL）。
