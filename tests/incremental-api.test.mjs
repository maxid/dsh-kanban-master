import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import http from "node:http";

import { SqliteLedgerStore } from "../lib/host/sqlite-ledger-store.js";
import { LedgerStore } from "../lib/host/ledger-store.js";
import { TaskCenterService } from "../lib/host/task-center.js";
import { createTaskCenterRoutes } from "../lib/host/task-center-http.js";

const owner = { "x-test-peer": "owner", "content-type": "application/json" };

async function startFixture(t, kind = "sqlite") {
  const home = await fsp.mkdtemp(path.join(os.tmpdir(), "kanban-incremental-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const store = kind === "sqlite"
    ? new SqliteLedgerStore({ filePath: path.join(home, "ledger.sqlite"), now: () => 1798000000000 })
    : new LedgerStore({ filePath: path.join(home, "ledger.json") });
  const service = new TaskCenterService({ store, now: () => 1798000000000 });
  await service.init();
  const routes = createTaskCenterRoutes({ service });
  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url ?? "/", "http://localhost").pathname;
    const route = routes.find((candidate) => pathname === candidate.prefix || pathname.startsWith(candidate.prefix + "/"));
    if (route === undefined) { res.writeHead(404); res.end(); return; }
    const peer = req.headers["x-test-peer"] === "owner" ? { principal: { kind: "owner" } } : undefined;
    void route.handler(req, res, peer).catch(() => { try { res.writeHead(500); res.end("{}"); } catch { /* closed */ } });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => { server.closeAllConnections?.(); await new Promise((resolve) => server.close(resolve)); });
  t.after(() => store.close?.());
  return { store, service, base: `http://127.0.0.1:${server.address().port}` };
}

async function command(base, op, payload = {}) {
  const response = await fetch(base + "/kanban-master/api/command", {
    method: "POST", headers: owner, body: JSON.stringify({ op, payload }),
  });
  return { status: response.status, body: await response.json() };
}

async function getJson(base, pathname) {
  const response = await fetch(base + pathname, { headers: owner });
  return { status: response.status, body: await response.json() };
}

test("task list supports cursor pagination while keeping the legacy list response", async (t) => {
  const { base } = await startFixture(t, "sqlite");
  const create = async (title) => (await command(base, "task.create", { title, status: "todo", workspaceId: "ws-p" })).body.data;
  await create("One");
  await create("Two");
  await create("Three");

  const legacy = await getJson(base, "/kanban-master/api/tasks?workspaceId=ws-p");
  assert.equal(legacy.status, 200);
  assert.equal(legacy.body.tasks.length, 3);
  assert.equal(legacy.body.revision, 3);

  const page1 = await getJson(base, "/kanban-master/api/tasks?workspaceId=ws-p&limit=2");
  assert.equal(page1.status, 200);
  assert.deepEqual(page1.body.tasks.map((task) => task.title), ["One", "Two"]);
  assert.equal(page1.body.total, 3);
  assert.equal(typeof page1.body.nextCursor, "string");

  const page2 = await getJson(base, `/kanban-master/api/tasks?workspaceId=ws-p&limit=2&cursor=${encodeURIComponent(page1.body.nextCursor)}`);
  assert.equal(page2.status, 200);
  assert.deepEqual(page2.body.tasks.map((task) => task.title), ["Three"]);
  assert.equal(page2.body.total, 3);
  assert.equal(page2.body.nextCursor, null);

  assert.equal((await getJson(base, "/kanban-master/api/tasks?limit=0")).status, 400);
  assert.equal((await getJson(base, "/kanban-master/api/tasks?limit=9999")).status, 400);
  assert.equal((await getJson(base, "/kanban-master/api/tasks?cursor=not-a-cursor")).status, 400);
});

