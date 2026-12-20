import { type GitFace, type SettlementFacts } from "./git-isolation.js";
export interface RepoRef {
    repo: string;
    path: string;
}
export interface DiscoveryResult {
    repos: RepoRef[];
    truncated: boolean;
    depthLimited: boolean;
}
export interface RepoDiscoveryOptions {
    maxDepth?: number;
    maxRepos?: number;
    ignore?: readonly string[];
}
/** Bounded discovery: relative repo paths, root "" first, then nested in path order. */
export declare function discoverRepos(workspaceRoot: string, options?: RepoDiscoveryOptions): DiscoveryResult;
/** One prepared worktree per discovered repo, all on the same task branch. */
export interface MirrorRepo {
    repo: string;
    sourcePath: string;
    worktreePath: string;
    branch: string;
    baseCommit: string;
    reused?: boolean;
}
export interface SkippedRepo {
    repo: string;
    reason: string;
}
export interface PreparedMirror {
    workspaceRoot: string;
    /** mirror root directory (`<workspace>/.dsh-worktrees/<taskId>`) */
    root: string;
    branch: string;
    repos: MirrorRepo[];
    skipped: SkippedRepo[];
    allReused: boolean;
    discovery: DiscoveryResult;
}
export interface PrepareMirrorOptions {
    mode?: "fresh" | "reuse";
    branch?: string;
    maxDepth?: number;
    maxRepos?: number;
    ignore?: readonly string[];
}
export declare function prepareMirror(git: GitFace, workspaceRoot: string, taskId: string, title: string, options?: PrepareMirrorOptions): Promise<PreparedMirror>;
/** Task fields written to the ledger for a mirror. */
export declare function mirrorTaskFields(mirror: PreparedMirror): {
    branches: Record<string, string>;
    repos: Array<Record<string, unknown>>;
};
export interface MirrorCollected {
    repo: string;
    facts: SettlementFacts;
}
export declare function collectMirror(git: GitFace, mirror: PreparedMirror): Promise<MirrorCollected[]>;
export interface MirrorMergeRepoResult {
    repo: string;
    status: "merged" | "conflict" | "failed";
    message?: string;
}
export interface MirrorMergeResult {
    results: MirrorMergeRepoResult[];
    merged: string[];
    conflicted: string[];
    failed: string[];
}
/** Merge each repo independently; a failure in one repo never blocks the rest. */
export declare function mergeMirror(git: GitFace, mirror: PreparedMirror): Promise<MirrorMergeResult>;
/**
 * Remove every mirror worktree. Children are removed before their root; all
 * dirty/unknown checks run up-front so one dirty repo refuses the whole
 * cleanup before any worktree is removed.
 */
export declare function removeMirror(git: GitFace, mirror: PreparedMirror): Promise<{
    removed: string[];
    order: string[];
}>;
