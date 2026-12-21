# 单仓库 Git 隔离（INT-304）

`src/host/git-isolation.ts` 是单仓库 worktree 隔离层，所有 git 调用可注入以做测试（默认 `execFile('git', ..., {cwd, timeout, maxBuffer})`，无 shell）。

## 命名与路径

- `sanitizeBranchName(title, taskId)` → `task/<slug>+<taskId>`；slug 去空白/非法字符、截断 40 字；空标题回退 `task/<taskId>`。
- `worktreePathOf(root, taskId)` → `<root>/.dsh-worktrees/<taskId>`；taskId 校验 `^[A-Za-z0-9._-]+$`，防路径穿越（抛 `GitError invalid_input`）。
- 工作树分支首次创建后固定；`fresh` 重置到 main HEAD，`reuse` 仅当目录在**同任务分支**才保留（commits/uncommitted 保留，base 取工作树 HEAD，标记 `reused:true`），否则回退 fresh。

## createGitFace() API

- `detect(root)`, `binaryAvailable()` — 非 git / 无 git 时返回 false，不抛错。
- `prepareWorktree(root, path, branch, 'fresh'|'reuse')` — 成功 `{path,branch,baseCommit,reused?}`；失败（含非 git）返回 undefined → 调用方降级到原目录执行并记录原因。
- `collect(worktreePath, baseCommit)` — 永不抛错：headCommit、commits（上限 50）、dirtyFiles（上限 100）、diffStat、changedFiles。
- `dirtyLines(cwd)` — `git status --porcelain`；git 失败返回 undefined（未知，不等于干净）。
- `merge(root, branch)` — **显式**验收合并才调用；main 有非 `.dsh-worktrees` 脏文件抛 `GitError dirty-tree`（中文提示）；`git merge --no-ff --no-edit` 失败时执行 `git merge --abort` 并抛 `merge-conflict` 或 `merge-failed`，**不会自动解决冲突、不会生成冲突合并 commit**。
- `isAncestor(root, branch)`。
- `removeWorktree(root, path)` — 有未提交改动抛 `dirty-worktree` 并列出文件；状态未知抛 `worktree-status-unavailable`；ENOENT → `unregistered`；成功 `removed`。不自动强删。
- `deleteBranch(root, branch)` — `git branch -D`；失败抛 `branch-delete-failed`。
- `showCommit(cwd, hash)` / `showPathDiff(cwd, path, baseCommit?)` — 只读、失败 undefined；文本按 128 KB / 2000 行截断 `{text,truncated}`。

## 降级与安全边界

- 非 git 目录：`detect=false`、`prepareWorktree` 返回 undefined，调用方可原目录执行；不会阻断任务。
- 合并只能由显式验收操作调用（INT-308 会把“验收通过”按钮接上）；没有自动合并/自动冲突解决路径。
- 分支名/任务 id 与哈希都做了 input 校验，避免 option injection / 路径穿越。
- 不强行删除有未提交改动的 worktree；`merge` 前检查 main 脏树（.dsh-worktrees 自身为 allowed noise）。

## 测试

`tests/git-isolation.test.mjs` 4 项用真实 git 1) 命名/路径校验 2) fresh/reuse worktree、collect、diff、--no-ff merge 3) 脏 main 拒绝、冲突 abort 并保留 main 内容、脏 worktree 清理拒绝与清理成功 4) 非 git 降级。`npm test` 72/72。

## 执行接线（2026-12-21）

- `src/host/git-execution.ts` 提供 `createGitIsolation()`：隔离任务（`isolation: worktree`）派发前经 `prepareMirror` 准备单仓/多仓 worktree（续跑/重试复用已准备的 worktree），把 worktree 路径与分支追加到执行 prompt，并写入 task.branch/branches/repos；非 git 工作区降级为原地执行（记录 `execution.worktree.degraded`）。
- 结算成功时经 `collectMirror` 收集每仓 commit/dirty 证据写入 `execution.worktree.evidence`。
- 命令 `git.merge` / `git.cleanup` 与详情抽屉「合并分支 / 清理 worktree」按钮；执行引擎在 index 中注入 `workspacePathForTask` 与 `gitIsolation`。
