import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

import { createGitFace, sanitizeBranchName } from "../lib/host/git-isolation.js";
import {
  collectMirror,
  discoverRepos,
  mergeMirror,
  mirrorTaskFields,
  prepareMirror,
  removeMirror,
} from "../lib/host/git-mirror.js";

const git = (args, cwd) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

function initRepo(dir, file, content) {
  fs.mkdirSync(dir, { recursive: true });
  execFileSync("git", ["init", "-b", "main"], { cwd: dir, stdio: "ignore" });
  git(["config", "user.email", "fixture@example.invalid"], dir);
  git(["config", "user.name", "Fixture"], dir);
  fs.writeFileSync(path.join(dir, file), content);
  git(["add", file], dir); git(["commit", "-m", "initial"], dir);
  return git(["rev-parse", "HEAD"], dir);
}

function multiRepo(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "kanban-mirror-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, ".gitignore"), ".dsh-worktrees/\npackages/\n");
  initRepo(root, "root.txt", "root base\n");
  git(["add", ".gitignore"], root); git(["commit", "-m", "ignore fixtures"], root);
  const nested = path.join(root, "packages", "a");
  initRepo(nested, "a.txt", "a base\n");
  return { root, nested };
}

test("bounded discovery lists root+nested repos, respects maxDepth/maxRepos, and finds pure-container repos", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "kanban-discover-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  initRepo(root, "root.txt", "r\n");
  initRepo(path.join(root, "nested"), "n.txt", "n\n");
  initRepo(path.join(root, "packages", "a"), "a.txt", "a\n");
  const all = discoverRepos(root);
  assert.deepEqual(all.repos.map((repo) => repo.repo), ["", "nested", "packages/a"]);
  const bounded = discoverRepos(root, { maxDepth: 1 });
  assert.deepEqual(bounded.repos.map((repo) => repo.repo), ["", "nested"]);
  assert.equal(bounded.depthLimited, true);
  const limited = discoverRepos(root, { maxRepos: 1 });
  assert.equal(limited.repos.length, 1);
  assert.equal(limited.truncated, true);

  const container = fs.mkdtempSync(path.join(os.tmpdir(), "kanban-container-"));
  t.after(() => fs.rmSync(container, { recursive: true, force: true }));
  initRepo(path.join(container, "repo", "a"), "a.txt", "a\n");
  const pure = discoverRepos(container);
  assert.deepEqual(pure.repos.map((repo) => repo.repo), ["repo/a"]);
  const face = createGitFace();
  const pureMirror = await prepareMirror(face, container, "t-pure", "Pure container");
  assert.equal(pureMirror.repos.length, 1);
  assert.equal(pureMirror.repos[0].repo, "repo/a");
  assert.equal(pureMirror.repos[0].worktreePath, path.join(container, ".dsh-worktrees", "t-pure", "repo", "a"));
  assert.equal(fs.existsSync(pureMirror.repos[0].worktreePath), true);
});

