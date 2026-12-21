import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";

import { LedgerStore } from "../lib/host/ledger-store.js";
import { TaskCenterService } from "../lib/host/task-center.js";
import { createTaskCenterRoutes } from "../lib/host/task-center-http.js";

function testConnection() {
  return {
    admit(req) {
      return req.headers["x-test-admit"] === "owner"
        ? { peer: { principal: { kind: "owner" } } }
        : { rejection: 403 };
    },
  };
}

function peerFromHeader(req) {
  const value = req.headers["x-test-peer"];
  if (value === "owner") return { principal: { kind: "owner" } };
  if (value === "non-owner") return { principal: { kind: "other" } };
  if (value === "malformed") return {};
  if (value === "aborted") return { principal: { kind: "owner" }, signal: AbortSignal.abort() };
  return undefined;
}

async function makeService(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "task-center-api-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const store = new LedgerStore({ filePath: path.join(home, "dsh-kanban-master.json") });
  const service = new TaskCenterService({ store });
  await service.init();
  return { home, store, service };
}

async function startServer(t, service, options = {}) {
  const routes = createTaskCenterRoutes({ service, connection: testConnection(), ...options });
  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url ?? "/", "http://localhost").pathname;
    const route = routes.find((candidate) => pathname === candidate.prefix || pathname.startsWith(candidate.prefix + "/"));
    if (route === undefined) { res.writeHead(404); res.end(); return; }
    void route.handler(req, res, peerFromHeader(req)).catch(() => { try { res.writeHead(500); res.end(); } catch { /* closed */ } });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => { server.closeAllConnections?.(); await new Promise((resolve) => server.close(resolve)); });
  const address = server.address();
  return `http://127.0.0.1:${address.port}`;
}

const owner = { "x-test-peer": "owner", "content-type": "application/json" };
const command = (base, op, payload, headers = owner) => fetch(base + "/kanban-master/api/command", {
  method: "POST", headers, body: JSON.stringify({ op, payload }),
});

test("all three prefixes are owner-only and a supplied peer never falls back to connection.admit", async (t) => {
  const { service } = await makeService(t);
  const base = await startServer(t, service);

  for (const pathname of ["/kanban-master/api/health", "/super-kanban/api/state", "/dsh-taskboard/state"]) {
    const denied = await fetch(base + pathname);
    assert.equal(denied.status, 403, pathname);
    assert.equal((await denied.json()).error, "unauthorized");
  }
  const deniedCommand = await fetch(base + "/kanban-master/api/command", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op: "task.create", payload: { title: "x" } }),
  });
  assert.equal(deniedCommand.status, 403);
  assert.equal((await service.ready()).tasks.length, 0, "unauthorized writes must not mutate");

  const fallbackOwner = await fetch(base + "/kanban-master/api/health", { headers: { "x-test-admit": "owner" } });
  assert.equal(fallbackOwner.status, 200, "legacy connection.admit fallback works for the owner");

  for (const peer of ["non-owner", "malformed"]) {
    const denied = await fetch(base + "/kanban-master/api/health", { headers: { "x-test-peer": peer, "x-test-admit": "owner" } });
    assert.equal(denied.status, 403, `${peer} cannot use the owner fallback`);
  }
  const aborted = await fetch(base + "/kanban-master/api/health", { headers: { "x-test-peer": "aborted", "x-test-admit": "owner" } });
  assert.equal(aborted.status, 401);
});

