import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { EXTERNAL_SYNC_DEFAULTS, normalizeExternalConnection, normalizeExternalSyncRecords, publicExternalConnection, readExternalSyncPolicy } from "../lib/host/external-compat.js";
import { LedgerStore } from "../lib/host/ledger-store.js";
import { TaskCenterService } from "../lib/host/task-center.js";

test("connection normalization keeps credentials out of the public config and validates URL/provider", () => {
  const { connection, credentials } = normalizeExternalConnection({
    provider: "jira", baseUrl: "https://jira.example.test/rest/", account: "", authMode: "basic", taskIds: ["x"],
    credentials: { username: "demo-user", apiToken: "super-secret-value" }, mappings: [{ projectId: "P1", workspaceId: "ws" }], intervalMinutes: 15,
  });
  assert.equal(connection.baseUrl, "https://jira.example.test/rest");
  assert.equal(connection.provider, "jira"); assert.equal(connection.account, "");
  assert.equal(connection.intervalMinutes, 15); assert.equal(connection.mappings[0].projectId, "P1");
  assert.deepEqual(credentials, { username: "demo-user", apiToken: "super-secret-value" });
  assert.equal(JSON.stringify(connection).includes("super-secret-value"), false);
  const pub = publicExternalConnection(connection, credentials);
  assert.deepEqual(pub.credentialKeys, ["username", "apiToken"]); assert.equal(JSON.stringify(pub).includes("super-secret-value"), false);
  assert.throws(() => normalizeExternalConnection({ provider: "jira", baseUrl: "https://user:pass@example.test" }), /without credentials/);
  assert.throws(() => normalizeExternalConnection({ provider: "jira", baseUrl: "https://example.test?q=1" }), /query|credentials/);
  assert.throws(() => normalizeExternalConnection({ provider: "other", baseUrl: "https://example.test" }), /provider/);
  assert.throws(() => normalizeExternalConnection({ provider: "zentao", baseUrl: "https://example.test", account: "" }), /account/);
});

test("external sessions and Jira tools are optically OFF by default and require explicit true", () => {
  assert.deepEqual(EXTERNAL_SYNC_DEFAULTS, { externalSessionsAutoInclude: false, jiraToolsEnabled: false, intervalMinutes: 30 });
  assert.deepEqual(readExternalSyncPolicy({}), { externalSessionsAutoInclude: false, jiraToolsEnabled: false });
  assert.deepEqual(readExternalSyncPolicy({ unified: { externalSessionsAutoInclude: true } }), { externalSessionsAutoInclude: true, jiraToolsEnabled: false });
  assert.deepEqual(readExternalSyncPolicy({ unified: { jiraToolsEnabled: "yes" } }), { externalSessionsAutoInclude: false, jiraToolsEnabled: false });
  assert.deepEqual(readExternalSyncPolicy({ jiraToolsEnabled: true }), { externalSessionsAutoInclude: false, jiraToolsEnabled: true });
});

test("external sync records normalize links, ignored ids and result while dropping invalid entries", () => {
  const records = normalizeExternalSyncRecords({
    c1: { links: { k1: "t1", bad: 3 }, ignored: ["x", "x", 2], lastResult: { created: 1, updated: 0, unchanged: 2, conflicts: 0, ignored: 1, at: 5 }, lastError: "timed out", lastAttemptAt: 9 },
    c2: { links: "nope" }, c3: null,
  });
  assert.deepEqual(records.c1, { links: { k1: "t1" }, ignored: ["x"], lastResult: { created: 1, updated: 0, unchanged: 2, conflicts: 0, ignored: 1, at: 5 }, lastError: "timed out", lastAttemptAt: 9 });
  assert.deepEqual(records.c2, { links: {}, ignored: [] });
  assert.equal(records.c3, undefined);
});

test("ledger externalSync block is preserved across a service restart and local tasks remain", async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "kanban-ext-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const file = path.join(home, "ledger.json");
  const s1 = new TaskCenterService({ store: new LedgerStore({ filePath: file }) }); await s1.init();
  const created = (await s1.dispatch("task.create", { title: "local task", status: "todo" })).data;
  await s1.store.mutate("seed external", (draft) => { draft.externalSync = { records: { c1: { links: { k1: created.id } } }, connections: { c1: { provider: "jira" } } }; });
  const s2 = new TaskCenterService({ store: new LedgerStore({ filePath: file }) }); await s2.init();
  assert.equal(s2.snapshot().tasks[0].id, created.id);
  assert.deepEqual(s2.snapshot().externalSync.records.c1.links, { k1: created.id });
  assert.deepEqual(s2.snapshot().externalSync.connections.c1, { provider: "jira" });
});