test("a root+nested mirror shares branch, mirrors paths, collects per-repo facts, merges both and cleans children first", async (t) => {
  const { root, nested } = multiRepo(t);
  const face = createGitFace();
  const mirror = await prepareMirror(face, root, "t-multi", "Multi repo task");
  assert.deepEqual(mirror.repos.map((repo) => repo.repo), ["", "packages/a"]);
  assert.equal(mirror.repos[0].branch, sanitizeBranchName("Multi repo task", "t-multi"));
  assert.equal(mirror.repos[1].branch, mirror.repos[0].branch);
  assert.equal(mirror.repos[0].worktreePath, path.join(root, ".dsh-worktrees", "t-multi"));
  assert.equal(mirror.repos[1].worktreePath, path.join(root, ".dsh-worktrees", "t-multi", "packages", "a"));
  assert.equal(mirror.repos[0].baseCommit, git(["rev-parse", "HEAD"], root));
  assert.equal(mirror.repos[1].baseCommit, git(["rev-parse", "HEAD"], nested));
  assert.equal(fs.readFileSync(path.join(mirror.repos[1].worktreePath, "a.txt"), "utf8"), "a base\n");
  const fields = mirrorTaskFields(mirror);
  assert.deepEqual(Object.keys(fields.branches).sort(), [".", "packages/a"]);
  assert.equal(fields.branches["packages/a"], mirror.branch);
  assert.equal(fields.repos.length, 2);

  fs.writeFileSync(path.join(mirror.repos[0].worktreePath, "root.txt"), "root v2\n");
  git(["add", "root.txt"], mirror.repos[0].worktreePath); git(["commit", "-m", "root v2"], mirror.repos[0].worktreePath);
  fs.writeFileSync(path.join(mirror.repos[1].worktreePath, "a.txt"), "a v2\n");
  git(["add", "a.txt"], mirror.repos[1].worktreePath); git(["commit", "-m", "nested v2"], mirror.repos[1].worktreePath);
  const collected = await collectMirror(face, mirror);
  assert.equal(collected.length, 2);
  assert.ok(collected.every((row) => row.facts.commitsTotal === 1));
  assert.equal(collected.find((row) => row.repo === "packages/a").facts.commits[0].subject, "nested v2");

  const merged = await mergeMirror(face, mirror);
  assert.deepEqual(merged.results.map((row) => [row.repo, row.status]), [["", "merged"], ["packages/a", "merged"]]);
  assert.deepEqual(merged.merged.sort(), ["", "packages/a"].sort());
  assert.equal(fs.readFileSync(path.join(root, "root.txt"), "utf8"), "root v2\n");
  assert.equal(fs.readFileSync(path.join(nested, "a.txt"), "utf8"), "a v2\n");

  fs.writeFileSync(path.join(mirror.repos[1].worktreePath, "dirty.txt"), "dirty\n");
  await assert.rejects(() => removeMirror(face, mirror), (error) => error.code === "dirty-worktree" && /packages\/a/.test(error.message));
  assert.equal(fs.existsSync(mirror.repos[0].worktreePath), true, "precheck must refuse before deleting anything");
  fs.rmSync(path.join(mirror.repos[1].worktreePath, "dirty.txt"));
  const removed = await removeMirror(face, mirror);
  assert.deepEqual(removed.order, ["packages/a", ""], "children are removed before the root worktree");
  assert.equal(fs.existsSync(mirror.repos[0].worktreePath), false);
});

test("one repo's merge conflict does not block another repo; results are reported per repo", async (t) => {
  const { root, nested } = multiRepo(t);
  const face = createGitFace();
  // Move both repos forward first so the conflict fixture has a fresh main baseline.
  fs.writeFileSync(path.join(root, "root.txt"), "shared base\n");
  git(["add", "root.txt"], root); git(["commit", "-m", "refresh root"], root);
  const mirror = await prepareMirror(face, root, "t-conflict", "Conflict");
  assert.equal(mirror.repos.length, 2);
  fs.writeFileSync(path.join(mirror.repos[0].worktreePath, "root.txt"), "branch side\n");
  git(["add", "root.txt"], mirror.repos[0].worktreePath); git(["commit", "-m", "branch side"], mirror.repos[0].worktreePath);
  fs.writeFileSync(path.join(mirror.repos[1].worktreePath, "a.txt"), "nested merged despite root conflict\n");
  git(["add", "a.txt"], mirror.repos[1].worktreePath); git(["commit", "-m", "nested merge"], mirror.repos[1].worktreePath);
  fs.writeFileSync(path.join(root, "root.txt"), "main side\n");
  git(["add", "root.txt"], root); git(["commit", "-m", "main side"], root);

  const result = await mergeMirror(face, mirror);
  assert.deepEqual(result.results.map((row) => [row.repo, row.status]), [["", "conflict"], ["packages/a", "merged"]]);
  assert.deepEqual(result.conflicted, [""]);
  assert.deepEqual(result.merged, ["packages/a"]);
  assert.equal(fs.readFileSync(path.join(root, "root.txt"), "utf8"), "main side\n");
  assert.equal(fs.existsSync(path.join(root, ".git", "MERGE_HEAD")), false);
  assert.equal(fs.readFileSync(path.join(nested, "a.txt"), "utf8"), "nested merged despite root conflict\n");
});

test("a single-repo workspace keeps the legacy flat worktree path, branch and base exactly", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "kanban-mirror-single-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  initRepo(root, "only.txt", "single\n");
  const face = createGitFace();
  const mirror = await prepareMirror(face, root, "t-single", "Single repo task");
  assert.equal(mirror.repos.length, 1);
  assert.equal(mirror.repos[0].repo, "");
  assert.equal(mirror.repos[0].worktreePath, path.join(root, ".dsh-worktrees", "t-single"));
  assert.equal(mirror.repos[0].branch, sanitizeBranchName("Single repo task", "t-single"));
  assert.equal(mirror.repos[0].baseCommit, git(["rev-parse", "HEAD"], root));
  assert.deepEqual(mirror.skipped, []);
  assert.equal(fs.readFileSync(path.join(mirror.repos[0].worktreePath, "only.txt"), "utf8"), "single\n");
});
