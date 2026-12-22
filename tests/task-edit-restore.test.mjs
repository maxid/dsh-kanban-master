import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { LedgerStore } from "../lib/host/ledger-store.js";
import { TaskCenterService } from "../lib/host/task-center.js";

async function setup(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "kanban-edit-restore-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const service = new TaskCenterService({ store: new LedgerStore({ filePath: path.join(home, "ledger.json") }), now: () => 5000 });
  await service.init();
  const task = (await service.dispatch("task.create", { title: "Editable", status: "todo", workspaceId: "ws-a" })).data;
  return { service, task };
}

test("task.update lets the user edit execution configuration (model, preset, isolation, schedule)", async (t) => {
  const { service, task } = await setup(t);
  const updated = await service.dispatch("task.update", {
    id: task.id, ifVersion: task.version,
    patch: {
      title: "Edited title", prompt: "new prompt",
      model: { provider: "prov-x", model: "model-x" },
      presetId: "fast", permission: "read-only", isolation: "worktree",
      execution: { mode: "scheduled", cron: "*/10 * * * *", periodicCompletion: "rearm" },
    },
  });
  assert.equal(updated.data.title, "Edited title");
  assert.equal(updated.data.prompt, "new prompt");
  assert.deepEqual(updated.data.model, { provider: "prov-x", model: "model-x" });
  assert.equal(updated.data.presetId, "fast");
  assert.equal(updated.data.permission, "read-only");
  assert.equal(updated.data.isolation, "worktree");
  assert.equal(updated.data.execution.cron, "*/10 * * * *");
  assert.equal(updated.data.execution.periodicCompletion, "rearm");
});

test("task.update still rejects an invalid model object", async (t) => {
  const { service, task } = await setup(t);
  await assert.rejects(() => service.dispatch("task.update", {
    id: task.id, ifVersion: task.version, patch: { model: { provider: "only-provider" } },
  }), (error) => { assert.equal(error.code, "invalid-input"); return true; });
});

test("task.create and task.update persist only the supported DSH subagents", async (t) => {
  const { service, task } = await setup(t);
  const created = await service.dispatch("task.create", {
    title: "Subagent task", status: "todo", workspaceId: "ws-a", subagent: "codex",
  });
  assert.equal(created.data.subagent, "codex");
  const updated = await service.dispatch("task.update", {
    id: created.data.id, ifVersion: created.data.version, patch: { subagent: "claude-code" },
  });
  assert.equal(updated.data.subagent, "claude-code");
  const cleared = await service.dispatch("task.update", {
    id: created.data.id, ifVersion: updated.data.version, patch: { subagent: null },
  });
  assert.equal(cleared.data.subagent, null);
  for (const subagent of ["gemini", "", 42]) {
    await assert.rejects(() => service.dispatch("task.update", {
      id: created.data.id, ifVersion: cleared.data.version, patch: { subagent },
    }), (error) => { assert.equal(error.code, "invalid-input"); return true; });
    await assert.rejects(() => service.dispatch("task.create", {
      title: "Bad subagent", status: "todo", workspaceId: "ws-a", subagent,
    }), (error) => { assert.equal(error.code, "invalid-input"); return true; });
  }
  await assert.rejects(() => service.dispatch("task.update", {
    id: task.id, ifVersion: task.version, patch: { subagent: "codex" },
  }, { actorKind: "agent", sessionId: "sess-1" }), /only the user/);
});

test("task.restore brings a soft-deleted task back from the recycle bin", async (t) => {
  const { service, task } = await setup(t);
  const deleted = await service.dispatch("task.delete", { id: task.id, ifVersion: task.version });
  assert.equal(typeof deleted.data.trashedAt, "number");
  const restored = await service.dispatch("task.restore", { id: task.id, ifVersion: deleted.data.version });
  assert.equal(restored.data.trashedAt, undefined);
  assert.equal(restored.data.status, "todo");
  assert.equal(restored.data.version, deleted.data.version + 1);
});

test("task.restore rejects a task that is not in the recycle bin", async (t) => {
  const { service, task } = await setup(t);
  await assert.rejects(
    () => service.dispatch("task.restore", { id: task.id, ifVersion: task.version }),
    (error) => { assert.equal(error.code, "invalid-input"); return true; },
  );
});

test("backup.list and backup.restore restore a previous ledger revision", async (t) => {
  const { service, task } = await setup(t);
  await service.dispatch("task.update", { id: task.id, ifVersion: task.version, patch: { title: "Before backup" } });
  const edited = (await service.getTask(task.id)).data;
  await service.dispatch("task.update", { id: task.id, ifVersion: edited.version, patch: { title: "After backup" } });
  const listed = await service.dispatch("backup.list", {});
  assert.ok(listed.data.backups.length >= 2);
  const beforeLast = listed.data.backups[listed.data.backups.length - 1];
  const restored = await service.dispatch("backup.restore", { file: beforeLast });
  assert.equal(restored.data.tasks.find((row) => row.id === task.id).title, "Before backup");
  assert.equal((await service.getTask(task.id)).data.title, "Before backup");
});

test("backup.restore rejects paths outside the backup directory", async (t) => {
  const { service } = await setup(t);
  await assert.rejects(
    () => service.dispatch("backup.restore", { file: "/etc/passwd" }),
    (error) => { assert.equal(error.code, "invalid-input"); return true; },
  );
});
