import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { zstdCompressSync } from "node:zlib";

import { LedgerStore } from "../lib/host/ledger-store.js";
import { TaskCenterService } from "../lib/host/task-center.js";
import {
  createObservationRunner,
  discoverSessionSources,
  readLegacyTaskboardExecutionSessions,
  redactSecrets,
  runObservationScan,
} from "../lib/host/observation.js";

const NOW = 1_793_694_000_000;
const TIME = 1_793_694_000_000;

function makeHome(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "kanban-observation-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  fs.mkdirSync(path.join(home, "storages"), { recursive: true });
  return home;
}

function writeRegistry(home, sessionIds) {
  fs.writeFileSync(path.join(home, "storages", "workspace.json"), JSON.stringify({
    tables: { workspaces: { "ws-a": { path: "/proj/a", title: "A", sessionIds } } },
    global: { workspaceIds: ["ws-a"] },
  }));
}

function eventsFor({ id, title, messages = [], todos = [], cwd = "/proj/a" }) {
  const events = [{ type: "session", seq: 1, time: TIME, data: { id, cwd, createdAt: TIME, version: 4, isSeeded: false } }];
  let seq = 2;
  if (title) events.push({ type: "session/title", seq: seq++, time: TIME + seq, data: { title } });
  for (const message of messages) events.push({ type: "user/message", seq: seq++, time: TIME + seq, data: { content: [{ type: "text", text: message }] } });
  if (todos.length) events.push({ type: "todo/write", seq: seq++, time: TIME + seq, data: { todos } });
  events.push({ type: "turn/end", seq: seq++, time: TIME + seq, data: { reason: { kind: "completed" } } });
  return events;
}

function writeV4(home, id, spec) {
  const directory = path.join(home, "sessions", "fixture", id);
  fs.mkdirSync(directory, { recursive: true });
  const file = path.join(directory, "session.v4.jsonl.zstd");
  fs.writeFileSync(file, zstdCompressSync(Buffer.from(eventsFor({ id, ...spec }).map((e) => JSON.stringify(e)).join("\n") + "\n")));
  return file;
}

test("workspace scans scope both model input and incremental cache counts", async (t) => {
  const home = makeHome(t);
  const service = new TaskCenterService({ store: new LedgerStore({ filePath: path.join(home, "ledger.json") }) });
  fs.writeFileSync(path.join(home, "storages", "workspace.json"), JSON.stringify({
    tables: { workspaces: { a: { path: "/proj/a", sessionIds: ["one"] }, b: { path: "/proj/b", sessionIds: ["two"] } } },
  }));
  writeV4(home, "one", { messages: ["Update the frontend"] });
  writeV4(home, "two", { messages: ["Update the backend"] });
  const calls = [];
  service.observationRunner = createObservationRunner(service, { dshHome: home, aiEnabled: true, llm: (session) => { calls.push(session.id); } });
  const scan = async (workspaceId) => (await service.dispatch("observation.scan.start", { workspaceId })).data;
  assert.equal((await scan("b")).created, 1);
  assert.deepEqual(calls, ["two"]);
  assert.equal(service.snapshot().tasks[0].workspaceId, "b");
  assert.equal((await scan("a")).created, 1);
  const cached = await scan("a");
  assert.equal(cached.total, 1);
  assert.equal(cached.skipped, 1);
  assert.deepEqual(calls, ["two", "one"]);
});

