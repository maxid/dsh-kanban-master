# Agent tools

Kanban Master registers ten tools with the `kanban_` prefix in DSH sessions. They cover task discovery, creation, editing, status transitions, comments, acceptance checklists, soft deletion, and execution reports.

The caller must be an agent session with a session ID; writes record `{ kind: "agent", sessionId }` in `createdBy` / `updatedBy`, comment authors, and similar fields. Read a card before editing so a recent user change is not overwritten.

## Tool overview

| Tool | Purpose |
| --- | --- |
| `kanban_list` | Filter tasks by project, status, and urgency. Returns compact summaries (version, blocked/waiting flags, claim owner, comment count, checklist progress). Trashed tasks are hidden by default. |
| `kanban_get` | Read one task in full: description, execution prompt, dependencies, comments, executions, checklist, and current version. |
| `kanban_create` | Create a task with a title, project, urgency, and optional description, prompt, prerequisites, initial status, checklist, and execution configuration. |
| `kanban_update` | Edit task fields (title, description, prompt, urgency, blocked, waiting for human, prerequisites, and more) with an `ifVersion` optimistic lock. Cannot change status. |
| `kanban_move` | Move a task to a target status. `todo → in_progress` is a claim that checks workspace and prerequisites. Agents can never move a task to `done`. |
| `kanban_comment_add` | Atomically append a comment without reading a version first, so concurrent edits are never overwritten. |
| `kanban_comments` | Read a task's comments oldest first to catch the latest requirements and user feedback. |
| `kanban_delete` | Soft-delete a task into the recycle bin with `ifVersion`. Records are never physically removed. |
| `kanban_checklist` | Manage the acceptance checklist (DoD): add items, check with an evidence note, or uncheck. Completing items never completes the task. |
| `kanban_execution_report` | Submit a structured execution report (summary, changed files, checks, artifacts, risk) for a task this session is executing or holds. |

## Calling conventions

- **Task statuses**: `backlog`, `todo`, `in_progress`, `in_review`, `done`, `canceled`, `archived`.
- **Urgency to priority**: `urgent → P0`, `normal → P1`, `relaxed → P3`. Existing tasks may also have `P2`.
- **Optimistic locking**: `kanban_update`, `kanban_move`, `kanban_delete`, and `kanban_checklist` require `ifVersion` (the `version` from the latest `kanban_list` / `kanban_get` / write result). A mismatch fails with `version_conflict` without writing. `kanban_comment_add` and `kanban_execution_report` do not take `ifVersion`.
- **Hold checks**: `kanban_move`, `kanban_delete`, and `kanban_checklist` reject tasks that are in the recycle bin, queued for execution, or claimed by another session with `forbidden`. Other writes also validate trash and execution state where applicable.
- **Error format**: failures begin with `Error: <code>: <detail>` so agents can branch on the code.
- **Ownership boundary**: `done` is a human-only acceptance action. `execution`, `model`, `subagent`, `presetId`, `isolation`, and `permission` are owner configuration: an agent may set initial values on create, but cannot change them later through `kanban_update`.

## Tool reference

### `kanban_list`

**Purpose**: List board tasks and find claimable todos in the current project before starting work. Returns compact summaries without `description` or `prompt`; call `kanban_get` for full details.

**Parameters**

| Parameter | Type | Required | Details |
| --- | --- | --- | --- |
| `workspaceId` | `string` | No | Filter by project: a DSH workspace ID or that project's directory path (resolved through the host workspace registry). |
| `status` | `string` | No | Exact status filter: `backlog`, `todo`, `in_progress`, `in_review`, `done`, `canceled`, or `archived`. Any other value returns `invalid_input`. |
| `urgency` | `string` | No | Urgency filter: `urgent`, `normal`, or `relaxed`, matching `P0`, `P1`, or `P3`. |
| `includeTrashed` | `boolean` | No | Include soft-deleted tasks. Defaults to `false`. |

**Returns**: `{ revision, tasks }`. Each summary contains `id`, `title`, `status`, `priority`, `urgency`, `version`, `workspaceId`, `blocked`, `waitingForHuman`, `waitingReason`, `claimedBy`, `trashedAt`, `commentCount`, and `checklist: { done, total }`.

**Notes**: Read-only; no `ifVersion`. With no filters, returns all non-trashed tasks.

### `kanban_get`

**Purpose**: Read one task's full record to verify its description, prompt, dependencies, comments, execution history, checklist, and version before claiming or executing it.

