# Third-party notices

`dsh-kanban-master` is distributed under the **MIT License** (see [LICENSE](./LICENSE)).
It is the planned unified successor to two existing DSH task-board plugins. Their
terms and attribution are preserved here and in [NOTICE](./NOTICE).

## dsh-taskboard (Apache-2.0)

- Source: <https://github.com/cloader/dsh-taskboard> (fork used for analysis: <https://github.com/maxid/dsh-taskboard>)
- Analyzed base: 0.10.6, `dev` commit `92acb31`
- License: Apache License 2.0 — full text at [LICENSES/Apache-2.0.txt](./LICENSES/Apache-2.0.txt)
- The upstream repository has no separate `NOTICE` file.
- Role: the unified ledger, state machine, execution engine and worktree
  isolation follow its semantics; later milestones may copy or adapt code.
- Any copied or modified files keep the Apache-2.0 terms and attribution; the
  modification is noted in the file header and this document.

## Super Kanban (MIT)

- Source: <https://github.com/topmindspace/dsh-super-kanban>
- Analyzed fork: <https://github.com/maxid/dsh-super-kanban> at `643d7c9` (0.12.8)
- License: MIT — see [LICENSE](./LICENSE)
- Role: session observation, AI/rules analysis, evidence and multi-surface UI
  follow its capabilities; later milestones may copy or adapt code under its
  MIT terms. Copyright (c) 2026 TopMindSpace.

## Current status (M0 scaffold)

The M0 scaffold is newly written code and contains no copied upstream source.
These notices are established now so later ports start from a clear,
auditable license baseline.
