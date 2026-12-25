# 统一 UI 外壳与视图（INT-306）

新增 `client.js`（DSH Web 的 `./client` 模块，`window.__ModuleLoader__` 工厂格式），并在 `package.json` 宣告：

- `exports["./client"] = "./client.js"`, `files` 包含 `client.js`
- `dsh.client = { platform:"web", inject:[dsh-client-locale, dsh-client-ui-layout, dsh-client-ui-sidebar] }`

## 入口与兼容

- panel id 与 main key：`dsh-kanban-master`；**唯一**侧栏入口 `sidebar.panellist` id 同为 `dsh-kanban-master`，label「任务看板」。
- 旧链接事件兼容：监听 `super-kanban:open-task` 与 `dsh-taskboard:focus-task`，`detail.id` 打开同一任务详情抽屉；也支持 `?task=<id>` 初始定位、`?view=<board|list|...>` 初始视图。
- 没有其他 panel id 的重复入口。

## 一级视图

页头 + tablist（9 个）：**看板**（backlog / todo / in_progress / in_review / done 五列 + 取消/归档 shelf + 回收站计数）、**待处理**（waitingForHuman / blocked / attention）、**项目**（按 workspace 分组）、**列表**、**层级**、**时间线**、**日程**（execution.mode=scheduled）、**产出**（artifacts/evidence）、**维护**（revision、任务数、observation.scan 状态、刷新）。

统一工具栏：搜索（标题/ID/描述）、按 workspace 筛选、只看 blocked、排序（最近更新/优先级/标题）。列表视图分页（24 条/页，上一页/下一页与页码）。加载中、请求失败（错误框 + 重试按钮）、无任务/无匹配空态都可用。

## 交互

- 看板顶部先选工作区。「进行中」默认手动，可核对后启用持续自动串行或并行，切回手动保留自动队列；「批量待办」只处理当次确认的待办名单。新会话以任务标题命名，续跑保留已有标题。
- 拖动待规划或待办卡片到「进行中」走 `execution.start`，与「立即执行」一致：任务已有执行会话时复用原会话（按重试语义恢复，等价于把任务重新交给同一 DSH 会话），首次执行才创建独立会话。卡片优先打开最新执行会话，详情单列来源会话。拖到「已阻塞」只改阻塞标记，普通移列使用 `task.move`，验收走 `task.accept`。
- 点击卡片/标题打开右侧详情抽屉：标题、状态/优先级/version/workspace、waitingForHuman/blocked/trashed、描述/prompt、blockedBy 前置、checklist 勾选状态（☑/☐）、评论、executions/报告摘要、evidence quote，以及合法状态迁移按钮（发 task.move）。Esc/关闭/遮罩可关闭（关闭按钮在测试中覆盖）。
- 当前 UI 初始加载与每次命令后重新 `GET /state`；未在客户端接入 SSE 增量（下阶段可加）。没有乐观更新，冲突直接显示错误。

## 样式

“账本/印刷室”视觉：暖纸底 + 横格纹、宋体/衬线标题、等宽 meta、朱红印章与双线页头；深色偏好媒体查询、窄屏横向 snap 滚动、reduced-motion、清晰的 `:focus-visible`。CSS 全部由 `client.js` 自带，无外部资产。

## 浏览器验证

`tests/ui-browser.test.mjs`：Node 静态 fixture + 真实 `TaskCenterService` API + 本机 Chrome（Playwright channel chrome；缺浏览器则测试自动 skip）。覆盖：唯一侧栏注册、9 tabs、五列齐全、blocked 筛选、列表分页/搜索/空态、拖拽 backlog→todo 成功（state + version 变）、非法 todo→done 被拒并 toast 提示、两个旧事件打开详情抽屉、API 错误显示与重试恢复。`npm test` 77/77。

## 已知限制（留给 307–310）

- 详情抽屉较简（完整字段/执行操作/版本冲突提示将在 INT-307/308）。
- SK 旧浏览器工作流没有逐条迁移，只新增权威 Chrome 工作流覆盖本任务检查点。
- 仅中文文案与单页视图；i18n/a11y/theme 全量检查属于 INT-310。
- 未接入 SSE；刷新只在初始/命令后。


## INT-307 详情抽屉增强

