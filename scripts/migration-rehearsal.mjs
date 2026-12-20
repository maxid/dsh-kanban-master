#!/usr/bin/env node
/**
 * INT-207 migration rehearsal. Uses a TEMP DSH home only (never the real one):
 * copy both fixtures, dry-run, apply, verify, second apply (idempotent),
 * rollback and verify byte hashes. Prints a JSON summary.
 */
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";

import { applyMigration, dryRunMigration, migrationPaths, rollbackMigration } from "../lib/host/ledger-migration.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sha = (value) => createHash("sha256").update(value).digest("hex");
const home = await fsp.mkdtemp(path.join(os.tmpdir(), "kanban-migration-rehearsal-"));
const paths = migrationPaths(home);
try {
  await fsp.mkdir(path.dirname(paths.superKanbanState), { recursive: true });
  const skBytes = await fsp.readFile(path.join(root, "tests/fixtures/legacy/super-kanban-state-v2.json"));
  const tbBytes = await fsp.readFile(path.join(root, "tests/fixtures/legacy/dsh-taskboard-ledger-v1.json"));
  await fsp.writeFile(paths.superKanbanState, skBytes);
  await fsp.writeFile(paths.taskboardLedger, tbBytes);
  // Auxiliary files are outside this task-ledger migrator; they must be left untouched.
  const templates = path.join(home, "dsh-taskboard-templates.json");
  const asset = path.join(home, "dsh-taskboard-assets", "rehearsal.bin");
  await fsp.mkdir(path.dirname(asset), { recursive: true });
  await fsp.writeFile(templates, JSON.stringify({ fixture: true }));
  await fsp.writeFile(asset, "attachment-bytes");
  const auxBefore = { templates: sha(await fsp.readFile(templates)), asset: sha(await fsp.readFile(asset)) };

  let t = performance.now(); const dry = await dryRunMigration({ dshHome: home }); const dryMs = performance.now() - t;
  if (!dry.ok || !dry.ledger) throw new Error("dry-run failed: " + JSON.stringify(dry.report.issues));
  t = performance.now(); const first = await applyMigration({ dshHome: home, now: () => Date.now() }); const applyMs = performance.now() - t;
  const targetBytes = await fsp.readFile(paths.targetLedger);
  const ledger = JSON.parse(targetBytes);
  t = performance.now(); const second = await applyMigration({ dshHome: home }); const secondMs = performance.now() - t;
  const auxAfterApply = { templates: sha(await fsp.readFile(templates)), asset: sha(await fsp.readFile(asset)) };
  const afterSecondBytes = await fsp.readFile(paths.targetLedger);
  t = performance.now(); const rollback = await rollbackMigration({ dshHome: home }); const rollbackMs = performance.now() - t;
  const afterRollback = {
    skRestored: sha(await fsp.readFile(paths.superKanbanState)) === sha(skBytes),
    tbRestored: sha(await fsp.readFile(paths.taskboardLedger)) === sha(tbBytes),
    targetRemoved: !fs.existsSync(paths.targetLedger),
    auxUntouched: sha(await fsp.readFile(templates)) === auxBefore.templates && sha(await fsp.readFile(asset)) === auxBefore.asset,
  };
  const fields = ["artifacts", "history", "checklist", "comments", "executions", "evidence", "subtasks", "relations", "sessions"];
  const out = {
    home: "(temporary DSH home; removed after this run)",
    dryRun: { ok: dry.ok, ms: Number(dryMs.toFixed(2)), counts: dry.report.counts, issues: dry.report.issues.length, dedupeCandidates: dry.report.dedupeCandidates.length },
    apply: { ok: first.ok, applied: first.applied, ms: Number(applyMs.toFixed(2)), revision: ledger.revision, tasks: ledger.tasks.length, targetBytes: targetBytes.length, targetSha256: sha(targetBytes) },
    fieldPresence: Object.fromEntries(fields.map((field) => [field, ledger.tasks.filter((task) => task[field] !== undefined).length])),
    topLevel: {
      settingsNamespaces: Object.keys(ledger.settings ?? {}), projects: (ledger.projects ?? []).length, ideas: (ledger.ideas ?? []).length,
      usageKeys: Object.keys(ledger.usage ?? {}).length, scanPresent: ledger.scan !== undefined, legacyVersion: ledger.legacy?.superKanbanVersion,
      taskboardSchemaVersion: ledger.legacy?.taskboardSchemaVersion, externalSync: ledger.externalSync !== undefined,
    },
    secondApply: { ok: second.ok, alreadyApplied: second.alreadyApplied, applied: second.applied, identicalBytes: sha(afterSecondBytes) === sha(targetBytes), ms: Number(secondMs.toFixed(2)) },
    rollback: { ok: rollback.ok, ms: Number(rollbackMs.toFixed(2)), ...afterRollback, auxUntouchedAfterApply: JSON.stringify(auxBefore) === JSON.stringify(auxAfterApply) },
    templatesAssets: "not migrated by INT-202 (out of ledger scope; left unchanged)",
  };
  console.log(JSON.stringify(out, null, 2));
} finally {
  await fsp.rm(home, { recursive: true, force: true });
}
