import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";

import { LedgerStore } from "../lib/host/ledger-store.js";
import { TaskCenterService } from "../lib/host/task-center.js";
import { createTaskCenterRoutes } from "../lib/host/task-center-http.js";
import { applyImport, exportLedger, previewImport } from "../lib/host/transfer.js";

async function makeService(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "kanban-wsmap-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const store = new LedgerStore({ filePath: path.join(home, "ledger.json") });
  const service = new TaskCenterService({ store });
  await service.init();
  return { store, service };
}

async function exportedWithRemoteTask(t) {
  const { store, service } = await makeService(t);
  const created = (await service.dispatch("task.create", { title: "Remote task", workspaceId: "ws-remote", status: "todo" })).data;
  await store.mutate("tag-remote", (draft) => {
    const row = draft.tasks.find((task) => task.id === created.id);
    row.workspaceTitle = "Remote";
    row.workspacePath = "/remote/path";
  });
  return { exported: exportLedger(service.snapshot()), taskId: created.id };
}

async function startServer(t, service, workspaceList) {
  const routes = createTaskCenterRoutes({ service, workspaces: () => workspaceList });
  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url ?? "/", "http://localhost").pathname;
    const route = routes.find((candidate) => pathname === candidate.prefix || pathname.startsWith(candidate.prefix + "/"));
    if (route === undefined) { res.writeHead(404); res.end(); return; }
    void route.handler(req, res, { principal: { kind: "owner" } }).catch(() => { try { res.writeHead(500); res.end("{}"); } catch { /* closed */ } });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => { server.closeAllConnections?.(); await new Promise((resolve) => server.close(resolve)); });
  return `http://127.0.0.1:${server.address().port}`;
}

test("import preview reports workspace usage and workspaceMap remaps imported tasks before diffing", async (t) => {
  const { exported, taskId } = await exportedWithRemoteTask(t);
  const { store, service } = await makeService(t);
  const base = previewImport(service.snapshot(), exported, "merge");
  assert.equal(base.ok, true);
  assert.deepEqual(base.workspaces, [{ id: "ws-remote", count: 1 }]);
  assert.deepEqual(base.added, [taskId]);

  const mapped = previewImport(service.snapshot(), exported, "merge", { "ws-remote": "ws-local" });
  assert.equal(mapped.ok, true);
  assert.deepEqual(mapped.workspaces, [{ id: "ws-local", count: 1 }]);
  assert.deepEqual(mapped.added, [taskId]);

  const invalid = previewImport(service.snapshot(), exported, "merge", { "ws-remote": "" });
  assert.equal(invalid.ok, false);
  assert.match(invalid.error, /workspaceMap/);
  await assert.rejects(() => applyImport(store, exported, "merge", { "ws-remote": 42 }), /workspaceMap/);

  const result = await applyImport(store, exported, "merge", { "ws-remote": "ws-local" });
  assert.equal(result.ok, true);
  const imported = store.snapshot.tasks.find((task) => task.id === taskId);
  assert.equal(imported.workspaceId, "ws-local");
  assert.equal(imported.workspacePath, undefined, "stale remote workspace path is cleared when merging");
  assert.equal(imported.workspaceTitle, undefined);
});