- 详情抽屉现在包含：目标与来源会话（goal/primarySessionId/sessions/seqEnd/创建更新时间）、验收（acceptanceCriteria + DoD checklist + 最近执行报告）、执行配置（模型/preset/permission/isolation/branch/cron/nextRunAt/lastSkipReason）、执行记录（outcome/attempt/continuationRound/session/start/end/error/report）、分支/worktree、证据/问题/下一步/产出/子任务、评论与历史合并时间线、关系与属性、锁定字段 chips、`completionBasis:"ai-suggestion"` 的「AI 建议 · 待人工确认」标记与 review.requiresHuman。
- 验收 checklist 可直接在抽屉勾选/取消：`POST /command task.checklist`（id + ifVersion）；底部表单 `task.comment_add`（id + ifVersion）；都经 `taskCenter` 的版本检查，成功后 reload state，失败显示 toast（包含版本冲突信息）。
- 键盘：打开抽屉 focus 到关闭按钮；Escape 关闭；Tab 焦点循环限制在抽屉内；role=dialog aria-modal；390px 窄屏抽屉宽度不超过视口且不水平溢出。
- `tests/ui-browser.test.mjs` 新增第 2 个 Chrome 用例：观察型任务（goal/evidence/issues/artifacts/checklist/comments/history/completionBasis）、执行型任务（model/preset/permission/isolation/branch/execution report）均完整展示并可操作；勾选 checklist 使 version 1→2，comment 2→3；直接服务端写入使 UI ifVersion  stale → 点「移至 进行中」得到 toast 的版本冲突反馈；Escape、focus、Tab trap、390px 布局通过；所有请求同源（无外部 URL）。`npm test` 78/78。
- 仍未接入：run/stop/续跑按钮依赖 ExecutionEngine backend 装配（INT-301 backend 尚为可注入接口）；完整 diff 查看只在数据存在时展示摘要。

## 深色 / reduced-motion / 窄屏 Chrome 检查（INT-310 补口）

- 新增 Chrome 用例：390×844、`colorScheme:"dark"`、`reducedMotion:"reduce"` 打开统一看板。
- 断言：`.km-root` 背景 `rgb(29, 26, 22)`、文字 `rgb(237, 228, 210)`；`matchMedia(prefers-reduced-motion: reduce)` true；无横向溢出。
- 之前用例已覆盖：390px 详情抽屉宽度/无溢出、Tab trap、Escape、role dialog。
- `npm test` 139 tests / 138 pass / 1 skip（截图 env-gated）。

## 语言切换（INT-310 部分）

- `client.js` 现在根据 `ledger.settings.unified.locale` 读取 `zh|en`；`uiLocale` + `tr()` + `I18N_EN` 字典。
- 已翻译外壳：header title/kicker/subtitle、9 个 tab 名称、状态标签（Backlog/Todo/In progress/In review/Done/Canceled/Archived）、P0–P3 优先级标签、搜索 placeholder、全部工作区、blocked 复选框、若干按钮。
- Chrome 新用例：`settings.update {locale:"en"}` 后刷新 → `.km-title` 为 Task board、`.km-tab` 首项 Board、todo/in_review 列头 Todo/In review；切回 zh 刷新恢复「任务看板」。
- 仍未做：detail/字段标签/多数按钮/错误/长文案仍中文硬编码；无逐条硬编码漏检脚本。因此 INT-310 清单1仍未勾。

## 本地验收修复（INT-321）：DSH 原生视觉 + 工作区数据 + SSE

- 用户反馈：旧版“报纸/衬线/印章”风格与 DeepSeek Harness 不匹配，且工作区筛选只显示任务里出现的 ID。
- CSS 重做：删掉羊皮纸背景、羊皮纸渐变、衬线字体、双线印章；改用 `--dsw-alias-bg-base / bg-layer-1 / label-primary / label-secondary / border-l1 / border-l2 / brand-primary / state-*` 与 `--dsw-bg-inset / bg-hover`（全部带浅/深 fallback）。圆角卡片+10px 圆角列+状态色点、胶囊 chip、浅色边框，与参考插件/DSH 壳同一套 token。
- 工作区：`createTaskCenterRoutes` 新增 `workspaces` provider，`GET /kanban-master/api/state` 返回 `state.workspaces`（DSH `workspaceRegistry.list()` 的 `{id,title,path}`）；新增 `/kanban-master/api/workspaces`。index 传 `workspaces: () => activeWorkspaces?.list() ?? []`。
  - client 的 workspace 列表 = 真实 registry ∪ 任务里出现的 workspaceId；筛选 option 显示 `title || path || id`；项目视图显示 title/path；卡片新增 workspace chip。
  - 修复前：只从 tasks 的 workspaceId 构造；没有 title/path。
