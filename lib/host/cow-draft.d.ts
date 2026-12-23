/**
 * Copy-on-write draft for ledger mutations.
 *
 * Existing mutators receive a draft ledger and may edit it freely. Instead of
 * structuredClone-ing the entire ledger (which becomes expensive as task
 * history grows), this wraps objects in lazy proxies that only materialize the
 * touched branch. Untouched objects keep their original identity, which lets
 * the SQLite store persist only the changed task rows.
 */
export interface CowDraftChanges {
    /** Keys directly assigned/deleted on the node at `path`, if any. */
    directKeys(path: readonly PropertyKey[]): PropertyKey[] | undefined;
    /** Child object keys that were mutated anywhere in their subtree. */
    dirtyKeys(path: readonly PropertyKey[]): PropertyKey[];
}
export interface CowDraft<T> {
    draft: T;
    /** Plain, immutable-by-convention next ledger sharing untouched subtrees with the base. */
    materialize(): T;
    /** Lightweight mutation metadata used for incremental persistence. */
    changes: CowDraftChanges;
}
/** Create a lazy copy-on-write draft for a JSON-like ledger object. */
export declare function createCowDraft<T extends object>(base: T): CowDraft<T>;
/** Deep-clone a value that may contain COW draft proxies. */
export declare function clonePlain<T>(value: T): T;
/** True when a value is one of the proxies created by createCowDraft. */
export declare function isCowProxy(value: unknown): boolean;
