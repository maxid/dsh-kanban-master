# Changelog

All notable changes to dsh-kanban-master are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

- 适配 DeepSeek Harness 0.4.0-rc.2：更新兼容基线文档与安装说明；修正 `package-lock.json` 根包仍为旧 `>=0.3.0-rc.4 <0.4.0-0` 的陈旧 `engines.dsh` 元数据并与 `package.json` 同步。rc.2 仅新增 `write`/`apply_patch`/`ctx.fs.writeText` 的 `0644` 新文件权限（本插件不使用）；插件使用的 host/client API 无变化，无需运行时代码改动。`npm run check` 334 项（333 通过 / 1 项截图环境跳过），并在真实 DSH 0.4.0-rc.2 macOS 桌面宿主验证插件加载、SQLite 台账读取与 Web UI 看板渲染。

## [0.3.0] - 2026-12-28

- 适配 DeepSeek Harness 0.4.0-rc.1：`engines.dsh` 改为 `^0.3.0-rc.4 || ^0.4.0-rc.1`，继续兼容 DSH 0.3 系列；原范围 `>=0.3.0-rc.4 <0.4.0-0`（及单纯抬高上界）在 SemVer 预发布规则下会排斥 `0.4.0-rc.1`，因此显式声明 0.4 预发布范围。
- 工作区路径读取兼容 DSH 0.4 工作区环境：优先通过 `defaultEnvironmentId` 调用 `workspaceRegistry.environments.mainDirectory()`，旧宿主回退 `Workspace.path`；看板工作区列表、Agent 工具的工作区映射、新建工作区返回路径、执行会话 cwd 与 `attachSession` 判断统一走新的 `workspace-compat` 兼容层。
- 会话扫描兼容 DSH 0.4 的 `workspace.json` v3：从 `environments[defaultEnvironmentId].resources` 取主目录，同时保留 v2 `workspaces[*].path` 解析；v3 下按 `sessionIds` 与主目录都能把会话归到工作区。
- DSH 0.4 的 `MISSING_CREDENTIAL` / `no API key` 错误归类为配置/权限错误（等待人工处理），不再落入未知错误。
- 测试：修复既有浏览器用例与 SSE 自动刷新竞态导致的「重试」按钮偶发超时；新增工作区 v2/v3 兼容与观察扫描用例。`npm run build` 通过，`npm test` 334 项（333 通过 / 1 项截图环境跳过）；在隔离 DSH 0.4.0-rc.1 Web 宿主验证插件加载、工作区创建/列表、真实 `agents.create` 会话挂载、真实会话扫描、确定性 backend `queued → in_review → report → done` 闭环以及真实 Web UI 看板渲染。

## [0.2.2] - 2026-12-25

- 维护页回收站改为按项目分组并可折叠，每组默认预览最近 8 条，更多任务通过「显示全部（N）」/「收起」展开，避免回收站无限拉长。
- 看板已完成列的时间范围（默认最近 1 天，可切换 1 周 / 1 月 / 全部，完成时间以验收时间为准）与「更早完成移入回收站」改为标题栏图标按钮（时间范围为带边框的分段按钮组，批量清理带隐藏数量角标），范围外只显示隐藏提示；已完成卡片新增更醒目的红色垃圾桶图标快捷动作「移至回收站」。
- 危险操作新增确认弹框：移入回收站（详情抽屉、已完成卡片、批量更早完成任务）、恢复备份以及确认导入（合并/替换）均须在弹框中确认后才执行，取消或按 Esc 不会改动数据。
- 每个看板泳道标题栏常驻批量「移入回收站」图标按钮（空泳道保留禁用态，未选工作区时作用于所有工作区，选中工作区后仅作用于当前工作区）；已完成列的垃圾桶图标并入时间范围按钮组，所有图标悬停显示 tooltip。

## [0.2.1] - 2026-12-23

- 修复网络/DNS 故障导致串行自动执行连环失败：将 `getaddrinfo` / `ENOTFOUND` / `ECONNREFUSED` 等连接错误归类为 `network`，按 30s→2m→10m 退避持续等待网络恢复且不升级为待人工；等待及网络重试期间同工作区后续自动任务保持排队，成功后继续。
- 修复串行模式「清理待人工」后失败卡片全部显示「进行中」：旧网络失败会被重新分类并按泳道顺序入队，仅首任务执行、其余卡片显示「排队中」；自动等待统一显示「等待中」（`data-wait-reason` + 网络/重试用例图标与 tooltip 区分原因），失败/取消/中断的最新执行不再误显示「进行中」。
- 左侧菜单入口及复用的看板图标改为空心描边风格（`fill="none"`、`stroke="currentColor"`），跟随 DSH 侧栏主题配色与选中状态。

## [0.2.0] - 2026-12-23