**Parameters**

| Parameter | Type | Required | Details |
| --- | --- | --- | --- |
| `id` | `string` | Yes | Task ID. |

**Returns**: `{ task }`, the complete Task v3 object (including `version`, `status`, `priority`, `blockedBy`, `comments`, `executions`, `checklist`, `execution`, `model`, `subagent`, and more).

**Notes**: Read-only. Missing or trashed tasks return `not_found`.

### `kanban_create`

**Purpose**: Create a task under a project. Use it for work that needs tracking and review, not for trivial requests.

**Parameters**

| Parameter | Type | Required | Details |
| --- | --- | --- | --- |
| `title` | `string` | Yes | Short imperative title, recommended 1..200 characters, non-empty. |
| `workspaceId` | `string` | Yes | Project the task belongs to: a DSH workspace ID or project directory path. |
| `urgency` | `string` | Yes | `urgent` (red, P0), `normal` (purple, P1), or `relaxed` (blue, P3). |
| `description` | `string` | No | What the task involves (plain text). |
| `prompt` | `string` | No | Extra execution instructions for the agent. |
| `blockedBy` | `string[]` | No | Prerequisite task IDs. Must be in the same project; cannot be self, duplicated, missing, cross-workspace, or cyclic. |
| `status` | `string` | No | Initial status: `todo` (default) or `backlog` (not approved for execution). |
| `checklist` | `string[]` | No | Acceptance checklist (DoD) item texts. At most 30 items, each non-empty and at most 200 characters. |
| `waitingForHuman` | `boolean` | No | True to wait for human action. |
| `waitingReason` | `string` | No | Why human action is needed. Never put credentials or secrets here. |
| `execution` | `object` | No | Owner execution config. `mode` must be `claim` or `scheduled`; for `scheduled`, exactly one of `cron` (valid five-field cron) or `runAt` (timestamp or date string) is required; `periodicCompletion` may be `spawn` or `rearm`. |
| `model` | `object` | No | Owner-pinned model: `{ provider, model, reasoningEffort? }`. `provider` and `model` must be non-empty strings. |
| `permission` | `string` | No | Execution permission: `read-only`, `workspace-write`, or `danger-full-access`. |
| `isolation` | `string` | No | Execution isolation: `none` or `worktree`. |
| `subagent` | `string` | No | Delegate to a specific subagent: `codex` or `claude-code`. |
| `presetId` | `string` | No | Agent preset ID, at most 100 characters. |

**Returns**: `{ task, revision }`. A new task has `version: 1` and `createdBy` / `updatedBy` set to the calling agent session. When `status` is omitted, it defaults to `todo`.

**Notes**: Missing arguments, invalid enums, invalid dependencies (self, duplicate, missing, cross-workspace, or cycle), or invalid execution configuration return `invalid_input`. `execution`, `model`, `permission`, `isolation`, `subagent`, and `presetId` become owner-managed after creation.

### `kanban_update`

**Purpose**: Edit task content fields with an optimistic lock. Only supplied fields change; status changes require `kanban_move`.

**Parameters**

| Parameter | Type | Required | Details |
| --- | --- | --- | --- |
| `id` | `string` | Yes | Task ID. |
| `ifVersion` | `number` | Yes | Task version you read; a mismatch returns `version_conflict`. |
| `title` | `string` | No | New title; must not be an empty string. |
| `description` | `string` | No | New description. |
| `prompt` | `string` | No | New execution prompt. |
| `urgency` | `string` | No | New urgency: `urgent`, `normal`, or `relaxed`. |
| `blocked` | `boolean` | No | Blocked marker (work cannot continue right now). Independent of `waitingForHuman`. |
| `blockedBy` | `string[]` | No | Replace prerequisite task IDs. Same validation as create: same project; no self, duplicate, missing, cross-workspace, or cyclic entries. |
| `waitingForHuman` | `boolean` | No | `true` marks waiting for human action; `false` clears the wait and its reason. Independent of `blocked`. |
| `waitingReason` | `string` | No | Why human action is needed; keep within 500 characters. Never put credentials here. |
| `permission` | `string` | No | Execution permission. The tool signature keeps this parameter, but the service currently treats `permission` as a user-only execution field and rejects agent changes with `invalid_input`. |

**Returns**: `{ task, revision }` with `version` incremented by 1.

**Notes**:

