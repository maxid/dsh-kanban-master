import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { LedgerStore } from "../lib/host/ledger-store.js";
import { TaskCenterService } from "../lib/host/task-center.js";
import { registerTaskboardTools } from "../lib/host/tools.js";
import { TASKBOARD_PROTOCOL, PROTOCOL_SECTION_NAME } from "../lib/host/protocol-text.js";

const NOW = 7_000;

async function setup(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "kanban-tools-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const store = new LedgerStore({ filePath: path.join(home, "ledger.json") });
  const service = new TaskCenterService({ store, now: () => NOW });
  await service.init();
  const registered = [];
  const workspaces = {
    resolveByPath: async (value) => (value === "/proj/a" ? { id: "ws-a" } : undefined),
    get: (id) => (id === "ws-a" ? { id: "ws-a", path: "/proj/a", title: "A" } : undefined),
    list: () => [{ id: "ws-a", path: "/proj/a", title: "A" }],
  };
  const disposers = registerTaskboardTools(
    { tools: { register(tool) { registered.push(tool); return () => {}; } } },
    { service, workspaces, now: () => NOW },
  );
  const tool = (name) => registered.find((candidate) => candidate.name === name);
  const exec = { agent: { id: "session-1", session: { header: { cwd: "/proj/a" } } } };
  const outsider = { agent: { id: "session-2", session: { header: { cwd: "/elsewhere" } } } };
  const outsiderSameWorkspace = { agent: { id: "session-2", session: { header: { cwd: "/proj/a" } } } };
  const create = async (extra = {}) => (await tool("taskboard_create").execute({ title: "Task", workspaceId: "ws-a", urgency: "normal", ...extra }, exec)).task;
  const state = async (id) => (await tool("taskboard_get").execute({ id }, exec)).task;
  return { service, tool, exec, outsider, outsiderSameWorkspace, create, state, registered, disposers };
}

test("registers all ten taskboard_* tools with a lossless output renderer and protocol text", async (t) => {
  const { registered, disposers } = await setup(t);
  assert.deepEqual(registered.map((tool) => tool.name).sort(), [
    "taskboard_comment_add", "taskboard_comments", "taskboard_create", "taskboard_delete",
    "taskboard_execution_report", "taskboard_get", "taskboard_list", "taskboard_move",
    "taskboard_update", "taskboard_checklist",
  ].sort());
  assert.ok(registered.every((tool) => typeof tool.description === "string" && tool.parameters?.type === "object"));
  assert.ok(registered.every((tool) => tool.output?.schema && typeof tool.output.render === "function"));
  const l = registered.find((tool) => tool.name === "taskboard_list");
  const value = await l.execute({}, { agent: { id: "s", session: { header: { cwd: "/proj/a" } } } });
  assert.doesNotThrow(() => JSON.stringify(value));
  assert.match(l.output.render({}, value)[0].text, /无匹配任务/);
  for (const dispose of disposers) dispose();
  assert.match(TASKBOARD_PROTOCOL, /先读后动/);
  assert.match(TASKBOARD_PROTOCOL, /永远不能把任务移到 done/);
  assert.match(TASKBOARD_PROTOCOL, /ifVersion/);
  assert.equal(PROTOCOL_SECTION_NAME, "plugin:dsh-kanban-master");
});

test("create/list/get/update round-trip and stale ifVersion cannot overwrite", async (t) => {
  const { tool, exec, create, state } = await setup(t);
  const created = await create({ checklist: ["step one"] });
  assert.equal(created.version, 1);
  assert.equal(created.status, "todo");
  assert.equal(created.priority, "P1");

  const list = await tool("taskboard_list").execute({ status: "todo" }, exec);
  assert.equal(list.tasks.length, 1);
  assert.equal(list.tasks[0].id, created.id);
  assert.match(tool("taskboard_list").output.render({}, list)[0].text, new RegExp(created.id));

  const got = await state(created.id);
  assert.equal(got.checklist[0].text, "step one");
  assert.ok(got.checklist[0].id);
  assert.match(tool("taskboard_get").output.render({}, { task: got })[0].text, new RegExp(got.checklist[0].id));

  const updated = await tool("taskboard_update").execute({ id: created.id, ifVersion: 1, title: "Renamed", urgency: "urgent" }, exec);
  assert.equal(updated.task.version, 2);
  assert.equal(updated.task.title, "Renamed");
  assert.equal(updated.task.priority, "P0");

  await assert.rejects(() => tool("taskboard_update").execute({ id: created.id, ifVersion: 1, title: "Stale" }, exec), /version_conflict/);
  assert.equal((await state(created.id)).title, "Renamed");

  const waiting = await tool("taskboard_update").execute({ id: created.id, ifVersion: 2, blocked: true, waitingForHuman: true, waitingReason: "need input" }, exec);
  assert.equal(waiting.task.blocked, true);
  assert.equal(waiting.task.waitingForHuman, true);
  const cleared = await tool("taskboard_update").execute({ id: created.id, ifVersion: 3, waitingForHuman: false }, exec);
  assert.equal(cleared.task.waitingForHuman, false);
  assert.equal(cleared.task.blocked, true);

  await assert.rejects(() => tool("taskboard_update").execute({ id: created.id, ifVersion: 4, model: { provider: "x" } }, exec), /owner-only/);
});

test("taskboard_create accepts the owner subagent selection while update keeps it owner-only", async (t) => {
  const { tool, exec, create } = await setup(t);
  const created = await create({ subagent: "codex" });
  assert.equal(created.subagent, "codex");
  assert.deepEqual(tool("taskboard_create").parameters.properties.subagent.enum, ["codex", "claude-code"]);
  await assert.rejects(() => tool("taskboard_update").execute({ id: created.id, ifVersion: 1, subagent: "claude-code" }, exec), /no editable field|owner-only/);
});

