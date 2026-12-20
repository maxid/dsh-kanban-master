# DOC-03 站点视觉资产（部分）

合成资产在 `site/public/`；生成脚本 `site/scripts/generate-assets.mjs`（root `npm run assets:site`），全部数据为合成 demo，没有真实任务/会话/个人路径。

## 已生成

| 资产 | 说明 |
| --- | --- |
| `demo/demo-tasks.json` | 6 个 `demo-*` 合成任务，`workspaceId: demo-workspace`、`claimedBy: demo-session-ui`；含 checklist / blocked / statuses；note 明示 synthetic |
| `architecture.svg` | 1200×680 新架构图（TaskCenterService / HTTP+SSE / UI / 观测 / 执行 / Git） |
| `state-machine.svg` | 新状态机图（含 done 仅 human 的标注） |
| `reliability-timeline.svg` | 新可靠性时间线（明确标注 lease/retry/checkpoint 尚未接 Engine，是设计意图） |
| `execution-groups.svg` | 新串行/并行执行组示意图（明确标注规划层） |
| `og-cover.png` | 1200×630，Chromium 截图生成；SVG 之外的 PNG OG |
| `favicon.svg` | 新几何画板 favicon，已在 head link |
| `screenshots/site-home-{light,dark,mobile}.png` | 本地 built docs 首页的截图：浅色 1440×900、深色 1440×900、390×844；**不是统一 UI 的看板截图** |

嵌入：`architecture.md` / `en/architecture.md` 使用 architecture.svg；`guide/execution.md` / `en/guide/execution.md` 使用 state-machine、reliability-timeline、execution-groups。所有嵌入 `<img>` 有 `alt`、`width`/`height`、`loading="lazy"`。config head 添加 favicon、og:image、twitter:card。

验证：`cd site && npm run check` 通过（build 1.24s，质量门 32 sitemap/33 HTML）。`node site/scripts/site-audit.mjs`：execution 页 images=3，imagesWithoutAlt=0，5 页 h1=1、mobile overflow false、dark true。旧 `docs/site-audit-results.json` 已更新。

## 未完成（明确）

- **没有从统一 UI 生成看板/执行组/任务详情/可靠性/移动端截图**：screenshots 目录只有 docs site 首页的浅/深/窄屏截图；不是统一 UI 资产，不能当作完成 DoD #1。统一 UI 的截图 fixture/脚本尚未做。
- 没有 OG 图以外的插图册、没有图片压缩管线（png 未压缩处理；SVG 本身为矢量）。
- 没有把 screenshots 嵌入站点页面（避免把 docs 首页截图冒充统一 UI）；目前只有公开文件。
- 无真实 UI 的浅色/深色布局审查结论。
- 没有独立视觉评审/图片许可证清单（全部新生成，无第三方图）。

## 复现命令

```bash
cd site && npm run build
node scripts/generate-assets.mjs
npm run check   # build + quality gate
node scripts/site-audit.mjs > ../docs/site-audit-results.json
```

`generate-assets.mjs` 通过 Playwright Chrome 生成 OG 与 docs 站截图；所有 SVG/JSON 为脚本内联文本。