test("HTTP import preview reports missing local workspaces and apply accepts workspaceMap", async (t) => {
  const { exported, taskId } = await exportedWithRemoteTask(t);
  const { store, service } = await makeService(t);
  const workspaceList = [{ id: "ws-local", title: "Local workspace", path: "/local" }];
  const base = await startServer(t, service, workspaceList);
  const state = await (await fetch(`${base}/kanban-master/api/state`)).json();
  assert.equal(state.workspacesKnown, true);
  const post = async (route, body) => {
    const response = await fetch(`${base}/kanban-master/api/${route}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  const preview = await post("import/preview", { input: exported, mode: "merge" });
  assert.equal(preview.status, 200);
  assert.deepEqual(preview.body.preview.missingWorkspaces, [{ id: "ws-remote", count: 1 }]);
  const mappedPreview = await post("import/preview", { input: exported, mode: "merge", workspaceMap: { "ws-remote": "ws-local" } });
  assert.deepEqual(mappedPreview.body.preview.missingWorkspaces, []);
  assert.deepEqual(mappedPreview.body.preview.workspaces, [{ id: "ws-local", count: 1 }]);

  const applied = await post("import/apply", { input: exported, mode: "merge", workspaceMap: { "ws-remote": "ws-local" } });
  assert.equal(applied.status, 200);
  assert.equal(store.snapshot.tasks.find((task) => task.id === taskId).workspaceId, "ws-local");
});

test("workspace.reassign moves every task from an unknown workspace, bumps versions, clears stale paths and records history", async (t) => {
  const { store, service } = await makeService(t);
  const a = (await service.dispatch("task.create", { title: "A", workspaceId: "ws-old", status: "todo" })).data;
  const b = (await service.dispatch("task.create", { title: "B", workspaceId: "ws-old", status: "todo" })).data;
  const c = (await service.dispatch("task.create", { title: "C", workspaceId: "ws-keep", status: "todo" })).data;
  await store.mutate("tag-old", (draft) => {
    for (const task of draft.tasks) if (task.workspaceId === "ws-old") { task.workspacePath = "/old/path"; task.workspaceTitle = "Old"; }
  });
  const result = await service.dispatch("workspace.reassign", { from: "ws-old", to: "ws-new" });
  assert.equal(result.data.moved, 2);
  const afterA = store.snapshot.tasks.find((task) => task.id === a.id);
  const afterB = store.snapshot.tasks.find((task) => task.id === b.id);
  const afterC = store.snapshot.tasks.find((task) => task.id === c.id);
  assert.equal(afterA.workspaceId, "ws-new");
  assert.equal(afterB.workspaceId, "ws-new");
  assert.equal(afterA.version, a.version + 1);
  assert.equal(afterA.workspacePath, undefined);
  assert.equal(afterA.workspaceTitle, undefined);
  assert.equal(afterA.history.at(-1).kind, "workspace_reassigned");
  assert.equal(afterA.history.at(-1).from, "ws-old");
  assert.equal(afterA.history.at(-1).to, "ws-new");
  assert.equal(afterC.workspaceId, "ws-keep");
  await assert.rejects(() => service.dispatch("workspace.reassign", { from: "ws-new", to: "ws-new" }), /相同|same/);
  await assert.rejects(() => service.dispatch("workspace.reassign", { from: "", to: "ws-new" }), /from/);
  await assert.rejects(() => service.dispatch("workspace.reassign", { from: "ws-new", to: "ws-new2" }, { actorKind: "agent" }), /用户|user|forbidden/);
  // A live run in the source workspace must be stopped before moving it.
  await service.dispatch("task.move", { id: a.id, ifVersion: afterA.version, to: "in_progress" });
  await store.mutate("running", (draft) => {
    const task = draft.tasks.find((row) => row.id === a.id);
    task.executions = [{ id: "run-1", outcome: "running" }];
  });
  await assert.rejects(() => service.dispatch("workspace.reassign", { from: "ws-new", to: "ws-other" }), /停止|运行/);
});

test("workspace.create delegates to the host workspace creator and validates input", async (t) => {
  const { service } = await makeService(t);
  await assert.rejects(() => service.dispatch("workspace.create", { path: "/tmp/proj" }), /not-configured|无法创建/);
  const calls = [];
  service.workspaceCreator = async (input) => { calls.push(input); return { id: "ws-created-1", title: input.title || "proj", path: input.path }; };
  const result = await service.dispatch("workspace.create", { path: "/tmp/proj", title: "新项目" });
  assert.deepEqual(result.data.workspace, { id: "ws-created-1", title: "新项目", path: "/tmp/proj" });
  assert.deepEqual(calls, [{ path: "/tmp/proj", title: "新项目" }]);
  await service.dispatch("workspace.create", { path: "/tmp/proj2" });
  assert.deepEqual(calls[1], { path: "/tmp/proj2" });
  await assert.rejects(() => service.dispatch("workspace.create", { path: "" }), /path/);
  await assert.rejects(() => service.dispatch("workspace.create", { path: "/tmp/x" }, { actorKind: "agent" }), /用户|user|forbidden/);
});


test("workspace.remove soft-deletes every active task in a workspace, blocks live runs and drops its progress policy", async (t) => {
  const { store, service } = await makeService(t);
  const a = (await service.dispatch("task.create", { title: "A", workspaceId: "ws-gone", status: "todo" })).data;
  const b = (await service.dispatch("task.create", { title: "B", workspaceId: "ws-gone", status: "todo" })).data;
  const c = (await service.dispatch("task.create", { title: "C", workspaceId: "ws-keep", status: "todo" })).data;
  const goneTrashed = (await service.dispatch("task.create", { title: "Already trashed", workspaceId: "ws-gone", status: "todo" })).data;
  await service.dispatch("task.delete", { id: goneTrashed.id, ifVersion: goneTrashed.version });
  await store.mutate("policies", (draft) => {
    draft.settings = { ...(draft.settings ?? {}), progressPolicies: { "ws-gone": "serial", "ws-keep": "parallel" } };
  });
  const result = await service.dispatch("workspace.remove", { workspaceId: "ws-gone" });
  assert.deepEqual(result.data, { workspaceId: "ws-gone", removed: 2 });
  const afterA = store.snapshot.tasks.find((task) => task.id === a.id);
  const afterB = store.snapshot.tasks.find((task) => task.id === b.id);
  const afterC = store.snapshot.tasks.find((task) => task.id === c.id);
  assert.ok(typeof afterA.trashedAt === "number");
  assert.ok(typeof afterB.trashedAt === "number");
  assert.equal(afterA.version, a.version + 1);
  assert.deepEqual(afterA.updatedBy, { kind: "user" });
  assert.equal(afterC.trashedAt, undefined);
  assert.deepEqual(store.snapshot.settings.progressPolicies, { "ws-keep": "parallel" });
  assert.ok(store.snapshot.settings.dismissedWorkspaces.includes("ws-gone"));
  const record = store.snapshot.settings.dismissedWorkspaceRecords.find((row) => row.workspaceId === "ws-gone");
  assert.equal(record.removedTasks, 2);
  assert.deepEqual([...record.taskIds].sort(), [a.id, b.id].sort());

  await assert.rejects(() => service.dispatch("workspace.remove", { workspaceId: "" }), /workspaceId/);
  await assert.rejects(() => service.dispatch("workspace.remove", { workspaceId: "ws-keep" }, { actorKind: "agent" }), /用户|user|forbidden/);
  await service.dispatch("task.move", { id: c.id, ifVersion: afterC.version, to: "in_progress" });
  await store.mutate("running-remove", (draft) => {
    draft.tasks.find((task) => task.id === c.id).executions = [{ id: "run-remove", outcome: "running" }];
  });
  await assert.rejects(() => service.dispatch("workspace.remove", { workspaceId: "ws-keep" }), /停止|运行/);
  assert.equal(store.snapshot.tasks.find((task) => task.id === c.id).trashedAt, undefined);
});


test("workspace.remove dismisses a missing workspace even when all its tasks are already trashed", async (t) => {
  const { store, service } = await makeService(t);
  const ghost = (await service.dispatch("task.create", { title: "Ghost", workspaceId: "ws-ghost", status: "todo" })).data;
  await service.dispatch("task.delete", { id: ghost.id, ifVersion: ghost.version });
  const result = await service.dispatch("workspace.remove", { workspaceId: "ws-ghost" });
  assert.deepEqual(result.data, { workspaceId: "ws-ghost", removed: 0 });
  const row = store.snapshot.tasks.find((task) => task.id === ghost.id);
  assert.ok(typeof row.trashedAt === "number");
  assert.ok(store.snapshot.settings.dismissedWorkspaces.includes("ws-ghost"));
  // Repeating the removal is idempotent and does not duplicate the dismissal.
  await service.dispatch("workspace.remove", { workspaceId: "ws-ghost" });
  assert.equal(store.snapshot.settings.dismissedWorkspaces.filter((id) => id === "ws-ghost").length, 1);
});


test("workspace.restore undoes a project removal, restoring only the tasks trashed by that removal", async (t) => {
  const { store, service } = await makeService(t);
  const a = (await service.dispatch("task.create", { title: "A", workspaceId: "ws-r", status: "todo" })).data;
  const b = (await service.dispatch("task.create", { title: "B", workspaceId: "ws-r", status: "todo" })).data;
  await store.mutate("names", (draft) => {
    for (const task of draft.tasks) { task.workspaceTitle = "Removed project"; task.workspacePath = "/removed"; }
  });
  await service.dispatch("workspace.remove", { workspaceId: "ws-r" });
  const record = store.snapshot.settings.dismissedWorkspaceRecords.find((row) => row.workspaceId === "ws-r");
  assert.equal(record.title, "Removed project");
  assert.equal(record.path, "/removed");
  assert.ok(typeof record.removedAt === "number");
  const restored = await service.dispatch("workspace.restore", { workspaceId: "ws-r" });
  assert.deepEqual(restored.data, { workspaceId: "ws-r", restored: true });
  for (const [task, before] of [[a, a], [b, b]]) {
    const after = store.snapshot.tasks.find((row) => row.id === task.id);
    assert.equal(after.trashedAt, undefined);
    assert.equal(after.version, before.version + 2);
  }
  assert.deepEqual(store.snapshot.settings.dismissedWorkspaces, []);
  assert.deepEqual(store.snapshot.settings.dismissedWorkspaceRecords, []);
  await assert.rejects(() => service.dispatch("workspace.restore", { workspaceId: "ws-r" }, { actorKind: "agent" }), /用户|user|forbidden/);
  await assert.rejects(() => service.dispatch("workspace.restore", {}), /workspaceId/);

  // Tasks already in the recycle bin before the project removal stay there.
  const ghost = (await service.dispatch("task.create", { title: "Ghost", workspaceId: "ws-g2", status: "todo" })).data;
  await service.dispatch("task.delete", { id: ghost.id, ifVersion: ghost.version });
  await service.dispatch("workspace.remove", { workspaceId: "ws-g2" });
  await service.dispatch("workspace.restore", { workspaceId: "ws-g2" });
  assert.ok(typeof store.snapshot.tasks.find((row) => row.id === ghost.id).trashedAt === "number");
});
