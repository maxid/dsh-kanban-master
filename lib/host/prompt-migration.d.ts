/** Rewrite legacy dsh-taskboard tool names in imported task prompts to the kanban-master API. */
export declare function rewriteLegacyTaskPrompt(prompt: string): {
    prompt: string;
    changed: boolean;
};
