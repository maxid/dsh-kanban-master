import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { LedgerStore } from "../lib/host/ledger-store.js";
import { TaskCenterService } from "../lib/host/task-center.js";

test("task.execution_report attaches a report to the latest execution with version check and audit-like updatedBy", async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "kanban-reportcmd-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const service = new TaskCenterService({ store: new LedgerStore({ filePath: path.join(home, "ledger.json") }) });
  await service.init();
  const task = (await service.dispatch("task.create", { title: "report target", status: "todo" })).data;
  await service.store.mutateTask(task.id, 1, "seed executed", (row) => { row.status = "in_review"; row.executions = [{ id: "e-report", outcome: "succeeded", attempt: 1 }]; row.version = 2; });
  const out = await service.dispatch("task.execution_report", { id: task.id, ifVersion: 2, summary: "implemented and tested", changedFiles: ["a.ts"], checks: ["npm test"], artifacts: ["out.txt"], risk: "none" });
  assert.equal(out.data.taskId, task.id); assert.equal(out.data.executionId, "e-report");
  const after = (await service.getTask(task.id)).data;
  assert.equal(after.version, 3);
  assert.deepEqual(after.executions[0].report, { summary: "implemented and tested", changedFiles: ["a.ts"], checks: ["npm test"], artifacts: ["out.txt"], risk: "none" });
  await assert.rejects(() => service.dispatch("task.execution_report", { id: task.id, ifVersion: 2, summary: "stale" }), (error) => error.code === "revision-conflict");
  const noExec = (await service.dispatch("task.create", { title: "no execution" })).data;
  await assert.rejects(() => service.dispatch("task.execution_report", { id: noExec.id, ifVersion: 1, summary: "nope" }), (error) => error.code === "conflict");
});