test("claim boundary, done gate, held-task guard and handoff", async (t) => {
  const { tool, exec, outsider, outsiderSameWorkspace, create, state } = await setup(t);
  const task = await create();
  await assert.rejects(() => tool("taskboard_move").execute({ id: task.id, status: "in_progress", ifVersion: 1 }, outsider), /workspace_mismatch/);
  await assert.rejects(() => tool("taskboard_move").execute({ id: task.id, status: "done", ifVersion: 1 }, exec), /forbidden/);
  assert.equal((await state(task.id)).version, 1);

  const claimed = await tool("taskboard_move").execute({ id: task.id, status: "in_progress", ifVersion: 1 }, exec);
  assert.equal(claimed.task.status, "in_progress");
  assert.equal(claimed.task.claimedBy, "session-1");
  assert.equal(claimed.task.version, 2);

  await assert.rejects(() => tool("taskboard_move").execute({ id: task.id, status: "in_review", ifVersion: 2 }, outsiderSameWorkspace), /forbidden: task is held by session session-1/);
  await assert.rejects(() => tool("taskboard_delete").execute({ id: task.id, ifVersion: 2 }, outsiderSameWorkspace), /forbidden/);
  assert.equal((await state(task.id)).status, "in_progress");

  const reviewed = await tool("taskboard_move").execute({ id: task.id, status: "in_review", ifVersion: 2 }, exec);
  assert.equal(reviewed.task.status, "in_review");
  assert.equal(reviewed.task.claimedBy, undefined);
  assert.equal(reviewed.task.version, 3);
  await assert.rejects(() => tool("taskboard_move").execute({ id: task.id, status: "done", ifVersion: 3 }, exec), /forbidden/);
});

test("blockedBy validation and dependency gate prevent unauthorised execution", async (t) => {
  const { tool, exec, create } = await setup(t);
  const blocker = await create({ title: "Blocker" });
  const dependant = await create({ title: "Dependant", blockedBy: [blocker.id] });
  assert.deepEqual(dependant.blockedBy, [blocker.id]);
  await assert.rejects(() => tool("taskboard_move").execute({ id: dependant.id, status: "in_progress", ifVersion: 1 }, exec), /dependency_blocked/);
  await assert.rejects(() => tool("taskboard_update").execute({ id: blocker.id, ifVersion: 1, blockedBy: [dependant.id] }, exec), /blocker-cycle|cycle/);
  await tool("taskboard_update").execute({ id: blocker.id, ifVersion: 1, title: "Blocker done?", }, exec); // still todo, blocker not satisfied
  await assert.rejects(() => tool("taskboard_move").execute({ id: dependant.id, status: "in_progress", ifVersion: 1 }, exec), /dependency_blocked/);
});

test("comments append atomically and the checklist gate never sets done", async (t) => {
  const { tool, exec, create, state, service } = await setup(t);
  const task = await create({ checklist: ["step one"] });
  const [a, b] = await Promise.all([
    tool("taskboard_comment_add").execute({ id: task.id, body: "A" }, exec),
    tool("taskboard_comment_add").execute({ id: task.id, body: "B" }, exec),
  ]);
  assert.ok(a.comment.id);
  assert.ok(b.comment.id);
  const afterComments = await state(task.id);
  assert.deepEqual(afterComments.comments.map((comment) => comment.body), ["A", "B"]);
  assert.equal(afterComments.version, 3);
  const listed = await tool("taskboard_comments").execute({ id: task.id }, exec);
  assert.equal(listed.comments.length, 2);

  const checklist = afterComments.checklist;
  assert.equal(checklist.length, 1);
  const checked = await tool("taskboard_checklist").execute({ id: task.id, action: "check", ifVersion: 3, itemId: checklist[0].id, note: "verified" }, exec);
  assert.equal(checked.done, 1);
  assert.equal(checked.total, 1);
  assert.equal(checked.task.version, 4);
  assert.ok(!["done", "in_review"].includes(checked.task.status));
  assert.equal((await state(task.id)).checklist[0].note, "verified");
  const added = await tool("taskboard_checklist").execute({ id: task.id, action: "add", ifVersion: 4, items: ["second", "third"] }, exec);
  assert.equal(added.total, 3);
  const unchecked = await tool("taskboard_checklist").execute({ id: task.id, action: "uncheck", ifVersion: 5, itemId: checklist[0].id }, exec);
  assert.equal(unchecked.done, 0);
  assert.equal(service.snapshot().tasks[0].status, "todo");
});

test("execution report attaches to the holder's task and the task can then move to in_review", async (t) => {
  const { tool, exec, create, state, outsider } = await setup(t);
  const task = await create();
  await tool("taskboard_move").execute({ id: task.id, status: "in_progress", ifVersion: 1 }, exec);
  const reported = await tool("taskboard_execution_report").execute({ summary: "Did the thing", changedFiles: ["a.ts"], checks: ["npm test"] }, exec);
  assert.equal(reported.taskId, task.id);
  assert.ok(reported.executionId);
  const after = await state(task.id);
  assert.equal(after.executions.length, 1);
  assert.equal(after.executions[0].report.summary, "Did the thing");

  const reviewed = await tool("taskboard_move").execute({ id: task.id, status: "in_review", ifVersion: 2 }, exec);
  assert.equal(reviewed.task.status, "in_review");
  await assert.rejects(() => tool("taskboard_execution_report").execute({ summary: "Not mine" }, outsider), /forbidden/);
});
