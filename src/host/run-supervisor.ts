/** INT-311 Run leases + startup reconciliation (owner-instance lease, adopt/interrupt). */
import { randomUUID } from "node:crypto";
import type { TaskCenterService } from "./task-center.js";
import type { ExecutionBackend, ExecutionEngine } from "./execution.js";
import { assertTaskVersion } from "./ledger-store.js";
import { markInterruption } from "./progress.js";

export interface RunLease {
  id: string; ownerInstance: string; acquiredAt: number; heartbeatAt: number;
  expiresAt: number; generation: number;
}
export interface RunSupervisorOptions {
  service: TaskCenterService; engine?: ExecutionEngine; backend?: ExecutionBackend;
  ownerInstance?: string; leaseMs?: number; now?: () => number;
  /** how many interrupted runs one reconcile may auto-resume (default 3) */
  maxAutoResumes?: number;
  /** DSH's own session-auto-resume is enabled: we must not start a second resumer */
  sessionAutoResume?: boolean;
  /** A desktop may be restoring or waiting for a decision on just some sessions. */
  restoringSessions?: () => Promise<Set<string>>;
}
export interface ReconcileReport {
  adopted: string[]; interrupted: string[]; resumed: string[]; skipped: string[];
}

function locate(snapshot: any, executionId: string): { task: any; execution: any } | undefined {
  for (const task of snapshot.tasks ?? []) {
    const execution = task.executions?.find((row: any) => row?.id === executionId);
    if (execution) return { task, execution };
  }
  return undefined;
}

export class RunSupervisor {
  readonly service: TaskCenterService;
  readonly engine?: ExecutionEngine;
  readonly backend?: ExecutionBackend;
  readonly ownerInstance: string;
  readonly leaseMs: number;
  readonly #now: () => number;
  readonly #maxAutoResumes: number;
  readonly #sessionAutoResume: boolean;
  readonly #restoringSessions?: RunSupervisorOptions["restoringSessions"];

  constructor(options: RunSupervisorOptions) {
    this.service = options.service; this.engine = options.engine;
    this.backend = options.backend ?? options.engine?.backend;
    this.ownerInstance = options.ownerInstance ?? `host_${randomUUID().slice(0, 8)}`;
    this.leaseMs = options.leaseMs ?? 30_000; this.#now = options.now ?? (() => Date.now());
    this.#maxAutoResumes = options.maxAutoResumes ?? 3;
    this.#sessionAutoResume = options.sessionAutoResume ?? false;
    this.#restoringSessions = options.restoringSessions;
  }