- At least one editable field is required; otherwise returns `invalid_input`.
- Passing `model` or `execution` explicitly fails with `invalid_input` (`model and execution are owner-only configuration and cannot be changed by an agent`). `subagent`, `presetId`, and `isolation` are not editable parameters of `kanban_update`; the service also rejects agent edits to execution configuration fields if the API is called directly.
- Tasks in the recycle bin return `invalid_input`; updating `blockedBy` is rejected (`invalid_input`) while the task is queued or running.
- On `version_conflict`, re-read with `kanban_get`, merge against the latest content, and retry with the new `ifVersion`.

### `kanban_move`

**Purpose**: Move a task to another status. `todo → in_progress` claims the task and starts work; leaving `in_progress` releases the claim.

**Parameters**

| Parameter | Type | Required | Details |
| --- | --- | --- | --- |
| `id` | `string` | Yes | Task ID. |
| `status` | `string` | Yes | Target status: `backlog`, `todo`, `in_progress`, `in_review`, `done`, `canceled`, or `archived`. |
| `ifVersion` | `number` | Yes | Task version you read; a mismatch returns `version_conflict`. |
| `archiveSessions` | `boolean` | No | Accepted for compatibility; archiving sessions is not part of the current release and has no extra effect. |

**Returns**: `{ task, revision }` with `version` incremented by 1.

**Notes**:

- Moving to `done` returns `forbidden`: `done` is a human-only acceptance action. Agents move the task to `in_review` for review.
- Claiming from `todo` to `in_progress` checks in order: not trashed / queued / held by another session; not marked `blocked`; the calling session's workspace (resolved from the DSH session `cwd`) matches the task's `workspaceId` or returns `workspace_mismatch`; every prerequisite must be `done` or `archived` or returns `dependency_blocked`; waiting for human returns `forbidden`.
- Other transitions follow the status state machine; disallowed moves return `invalid_transition`.
- A task already `in_progress` can only be handled by the claiming session. Avoid releasing the claim before stopping or handing off work.

### `kanban_comment_add`

**Purpose**: Append a comment to a task to record progress, explain changes, or reply to the latest user request. Comments are appended atomically inside the serialized write queue, so concurrent edits are preserved.

**Parameters**

| Parameter | Type | Required | Details |
| --- | --- | --- | --- |
| `id` | `string` | Yes | Task ID. |
| `body` | `string` | Yes | Comment text, 1..4000 characters; must be non-empty after trimming. |

**Returns**: `{ comment, task: { id, version }, revision }`. `comment` contains `id`, `body`, `author: { kind: "agent", sessionId }`, `createdAt`, and `version` (the task version before the append). The task `version` is incremented by 1.

**Notes**: No `ifVersion` is required. Missing or trashed tasks return `not_found`. Appending a comment never overwrites concurrent edits, but it still increments the task `version` by 1.

### `kanban_comments`

**Purpose**: Read all comments on a task, oldest first. Read them before starting work because user follow-ups are usually written here.

**Parameters**

| Parameter | Type | Required | Details |
| --- | --- | --- | --- |
| `id` | `string` | Yes | Task ID. |

**Returns**: `{ comments }`. Each comment contains `id`, `body`, `author`, `createdAt`, and `version`.

**Notes**: Read-only. Missing or trashed tasks return `not_found`.

### `kanban_delete`

**Purpose**: Send a task to the recycle bin by setting `trashedAt`. This is a soft delete: the record is preserved and a user can restore it in the UI.

**Parameters**

| Parameter | Type | Required | Details |
| --- | --- | --- | --- |
| `id` | `string` | Yes | Task ID. |
| `ifVersion` | `number` | Yes | Task version you read; a mismatch returns `version_conflict`. |

**Returns**: `{ task, revision }` with `task.trashedAt` set and `version` incremented by 1.

**Notes**: Records are never physically deleted. Tasks already in the recycle bin, queued for execution, or in progress and held by another session return `forbidden`.

### `kanban_checklist`

**Purpose**: Manage a task's acceptance checklist (DoD): add items, check an item with an evidence note, or uncheck it. Every call requires `ifVersion`.

**Parameters**

| Parameter | Type | Required | Details |
| --- | --- | --- | --- |
| `id` | `string` | Yes | Task ID. |
| `action` | `string` | Yes | Operation: `add`, `check`, or `uncheck`. |
| `ifVersion` | `number` | Yes | Task version you read; a mismatch returns `version_conflict`. |
| `items` | `string[]` | No | Required for `action=add`: item texts to append, 1..10 per call, each 1..200 characters; a checklist holds at most 30 items total. |
| `itemId` | `string` | No | Required for `action=check` / `uncheck`: checklist item ID (starts with `ch_`). |
| `note` | `string` | No | Evidence note recorded with `action=check`, trimmed and truncated to 400 characters; cleared on `uncheck`. |

