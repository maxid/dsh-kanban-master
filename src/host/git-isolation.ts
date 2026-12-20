/**
 * INT-304 single-repository Git isolation.
 *
 * A task gets a git worktree at `<root>/.dsh-worktrees/<taskId>` on a pinned
 * `task/<title>+<taskId>` branch. Settlement collects commits/dirty files;
 * view helpers show capped diffs; acceptance merges explicitly with --no-ff
 * (never auto-resolves conflicts); cleanup refuses a dirty worktree.
 * All git calls go through an injectable exec function for tests.
 */
import path from "node:path";
import fs from "node:fs";
import { execFile } from "node:child_process";

export const WORKTREE_DIR = ".dsh-worktrees";
export const MAX_DIFF_BYTES = 128 * 1024;
export const MAX_DIFF_LINES = 2_000;
export const MAX_COMMIT_EVIDENCE = 50;
export const MAX_DIRTY_EVIDENCE = 100;

export interface ExecResult { ok: boolean; stdout: string; stderr: string }
export type ExecFn = (args: string[], options: { cwd?: string; timeout?: number }) => Promise<ExecResult>;

const defaultExec: ExecFn = (args, options) => new Promise((resolve) => {
  execFile("git", args, {
    cwd: options.cwd, timeout: options.timeout ?? 60_000, windowsHide: true,
    maxBuffer: 8 * 1024 * 1024, encoding: "utf8",
  }, (error, stdout, stderr) => resolve({ ok: error === null, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") }));
});

export interface WorktreeInfo { path: string; branch: string; baseCommit: string; reused?: boolean }
export interface CommitInfo { hash: string; subject: string }
export interface SettlementFacts {
  headCommit?: string; commits: CommitInfo[]; commitsTotal: number;
  dirtyFiles: string[]; dirtyFilesTotal: number; diffStat?: string; changedFiles: number;
}
export interface DiffResult { text: string; truncated: boolean }

function capDiff(out: string): DiffResult {
  let text = out;
  let truncated = false;
  if (text.length > MAX_DIFF_BYTES) { text = text.slice(0, MAX_DIFF_BYTES); truncated = true; }
  const lines = text.split("\n");
  if (lines.length > MAX_DIFF_LINES) { text = lines.slice(0, MAX_DIFF_LINES).join("\n"); truncated = true; }
  return { text, truncated };
}
const isHash = (value: string): boolean => /^[0-9a-f]{4,64}$/i.test(value);

export function statusLinePath(line: string): string {
  if (line.length < 4) return line.trim();
  let value = line.slice(3);
  if (value.includes(" -> ")) value = value.slice(value.lastIndexOf(" -> ") + 4);
  if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
  return value.replaceAll("\\", "/");
}
export function statusLineUnder(line: string, rels: readonly string[]): boolean {
  const p = statusLinePath(line);
  return rels.some((rel) => rel.length > 0 && (p === rel || p === rel + "/" || p.startsWith(rel + "/")));
}

export class GitError extends Error {
  readonly code: string;
  constructor(code: string, message: string) { super(message); this.name = "GitError"; this.code = code; }
}
export function worktreeStatusError(pathValue: string): GitError {
  return new GitError("worktree-status-unavailable", `Cannot verify worktree status; refusing to delete: ${pathValue}`);
}

export function sanitizeBranchName(title: string, taskId: string): string {
  const slug = String(title ?? "").trim().replace(/\s+/g, "-")
    .replace(/[~^:?*[\]\\/{}\x00-\x1f@#]+/g, "-").replace(/\.\.+/g, "-")
    .replace(/-+/g, "-").replace(/^[.-]+|[.-]+$/g, "").slice(0, 40);
  const id = String(taskId).replace(/[^A-Za-z0-9._-]/g, "-").slice(0, 60) || "task";
  return slug ? `task/${slug}+${id}` : `task/${id}`;
}

export function worktreePathOf(workspacePath: string, taskId: string): string {
  if (typeof taskId !== "string" || !/^[A-Za-z0-9._-]+$/.test(taskId) || taskId === "." || taskId === "..") {
    throw new GitError("invalid_input", `illegal task id ${JSON.stringify(String(taskId).slice(0, 40))}`);
  }
  const root = workspacePath.replace(/[\\/]+$/, "").replaceAll("\\", "/");
  return `${root}/${WORKTREE_DIR}/${taskId}`;
}

export interface GitFace {
  detect(root: string): Promise<boolean>;
  binaryAvailable(): Promise<boolean>;
  prepareWorktree(root: string, pathValue: string, branch: string, mode?: "fresh" | "reuse"): Promise<WorktreeInfo | undefined>;
  collect(worktreePath: string, baseCommit: string): Promise<SettlementFacts>;
  dirtyLines(cwd: string): Promise<string[] | undefined>;
  merge(root: string, branch: string): Promise<{ ok: true; output: string }>;
  isAncestor(root: string, branch: string): Promise<boolean>;
  removeWorktree(root: string, worktreePath: string): Promise<"removed" | "unregistered">;
  deleteBranch(root: string, branch: string): Promise<void>;
  showCommit(cwd: string, hash: string): Promise<DiffResult | undefined>;
  showPathDiff(cwd: string, pathValue: string, baseCommit?: string): Promise<DiffResult | undefined>;
}

export function createGitFace(exec: ExecFn = defaultExec): GitFace {
  const quick = (args: string[], cwd?: string): Promise<ExecResult> => exec(args, { cwd, timeout: 30_000 });
  const heavy = (args: string[], cwd?: string): Promise<ExecResult> => exec(args, { cwd, timeout: 120_000 });

  const dirtyLines = async (cwd: string): Promise<string[] | undefined> => {
    const result = await quick(["status", "--porcelain"], cwd);
    if (!result.ok) return undefined;
    return result.stdout.split("\n").filter((line) => line.trim().length > 0).map((line) => line.trim());
  };

  const prepareWorktree: GitFace["prepareWorktree"] = async (root, pathValue, branch, mode = "fresh") => {
    if (mode === "reuse") {
      const head = await quick(["rev-parse", "HEAD"], pathValue);
      const current = head.ok ? await quick(["rev-parse", "--abbrev-ref", "HEAD"], pathValue) : undefined;
      if (head.ok && current?.ok && current.stdout.trim() === branch) {
        return { path: pathValue, branch, baseCommit: head.stdout.trim(), reused: true };
      }
    }
    const mainHead = await quick(["rev-parse", "HEAD"], root);
    if (!mainHead.ok) return undefined;
    const baseCommit = mainHead.stdout.trim();
    try { fs.mkdirSync(path.dirname(pathValue), { recursive: true }); } catch { return undefined; }
    const exists = await quick(["show-ref", "--verify", `refs/heads/${branch}`], root);
    if (exists.ok) {
      await heavy(["worktree", "remove", "--force", pathValue], root);
      await heavy(["worktree", "prune"], root);
      const moved = await heavy(["branch", "-f", branch, "HEAD"], root);
      if (!moved.ok) return undefined;
    }
    const yes = exists.ok
      ? await heavy(["worktree", "add", pathValue, branch], root)
      : await heavy(["worktree", "add", "-b", branch, pathValue], root);
    if (!yes.ok) return undefined;
    return { path: pathValue, branch, baseCommit };
  };

  const collect: GitFace["collect"] = async (worktreePath, baseCommit) => {
    const facts: SettlementFacts = { commits: [], commitsTotal: 0, dirtyFiles: [], dirtyFilesTotal: 0, changedFiles: 0 };
    if (!isHash(baseCommit)) return facts;
    const range = `${baseCommit}..HEAD`;
    const head = await quick(["rev-parse", "HEAD"], worktreePath);
    if (head.ok) facts.headCommit = head.stdout.trim();
    const log = await quick(["log", "--pretty=format:%h %s", range], worktreePath);
    if (log.ok) {
      const commits = log.stdout.split("\n").map((line) => line.trim()).filter(Boolean).map((line) => {
        const space = line.indexOf(" ");
        return space === -1 ? { hash: line, subject: "" } : { hash: line.slice(0, space), subject: line.slice(space + 1) };
      });
      facts.commitsTotal = commits.length;
      facts.commits = commits.slice(0, MAX_COMMIT_EVIDENCE);
    }
    const status = await quick(["status", "--porcelain"], worktreePath);
    if (status.ok) {
      const dirty = status.stdout.split("\n").filter((line) => line.trim().length > 0).map((line) => line.trim());
      facts.dirtyFilesTotal = dirty.length;
      facts.dirtyFiles = dirty.slice(0, MAX_DIRTY_EVIDENCE);
    }
    const shortstat = await quick(["diff", "--shortstat", range], worktreePath);
    if (shortstat.ok && shortstat.stdout.trim()) facts.diffStat = shortstat.stdout.trim();
    const names = await quick(["diff", "--name-only", range], worktreePath);
    if (names.ok) facts.changedFiles = names.stdout.split("\n").filter((line) => line.trim().length > 0).length;
    return facts;
  };

  const merge: GitFace["merge"] = async (root, branch) => {
    if (!/^[A-Za-z0-9._/+-]+$/.test(branch) || branch.includes("..")) throw new GitError("invalid_input", "invalid branch name");
    const status = await quick(["status", "--porcelain"], root);
    if (!status.ok) throw new GitError("dirty-tree", "cannot verify main worktree status; refusing to merge");
    const dirty = status.stdout.split("\n").filter((line) => line.trim().length > 0 && !statusLineUnder(line, [WORKTREE_DIR]));
    if (dirty.length > 0) throw new GitError("dirty-tree", `主工作区有 ${dirty.length} 处未提交修改，请先提交或暂存后再合并`);
    const merged = await heavy(["merge", "--no-ff", "--no-edit", branch], root);
    if (!merged.ok) {
      const conflict = /CONFLICT|Automatic merge failed/i.test(merged.stderr + "\n" + merged.stdout);
      await heavy(["merge", "--abort"], root);
      throw new GitError(conflict ? "merge-conflict" : "merge-failed",
        conflict ? `合并冲突，已保留原样并中止本次 merge（未自动解决）：${(merged.stderr || merged.stdout).trim().slice(0, 800)}`
          : `merge failed: ${(merged.stderr || merged.stdout).trim().slice(0, 800)}`);
    }
    return { ok: true, output: merged.stdout };
  };

  const removeWorktree: GitFace["removeWorktree"] = async (root, worktreePath) => {
    const stat = fs.lstatSync(worktreePath, { throwIfNoEntry: false });
    if (stat === undefined) return "unregistered";
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw worktreeStatusError(worktreePath);
    const dirty = await dirtyLines(worktreePath);
    if (dirty === undefined) throw worktreeStatusError(worktreePath);
    if (dirty.length > 0) throw new GitError("dirty-worktree", `worktree 有 ${dirty.length} 处未提交修改，拒绝清理：${dirty.slice(0, 5).join(", ")}`);
    const removed = await heavy(["worktree", "remove", worktreePath], root);
    if (removed.ok) return "removed";
    const list = await quick(["worktree", "list", "--porcelain"], root);
    if (list.ok && !list.stdout.split("\n").some((line) => line.trim() === `worktree ${worktreePath}`)) return "unregistered";
    throw new GitError("worktree-remove-failed", `cleanup failed: ${(removed.stderr || removed.stdout).trim().slice(0, 500)}`);
  };

  return {
    async detect(root) {
      try { const r = await quick(["rev-parse", "--is-inside-work-tree"], root); return r.ok && r.stdout.trim() === "true"; }
      catch { return false; }
    },
    async binaryAvailable() { try { return (await quick(["--version"])).ok; } catch { return false; } },
    prepareWorktree, collect, dirtyLines, merge, removeWorktree,
    async isAncestor(root, branch) { const r = await quick(["merge-base", "--is-ancestor", branch, "HEAD"], root); return r.ok; },
    async deleteBranch(root, branch) { const r = await quick(["branch", "-D", branch], root); if (!r.ok) throw new GitError("branch-delete-failed", r.stderr.trim()); },
    async showCommit(cwd, hash) {
      if (!isHash(hash)) return undefined;
      const r = await quick(["show", "--no-color", "--stat", "--patch", hash], cwd);
      return r.ok ? capDiff(r.stdout) : undefined;
    },
    async showPathDiff(cwd, pathValue, baseCommit) {
      if (baseCommit !== undefined && !isHash(baseCommit)) return undefined;
      const args = baseCommit === undefined ? ["diff", "--no-color", "--", pathValue] : ["diff", "--no-color", `${baseCommit}..HEAD`, "--", pathValue];
      const r = await quick(args, cwd);
      return r.ok ? capDiff(r.stdout) : undefined;
    },
  };
}
