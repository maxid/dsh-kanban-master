#!/usr/bin/env node
/**
 * INT-201 ledger benchmark: 1,000-task ledger, load time and 40 single-task
 * mutations through the one serialized write path. Uses a temp directory; no
 * user data is read or written.
 */
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";

import { LedgerStore } from "../lib/host/ledger-store.js";

const makeTask = (i) => ({
  schemaVersion: 3,
  id: `t-bench-${String(i).padStart(4, "0")}`,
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

const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "kanban-master-bench-"));
try {
  const filePath = path.join(dir, "ledger.json");
  const store = new LedgerStore({ filePath, maxBackups: 2 });
  await store.mutate("seed", (draft) => {
    for (let i = 0; i < 1000; i += 1) draft.tasks.push(makeTask(i));
  });
  const bytes = (await fsp.stat(filePath)).size;

  const loadStart = performance.now();
  const reopened = new LedgerStore({ filePath, maxBackups: 2 });
  await reopened.load();
  const loadMs = performance.now() - loadStart;

  const durations = [];
  for (let i = 0; i < 40; i += 1) {
    const id = `t-bench-${String(i * 7 % 1000).padStart(4, "0")}`;
    const start = performance.now();
    await reopened.mutateTask(id, 1, "bench", (task) => {
      task.title = `Updated ${task.title}`;
      task.version = 2;
      task.updatedAt += 1;
    });
    durations.push(performance.now() - start);
  }
  durations.sort((a, b) => a - b);
  const report = {
    tasks: reopened.snapshot.tasks.length,
    ledgerBytes: bytes,
    loadMs: Number(loadMs.toFixed(2)),
    mutations: durations.length,
    totalMs: Number(durations.reduce((a, b) => a + b, 0).toFixed(2)),
    medianMs: Number(percentile(durations, 0.5).toFixed(2)),
    p95Ms: Number(percentile(durations, 0.95).toFixed(2)),
    maxMs: Number(durations.at(-1).toFixed(2)),
    node: process.version,
  };
  console.log(JSON.stringify(report, null, 2));
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
