/**
 * INT-304/305 execution wiring: prepare a task's git worktree mirror before a
 * run, collect per-repo commit/dirty evidence on settlement, and expose
 * merge/cleanup helpers for the task-center commands.
 */
import path from "node:path";
import { createGitFace } from "./git-isolation.js";
import { prepareMirror, collectMirror, mergeMirror, removeMirror, mirrorTaskFields, } from "./git-mirror.js";
/** Rebuild the mirror description stored on a task by a previous prepare. */
export function mirrorFromTask(task, workspacePath) {
    const stored = task.repos;
    if (!Array.isArray(stored) || stored.length === 0)
        return undefined;
    const repos = stored.map((raw) => {
        const row = (raw ?? {});
        const repo = typeof row.repo === "string" ? row.repo : "";
        return {
            repo,
            sourcePath: repo === "" ? workspacePath : path.join(workspacePath, repo),
            worktreePath: String(row.worktreePath ?? ""),
            branch: String(row.branch ?? task.branch ?? ""),
            baseCommit: String(row.baseCommit ?? ""),
            ...(row.reused === true ? { reused: true } : {}),
        };
    }).filter((repo) => repo.worktreePath.length > 0);
    if (repos.length === 0)
        return undefined;
    const root = repos.find((repo) => repo.repo === "")?.worktreePath ?? path.join(workspacePath, ".dsh-worktrees", task.id);
    return {
        workspaceRoot: workspacePath,
        root,
        branch: task.branch ?? repos[0].branch,
        repos,
        skipped: [],
        allReused: repos.every((repo) => repo.reused === true),
        discovery: { repos: [], truncated: false, depthLimited: false },
    };
}
export function createGitIsolation(git = createGitFace()) {
    return {
        async prepare(task, { workspacePath, reuse = false }) {
            let isRepo = false;
            try {
                isRepo = await git.detect(workspacePath);
            }
            catch {
                isRepo = false;
            }
            if (!isRepo)
                return { degraded: "workspace is not a git repository" };
            const mirror = await prepareMirror(git, workspacePath, task.id, task.title, {
                mode: reuse ? "reuse" : "fresh",
                ...(typeof task.branch === "string" && task.branch.length > 0 ? { branch: task.branch } : {}),
            });
            if (mirror.repos.length === 0) {
                return { degraded: mirror.skipped[0]?.reason ?? "no git repositories could be prepared" };
            }
            const fields = mirrorTaskFields(mirror);
            const lines = [
                "## Git 隔离工作区",
                `本次执行使用隔离 worktree（分支 ${mirror.branch}）。请在以下目录内修改文件，不要直接改动原始工作区：`,
                ...mirror.repos.map((repo) => `- ${repo.repo === "" ? "." : repo.repo}: ${repo.worktreePath}`),
                "完成后请提交改动；未提交的修改会在结算时作为警告记录。",
            ];
            return {
                root: mirror.root,
                note: lines.join("\n"),
                fields: { branch: mirror.branch, branches: fields.branches, repos: fields.repos },
            };
        },
        async collect(task, { workspacePath }) {
            const mirror = mirrorFromTask(task, workspacePath);
            if (mirror === undefined)
                return undefined;
            return collectMirror(git, mirror);
        },
        async merge(task, { workspacePath }) {
            const mirror = mirrorFromTask(task, workspacePath);
            if (mirror === undefined)
                throw new Error("task has no prepared worktree to merge");
            return mergeMirror(git, mirror);
        },
        async cleanup(task, { workspacePath }) {
            const mirror = mirrorFromTask(task, workspacePath);
            if (mirror === undefined)
                throw new Error("task has no prepared worktree to clean up");
            return removeMirror(git, mirror);
        },
    };
}
//# sourceMappingURL=git-execution.js.map