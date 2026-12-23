# SQLite Ledger Migration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move the Kanban Master ledger from whole-file JSON rewrites to a SQLite-backed storage with automatic, reversible migration from v0.1.0 JSON and compatible JSON export/import/backup behavior.

**Architecture:** Keep the existing `LedgerStore` API as the write boundary. Add an internal copy-on-write draft so existing `mutate(draft)` callers keep working without cloning the whole ledger, add `SqliteLedgerStore` behind the same interface, import legacy JSON once on startup into a temporary SQLite file with verification and byte-level backup, and keep the JSON store as the compatibility/rollback path.

**Tech Stack:** TypeScript, Node.js `node:sqlite` (`DatabaseSync`), Node test runner, existing VitePress docs.

---

### Task 1: Copy-on-write ledger draft

**Files:**
- Create: `src/host/cow-draft.ts`
- Test: `tests/cow-draft.test.mjs`

- [ ] Write failing tests for: nested object/array writes produce a materialized plain ledger while leaving the base ledger untouched; array push/splice/filter assignment, `Object.keys`/`delete`/`Object.assign`, nested array method writes, failed mutation leaves base unchanged, and `unwrapCLone` handles proxy values.
- [ ] Run `npm run build && node --test tests/cow-draft.test.mjs` and verify failures are for the missing module/API.
- [ ] Implement `createCowDraft(base)` returning `{ draft, materialize }` and `clonePlain(value)`. Use recursive proxies with lazy shallow shadows; propagate child changes to the root; unwrap proxy values on assignment; preserve base object identity for untouched values.
- [ ] Add tests for mutation returning proxy-derived values and `JSON.stringify(draft)`.
- [ ] Run the targeted test and commit `feat(storage): add copy-on-write ledger draft`.

### Task 2: SQLite ledger store core

**Files:**
- Create: `src/host/sqlite-ledger-store.ts`
- Modify: `src/host/ledger-store.ts` (export shared `LedgerStoreLike` interface and `clonePlain` hook only if needed)
- Test: `tests/sqlite-ledger-store.test.mjs`

- [ ] Write failing tests covering: empty DB creates v3 ledger; CRUD/mutation persists revision and task rows; reopen reloads identical ledger; stale `ifVersion` conflicts before writes; invalid/throwing mutations leave DB and snapshot unchanged; concurrent mutations serialize; settings/top-level fields round-trip; task order survives splice/replacement; WAL mode is enabled; change log records revision and changed IDs; `subscribe` receives committed snapshots; `mutateTask` supports second-draft arguments that update settings.
- [ ] Run targeted tests and confirm missing API failure.
- [ ] Implement `SqliteLedgerStore implements LedgerStoreLike` using `node:sqlite` `DatabaseSync`, schema `meta`, `tasks`, `task_changes`, indexes on `(workspace_id,status,trashed_at,updated_at)`; configure `journal_mode=WAL`, `synchronous=NORMAL`, `foreign_keys=ON`, `busy_timeout=5000`.
- [ ] Persist only changed task rows using identity/ID diff from materialized COW draft; persist `meta.doc` (ledger without tasks), `meta.task_order`, revision and change log in one `BEGIN IMMEDIATE` transaction; validate changed tasks and ledger shape before write.
- [ ] Implement row-level `mutateTask` fast path while keeping full `draft` argument behavior; maintain task maps for O(1) lookup and preserve `LedgerVersionConflictError` / `LedgerTaskNotFoundError`.
- [ ] Add optional `close()` and ensure unhandled listener errors do not break commits; test 10k/100k mutation timing smoke assertion.
- [ ] Run targeted and full tests, commit `feat(storage): add SQLite ledger store`.

### Task 3: JSON → SQLite automatic migration and rollback

**Files:**
- Create: `src/host/sqlite-migration.ts`
- Create: `scripts/rollback-sqlite.mjs`
- Modify: `package.json` (add rollback script)
- Test: `tests/sqlite-migration.test.mjs`