- 实时：BoardPage 增加 `EventSource('/kanban-master/api/events')`，监听 snapshot/change → 60ms 去重后 `load(true)`；页面无需刷新即可看到 tool/其他客户端的改动。
- 测试：`tests/task-center-api.test.mjs` 新增 state 暴露 workspace；`tests/ui-browser.test.mjs` 新 Chrome 用例「real DSH workspace titles...SSE refreshes」；暗色测试 fallback 色改为新 palette（rgb(23,24,27)/rgb(230,232,235)）。`npm test` 145 tests / 144 pass / 1 skip。
- 截图已重生成（site/public/screenshots）——仍是合成 fixture；DEVELOPMENT：`KM_CAPTURE_UI_SCREENSHOTS=1 node --test --test-name-pattern="unified UI screenshot capture" tests/ui-browser.test.mjs`。
- 仍未验证：真实 DSH 页面 reload 后的视觉截图（本机 CUA 报 sessionLocked）；旧数据迁移仍未做。

## 本地反馈第二轮（INT-321）：新建规划任务、详情布局/滚动、导入导出

- **新建任务**：header「＋ 新建任务」按钮 + 待规划/待办列头 ＋ 按钮 → 模态 `NewTaskDialog`；字段标题/描述/工作区（真实 DSH workspaces）/初始状态（默认待规划 backlog，可选待办）/优先级/验收标准/验收清单（每行一项）。创建走 `task.create`，成功后 reload，SSE 亦可更新。
- **详情布局**：不再右侧长抽屉；改为居中的 1100px 圆角模态。独立两栏：主栏 目标/验收/评论与历史/添加评论；右侧摘要 执行配置/执行记录/分支worktree/产出/子任务/关系（背景 inset）。长内容 `.km-drawer { max-height:calc(100vh - 40px); overflow-y:auto; scrollbar-width:thin; }` + `::-webkit-scrollbar` 10px 可见滚动条；长详情测试验证 `scrollHeight > clientHeight` 且可滚动。
- **导入导出**：「维护」可导出 JSON/CSV，导入仅支持 Kanban Master 导出的 JSON 或本插件的 v3 台账备份。替换预览显示会移除的任务数。修改文件、文本或模式后必须重新预览，详见[导入导出](./TRANSFER.md)。
- **旧 dsh-taskboard 导入（本机实际执行）**：plugin_manager 暂禁 dsh-kanban-master → 离线用 `planMigration({version:2,tasks:[]}, ~/.dsh/dsh-taskboard.json)` 得 90 个 task → `previewImport` merge 全 added → `applyImport`（备份 0000000015）→ rev16 共 92 任务（旧90+新2）；重新启用插件。未导入超级看板 10 任务。旧 `dsh-taskboard.json` 未改。
- 测试：`tests/ui-browser.test.mjs` 新增 新建规划任务(dialog) / 导入导出(下载JSON+CSV、legacy file、预览→确认) / detail内滚动；`tests/task-center-api.test.mjs` 新增 export+import；`npm test` 149 tests / 148 pass / 1 skip。
- 限制：CUA 最后检查 sessionLocked=true，无法在本机 DSH 窗口实点新按钮（已用独立 Chrome+同一个 client.js fixture 验证、保存新截图 site/public/screenshots）。旧 taskboard 的 workspaceId 是否全部是当前 DSH 已有 workspace 未逐条确认；导入只从 taskboard 文件，未导 super-kanban。

## 待验收详情文本溢出修复（本地反馈）

