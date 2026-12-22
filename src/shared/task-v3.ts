/**
 * dsh-kanban-master — unified Task v3 model (INT-002).
 *
 * The normative machine-readable shape lives in
 * `schema/task-v3.schema.json`; this module provides the TypeScript view and
 * the small pure helpers shared by the host and migration code.
 */

/** Version marker stored on every unified task. */
export const TASK_SCHEMA_VERSION = 3 as const;

/** Lifecycle states. `blocked` is a marker, never a status. */
export const TASK_STATUSES = [
  "backlog",
  "todo",
  "in_progress",
  "in_review",
  "done",
  "canceled",
  "archived",
] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

/** The five board columns. */
export const MAIN_TASK_STATUSES: readonly TaskStatus[] = [
  "backlog",
  "todo",
  "in_progress",
  "in_review",
  "done",
];

/** States shown beside the main board (archived/canceled). */
export const SECONDARY_TASK_STATUSES: readonly TaskStatus[] = ["canceled", "archived"];

export const TASK_PRIORITIES = ["P0", "P1", "P2", "P3"] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

export const TASK_ORIGINS = ["manual", "session", "agent", "external", "periodic", "imported"] as const;
export type TaskOrigin = (typeof TASK_ORIGINS)[number];

export const TASK_PERMISSIONS = ["read-only", "workspace-write", "danger-full-access"] as const;
export type TaskPermission = (typeof TASK_PERMISSIONS)[number];

export const TASK_ISOLATIONS = ["none", "worktree"] as const;
export type TaskIsolation = (typeof TASK_ISOLATIONS)[number];

/** DSH one-shot subagent providers a task can delegate its work to. */
export const TASK_SUBAGENTS = ["codex", "claude-code"] as const;
export type TaskSubagent = (typeof TASK_SUBAGENTS)[number];
export const TASK_SUBAGENT_LABELS: Readonly<Record<TaskSubagent, string>> = {
  codex: "Codex",
  "claude-code": "Claude Code",
};
/** Flat tool names registered by the DSH subagent bundles. */
export const TASK_SUBAGENT_TOOLS: Readonly<Record<TaskSubagent, string>> = {
  codex: "subagent_codex",
  "claude-code": "subagent_claude_code",
};

export function normalizeTaskSubagent(value: unknown): TaskSubagent | undefined {
  return typeof value === "string" && (TASK_SUBAGENTS as readonly string[]).includes(value)
    ? value as TaskSubagent : undefined;
}

/** Legal status moves, carried over from dsh-taskboard's state machine. */
export const TASK_TRANSITIONS: Readonly<Record<TaskStatus, readonly TaskStatus[]>> = {
  backlog: ["todo", "canceled"],
  todo: ["in_progress", "backlog", "canceled"],
  in_progress: ["in_review", "todo", "canceled"],
  in_review: ["in_progress", "todo", "done", "canceled", "archived"],
  done: ["archived", "todo"],
  canceled: ["archived", "todo"],
  archived: [],
};

/** True when moving between the two statuses is allowed. */
export function canTransition(from: TaskStatus, to: TaskStatus): boolean {
  return TASK_TRANSITIONS[from].includes(to);
}

/**
 * The human-only acceptance gate. `done` is set only by an explicit user
 * action; agent tools, schedulers and AI analysis must never write it.
 */
export const HUMAN_ONLY_STATUSES: readonly TaskStatus[] = ["done"];

/** Whether an agent-facing command may move a task into `to`. */
export function agentMaySetStatus(to: TaskStatus): boolean {
  return !HUMAN_ONLY_STATUSES.includes(to);
}

/** Legacy dsh-taskboard urgency levels and their P0–P3 mapping. */
export type LegacyUrgency = "urgent" | "normal" | "relaxed";
export const URGENCY_TO_PRIORITY: Readonly<Record<LegacyUrgency, TaskPriority>> = {
  urgent: "P0",
  normal: "P1",
  relaxed: "P3",
};

/** Map old dsh-taskboard urgency to the unified priority. */
export function priorityFromUrgency(urgency: string): TaskPriority {
  return URGENCY_TO_PRIORITY[urgency as LegacyUrgency] ?? "P2";
}

/**
 * Super Kanban's four-state model → unified status.
 * `blocked` is its own status there; it becomes `in_progress + blocked: true`.
 * A Super Kanban `done` only becomes `done` when the user accepted it; all
 * other "AI says done" cases become `in_review` (waiting for a human).
 */
export function statusFromSuperKanban(
  status: string,
  options: { archived?: boolean; completionBasis?: string | null } = {},
): TaskStatus {
  if (options.archived === true) return "archived";
  switch (status) {
    case "backlog":
      return "backlog";
    case "in_progress":
      return "in_progress";
    case "blocked":
      return "in_progress";
    case "done":
      return options.completionBasis === "user" ? "done" : "in_review";
    default:
      return "backlog";
  }
}

/** Whether the old Super Kanban row should become a blocked marker. */
export function isBlockedFromSuperKanban(status: string): boolean {
  return status === "blocked";
}

/** `ifVersion` semantics: an update is accepted only with the exact version read. */
export function versionMatches(currentVersion: number, ifVersion: number): boolean {
  return Number.isInteger(currentVersion) && ifVersion === currentVersion;
}

/** Typed actor of a task mutation. */
export interface TaskActor {
  kind: "user" | "agent" | "system";
  sessionId?: string;
  name?: string;
}

