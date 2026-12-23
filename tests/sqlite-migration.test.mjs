import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { DatabaseSync } from "node:sqlite";

import {
  migrateJsonLedgerToSqlite,
  migrationMarkerPath,
  rollbackSqliteToJson,
} from "../lib/host/sqlite-migration.js";
import { SqliteLedgerStore } from "../lib/host/sqlite-ledger-store.js";
import { LedgerStore } from "../lib/host/ledger-store.js";
import { parseLedgerV3 } from "../lib/shared/ledger-v3.js";

const execFileAsync = promisify(execFile);
const now = () => 1798000000000;

const makeTask = (i, extra = {}) => ({
  schemaVersion: 3,
  id: `t-${i}`,
  title: `Task ${i}`,
  description: "",
  prompt: "",
  workspaceId: "ws-migrate",
  status: "backlog",
  blocked: false,
  priority: "P2",
  tags: [],
  origin: "manual",
  lockedFields: [],
  comments: [],
  executions: [],
  version: 1,
  createdAt: 1793694532136,
  updatedAt: 1793694532136,
  ...extra,
});

async function fixture(t) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "kanban-sqlite-migrate-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return {
    dir,
    jsonPath: path.join(dir, "dsh-kanban-master.json"),
    sqlitePath: path.join(dir, "dsh-kanban-master.sqlite"),
    backupDir: path.join(dir, "backups"),
  };
}

async function writeLegacyLedger(jsonPath, overrides = {}) {
  const ledger = {
    schemaVersion: 3,
    revision: 7,
    tasks: [
      makeTask(1, {
        status: "in_progress",
        claimedBy: "sess-1",
        comments: [{ id: "c-1", body: "hello", createdAt: 10, author: { kind: "user" } }],
        executions: [{ id: "e-1", outcome: "running", attempt: 2, sessionId: "sess-1", lease: { owner: "host", expiresAt: 20 } }],
      }),
      makeTask(2, { title: "Second", priority: "P1", tags: ["x"] }),
      makeTask(3, { status: "done", completionBasis: "user" }),
    ],
    settings: {
      unified: { locale: "en", maxConcurrent: 3 },
      progressPolicies: { "ws-migrate": "serial" },
      executionGroups: [{ id: "g-1", policy: "serial", taskIds: ["t-1", "t-2"], onFailure: "halt" }],
    },
    scan: { processed: 5 },
    observation: { scan: { state: "idle" } },
    activity: [{ id: "a-1", text: "migrated" }],
    ...overrides,
  };
  const text = JSON.stringify(ledger, null, 2) + "\n";
  await fsp.writeFile(jsonPath, text, "utf8");
  return { ledger, text };
}

test("migration imports the complete v3 ledger, writes byte backup and marker, and is idempotent", async (t) => {
  const f = await fixture(t);
  const { ledger, text } = await writeLegacyLedger(f.jsonPath);
  const sha = crypto.createHash("sha256").update(text).digest("hex");

  const first = await migrateJsonLedgerToSqlite({
    jsonPath: f.jsonPath,
    sqlitePath: f.sqlitePath,
    backupDir: f.backupDir,
    now,
  });
  assert.equal(first.migrated, true);
  assert.equal(first.alreadyMigrated, false);
  assert.equal(first.revision, 7);
  assert.equal(first.taskCount, 3);
  assert.equal(first.sha256, sha);
  assert.ok(fs.existsSync(first.backupPath));
  assert.equal(await fsp.readFile(first.backupPath, "utf8"), text);
  assert.ok(first.backupPath.startsWith(f.backupDir + path.sep));
  assert.ok(first.backupPath.endsWith(".bak.json"));

  const markerPath = migrationMarkerPath(f.jsonPath);
  assert.equal(first.markerPath, markerPath);
  const marker = JSON.parse(await fsp.readFile(markerPath, "utf8"));
  assert.equal(marker.sqlitePath, f.sqlitePath);
  assert.equal(marker.revision, 7);
  assert.equal(marker.taskCount, 3);
  assert.equal(marker.sha256, sha);
  assert.equal(marker.backupPath, first.backupPath);
  assert.equal(await fsp.readFile(f.jsonPath, "utf8"), text, "legacy JSON stays untouched");

  const store = new SqliteLedgerStore({ filePath: f.sqlitePath, jsonPath: f.jsonPath });
  t.after(() => store.close());
  const loaded = await store.load();
  assert.deepEqual(loaded, parseLedgerV3(structuredClone(ledger)));
  assert.deepEqual(loaded.tasks.map((task) => task.id), ["t-1", "t-2", "t-3"]);
  assert.equal(loaded.revision, 7);
  assert.deepEqual(loaded.settings.progressPolicies, { "ws-migrate": "serial" });
  assert.equal(loaded.tasks[0].executions[0].lease.expiresAt, 20);
  assert.deepEqual(loaded.tasks[0].comments, [{ id: "c-1", body: "hello", createdAt: 10, author: { kind: "user" } }]);

  const second = await migrateJsonLedgerToSqlite({
    jsonPath: f.jsonPath,
    sqlitePath: f.sqlitePath,
    backupDir: f.backupDir,
    now,
  });
  assert.equal(second.migrated, false);
  assert.equal(second.alreadyMigrated, true);
  assert.equal(second.taskCount, 3);
  const reopened = new SqliteLedgerStore({ filePath: f.sqlitePath, jsonPath: f.jsonPath });
  t.after(() => reopened.close());
  await reopened.load();
  assert.deepEqual(reopened.snapshot.tasks.map((task) => task.id), ["t-1", "t-2", "t-3"]);
});

