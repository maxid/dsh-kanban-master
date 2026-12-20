/**
 * INT-305 multi-repository mirror isolation.
 * Discovers bounded nested git repos (root repo first, then nested), creates a
 * structurally identical worktree mirror (same branch in every repo), collects
 * per-repo evidence, merges per repo (one conflict does not block the others)
 * and removes children before the root worktree.
 */
import fs from "node:fs";
import path from "node:path";

import {
  WORKTREE_DIR,
  GitError,
  worktreeStatusError,
  sanitizeBranchName,
  worktreePathOf,
  type GitFace,
  type SettlementFacts,
} from "./git-isolation.js";

export interface RepoRef { repo: string; path: string }
export interface DiscoveryResult { repos: RepoRef[]; truncated: boolean; depthLimited: boolean }
export interface RepoDiscoveryOptions { maxDepth?: number; maxRepos?: number; ignore?: readonly string[] }

const DEFAULT_IGNORE = ["node_modules", ".git", WORKTREE_DIR, "dist", "build", ".cache"];

/** Bounded discovery: relative repo paths, root "" first, then nested in path order. */
export function discoverRepos(workspaceRoot: string, options: RepoDiscoveryOptions = {}): DiscoveryResult {
  const maxDepth = options.maxDepth ?? 4;
  const maxRepos = options.maxRepos ?? 30;
  const ignore = new Set([...DEFAULT_IGNORE, ...(options.ignore ?? [])]);
  const repos: RepoRef[] = [];
  let truncated = false;
  let depthLimited = false;
  const seen = new Set<string>();
  const queue: Array<{ dir: string; rel: string; depth: number }> = [{ dir: workspaceRoot, rel: "", depth: 0 }];
  while (queue.length > 0) {
    const current = queue.shift()!;
    let real: string;
    try { real = fs.realpathSync(current.dir); } catch { continue; }
    if (seen.has(real)) continue;
    seen.add(real);
    if (repos.length >= maxRepos) { truncated = true; break; }
    let hasGit = false;
    try { hasGit = fs.existsSync(path.join(current.dir, ".git")); } catch { hasGit = false; }
    if (hasGit) repos.push({ repo: current.rel, path: current.dir });
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(current.dir, { withFileTypes: true }); } catch { continue; }
    if (current.depth >= maxDepth) {
      if (entries.some((entry) => entry.isDirectory() && !ignore.has(entry.name) && fs.existsSync(path.join(current.dir, entry.name, ".git")))) {
        depthLimited = true;
      }
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.isSymbolicLink() || ignore.has(entry.name)) continue;
      queue.push({ dir: path.join(current.dir, entry.name), rel: current.rel ? `${current.rel}/${entry.name}` : entry.name, depth: current.depth + 1 });
    }
  }
  repos.sort((a, b) => a.repo.localeCompare(b.repo));
  return { repos, truncated, depthLimited };
}

/** One prepared worktree per discovered repo, all on the same task branch. */
export interface MirrorRepo {
  repo: string;
  sourcePath: string;
  worktreePath: string;
  branch: string;
  baseCommit: string;
  reused?: boolean;
}
export interface SkippedRepo { repo: string; reason: string }
export interface PreparedMirror {
  workspaceRoot: string;
  /** mirror root directory (`<workspace>/.dsh-worktrees/<taskId>`) */
  root: string;
  branch: string;
  repos: MirrorRepo[];
  skipped: SkippedRepo[];
  allReused: boolean;
  discovery: DiscoveryResult;
}

export interface PrepareMirrorOptions { mode?: "fresh" | "reuse"; branch?: string; maxDepth?: number; maxRepos?: number; ignore?: readonly string[] }

