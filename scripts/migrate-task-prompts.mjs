#!/usr/bin/env node
/** Rewrite task.prompt references from legacy dsh-taskboard_* tools to kanban_* in the task center ledger. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { LedgerStore } from "../lib/host/ledger-store.js";
import { rewriteLegacyTaskPrompt } from "../lib/host/prompt-migration.js";

const { values } = parseArgs({ options: { "dsh-home": { type: "string" }, apply: { type: "boolean", default: false } } });
const dshHome = values["dsh-home"] ?? process.env.DSH_HOME ?? path.join(os.homedir(), ".dsh");
const target = path.join(dshHome, "dsh-kanban-master.json");
const store = new LedgerStore({ filePath: target });
await store.load();
const targets = store.snapshot.tasks.filter((task) => typeof task.prompt === "string" && task.prompt.includes("taskboard_"));
let replacements = 0;
for (const task of targets) replacements += (task.prompt.match(/taskboard_/g) ?? []).length;
const report = { target, revision: store.snapshot.revision, tasks: store.snapshot.tasks.length, candidates: targets.length, replacements, applied: false };
if (!values.apply) { console.log(JSON.stringify(report, null, 2)); process.exit(0); }
if (targets.length === 0) { console.log(JSON.stringify({ ...report, applied: false, note: "already migrated" }, null, 2)); process.exit(0); }
const backup = target + ".before-prompt-migration.bak.json";
if (!fs.existsSync(backup)) fs.copyFileSync(target, backup);
const before = store.snapshot.revision;
const out = await store.mutate("migration.prompt_tool_names", (draft) => {
  let changed = 0;
  for (const task of draft.tasks) {
    if (typeof task.prompt !== "string") continue;
    const next = rewriteLegacyTaskPrompt(task.prompt);
    if (next.changed) { task.prompt = next.prompt; changed += 1; }
  }
  return { changed };
});
console.log(JSON.stringify({ ...report, applied: true, changedTasks: out.result.changed, revisionBefore: before, revisionAfter: out.revision, backup }, null, 2));
