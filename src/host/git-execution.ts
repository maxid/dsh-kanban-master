/**
 * INT-304/305 execution wiring: prepare a task's git worktree mirror before a
 * run, collect per-repo commit/dirty evidence on settlement, and expose
 * merge/cleanup helpers for the task-center commands.
 */
import path from "node:path";

import type { TaskV3 } from "../shared/task-v3.js";
import { createGitFace, type GitFace } from "./git-isolation.js";
import {
  prepareMirror,
  collectMirror,
  mergeMirror,
  removeMirror,
  mirrorTaskFields,
  type PreparedMirror,
  type MirrorCollected,
  type MirrorMergeResult,
} from "./git-mirror.js";

export interface GitIsolationFields {
  branch: string;
  branches: Record<string, string>;
  repos: Array<Record<string, unknown>>;
}

export interface GitIsolationPrepareResult {
  /** Actual working directory for a newly created DSH session. */
  root?: string;
  /** Text appended to the execution prompt when isolation is active. */
  note?: string;
  fields?: GitIsolationFields;
  /** Present when isolation could not be prepared; the run proceeds in place. */
  degraded?: string;
}

export interface GitIsolationCoordinator {
  prepare(task: TaskV3, options: { workspacePath: string; reuse?: boolean }): Promise<GitIsolationPrepareResult>;
  collect(task: TaskV3, options: { workspacePath: string }): Promise<MirrorCollected[] | undefined>;
  merge(task: TaskV3, options: { workspacePath: string }): Promise<MirrorMergeResult>;
  cleanup(task: TaskV3, options: { workspacePath: string }): Promise<{ removed: string[]; order: string[] }>;
}

/** Rebuild the mirror description stored on a task by a previous prepare. */
export function mirrorFromTask(task: TaskV3, workspacePath: string): PreparedMirror | undefined {
  const stored = (task as unknown as { repos?: unknown }).repos;
  if (!Array.isArray(stored) || stored.length === 0) return undefined;
  const repos = stored.map((raw) => {
    const row = (raw ?? {}) as Record<string, unknown>;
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
  if (repos.length === 0) return undefined;
  const root = repos.find((repo) => repo.repo === "")?.worktreePath ?? path.join(workspacePath, ".dsh-worktrees", task.id);
  return {
    workspaceRoot: workspacePath,
    root,
    branch: task.branch ?? repos[0]!.branch,
    repos,
    skipped: [],
    allReused: repos.every((repo) => repo.reused === true),
    discovery: { repos: [], truncated: false, depthLimited: false },
  };
}

export function createGitIsolation(git: GitFace = createGitFace()): GitIsolationCoordinator {
  return {
    async prepare(task, { workspacePath, reuse = false }) {
      let isRepo = false;
      try { isRepo = await git.detect(workspacePath); } catch { isRepo = false; }
      if (!isRepo) return { degraded: "workspace is not a git repository" };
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
      if (mirror === undefined) return undefined;
      return collectMirror(git, mirror);
    },

    async merge(task, { workspacePath }) {
      const mirror = mirrorFromTask(task, workspacePath);
      if (mirror === undefined) throw new Error("task has no prepared worktree to merge");
      return mergeMirror(git, mirror);
    },

    async cleanup(task, { workspacePath }) {
      const mirror = mirrorFromTask(task, workspacePath);
      if (mirror === undefined) throw new Error("task has no prepared worktree to clean up");
      return removeMirror(git, mirror);
    },
  };
}