test("SQLite store auto-migrates legacy JSON on first load and ignores it once SQLite exists", async (t) => {
  const f = await fixture(t);
  const { ledger } = await writeLegacyLedger(f.jsonPath);
  const store = new SqliteLedgerStore({ filePath: f.sqlitePath, jsonPath: f.jsonPath });
  t.after(() => store.close());
  const loaded = await store.load();
  assert.deepEqual(loaded, parseLedgerV3(structuredClone(ledger)));
  assert.ok(fs.existsSync(f.sqlitePath));

  // Mutate SQLite, then change legacy JSON: existing DB must win and never be re-imported.
  await store.mutate("sqlite-write", (draft) => {
    draft.tasks[0].title = "SQLite title";
    draft.tasks[0].version = 2;
  });
  await fsp.writeFile(f.jsonPath, JSON.stringify({ schemaVersion: 3, revision: 1, tasks: [] }), "utf8");
  const reopened = new SqliteLedgerStore({ filePath: f.sqlitePath, jsonPath: f.jsonPath });
  t.after(() => reopened.close());
  await reopened.load();
  assert.equal(reopened.snapshot.revision, 8);
  assert.equal(reopened.snapshot.tasks[0].title, "SQLite title");
});

test("store allows a fresh SQLite path when no legacy JSON exists", async (t) => {
  const f = await fixture(t);
  const store = new SqliteLedgerStore({ filePath: f.sqlitePath, jsonPath: f.jsonPath });
  t.after(() => store.close());
  const loaded = await store.load();
  assert.deepEqual(loaded.tasks, []);
  assert.equal(loaded.revision, 0);
  assert.equal(fs.existsSync(f.jsonPath), false);
});

test("corrupt or unsupported legacy JSON fails without creating SQLite or touching JSON", async (t) => {
  for (const [content, code] of [
    ["{not json", "invalid-json"],
    [JSON.stringify({ schemaVersion: 4, revision: 0, tasks: [] }), "unsupported-schema"],
    [JSON.stringify({ schemaVersion: 3, revision: 0, tasks: [{ id: "x" }] }), "invalid-ledger"],
  ]) {
    const f = await fixture(t);
    await fsp.writeFile(f.jsonPath, content, "utf8");
    const store = new SqliteLedgerStore({ filePath: f.sqlitePath, jsonPath: f.jsonPath });
    t.after(() => store.close());
    await assert.rejects(() => store.load(), (error) => error.code === code);
    assert.equal(fs.existsSync(f.sqlitePath), false, `SQLite file must not be created for ${code}`);
    assert.equal(await fsp.readFile(f.jsonPath, "utf8"), content);
    const leftovers = (await fsp.readdir(f.dir)).filter((name) => name.includes("migrating") || name.endsWith(".tmp"));
    assert.deepEqual(leftovers, []);
  }
});

test("rollback exports SQLite state to v0.1-readable JSON, backs up JSON, and removes SQLite files", async (t) => {
  const f = await fixture(t);
  const { text: legacyText } = await writeLegacyLedger(f.jsonPath);
  const store = new SqliteLedgerStore({ filePath: f.sqlitePath, jsonPath: f.jsonPath });
  t.after(() => store.close());
  await store.load();
  await store.mutate("after-migration", (draft) => {
    draft.tasks[0].title = "Changed in SQLite";
    draft.tasks[0].version = 2;
    draft.settings.unified.locale = "zh";
  });
  const expected = structuredClone(store.snapshot);
  store.close();

  const result = await rollbackSqliteToJson({
    sqlitePath: f.sqlitePath,
    jsonPath: f.jsonPath,
    backupDir: f.backupDir,
    now,
  });
  assert.equal(result.ok, true);
  assert.equal(result.revision, 8);
  assert.equal(result.taskCount, 3);
  assert.ok(result.backupPath && fs.existsSync(result.backupPath));
  assert.equal(await fsp.readFile(result.backupPath, "utf8"), legacyText);
  assert.equal(fs.existsSync(f.sqlitePath), false);
  assert.equal(fs.existsSync(f.sqlitePath + "-wal"), false);
  assert.equal(fs.existsSync(f.sqlitePath + "-shm"), false);
  assert.equal(fs.existsSync(migrationMarkerPath(f.jsonPath)), false);

  const legacyStore = new LedgerStore({ filePath: f.jsonPath });
  const restored = await legacyStore.load();
  assert.deepEqual(restored, expected);
  assert.equal(restored.tasks[0].title, "Changed in SQLite");
  assert.equal(restored.settings.unified.locale, "zh");

  // Both stores remain interoperable through v3 JSON after rollback.
  const v3 = parseLedgerV3(JSON.parse(await fsp.readFile(f.jsonPath, "utf8")));
  assert.deepEqual(v3.tasks.map((task) => task.id), ["t-1", "t-2", "t-3"]);
});

test("rollback CLI supports --out without deleting the SQLite source", async (t) => {
  const f = await fixture(t);
  await writeLegacyLedger(f.jsonPath);
  const store = new SqliteLedgerStore({ filePath: f.sqlitePath, jsonPath: f.jsonPath });
  t.after(() => store.close());
  await store.load();
  store.close();
  const out = path.join(f.dir, "export.json");
  const { stdout } = await execFileAsync(process.execPath, [
    path.resolve("scripts/rollback-sqlite.mjs"),
    "--sqlite", f.sqlitePath,
    "--out", out,
  ], { cwd: process.cwd() });
  const report = JSON.parse(stdout);
  assert.equal(report.ok, true);
  assert.equal(report.out, out);
  assert.ok(fs.existsSync(out));
  assert.ok(fs.existsSync(f.sqlitePath));
  const parsed = parseLedgerV3(JSON.parse(await fsp.readFile(out, "utf8")));
  assert.equal(parsed.tasks.length, 3);
});
