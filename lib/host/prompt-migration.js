/** Rewrite legacy dsh-taskboard tool names in imported task prompts to the kanban-master API. */
export function rewriteLegacyTaskPrompt(prompt) {
    if (typeof prompt !== "string" || !prompt.includes("taskboard_"))
        return { prompt, changed: false };
    const next = prompt.replaceAll("taskboard_", "kanban_");
    return { prompt: next, changed: next !== prompt };
}
//# sourceMappingURL=prompt-migration.js.map