- 反馈：打开待验收任务详情时，长 token 撑宽文字/内容整体超出窗高。
- 修复：`.km-drawer, .km-drawer * { min-width:0; }`；`.km-drawer p/li/h2/h3/small/span/a { overflow-wrap:anywhere; word-break:break-word; }`；ul max-width 100% + padding-left 20；textarea/input/select max-width:100%；`.km-drawer { max-height:calc(100vh - 40px); overflow-y:auto; }` 与 10px webkit scrollbar。
- 新 Chrome 用例：给 t-ui-review 注入 2 条超长 comment（70 次 long-token、100 次 segment 的 URL）+ 1000 次重复的描述长文本，1000×560 视口打开：detail scrollWidth<=clientWidth、page scrollWidth<=innerWidth、scrollHeight>clientHeight、可滚到底。npm test 150 tests /149 pass /1 skip。

## 会话跳转与执行按钮（INT-322）

- helpers `taskSessionIds(task)`（primarySessionId → sessions[].id → 最近 executions[].sessionId → claimedBy → createdBy/updatedBy.sessionId → 最近 comments author.sessionId）和 `openSessionTarget(id)`（懒取 `runtimeCtx.get('uiWorkspace').openSession(id)`，fallback `sessions.open(id)`）。
- TaskCard 在主 chips 加「打开会话」按钮（aria-label 打开任务关联会话 <shortid>）；详情 meta 加「打开会话」；「目标与来源会话」里的主会话变成 `.km-link` 可点；execution rows 有「打开会话」。点击后若 current runtime 无 navigation，则 toast「当前 DSH 无法打开该会话（可能已归档或不可用）」。
- 执行动作按钮：立即执行 / 重试 / 续跑 / 继续并重置预算 → `km-btn km-btn-primary km-action-primary`（实心 accent + font-weight600），停止保持普通。
- 测试：Chrome 新用例打开 t-ui-review → 点击主会话 link 设置 window.__kmOpenedSession；点击卡片会话 link；t-ui-todo 立即执行、t-ui-exec 续跑、t-ui-retry 重试的 button class 都含 km-btn-primary。npm test 152/151/1 skip。
- 未在真实 DSH 中点击会话链接验证（fixture uiWorkspace mock 已测；官方服务名参考 dsh-taskboard 的 ctx.get('uiWorkspace')）。

## UI 选择持久化（INT-323）

- 用户反馈：切回任务看板时项目选项被重新初始化，其它控件也可能重置。
- `client.js` 新增 `UI_STATE_KEY = "dsh-kanban-master.ui-state.v1"`、`readUiState()`/`writeUiState()`，把 BoardPage 的 `view / query / blockedOnly / sortBy / workspaceFilter / page` 写入 `localStorage`；首次渲染从 storage 恢复，URL 的 `?view=` 仍优先（便于链接直达）。
- 恢复时校验：view 必须在 VIEWS 内；sortBy 必须 updated/priority/title；page 必须正整数；workspaceFilter 在首次加载 ledger 后若已不在当前工作区列表（host workspaces ∪ tasks workspace ids）则自动清空（Chrome 用例写 missing-workspace-id 到 localStorage 后 reload 验证下拉恢复为空）。
- 测试：新 Chrome 用例设置 workspaceFilter=ws-ui、query=Gamma、sortBy=title、blockedOnly=true、view=项目 → page.reload 后四项和 tab 都恢复；清空 workspaceFilter 后再次 reload 仍为 ""，query 保持 Gamma。`npm test` 153 tests / 152 pass / 1 skip。
- 限制：持久化只针对这些筛选/视图状态；`selectedIds`、打开中的详情、滚动位置不持久化；localStorage 是每浏览器 profile 的。

## 紧凑顶部 + 内部纵向滚动（INT-324）

- 参考 dsh-taskboard 的紧凑布局：顶部从 ~240px 压到约 60px：隐藏 kicker/副标题，标题 18px + 任务数；`km-controls` 一行放视图 tabs + 搜索/工作区/blocked/排序；空选择时隐藏 groupbar。
- `.km-root` 改为 `height:100%; min-height:0; display:flex; flex-direction:column; overflow:hidden`。`.km-board` 用 `flex:1; min-height:0; align-items:stretch; overflow-y:hidden`；`.km-column` 为 flex column；新增 `.km-cards { flex:1; min-height:0; overflow-y:auto; }` 包裹每列卡片；列头固定不滚。其它视图 `.km-root > .km-pane { flex:1; min-height:0; overflow-y:auto; }`。
- 测试：Chrome 新用例 1320×900：`.km-head` height ≤60、`.km-board` top ≤120、root 高度 ≤ viewport、board 底部在窗口内、待办列 `.km-cards` overflowY=auto 且 scrollHeight>clientHeight 可设 scrollTop>0、页面 documentElement.scrollHeight ≤ viewport；列表 view 的 `.km-pane` 也 overflowY=auto 且可滚。`npm test` 154 tests / 153 pass / 1 skip。截图已重生成。

