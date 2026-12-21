import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

import { LedgerStore } from "../lib/host/ledger-store.js";
import { TaskCenterService } from "../lib/host/task-center.js";
import { ExecutionEngine } from "../lib/host/execution.js";
import { createGitIsolation } from "../lib/host/git-execution.js";

const git = (args, cwd) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
async function until(predicate, message = "condition not reached") {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(message);
}

function makeRepo(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kanban-exec-git-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  execFileSync("git", ["init", "-b", "main"], { cwd: dir, stdio: "ignore" });
  git(["config", "user.email", "fixture@example.invalid"], dir);
  git(["config", "user.name", "Fixture"], dir);
  fs.writeFileSync(path.join(dir, "README.md"), "base\n");
  git(["add", "README.md"], dir);
  git(["commit", "-m", "initial"], dir);
  return dir;
}

function fakeBackend() {
  let counter = 0;
  const requests = [];
  const handles = [];
  return {
    requests, handles,
    async start(request) {
      requests.push(request);
      const deferred = Promise.withResolvers();
      const handle = { sessionId: `exec-session-${++counter}`, completion: deferred.promise, cancel: async () => {}, resolve: (outcome) => deferred.resolve(outcome) };
      handles.push(handle);
      return handle;
    },
    isAlive: () => false,
  };
}

async function setup(t, dir) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "kanban-exec-git-ledger-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const service = new TaskCenterService({ store: new LedgerStore({ filePath: path.join(home, "ledger.json") }), now: () => 5000 });
  await service.init();
  const backend = fakeBackend();
  const engine = new ExecutionEngine({
    service, backend, maxConcurrent: 1, now: () => 5000,
    workspacePathForTask: () => dir, gitIsolation: createGitIsolation(),
  });
  service.executionEngine = engine;
  return { service, backend, engine };
}

test("worktree isolation prepares a mirror worktree, injects it into the prompt and collects evidence on settle", async (t) => {
  const dir = makeRepo(t);
  const { service, backend, engine } = await setup(t, dir);
  const task = (await service.dispatch("task.create", {
    title: "Isolated task", status: "todo", workspaceId: "ws-git", prompt: "implement the change",
    isolation: "worktree", model: { provider: "p", model: "m" },
  })).data;
  await engine.startTask(task.id);
  await until(() => backend.requests.length === 1);
  await until(async () => (await service.getTask(task.id)).data.executions[0].outcome === "running");
  const request = backend.requests[0];
  const worktreePath = path.join(dir, ".dsh-worktrees", task.id);
  assert.ok(fs.existsSync(worktreePath), "the worktree directory must exist before the backend starts");
  assert.equal(request.task.workspacePath, worktreePath, "the session must actually start inside the isolated tree");
  assert.match(request.prompt, new RegExp(worktreePath.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.match(request.prompt, /implement the change/);

  const running = (await service.getTask(task.id)).data;
  assert.equal(typeof running.branch, "string");
  assert.equal(running.branchs, undefined);
  assert.equal(Object.keys(running.branches).length, 1);
  assert.equal(running.branches["."], running.branch);
  assert.equal(running.executions[0].worktree.branch, running.branch);

  fs.writeFileSync(path.join(worktreePath, "feature.txt"), "work\n");
  git(["add", "feature.txt"], worktreePath);
  git(["commit", "-m", "add feature"], worktreePath);
  backend.handles[0].resolve({ ok: true });
  await engine.waitForIdle();

  const after = (await service.getTask(task.id)).data;
  assert.equal(after.status, "in_review");
  const evidence = after.executions[0].worktree.evidence;
  assert.ok(Array.isArray(evidence), "settlement must attach per-repo evidence");
  assert.equal(evidence[0].repo, "");
  assert.equal(evidence[0].facts.commitsTotal, 1);
  assert.equal(evidence[0].facts.commits[0].subject, "add feature");
  assert.equal(evidence[0].facts.changedFiles, 1);
});

test("worktree isolation degrades gracefully for a non-git workspace without failing the run", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kanban-exec-nogit-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const { service, backend, engine } = await setup(t, dir);
  const task = (await service.dispatch("task.create", {
    title: "Non-git task", status: "todo", workspaceId: "ws-nogit", prompt: "just work",
    isolation: "worktree", model: { provider: "p", model: "m" },
  })).data;
  await engine.startTask(task.id);
  await until(() => backend.requests.length === 1);
  await until(async () => (await service.getTask(task.id)).data.executions[0].outcome === "running");
  assert.equal(backend.requests[0].prompt.includes(".dsh-worktrees"), false);
  const running = (await service.getTask(task.id)).data;
  assert.equal(typeof running.executions[0].worktree.degraded, "string");
  backend.handles[0].resolve({ ok: true });
  await engine.waitForIdle();
  const after = (await service.getTask(task.id)).data;
  assert.equal(after.status, "in_review");
});

test("git.merge merges the isolated branch and git.cleanup removes the worktree", async (t) => {
  const dir = makeRepo(t);
  const { service, backend, engine } = await setup(t, dir);
  service.gitIsolation = createGitIsolation();
  service.workspacePathForTask = () => dir;
  const task = (await service.dispatch("task.create", {
    title: "Merge task", status: "todo", workspaceId: "ws-git", prompt: "do it",
    isolation: "worktree", model: { provider: "p", model: "m" },
  })).data;
  await engine.startTask(task.id);
  await until(() => backend.requests.length === 1);
  const worktreePath = path.join(dir, ".dsh-worktrees", task.id);
  fs.writeFileSync(path.join(worktreePath, "merged.txt"), "merged\n");
  git(["add", "merged.txt"], worktreePath);
  git(["commit", "-m", "merged change"], worktreePath);
  backend.handles[0].resolve({ ok: true });
  await engine.waitForIdle();

  const merged = await service.dispatch("git.merge", { id: task.id });
  assert.deepEqual(merged.data.merged, [""]);
  assert.equal(fs.readFileSync(path.join(dir, "merged.txt"), "utf8"), "merged\n");

  const cleaned = await service.dispatch("git.cleanup", { id: task.id });
  assert.deepEqual(cleaned.data.removed, [""]);
  assert.equal(fs.existsSync(worktreePath), false);
  const after = (await service.getTask(task.id)).data;
  assert.equal(after.branch, undefined);
});

test("git.merge rejects a dirty main worktree with a readable conflict code", async (t) => {
  const dir = makeRepo(t);
  const { service, backend, engine } = await setup(t, dir);
  service.gitIsolation = createGitIsolation();
  service.workspacePathForTask = () => dir;
  const task = (await service.dispatch("task.create", {
    title: "Dirty merge", status: "todo", workspaceId: "ws-git", isolation: "worktree", model: { provider: "p", model: "m" },
  })).data;
  await engine.startTask(task.id);
  await until(() => backend.requests.length === 1);
  backend.handles[0].resolve({ ok: true });
  await engine.waitForIdle();
  fs.writeFileSync(path.join(dir, "dirty.txt"), "uncommitted\n");
  const result = await service.dispatch("git.merge", { id: task.id });
  assert.deepEqual(result.data.merged, []);
  assert.deepEqual(result.data.failed, [""]);
  assert.match(result.data.results[0].message, /未提交/);
});
