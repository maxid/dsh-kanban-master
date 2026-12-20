/**
 * dsh-kanban-master — host entry (M0 scaffold).
 *
 * This is the initial engineering skeleton only: it proves that the package
 * can be built, loaded by DeepSeek Harness as a bundle, and tested. The task
 * ledger / observation / execution / UI modules arrive in later milestones
 * (see docs/design and the integration task specification).
 */
export const name = "dsh-kanban-master";

/** Minimal host-context face used by the scaffold logger. */
interface HostContext {
  logger?: {
    info?: (message: string) => void;
  };
}

/**
 * Mount the host half.
 * @param ctx - Cordis host context of the mounted bundle.
 */
export function apply(ctx: HostContext): void {
  const message = "[dsh-kanban-master] loaded (M0 scaffold)";
  ctx.logger?.info?.(message);
  // Hosts may not route logger notices to their launcher log; this one line
  // lets the isolated-bundle smoke test (and early adopters) confirm mounting.
  console.info(message);
}