## 全部工作区分组 + 色彩层级（INT-326）

- 当 `workspaceFilter === ""`（「全部工作区」）：看板每列的卡片按 `workspaceId` 分组，组头 `button.km-grouphead` 带 `aria-expanded`、chevron（▸/▾）、workspace title、数量；点击折叠/展开。按 `workspaceName` localeCompare 排序。折叠状态 `${status}:${workspaceId}` 存 localStorage `collapsedGroups`（随 UI state v1）。
- 选中单个 workspace 时保持平铺（不渲染 grouphead）。列表视图在全部工作区时也按 workspace 分组（`.km-list-group-title` + `.km-ws-group`），单工作区时平铺。
- 文字层级：新增 `--km-faint: color-mix(in srgb,var(--km-muted) 72%, transparent)`；卡片标题 ink + font-weight600，描述 secondary + 2 行 clamp，ID faint，meta muted；priority chip 带色（P0 red/P1 gold/P2 teal），详情 meta same。detail：h2 primary ink，h3 secondary muted+12px，body ink，small/时间 metadata faint。Chrome 用例断言卡片三种颜色且 weight≥600，详情 title/section/body/small colors differ。
- API 前缀重命名：`/task-center/api` → **`/kanban-master/api`**（全局 client/tests/docs/site）避免与其它插件冲突；仅 host 实际注册它 + `/dsh-taskboard`/`/super-kanban/api` compat 仍只存在 direct API 测试路径（index compat:false 不注册）。`npm test` 156 tests/155 pass/1 skip。

## 底部抽屉式任务详情（taskboard 风格）

- 取消居中模态：不再渲染 `.km-scrim`，不再使用 `role="dialog"`/`aria-modal`/Tab 焦点陷阱；`.km-drawer` 改为 `.km-root` flex 列中 `.km-board` 之后的 `flex:0 0 auto` 内嵌面板（`role="region"`，`max-height:55%`，`min-height:180px`，内部 `overflow-y:auto`），随看板列收缩让出空间；`data-priority` 在顶部显示 3px 优先级色条。
- 头部重排：标题 + 状态胶囊（`data-status-pill`）同一行；下方 meta chips、`更新 <time> · TASK <id>` 摘要；右侧 `编辑任务` / `关闭` 按钮。动作条 `.km-drawer-actions` 横向排列状态迁移 pill、回收站/恢复与执行动作；验收面板常驻其下。内容区 `.km-detail-body` 两栏卡片（≤860px 单栏）：主栏 目标与来源会话/验收/评论与历史/添加评论；侧栏 执行配置/执行记录/分支worktree/证据/问题/下一步/产出/子任务/关系与属性；评论输入框与按钮同行。
- 交互：Escape 关闭；点击抽屉外部关闭（卡片、列表行、模态弹窗、toast 除外，点击其他卡片直接切换任务）；不再自动困住 Tab 焦点（仍聚焦关闭按钮）。
- 测试：新 Chrome 用例验证无遮罩、role=region、无 aria-modal、位置在 `.km-board` 下方且不超出视口、宽度覆盖 90% 以上、overflow-y:auto、点击卡片切换任务、点击外部关闭；原有焦点陷阱断言更新为非线性（非模态）合同；长内容滚动/窄屏无溢出用例继续通过。`npm test` 190 tests / 189 pass / 1 skip。

- 宽度自适应：`.km-drawer` 增加 `align-self:stretch; width:100%; max-width:100%` 并作为 CSS container（`container: km-drawer / inline-size`）。`@container km-drawer (max-width:760px)` 将 `.km-detail-body` 折为单栏；`(max-width:520px)` 让头部按钮换行到独立一行、`.km-comment-form` 纵向堆叠（textbox 自适应宽度、按钮右对齐）。Chrome 用例：在 1280 视口内嵌 420px 侧栏渲染 `sidebar.right.pane.tab`，打开详情后断言 drawer 填满容器、无横向溢出、内容为单栏、评论表单 column；主看板用例追加窗口 resize 到 900px 后 drawer 随视口缩放的断言。`npm test` 191 tests / 190 pass / 1 skip。