  /** Acquire the execution lease atomically. With ifVersion the task version is CAS-checked too. */
  async acquire(executionId: string, options: { ifVersion?: number } = {}): Promise<boolean> {
    let acquired = false;
    await this.service.store.mutate("run.lease.acquire", (draft: any) => {
      const found = locate(draft, executionId);
      if (found === undefined || !["queued", "running"].includes(found.execution.outcome)) return;
      if (options.ifVersion !== undefined) assertTaskVersion(found.task, options.ifVersion);
      const previous = found.execution.lease as RunLease | undefined;
      if (previous && previous.ownerInstance !== this.ownerInstance && previous.expiresAt > this.#now()) return;
      const now = this.#now();
      found.execution.lease = {
        id: `lease_${randomUUID().slice(0, 12)}`, ownerInstance: this.ownerInstance,
        acquiredAt: now, heartbeatAt: now, expiresAt: now + this.leaseMs,
        generation: Number(previous?.generation ?? 0) + 1,
      };
      acquired = true;
    });
    return acquired;
  }

  /** Renew only a lease owned by this instance. */
  async heartbeat(executionId: string): Promise<boolean> {
    let ok = false;
    await this.service.store.mutate("run.lease.heartbeat", (draft: any) => {
      const found = locate(draft, executionId);
      if (found === undefined || found.execution.lease?.ownerInstance !== this.ownerInstance) return;
      const now = this.#now();
      found.execution.lease.heartbeatAt = now; found.execution.lease.expiresAt = now + this.leaseMs;
      ok = true;
    });
    return ok;
  }

  async release(executionId: string): Promise<boolean> {
    let ok = false;
    await this.service.store.mutate("run.lease.release", (draft: any) => {
      const found = locate(draft, executionId);
      if (found === undefined || found.execution.lease?.ownerInstance !== this.ownerInstance) return;
      delete found.execution.lease; ok = true;
    });
    return ok;
  }

  /** Startup/hot-reload: adopt live agents, interrupt dead runs, optionally resume within a budget. */
  async reconcile(options: { autoResume?: boolean } = {}): Promise<ReconcileReport> {
    await this.service.ready();
    const report: ReconcileReport = { adopted: [], interrupted: [], resumed: [], skipped: [] };
    const snapshot: any = this.service.snapshot();
    const running: Array<{ taskId: string; execution: any }> = [];
    for (const task of snapshot.tasks ?? []) for (const execution of task.executions ?? []) {
      if (execution?.outcome === "running" && !this.engine?.owns?.(execution.id)) running.push({ taskId: task.id, execution });
    }
    const restoring = running.length ? await this.#restoringSessions?.() : undefined;
    const foreign = (lease?: RunLease) => lease && lease.ownerInstance !== this.ownerInstance && lease.expiresAt > this.#now();
    for (const { taskId, execution } of running) {
      const lease = execution.lease as RunLease | undefined;
      if (foreign(lease) || restoring?.has(execution.sessionId)) { report.skipped.push(execution.id); continue; }
      let alive = false;
      try { alive = this.backend?.isAlive ? await this.backend.isAlive(String(execution.sessionId)) : false; }
      catch { report.skipped.push(execution.id); continue; }
      if (alive) {
        const adopted = await this.service.store.mutate("run.adopted", (draft: any) => {
          const found = locate(draft, execution.id); if (found === undefined || found.execution.outcome !== "running") return;
          if (foreign(found.execution.lease) || this.engine?.owns?.(execution.id)) return;
          const now = this.#now(); const old = found.execution.lease as RunLease | undefined;
          found.execution.lease = { id: `lease_${randomUUID().slice(0, 12)}`, ownerInstance: this.ownerInstance, acquiredAt: now, heartbeatAt: now, expiresAt: now + this.leaseMs, generation: Number(old?.generation ?? 0) + 1 };
          found.task.history = [...(found.task.history ?? []), { kind: "run_adopted", by: this.ownerInstance, at: now, note: `adopted ${execution.id} session ${execution.sessionId ?? "?"}` }];
          return { title: String(found.task.title) };
        });
        if (!adopted.result) continue;
        this.engine?.adopt?.(execution.id, taskId, execution.sessionId, execution.fromSeq, adopted.result.title);
        report.adopted.push(execution.id); continue;
      }
      const interrupted = await this.service.store.mutate("run.interrupted", (draft: any) => {
        const found = locate(draft, execution.id); if (found === undefined || found.execution.outcome !== "running") return;
        if (foreign(found.execution.lease) || this.engine?.owns?.(execution.id)) return;
        const now = this.#now(); found.execution.outcome = "interrupted"; found.execution.endedAt = now;
        found.execution.errorMessage = "host restarted or execution session is no longer alive";
        found.execution.errorCategory = "host-interrupted";
        delete found.execution.lease;
        if (found.task.claimedBy === found.execution.sessionId) { delete found.task.claimedBy; delete found.task.claimedAt; }
        markInterruption(draft, found.task, this.#sessionAutoResume);
        found.task.history = [...(found.task.history ?? []), { kind: "run_interrupted", by: this.ownerInstance, at: now, note: `lease expired or session dead: ${execution.id}` }];
        found.task.updatedAt = now;
        return true;
      });
      if (!interrupted.result) continue;
      report.interrupted.push(execution.id);
      if (options.autoResume === true && report.resumed.length < this.#maxAutoResumes && this.engine !== undefined) {
        if (this.#sessionAutoResume) {
          await this.service.store.mutate("run.auto_resume_deferred", (draft: any) => {
            const found = locate(draft, execution.id); if (found === undefined) return;
            found.task.history = [...(found.task.history ?? []), { kind: "auto_resume_deferred", by: this.ownerInstance, at: this.#now(), note: "deferred to DSH session-auto-resume (single resumer)" }];
          });
        } else {
          try { await this.engine.resume(execution.id); report.resumed.push(execution.id); } catch { /* stays interrupted for manual retry */ }
        }
      }
    }
    return report;
  }

  /** Graceful host shutdown: running runs become interrupted and leases are cleared. */
  async shutdown(): Promise<string[]> {
    const out: string[] = [];
    await this.service.store.mutate("run.supervisor.shutdown", (draft: any) => {
      for (const task of draft.tasks ?? []) for (const execution of task.executions ?? []) {
        if (execution?.outcome === "running" && execution.lease?.ownerInstance === this.ownerInstance) {
          execution.outcome = "interrupted"; execution.endedAt = this.#now();
          execution.errorMessage = "host shut down gracefully";
          execution.errorCategory = "host-shutdown";
          if (task.claimedBy === execution.sessionId) { delete task.claimedBy; delete task.claimedAt; }
          markInterruption(draft, task, this.#sessionAutoResume);
          delete execution.lease; out.push(execution.id);
          task.history = [...(task.history ?? []), { kind: "run_shutdown_interrupted", by: this.ownerInstance, at: this.#now(), note: execution.id }];
        }
      }
    });
    return out;
  }
}
