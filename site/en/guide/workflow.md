# Workflow

Kanban Master works best as an execution and acceptance board for work that has already been planned: confirm a workspace, finish requirements and design, let an agent generate tasks and acceptance criteria with the plugin tools, then choose serial or parallel execution and review each result yourself.

<img src="/diagrams/workflow.en.svg" alt="Workflow: confirm a workspace, finish requirements and design, let an agent create cards, run serially or in parallel, then review and accept or send back" width="1200" height="480">

## 1. Add and confirm the workspace

1. Create or open a project workspace in DSH, make sure the plugin is enabled, and refresh the board.
2. Open **Projects** and confirm the workspace appears; note its name and path.
3. If imported data or old tasks refer to a workspace missing on this machine, merge it into an existing workspace, or enter a local directory / use **Choose directory** to create a workspace and merge into it.

A workspace is the boundary for task ownership, execution directory, isolation, and automatic scheduling. Tasks can only depend on prerequisites in the same workspace, and agent claims and runs are validated against the workspace.

## 2. Complete requirements and design first

In a DSH session for the same workspace, settle the plan before creating cards:

- define goals, scope, constraints, and explicit non-goals;
- break the work into modules or deliverables and note prerequisites;
- produce the technical approach, interface or data design, acceptance criteria, and main risks;
- keep the requirements and design documents in the workspace repository (for example under `docs/`) so later agents can read them.

The more concrete these outputs are, the better the generated task list will be. If requirements or design are still open, use DSH to discuss and review them first instead of turning unresolved questions into execution tasks.

## 3. Let an agent generate the task list and acceptance criteria

Start or continue an agent in the same workspace and ask it to organize tasks through the plugin's `kanban_*` tools. You can hand the agent a prompt like this, replacing the workspace, requirements, and design paths with your own:

```text
Using the requirements spec and design documents in this workspace, organize tasks with Kanban Master's kanban_* tools:
1. Call kanban_list first to check existing tasks in this project and avoid duplicates.
2. Use kanban_create for each independently reviewable work item, filling workspaceId (current workspace id or directory path), urgency, description, prompt, and checklist (verifiable acceptance criteria).
3. Use blockedBy to express prerequisites while keeping the same-project dependency graph acyclic.
4. Summarize the task list, dependency order, and open questions when finished. Do not mark any task as done.
```

The agent will typically work in this order (see [Agent tools](../reference/tools) for full parameters and error codes):

- `kanban_list` / `kanban_get`: read existing tasks first to avoid duplicates;
- `kanban_create`: create tasks with checklists (`checklist`, up to 30 items of at most 200 characters each), execution prompts (`prompt`), and prerequisites (`blockedBy`); `urgency` is `urgent`, `normal`, or `relaxed`, mapping to P0, P1, or P3;
- `kanban_update` / `kanban_checklist`: edit descriptions and add or adjust acceptance items with `ifVersion`;
- `kanban_comment_add`: record splitting rationale or questions for the user.

Acceptance criteria must be observable and verifiable, such as "the endpoint returns the agreed fields", "all listed tests pass", or "docs are updated and examples run" — avoid vague items like "finish the feature". New tasks go to **Todo** by default; a task explicitly created in `backlog` must be moved to Todo before a batch run can select it.

Review the result before running:

- check titles, priorities, checklists, and prompts in **Board** and **List**;
- check `blockedBy` ordering in **Hierarchy**;
- adjust tasks directly in the UI if needed. Agents cannot set `done`, and owner-managed execution configuration cannot be changed through `kanban_update` after creation.

## 4. Choose serial or parallel execution

There are two ways to start work, depending on whether you are pushing one batch or continuously feeding new cards.

### One-off batch: Batch Todo → Serial / Parallel run

1. Select the target workspace at the top of the board.
2. Click **Serial run** or **Parallel run** next to **Batch Todo**.
3. Review the previewed list, order, and versions, then confirm.