- 存储升级：生产账本切换为 SQLite（`$DSH_HOME/dsh-kanban-master.sqlite`，WAL、单写者串行队列、任务行增量写入与看板索引）；首次启动自动把 v0.1.0 的 v3 JSON 台账迁移到 SQLite，迁移前写逐字节 `.pre-sqlite.bak.json` 备份、临时库读回校验、幂等 sha 检查与冲突保护，旧 JSON 保持原样并写 `.migrated.json` 标记。
- 平滑降级：新增 `npm run migrate:rollback-sqlite -- --dsh-home "$DSH_HOME"`（或 `node scripts/rollback-sqlite.mjs`），把 SQLite 账本导出并校验为 v0.1.0 可读的 v3 JSON，备份现有 JSON 后删除 SQLite/`-wal`/`-shm`/标记；`--out` 仅导出不删库。导出/导入格式、`/command`、备份恢复与旧 `.bak.json` 保持兼容，详见 `docs/SQLITE-UPGRADE.md`。
- SQLite 备份：默认最多每 5 分钟生成 `.bak.sqlite` 快照（保留最近 8 份），导入与恢复前强制备份；`backup.list`/`backup.restore` 同时兼容 `.bak.json` 与 `.bak.sqlite`，恢复仍拒绝活动执行并暂停未结束执行组。
- 大任务量读取：新增 `GET /kanban-master/api/tasks?limit=&cursor=` 游标分页（默认 50，保留旧 `/tasks` 无分页响应）与 `GET /kanban-master/api/changes?since=<revision>` 净变化接口（任务 upsert、物理删除、依赖阻塞；settings/顶层层变更返回 `resync`）；浏览器 SSE `change` 改为增量 patch 变化任务，失效/缺口回退完整 `/state`，旧 `/state` 与 `/events` 契约保持不变。
- 性能与文档：copy-on-write 草稿按脏节点定位变化任务，100k 任务单任务更新中位数约 0.2-0.3 ms；新增 `npm run bench:ledger:sqlite`（1k/10k/100k）与 `docs/SQLITE-BENCH.md`，更新 `docs/CONTRACT.md`、ADR-0002、备份/API 文档与迁移指南。

## [0.1.0] - 2026-12-23