test("query and command endpoints create, update, move and reject stale versions", async (t) => {
  const { service } = await makeService(t);
  const base = await startServer(t, service);

  const health = await (await fetch(base + "/kanban-master/api/health", { headers: owner })).json();
  assert.deepEqual(health, { ok: true, revision: 0 });

  const created = await (await command(base, "task.create", { title: "API task", priority: "P1" })).json();
  assert.equal(created.ok, true);
  assert.equal(created.revision, 1);
  const id = created.data.id;
  assert.equal(created.data.status, "backlog");
  assert.equal(created.data.version, 1);
  assert.equal(created.data.priority, "P1");

  const state = await (await fetch(base + "/kanban-master/api/state", { headers: owner })).json();
  assert.equal(state.revision, 1);
  assert.equal(state.ledger.tasks[0].id, id);

  const listed = await (await fetch(base + "/kanban-master/api/tasks?status=backlog", { headers: owner })).json();
  assert.equal(listed.tasks.length, 1);
  const empty = await (await fetch(base + "/kanban-master/api/tasks?status=done", { headers: owner })).json();
  assert.equal(empty.tasks.length, 0);
  const byId = await (await fetch(base + `/kanban-master/api/tasks/${id}`, { headers: owner })).json();
  assert.equal(byId.task.title, "API task");
  assert.equal((await fetch(base + "/kanban-master/api/tasks/nope", { headers: owner })).status, 404);

  const updated = await (await command(base, "task.update", { id, ifVersion: 1, patch: { title: "Renamed", tags: ["x"] } })).json();
  assert.equal(updated.revision, 2);
  assert.equal(updated.data.version, 2);
  assert.equal(updated.data.title, "Renamed");
  const stale = await command(base, "task.update", { id, ifVersion: 1, patch: { title: "Stale" } });
  assert.equal(stale.status, 409);
  assert.equal((await stale.json()).error, "revision-conflict");
  assert.equal((await service.ready()).tasks[0].title, "Renamed");

  const movedTodo = await (await command(base, "task.move", { id, ifVersion: 2, to: "todo" })).json();
  assert.equal(movedTodo.data.status, "todo");
  assert.equal(movedTodo.revision, 3);
  const moved = await (await command(base, "task.move", { id, ifVersion: 3, to: "in_progress" })).json();
  assert.equal(moved.data.status, "in_progress");
  assert.equal(moved.revision, 4);
  const invalid = await command(base, "task.move", { id, ifVersion: 4, to: "backlog" });
  assert.equal(invalid.status, 409);
  assert.equal((await invalid.json()).error, "invalid-transition");

  const commented = await (await command(base, "task.comment_add", { id, ifVersion: 4, body: "hello" })).json();
  assert.equal(commented.data.comments.length, 1);
  assert.equal(commented.data.comments[0].body, "hello");

  const claimTask = await (await command(base, "task.create", { title: "Claimable", status: "todo" })).json();
  const claimed = await (await command(base, "task.claim", {
    id: claimTask.data.id, ifVersion: 1, workspaceId: "inbox", sessionId: "session-api",
  })).json();
  assert.equal(claimed.data.status, "in_progress");
  assert.equal(claimed.data.claimedBy, "session-api");

  const malformed = await fetch(base + "/kanban-master/api/command", { method: "POST", headers: owner, body: "{" });
  assert.equal(malformed.status, 400);
  const unknown = await command(base, "does.not.exist", {});
  assert.equal(unknown.status, 400);
  assert.equal((await unknown.json()).error, "unknown-command");
});

test("legacy prefixes serve read-only state and refuse writes with a clear error", async (t) => {
  const { service } = await makeService(t);
  await service.dispatch("task.create", { title: "Legacy view" });
  const base = await startServer(t, service);

  const sk = await fetch(base + "/super-kanban/api/state", { headers: owner });
  assert.equal(sk.status, 200);
  assert.equal(sk.headers.get("x-task-center-compat"), "read-only");
  const skBody = await sk.json();
  assert.equal(skBody.ok, true);
  assert.equal(skBody.compatibility.mode, "read-only");
  assert.equal(skBody.tasks.length, 1);
  assert.equal(skBody.tasks[0].title, "Legacy view");

  const tb = await fetch(base + "/dsh-taskboard/state", { headers: owner });
  assert.equal(tb.status, 200);
  const tbBody = await tb.json();
  assert.equal(tbBody.schemaVersion, 1);
  assert.equal(tbBody.compatibility.mode, "read-only");
  assert.equal(tbBody.tasks[0].title, "Legacy view");
  assert.equal(tbBody.tasks[0].urgency, "normal");

  const write = await fetch(base + "/dsh-taskboard/state", { method: "POST", headers: owner, body: "{}" });
  assert.equal(write.status, 405);
  assert.equal((await write.json()).error, "read-only-compat");
  assert.equal((await fetch(base + "/dsh-taskboard/unknown", { headers: owner })).status, 404);
});

