# Kanban Master

[简体中文](./README.md) · English

A unified task center for DeepSeek Harness: session insights, task orchestration, agent execution, and human acceptance in one board.

> Current version: v0.3.0 (not published to npm); successful end-to-end runs with a real model still need to be verified in a local DSH host.

📖 **Full documentation**: <https://maxid.github.io/dsh-kanban-master/en/> ([简体中文](https://maxid.github.io/dsh-kanban-master/))

![Kanban Master task board](https://raw.githubusercontent.com/maxid/dsh-kanban-master/main/site/public/screenshots/ui-board-light.png)

*Task board with Backlog, Todo, In progress, In review, and Done lanes, the blocked lane, and task cards. See the [product tour](https://maxid.github.io/dsh-kanban-master/en/guide/screenshots) for all views.*

## Features

![Goal-oriented session: Harness drives the goal to completion and restarts it within budget after an unexpected interruption](https://raw.githubusercontent.com/maxid/dsh-kanban-master/main/site/public/diagrams/goal-recovery.en.svg)

- **Goal-oriented sessions (signature feature)**: starting a task creates a Goal session that Harness drives through planning, execution, and verification. Unexpected interruptions restart the original goal within budget (up to 3 times by default, reusing the session); exhausted budgets or human decisions move to Waiting for human, and manual stops do not auto-resume.
- **Sessions into tasks**: scan DSH sessions for goals, evidence, and outputs; incremental scans preserve manual edits, with rule-based analysis by default and optional AI analysis.
- **Board and views**: five-column board plus nine views, with drag transitions, dependency hierarchy, comments, checklists, and execution reports.
- **Task v3 model**: priority, prerequisite gates, blocked and waiting states, schedules, subtasks, version checks, history, and recycle bin.
- **Agent execution**: one-click runs with model, preset, and permission settings; worktree and multi-repo mirror isolation; Codex / Claude Code subagent delegation.
- **Automatic scheduling**: workspace auto serial/parallel or batch execution groups, with leases, startup reconciliation, error classification, retry backoff, and interruption recovery.
- **Human acceptance loop**: only a user can set `done`; review the checklist, changed files, and report, then accept or send back with a reason.
- **Local-first and secure**: local ledger and execution records, owner-only HTTP writes, sensitive-data redaction, and AI features off by default.
- **Multiple surfaces and migration**: full page, sidebar, floating entry, and session header reuse one board; supports import/export, backups, and legacy migration.

## Workflow

![Workflow: confirm workspace → finish requirements and design → agent creates tasks and criteria → run serially or in parallel → human acceptance](https://raw.githubusercontent.com/maxid/dsh-kanban-master/main/site/public/diagrams/workflow.en.svg)

Prompt examples, `kanban_*` tool usage, and serial/parallel guidance are in [Workflow](https://maxid.github.io/dsh-kanban-master/en/guide/workflow).

## Documentation

- **Guides**: [Installation](https://maxid.github.io/dsh-kanban-master/en/guide/installation) · [Getting started](https://maxid.github.io/dsh-kanban-master/en/guide/getting-started) · [Tasks and workspaces](https://maxid.github.io/dsh-kanban-master/en/guide/concepts) · [Execution and acceptance](https://maxid.github.io/dsh-kanban-master/en/guide/execution) · [Transfer](https://maxid.github.io/dsh-kanban-master/en/guide/transfer) · [Backups](https://maxid.github.io/dsh-kanban-master/en/guide/backups) · [Screenshots](https://maxid.github.io/dsh-kanban-master/en/guide/screenshots)
- **Reference**: [Agent tools](https://maxid.github.io/dsh-kanban-master/en/reference/tools) · [HTTP API](https://maxid.github.io/dsh-kanban-master/en/reference/api) · [Settings](https://maxid.github.io/dsh-kanban-master/en/reference/settings) · [Security](https://maxid.github.io/dsh-kanban-master/en/reference/security)
- **Development**: [Architecture](https://maxid.github.io/dsh-kanban-master/en/architecture) · [Contributing](https://maxid.github.io/dsh-kanban-master/en/contributing) · Internal technical specs and design notes: [docs/README.md](./docs/README.md) (Chinese)

## Installation

In DeepSeek Harness, open **Plugins → + Add plugin**, paste the address below, confirm the source and install location, then click **Install**:

```text
github:maxid/dsh-kanban-master
```

Make sure the plugin is enabled, refresh the page, and open **Kanban** from the sidebar. See the [installation guide](https://maxid.github.io/dsh-kanban-master/en/guide/installation) and [getting started guide](https://maxid.github.io/dsh-kanban-master/en/guide/getting-started) for source installs and a first run.

## Requirements

| Dependency | Requirement |
| --- | --- |
| DeepSeek Harness | `^0.3.0-rc.4 \|\| ^0.4.0-rc.1` (verified through 0.4.0-rc.2 workspace environment APIs) |
| Node.js | `>=22.19.0` (DSH bundles Node 24 and runs the plugin inside it; local development and tests support Node 22 LTS and later) |

## Local development

```bash
npm install
npm run build
npm test
npm run bench:ledger          # 1,000-task JSON compatibility benchmark
npm run bench:ledger:sqlite   # 1k / 10k / 100k-task SQLite benchmark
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