- 任务卡片新增亮色状态标签：进行中（亮绿）、待人工（亮橙）、阻塞中（亮红）、排队中，深色主题同步配色。
- 顶部操作栏新增「清理待人工」：清除所选工作区的等待人工标记与原因、重置重试预算，并立即重新排队可自动恢复的失败任务；宿主启动时也会按当前错误分类重新检查旧失败记录，包括会话取消导致的 `failed` / `user_cancel` 进度任务。详情抽屉新增「重新加入自动执行」，可将失败/中断/取消的在途卡片按当前泳道顺序重新加入自动队列。
- 修正自动串行调度：按看板当前泳道排序执行；前置任务终止、停止自动重试或等待人工时不再阻塞后续任务；已终止任务重新加入后按当前排序参与队列，若排在前面则先于后续任务执行。`AMBIGUOUS_DELIVERY` 与目标被中断归为可自动重试故障。
- 任务支持指定 DSH 子智能体（`subagent: "codex" | "claude-code"`）：新建/编辑任务下拉选择，详情与执行记录展示，执行提示词强制通过原生 `subagent_codex` / `subagent_claude_code` 工具委派（子智能体不继承上下文，失败不静默回退主智能体）；续跑提示词保留该要求，修改子智能体后重试/续跑会新建会话，任务 `/command` `task.create`/`task.update` 与 `kanban_create` 支持该字段（update 仅用户可改），Task v3 JSON Schema 同步扩展。
- 停止进行中的任务不再把任务退回待办泳道：任务保持在进行中，仅清除认领并把执行记录标为 canceled，可原地重试/续跑或手动移动。
- 停止任务时，若对应 DSH 会话有 Goal，改为调用 `goals.pause` 持久暂停（phase=paused、activation=disarmed，手动重试可恢复），不再只是 disarm；停止逻辑从不调用会话归档接口。停止执行时同步补充回归测试。
- 停止或完成执行后保留插件持有的 DSH 会话句柄，不再 dispose（DSH 会在 `session/disposed` 后从桌面侧栏移除该会话行）；句柄在插件卸载时统一释放。停止时记录当前 Goal ID，并以 `keepInbox` 取消当前 turn。
- 项目页「本机不存在」的工作区卡片新增「移除项目」（位于缺失面板右上角、红色危险样式，点击弹出确认框；回收站仅存任务，工作区本身通过 dismissedWorkspaces 标记移除）：将其中未删除任务软删除进回收站、清除该工作区自动执行策略并把工作区写入 `settings.dismissedWorkspaces`（无活跃任务的卡片在显式移除前保持可见，移除后隐藏；恢复任务或新任务进入后会重新出现）。新增仅用户命令 `workspace.remove`，运行中/排队任务会拒绝。
- 维护页回收站新增「已移除的项目」分组：展示 `workspace.remove` 记录的移除项目与任务数，支持「恢复项目」（`workspace.restore`）清除移除标记并恢复随项目移入回收站的任务；已移除项目的历史记录也会在回收站补显示并可恢复。
- 新建工作区的路径输入支持选择系统目录：项目页缺失卡片和导入预览的创建表单旁新增「选择目录」按钮，调用宿主 `uiWorkspace.pickDirectory()`（桌面端原生目录选择器）回填绝对路径，取消保持不变。
- 导入预览会识别本机不存在的导入工作区（`missingWorkspaces`）：可逐个合并到已有工作区或创建新工作区（`workspaceMap`），未处理前禁止确认导入；项目页对「本机不存在」的工作区提供同样的合并/新建操作。新增仅用户命令 `workspace.create`（经宿主 `workspaceRegistry.create`）与 `workspace.reassign`（迁移任务、历史、进度策略与执行组并清理旧路径）。
- 任务模型 placeholder 统一为「跟随工作区默认模型」；新建任务优先级选项改回纯 P0–P3（移除「紧急/高/普通/低」修饰）。
- 编辑任务弹框重建为与新建任务同款的 `.km-composer` 双栏布局：左栏 标题 / [优先级, 截止日期] / 前置任务 / [任务模型+目录, 执行预设+目录] / [执行权限, 隔离方式] / 状态标记 / 调度字段；右栏 任务描述 / 执行提示词 / 验收标准；共用下拉选项、placeholder、datalist 目录与底部提示+操作栏；修复抽屉在原生 dialog 内点击时被外部点击关闭的问题。
- 表单与详情标签「执行提示」统一改为「执行提示词」（新建/编辑对话框、详情章节、退回 toast 与文档）。
- 统一下拉框样式：所有单行 `<select>` 使用 `appearance:none` + 自定义 SVG chevron（右 8px、11px 图标、右侧留白 26px），背景/文字跟随 `--km-panel`/`--km-ink`，`color-scheme:inherit`，option 显式配色，hover/disabled/focus 状态统一；覆盖工具栏、工作区执行条、设置面板与新建/编辑弹框。
- 网络中断后的重试通过 DSH 原生接口恢复同一会话的「待继续的目标」，保留目标进度和轮次，不再清除重建或重复发送任务提示。
- 手动重试、自动重试和「继续并重置预算」复用上次执行会话，避免临时故障在 DSH 侧栏反复创建同名对话。会话忙碌或暂时无法读取时不另开会话。
- 按工作区开启「进行中」自动串行或并行执行，排队、暂停和中断恢复可跨宿主重启保留。接管存活会话，避免与 DSH 重复恢复；连续中断最多自动续跑 3 次。
- 新执行会话在启动目标前以任务标题命名，续跑不覆盖已有标题。客户端检测到旧版执行服务时会提示重启 DSH。
- 从待规划或待办拖入「进行中」或点击「立即执行」时，任务已有执行会话则复用同一 DSH 会话（按手动重试语义恢复暂停的 Goal），仅首次执行新建独立会话，避免停止后重试产生重复会话；任务未指定模型时继承看板或 DSH 默认模型。
- 维护页仅导入 Kanban Master JSON 和 v3 台账备份，替换前显示移除数量。中英文指南补充直接从 GitHub 安装、导入导出和备份恢复步骤。
- 新建任务改为桌面双栏、窄屏单栏弹框，按执行方式展示定时配置，操作按钮始终可见。侧栏、会话页头和悬浮入口统一使用看板图标。
- 「进行中」下方集中显示手动阻塞与未满足前置条件的任务，支持拖入标记、解除和全宽筛选，不改变任务原状态。
- 九个视图按用途展示任务。时间线按日期回放事件，层级可折叠依赖，日程支持按天查看与新建截止任务，产出可按文件或报告追溯任务。
- 重做中英文文档站首页、导航和视图导览，使用示例工作区的插件实拍截图演示操作。
- 看板按工作区预览并确认串行/并行执行，按依赖顺序派发。维护页显示阻塞原因并可暂停、继续或取消后续调度。旧规划不会自动启动，导入和备份恢复不会重放旧执行。
- 建卡和编辑共用依赖、定时与执行配置，按工作区和权限默认值初始化；补齐退回重做、清单验收、回收站恢复及失效编辑保护。
- DSH 执行使用宿主模型、实际挂载的 preset 和会话权限；隔离任务使用准备好的 worktree。取消、Goal 停滞和历史成功事件不再误报成功。
- 按工作区扫描 SQLite/v4 会话，增量去重并保留手动修改。AI 研判默认关闭，需独立启用；扫描支持取消、规则回退，空增量不再反复轮换备份。

