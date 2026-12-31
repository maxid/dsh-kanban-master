# DSH 0.4 兼容说明（0.4.0-rc.2）

本文件记录 dsh-kanban-master 对 DeepSeek Harness 0.4 的适配范围、改动与验证。v0.3.0 以 `0.4.0-rc.1` 为验证基线，dev 分支补充 `0.4.0-rc.2` 适配核对。

## 兼容范围

- `engines.dsh`：`^0.3.0-rc.4 || ^0.4.0-rc.1`。
- DSH 0.3 的数据与 API 形态继续兼容（`Workspace.path`、`workspace.json` v2）；新宿主的 0.4 形态使用工作区环境 API 与 `workspace.json` v3。
- 当前验证基线为 DSH **0.4.0-rc.2**（macOS 桌面版内置 CLI/Web 宿主）；0.3.0 发布时的基线为 0.4.0-rc.1。

SemVer 预发布规则下，`>=0.3.0-rc.4 <0.4.0-0` 或 `>=0.3.0-rc.4 <0.5.0-0` 都不会匹配 `0.4.0-rc.1`；必须包含与 `0.4.0` 同元组且带预发布后缀的比较器，因此采用 `^0.4.0-rc.1`。

## 核对过的 DSH 0.4 升级项

- **0.4.0-rc.2 增量核对**（rc.1 → rc.2）：
  - rc.1 的升级索引没有 rc.2 迁移项；rc.2 新增的 `v0.4.0-rc.2/new-text-file-permissions` 只调整 `write` / `apply_patch` / `ctx.fs.writeText` 新建文本文件的默认权限（`0644`，受 umask 限制）。本插件没有使用这些入口：台账/备份通过 Node `fs` 写入，因此不需要代码改动。
  - 比对 rc.1 与 rc.2 的核心包后，`dsh-agent`、`dsh-agent-loop`、`dsh-agent-preset`、`dsh-workspace`、`dsh-goal`、`dsh-tools`、`dsh-session*`、`dsh-host-webserver`、`dsh-web-app` 等本插件使用的 host 包均只有版本号变化；`dsh-client-ui-workspace` / `slots` / `locale` / `theme` 也无变化。
  - `dsh-client-ui-layout`、`dsh-client-ui-sidebar`、`dsh-client-ui-sidebar-right` 的 rc.2 改动仅为 Windows 标题栏/侧栏清理和右侧分栏样式/拆分判断；未改变本插件使用的 `layout.selectPanel`、`sidebar.panellist` / `sidebarRightTabs`、`shell.overlay` 插槽与注入接口。
  - 修正 `package-lock.json` 根包的 `engines.dsh` 仍停留在 `>=0.3.0-rc.4 <0.4.0-0` 的陈旧元数据，使其与 `package.json` 一致；新增测试断言两处版本/引擎声明同步。
- **工作区拥有环境**（`v0.4.0-alpha.1/workspace-environment`）：`Workspace.path`、`Workspace.status()` 移除；默认环境主目录通过 `defaultEnvironmentId` → `workspaceRegistry.environments.mainDirectory()` 读取。已应用。
- **按 id 标识工作区**（`v0.4.0-alpha.1/workspace-identity-by-id`）与 **Workspace follow / 客户端环境**（`v0.4.0-alpha.1/workspace-client-environments`）：本插件的客户端不消费 `workspace/follow`，直接读写注册表/`workspace.json` 的宿主侧工作已改为兼容 v3；`workspace.create` 返回的路径补为主目录。
- **Agent 工厂 `start`**（`v0.3.0-rc.4/agent-factory-start`）与 **通过 `ctx.agents.create` 创建**（`v0.4.0-alpha.2/agent-loop-create`）：插件已使用 `ctx.agents.create/resume/get`，0.4 的 `CreateAgentOptions` / `ResumeAgentOptions` / `AgentHandle` 仍兼容；实际宿主中走通了 `agents.create`、会话挂载与失败结果读取。
- **会话目录读取**（`v0.3.0-rc.4/session-directory-readers`）、`agent/request-finish`、LLM 类型声明改为 `@deepseek-ai/dsh-llm/types`：插件未使用这些受影响入口（LLM 研判只通过 `ctx.get("llm").stream()` 结构化调用，运行时签名未变）。
- CUA、Forge、Timer、Schedule/Webhook、Session 搜索、Node PTC、团队模式、输入触发、转录宽度等指南项不在本插件使用面内，已跳过。

