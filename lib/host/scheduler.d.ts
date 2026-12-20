import type { TaskV3 } from "../shared/task-v3.js";
import type { TaskCenterService } from "./task-center.js";
export interface CronMatch {
    minutes: ReadonlySet<number>;
    hours: ReadonlySet<number>;
    days: ReadonlySet<number>;
    months: ReadonlySet<number>;
    weekdays: ReadonlySet<number>;
}
/** Parse a five-field cron (star, star-slash-step, number, range, lists); Sun=0 or 7. */
export declare function parseCron(expr: string): CronMatch | null;
/** Next matching minute (local time) at or after `from`; null within four years. */
export declare function nextCronTime(match: CronMatch, from: number): number | null;
export declare function parseRunAt(value: unknown): number | null;
export interface SchedulerTimerFace {
    setInterval(fn: () => void, ms: number): unknown;
    clearInterval(handle: unknown): void;
    setTimeout?(fn: () => void, ms: number): unknown;
    clearTimeout?(handle: unknown): void;
}
export interface SchedulerDeps {
    service: TaskCenterService;
    /** Called for a due task; normally `(id) => engine.startTask(id)`. */
    dispatch: (taskId: string) => Promise<unknown> | unknown;
    now?: () => number;
    maxConcurrent?: number;
    skipAfterMs?: number;
    tickMs?: number;
    timers?: SchedulerTimerFace;
}
export interface SchedulerTickResult {
    dispatched: string[];
    skipped: string[];
    errors: string[];
    queued: string[];
}
export declare class SchedulerService {
    #private;
    constructor(deps: SchedulerDeps);
    start(): void;
    dispose(): void;
    /** One pass; concurrent calls share the same in-flight promise. */
    tick(nowValue?: number): Promise<SchedulerTickResult>;
}
/**
 * Apply periodic completion policy for a successful scheduled run:
 * `rearm` returns the same card to todo for the next cron; `spawn` leaves
 * this card in review, creates a fresh successor todo card for the next cron,
 * and consumes the original schedule. Returns the successor (if any).
 */
export declare function applyPeriodicCompletion(ledger: {
    tasks: TaskV3[];
}, taskId: string, executionId: string, ok: boolean, now: number): TaskV3 | undefined;
