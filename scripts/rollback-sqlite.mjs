#!/usr/bin/env node
/**
 * Roll back the SQLite ledger to v0.1.0-compatible v3 JSON.
 *
 * Examples:
 *   node scripts/rollback-sqlite.mjs --dsh-home "$DSH_HOME"
 *   node scripts/rollback-sqlite.mjs --sqlite /path/dsh-kanban-master.sqlite --out /tmp/export.json
 */
import path from "node:path";
import { rollbackSqliteToJson } from "../lib/host/sqlite-migration.js";

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const raw = argv[i];
    if (!raw.startsWith("--")) throw new Error(`unexpected argument: ${raw}`);
    const key = raw.slice(2);
    if (key === "help") { args.help = true; continue; }
    const value = argv[i + 1];
    if (value === undefined || value.startsWith("--")) throw new Error(`missing value for --${key}`);
    args[key] = value;
    i += 1;
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log("Usage: node scripts/rollback-sqlite.mjs --dsh-home <dir> [--out <file>] [--backup-dir <dir>]");
    console.log("       node scripts/rollback-sqlite.mjs --sqlite <file> [--json <file>] [--out <file>]");
    return;
  }
  const home = args["dsh-home"] ?? process.env.DSH_HOME;
  const sqlitePath = path.resolve(args.sqlite ?? (home ? path.join(home, "dsh-kanban-master.sqlite") : ""));
  if (!args.sqlite && !home) throw new Error("--sqlite or --dsh-home is required");
  const jsonPath = args.json ?? (home ? path.join(home, "dsh-kanban-master.json") : undefined);
  const backupDir = args["backup-dir"] ?? (home ? path.join(home, "backups") : undefined);
  const out = args.out ? path.resolve(args.out) : undefined;
  const result = await rollbackSqliteToJson({ sqlitePath, jsonPath, backupDir, out });
  console.log(JSON.stringify(result, null, 2));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