export interface TaskGoal {
  text?: string;
  status?: "active" | "done" | "none";
  source?: string;
  [key: string]: unknown;
}

export interface TaskSubtask {
  id: string;
  text: string;
  done?: boolean;
  source?: string;
  sessionId?: string;
  seq?: number | null;
  doneByUser?: boolean;
  [key: string]: unknown;
}

export interface TaskChecklistItem {
  id: string;
  text: string;
  checked: boolean;
  checkedBy?: unknown;
  checkedAt?: number;
  note?: string;
  [key: string]: unknown;
}

export interface TaskEvidence {
  id: string;
  kind?: string;
  text: string;
  quote?: string;
  seq?: number | null;
  time?: number;
  sessionId?: string;
  sessionTitle?: string;
  [key: string]: unknown;
}

export interface TaskKeyFact {
  id?: string;
  text: string;
  kind?: string;
  sessionId?: string;
  seq?: number | null;
  [key: string]: unknown;
}

export interface TaskIssue {
  id?: string;
  text: string;
  severity?: string;
  sessionId?: string;
  seq?: number | null;
  [key: string]: unknown;
}

export interface TaskArtifact {
  id: string;
  name: string;
  path?: string;
  absPath?: string;
  sessionId?: string;
  seq?: number | null;
  time?: number;
  description?: string;
  [key: string]: unknown;
}

export interface TaskMilestone {
  id?: string;
  text: string;
  done?: boolean;
  sessionId?: string;
  seq?: number | null;
  [key: string]: unknown;
}

export interface TaskSessionRef {
  id: string;
  title?: string;
  seqEnd?: number;
  evidenceCount?: number;
  [key: string]: unknown;
}

export interface TaskHistoryEntry {
  at?: string | number;
  kind?: string;
  from?: string;
  to?: string;
  by?: string;
  engine?: string;
  note?: string;
  [key: string]: unknown;
}

export interface TaskRelation {
  type?: string;
  taskId?: string;
  targetId?: string;
  [key: string]: unknown;
}

export interface TaskResolvedIssue {
  text?: string;
  [key: string]: unknown;
}

export interface TaskModelRef {
  provider: string;
  model: string;
  reasoningEffort?: string;
}

/** A partially configured route must not hide a usable default. */
export function normalizeTaskModel(value: TaskModelRef | null | undefined): TaskModelRef | undefined {
  const provider = typeof value?.provider === "string" ? value.provider.trim() : "";
  const model = typeof value?.model === "string" ? value.model.trim() : "";
  if (!provider || !model) return undefined;
  const reasoningEffort = typeof value?.reasoningEffort === "string" ? value.reasoningEffort.trim() : "";
  return { provider, model, ...(reasoningEffort ? { reasoningEffort } : {}) };
}

export interface TaskLegacyRef {
  system: "super-kanban" | "dsh-taskboard" | string;
  id: string;
  kind?: string;
  /** Original status string (kept for round trips and reporting). */
  status?: string;
  priority?: string;
  urgency?: string;
  version?: number;
  [key: string]: unknown;
}

/** The unified task record. Optional groups are filled lazily by features. */
export interface TaskV3 {
  schemaVersion: typeof TASK_SCHEMA_VERSION;
  id: string;
  title: string;
  description: string;
  prompt: string;
  workspaceId: string;
  workspaceTitle?: string;
  workspacePath?: string;
  status: TaskStatus;
  blocked: boolean;
  blockedBy?: string[];
  waitingForHuman?: boolean;
  waitingReason?: string;
  priority: TaskPriority;
  tags: string[];
  origin: TaskOrigin;
  originEdited?: boolean;
  creationSource?: string;
  goal?: TaskGoal;
  progress?: number | null;
  acceptanceCriteria?: string;
  subtasks?: TaskSubtask[];
  checklist?: TaskChecklistItem[];
  evidence?: TaskEvidence[];
  keyFacts?: TaskKeyFact[];
  issues?: TaskIssue[];
  nextSteps?: string[];
  artifacts?: TaskArtifact[];
  milestones?: TaskMilestone[];
  sessions?: TaskSessionRef[];
  primarySessionId?: string | null;
  sessionContext?: Record<string, unknown>;
  ai?: Record<string, unknown>;
  attention?: string | null;
  review?: Record<string, unknown> | null;
  completionBasis?: string | null;
  lockedFields: string[];
  history?: TaskHistoryEntry[];
  notes?: string;
  dueDate?: string | null;
  projectId?: string | null;
  relations?: TaskRelation[];
  resolvedIssues?: TaskResolvedIssue[];
  execution?: Record<string, unknown>;
  model?: TaskModelRef | null;
  presetId?: string;
  permission?: TaskPermission;
  isolation?: TaskIsolation;
  subagent?: TaskSubagent | null;
  branch?: string;
  branches?: Record<string, string>;
  claimedBy?: string;
  claimedAt?: number;
  comments: Array<Record<string, unknown>>;
  executions: Array<Record<string, unknown>>;
  executionsPruned?: number;
  spawnedFrom?: string;
  trashedAt?: number;
  version: number;
  createdAt: number;
  updatedAt: number;
  lastActivityAt?: number;
  createdBy?: TaskActor;
  updatedBy?: TaskActor;
  archivedFromStatus?: TaskStatus;
  legacyRefs?: TaskLegacyRef[];
  legacy?: Record<string, unknown>;
  external?: Record<string, unknown>;
  jira?: Record<string, unknown>;
  jiraAcceptance?: Record<string, unknown>;
}
