import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

import {
  applyMigration,
  dryRunMigration,
  migrationPaths,
  planMigration,
  rollbackMigration,
} from "../lib/host/ledger-migration.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const readJson = (relative) => JSON.parse(fs.readFileSync(path.join(root, relative), "utf8"));
const skFixture = readJson("tests/fixtures/legacy/super-kanban-state-v2.json");
const tbFixture = readJson("tests/fixtures/legacy/dsh-taskboard-ledger-v1.json");
const golden = readJson("tests/fixtures/golden/task-v3-migrated.json");
const sha = (value) => createHash("sha256").update(value).digest("hex");

function makeHome(t, { sk = skFixture, tb = tbFixture } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "kanban-migration-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const paths = migrationPaths(home);
  fs.mkdirSync(path.dirname(paths.superKanbanState), { recursive: true });
  fs.writeFileSync(paths.superKanbanState, typeof sk === "string" ? sk : JSON.stringify(sk));
  fs.writeFileSync(paths.taskboardLedger, typeof tb === "string" ? tb : JSON.stringify(tb));
  return { home, paths };
}

test("fixture dry-run maps both ledgers to the golden Task v3 records without writing", async (t) => {
  const { home, paths } = makeHome(t);
  const result = await dryRunMigration({ dshHome: home });
  assert.equal(result.ok, true, JSON.stringify(result.report.issues));
  assert.equal(result.ledger.schemaVersion, 3);
  assert.equal(result.ledger.revision, 0);
  assert.deepEqual(result.ledger.tasks, [...golden.fromSuperKanban, ...golden.fromDshTaskboard]);
  assert.equal(result.report.counts.superKanban, 6);
  assert.equal(result.report.counts.dshTaskboard, 8);
  assert.equal(result.report.counts.unified, 14);
  assert.deepEqual(result.report.counts.status, {
    backlog: 2, in_progress: 3, in_review: 2, done: 2, archived: 2, todo: 2, canceled: 1,
  });
  assert.equal(result.report.counts.priority.P0, 2);
  assert.equal(result.report.counts.priority.P1, 7);
  assert.equal(result.report.counts.priority.P2, 2);
  assert.equal(result.report.counts.priority.P3, 3);
  assert.equal(fs.existsSync(paths.targetLedger), false, "dry-run writes no target");
  assert.equal(fs.existsSync(paths.workDir), false, "dry-run writes no workdir/backups");
});

test("apply is idempotent and resumes after an interrupted manifest or missing target", async (t) => {
  const { home, paths } = makeHome(t);
  const first = await applyMigration({ dshHome: home, now: () => 1793694532136 });
  assert.equal(first.ok, true, JSON.stringify(first.report.issues));
  assert.equal(first.applied, true);
  assert.equal(first.alreadyApplied, false);
  const appliedBytes = fs.readFileSync(paths.targetLedger);
  const ledger = JSON.parse(appliedBytes);
  assert.equal(ledger.tasks.length, 14);
  assert.equal(ledger.schemaVersion, 3);
  assert.equal(JSON.parse(fs.readFileSync(paths.manifest, "utf8")).status, "applied");

  const second = await applyMigration({ dshHome: home });
  assert.equal(second.ok, true);
  assert.equal(second.applied, false);
  assert.equal(second.alreadyApplied, true);
  assert.deepEqual(fs.readFileSync(paths.targetLedger), appliedBytes, "second run does not duplicate");

  // Simulate death after the target write but before the manifest update.
  const manifest = JSON.parse(fs.readFileSync(paths.manifest, "utf8"));
  fs.writeFileSync(paths.manifest, JSON.stringify({ ...manifest, status: "prepared" }));
  const afterStatusCrash = await applyMigration({ dshHome: home });
  assert.equal(afterStatusCrash.ok, true);
  assert.equal(afterStatusCrash.alreadyApplied, true);
  assert.deepEqual(fs.readFileSync(paths.targetLedger), appliedBytes);

  // Simulate death after the backups/manifest were prepared but before the target write.
  fs.unlinkSync(paths.targetLedger);
  fs.writeFileSync(paths.manifest, JSON.stringify({ ...JSON.parse(fs.readFileSync(paths.manifest, "utf8")), status: "prepared" }));
  const resumed = await applyMigration({ dshHome: home });
  assert.equal(resumed.ok, true);
  assert.equal(resumed.applied, true, "resume performs the missing target write");
  assert.equal(JSON.parse(fs.readFileSync(paths.targetLedger, "utf8")).tasks.length, 14, "resume does not duplicate tasks");
});

