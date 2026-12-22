# 过渡期共存与迁移说明（M1，临时文档）

> 状态：**M1 开发分支上的过渡方案，尚未合并/发布**。M2 统一账本发布后由正式迁移指南取代。
> 相关分支：Super Kanban `feat/int-102-cross-links` @ `cc8f4ee`（含 INT-101 `04bb7a7`）；dsh-taskboard `feat/int-102-cross-links` @ `4b5d6ea`。新仓库 `dsh-kanban-master` 目前只有 M0 骨架与设计文档，还没有可安装的统一插件。

## 现在可以怎么用（结论）

- **看、整理、回顾**：用侧栏的 **任务总览**（Super Kanban）。
- **派活、执行、验收**：用侧栏的 **任务看板**（dsh-taskboard）。
- 两个任务详情里都可以互相跳转：SK 的「dsh-taskboard 执行任务」与 TB 的「Super Kanban 任务」——**只读匹配同一条 DSH 会话，不复制任务、不双写**。
- 重复建卡默认已停：Super Kanban 扫描时不再为 dsh-taskboard 的执行会话新建自动卡；已有卡保留。

## 1. 入口与命名

- Super Kanban 的侧栏标签默认显示 **「任务总览」**（英文 `Task overview`），以便和 dsh-taskboard 的 **「任务看板」** 区分。
- 可在 Super Kanban 的 **看板设置 → 入口与悬浮入口** 中关闭「侧栏显示为「任务总览」」。关闭后恢复原标签「任务看板」，刷新窗口后生效。
- 页面结构、路由和已有数据不变；本次只改了标签与只读链接。

## 2. 避免重复建卡（INT-101）

- Super Kanban 的 host 在每次扫描前**只读**读取同 `$DSH_HOME` 下的 `dsh-taskboard.json`（要求 `schemaVersion === 1`）。
- 对以下会话，默认**不再**自动创建 Super Kanban 自动卡：
  - `task.executions[].sessionId`
  - `task.claimedBy`
  - `task.execution.reuseSessionId` / `task.execution.autoReuseSessionId`
- **已有 SK 卡不会被删除或改动**；关闭设置后恢复旧行为。
- 关闭方式：看板设置里的「跳过 dsh-taskboard 执行会话」开关，或 `settings.update` 的 `patch.excludeTaskboardExecutions = false`（默认 `true`）。
- 账本缺失（未装 dsh-taskboard）、损坏或未知版本：**fail-open** —— 只写一条 logger 告警，不阻断扫描，不排除任何会话。
- 仍可能重复的来源：手动建卡、非 TB 执行会话、启用设置之前已存在的自动卡。目前**不会自动合并**，也不按标题去重。

## 3. 互为只读入口（INT-102）

| 从哪里 | 看到什么 | 点击后 |
| --- | --- | --- |
| Super Kanban 任务详情 | 「dsh-taskboard 执行任务」最多 4 条，来自 `/dsh-taskboard/state` 中共享来源会话的任务 | 切到 dsh-taskboard 面板并选中该任务（`dsh-taskboard:focus-task`） |
| dsh-taskboard 任务详情 | 「Super Kanban 任务」最多 4 条，来自 `/super-kanban/api/state` 中共享会话的卡片 | 切到 Super Kanban 面板并打开该任务（`super-kanban:open-task` → `hostApi.openTask`） |

- 匹配依据只有**共享的会话 id**：SK 用 `primarySessionId` + `sessions[].id`，TB 用 `executions[].sessionId` / `claimedBy` / 会话复用字段。不做标题模糊匹配。
- 两边都是 `GET` 只读：不写对方账本、不复制、不合并。无匹配、请求失败或对方插件未启用时**不显示链接**（不误导、不抛错）。
- 需要两个插件 client 都加载在同一 DSH 窗口里。SK → TB 的路径有 Chrome 浏览器工作流覆盖（`tests/browser/taskboard-link.mjs`）；TB → SK 的匹配逻辑有 vitest 单测（`tests/super-kanban-link.spec.ts`），其浏览器端到端还未覆盖。

## 4. 数据位置（当前）

| 插件 | 位置 |
| --- | --- |
| Super Kanban | `$DSH_HOME/storages/super-kanban/state.json`（另有 `sessions-cache.json`、`ai-budget.json`、`backups/` 等） |
| dsh-taskboard | `$DSH_HOME/dsh-taskboard.json`（另有 `dsh-taskboard-templates.json`、`dsh-taskboard-assets/` 等） |

- M1 **没有迁移数据**；`dsh-taskboard.json` 只被 Super Kanban 读取，不会被修改。
- 目前没有统一账本、没有合并工具，也不要在两个看板之间手工改文件。

## 5. 之后的迁移（M2，未实现）

正式方案见 [整合设计说明书](../design/2026-12-20-super-kanban-taskboard-integration-design.md) 与 [任务规范清单](../design/2026-12-20-super-kanban-taskboard-task-specs.md)。计划（**尚未可用**）：

1. 双账本 → 统一 Task v3（`docs/design/task-v3-field-mapping.md` 是映射基准）；
2. **dry-run 预览 → 用户确认 → 备份 → 写入 → 报告**；支持回滚、幂等；
3. 不自动按标题合并重复卡；保留原 ID 与 legacy 字段；
4. 统一 API/工具与只有一个「任务看板」入口。

在看到带迁移工具的新版本前，请继续按第 1–3 节的方式使用两块看板。

## 6. 回滚方式

- 关闭 `excludeTaskboardExecutions` → Super Kanban 恢复原来的扫描/建卡行为。
- 关闭「侧栏显示为『任务总览』」偏好 → 标签恢复「任务看板」。
- M1 未改任何账本结构、未迁移数据。要回到旧代码：把 Super Kanban fork checkout 回 `643d7c9`（0.12.8），dsh-taskboard 回到 `92acb31`（0.10.6）。用户自己的设置改动（上面两个开关）留在各自 state 里，可随时改回。
- 如通过 `link:` 安装到 profile：切换分支/checkout 后重启/刷新即可；不需要卸载，也不影响账本。

## 7. 已知限制

- M1 是过渡工作；分支未合并、未发版、无统一账本。
- 只处理「同一会话」的重复建卡与互链；不处理任务合并、跨会话猜测、自动同步状态。
- 不含 M3 的执行可靠性/调度能力；这些仍在后续里程碑。
- TB → SK 的浏览器端到端未覆盖（匹配逻辑有单测）。
