type Json = Record<string, any>;
/** Map one Super Kanban task (state.json v2) to Task v3. */
export declare function migrateSuperKanbanTask(raw: Json): Json;
/** Map one dsh-taskboard TaskRecord to Task v3. */
export declare function migrateTaskboardTask(raw: Json): Json;
export {};