test("rollback restores both source files byte-for-byte and removes the migrated target", async (t) => {
  const { home, paths } = makeHome(t);
  const skBefore = fs.readFileSync(paths.superKanbanState);
  const tbBefore = fs.readFileSync(paths.taskboardLedger);
  const applied = await applyMigration({ dshHome: home });
  assert.equal(applied.ok, true);
  assert.equal(fs.existsSync(paths.targetLedger), true);
  const rolled = await rollbackMigration({ dshHome: home });
  assert.equal(rolled.ok, true, JSON.stringify(rolled.issue));
  assert.equal(sha(fs.readFileSync(paths.superKanbanState)), sha(skBefore));
  assert.equal(sha(fs.readFileSync(paths.taskboardLedger)), sha(tbBefore));
  assert.equal(fs.existsSync(paths.targetLedger), false);
  assert.equal(JSON.parse(fs.readFileSync(paths.manifest, "utf8")).status, "rolled-back");
  assert.ok(fs.existsSync(path.join(paths.backupsDir, "super-kanban-state.backup.json")));
  assert.ok(fs.existsSync(path.join(paths.backupsDir, "dsh-taskboard.backup.json")));
});

test("unsupported inputs fail clearly, leave sources untouched and never write a target", async (t) => {
  const cases = [
    ["old SK state version", { sk: { ...skFixture, version: 1 } }, "unsupported-super-kanban-version"],
    ["old TB schema", { tb: { ...tbFixture, schemaVersion: 2 } }, "unsupported-taskboard-schema"],
    ["unknown TB status", { tb: { ...tbFixture, tasks: tbFixture.tasks.map((task, i) => i === 0 ? { ...task, status: "blocked" } : task) } }, "unknown-taskboard-status"],
    ["duplicate id", { tb: { ...tbFixture, tasks: tbFixture.tasks.map((task, i) => i === 0 ? { ...task, id: skFixture.tasks[0].id } : task) } }, "duplicate-task-id"],
  ];
  for (const [label, docs, code] of cases) {
    const { home, paths } = makeHome(t, docs);
    const skBefore = fs.readFileSync(paths.superKanbanState);
    const tbBefore = fs.readFileSync(paths.taskboardLedger);
    const result = await applyMigration({ dshHome: home });
    assert.equal(result.ok, false, label);
    assert.ok(result.report.issues.some((issue) => issue.code === code), `${label}: ${JSON.stringify(result.report.issues)}`);
    assert.equal(fs.existsSync(paths.targetLedger), false, label);
    assert.deepEqual(fs.readFileSync(paths.superKanbanState), skBefore, label);
    assert.deepEqual(fs.readFileSync(paths.taskboardLedger), tbBefore, label);
    assert.equal(fs.existsSync(paths.manifest), false, `${label}: no manifest before a valid plan`);
  }
});

test("warnings report unknown urgency/field/orphan blockers while preserving data; duplicate titles stay candidates", () => {
  const tb = structuredClone(tbFixture);
  tb.tasks[0].urgency = "mystery";
  tb.tasks[0].extraThing = { note: "keep me" };
  tb.tasks[0].blockedBy = ["ghost-task"];
  const result = planMigration(skFixture, tb);
  assert.equal(result.ok, true, JSON.stringify(result.report.issues));
  assert.ok(result.report.issues.some((issue) => issue.code === "unknown-urgency"));
  assert.ok(result.report.issues.some((issue) => issue.code === "unknown-task-field"));
  assert.ok(result.report.issues.some((issue) => issue.code === "orphan-blocker"));
  const migrated = result.ledger.tasks.find((task) => task.id === tb.tasks[0].id);
  assert.deepEqual(migrated.legacy.unmapped.extraThing, { note: "keep me" });

  const duplicate = structuredClone(tbFixture);
  duplicate.tasks[0].title = skFixture.tasks[0].title;
  const dup = planMigration(skFixture, duplicate);
  assert.equal(dup.ok, true);
  assert.equal(dup.ledger.tasks.length, 14, "titles are never auto-merged");
  assert.ok(dup.report.dedupeCandidates.some((candidate) => candidate.tasks.length >= 2));
});

test("after apply, deleting both legacy source files (simulated old-plugin uninstall) leaves the unified ledger intact", async (t) => {
  const { home, paths } = makeHome(t);
  const applied = await applyMigration({ dshHome: home, now: () => 1793694532136 });
  assert.equal(applied.ok, true, JSON.stringify(applied.report.issues));
  const before = fs.readFileSync(paths.targetLedger, "utf8");
  fs.rmSync(paths.superKanbanState);
  fs.rmSync(paths.taskboardLedger);
  assert.equal(fs.readFileSync(paths.targetLedger, "utf8"), before, "new ledger is independent of legacy sources");
  const ledger = JSON.parse(before);
  assert.equal(ledger.schemaVersion, 3);
  assert.equal(ledger.tasks.length, 14);
  // A fresh read path (LedgerStore) still opens and loads all tasks with no legacy source present.
  const { LedgerStore } = await import("../lib/host/ledger-store.js");
  const store = new LedgerStore({ filePath: paths.targetLedger });
  await store.load();
  assert.equal(store.snapshot.tasks.length, 14);
});
