# Kanban Master

[简体中文](./README.md) · English

A unified task center for DeepSeek Harness: session insights, task orchestration, agent execution, and human acceptance in one board.

> Under development (not released, no tag yet). The source currently supports session scanning and task creation, dependencies and schedules, single tasks and execution groups, automatic serial/parallel dispatch, rework request flows, and human acceptance. Successful end-to-end runs with a real model still need to be verified in a local DSH host.

📖 **Full documentation**: <https://maxid.github.io/dsh-kanban-master/en/> ([简体中文](https://maxid.github.io/dsh-kanban-master/))

![Kanban Master task board](https://raw.githubusercontent.com/maxid/dsh-kanban-master/main/site/public/screenshots/ui-board-light.png)

*Task board with Backlog, Todo, In progress, In review, and Done lanes, the blocked lane, and task cards. See the [product tour](https://maxid.github.io/dsh-kanban-master/en/guide/screenshots) for all views.*

## Features

**Highlight · goal-oriented sessions with automatic restart**: when a task starts, the board creates a **Goal** in a dedicated DSH session. DeepSeek Harness keeps planning, executing, and checking against that goal to drive it to completion, instead of sending a single one-off instruction. If the task is interrupted unexpectedly — for example by network issues, rate limits, or a paused goal — the board detects the interruption and automatically restarts the original goal within its retry budget (up to 3 times by default, reusing the original execution session; when the budget is exhausted or a human decision is needed, the task moves to Waiting for human; manually stopped tasks are not restarted automatically).

- **Turn sessions into tasks**: scans DSH sessions (v4 JSONL / SQLite v3) and extracts goals, evidence, outputs, and progress while keeping source sessions for traceability. Incremental scans skip unchanged sessions and preserve manual edits; rule-based extraction is used by default, and AI analysis can be enabled explicitly in settings (budget, timeout, and automatic fallback on failure).
- **Board and views**: a five-column board (Backlog / Todo / In progress / In review / Done) plus Waiting, Projects, List, Hierarchy, Timeline, Schedule, Outputs, and Maintenance — nine views in total. Supports drag-and-drop transitions, search and filters, sorting, dependency hierarchy, a detail drawer, comments, acceptance checklists, and execution reports.
- **Clear task model**: unified Task v3 ledger with priority (P0–P3), prerequisite gates, blocked markers, waiting for human, one-shot and cron schedules, subtasks, locked fields, history, and recycle bin; every state change is version-checked.
- **Agent execution**: tasks can be claimed by a DSH session or started with one click. Supports model priority (task → unified settings → DSH default), presets, permission presets, single-repo worktree and multi-repo mirror isolation, and per-task subagent delegation (Codex / Claude Code). Stop, retry, resume, and interruption recovery are supported, with execution reports kept on the task.
- **Automatic scheduling**: enable In progress → Auto serial / Auto parallel per workspace, or create an execution group for a batch of todos (serial / parallel, concurrency limit, pause / cancel). Includes lease heartbeats, startup reconciliation, error classification, and retry backoff; interrupted runs recover automatically up to 3 times.
- **Human acceptance loop**: only a user can set `done`; review the checklist, changed files, checks, and risks before accepting or sending the task back for rework. Rejection reasons are passed into the next execution prompt.
- **Local-first and secure**: the ledger and execution records live in `$DSH_HOME/dsh-kanban-master.json` on the local machine, and only the owner can write through the HTTP API; comments, prompts, and observations are redacted for sensitive data, and AI features are off by default.
- **Multiple surfaces and migration**: the same board is reused in the full page panel, right sidebar, floating entry, and session header; supports import/export, ledger backup and restore, and migration from `dsh-super-kanban` / `dsh-taskboard`.

## Workflow

Follow a plan-first, then-create, then-run, then-review flow:

1. **Add a workspace**: create or open a project workspace in DSH and confirm it appears under **Projects**; if old data references a workspace missing on this machine, merge it into an existing project or create one from a local directory.
2. **Complete requirements and design**: in a DSH session for the same workspace, settle goals, scope, constraints, module breakdown, technical approach, and acceptance criteria, and keep the requirements and design documents in the repository.
3. **Let an agent generate tasks and acceptance criteria**: have the agent use the plugin's `kanban_*` tools (`kanban_list`, `kanban_create`, and others) to create tasks with descriptions, execution prompts, verifiable checklists (`checklist`), and prerequisites (`blockedBy`); then review them in **Board** / **Hierarchy**.
4. **Choose serial or parallel execution**: for a one-off batch use **Batch Todo → Serial run / Parallel run**; for continuous intake switch the workspace's **In progress** to **Auto serial / Auto parallel**. Prefer serial for dependency chains, and parallel for independent read-only tasks or separate worktrees.
5. **Human acceptance**: when the agent finishes it submits an execution report and the task enters **In review**. Check the checklist, changed files, and checks, then accept or send it back with a reason. Only a user can set `done`.

For detailed steps, prompt examples, and guidance on choosing serial or parallel, see [Workflow](https://maxid.github.io/dsh-kanban-master/en/guide/workflow).

## Documentation

- **Guides**: [Installation](https://maxid.github.io/dsh-kanban-master/en/guide/installation) · [Getting started](https://maxid.github.io/dsh-kanban-master/en/guide/getting-started) · [Tasks and workspaces](https://maxid.github.io/dsh-kanban-master/en/guide/concepts) · [Execution and acceptance](https://maxid.github.io/dsh-kanban-master/en/guide/execution) · [Transfer](https://maxid.github.io/dsh-kanban-master/en/guide/transfer) · [Backups](https://maxid.github.io/dsh-kanban-master/en/guide/backups) · [Screenshots](https://maxid.github.io/dsh-kanban-master/en/guide/screenshots)
- **Reference**: [Agent tools](https://maxid.github.io/dsh-kanban-master/en/reference/tools) · [HTTP API](https://maxid.github.io/dsh-kanban-master/en/reference/api) · [Settings](https://maxid.github.io/dsh-kanban-master/en/reference/settings) · [Security](https://maxid.github.io/dsh-kanban-master/en/reference/security)
- **Development**: [Architecture](https://maxid.github.io/dsh-kanban-master/en/architecture) · [Contributing](https://maxid.github.io/dsh-kanban-master/en/contributing) · Internal technical specs and design notes: [docs/README.md](./docs/README.md) (Chinese)

## Installation

In DeepSeek Harness, open **Plugins → + Add plugin**, paste the address below, confirm the source and install location, then click **Install**:

```text
github:maxid/dsh-kanban-master
```

Make sure the plugin is enabled, refresh the page, and open **Kanban** from the sidebar. For source installation and verification, see the [installation guide](https://maxid.github.io/dsh-kanban-master/en/guide/installation). For a first trial, use an isolated test workspace and follow the [getting started guide](https://maxid.github.io/dsh-kanban-master/en/guide/getting-started) through scanning, executing, accepting, and sending back a read-only task.

## Requirements

| Dependency | Requirement |
| --- | --- |
| DeepSeek Harness | `>=0.3.0-rc.4 <0.4.0-0` |
| Node.js | `>=22.19.0` (DSH bundles Node 24 and runs the plugin inside it; local development and tests support Node 22 LTS and later) |

## Local development

```bash
npm install
npm run build
npm test
npm run bench:ledger   # 1,000-task ledger benchmark
```

- `src/`: TypeScript source; host entry is `src/index.ts`.
- `lib/`: build output (included in the npm package file list).
- `schema/task-v3.schema.json`: Task v3 JSON Schema; `tests/` uses `node --test`; CI is in `.github/workflows/ci.yml`.
- `client.js`: DSH web client panel; `site/`: VitePress documentation site, see [site/README.md](./site/README.md) for development and deployment.

## License and upstream attribution

This repository is **MIT** licensed. It is based on:

- **dsh-taskboard** 0.10.6 (Apache-2.0) — the foundation for the ledger, state machine, execution, and isolation semantics;
- **Super Kanban** 0.12.8 (MIT) — the source of session observation, analysis, and UI capabilities.

Files taken from or adapted from dsh-taskboard keep the Apache-2.0 terms and attribution. See [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md) and [NOTICE](./NOTICE) for details.
