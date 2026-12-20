export declare const WORKTREE_DIR = ".dsh-worktrees";
export declare const MAX_DIFF_BYTES: number;
export declare const MAX_DIFF_LINES = 2000;
export declare const MAX_COMMIT_EVIDENCE = 50;
export declare const MAX_DIRTY_EVIDENCE = 100;
export interface ExecResult {
    ok: boolean;
    stdout: string;
    stderr: string;
}
export type ExecFn = (args: string[], options: {
    cwd?: string;
    timeout?: number;
}) => Promise<ExecResult>;
export interface WorktreeInfo {
    path: string;
    branch: string;
    baseCommit: string;
    reused?: boolean;
}
export interface CommitInfo {
    hash: string;
    subject: string;
}
export interface SettlementFacts {
    headCommit?: string;
    commits: CommitInfo[];
    commitsTotal: number;
    dirtyFiles: string[];
    dirtyFilesTotal: number;
    diffStat?: string;
    changedFiles: number;
}
export interface DiffResult {
    text: string;
    truncated: boolean;
}
export declare function statusLinePath(line: string): string;
export declare function statusLineUnder(line: string, rels: readonly string[]): boolean;
export declare class GitError extends Error {
    readonly code: string;
    constructor(code: string, message: string);
}
export declare function worktreeStatusError(pathValue: string): GitError;
export declare function sanitizeBranchName(title: string, taskId: string): string;
export declare function worktreePathOf(workspacePath: string, taskId: string): string;
export interface GitFace {
    detect(root: string): Promise<boolean>;
    binaryAvailable(): Promise<boolean>;
    prepareWorktree(root: string, pathValue: string, branch: string, mode?: "fresh" | "reuse"): Promise<WorktreeInfo | undefined>;
    collect(worktreePath: string, baseCommit: string): Promise<SettlementFacts>;
    dirtyLines(cwd: string): Promise<string[] | undefined>;
    merge(root: string, branch: string): Promise<{
        ok: true;
        output: string;
    }>;
    isAncestor(root: string, branch: string): Promise<boolean>;
    removeWorktree(root: string, worktreePath: string): Promise<"removed" | "unregistered">;
    deleteBranch(root: string, branch: string): Promise<void>;
    showCommit(cwd: string, hash: string): Promise<DiffResult | undefined>;
    showPathDiff(cwd: string, pathValue: string, baseCommit?: string): Promise<DiffResult | undefined>;
}
export declare function createGitFace(exec?: ExecFn): GitFace;