## 代码改动

- 本次 `dev` 的 rc.2 适配不改运行时代码：只更新版本元数据（`package-lock.json`）、兼容说明和回归测试。当前引擎范围 `^0.3.0-rc.4 || ^0.4.0-rc.1` 在 SemVer 预发布规则下已包含 `0.4.0-rc.2`。
- 新增 `src/host/workspace-compat.ts`：
  - `workspaceMainDirectory(registry, workspace)` 优先读取 `defaultEnvironmentId` 对应环境的 `mainDirectory()`，再回退环境 `resources` 首条 `dir`，最后回退旧 `Workspace.path`。
  - `readStoredWorkspaceRows()` 同时解析 `workspace.json` v2 的 `workspaces[*].path` 与 v3 的 `environments[defaultEnvironmentId].resources`，并保留 `sessionIds`。
- `src/index.ts`：工作区创建返回主目录路径；执行会话 `attachSession` 的 worktree 判断使用主目录兼容读取。
- `src/host/tools.ts`：`workspaceFace` 的 `get/list` 把环境主目录暴露为 `path`，看板状态、工具参数解析和工作区标签无需改协议。
- `src/host/observation.ts`：会话扫描的 workspace 索引改由兼容读取函数构建，v3 中仍可按 `sessionIds` 与路径前缀归属。
- `src/host/retry-policy.ts`：`MISSING_CREDENTIAL` 与 `no API key` 归为 `config_permission`。
- 客户端 `client.js` 无需改动：核实的 0.4 客户端仍有 `main` / `sidebar.panellist` / `sidebar.right.pane.tab` / `conversation.session.header.utilities` / `shell.overlay` 槽位、`layout.selectPanel`、`uiWorkspace.pickDirectory/openSession` 与 `sidebarRightTabs`。

## 验证记录

- 当前 `dev`（DSH 0.4.0-rc.2）：`npm run check` 通过（334 项，333 通过 / 1 项截图环境跳过）；在 macOS 桌面版 rc.2 宿主中插件已加载并可用——`kanban_list` 能读取 SQLite 台账（rev 1000），Web UI 任务看板正常渲染（109 条记录）。
- 自动化：`npm run build` 通过；`npm test` **334 项（333 通过 / 1 项因截图环境跳过）**。新增工作区兼容、v3 扫描与凭据错误分类测试；修复既有 UI 用例与 SSE 自动刷新竞态。
- 隔离真实宿主（`DSH_HOME=/tmp/dsh-km04-home`，DSH 0.4.0-rc.1，端口 56794，未触碰用户 profile）：
  - 启动日志出现 `[dsh-kanban-master] loaded (M2 task center)`，无插件加载警告；`plugin` 版本校验通过新 `engines.dsh`。
  - `workspace.create` 返回 `path: /private/tmp/dsh-km04-workspace`；`/state.workspaces` 与工作区 v3 JSON 的 `defaultEnvironmentId` → `resources[0].path` 一致。
  - 真实 `agents.create` 建立会话并写入工作区 `sessionIds`（`executionRuntime: { protocol: 2, attached: true }`）；隔离 home 无 API Key，执行以 `MISSING_CREDENTIAL` 失败并等待人工，失败原因已纳入配置/权限分类。
  - DSH 0.4 真实产生的 `session.v4.jsonl.zstd` 可被会话扫描读取（`total: 1, processed: 1, errors: []`）。
  - `DSH_KANBAN_MASTER_TEST_BACKEND=1` 下走通 `execution.start → in_review → task.execution_report → task.accept → done`。
  - Playwright 打开真实 DSH 0.4 Web UI：侧栏「任务看板」可进入，5 个泳道、工作区与任务可见，控制台无错误。

## 已知限制

- 真实模型成功回复仍需要本机 provider 凭据与模型配置；隔离验证覆盖到真实 Agent/会话创建及测试 backend 的完整闭环，不等同于真实模型端到端成功路径。
- 工作区支持多目录后，插件任务仍以默认环境主目录作为执行 cwd；执行期可用目录由 DSH 会话环境管理。
- worktree 隔离会话保持不加入原工作区（沿用旧行为），从任务详情按会话 ID 打开。
