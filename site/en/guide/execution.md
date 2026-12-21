# Execution and acceptance

A successful agent run moves the card to In review. Only a human can accept the result and mark it Done.

## Run one task

Open a Todo card. Check its prompt, workspace, model, permissions and prerequisites before selecting Run now. To run later, set a one-time or recurring schedule and check the next run in Schedule. A due date alone does not start a run.

<img src="/state-machine.svg" alt="Backlog, Todo, In progress, In review and finally Done after acceptance" width="1200" height="520">

## Run a batch

Select a workspace on the board and preview a serial or parallel run. Scheduled, blocked, running and reserved tasks, as well as those waiting for human input, are excluded.

::: warning Check every card in the preview
The preview covers the entire workspace, regardless of search and filters. If versions change, preview again. New cards will not join a confirmed batch.
:::

- **Serial:** by default, the next task waits for the previous one to reach review. Stricter prerequisites still apply.
- **Parallel:** the defaults are two concurrent tasks per group and three overall. Only one non-isolated run can use a workspace at a time.

<img src="/execution-groups.svg" alt="Preview dependencies, confirm the list, run within limits and finish" width="1200" height="520" loading="lazy">

Open Maintenance to see what is holding up the group. Pausing or canceling dispatch does not stop existing sessions. Stop an active run from its card.

## Failures and review

Check the session and error message before retrying. A temporary error may already have a retry scheduled. If human input is required, resolve the issue first.

<img src="/reliability-timeline.svg" alt="A transient error may trigger a delayed retry within budget" width="1200" height="520" loading="lazy">

Inspect files and reports in Outputs, then verify the checklist. Unchecked items require explicit confirmation. When sending work back, include reproduction steps and the expected result. The next run receives this feedback.
