#!/usr/bin/env node
/**
 * INT-202 migration CLI.
 *
 *   node scripts/migrate-v3.mjs dry-run [--dsh-home DIR] [--json]
 *   node scripts/migrate-v3.mjs apply [--yes] [--dsh-home DIR]
 *   node scripts/migrate-v3.mjs rollback [--yes] [--dsh-home DIR]
 *
 * Defaults to $DSH_HOME or ~/.dsh. `dry-run` never writes; apply/rollback
 * require an explicit --yes. Source files are read-only except on rollback.
 */
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import {
  applyMigration,
  dryRunMigration,
  migrationPaths,
  planMigration,
  rollbackMigration,
} from "../lib/host/ledger-migration.js";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    "dsh-home": { type: "string" },
    yes: { type: "boolean", default: false },
    json: { type: "boolean", default: false },
    help: { type: "boolean", short: "h", default: false },
  },
});

const command = positionals[0] ?? "dry-run";
const dshHome = values["dsh-home"] ?? process.env.DSH_HOME ?? path.join(os.homedir(), ".dsh");
const paths = migrationPaths(dshHome);

function usage() {
  console.log("用法 / Usage:\n" +
    "  node scripts/migrate-v3.mjs dry-run --dsh-home ~/.dsh\n" +
    "  node scripts/migrate-v3.mjs apply --yes --dsh-home ~/.dsh\n" +
    "  node scripts/migrate-v3.mjs rollback --yes --dsh-home ~/.dsh");
}

if (values.help) { usage(); process.exit(0); }

if (command === "dry-run") {
  const result = await dryRunMigration({ dshHome });
  const out = {
    ok: result.ok,
    report: result.report,
    ...(values.json && result.ledger ? { ledger: result.ledger } : {}),
  };
  console.log(JSON.stringify(out, null, 2));
  process.exitCode = result.ok ? 0 : 1;
} else if (command === "apply") {
  if (!values.yes) {
    console.error("Refusing to write without --yes. Run `dry-run` first and inspect the report.");
    usage();
    process.exit(2);
  }
  const result = await applyMigration({ dshHome });
  console.log(JSON.stringify({
    ok: result.ok,
    applied: result.applied,
    alreadyApplied: result.alreadyApplied,
    target: paths.targetLedger,
    targetRevision: result.targetRevision,
    counts: result.report.counts,
    issues: result.report.issues,
    manifest: result.manifest,
  }, null, 2));
  process.exitCode = result.ok ? 0 : 1;
} else if (command === "rollback") {
  if (!values.yes) {
    console.error("Refusing to roll back without --yes.");
    usage();
    process.exit(2);
  }
  const result = await rollbackMigration({ dshHome });
  console.log(JSON.stringify({ ...result, manifest: paths.manifest }, null, 2));
  process.exitCode = result.ok ? 0 : 1;
} else if (command === "plan") {
  // Internal helper for tests / pipes: dry-run plus the planned ledger.
  const result = await dryRunMigration({ dshHome });
  console.log(JSON.stringify(result, null, 2));
  process.exitCode = result.ok ? 0 : 1;
} else {
  console.error(`unknown command: ${command}`);
  usage();
  process.exit(2);
}
