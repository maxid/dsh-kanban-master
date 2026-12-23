#!/usr/bin/env node
/**
 * SQLite ledger benchmark: 1k / 10k / 100k synthetic tasks.
 * Uses a temporary directory and never reads or writes user data.
 */
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";

import { SqliteLedgerStore } from "../lib/host/sqlite-ledger-store.js";
import { migrateJsonLedgerToSqlite } from "../lib/host/sqlite-migration.js";
import { TaskCenterService } from "../lib/host/task-center.js";

const makeTask = (i) => ({
  schemaVersion: 3,
  id: `t-bench-${String(i).padStart(6, "0")}`,
  title: `Benchmark task ${i}`,
  description: "synthetic benchmark task ".repeat(3),
  prompt: "",
  workspaceId: "ws-benchmark",
  status: i % 5 === 0 ? "todo" : "backlog",
  blocked: false,
  priority: "P2",
  tags: ["bench"],
  origin: "manual",
  lockedFields: [],
  comments: [],
  executions: [],
  version: 1,
  createdAt: 1793694532136,
  updatedAt: 1793694532136,
});

const percentile = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))];

const countsArg = process.argv.find((arg) => arg.startsWith("--counts="));
const counts = countsArg
  ? countsArg.slice("--counts=".length).split(",").map(Number).filter((n) => Number.isInteger(n) && n > 0)
  : [1000, 10000, 100000];
const now = () => 1798000000000;
const results = [];

for (const count of counts) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "kanban-sqlite-bench-"));
  try {
    const filePath = path.join(dir, "ledger.sqlite");
    const backupDir = path.join(dir, "backups");
    const store = new SqliteLedgerStore({
      filePath,
      backupDir,
      maxBackups: 2,
      backupIntervalMs: 24 * 60 * 60_000,
      now,
    });

    const seedStart = performance.now();
    await store.mutate("seed", (draft) => {
      for (let i = 0; i < count; i += 1) draft.tasks.push(makeTask(i));
    });
    const seedMs = performance.now() - seedStart;
    store.close();

    const fileBytes = (await fsp.stat(filePath)).size;
    const loadStart = performance.now();
    const reopened = new SqliteLedgerStore({
      filePath,
      backupDir,
      maxBackups: 2,
      backupIntervalMs: 24 * 60 * 60_000,
      now,
    });
    await reopened.load();
    const loadMs = performance.now() - loadStart;
    const service = new TaskCenterService({ store: reopened, now });
    await service.init();

    const pageStart = performance.now();
    const firstPage = await service.listTasksPage({ limit: 50 });
    const pageMs = performance.now() - pageStart;
    if (firstPage.data.nextCursor === null) throw new Error("benchmark pagination returned no next cursor");
    const page2Start = performance.now();
    const secondPage = await service.listTasksPage({ limit: 50, cursor: firstPage.data.nextCursor });
    const page2Ms = performance.now() - page2Start;
    if (secondPage.data.items.length === 0) throw new Error("benchmark pagination returned an empty second page");

    const durations = [];
    for (let i = 0; i < 40; i += 1) {
      const id = `t-bench-${String((i * 7) % count).padStart(6, "0")}`;
      const started = performance.now();
      await reopened.mutateTask(id, 1, "bench", (task) => {
        task.title = `Updated ${task.title}`;
        task.version = 2;
        task.updatedAt += 1;
      });
      durations.push(performance.now() - started);
    }
    durations.sort((a, b) => a - b);

    const lastId = `t-bench-${String(count - 1).padStart(6, "0")}`;
    const deltaBaseRevision = reopened.snapshot.revision;
    await reopened.mutateTask(lastId, 1, "delta-bench", (task) => {
      task.title = `Delta ${task.title}`;
      task.version = 2;
      task.updatedAt += 1;
    });
    const deltaStart = performance.now();
    const delta = await service.deltaSince(deltaBaseRevision);
    const deltaMs = performance.now() - deltaStart;
    if (delta.data.resync || delta.data.tasks.length !== 1) throw new Error("benchmark delta returned unexpected data");

    const settingsStart = performance.now();
    await reopened.mutate("settings", (draft) => {
      draft.settings = { ...(draft.settings ?? {}), progressSort: "title" };
    });
    const settingsMs = performance.now() - settingsStart;

    const walPath = `${filePath}-wal`;
    const walBytes = fs.existsSync(walPath) ? (await fsp.stat(walPath)).size : 0;

    await service.close();

    // Migration of an equivalent v3 JSON ledger.
    const jsonPath = path.join(dir, "legacy.json");
    const migrationSqlite = path.join(dir, "migrated.sqlite");
    const legacy = { schemaVersion: 3, revision: 7, tasks: Array.from({ length: count }, (_, i) => makeTask(i)) };
    await fsp.writeFile(jsonPath, JSON.stringify(legacy, null, 2) + "\n", "utf8");
    const jsonBytes = (await fsp.stat(jsonPath)).size;
    const migrationStart = performance.now();
    const migration = await migrateJsonLedgerToSqlite({
      jsonPath,
      sqlitePath: migrationSqlite,
      backupDir: path.join(dir, "migration-backups"),
      now,
    });
    const migrationMs = performance.now() - migrationStart;

    results.push({
      tasks: count,
      ledgerMB: Number((fileBytes / 1024 / 1024).toFixed(2)),
      jsonMB: Number((jsonBytes / 1024 / 1024).toFixed(2)),
      seedMs: Number(seedMs.toFixed(1)),
      loadMs: Number(loadMs.toFixed(1)),
      mutateTaskMedianMs: Number(percentile(durations, 0.5).toFixed(1)),
      mutateTaskP95Ms: Number(percentile(durations, 0.95).toFixed(1)),
      settingsMutationMs: Number(settingsMs.toFixed(1)),
      listPageMs: Number(pageMs.toFixed(1)),
      listPage2Ms: Number(page2Ms.toFixed(1)),
      deltaSinceMs: Number(deltaMs.toFixed(2)),
      walMB: Number((walBytes / 1024 / 1024).toFixed(2)),
      migratedTaskCount: migration.taskCount,
      migrationMs: Number(migrationMs.toFixed(1)),
      rssMB: Number((process.memoryUsage().rss / 1024 / 1024).toFixed(0)),
      node: process.version,
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

console.log(JSON.stringify(results, null, 2));