- 泳道工作区分组对齐 taskboard：分组容器 flex column gap 6 + 分区分隔虚线；组头 sticky 置顶（不透明叠层背景）、padding 3px 6px、圆角 6、字号 11.5/600、gap 5；SVG 折叠箭头（12×12，展开旋转 90°）+ 文件夹图标（12×12，opacity .8）；名称 flex:1 省略号；计数胶囊 10px/500、padding 0.5px 5px、圆角 10；组内卡片 gap 8 去 margin。
- 任务标题取消粗体：卡片标题（`.km-card h3`）、详情标题（`.km-drawer h2`）与列表标题统一 `font-weight:400`，层级改由字号与颜色区分；截图已重生成。
- 任务详情宽度自适应：`.km-drawer` 显式 `width:100%; align-self:stretch` 跟随容器/窗口缩放；以 `.km-drawer` 自身为 CSS container（`container:km-drawer / inline-size`），≤760px 时内容双栏折为单栏，≤520px 时头部按钮单独一行、评论输入框与按钮纵向堆叠（嵌入式侧栏同样生效）。
- 任务详情改为 taskboard 风格底部抽屉：取消居中模态与遮罩（无 role=dialog/aria-modal/焦点陷阱/遮罩关闭），改为看板下方内嵌全宽面板（`role=region`，max-height 55%，内部滚动）；标题 + 状态胶囊 + meta chips + 更新时间摘要的头部，右侧编辑/关闭按钮；状态迁移与执行动作改为横向 pill 操作条；验收面板与双栏卡片式内容区重新排版；点击外部（卡片/列表行/弹窗除外）或 Esc 关闭。
- 优先级标签统一为纯 P0/P1/P2/P3（P0 不再附带「紧急」字样）。
- 任务卡片按泳道裁剪：移除描述、任务 ID、工作区标签（改由分组头展示）等冗余信息；backlog/todo/in_progress 仅保留标题 + 优先级/阻塞/待人工/清单/会话快捷入口/时间；in_review 显示「改动文件（Git）」「验收核对：Checklist n/m」、模型/权限/会话与 ✓完成、✗退回 快捷操作（未勾完清单时打开详情确认，退回打开详情填写原因）；done 保留 git/验收摘要与完成标记、不显示操作按钮。
- 执行组按工作区：移除任务卡片多选复选框；看板顶部改为「按工作区执行」（选择工作区 + 串行执行/并行执行），`group.create` 支持 `workspaceId`（快照该工作区全部未删除/未取消/未归档任务并排除其它工作区）。
- 执行主路径接线（2026-12-21）：index 通过 workspaceRegistry 提供 `cwdForTask`、经 `permissionPresets`/`sessions` 应用 session 权限；`task.create` 用 unified settings 填充默认 permission/isolation；ExecutionEngine 模型解析 task.model → settings.model、并发读 settings.maxConcurrent、`execution.start` 检查依赖门（manual gate，未满足 409 `dependency_blocked`）、成功结算内调用 `applyPeriodicCompletion`。
- 调度器接线：宿主入口构造并启动 `SchedulerService`（默认定时器 unref），随插件释放；周期完成策略随执行结算生效。
- Git 隔离接线：新增 `git-execution.ts`（worktree/镜像准备 + prompt 注入 + 续跑复用 + 非 git 降级 + 结算证据 `execution.worktree.evidence`）；新增命令 `git.merge` / `git.cleanup` 与详情抽屉按钮。
- 观察 LLM + 自动扫描：`observation-llm.ts` 绑定宿主 `llm.stream`（model 来自 settings，预算来自 aiBudget），`aiEnabled`/`maxAiCalls` 支持动态函数；宿主每 5 分钟增量自动扫描（`scanEnabled` 控制，`DSH_KANBAN_MASTER_SCAN_INTERVAL_MS` 可覆盖）。
- 任务编辑与恢复：`task.update` 支持 user 编辑 model/presetId/isolation/execution 并校验；新增 `task.restore`、`backup.list`、`backup.restore`；客户端新增编辑任务对话框、回收站删除/恢复、维护页备份与恢复面板；新建任务表单增加 prompt/model/preset/permission/isolation 字段。
- 完成列：新增 unified setting `doneColumnLimit`（10..500，默认 50）；完成列按上限渲染（搜索豁免）可显示全部，可折叠并持久化；SettingsPanel 增加对应字段。
- 测试：292 tests（291 pass / 1 skip）。

## [0.1.0-preview] - 2026-12-20