function writeSqlite(home, id, spec) {
  const directory = path.join(home, "sessions", ".segments");
  fs.mkdirSync(directory, { recursive: true });
  const file = path.join(directory, "sessions.sqlite");
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA application_id=0x44535043; PRAGMA user_version=3;
    CREATE TABLE IF NOT EXISTS sessions(session_id TEXT PRIMARY KEY, header TEXT, head_segment_id INTEGER, inherited_count INTEGER);
    CREATE TABLE IF NOT EXISTS session_events(session_id TEXT, seq INTEGER, type TEXT, time INTEGER, codec INTEGER, data, surface_op TEXT, source_seqs TEXT, PRIMARY KEY(session_id,seq));`);
  const header = JSON.stringify({ id, cwd: "/proj/a", createdAt: TIME, version: 4, isSeeded: false, delegationDepth: 0 });
  db.prepare("INSERT OR REPLACE INTO sessions VALUES (?, ?, 1, 0)").run(id, header);
  db.prepare("DELETE FROM session_events WHERE session_id=?").run(id);
  const events = eventsFor({ id, ...spec }).filter((event) => event.type !== "session");
  for (const event of events) {
    if (event.type === "user/message") {
      db.prepare("INSERT INTO session_events VALUES (?, ?, ?, ?, 1, ?, NULL, NULL)").run(id, event.seq, event.type, event.time,
        zstdCompressSync(Buffer.from(JSON.stringify(event.data))));
    } else {
      db.prepare("INSERT INTO session_events VALUES (?, ?, ?, ?, 0, ?, NULL, NULL)").run(id, event.seq, event.type, event.time,
        JSON.stringify(event.data));
    }
  }
  db.close();
  return file;
}

async function makeService(home) {
  const store = new LedgerStore({ filePath: path.join(home, "dsh-kanban-master.json") });
  const service = new TaskCenterService({ store, now: () => NOW });
  await service.init();
  return service;
}

test("workspace v3 environments map sessions by recorded id and by main directory", async (t) => {
  const home = makeHome(t);
  fs.writeFileSync(path.join(home, "storages", "workspace.json"), JSON.stringify({
    unit: { name: "workspace", version: 3 },
    global: { workspaceIds: ["ws-v3", "ws-other"] },
    tables: {
      workspaces: {
        "ws-v3": { title: "V3", defaultEnvironmentId: "env-a", sessionIds: ["attached-session"] },
        "ws-other": { title: "Other", defaultEnvironmentId: "env-b", sessionIds: [] },
      },
      environments: {
        "env-a": { resources: [{ kind: "dir", path: "/proj/workspace-v3" }, { kind: "dir", path: "/proj/workspace-v3-extra" }] },
        "env-b": { resources: [{ kind: "dir", path: "/proj/other" }] },
      },
    },
  }));
  writeV4(home, "attached-session", { messages: ["by recorded id"], cwd: "/elsewhere" });
  writeV4(home, "path-session", { messages: ["by main directory"], cwd: "/proj/workspace-v3/subdir" });
  writeV4(home, "other-session", { messages: ["other workspace"], cwd: "/proj/other" });

  const discovered = discoverSessionSources(home);
  assert.equal(discovered.sessions.find((session) => session.id === "attached-session").workspaceId, "ws-v3");
  assert.equal(discovered.sessions.find((session) => session.id === "path-session").workspaceId, "ws-v3");
  assert.equal(discovered.sessions.find((session) => session.id === "other-session").workspaceId, "ws-other");

  const service = await makeService(home);
  const report = await runObservationScan(service, { dshHome: home, now: () => NOW });
  assert.equal(report.created, 3);
  const taskFor = (sessionId) => service.snapshot().tasks.find((task) => task.primarySessionId === sessionId);
  assert.equal(taskFor("attached-session").workspaceId, "ws-v3");
  assert.equal(taskFor("path-session").workspaceId, "ws-v3");
  assert.equal(taskFor("other-session").workspaceId, "ws-other");
});

test("v4 log and SQLite v3 sources both produce tasks; incremental skips unchanged and restart keeps the cache", async (t) => {
  const home = makeHome(t);
  writeRegistry(home, ["sess-v4", "sess-sql"]);
  writeV4(home, "sess-v4", { title: "修复 A 功能", messages: ["请修复 A 功能，并验证。"], todos: [{ content: "运行测试", status: "pending" }] });
  writeSqlite(home, "sess-sql", { title: "整理发布清单", messages: ["整理发布清单"], todos: [{ content: "核对版本", status: "completed" }] });

  const discovered = discoverSessionSources(home);
  assert.equal(discovered.sessions.length, 2);
  assert.deepEqual(discovered.sessions.map((session) => session.source).sort(), ["sqlite", "v4"]);
  assert.ok(discovered.sessions.every((session) => session.workspaceId === "ws-a"));

  const service = await makeService(home);
  const first = await runObservationScan(service, { dshHome: home, now: () => NOW });
  assert.equal(first.state, "done");
  assert.equal(first.total, 2);
  assert.equal(first.created, 2);
  const tasks = service.snapshot().tasks;
  assert.equal(tasks.length, 2);
  assert.ok(tasks.every((task) => task.origin === "session" && task.status === "backlog"));
  assert.equal(tasks.find((task) => task.primarySessionId === "sess-v4").title, "修复 A 功能");
  assert.equal(tasks.find((task) => task.primarySessionId === "sess-sql").title, "整理发布清单");
  assert.equal(tasks.find((task) => task.primarySessionId === "sess-v4").workspaceId, "ws-a");
  const v4Task = tasks.find((task) => task.primarySessionId === "sess-v4");
  assert.equal(v4Task.evidence[0].quote, "请修复 A 功能，并验证。");
  assert.equal(v4Task.sessions[0].id, "sess-v4");
  assert.deepEqual(v4Task.nextSteps, ["运行测试"]);
  assert.equal(service.snapshot().observation.scan.state, "done");

  const second = await runObservationScan(service, { dshHome: home, mode: "incremental", now: () => NOW });
  assert.equal(second.created, 0);
  assert.equal(second.skipped, 2);
  assert.equal(service.snapshot().tasks.length, 2);

  // Append a new user message: only that source signature changes.
  const events = eventsFor({ id: "sess-v4", title: "修复 A 功能", messages: ["请修复 A 功能，并验证。", "补充边界条件检查。"] });
  fs.writeFileSync(path.join(home, "sessions", "fixture", "sess-v4", "session.v4.jsonl.zstd"),
    zstdCompressSync(Buffer.from(events.map((e) => JSON.stringify(e)).join("\n") + "\n")));
  const changed = await runObservationScan(service, { dshHome: home, mode: "incremental", now: () => NOW });
  assert.equal(changed.updated, 1);
  assert.equal(changed.created, 0);
  assert.equal(changed.skipped, 1);
  const updated = service.snapshot().tasks.find((task) => task.primarySessionId === "sess-v4");
  assert.equal(updated.version, 2);
  assert.match(updated.evidence.map((item) => item.quote).join("\n"), /补充边界条件检查/);

  // Restart = new service on the same ledger file: cache survives, no duplicates.
  const restarted = await makeService(home);
  const afterRestart = await runObservationScan(restarted, { dshHome: home, mode: "incremental", now: () => NOW });
  assert.equal(afterRestart.created, 0);
  assert.equal(afterRestart.skipped, 2);
  assert.equal(restarted.snapshot().tasks.length, 2);

  // A previous "running" state is recognized as an interrupted scan on restart.
  await restarted.store.mutate("crash-marker", (draft) => { draft.observation.scan.state = "running"; });
  const recovered = await runObservationScan(restarted, { dshHome: home, mode: "full", now: () => NOW });
  assert.equal(recovered.recovered, true);
  assert.equal(recovered.state, "done");
  assert.equal(restarted.snapshot().tasks.length, 2);

  // Cancel in the middle of an LLM scan: state cancelled and a later scan can finish.
  const abort = new AbortController();
  const cancelled = await runObservationScan(restarted, {
    dshHome: home, mode: "full", aiEnabled: true, maxAiCalls: 10, signal: abort.signal, now: () => NOW,
    llm: async () => { abort.abort(); return { title: "AI should not apply" }; },
  });
  assert.equal(cancelled.state, "cancelled");
  assert.ok(cancelled.processed < cancelled.total, "cancel stops before all sessions");
  const resumed = await runObservationScan(restarted, { dshHome: home, mode: "incremental", now: () => NOW });
  assert.equal(resumed.state, "done");
  assert.equal(restarted.snapshot().tasks.length, 2, "the canceled run did not duplicate tasks");
});

test("auto-create skips sessions with an existing execution task and respects the INT-101 legacy execution ledger", async (t) => {
  const home = makeHome(t);
  writeRegistry(home, ["sess-v4", "sess-sql"]);
  writeV4(home, "sess-v4", { title: "V4 task", messages: ["Do the v4 work"] });
  writeSqlite(home, "sess-sql", { title: "SQL task", messages: ["Do the sql work"] });
  fs.writeFileSync(path.join(home, "dsh-taskboard.json"), JSON.stringify({
    schemaVersion: 1, revision: 1, tasks: [
      { id: "t-tb", title: "TB task", executions: [{ sessionId: "sess-sql" }], claimedBy: "sess-sql" },
    ],
  }));
  assert.deepEqual([...readLegacyTaskboardExecutionSessions(home)], ["sess-sql"]);

  const service = await makeService(home);
  const first = await runObservationScan(service, { dshHome: home, now: () => NOW });
  assert.equal(first.created, 1, "sess-sql is an execution session and must not get a second auto card");
  assert.equal(first.skipped, 1);
  assert.deepEqual(service.snapshot().tasks.map((task) => task.primarySessionId), ["sess-v4"]);

  // Replace the v4 task with an execution task carrying a different id and no session list.
  const memory = service.snapshot().tasks[0];
  await service.store.mutate("execution-seed", (draft) => {
    draft.tasks = [{
      ...memory, id: "t-exec-v4", title: "Execution task", origin: "manual", status: "in_progress",
      primarySessionId: undefined, sessions: undefined,
      executions: [{ id: "e1", sessionId: "sess-v4", outcome: "running" }], claimedBy: "sess-v4",
      version: 1, updatedAt: NOW,
    }];
    draft.observation.cache = {};
  });
  const second = await runObservationScan(service, { dshHome: home, mode: "full", now: () => NOW });
  assert.equal(second.created, 0);
  assert.equal(second.updated, 1);
  assert.equal(service.snapshot().tasks.length, 1, "existing execution task is supplemented, not duplicated");
  const executionTask = service.snapshot().tasks[0];
  assert.equal(executionTask.id, "t-exec-v4");
  assert.match(executionTask.description, /Do the v4 work/);
});

test("AI off, no model, model failure and exhausted budget fall back to the rules without blocking the board", async (t) => {
  const home = makeHome(t);
  writeRegistry(home, ["s1", "s2"]);
  writeV4(home, "s1", { messages: ["First request"] });
  writeV4(home, "s2", { messages: ["Second request"] });
  const service = await makeService(home);

  let called = 0;
  const off = await runObservationScan(service, { dshHome: home, aiEnabled: false, llm: async () => { called += 1; return { title: "AI" }; } });
  assert.equal(off.state, "done");
  assert.equal(off.created, 2);
  assert.equal(called, 0);
  assert.equal(off.aiCalls, 0);

  let failures = 0;
  const failed = await runObservationScan(service, { dshHome: home, mode: "full", aiEnabled: true, llm: async () => { failures += 1; throw new Error("model down"); } });
  assert.equal(failed.state, "done");
  assert.equal(failures, 2);
  assert.equal(failed.aiFallbacks, 2);
  assert.equal(service.snapshot().tasks.length, 2, "rules still produce tasks after model failure");

  const noModel = await runObservationScan(service, { dshHome: home, mode: "full", aiEnabled: true });
  assert.equal(noModel.state, "done");
  assert.equal(noModel.aiFallbacks, 2);

  let budgetCalls = 0;
  const budget = await runObservationScan(service, {
    dshHome: home, mode: "full", aiEnabled: true, maxAiCalls: 1,
    llm: async () => { budgetCalls += 1; return { title: "AI title" }; },
  });
  assert.equal(budget.state, "done");
  assert.equal(budgetCalls, 1);
  assert.equal(budget.aiCalls, 1);
  assert.equal(budget.aiBudgetSkipped, 1);
  assert.equal(service.snapshot().tasks.length, 2);
  assert.equal(service.snapshot().tasks.filter((task) => task.title === "AI title").length, 1);
});

test("redaction removes secrets from stored observations and locked fields survive a smarter AI proposal", async (t) => {
  const home = makeHome(t);
  writeRegistry(home, ["sess-redact"]);
  const secretText = "Please use token=supersecret123 and Bearer abc.def.ghi to fix the order flow";
  writeV4(home, "sess-redact", { title: "Order flow", messages: [secretText] });
  const service = await makeService(home);
  await runObservationScan(service, { dshHome: home, now: () => NOW });
  let task = service.snapshot().tasks[0];
  assert.ok(!JSON.stringify(task).includes("supersecret123"), "raw token must not be stored");
  assert.ok(!JSON.stringify(task).includes("abc.def.ghi"), "raw bearer token must not be stored");
  assert.match(task.description, /\[REDACTED\]/);
  assert.equal(task.evidence[0].quote, redactSecrets(secretText), "evidence quote is the exact redacted source");
  assert.equal(task.progress, 0);

  // Lock title and progress, then send a newer AI proposal that tries to overwrite both.
  await service.store.mutateTask(task.id, task.version, "lock", (draftTask) => {
    draftTask.lockedFields = ["title", "progress"];
    draftTask.title = "Manual title";
    draftTask.version += 1;
  });
  task = service.snapshot().tasks[0];
  const changed = eventsFor({ id: "sess-redact", title: "Order flow", messages: [secretText, "New follow-up"] });
  fs.writeFileSync(path.join(home, "sessions", "fixture", "sess-redact", "session.v4.jsonl.zstd"),
    zstdCompressSync(Buffer.from(changed.map((e) => JSON.stringify(e)).join("\n") + "\n")));

  const proposal = await runObservationScan(service, {
    dshHome: home, mode: "incremental", aiEnabled: true, maxAiCalls: 2,
    llm: async () => ({ title: "AI overwrite", progress: 77, description: "AI description" }),
  });
  assert.equal(proposal.updated, 1);
  const after = service.snapshot().tasks[0];
  assert.equal(after.title, "Manual title", "locked title is never overwritten by AI");
  assert.equal(after.progress, 0, "locked progress is never overwritten by AI");
  assert.equal(after.description, "AI description", "unlocked fields from the AI proposal still apply");
});


test("the TaskCenter service command runner exposes observation scan and cancel", async (t) => {
  const home = makeHome(t);
  writeRegistry(home, ["sess-cmd"]);
  writeV4(home, "sess-cmd", { title: "Command scan", messages: ["Scan through the service command"] });
  const service = await makeService(home);
  service.observationRunner = createObservationRunner(service, { dshHome: home, now: () => NOW });
  const result = await service.dispatch("observation.scan.start", { mode: "full" });
  assert.equal(result.data.state, "done");
  assert.equal(result.data.created, 1);
  assert.equal(service.snapshot().tasks[0].primarySessionId, "sess-cmd");
  const cancel = await service.dispatch("observation.scan.cancel", {});
  assert.deepEqual(cancel.data, { cancelling: false });
});

function writeLog(home, id, rows, compressed = true) {
  const dir = path.join(home, "sessions", "ws", id);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "session.v4.jsonl" + (compressed ? ".zstd" : ""));
  const lines = rows.map((row) => Buffer.from(JSON.stringify(row) + "\n"));
  fs.writeFileSync(file, Buffer.concat(compressed ? lines.map((line) => zstdCompressSync(line)) : lines));
  return file;
}

test("DSH append frames, latest todo snapshot, owner title and new evidence survive incremental scans", async (t) => {
  const home = makeHome(t);
  const file = writeLog(home, "frames", [
    { type: "session", version: 4, id: "frames", cwd: "/proj/a" },
    { type: "session/title", seq: 1, data: { title: "用户标题", source: { kind: "user" } } },
    { type: "session/title", seq: 2, data: { title: "provider", source: { kind: "provider" } } },
    ...Array.from({ length: 6 }, (_, n) => ({ type: "user/message", seq: n + 3, data: { content: `输入 ${n}` } })),
    { type: "todo/write", seq: 9, data: { todos: [{ content: "test", status: "pending" }] } },
    { type: "todo/write", seq: 10, data: { todos: [{ content: "test", status: "completed" }] } },
  ]);
  const service = await makeService(home);
  const options = { dshHome: home };
  assert.equal((await runObservationScan(service, options)).created, 1);
  const first = service.snapshot().tasks[0];
  assert.equal(first.title, "用户标题");
  assert.equal(first.progress, 100);
  assert.equal(first.subtasks.length, 1);
  assert.deepEqual(first.nextSteps, []);
  const revision = service.snapshot().revision;
  assert.equal((await runObservationScan(service, options)).skipped, 1);
  assert.equal(service.snapshot().revision, revision, "idle timer must not rotate ledger backups");
  assert.equal((await runObservationScan(service, { ...options, mode: "full" })).updated, 0);
  assert.equal(service.snapshot().tasks[0].version, first.version);
  fs.appendFileSync(file, zstdCompressSync(JSON.stringify({
    type: "user/message", seq: 11, time: TIME + 10, data: { content: "追加需求" },
  }) + "\n"));
  assert.equal((await runObservationScan(service, options)).updated, 1);
  const updated = service.snapshot().tasks[0];
  assert.equal(updated.sessions[0].seqEnd, 11);
  assert.equal(updated.lastActivityAt, TIME + 10);
  assert.equal(updated.evidence.at(-1).text, "追加需求");
});

test("only owner work reaches AI: exclude delegated, synthetic, inherited and incomplete messages", async (t) => {
  const home = makeHome(t);
  const user = (content, kind = "user") => ({ type: "user/message", data: { content, source: { kind } } });
  const log = (id, header, ...rows) => writeLog(home, id, [{ type: "session", data: { id, ...header } }, ...rows]);
  log("sub", { origin: "subagent" }, user("delegation"));
  log("deep", { delegationDepth: 1 }, user("worker"));
  log("marker", {}, user("[dsh-mnemon:delegated review]\nmaintenance"));
  log("sync", { title: "title only" }, user("schedule", "schedule"), user("wake", "goal"), user("agent", "agent-message"));
  log("fork", { isSeeded: true, origin: "side", parentSession: "root" }, user("parent work"),
    { type: "session/end-seed", data: { inherited: true } }, user("<system-reminder>hidden</system-reminder>new work"));
  log("copy", { isSeeded: true }, user("uncommitted branch"));
  log("child", {}, user("team work"));
  const projections = path.join(home, "storages", "session_projcache", "sessions");
  fs.mkdirSync(projections, { recursive: true });
  fs.writeFileSync(path.join(projections, "fork.json"), JSON.stringify({
    record: { rows: { agentTeam: { val: { members: [{ id: "child" }] } } } },
  }));
  const file = writeLog(home, "tail", [{ type: "session", id: "tail" }], false);
  fs.appendFileSync(file, JSON.stringify(user("not yet committed")));
  const service = await makeService(home);
  const inputs = [];
  const options = { dshHome: home, llm: (s) => { inputs.push(...s.userMessages.map((m) => m.text)); } };
  assert.equal((await runObservationScan(service, options)).created, 1);
  assert.deepEqual(inputs, ["new work"]);
  fs.appendFileSync(file, "\n");
  assert.equal((await runObservationScan(service, options)).created, 1);
  assert.deepEqual(inputs, ["new work", "not yet committed"]);
});

test("trashed, ignored, suppressed and legacy execution sessions are skipped before AI, including full scans", async (t) => {
  const home = makeHome(t);
  writeV4(home, "trash", { messages: ["original"] });
  const service = await makeService(home);
  await runObservationScan(service, { dshHome: home });
  const task = service.snapshot().tasks[0];
  await service.dispatch("task.delete", { id: task.id, ifVersion: task.version });
  await service.store.mutate("fixture", (draft) => {
    draft.ignoredSessions = ["ignored"];
    draft.suppressedSessions = ["suppressed"];
  });
  fs.writeFileSync(path.join(home, "dsh-taskboard.json"), JSON.stringify({
    schemaVersion: 1, tasks: [{ execution: { reuseSessionId: "legacy" } }],
  }));
  for (const id of ["ignored", "suppressed", "trash", "legacy"]) writeV4(home, id, { messages: ["do not send"] });
  const report = await runObservationScan(service, { dshHome: home, mode: "full", llm: () => ({ title: "unexpected" }) });
  assert.equal(report.skipped, 4);
  assert.equal(report.aiCalls, 0);
  assert.equal(service.snapshot().tasks.length, 1);
  assert.ok(service.snapshot().tasks[0].trashedAt);
});

test("scanning supplements execution cards without replacing manual content or a user's in-flight edits", async (t) => {
  const home = makeHome(t);
  const service = await makeService(home);
  await service.dispatch("task.create", { title: "manual", description: "owned", execution: { mode: "claim", reuseSessionId: "exec" } });
  writeV4(home, "exec", { messages: ["execution prompt"] });
  writeV4(home, "auto", { messages: ["original"] });
  await runObservationScan(service, { dshHome: home });
  const [manual, auto] = service.snapshot().tasks;
  assert.equal(manual.title, "manual");
  assert.equal(manual.description, "owned");
  assert.equal(manual.sessions[0].id, "exec");
  writeV4(home, "auto", { messages: ["original", "new"] });
  await runObservationScan(service, { dshHome: home, llm: async () => {
    await service.dispatch("task.update", { id: auto.id, ifVersion: auto.version, patch: { title: "mine" } });
    return { title: "model", description: "updated" };
  } });
  assert.equal(service.snapshot().tasks[1].title, "mine");
  assert.equal(service.snapshot().tasks[1].description, "updated");
  await runObservationScan(service, { dshHome: home, mode: "full" });
  assert.equal(service.snapshot().tasks[1].title, "mine");
});

test("SQLite head replacement is visible at unchanged event count/time; cold heads shadow old JSONL", async (t) => {
  const home = makeHome(t);
  writeV4(home, "sql", { messages: ["obsolete"] });
  const file = writeSqlite(home, "sql", { messages: ["original"] });
  const db = new DatabaseSync(file);
  t.after(() => db.close());
  db.exec(`UPDATE session_events SET seq=seq-2;
    CREATE TABLE cold_segments(segment_id INTEGER);
    CREATE VIEW session_heads AS SELECT *, 'head-'||head_segment_id AS head_segment_uuid,
      (SELECT count(*) FROM session_events e WHERE e.session_id=s.session_id) AS event_count FROM sessions s;
    CREATE VIEW session_summary AS SELECT session_id, max(time) AS last_event_time FROM session_events GROUP BY session_id;`);
  const service = await makeService(home);
  const options = { dshHome: home };
  assert.equal((await runObservationScan(service, options)).created, 1);
  assert.equal(service.snapshot().tasks[0].title, "original");
  db.exec("UPDATE sessions SET head_segment_id=2");
  db.prepare("UPDATE session_events SET codec=0,data=? WHERE type='user/message'").run(JSON.stringify({ content: "replacement" }));
  assert.equal((await runObservationScan(service, { ...options, llm: () => ({ progress: 55 }) })).updated, 1);
  assert.equal(service.snapshot().tasks[0].title, "replacement");
  assert.equal(service.snapshot().tasks[0].progress, 55);
  db.exec("INSERT INTO cold_segments VALUES (2)");
  assert.equal(discoverSessionSources(home).sessions.length, 0);
});

test("a stale answer is retried on the next scan; bad model fields cannot break other cards or invent evidence", async (t) => {
  const home = makeHome(t);
  const service = await makeService(home);
  writeV4(home, "a", { messages: ["old input"] });
  writeV4(home, "b", { title: "password=private123", messages: ["source B"] });
  const report = await runObservationScan(service, {
    dshHome: home, llm: (session) => {
      if (session.id === "a") {
        writeV4(home, "a", { messages: ["replacement input"] });
        return { title: "stale" };
      }
      return { title: {}, progress: 300, nextSteps: "oops", evidence: [{ quote: "not in this session" }] };
    },
  });
  assert.equal(report.state, "done");
  assert.equal(report.created, 1);
  assert.equal(report.aiFallbacks, 1);
  assert.equal(service.snapshot().tasks[0].evidence[0].quote, "source B");
  assert.doesNotMatch(JSON.stringify(service.snapshot()), /private123|stale/);
  assert.equal((await runObservationScan(service, { dshHome: home })).created, 1);
  assert.equal(service.snapshot().tasks[1].title, "replacement input");
});
