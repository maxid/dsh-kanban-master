/** INT-310 unified settings (stored at ledger.settings.unified; legacy namespaces left intact). */
export type UnifiedLocale = "zh" | "en";
export type UnifiedTheme = "auto" | "light" | "dark";
export type UnifiedPermission = "read-only" | "workspace-write" | "danger-full-access";
export type UnifiedIsolation = "none" | "worktree";
export interface UnifiedSettings {
    locale: UnifiedLocale;
    theme: UnifiedTheme;
    model: string;
    maxConcurrent: number;
    defaultPermission: UnifiedPermission;
    defaultIsolation: UnifiedIsolation;
    scanEnabled: boolean;
    aiEnabled: boolean;
    aiBudget: number;
    dataPath: string;
    /** Done column renders at most this many cards before "show all" (search ignores the cap). */
    doneColumnLimit: number;
}
export declare const DEFAULT_UNIFIED_SETTINGS: UnifiedSettings;
/** Missing/invalid values fall back to defaults (old ledgers without unified settings still work). */
export declare function readUnifiedSettings(ledger: {
    settings?: Record<string, unknown>;
} | undefined): UnifiedSettings;
/** Strict patch: unknown keys, wrong types or out-of-range values are rejected (no silent partial write). */
export declare function applySettingsPatch(current: UnifiedSettings, patch: unknown): UnifiedSettings;
