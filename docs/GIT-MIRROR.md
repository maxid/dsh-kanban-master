# 多仓库镜像隔离与合并（INT-305）

`src/host/git-mirror.ts` 在 INT-304 的 `GitFace` 之上增加整区镜像：根仓 + 嵌套仓，或没有根仓的纯容器工作区。

## 有界发现

`discoverRepos(root, {maxDepth?=4, maxRepos?=30, ignore?})`：
- 深度优先 BFS 遍历目录（跳过 `.git`、`.dsh-worktrees`、`node_modules`、`dist`、`build`、`.cache` 和调用方 ignore；不跟随符号链接，并用 realpath 去重）。
- 有 `.git`（目录或文件）的目录为一个 repo：根仓 `repo:""` 排第一，嵌套仓按相对路径排序。
- 超过 maxDepth 时，若边界下仍有 repo 则 `depthLimited:true`；达到 maxRepos 则 `truncated:true`。
- 纯容器（根没有 `.git`）只返回嵌套仓，路径相对容器根。

## 镜像

`prepareMirror(git, workspaceRoot, taskId, title, {mode?,branch?,maxDepth?,maxRepos?,ignore?})`：
- 所有仓使用**同一 branch**（默认 `sanitizeBranchName(title,taskId)`）。
- 镜像根 = `worktreePathOf(workspaceRoot, taskId)`（`<workspace>/.dsh-worktrees/<taskId>`）；根仓镜像在镜像根，嵌套仓在 `<mirrorRoot>/<repo>`（结构同构）。
- 每仓调用 `GitFace.prepareWorktree(..., mode)`；失败的仓进入 `skipped[]` 不阻断已成功仓；`allReused` 仅在所有准备了的工作树都复用时为 true。
- `mirrorTaskFields(mirror)` 输出写入账本的 `branches`（"." / "packages/a" → branch）与 `repos[]`（repo, worktreePath, branch, baseCommit）。
- `collectMirror(git, mirror)` 逐仓调用 `GitFace.collect` → `{repo, facts}[]`。

## 合并与清理

- `mergeMirror(git, mirror)` 逐仓显式 `GitFace.merge`（`--no-ff`）：每仓结果 `merged | conflict | failed`，返回 `{results, merged[], conflicted[], failed[]}`。**一仓冲突不会阻断其他仓**；冲突仓由 GitFace 自动 `merge --abort`，不会自动解决。
- `removeMirror(git, mirror)`：先对全部仓做 dirty/unknown 预检（任一脏或状态未知则整个清理拒绝，不做部分删除），随后按路径深度从子到根逐个 `removeWorktree`，返回 `removed/order`（如 `["packages/a", ""]`）。
- 单仓工作区：`prepareMirror` 结果只有 `repo:""`，worktreePath/branch/base 与 INT-304 `prepareWorktree` 完全一致（测试覆盖）。

## 测试

`tests/git-mirror.test.mjs` 4 项真实 git 夹具：有界发现（root+nested、depth/maxRepos、pure container）；整区镜像共享分支/同构路径/collect/merge/子先清理与脏预检；根仓冲突时嵌套仓仍合并且逐仓汇总；单仓旧路径/分支/base 零变化。`npm test` 需全绿（新增 4，总 76）。

## 执行接线（2026-12-21）

- `src/host/git-execution.ts` 提供 `createGitIsolation()`：隔离任务（`isolation: worktree`）派发前经 `prepareMirror` 准备单仓/多仓 worktree（续跑/重试复用已准备的 worktree），把 worktree 路径与分支追加到执行 prompt，并写入 task.branch/branches/repos；非 git 工作区降级为原地执行（记录 `execution.worktree.degraded`）。
- 结算成功时经 `collectMirror` 收集每仓 commit/dirty 证据写入 `execution.worktree.evidence`。
- 命令 `git.merge` / `git.cleanup` 与详情抽屉「合并分支 / 清理 worktree」按钮；执行引擎在 index 中注入 `workspacePathForTask` 与 `gitIsolation`。
