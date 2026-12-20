import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

import {
  createGitFace,
  sanitizeBranchName,
  worktreePathOf,
  statusLinePath,
  statusLineUnder,
  WORKTREE_DIR,
} from "../lib/host/git-isolation.js";

const git = (args, cwd) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

function repo(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kanban-git-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  execFileSync("git", ["init", "-b", "main"], { cwd: dir });
  git(["config", "user.email", "fixture@example.invalid"], dir);
  git(["config", "user.name", "Fixture"], dir);
  fs.writeFileSync(path.join(dir, "file.txt"), "hello\n");
  git(["add", "file.txt"], dir); git(["commit", "-m", "initial"], dir);
  return { dir, head: git(["rev-parse", "HEAD"], dir), face: createGitFace() };
}

test("branch and worktree naming sanitizes titles and rejects traversal-shaped task ids", () => {
  const branch = sanitizeBranchName("  Fix bug: #1  ", "t-abc");
  assert.match(branch, /^task\/Fix-bug-1\+t-abc$/);
  assert.equal(sanitizeBranchName("", "t-abc"), "task/t-abc");
  assert.equal(worktreePathOf("/proj/a/", "t-abc"), `/proj/a/${WORKTREE_DIR}/t-abc`);
  assert.throws(() => worktreePathOf("/proj/a", "../evil"), /illegal task id/);
  assert.equal(statusLinePath("?? .dsh-worktrees/"), ".dsh-worktrees/");
  assert.equal(statusLineUnder("?? .dsh-worktrees/", [WORKTREE_DIR]), true);
  assert.equal(statusLineUnder(" M src/a.ts", [WORKTREE_DIR]), false);
});

test("a worktree is created, can be reused, collects commitments and merges cleanly with --no-ff", async (t) => {
  const { dir, head, face } = repo(t);
  assert.equal(await face.binaryAvailable(), true);
  assert.equal(await face.detect(dir), true);
  const branch = sanitizeBranchName("Add world", "t1");
  const wtPath = worktreePathOf(dir, "t1");
  const wt = await face.prepareWorktree(dir, wtPath, branch);
  assert.ok(wt);
  assert.equal(wt.branch, branch);
  assert.equal(wt.baseCommit, head);
  assert.equal(fs.readFileSync(path.join(wt.path, "file.txt"), "utf8"), "hello\n");

  fs.writeFileSync(path.join(wt.path, "file.txt"), "hello\nworld\n");
  git(["add", "file.txt"], wt.path); git(["commit", "-m", "add world"], wt.path);
  const facts = await face.collect(wt.path, wt.baseCommit);
  assert.equal(facts.commitsTotal, 1);
  assert.equal(facts.commits[0].subject, "add world");
  assert.equal(facts.changedFiles, 1);
  assert.equal(facts.dirtyFilesTotal, 0);
  assert.ok(facts.headCommit && facts.headCommit !== head);
  assert.match(facts.diffStat, /1 file changed|1 file/);

  const diff = await face.showPathDiff(wt.path, "file.txt", wt.baseCommit);
  assert.ok(diff);
  assert.match(diff.text, /world/);
  assert.equal(diff.truncated, false);
  const shown = await face.showCommit(wt.path, facts.commits[0].hash);
  assert.match(shown.text, /add world/);

  const reused = await face.prepareWorktree(dir, wt.path, branch, "reuse");
  assert.equal(reused.reused, true);
  assert.equal(reused.baseCommit, facts.headCommit);
  assert.equal(fs.readFileSync(path.join(wt.path, "file.txt"), "utf8"), "hello\nworld\n");

  await face.merge(dir, branch);
  assert.equal(fs.readFileSync(path.join(dir, "file.txt"), "utf8"), "hello\nworld\n");
  assert.equal(await face.isAncestor(dir, branch), true);
  assert.match(git(["log", "-1", "--pretty=%s"], dir), /Merge branch/);
});

test("dirty main refuses merge; a conflict is aborted and reported without auto-resolution; cleanup refuses dirty worktrees", async (t) => {
  const { dir, face } = repo(t);
  const branch = sanitizeBranchName("Conflict", "t2");
  const wtPath = worktreePathOf(dir, "t2");
  const wt = await face.prepareWorktree(dir, wtPath, branch);
  assert.ok(wt);
  fs.writeFileSync(path.join(wt.path, "file.txt"), "branch change\n");
  git(["add", "file.txt"], wt.path); git(["commit", "-m", "branch change"], wt.path);

  // Main worktree dirty → merge refuses with an actionable message.
  fs.writeFileSync(path.join(dir, "junk.txt"), "not committed\n");
  await assert.rejects(() => face.merge(dir, branch), (error) => error.code === "dirty-tree" && /未提交修改/.test(error.message));
  fs.rmSync(path.join(dir, "junk.txt"));

  // Make a conflicting main commit; merge must abort, not resolve.
  fs.writeFileSync(path.join(dir, "file.txt"), "main change\n");
  git(["add", "file.txt"], dir); git(["commit", "-m", "main change"], dir);
  const before = git(["rev-parse", "HEAD"], dir);
  await assert.rejects(() => face.merge(dir, branch), (error) => error.code === "merge-conflict" && /冲突/.test(error.message));
  assert.equal(fs.readFileSync(path.join(dir, "file.txt"), "utf8"), "main change\n", "conflict must leave main content untouched");
  assert.equal(git(["rev-parse", "HEAD"], dir), before, "conflict must not create a merge commit");
  assert.equal(fs.existsSync(path.join(dir, ".git", "MERGE_HEAD")), false, "merge was aborted");

  // A dirty worktree refuses cleanup; cleaning allows removal.
  fs.writeFileSync(path.join(wt.path, "file.txt"), "uncommitted edit\n");
  await assert.rejects(() => face.removeWorktree(dir, wtPath), (error) => error.code === "dirty-worktree");
  assert.equal(fs.existsSync(wt.path), true);
  fs.writeFileSync(path.join(wt.path, "file.txt"), "branch change\n");
  assert.equal(await face.removeWorktree(dir, wtPath), "removed");
  assert.equal(fs.existsSync(wt.path), false);
  await face.deleteBranch(dir, branch);
});

test("a non-git folder degrades without throwing and cannot produce a worktree", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kanban-git-nongit-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const face = createGitFace();
  assert.equal(await face.detect(dir), false);
  const result = await face.prepareWorktree(dir, worktreePathOf(dir, "t3"), sanitizeBranchName("x", "t3"));
  assert.equal(result, undefined);
  assert.equal(await face.dirtyLines(dir), undefined);
});