## 泳道分组样式对齐 taskboard

- `.km-ws-group` 改为 `display:flex; flex-direction:column; gap:6px`，相邻分组 `margin-top:6px; padding-top:6px; border-top:1px dashed var(--km-border)`。
- `.km-grouphead`：`padding:3px 6px; border-radius:6px; gap:5px; font-size:11.5px; font-weight:600; color:var(--km-muted)`；`position:sticky; top:0; z-index:2` 并在卡片滚动容器内吸顶（不透明叠层背景：hover + inset 渐变叠在 `--km-paper` 上）；`user-select:none`。
- 图标改为与 taskboard 相同的内联 SVG：12×12 折叠箭头（`m5 3 5 5-5 5`，`aria-expanded=true` 时 `rotate(90deg)`）+ 12×12 文件夹图标（stroke 1.3，容器 `opacity:.8`）。
- 名称 `flex:1` 省略号；计数改为胶囊（10px / 500 / padding 0.5px 5px / radius 10px / inset 背景）；组内卡片间距 8px 且卡片 `margin:0`。
- Chrome 用例验证上述 computed styles、两个 SVG 均渲染 12×12、展开/折叠箭头旋转、滚动时组头吸顶。`npm test` 192 tests / 191 pass / 1 skip。

## 执行提示词标签 + 统一 select 样式（2026-12-22）

- 「执行提示」标签改名「执行提示词」：新建任务（`field` label）、编辑任务（label + aria-label）、详情章节标题、退回 toast、`I18N_EN` key 与站点指南文案同步；测试 getByLabel 更新。
- 下拉框统一自定义外观：`.km-root select:not([multiple]):not([size])` 设 `-webkit-appearance:none; appearance:none`、`padding-right:26px`、`background-image` 内联 SVG chevron（#868c98 描边，`right 8px center` / 11×11）、`background-color:var(--km-panel)`、`color:var(--km-ink)`、`color-scheme:inherit`；`:hover:not(:disabled)` 加深边框，`:disabled` 降透明度；`option` 使用 panel/ink 配色。覆盖工具栏筛选/排序、工作区执行条、设置面板与新建/编辑弹框内所有单行 select；多选 select 保持原生列表。
- Chrome 用例遍历工具栏/设置/新建弹框的 select，断言 appearance none、SVG chevron 不重复、右内边距 26px、圆角 7px、实线边框；`npm test` 249 tests / 248 pass / 1 skip。

## 编辑任务与新建任务表单对标（2026-12-22）

- 任务模型 placeholder 由「跟随默认模型 / provider/model（留空跟随设置）」统一为「跟随工作区默认模型」；新建任务优先级选项改回纯 `P0–P3`（`priorityLabel`），不再带「紧急/高/普通/低」。
- `EditTaskDialog` 重写为 `<dialog class="km-modal km-composer">`：头部 app tile + 标题 + 副标题 + 关闭；`.km-composer-body` 双栏（→780px 单栏）：左 `.km-composer-options` 标题、优先级/截止日期、前置任务、任务模型/执行预设（均带 datalist 目录，延续 `useTaskCatalogs`）、执行权限/隔离方式、状态标记（阻塞/等待人工 + 原因）、调度字段；右 `.km-composer-notes` 描述/执行提示词/验收标准；底部 `.km-composer-foot` 提示 + 取消 + 保存任务（⌘/Ctrl+Enter 提交）。
- 下拉选项复用 `priorityLabel`/`permissionText` 与新建弹框完全一致；`.km-composer .km-field label.km-toggle` 恢复横向 flex，checkbox 取消 100% 宽度与 34px 高度。
- 详情抽屉外部点击关闭排除 `dialog`/`.km-modal`/`.km-composer`，在编辑弹框内点击不再关掉抽屉。
- Chrome 用例对比新建/编辑两弹框的 model placeholder、preset placeholder、priority/permission/isolation 选项文本、composer 双栏结构与左右列位置；`npm test` 250 tests。

## 导入与项目页的工作区对账（2026-12-22）