- [ ] Write failing tests for: missing JSON creates empty SQLite ledger; legacy JSON imports all tasks/settings/nested histories exactly; task order/version/revision preserved; pre-migration backup bytes match; marker written; second load is idempotent with no duplicate tasks; corrupt JSON and unsupported schema fail without creating/overwriting SQLite; interrupted/temp migration failure leaves target SQLite absent and JSON untouched; rollback exports v3 JSON readable by v0.1 JSON store, backs up existing JSON, and removes SQLite files only after successful export.
- [ ] Run targeted tests and verify failures.
- [ ] Implement `migrateJsonLedgerToSqlite({ jsonPath, sqlitePath, backupDir, now })` using a temp SQLite DB, parse/validate JSON first, write all data in one transaction, read back and deep-compare every task/doc/order/revision, checkpoint/close/rename, write marker and byte backup, leave original JSON untouched.
- [ ] Implement `SqliteLedgerStore.load()` auto-migration when SQLite absent and legacy JSON exists; if SQLite already exists, ignore legacy JSON; if only JSON exists and corrupt, throw `LedgerFormatError` without touching files.
- [ ] Implement `rollbackSqliteToJson` and CLI `node scripts/rollback-sqlite.mjs --dsh-home <dir> [--out <file>]` with safety copy and post-export validation.
- [ ] Run targeted tests and commit `feat(storage): migrate v3 JSON ledger to SQLite with rollback`.

### Task 4: Wire production storage and compatible backups

**Files:**
- Modify: `src/host/ledger-store.ts` / `src/host/task-center.ts` / `src/host/transfer.ts` / `src/index.ts`
- Create: `src/host/ledger-open.ts`
- Modify: `client.js` only if backup/restore UI labels need extension
- Test: `tests/sqlite-integration.test.mjs`, `tests/task-center-api.test.mjs`

- [ ] Write failing tests for `openLedgerStore({ dshHome })` selecting SQLite when available/after migration, preserving JSON store for explicit JSON test fixtures; `TaskCenterService` works identically against SQLite store; legacy `.bak.json` backups remain listed/restorable; SQLite backups (`.bak.sqlite`) are created at bounded intervals/forced on import and restore; import/export round-trips v3 JSON between JSON and SQLite stores; backup restore refuses live queued/running work and pauses restored work.
- [ ] Implement `LedgerStoreLike` type updates and have `index.ts` use `openLedgerStore({ dshHome })` (default SQLite file `$DSH_HOME/dsh-kanban-master.sqlite`, legacy JSON backup/migration marker retained).
- [ ] Implement bounded SQLite backup snapshots with `VACUUM INTO`/safe logical restore, legacy `.bak.json` read compatibility, and update task-center backup validation to allow `.bak.sqlite` while preserving `.bak.json` checks.
- [ ] Run targeted tests and full suite; commit `feat(storage): use SQLite ledger in host with backup compatibility`.

### Task 5: Incremental query/change API and client refresh

**Files:**
- Modify: `src/host/task-center.ts`, `src/host/task-center-http.ts`, `client.js`
- Test: `tests/task-center-api.test.mjs`, `tests/ui-browser.test.mjs`

- [ ] Add failing API tests for `/kanban-master/api/tasks?status=&workspaceId=&limit=&cursor=` pagination, `/kanban-master/api/changes?since=` returning revision + upserted/deleted task IDs, and task detail by ID; verify old `/state` and `/events` responses remain compatible.
- [ ] Implement store-backed change log querying and paginated task listing in `TaskCenterService` / HTTP without changing existing command semantics.
- [ ] Add failing browser test that SSE `change` event patches only changed tasks instead of refetching full `/state` (request count/payload assertion), while initial load still works and external state reconciliation is preserved.
- [ ] Implement incremental client refresh in `client.js` with fallback to full `/state` when `since` is too old or request fails.
- [ ] Run targeted and full tests; commit `feat(storage): add incremental task change API and refresh`.

### Task 6: Benchmarks, docs, and release notes

**Files:**
- Create/modify: `scripts/bench-ledger-sqlite.mjs`, `docs/CONTRACT.md`, `docs/adr/0002-sqlite-ledger-migration.md`, `CHANGELOG.md`, `README.md`, `README.en.md`

- [ ] Add SQLite benchmark script measuring 1k/10k/100k task load, single-row update, paginated query, migration time, DB/WAL size and memory; record results in a docs report.
- [ ] Update contract/migration docs with SQLite path, auto-migration, rollback command, backup formats and compatibility window; update ADR status once implemented.
- [ ] Run `npm run build`, full `npm test`, SQLite benchmark, and docs checks; commit `docs(storage): document SQLite migration and benchmark`.