- INT-405：用户明确批准仅创建 GitHub tag `v0.1.0` 与 GitHub Release（0.1.0 技术预览），npm 未发布；发布说明链接迁移指南并公开已知 P0/P1 缺口。
- INT-404（部分）：全量 check 106/106、bench:ledger 1,000任务记录、npm audit 0、rehearsal、站点 build；M4 发布就绪报告与 0.1.0 release notes 草稿；多项 P0/P1 缺口明示，生产就绪结论仍为未达到（随后由 INT-405 经用户批准仅作 GitHub 技术预览发布）。
- INT-316 真实宿主尝试：隔离 DSH 0.3.0-rc.4 启动成功，execution.start 200 queued → 真实 agents.create/session → turn/end 错误 → failed+waitingForHuman；隔离 home 无 provider adapter/凭据故未成功模型回复。报告 docs/design/m3-host-validation.md。
- INT-310 补口：维护视图 SettingsPanel（模型/并发/权限/隔离/扫描/AI预算/dataPath/locale/theme）→ settings.update；Chrome 第7用例验证保存+非法值拒绝；npm test 130/130。i18n/theme 消费未做。
- INT-314 清单2补口：planGroups 全局轮转公平分配+跨组 workspace/model 上限；tests 新 1 项、npm test 133/133。
- INT-314 补口：TaskCenterService group.create/update/cancel/plan；看板多选 checkbox + 串行/并行执行 buttons；维护执行组进度展示；tests/group-commands + Chrome 第8例；npm test 132/132。仍无 UI pause/cancel 与 plan blocked 详情。
- INT-319：Engine continuation 使用 planResume prompt + execution.checkpoint 持久；no-work 不调 backend 直接 succeeded+in_review；tests/engine-handoff.test.mjs 2 项、npm test 129/129。
- INT-320：新增 HTTP `task.execution_report`；index env `DSH_KANBAN_MASTER_TEST_BACKEND=1` 提供确定性测试 backend（仅隔离验证）；真实 DSH 0.3.0-rc.4 宿主走通 建卡→execution.start→in_review→报告→task.accept→done；tests/execution-report-command 1项；真实模型 provider 仍为缺口。
- DOC-05 内容评审补口：docs/DOC-05-CONTENT-REVIEW.md 覆盖全部中英页面、术语表、关键事实一致性；声明无人类内容负责人签字。
- INT-401 清单1/2补口：external-sync.ts ExternalAdapter + syncExternalItems（externalKey 幂等、mapping、locked字段保护、失败不写、凭据不落账本）；tests/external-sync 2 项、npm test 141（140 pass/1 skip）。仍无真实 provider HTTP 客户端/UI。
- INT-404 清单1/3补口：npm test 139 tests(138 pass/1 skip)、CI b1e94d0 success；license-checker summary（docs/license-summary.txt）+ audit 0；报告补口。
- INT-315 真实宿主重启恢复补口：RunSupervisor.reconcile 先 await service.ready（修复 reorder 后 ledger 未加载链中断）；隔离 DSH 0.3.0-rc.4 重启后 running→interrupted/waitingForHuman/history run_interrupted/lease clear，task.retry_continue 走真实新 execution→agents.create→无 provider/model failed；tests/run-supervisor 5 项、npm test 138 tests/137 pass/1 skip；docs/design/m3-host-validation.md。
- INT-318 补口：index 先 supervisor.reconcile 后 engine.reconcile；engine.reconcile 跳过 foreign live lease 的 running；新测试、npm test 137（136 pass,1 skip）。
- INT-318：RunSupervisor lease 接入 ExecutionEngine（dispatch acquire、定时 heartbeat、settle/stop release；index 装配 supervisor + reconcile 后 adopt；foreign lease 阻止 dispatch）；tests/engine-lease-integration.test.mjs 5 项、npm test 127/127。
- INT-317：ExecutionEngine retryPolicy 自动接线（#settle planRetry/applyRetryDecision；retry_transient 到期自动 retry、context 到期自动 resume；schedulePendingRetries 重启重挂 timer）；index 传 DEFAULT_RETRY_POLICY；tests/engine-retry.test.mjs 3 项、npm test 122/122。
- INT-313 补口：`task.retry_continue` 重置预算/清 waitingForHuman（version+1）+ 可选 engine.retry；详情抽屉「继续并重置预算」按钮；tests/retry-continue.test.mjs 3 项 + Chrome 第5用例；npm test 119/119。
- INT-316：`dsh-execution-backend.ts` 用真实 ctx.agents create/resume + followup/whenIdle/cancel/isAlive + session turn/end 映射；index.ts 在 agents 注入时装配 ExecutionEngine/backend；fake agents 集成测试+host-entry stub 更新；npm test 115/115（含 host-entry agents 注入测试）；真实模型宿主验证仍未做。
- INT-401（部分）：`external-compat.ts` 连接配置规范化/凭据分离/公共脱敏、externalSessions/JiraTools 默认关闭、同步记录规范化、externalSync 跨重启保留；tests 4 项、npm test 110/110；无真实 provider/适配器/同步。
- DOC-03（部分）：`site/scripts/generate-assets.mjs` 合成 demo JSON、4 张 SVG 图、OG PNG、favicon、docs 站首页浅/深/窄截图；嵌入图带 alt/尺寸/lazy；site build+quality gate+audit 通过。未生成统一 UI 截图。
- DOC-05 补口：实测 Lighthouse 移动端 100/100/100/100；transformHtml 给 VPContent 加 role=main 修复 landmark-one-main（98→100）；docs/lighthouse-mobile.json；report 更新。
- INT-310 a11y 补口：Chrome 深色+reduced-motion+390px 看板配色检查（bg rgb(29,26,22)、color rgb(237,228,210)、matchMedia true、no overflow）；npm test 139 tests/138 pass/1 skip。
- DOC-03 补口：统一 UI 的合成 fixture 截图（浅/深 1440×900、390×844、详情）由 env-gated Chrome 用例生成；site `guide/screenshots` 中英页嵌入图片带 alt/尺寸/lazy；site check + audit 通过；npm test 136（135 pass, 1 skip）。
- DOC-05（部分）：site/scripts/site-audit.mjs + docs/site-audit-results.json 基础 a11y（h1/alt/空链接）、390px 无溢出、暗色、键盘首个 Tab、中英结构一致性；Lighthouse 未测，内容负责人评审未做，DOC-03 资产缺。
- DOC-04（部分）：GitHub Pages workflow（build+deploy artifact）、sitemap/robots/canonical/og:url/robots meta、`site/scripts/check-site.mjs` 质量门（`npm run docs:check`）、部署说明；本地 build+sitemap+gate 通过，未实际线上部署。
- DOC-02：站点中英内容架构重写——installation/core concepts/execution & acceptance/rollback/limitations、API/tools/settings/security、contributing，导航与sidebar更新；site build 1.24s 预检补偿；无旧站截图。
- DOC-01：独立 site/ VitePress 1.6 站骨架，base=/dsh-kanban-master/，zh 根/en 双语，自定义暖纸主题、local search、dark mode；`npm run docs:build`；site 不在 npm tarball；内容占位待 DOC-02/03。
- INT-402（部分）：`transfer.ts` JSON 导出 envelope / import 严格预览 / merge-replace 应用 + backup / CSV 导出 / 附件 metadata 校验与 sha256(5MiB cap)；tests 4 项、npm test 106/106；模板/二进制附件/UI/设置导出未做。
- INT-315（部分）：`scripts/reliability-drill.mjs` + `docs/reliability-drill-results.json`，覆盖分类策略 11 类与 lease 过期恢复指标；`npm run drill:reliability`；无真实 DSH 中断恢复演练，未接 Engine。
- INT-314（部分）：`execution-group.ts` 持久 ExecutionGroup 字段/创建更新取消/删除任务；serial gateOn、parallel 组×全局×workspace×model 并发规划、halt/continue/paused/canceled、blockedBy、progress/blocked；tests 4 项、npm test 102/102；无 API/UI/Engine 接线。
- INT-313（部分）：`retry-policy.ts` error classifier / planRetry（3 次瞬态、30s→2m→10m±20%、5 续跑、无进展 3）/ applyRetryDecision 持久化 retryState + history + system comment / resetRetryBudget；tests 4 项；未接 Engine、无 retry/continue API/UI。
- INT-312（部分）：`checkpoint.ts` deriveCheckpoint / hasNoRemainingWork / buildHandoffMessage / planResume（same-session·new-session·no-work 策略、redactSecrets、runId/attempt）；tests/checkpoint.test.mjs 4 项；未接真实 session 日志/ctx.agents.resume/ExecutionEngine。
- INT-311（部分）：RunSupervisor lease（acquire/heartbeat/release/CAS ifVersion）、reconcile（adopt live / interrupt expired / autoResume 预算 / session-auto-resume 让渡 / history 审计）、graceful shutdown；tests/run-supervisor.test.mjs 4 项；未接 ExecutionEngine/index，无 checkpoint/nextRetryAt。
- INT-310（部分）：统一 settings schema/默认值/严格校验 + `settings.get/update` 命令（ledger.settings.unified，串行并发、迁移兼容）；tests/settings.test.mjs 3 项；i18n/a11y/设置 UI 未完成。
- INT-309（部分）：多形态入口——sidebarRightTabs 注册、sidebar.right.pane.tab 侧栏嵌入 BoardPage、conversation.session.header.utilities 页头按钮（layout.selectPanel）、shell.overlay 悬浮入口/轮询摘要；第 4 个 Chrome 用例通过、npm test 83/83。审批/便签/快聊/续做草稿/悬浮看板完整形态未迁入，清单仅 1、4 项。
- INT-308：执行动作与验收/退回流程——human-only `task.accept`（未勾清单需 confirmUnchecked；写审计与 reportExecutionId）、`task.reject`（原因入下一次 prompt）、`task.release`、`execution.start/stop/retry/resume` 命令；详情抽屉验收区与执行按钮；Chrome 用例 + service 测试；见 `docs/ACCEPTANCE.md`。
- INT-307：增强任务详情抽屉（目标/来源会话、验收 checklist+报告、执行配置与记录、worktree、证据/问题/下一步/产出/子任务、评论+历史时间线、关系属性、锁定/AI 待确认来源、checklist/comment 操作、版本冲突 toast、Escape/Tab 焦点与 390px 窄屏）；新增 `task.checklist` 命令；第二项 Chrome 用例；npm test 78/78。
- INT-306：统一 UI 外壳与视图——`client.js`（main key/侧栏 `dsh-kanban-master`，9 个一级视图，五列看板+blocked 筛选、搜索/排序/分页、拖拽合法迁移+错误 toast、详情抽屉、旧事件/查询深链兼容、响应式账本视觉）；Chrome 工作流 1 项覆盖；见 `docs/UI.md`。
- INT-305：多仓库镜像隔离与合并（有界 discoverRepos、同分支同构 worktree 镜像、逐仓 collect/merge 汇总、一仓冲突不阻断、子先清理与全量脏预检、mirrorTaskFields）；真实 git 夹具；见 `docs/GIT-MIRROR.md`。
- INT-304：单仓库 Git 隔离（sanitizeBranchName/worktreePathOf、worktree prepare/reuse、collect、capped diff、--no-ff merge + conflict abort、cleanup refusal、非 git 降级）；真实 git 集成测试；见 `docs/GIT-ISOLATION.md`。
- INT-303：依赖门禁与人工等待——共享 blockedBy 四类门禁（agent/manual/scheduled/review）、依赖满足判定、门禁开关与原因、waitingForHuman 独立筛选；接入 taskboard_move/调度器；见 `docs/GATES.md`。
- INT-302：调度器（五段 cron 解析/下次时间、一次性 runAt、错窗跳过原因、重启幂等、cancel/archive 停调度、rearm/spawn 周期策略、与 ExecutionEngine queue 联动）；见 `docs/SCHEDULER.md`。
- INT-301：Execution Engine（队列/FIFO/并发上限、start/stop/retry/resume、持久化 execution 记录、启动 reconcile、失败不写完成）；可注入 backend + 6 项确定性测试；见 `docs/EXECUTION.md`。
- INT-207：M2 迁移演练与回归——新增 `scripts/migration-rehearsal.mjs` / `npm run rehearsal`、隔离 DSH 0.3.0-rc.4 真实宿主加载/看板/扫描/认领记录、SK/TB 回归差异与迁移演练报告。
- INT-206：Observation 引擎——v4 JSONL/zstd 与 SQLite v3 会话发现、workspace 映射、incremental cache、规则/LLM 研判、AI 预算/降级、脱敏/证据、锁定字段保护、与已有执行任务/INT-101 去重、持久化扫描状态与 AbortSignal 取消；`observation.scan.start/cancel` 命令；见 `docs/OBSERVATION.md`。
- INT-205：把 10 个 `taskboard_*` 工具接到统一账本（工具名/参数/错误码保留、ifVersion 原子写、认领边界、done 闸、锁定/blockedBy/waitingForHuman、评论/清单/执行报告），并通过 systemPrompt 注入工作协议；见 `docs/TOOLS.md`。
- INT-204：新增 owner-only Task Center API（`/kanban-master/api` 查询、命令、SSE revision 流）、Cordis `taskCenter` 服务、旧 `/super-kanban/api` 与 `/dsh-taskboard` 的只读 `/state` 兼容层；契约见 `docs/CONTRACT.md`。
- INT-202：新增双账本迁移器 `src/host/ledger-migration.ts` + `scripts/migrate-v3.mjs`（dry-run/apply/rollback、manifest、逐字节备份、幂等续跑、未知字段/枚举/孤儿依赖报告）与 `docs/MIGRATION.md`。
- INT-203：新增统一任务域规则 `src/shared/task-domain.ts`（状态机/agent 不得 done/同 workspace 认领/blockedBy 校验/等待与 blocked 独立/锁定字段保护/AI 完成建议落 in_review）。
- INT-201：新增统一 v3 账本存储（ledger-v3 校验 + LedgerStore 单写入串行队列、原子写、备份/恢复、`ifVersion` 冲突、损坏/未知 schema 拒写）与 1,000 任务基准记录。