- 宿主 `/state` 返回 `workspaces` 与 `workspacesKnown`；客户端工作区列表标记 `registered`，任务里出现但本机注册表不存在的工作区显示「本机不存在」。
- **导入（维护 → 导入 / 导出）**：预览后若有 `missingWorkspaces`，显示「本机不存在的工作区」面板，每个工作区可选择「合并到已有工作区」（下拉选择本机工作区）或「创建新工作区」（填写路径/可选标题，调用 `workspace.create`）。选择/创建后自动带 `workspaceMap` 重新预览；仍有未映射工作区时「确认导入」禁用。确认导入时一并发送 `workspaceMap`，导入任务的 workspaceId 被改写且清除旧 workspacePath/workspaceTitle。
- **项目页**：本机不存在的工作区卡片带「本机不存在」标记与 ID，并提供「合并到此工作区」（选已有工作区 → `workspace.reassign`）、「新建工作区并合并」（`workspace.create` → `workspace.reassign`）以及「移除项目」（红色按钮位于缺失面板右上角，点击先弹出确认框；确认后调用 `workspace.remove`，把该工作区未删除任务软删除进回收站、清除进度策略并写入 `settings.dismissedWorkspaces`，运行中/排队任务会被拒绝）。回收站同时展示「已移除的项目」（来自 `dismissedWorkspaceRecords`/`dismissedWorkspaces`，显示标题、随项目移入回收站的任务数与移除时间），点「恢复项目」调用 `workspace.restore`：清除移除标记并恢复该次移除连带移入回收站的任务（此前已单独在回收站的任务不动），项目卡片重新出现。合并后任务 version+1 并记录 `workspace_reassigned` history，卡片从缺失列表消失、归入目标项目。缺失工作区即使 0 个活跃任务（例如任务全在回收站）也会显示卡片直到显式移除；移除后无活跃任务的卡片隐藏（写入 dismissedWorkspaces），若之后有任务从回收站恢复或新任务进入该工作区则重新出现。
- **目录选择**：新建工作区路径输入（项目页缺失卡片与导入预览的创建工作区表单）旁均有「选择目录」按钮，经宿主 `uiWorkspace.pickDirectory()`（桌面端 `__DSH_DIRECTORY_PICKER__`）打开系统目录选择器并回填绝对路径；取消选择不修改输入，环境不支持时提示手动输入。
- 后端命令：`workspace.create {path,title?}`（经宿主 `workspaceRegistry.create`，未提供注册表返回 501）、`workspace.reassign {from,to}`（仅用户；运行中/排队任务 409；迁移 progressPolicies 与执行组 workspaceId）、`workspace.remove {workspaceId}`（仅用户；软删除进回收站并清除该工作区 progressPolicies；运行中/排队任务 409）。
- Chrome 用例覆盖项目页合并/新建/移除流程、系统目录选择回填与取消，以及导入预览的合并/新建映射；`tests/workspace-mapping.test.mjs` 覆盖 transfer.ts、HTTP 与命令层；`npm test` 261 tests（260 pass / 1 skip）。

## 任务子智能体选择（2026-12-22）

- 新建任务与编辑任务表单的左侧执行配置区新增「子智能体」下拉框，选项为「不使用子智能体 / Codex 子智能体 / Claude Code 子智能体」，分别写入 `subagent` 的未设置 / `codex` / `claude-code`；编辑时选择「不使用」会提交 `subagent: null` 清除。
- 任务详情「执行配置」显示 `子智能体：Codex` 或 `子智能体：Claude Code`，执行记录显示该次执行的 `子智能体`；工作区自动执行/执行组预览行也会附带子智能体标签。
- 新建任务可通过 `taskboard_create` / `task.create` 指定 `subagent`（枚举 `codex | claude-code`）；`task.update` 与 `taskboard_update` 仍仅允许用户修改该字段。
- Chrome 用例覆盖新建/编辑保存与详情展示、子智能体选项与新建/编辑下拉一致性；`npm test` 270 tests（269 pass / 1 skip）。

## 回收站分组与已完成时间范围（2026-12-24）

