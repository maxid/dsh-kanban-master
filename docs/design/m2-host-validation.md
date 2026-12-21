# M2 隔离 DSH 真实宿主验证（INT-207）

- 日期：2026-12-20
- 宿主：DSH 0.3.0-rc.4，macOS arm64，Node v24.14.1
- 隔离 home：`/tmp/dsh-km-home`（临时目录；**不是**用户的 `~/.dsh`）；web profile 的 `dsh-kanban-master` 链接到本 checkout
- 端口：56792（测试后已停止）

## 步骤与观测

1. **准备**：把合成 legacy fixture 复制到隔离 home、运行 `node scripts/migrate-v3.mjs apply --yes --dsh-home /tmp/dsh-km-home`。结果：`ok=true`，14 个统一任务，target revision 1。添加一个合成 v4 session `sess-real-1`（标题「真实宿主扫描任务」）+ 有效 workspace registy 项 `ws-real-fixture`（`createdAt`/`updatedAt` 为 ISO 字符串；否则 DSH workspace domain 不接受）。
2. **加载**：用隔离 home 启动 DSH web，日志显示 `[dsh-kanban-master] loaded (M2 task center)`；无 plugin 注册失败警告。
3. **看板 API**：用 token 登录 cookie 后：
   - `GET /kanban-master/api/health` → `200 {"ok":true,"revision":1}`；
   - `GET /kanban-master/api/state` → `200`，台账 14 tasks。
   - 未带 cookie 访问 `/kanban-master/api/state` 与 `/super-kanban/api/state` → 都返回 **401**（由 DSH WebServer auth 层拒绝）。
4. **扫描**：`POST /kanban-master/api/command {"op":"observation.scan.start","payload":{"mode":"full"}}` → `200`，约 **0.0906s**；report `state=done, created=1, processed=1`。随后 state `revision=5`、`tasks=15`；新任务 `t_obs_ef721cd4ad`「真实宿主扫描任务」status backlog、workspaceId `ws-real-fixture`、evidence quote「请验证真实宿主上的观察扫描流程。」。
5. **认领**：`POST /kanban-master/api/command {"op":"task.claim","payload":{"id":"t-fixture-02","ifVersion":1,"workspaceId":"ws-tb-fixture","sessionId":"sess-real-claim"}}` → `200`；任务 status `in_progress`、claimedBy `sess-real-claim`、version 2；state revision 6。
6. **工具**：host-entry 测试（用 fake ctx）断言 host `ctx.inject(['tools','systemPrompt'])` 注册了全部 10 个 `taskboard_*` 工具与 protocol section（`tests/task-center-api.test.mjs` 的 entry 用例）；工具语义由 `tests/tools.test.mjs` 6 项覆盖。**未在隔离宿主里驱动模型实际调用工具**（无模型会话）；这是真实宿主验证的未覆盖项，不是既有回归。
7. **停止**：测试后 `lsof` 确认 56792 无监听。

>/tmp 路径只记录测试环境。这次验证未改动用户 profile；migration target 只在临时 home。

## 复现

本报告数据来自 `/tmp/dsh-km-m2-host2.log`、`/tmp/dsh-km-m2-state*.json`、`/tmp/dsh-km-m2-scan.json`、`/tmp/dsh-km-m2-claim.json`（临时文件，可能随清理消失）。方法论见 `docs/MIGRATION.md` 与 `docs/OBSERVATION.md`；自动演练用 `npm run rehearsal`。**不要直接对真实的 `~/.dsh` 运行 apply 除非先 dry-run 并阅读报告。**

## 待补验证/风险

- 工具链在真实宿主中由模型通过 tool-call 执行仍未覆盖（unit contract + registration only）。
- 本验证使用的 v4 合成 session 与 workspace registry fixture；SQLite 源由 `tests/observation.test.mjs` 单独验证，不在真实宿主流程里。
- 迁移不包含辅助模板/附件（见 `m2-migration-rehearsal.md`）。
