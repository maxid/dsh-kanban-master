export const DEFAULT_UNIFIED_SETTINGS = {
    locale: "zh", theme: "auto", model: "", maxConcurrent: 3,
    defaultPermission: "workspace-write", defaultIsolation: "none",
    scanEnabled: true, aiEnabled: false, aiBudget: 10, dataPath: "", doneColumnLimit: 50,
};
const isRecord = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
function pick(target, source, key, ok) {
    if (isRecord(source) && ok(source[key]))
        target[key] = source[key];
}
/** Missing/invalid values fall back to defaults (old ledgers without unified settings still work). */
export function readUnifiedSettings(ledger) {
    const out = { ...DEFAULT_UNIFIED_SETTINGS };
    const source = isRecord(ledger?.settings?.unified) ? ledger.settings.unified : undefined;
    pick(out, source, "locale", (value) => value === "zh" || value === "en");
    pick(out, source, "theme", (value) => value === "auto" || value === "light" || value === "dark");
    pick(out, source, "model", (value) => typeof value === "string" && value.length <= 200);
    pick(out, source, "maxConcurrent", (value) => Number.isInteger(value) && value >= 1 && value <= 16);
    pick(out, source, "defaultPermission", (value) => value === "read-only" || value === "workspace-write" || value === "danger-full-access");
    pick(out, source, "defaultIsolation", (value) => value === "none" || value === "worktree");
    pick(out, source, "scanEnabled", (value) => typeof value === "boolean");
    pick(out, source, "aiEnabled", (value) => typeof value === "boolean");
    pick(out, source, "aiBudget", (value) => Number.isInteger(value) && value >= 0 && value <= 100);
    pick(out, source, "dataPath", (value) => typeof value === "string" && value.length <= 500);
    pick(out, source, "doneColumnLimit", (value) => Number.isInteger(value) && value >= 10 && value <= 500);
    return out;
}
/** Strict patch: unknown keys, wrong types or out-of-range values are rejected (no silent partial write). */
export function applySettingsPatch(current, patch) {
    if (!isRecord(patch))
        throw new Error("settings patch must be an object");
    const next = { ...current };
    for (const key of Object.keys(patch)) {
        if (!(key in DEFAULT_UNIFIED_SETTINGS))
            throw new Error(`unknown settings key: ${key}`);
    }
    if ("locale" in patch && patch.locale !== "zh" && patch.locale !== "en")
        throw new Error("locale must be zh | en");
    if ("theme" in patch && !["auto", "light", "dark"].includes(String(patch.theme)))
        throw new Error("theme must be auto | light | dark");
    if ("model" in patch && (typeof patch.model !== "string" || patch.model.length > 200))
        throw new Error("model must be a string of at most 200 chars");
    if ("maxConcurrent" in patch && (!Number.isInteger(patch.maxConcurrent) || patch.maxConcurrent < 1 || patch.maxConcurrent > 16))
        throw new Error("maxConcurrent must be an integer 1..16");
    if ("defaultPermission" in patch && !["read-only", "workspace-write", "danger-full-access"].includes(String(patch.defaultPermission)))
        throw new Error("invalid defaultPermission");
    if ("defaultIsolation" in patch && patch.defaultIsolation !== "none" && patch.defaultIsolation !== "worktree")
        throw new Error("defaultIsolation must be none | worktree");
    if ("scanEnabled" in patch && typeof patch.scanEnabled !== "boolean")
        throw new Error("scanEnabled must be a boolean");
    if ("aiEnabled" in patch && typeof patch.aiEnabled !== "boolean")
        throw new Error("aiEnabled must be a boolean");
    if ("aiBudget" in patch && (!Number.isInteger(patch.aiBudget) || patch.aiBudget < 0 || patch.aiBudget > 100))
        throw new Error("aiBudget must be an integer 0..100");
    if ("dataPath" in patch && (typeof patch.dataPath !== "string" || patch.dataPath.length > 500))
        throw new Error("dataPath must be a string of at most 500 chars");
    if ("doneColumnLimit" in patch && (!Number.isInteger(patch.doneColumnLimit) || patch.doneColumnLimit < 10 || patch.doneColumnLimit > 500))
        throw new Error("doneColumnLimit must be an integer 10..500");
    for (const key of Object.keys(patch))
        next[key] = patch[key];
    return next;
}
//# sourceMappingURL=settings.js.map