async function openSse(base, headers) {
  const controller = new AbortController();
  const response = await fetch(base + "/kanban-master/api/events", { headers: { ...headers, accept: "text/event-stream" }, signal: controller.signal });
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const pending = [];
  while (pending.length === 0) {
    const { value, done } = await Promise.race([
      reader.read(),
      new Promise((_, reject) => setTimeout(() => reject(new Error("SSE read timeout")), 2000)),
    ]);
    if (done) throw new Error("SSE ended before the first event");
    buffer += decoder.decode(value, { stream: true });
    let index;
    while ((index = buffer.indexOf("\n\n")) >= 0) {
      const block = buffer.slice(0, index);
      buffer = buffer.slice(index + 2);
      let event = "message", id = null, data = "";
      for (const line of block.split("\n")) {
        if (line.startsWith("event: ")) event = line.slice(7);
        else if (line.startsWith("id: ")) id = Number(line.slice(4));
        else if (line.startsWith("data: ")) data += line.slice(6);
      }
      pending.push({ event, id, data: data.length ? JSON.parse(data) : undefined });
    }
  }
  const next = async () => {
    while (pending.length === 0) {
      const { value, done } = await Promise.race([
        reader.read(),
        new Promise((_, reject) => setTimeout(() => reject(new Error("SSE read timeout")), 2000)),
      ]);
      if (done) throw new Error("SSE ended before the next event");
      buffer += decoder.decode(value, { stream: true });
      let index;
      while ((index = buffer.indexOf("\n\n")) >= 0) {
        const block = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        let event = "message", id = null, data = "";
        for (const line of block.split("\n")) {
          if (line.startsWith("event: ")) event = line.slice(7);
          else if (line.startsWith("id: ")) id = Number(line.slice(4));
          else if (line.startsWith("data: ")) data += line.slice(6);
        }
        pending.push({ event, id, data: data.length ? JSON.parse(data) : undefined });
      }
    }
    return pending.shift();
  };
  const close = async () => { controller.abort(); await reader.cancel().catch(() => {}); };
  return { response, next, close, controller };
}

test("SSE is revisioned, reconnect with the same cursor is idempotent, and an old cursor resyncs once", async (t) => {
  const { service } = await makeService(t);
  const base = await startServer(t, service);

  const stream = await openSse(base, { ...owner, "x-test-peer": "owner" });
  assert.equal(stream.response.status, 200);
  assert.match(stream.response.headers.get("content-type"), /text\/event-stream/);
  const hello = await stream.next();
  assert.equal(hello.event, "hello");
  assert.equal(hello.data.revision, 0);
  const snapshot = await stream.next();
  assert.equal(snapshot.event, "snapshot");
  assert.equal(snapshot.id, 0);
  assert.equal(snapshot.data.resync, false);

  const create1 = await command(base, "task.create", { title: "one" });
  assert.equal(create1.status, 200);
  const change = await stream.next();
  assert.equal(change.event, "change");
  assert.equal(change.id, 1);
  assert.equal(change.data.revision, 1);
  await stream.close();

  // Reconnect at the current revision: hello only, no duplicate snapshot.
  const same = await openSse(base, { ...owner, "x-test-peer": "owner", "last-event-id": "1" });
  const sameHello = await same.next();
  assert.equal(sameHello.event, "hello");
  assert.equal(sameHello.data.revision, 1);
  const create2 = await command(base, "task.create", { title: "two" });
  assert.equal(create2.status, 200);
  const secondChange = await same.next();
  assert.equal(secondChange.event, "change", "the first post-hello event must be the new change, not a duplicate snapshot");
  assert.equal(secondChange.id, 2);
  await same.close();

  // An old cursor gets exactly one current-revision snapshot and its id.
  const stale = await openSse(base, { ...owner, "x-test-peer": "owner", "last-event-id": "0" });
  await stale.next(); // hello
  const resync = await stale.next();
  assert.equal(resync.event, "snapshot");
  assert.equal(resync.id, 2);
  assert.equal(resync.data.resync, true);
  await stale.close();
});

