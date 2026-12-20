import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { LedgerStore } from "../lib/host/ledger-store.js";
import { TaskCenterService } from "../lib/host/task-center.js";
import { normalizeExternalConnection } from "../lib/host/external-compat.js";
import { externalItemKey, syncExternalItems } from "../lib/host/external-sync.js";

async function setup(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "kanban-extsync-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const service = new TaskCenterService({ store: new LedgerStore({ filePath: path.join(home, "ledger.json") }) });
  await service.init();
  const local = (await service.dispatch("task.create", { title: "Local task keep", status: "todo" })).data;
  const { connection } = normalizeExternalConnection({ id: "conn-1", provider: "jira", baseUrl: "https://jira.example.test", account: "fixture", mappings: [{ projectId: "P1", workspaceId: "ws-ext" }] });
  return { service, connection, local };
}

const items = () => [
  { id: "X-1", projectId: "P1", type: "Bug", url: "https://jira.example.test/browse/X-1", title: "External bug", description: "fixture description", urgency: "urgent", status: "open", assignedTo: "demo-user", closed: false },
  { id: "X-2", projectId: "P1", type: "Task", title: "External task", description: "second", urgency: "relaxed", status: "open" },
];

test("fixture adapter sync creates tasks idempotently, updates shared fields, and never leaks credentials", async (t) => {
  const { service, connection, local } = await setup(t);
  const seen = [];
  let sourceItems = items();
  const adapter = { provider: "jira", async fetch(conn, credentials) { seen.push({ id: conn.id, credentials }); return sourceItems; } };
  const first = await syncExternalItems(service, connection, { token: "fixture-secret-token" }, adapter, 1000);
  assert.equal(first.ok, true); assert.equal(first.created, 2); assert.equal(first.updated, 0);
  assert.equal(seen[0].credentials.token, "fixture-secret-token");
  const tasks = service.snapshot().tasks;
  assert.equal(tasks.length, 3);
  const ext = tasks.find((task) => task.title === "External bug");
  assert.equal(ext.workspaceId, "ws-ext"); assert.equal(ext.priority, "P0"); assert.equal(ext.status, "todo"); assert.equal(ext.origin, "external");
  assert.equal(ext.externalSource.url, "https://jira.example.test/browse/X-1");
  assert.equal(first.links[externalItemKey("conn-1", sourceItems[0])], ext.id);
  assert.equal(JSON.stringify(service.snapshot()).includes("fixture-secret-token"), false, "credentials are not written to ledger");
  assert.ok(fs.existsSync((await service.store.listBackups()).at(-1)));

  const again = await syncExternalItems(service, connection, {}, adapter, 2000);
  assert.deepEqual([again.created, again.updated, again.unchanged], [0, 0, 2]);

  sourceItems = [{ ...items()[0], title: "External bug renamed" }, { ...items()[1], title: "External task", urgency: "normal" }];
  const updated = await syncExternalItems(service, connection, {}, adapter, 3000);
  assert.equal(updated.updated, 2);
  assert.equal((await service.getTask(local.id)).data.title, "Local task keep", "local task untouched");
  assert.equal(service.snapshot().tasks.find((task) => task.id === ext.id).title, "External bug renamed");
});

test("an adapter failure leaves the ledger unchanged; locked fields and unmapped projects keep local authority", async (t) => {
  const { service, connection, local } = await setup(t);
  const adapter = { provider: "jira", async fetch() { return items(); } };
  await syncExternalItems(service, connection, {}, adapter, 1000);
  const ext = service.snapshot().tasks.find((task) => task.title === "External bug");
  await service.store.mutateTask(ext.id, ext.version, "lock title", (task) => { task.lockedFields = ["title"]; });
  const before = JSON.stringify(service.snapshot());
  const failing = { provider: "jira", async fetch() { throw new Error("network down"); } };
  const bad = await syncExternalItems(service, connection, {}, failing, 2000);
  assert.equal(bad.ok, false); assert.match(bad.error, /network down/);
  assert.equal(JSON.stringify(service.snapshot()), before, "adapter failure must not write ledger");

  const changed = [{ ...items()[0], title: "Should not overwrite locked" }];
  const result = await syncExternalItems(service, connection, {}, { provider: "jira", async fetch() { return changed; } }, 3000);
  assert.equal(result.updated, 0); assert.equal(result.unchanged, 1);
  assert.equal(service.snapshot().tasks.find((task) => task.id === ext.id).title, "External bug");
  assert.equal(service.snapshot().tasks.find((task) => task.id === local.id).title, "Local task keep");

  const skipped = await syncExternalItems(service, connection, {}, { provider: "jira", async fetch() { return [{ ...items()[0], id: "NO-MAP", projectId: "OTHER" }]; } });
  assert.equal(skipped.skipped, 1);
});
