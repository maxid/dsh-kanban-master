# 多形态入口（INT-309，部分）

统一看板 BoardPage 被多个 DSH 槽位复用：

| 形态 | 槽位/服务 | 实现 |
| --- | --- | --- |
| 全页面板 | `main` key `dsh-kanban-master` | BoardPage |
| 左侧任务看板入口 | `sidebar.panellist` id `dsh-kanban-master` | 唯一入口，看板图标为空心描边（`currentColor` 跟随 DSH 主题） |
| 右侧栏 tab | `sidebarRightTabs.register`（id/kind `dsh-kanban-master`）+ `sidebar.right.pane.tab` | SideBoardBody → BoardPage `embedded` |
| 会话页头按钮 | `conversation.session.header.utilities` id `dsh-kanban-master-open` | `▦ 任务`，点击 `ctx.get("layout").selectPanel("dsh-kanban-master")`；不可用时派发 `dsh-kanban-master:open` |
| 悬浮入口 | `shell.overlay` id `dsh-kanban-master-floating` | 右下浮动圆钮，15s 轮询 `/state` 摘要：待验收/待处理/运行中/最近；点开卡片后可打开主页面板 |

所有形态都读取同一 `/kanban-master/api/state`、写同一 `/kanban-master/api/command`。BoardPage 每次挂载各自读取 state；页面与 side pane 互不共享 React 状态（例如搜索、页码各自独立，切回主页面板不会丢主页面板的 state，因为主slot保持挂载；side pane 拆除后重新挂载是初始 state）。没有持有第二条数据源。

## 测试

`tests/ui-browser.test.mjs` 第 4 个 Chrome 用例：registrations 含 main、sidebar.panellist、sidebar.right.pane.tab、conversation.session.header.utilities、shell.overlay；sidebarRightTabs 仅 1 个 kind=`dsh-kanban-master` title「任务看板」；侧栏图标为 `fill="none"` + `stroke="currentColor"` 的空心描边；渲染 header 按钮点击后 `layout.selectPanel("dsh-kanban-master")` 被调用；渲染 side pane 出现 `.km-embedded` 含 5 列/9 tabs；渲染 floating 后要点切换显示摘要「待验收 2 · 待处理 2 / 运行中 2 · 最近 40」，打开按钮触发 layout。`npm test` 83/83。

## 未迁入（本任务未完成项）

INT-309 完整规格还包括：**看板内审批**（工具/方案/CUA，含 rc.3 倒计时/hold）、**灵感便签**、**快聊**、**续做草稿**，以及悬浮看板的完整拖拽/位置记忆/多列表。这些仍留在旧 Super Kanban fork，未进入统一 UI/核心；本任务本轮只落地了多形态入口骨架，所以验收清单只有第 1、4 项可勾。审批、便签、快聊、续做草稿的端到端测试没有完成，需后续补做。

## 数据外发

新增的悬浮摘要仅轮询同源 `/kanban-master/api/state`；header 按钮只调用本地 layout/事件。无外部 URL、无埋点、无跨 origin 请求（测试只出现同源请求）。