test("the host entry registers auth:required prefixes, taskCenter service, ten tools and the protocol text", async (t) => {
  const previous = process.env.DSH_HOME;
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "task-center-entry-"));
  process.env.DSH_HOME = home;
  t.after(() => {
    if (previous === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = previous;
    fs.rmSync(home, { recursive: true, force: true });
  });
  const mod = await import("../lib/index.js");
  const registrations = [];
  const provided = [];
  const registeredTools = [];
  const sections = [];
  let service;
  mod.apply({
    logger: { info() {}, warn() {} },
    provide: (name, value) => { provided.push(name); service = value; },
    effect: (callback) => { callback(); },
    inject: (deps, callback) => {
      if (deps[0] === "connection") {
        assert.deepEqual(deps, ["connection", "webServer"]);
        callback({
          connection: testConnection(),
          webServer: { register: (options) => { registrations.push(options); return () => {}; } },
          effect: (inner) => { inner(); },
        });
      } else if (deps[0] === "workspaceRegistry") {
        callback({ workspaceRegistry: undefined });
      } else if (deps[0] === "agentDefaultModel") {
        callback({ agentDefaultModel: undefined });
      } else if (deps[0] === "agents") {
        callback({ effect: (inner) => { inner(); } }); // no agents: engine stays unwired (graceful)
      } else {
        assert.deepEqual(deps, ["tools", "systemPrompt"]);
        callback({
          tools: { register: (tool) => { registeredTools.push(tool); return () => {}; } },
          systemPrompt: { section: (options) => { sections.push(options); return () => {}; } },
          effect: (inner) => { inner(); },
        });
      }
    },
  });
  assert.deepEqual(provided, ["taskCenter"]);
  assert.equal(typeof service.dispatch, "function");
  assert.equal(typeof service.subscribe, "function");
  assert.deepEqual(registrations.map((entry) => entry.path), ["/kanban-master/api"], "host wiring must not claim legacy prefixes owned by coexisting plugins");
  assert.ok(registrations.every((entry) => entry.auth === "required" && entry.kind === "prefix" && typeof entry.handler === "function"));
  assert.equal(registeredTools.length, 10);
  assert.deepEqual(registeredTools.map((tool) => tool.name).sort(), [
    "kanban_comment_add", "kanban_comments", "kanban_create", "kanban_delete",
    "kanban_execution_report", "kanban_get", "kanban_list", "kanban_move",
    "kanban_update", "kanban_checklist",
  ].sort());
  assert.ok(registeredTools.every((tool) => !tool.name.startsWith("taskboard_")), "dsh-taskboard owns taskboard_* names");
  assert.equal(sections.length, 1);
  assert.equal(sections[0].name, "plugin:dsh-kanban-master");
  assert.match(sections[0].text, /先读后动/);
  assert.match(sections[0].text, /kanban_list/);
  assert.match(sections[0].text, /done/);
  assert.doesNotThrow(() => mod.apply({}));
});

