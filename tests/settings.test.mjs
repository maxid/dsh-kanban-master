import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { DEFAULT_UNIFIED_SETTINGS, applySettingsPatch, readUnifiedSettings } from "../lib/shared/settings.js";
import { LedgerStore } from "../lib/host/ledger-store.js";
import { TaskCenterService } from "../lib/host/task-center.js";

async function setup(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "kanban-settings-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const file = path.join(home, "ledger.json");
  const store = new LedgerStore({ filePath: file });
  const service = new TaskCenterService({ store });
  await service.init();
  return { home, file, service };
}

test("settings defaults work for legacy ledgers without a unified block and invalid fields fall back", () => {
  assert.deepEqual(readUnifiedSettings({ settings: {} }), DEFAULT_UNIFIED_SETTINGS);
  assert.equal(readUnifiedSettings({ settings: { unified: { model: "p/m", aiBudget: 10 } } }).aiEnabled, false);
  assert.throws(() => applySettingsPatch(DEFAULT_UNIFIED_SETTINGS, { aiEnabled: "yes" }), /aiEnabled/);
  assert.deepEqual(readUnifiedSettings({ settings: { taskboard: { old: true }, unified: { maxConcurrent: 99, locale: "fr", model: "m" } } }),
    { ...DEFAULT_UNIFIED_SETTINGS, model: "m" }, "legacy namespaces intact; only valid unified values used");
  assert.throws(() => applySettingsPatch(DEFAULT_UNIFIED_SETTINGS, { maxConcurrent: 0 }), /maxConcurrent/);
  assert.throws(() => applySettingsPatch(DEFAULT_UNIFIED_SETTINGS, { nope: true }), /unknown settings key/);
});

test("settings.update persists reads back, preserves legacy settings and rejects invalid patches atomically", async (t) => {
  const { file, service } = await setup(t);
  await service.store.mutate("legacy", (draft) => { draft.settings = { taskboard: { old: true } }; });
  const updated = await service.dispatch("settings.update", { patch: { maxConcurrent: 4, locale: "en", theme: "dark", aiBudget: 3 } });
  assert.equal(updated.data.maxConcurrent, 4);
  assert.equal(updated.data.locale, "en");
  const got = await service.dispatch("settings.get", {});
  assert.equal(got.data.settings.theme, "dark");
  assert.equal(got.data.settings.scanEnabled, true);
  assert.equal(service.snapshot().settings.taskboard.old, true);
  const versionBefore = service.revision;
  await assert.rejects(() => service.dispatch("settings.update", { patch: { maxConcurrent: 2, nope: 1 } }), (error) => error.code === "invalid-input" && error.status === 400);
  assert.equal(service.revision, versionBefore);
  assert.equal((await service.dispatch("settings.get", {})).data.settings.maxConcurrent, 4);

  // A fresh service over the same file reads the persisted unified block.
  const store2 = new LedgerStore({ filePath: file });
  const service2 = new TaskCenterService({ store: store2 });
  await service2.init();
  assert.equal((await service2.dispatch("settings.get", {})).data.settings.maxConcurrent, 4);
});

test("concurrent settings.update calls are serialized and never lose a patch", async (t) => {
  const { service } = await setup(t);
  await Promise.all([
    service.dispatch("settings.update", { patch: { maxConcurrent: 5 } }),
    service.dispatch("settings.update", { patch: { locale: "en" } }),
    service.dispatch("settings.update", { patch: { model: "provider/model" } }),
    service.dispatch("settings.update", { patch: { scaneEnabled: undefined } }).catch(() => null),
  ]);
  const settings = (await service.dispatch("settings.get", {})).data.settings;
  assert.equal(settings.maxConcurrent, 5);
  assert.equal(settings.locale, "en");
  assert.equal(settings.model, "provider/model");
});

test("unified settings include a bounded doneColumnLimit for the done column", async (t) => {
  assert.equal(DEFAULT_UNIFIED_SETTINGS.doneColumnLimit, 50);
  assert.throws(() => applySettingsPatch(DEFAULT_UNIFIED_SETTINGS, { doneColumnLimit: 5 }), /doneColumnLimit/);
  assert.throws(() => applySettingsPatch(DEFAULT_UNIFIED_SETTINGS, { doneColumnLimit: 501 }), /doneColumnLimit/);
  const { service } = await setup(t);
  const updated = await service.dispatch("settings.update", { patch: { doneColumnLimit: 10 } });
  assert.equal(updated.data.doneColumnLimit, 10);
  assert.equal((await service.dispatch("settings.get", {})).data.settings.doneColumnLimit, 10);
});