- **维护 → 回收站**：回收站任务按项目（workspace）分组，组头沿用 `.km-grouphead`（`aria-expanded`、折叠状态存 `collapsedGroups` 的 `trash:<workspaceId>`）；每组默认只预览最近 8 条（按 `trashedAt` 倒序），超过 8 条时提供「显示全部（N）」/「收起」（`data-action="toggle-trash-group"`），避免回收站内容无限拉长页面。
- **看板 → 已完成列**：时间范围以分段图标按钮组放在已完成列标题栏（`data-section="done-range-group"`、`role="group"`、`aria-label="已完成时间范围"`；按钮 `data-action="done-range"`，`data-range="1d|7d|30d|all"`，`aria-pressed` 表示当前项，默认 `1d` 最近 1 天，可切换 1 周 / 1 月 / 全部，选择存 UI state 的 `doneRange`；按钮组使用 `--km-border-strong` 的 1px 实线边框、圆角和分隔线）；完成时间优先取 `review.acceptedAt`，其次历史 `accepted` 记录、`updatedAt`、`createdAt`。范围外任务不计入列头计数和 `doneColumnLimit` 上限，只显示「已隐藏 N 张更早完成」（`data-section="done-hidden"`）与垃圾桶图标「更早完成移入回收站」（`data-action="trash-lane"`，`data-trash-lane="done"`，`data-count` 与角标显示数量，逐个调用 `task.delete`，可从回收站恢复）。已完成卡片新增垃圾桶图标快捷动作「移至回收站」（`data-action="card-trash"`，24px 红色描边/浅红底圆形按钮，`aria-label`/tooltip）。
- Chrome 用例覆盖回收站分组/预览/展开/折叠，以及已完成列 1 天/1 周/1 月/全部切换、批量移入回收站和单卡移入回收站；`npm test` 329 tests（328 pass / 1 skip）。

## 危险操作确认弹框（2026-12-25）

- 新增共享确认弹框 `ConfirmModal`（`.km-scrim.km-modal-scrim` + `.km-modal.km-confirm-modal`，`role="dialog"`、`aria-modal="true"`；Esc、点击遮罩和「取消」关闭，默认焦点落在「取消」，确认按钮使用危险红色样式）。
- 所有移入回收站操作均先弹框确认再调用 `task.delete`：详情抽屉「移入回收站」、已完成卡片垃圾桶图标（`data-action="card-trash"`）、各泳道标题栏批量「移入回收站」（`data-action="trash-lane"`）。确认弹框按钮为 `data-action="confirm-trash"` / `data-action="cancel-trash"`；取消不会修改任何任务。
- 维护页「恢复备份」先确认再调用 `backup.restore`（`data-action="confirm-backup-restore"` / `cancel-backup-restore`）；导入「确认导入」先弹出确认合并/替换（`data-action="confirm-import-apply"` / `cancel-import-apply`）后才调用 `import/apply`。
- 项目页「移除项目」保留既有确认弹框。Chrome 用例覆盖移入回收站、批量移入回收站、备份恢复和导入确认的取消/确认路径。

## 泳道工具栏批量回收与图标提示（2026-12-25）

- 每个任务泳道（待规划、待办、进行中、已阻塞、待验收、已完成）标题栏都常驻垃圾桶图标按钮（`data-action="trash-lane"`、`data-trash-lane="<lane>"`、`data-count` 为当前作用域任务数）；无任务时保留但禁用，不再因没有可清理任务而消失。
- 作用域跟随工作区筛选：未选工作区时该按钮对本泳道全部工作区任务生效；选择工作区后只对当前工作区生效。确认框会显示泳道名称、目标数量，并提示可从回收站恢复。
- 已完成列的垃圾桶并入时间范围分段按钮组（位于组内、与范围按钮共享边框与分隔线）；有更早隐藏任务时清理更早完成，否则清理当前已完成泳道任务；所有批量移入回收站都经 `ConfirmModal` 确认。
- 图标按钮悬停/键盘聚焦时通过 `data-tooltip` 显示自定义 tooltip（同时保留 `aria-label`/`title`），时间范围四个图标提示分别为「最近 1 天 / 最近 1 周 / 最近 1 月 / 全部」。
- Chrome 新用例覆盖全部泳道常驻按钮、全工作区批量回收、选择工作区后按工作区隔离清理、空泳道禁用态以及 hover tooltip；`npm test` 330 tests（329 pass / 1 skip）。