**Returns**: `{ task: { id, version }, checklist, done, total, revision }`. `checklist` is the full updated list; each item has `id`, `text`, `checked`, and checked items also have `checkedBy`, `checkedAt`, and optional `note`. `done` is the checked count; `total` is the item count. Task `version` is incremented by 1.

**Notes**:

- Checking items only records evidence; it **never** completes the task. Marking `done` stays user-only.
- `archived` tasks are immutable and return `invalid_transition`; trashed, queued, or tasks held by another session return `forbidden`.
- Unknown item IDs return `not_found`; invalid `action`, empty or oversized `items`, or missing `itemId` return `invalid_input`.

### `kanban_execution_report`

**Purpose**: Submit a structured execution report for the task this session is executing or holds. It records the summary, changed files, checks, artifacts, and remaining risk on the execution so a user can verify the handoff.

**Parameters**

| Parameter | Type | Required | Details |
| --- | --- | --- | --- |
| `taskId` | `string` | No | Optional task ID when this session holds more than one task. |
| `summary` | `string` | Yes | What was done; 1..2000 characters after trimming. |
| `changedFiles` | `string[]` | No | Changed file paths: at most 50 entries, each at most 300 characters. Defaults to `[]`. |
| `checks` | `string[]` | No | How the work was verified: at most 50 entries, each at most 2000 characters. Defaults to `[]`. |
| `artifacts` | `string[]` | No | Artifacts worth reviewing (reports, screenshots, paths): at most 30 entries, each at most 500 characters. Defaults to `[]`. |
| `risk` | `string` | No | Known remaining risks or follow-ups, at most 2000 characters. |

**Returns**: `{ taskId, executionId, report, revision }`. `report` contains the normalized `summary`, `changedFiles`, `checks`, `artifacts`, and optional `risk`.

**Notes**:

- Lookup order: (1) a `running` execution owned by this session, filtered by `taskId` when given; (2) this session's latest `succeeded` execution, or the latest execution of a task this session holds that belongs to this session; (3) any non-trashed, non-archived task with `claimedBy` equal to this session, in which case a synthesized execution with `outcome: "succeeded"` is created (ID like `e_report_<10 hex chars>`).
- If none matches, returns `forbidden`; claim the task first or report from the owning execution session.
- A later submission overwrites the previous report. Submitting does not increment task `version`, but updates `updatedAt`.
- After submitting, use `kanban_move` to move the task to `in_review` for human review.

## Common error codes

| Code | Meaning | What to do |
| --- | --- | --- |
| `unauthorized_actor` | The calling context has no agent session ID. | Call only from a DSH agent session. |
| `invalid_input` | Missing argument, invalid enum, length/format violation, no fields to update, or an agent tried to edit a user-only execution field. | Fix the arguments using the parameter tables; do not bypass with invalid values. |
| `not_found` | Task or checklist item does not exist, or the task is in the recycle bin. | Confirm the ID and status with `kanban_list` / `kanban_get`. |
| `version_conflict` | `ifVersion` does not match the current task version; nothing was written. | Re-read the task, compare changes, and retry with the latest `ifVersion`. |
| `workspace_mismatch` | The calling session's workspace does not match the task's project when claiming. | Switch to the matching workspace or act inside the task's project. |
| `invalid_transition` | The state machine disallows the move, or the task is archived and immutable. | Check the current status and allowed transitions first. |
| `dependency_blocked` | One or more prerequisites are not complete. | Finish prerequisites first; do not skip dependencies. |
| `forbidden` | Task is trashed, queued, held by another session, blocked, waiting for a human, being moved to `done`, or there is no task to report on. | Check ownership and permissions; leave `done` to human acceptance. |

## Typical workflow

1. Use `kanban_list` to find `todo` tasks in the current project, then `kanban_get` and `kanban_comments` to read the full context.
2. Claim the task with `kanban_move` to `in_progress`; record progress with `kanban_comment_add` and add/check acceptance items with `kanban_checklist`.
3. When finished, call `kanban_execution_report` with the summary, changed files, checks, artifacts, and risk.
4. Move the task to `in_review` with `kanban_move` and wait for a user to accept and mark it `done`.