test("GET state exposes the live DSH workspace list supplied by the plugin wiring", async (t) => {
  const { service } = await makeService(t);
  const base = await startServer(t, service, { workspaces: () => [{ id: "ws-1", title: "DeepSeek Project", path: "/Users/demo/project" }, { id: "ws-2", path: "/tmp/other" }] });
  const response = await fetch(base + "/kanban-master/api/state", { headers: owner });
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.deepEqual(payload.workspaces, [{ id: "ws-1", title: "DeepSeek Project", path: "/Users/demo/project" }, { id: "ws-2", path: "/tmp/other" }]);
  const list = await (await fetch(base + "/kanban-master/api/workspaces", { headers: owner })).json();
  assert.equal(list.workspaces.length, 2);
});

test("import preview/apply round-trip Kanban Master JSON and reject other formats without writes", async (t) => {
  const { service } = await makeService(t);
  const base = await startServer(t, service);
  const created = await (await command(base, "task.create", { title: "Export me", status: "backlog" })).json();
  const jsonExport = await fetch(base + "/kanban-master/api/export?format=json", { headers: owner });
  assert.equal(jsonExport.status, 200);
  assert.match(jsonExport.headers.get("content-disposition") ?? "", /attachment.*\.json/);
  const envelope = await jsonExport.json();
  assert.equal(envelope.format, "dsh-kanban-master/export@1"); assert.equal(envelope.ledger.tasks.length, 1);
  const csv = await (await fetch(base + "/kanban-master/api/export?format=csv", { headers: owner })).text();
  assert.match(csv, /id,title,status/); assert.match(csv, /Export me/);

  const post = (action, input, mode) => fetch(`${base}/kanban-master/api/import/${action}`, {
    method: "POST", headers: owner, body: JSON.stringify({ input, mode }),
  });
  const before = structuredClone(service.snapshot());
  for (const foreign of [
    JSON.stringify({ schemaVersion: 1, revision: 3, tasks: [] }),
    { version: 2, tasks: [] },
    { ...envelope.ledger, format: "other-board/export@1" },
    csv,
  ]) {
    const { preview } = await (await post("preview", foreign, "replace")).json();
    assert.equal(preview.ok, false);
    assert.equal((await post("apply", foreign, "replace")).status, 400);
    assert.deepEqual(service.snapshot(), before);
  }
  const raw = await (await post("preview", envelope.ledger, "merge")).json();
  assert.deepEqual(raw.preview.unchanged, [created.data.id]);
  envelope.ledger.tasks[0].id = "t-imported";
  const input = JSON.stringify(envelope);
  const { preview } = await (await post("preview", input, "merge")).json();
  assert.equal(preview.ok, true);
  assert.deepEqual(preview.added, ["t-imported"]);
  const apply = await post("apply", input, "merge");
  assert.equal(apply.status, 200);
  const after = await (await fetch(base + "/kanban-master/api/state", { headers: owner })).json();
  assert.equal(after.ledger.tasks.some((task) => task.id === "t-imported"), true);
  assert.equal(after.ledger.tasks.some((task) => task.id === created.data.id), true, "merge preserves existing task");
});

test("checklist and comment can defer the version bump until an explicit empty update", async (t) => {
  const { service } = await makeService(t);
  const created = await service.dispatch("task.create", { title: "Defer version", checklist: ["one"] });
  const id = created.data.id;
  const checked = await service.dispatch("task.checklist", { id, ifVersion: 1, action: "check", itemId: created.data.checklist[0].id, bumpVersion: false });
  assert.equal(checked.data.version, 1);
  assert.equal(checked.data.checklist[0].checked, true);
  const commented = await service.dispatch("task.comment_add", { id, ifVersion: 1, body: "note", bumpVersion: false });
  assert.equal(commented.data.version, 1);
  assert.equal(commented.data.comments.length, 1);
  const committed = await service.dispatch("task.update", { id, ifVersion: 1, patch: {} });
  assert.equal(committed.data.version, 2);
  const defaultBump = await service.dispatch("task.comment_add", { id, ifVersion: 2, body: "second" });
  assert.equal(defaultBump.data.version, 3);
});