The preview covers **all runnable Todos in the selected workspace**, regardless of the current search or filters. Scheduled, blocked, waiting-for-human, claimed, running/retrying, or already reserved tasks are excluded. Tasks created after confirmation are not added to that execution group.

- **Serial group**: follows the board's current sort order while honoring dependencies; by default the next task starts only after the previous one reaches **In review**; stricter dependency gates still wait for their prerequisites.
- **Parallel group**: up to 2 tasks per group and 3 globally by default. Read-only tasks can overlap, and tasks in separate worktrees can overlap; unisolated write tasks in the same workspace still run one at a time. If worktree preparation fails, the task does not fall back to in-place writes.

Track groups in **Maintenance → Execution groups** and pause or cancel later dispatch there. Pausing or cancelling does not stop sessions that are already running.

### Continuous scheduling: In progress → Auto serial / Auto parallel

Use this when new cards should be picked up automatically after entering **In progress**:

1. Select the execution workspace at the top of the board.
2. Switch **In progress** from **Manual** to **Auto serial** or **Auto parallel**.
3. Review the preview and confirm; an empty list is allowed.

After enabling, eligible cards dragged into **In progress** enter the workspace queue, and the setting is saved per workspace. Closing the board does not stop scheduling, but the DSH host must keep running.

- **Auto serial**: runs in the board's current lane sort order; the next task starts as soon as the previous run finishes and releases the slot, without waiting for acceptance; unmet prerequisites still wait; when an earlier card terminates, stops auto-retrying, or waits for human input, later cards continue serially, and a terminated card that rejoins runs according to the current sort (if earlier, it runs first). **Clear waiting** in the top action bar removes waiting flags for the selected workspace, resets retry budgets, and re-queues failed tasks that can be retried automatically; `canceled` cards from clicking **Stop** on the board are not retried automatically but do not block later tasks. In an auto-execution workspace, an In progress card can also be re-queued from task details with **Rejoin auto queue**;
- **Auto parallel**: bounded by the global concurrency limit in Unified Settings (default 3); writes to the same directory queue, and worktrees can provide isolation.
- **Not picked up automatically**: scanned session tasks, manually blocked tasks, claimed tasks, tasks waiting for human input, and manually stopped tasks.
- **Recovery**: every run creates a goal-oriented session (Goal) that Harness drives to completion; interrupted sessions can resume automatically up to 3 times, after which human confirmation is required.
- **Back to Manual**: pauses the workspace's automatic queue and keeps queued items; running sessions continue.

### How to choose

- A chain with a clear order where each item depends on the previous output: use **serial**.
- Independent items that are mostly read-only or use separate worktrees: use **parallel**.
- Items that all write to the same directory without isolation: parallel mode still serializes writes; add prerequisites or use worktrees first.
- Unsure? Run one card manually or use serial, verify the prompt and acceptance criteria, then widen the batch.

## 5. Run, review, and send back

- The agent runs the task against a goal (Goal) in a fresh or reused DSH session, with Harness driving the goal to completion, then submits an execution report (summary, changed files, checks, artifacts, risk) and moves the task to **In review**.
- Check files and reports in **Outputs**, then verify each checklist item in the task details. Click **Accept** when everything matches; this is the only way a task becomes **Done**.
- If the result misses a criterion, click **Send back** with reproduction steps, actual result, and expected result. The reason is included in the next execution prompt, and the task goes through review again after the rerun.
- **Stop** pauses the current Goal and cancels the current turn without archiving or hiding the session; the task stays in its lane and can be retried or resumed later.
- Use **Timeline** to inspect comments, runs, outputs, and status changes, and **Inbox** to handle reviews, waiting-for-human items, blocked tasks, and attention items.

## 6. Optional: collect tasks from existing sessions

If you already have many DSH work sessions, open **Projects** and click **Scan this workspace** to collect goals, evidence, and outputs into Backlog tasks, then curate them and add acceptance criteria before following the flow above. Scanning never starts a run and preserves your manual edits. See [Tasks and workspaces](./concepts).

For migrating old data or moving devices, see [Import and export](./transfer) and [Backup and restore](./backups).
