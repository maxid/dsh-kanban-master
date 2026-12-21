import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { LedgerStore } from "../lib/host/ledger-store.js";
import { TaskCenterService } from "../lib/host/task-center.js";
import { applyImport, exportCsv, exportLedger, fingerprintAttachment, parseImport, previewImport, MAX_ATTACHMENT_BYTES } from "../lib/host/transfer.js";

async function setup(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "kanban-transfer-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const store = new LedgerStore({ filePath: path.join(home, "ledger.json") });
  const service = new TaskCenterService({ store }); await service.init();
  const a = (await service.dispatch("task.create", { title: "Alpha, \"quoted\"", status: "todo" })).data;
  const b = (await service.dispatch("task.create", { title: "Beta", status: "todo" })).data;
  return { store, service, a, b };
}

test("restoring a batch never authorizes execution of imported queued work", async (t) => {
  const { store, a } = await setup(t);
  const incoming = structuredClone(store.snapshot);
  incoming.settings.executionGroups = [{ id: "batch", taskIds: [a.id], startedAt: 1, paused: false }];
  incoming.tasks[0].executions = [{ id: "batch-1", groupId: "batch", outcome: "queued" }];
  incoming.tasks[1].execution = { mode: "scheduled", runAt: Date.now() };
  await applyImport(store, incoming, "replace");
  assert.equal(store.snapshot.settings.executionGroups[0].paused, true);
  assert.equal(store.snapshot.tasks[0].executions[0].outcome, "interrupted");
  assert.equal(store.snapshot.tasks[0].waitingForHuman, true);
  assert.equal(store.snapshot.tasks[1].waitingForHuman, true);
  await assert.rejects(applyImport(store, incoming, "merge"), /执行组/);
});

test("backup restore refuses to overwrite a live run and cannot restart an old batch", async (t) => {
  const { store, a } = await setup(t);
  await store.mutate("started", (draft) => {
    draft.settings.executionGroups = [{ id: "batch", taskIds: [a.id], startedAt: 123, paused: false }];
    draft.tasks[0].executions = [{ id: "old", outcome: "running", lease: { ownerInstance: "old" } }];
  });
  const earlier = await store.listBackups();
  await assert.rejects(store.restoreBackup(earlier[0]), /停止/);
  await store.mutate("stopped", (draft) => { draft.tasks[0].executions[0].outcome = "canceled"; });
  const backup = (await store.listBackups()).find((file) => !earlier.includes(file));
  const restored = await store.restoreBackup(backup);
  assert.equal(restored.settings.executionGroups[0].paused, true);
  assert.deepEqual(restored.tasks[0].executions, [{ id: "old", outcome: "interrupted" }]);
});

test("exportLedger envelope and raw ledger are accepted; merge preview round-trips with no changes; CSV escapes commas/quotes", async (t) => {
  const { service } = await setup(t);
  const ledger = service.snapshot();
  const exported = exportLedger(ledger, new Date("2026-01-01T00:00:00Z"));
  assert.match(exported, /dsh-kanban-master\/export@1/); assert.match(exported, /"attachmentsIncluded": false/);
  let p = previewImport(ledger, exported, "merge");
  assert.equal(p.ok, true); assert.deepEqual(p.added, []); assert.deepEqual(p.updated, []); assert.equal(p.unchanged.length, 2);
  assert.equal(parseImport(exported).ledger.tasks.length, 2);
  assert.equal(parseImport(JSON.stringify(ledger)).ok, true, "raw TaskLedgerV3 (pre-envelope) is accepted");
  const csv = exportCsv(ledger);
  assert.match(csv.split("\n")[0], /^id,title,status,blocked,priority/);
  assert.match(csv, /"Alpha, ""quoted"""/);
});

test("attachment metadata is kept, inline binary is rejected before any write, and fingerprint uses sha256 + size cap", async (t) => {
  const { service, store } = await setup(t);
  const before = service.snapshot();
  const metadata = fingerprintAttachment(new TextEncoder().encode("hello image"), "pic.png");
  assert.equal(metadata.size, 11); assert.match(metadata.sha256, /^[0-9a-f]{64}$/);
  assert.throws(() => fingerprintAttachment(new Uint8Array(MAX_ATTACHMENT_BYTES + 1)), /exceeds max size/);

  const withMeta = structuredClone(service.snapshot());
  withMeta.tasks[0].attachments = [metadata];
  const exported = exportLedger(withMeta);
  assert.match(exported, /"attachmentsOmitted": 1/);
  assert.equal(previewImport(withMeta, exported, "merge").ok, true);

  const inline = structuredClone(service.snapshot());
  inline.tasks[0].attachments = [{ ...metadata, data: "aGVsbG8=" }];
  const preview = previewImport(service.snapshot(), inline, "merge");
  assert.equal(preview.ok, false); assert.match(preview.error, /must not inline binary|attachments must not be embedded/);
  const revision = store.snapshot.revision;
  await assert.rejects(() => applyImport(store, inline, "merge"), /attached|inline|attachments/);
  assert.equal(store.snapshot.revision, revision); assert.deepEqual(store.snapshot, before);
});

test("corrupt JSON and invalid ledgers never overwrite the old ledger; a valid merge writes backing up the previous ledger", async (t) => {
  const { service, store, a } = await setup(t);
  const before = structuredClone(store.snapshot);
  await assert.rejects(() => applyImport(store, "{not json", "merge"));
  await assert.rejects(() => applyImport(store, JSON.stringify({ schemaVersion: 3, revision: 1, tasks: [{ id: "bad" }] }), "replace"));
  assert.deepEqual(store.snapshot, before);
  const backupsBefore = await store.listBackups();
  const incoming = structuredClone(before); incoming.tasks.find((task) => task.id === a.id).title = "Alpha imported";
  const preview = previewImport(before, incoming, "merge"); assert.deepEqual(preview.updated, [a.id]);
  const result = await applyImport(store, incoming, "merge");
  assert.equal(result.ok, true); assert.ok(result.revision > before.revision); assert.ok(result.backup && fs.existsSync(result.backup));
  assert.equal((await store.listBackups()).length, backupsBefore.length + 1);
  assert.equal(store.snapshot.tasks.find((task) => task.id === a.id).title, "Alpha imported");
  assert.equal(store.snapshot.tasks.length, before.tasks.length);
});

test("replace mode replaces the ledger tasks after preview, preserving revision basics", async (t) => {
  const { service, store, a, b } = await setup(t);
  const incoming = structuredClone(store.snapshot); incoming.tasks = incoming.tasks.filter((task) => task.id === a.id);
  const result = await applyImport(store, incoming, "replace");
  assert.equal(result.ok, true); assert.equal(store.snapshot.tasks.length, 1); assert.equal(store.snapshot.tasks[0].id, a.id);
  assert.equal(store.snapshot.tasks.some((task) => task.id === b.id), false);
  assert.ok(store.snapshot.revision > 0);
});