test("changes endpoint returns net task deltas, deletions, resync, and handles revisions", async (t) => {
  const { base, store } = await startFixture(t, "sqlite");
  const first = (await command(base, "task.create", { title: "Alpha", status: "todo", workspaceId: "ws-c" })).body;
  const second = (await command(base, "task.create", { title: "Beta", status: "todo", workspaceId: "ws-c" })).body;
  const third = (await command(base, "task.create", { title: "Gamma", status: "todo", workspaceId: "ws-c" })).body;
  assert.equal(third.revision, 3);

  const initial = await getJson(base, "/kanban-master/api/changes?since=0");
  assert.equal(initial.status, 200);
  assert.equal(initial.body.resync, false);
  assert.equal(initial.body.revision, 3);
  assert.deepEqual(initial.body.tasks.map((task) => task.title).sort(), ["Alpha", "Beta", "Gamma"]);
  assert.deepEqual(initial.body.deleted, []);
  assert.ok(Array.isArray(initial.body.dependencyBlocks));

  const updated = await command(base, "task.update", { id: first.data.id, ifVersion: 1, patch: { title: "Alpha 2" } });
  assert.equal(updated.body.revision, 4);
  const delta = await getJson(base, "/kanban-master/api/changes?since=3");
  assert.equal(delta.body.resync, false);
  assert.equal(delta.body.revision, 4);
  assert.deepEqual(delta.body.tasks.map((task) => [task.id, task.title]), [[first.data.id, "Alpha 2"]]);
  assert.deepEqual(delta.body.deleted, []);

  const removed = await command(base, "task.delete", { id: second.data.id, ifVersion: 1 });
  assert.equal(removed.body.revision, 5);
  const softDeleted = await getJson(base, "/kanban-master/api/changes?since=4");
  assert.equal(softDeleted.body.resync, false);
  assert.deepEqual(softDeleted.body.tasks.map((task) => task.id), [second.data.id]);
  assert.ok(softDeleted.body.tasks[0].trashedAt);
  assert.deepEqual(softDeleted.body.deleted, []);

  await store.mutate("hard delete", (draft) => {
    draft.tasks = draft.tasks.filter((task) => task.id !== third.data.id);
  });
  const deletion = await getJson(base, "/kanban-master/api/changes?since=5");
  assert.equal(deletion.body.resync, false);
  assert.deepEqual(deletion.body.tasks, []);
  assert.deepEqual(deletion.body.deleted, [third.data.id]);

  const noop = await getJson(base, "/kanban-master/api/changes?since=6");
  assert.equal(noop.body.resync, false);
  assert.deepEqual(noop.body.tasks, []);
  assert.deepEqual(noop.body.deleted, []);

  const settings = await command(base, "settings.update", { patch: { locale: "en" } });
  assert.equal(settings.body.revision, 7);
  const resync = await getJson(base, "/kanban-master/api/changes?since=6");
  assert.equal(resync.body.resync, true);
  assert.equal(resync.body.revision, 7);

  const future = await getJson(base, "/kanban-master/api/changes?since=999");
  assert.equal(future.body.resync, true);
  assert.equal((await getJson(base, "/kanban-master/api/changes?since=abc")).status, 400);
  assert.equal((await getJson(base, "/kanban-master/api/changes?since=-1")).status, 400);
});

test("JSON compatibility store also provides incremental changes", async (t) => {
  const { base } = await startFixture(t, "json");
  const created = (await command(base, "task.create", { title: "Legacy JSON task", status: "todo" })).body;
  assert.equal(created.revision, 1);
  const initial = await getJson(base, "/kanban-master/api/changes?since=0");
  assert.equal(initial.body.resync, false);
  assert.equal(initial.body.tasks[0].title, "Legacy JSON task");
  const updated = await command(base, "task.update", { id: created.data.id, ifVersion: 1, patch: { title: "Changed" } });
  const delta = await getJson(base, "/kanban-master/api/changes?since=1");
  assert.equal(delta.body.resync, false);
  assert.equal(delta.body.revision, updated.body.revision);
  assert.equal(delta.body.tasks[0].title, "Changed");
});