export async function prepareMirror(
  git: GitFace, workspaceRoot: string, taskId: string, title: string, options: PrepareMirrorOptions = {},
): Promise<PreparedMirror> {
  const discovery = discoverRepos(workspaceRoot, { maxDepth: options.maxDepth, maxRepos: options.maxRepos, ignore: options.ignore });
  const branch = options.branch ?? sanitizeBranchName(title, taskId);
  const root = worktreePathOf(workspaceRoot, taskId);
  const repos: MirrorRepo[] = [];
  const skipped: SkippedRepo[] = [];
  for (const ref of discovery.repos) {
    const worktreePath = ref.repo === "" ? root : `${root}/${ref.repo}`;
    try {
      const info = await git.prepareWorktree(ref.path, worktreePath, branch, options.mode ?? "fresh");
      if (info === undefined) skipped.push({ repo: ref.repo, reason: "worktree-preparation-failed" });
      else repos.push({
        repo: ref.repo, sourcePath: ref.path, worktreePath: info.path, branch: info.branch,
        baseCommit: info.baseCommit, ...(info.reused === true ? { reused: true } : {}),
      });
    } catch (error) {
      skipped.push({ repo: ref.repo, reason: error instanceof Error ? error.message.slice(0, 300) : "worktree-preparation-failed" });
    }
  }
  repos.sort((a, b) => (a.repo === "" ? -1 : b.repo === "" ? 1 : a.repo.localeCompare(b.repo)));
  return { workspaceRoot, root, branch, repos, skipped, allReused: repos.length > 0 && repos.every((repo) => repo.reused === true), discovery };
}

/** Task fields written to the ledger for a mirror. */
export function mirrorTaskFields(mirror: PreparedMirror): { branches: Record<string, string>; repos: Array<Record<string, unknown>> } {
  return {
    branches: Object.fromEntries(mirror.repos.map((repo) => [repo.repo === "" ? "." : repo.repo, repo.branch])),
    repos: mirror.repos.map((repo) => ({
      repo: repo.repo, worktreePath: repo.worktreePath, branch: repo.branch, baseCommit: repo.baseCommit,
    })),
  };
}

export interface MirrorCollected { repo: string; facts: SettlementFacts }
export async function collectMirror(git: GitFace, mirror: PreparedMirror): Promise<MirrorCollected[]> {
  const out: MirrorCollected[] = [];
  for (const repo of mirror.repos) {
    try { out.push({ repo: repo.repo, facts: await git.collect(repo.worktreePath, repo.baseCommit) }); }
    catch { out.push({ repo: repo.repo, facts: { commits: [], commitsTotal: 0, dirtyFiles: [], dirtyFilesTotal: 0, changedFiles: 0 } }); }
  }
  return out;
}

export interface MirrorMergeRepoResult { repo: string; status: "merged" | "conflict" | "failed"; message?: string }
export interface MirrorMergeResult {
  results: MirrorMergeRepoResult[];
  merged: string[];
  conflicted: string[];
  failed: string[];
}

/** Merge each repo independently; a failure in one repo never blocks the rest. */
export async function mergeMirror(git: GitFace, mirror: PreparedMirror): Promise<MirrorMergeResult> {
  const results: MirrorMergeRepoResult[] = [];
  for (const repo of mirror.repos) {
    try {
      await git.merge(repo.sourcePath, repo.branch);
      results.push({ repo: repo.repo, status: "merged" });
    } catch (error) {
      const code = (error as { code?: string }).code;
      const message = error instanceof Error ? error.message : String(error);
      results.push({ repo: repo.repo, status: code === "merge-conflict" ? "conflict" : "failed", message });
    }
  }
  return {
    results,
    merged: results.filter((row) => row.status === "merged").map((row) => row.repo),
    conflicted: results.filter((row) => row.status === "conflict").map((row) => row.repo),
    failed: results.filter((row) => row.status === "failed").map((row) => row.repo),
  };
}

/**
 * Remove every mirror worktree. Children are removed before their root; all
 * dirty/unknown checks run up-front so one dirty repo refuses the whole
 * cleanup before any worktree is removed.
 */
export async function removeMirror(git: GitFace, mirror: PreparedMirror): Promise<{ removed: string[]; order: string[] }> {
  for (const repo of mirror.repos) {
    const dirty = await git.dirtyLines(repo.worktreePath);
    if (dirty === undefined) throw worktreeStatusError(repo.worktreePath);
    if (dirty.length > 0) {
      throw new GitError("dirty-worktree", `worktree ${repo.repo || "."} 有 ${dirty.length} 处未提交修改，拒绝清理：${dirty.slice(0, 5).join(", ")}`);
    }
  }
  const order = [...mirror.repos].sort((a, b) => {
    const ad = a.repo === "" ? 0 : a.repo.split("/").length;
    const bd = b.repo === "" ? 0 : b.repo.split("/").length;
    return bd - ad;
  });
  const removed: string[] = [];
  for (const repo of order) {
    await git.removeWorktree(repo.sourcePath, repo.worktreePath);
    removed.push(repo.repo);
  }
  return { removed, order: removed };
}
