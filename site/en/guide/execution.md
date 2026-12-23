# Execution and acceptance

A successful agent run moves the card to In review. Only a human can accept the result and mark it Done.

## Goal-oriented sessions and automatic restart

**Starting a task creates a goal-oriented session.** The board creates a Goal in a dedicated DSH session and submits the task prompt as its objective to DeepSeek Harness. Harness keeps planning, executing, and checking against that goal to drive it to completion, instead of sending a single one-off instruction. Once the goal reaches `complete`, the task moves to In review.

If the task is interrupted by network issues, rate limits, a host restart, or an unexpected session break, the board keeps the original execution session and goal record, and automatically restarts the original goal within the retry/recovery budget (up to 3 times by default, reusing the session without resending the task prompt). When the budget is exhausted, the goal is paused or blocked, or its rounds run out, the task moves to Waiting for human. Manually stopped tasks are not restarted automatically; after checking the session, retry manually to continue the original goal.

<img src="/diagrams/goal-recovery.en.svg" alt="Starting a task creates a Goal session driven to completion by Harness; unexpected interruptions restart the original goal within budget, while exhausted budgets or manual stops wait for a human" width="1200" height="520" loading="lazy">

## Run one task

Check the prompt, workspace, permissions and prerequisites. Drag a Backlog or Todo card to In progress or select **Run now** in its details. **This starts a separate session and uses model quota.** Archiving the source session does not prevent the task from starting. To plan without running, move the card to Todo.

New sessions use the task title. Resuming preserves existing titles. In manual mode, queued cards move to In progress once the session starts. To run later, set a one-time or recurring schedule and check the next run in Schedule. A due date alone does not start a run.

Leave the task model blank to use the model in Maintenance → Unified settings. If both are blank, the task follows the current DSH default. Each run reads the default again and records the model used in the task's execution history.

You can also choose a **subagent** when creating or editing a task: Codex or Claude Code (the matching DSH subagent plugin must be enabled). The board instructs the task session to delegate the main work through `subagent_codex` / `subagent_claude_code`. Subagents run once without inheriting the parent conversation; the parent session then checks the result and submits the execution report. If the subagent tool is unavailable or fails, the task fails instead of silently doing the work in the main agent. Changing the task's subagent starts a fresh session on the next retry or run.

<img src="/state-machine.svg" alt="Backlog, Todo, In progress, In review and finally Done after acceptance" width="1200" height="520">

## Keep In progress running

Select the workspace at the top of the board. Change In progress from Manual to Auto serial or Auto parallel and confirm the list. The setting persists for that workspace. Even if the list is empty, subsequent drops enter the lane immediately and show their queue status. The board can close while the DSH host keeps running.

- **Auto serial:** runs in the board's current lane sort order (changing the sort at the top also reorders the queue). The next run starts when the previous run ends; unmet dependencies still apply. When an earlier card terminates, stops retrying, or is waiting for human input, later cards continue serially; only cards that are running/queued or still waiting for their own scheduled retry occupy the serial slot. A terminated card that rejoins the auto queue re-enters in current lane order: if it sorts earlier, it runs before later cards once the current run ends.
- **Auto parallel:** the global limit in Maintenance defaults to three. Read-only tasks can overlap, as can tasks in separate Git worktrees. Writes to a shared directory are serialized. Failed isolation never falls back to writing in place.
- **Manual:** pauses the automatic queue without interrupting active sessions. To cancel a particular run, open its card and select Stop.

The runner skips observed sessions, blocked or claimed cards, manual stops and human holds. After a restart it checks leases and DSH's own recovery queue before reconnecting to live sessions. An interrupted run can resume automatically up to three times before requiring human input. Imports and backup restores do not replay these runs.

## Run a batch of Todo cards

Select a workspace on the board and preview a serial or parallel run. Scheduled, blocked, running and reserved tasks, as well as those waiting for human input, are excluded.

::: warning Check every card in the preview
The preview covers the entire workspace, regardless of search and filters. If versions change, preview again. New cards will not join a confirmed batch.
:::

- **Serial:** follows the board's current sort order while honoring dependencies; by default, the next task waits for the previous one to reach review. Stricter prerequisites still apply.
- **Parallel:** the defaults are two concurrent tasks per group and three overall. Only one non-isolated run can use a workspace at a time.

<img src="/execution-groups.svg" alt="Preview dependencies, confirm the list, run within limits and finish" width="1200" height="520" loading="lazy">

Open Maintenance to see what is holding up the group. Pausing or canceling dispatch does not stop existing sessions. Stop an active run from its card.

## Failures and review

**Retries reuse the last execution session.** Automatic retries, Retry and Continue & reset budget add an attempt to the history without opening a separate conversation each time. If the session is busy, locked or temporarily unreadable, wait until it is available before trying again.

If a network failure leaves the task's goal waiting to continue in DSH, a retry resumes that goal directly. You don't need to press Play in the session. Automatic retries leave paused and blocked goals alone. **Continue & reset budget** resets the board's retry budget, not the number of rounds already used by the DSH goal.

The board creates a replacement only if there was no execution session, the session was deleted or archived, or the working directory, preset or subagent is incompatible. Later attempts reuse the replacement. Resume also includes the checklist, last report and remaining steps. For a task already waiting because of a missing model, verify the DSH default and select **Continue & reset budget** on the card.

<img src="/reliability-timeline.svg" alt="A transient error may trigger a delayed retry within budget" width="1200" height="520" loading="lazy">

**Clear waiting** in the workspace action bar at the top of the board removes the Waiting for human flag and reason from every task in the selected workspace and records the change in task history. It also resets those tasks' retry budgets; tasks in an auto-execution workspace whose latest run failed with an error that is retryable under the current classifier (for example network errors, `AMBIGUOUS_DELIVERY`, or a disarmed goal) are re-queued and retried immediately without per-card clicks. Startup also re-checks old failure records with the current classifier; failed auto-progress records caused by session cancellation (`failed` / `user_cancel`) are re-queued within budget as well, so the serial queue cannot stall forever. Only `canceled` tasks produced by clicking **Stop** on the board are not retried automatically; they do not block later cards, which continue in sort order. In task details, a card in an auto-execution workspace that is still In progress with a failed, interrupted, or canceled latest execution shows **Rejoin auto queue**: it clears the hold, resets the retry budget, and re-queues the card in current lane order; if it sorts earlier, it runs before later cards once the current run ends.

Inspect files and reports in Outputs, then verify the checklist. Unchecked items require explicit confirmation. When sending work back, include reproduction steps and the expected result. The next run receives this feedback.