- INT-002：统一 Task v3 schema / TS 类型 / 字段映射表与 ADR-0001；增加状态机、`done` 仅人、优先级与 `ifVersion` 语义测试。
- INT-003：合成旧账本夹具（6 张 Super Kanban 任务 + 8 张 dsh-taskboard 任务）、golden v3 输出、dry-run 脚本骨架与旧项目回归基线记录。

- M0 初始工程骨架：TypeScript host 入口（仅加载日志）、DSH bundle patch、MIT 主许可与
  dsh-taskboard Apache-2.0 / Super Kanban MIT 的第三方归属说明、构建与测试、CI；
- 收入 v0.2 整合设计说明书与 38 项任务规范清单作为文档基线；
- 尚未实现任务账本、执行器、UI 或文档站。

- INT-403 清单2补口：模拟删除旧源文件后新 ledger 不变、LedgerStore 仍 load 14 任务；tests/ledger-migration.test.mjs 6 项、npm test 135/135。

- 2026-12-21 第50轮：更新 CONTRACT task.execution_report 行、M4 就绪报告最新测试数（142/141/1 skip）、0.1.0 发布说明后注（main 领先 tag，后续补口不在 0.1.0）。

- INT-310 i18n 部分补口：locale=en 驱动 UI 外壳标签翻译（tabs/status/headers/buttons 若干）+ Chrome 用例；仅部分，未完成全量文案/硬编码检查。

- INT-321（本地反馈）：DSH 主题 token 重构看板 CSS（去羊皮纸/衬线/印章）；/state 接真实 workspaceRegistry 的 id/title/path；workspace filter/项目视图/卡片 chip；BoardPage 加 EventSource SSE 实时刷新；新增 API/Chrome 测试，npm test 145 tests/144 pass/1 skip；新截图。

- INT-321 第二轮（本地反馈）：新增 `NewTaskDialog`（＋新建任务/列头＋，可建待规划 backlog 任务）；详情改居中独立双栏-modal + 内部可见滚动条；新增 `TransferPanel` + `/export` `/import/preview` `/import/apply`（含旧 dsh-taskboard schema v1 转换导入）；本机将旧 dsh-taskboard 90 任务合并进新 ledger（现 92 任务）；npm test 149 tests/148 pass/1 skip。
- INT-321 详情长标题修复：`.km-drawer-top` 左侧 min-width:0/flex:1，关闭按钮 flex:0 0 auto/nowrap；h2 overflow-wrap:anywhere（避免长任务标题挤压关闭按钮）。
- INT-321 报告目标修正：`taskboard_execution_report` 增加可选 `taskId`，避免同 session 持有多个任务时写到旧的 succeeded execution（本机曾误写到旧 smoke 任务）；本地任务 t_fbb79... 报告已写入 e_report_a31efc2dd7。
- INT-321 溢出修复：详情所有文本 overflow-wrap:anywhere/word-break:break-word，min-width:0；长 token/长 URL 不再撑宽，long detail 内部滚动。Chrome 注入超长文本回归用例通过；npm test 150 tests/149 pass/1 skip。
- INT-322：任务卡片/详情/执行记录关联会话链接（uiWorkspace.openSession 优先，sessions.open fallback）；立即执行/重试/续跑/继续并重置预算按钮升级 primary 强调；DshExecutionBackend 启动时用 ctx.goals.create(objective=prompt,maxGoalRounds=20) 并由 goal-round-driver 自动续轮（无 goals 回退 followup），等 goal complete/blocked；测试 npm test 152 tests/151 pass/1 skip。
- INT-323：看板 view/query/blockedOnly/sortBy/workspaceFilter/page 存 localStorage（URL ?view 优先）；失效 workspace 过滤自动清空；新增 Chrome reload 持久化测试；npm test 153 tests/152 pass/1 skip。
- INT-324：参考 taskboard 压缩顶部（标题+计数单行，tabs+工具栏同行、隐藏空 groupbar），root flex 满高；每列 `.km-cards` 内部纵向滚动，列表其它 view .km-pane 内部滚动；HTML harness height:100%，Chrome 布局/滚动回归通过；npm test 154 tests/153 pass/1 skip。
- INT-325：与 dsh-taskboard 共存：host 工具改注册 `kanban_*`（旧 taskboard_* 留给旧插件），protocol 文本动态替换；host 不注册 legacy `/dsh-taskboard`、`/super-kanban/api` compat 路由（compat:false），仅留 `/kanban-master/api`；同时启用两插件后 kanban_list 与 taskboard_list 均返回成功。
- INT-326：全部工作区时看板每列按 workspace 分组（可折叠 grouphead, aria-expanded, count, localStorage collapsedGroups），单 workspace 选择保持平铺；卡片/详情引入 primary/secondary/faint 文字色阶与 priority chip 颜色（P0 red/P1 gold/P2 teal）；新增 Chrome 分组 + 色彩层级用例。
- API 前缀改名 `/task-center/api` → `/kanban-master/api`（client/tests/docs/site/lib 全局替换），减少与其它插件路径冲突；host 仍只注册该前缀（compat:false）。npm test 156 tests/155 pass/1 skip。
- INT-326 补充：列表视图在全部工作区时也按 workspace 分组；新增 Chrome 列表分组测试。
