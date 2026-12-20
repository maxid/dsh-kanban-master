/**
 * INT-204 owner-only admission for the Task Center HTTP surface.
 *
 * Mirrors Super Kanban's proven gate:
 * - DSH >= 0.2.3 WebServer admits `auth: "required"` routes and passes the
 *   already-admitted PeerScope as the 3rd handler argument. A supplied peer is
 *   authoritative: never fall back to connection.admit when it is present.
 * - older DSH calls handler(req, res) with peer === undefined; use
 *   connection.admit(req) then require peer.principal.kind === "owner".
 * - any unexpected shape, aborted signal or thrown admission fails closed.
 */
export type OwnerAdmission =
  | { ok: true }
  | { ok: false; status: number; error?: unknown };

export interface OwnerAdmissionConnection {
  admit?: (request: unknown) => unknown;
}

function admitSuppliedPeer(peer: unknown): OwnerAdmission {
  if (peer === null || typeof peer !== "object") return { ok: false, status: 403 };
  const scope = peer as { signal?: { aborted?: boolean }; principal?: { kind?: string } };
  if (scope.signal?.aborted === true) return { ok: false, status: 401 };
  if (scope.principal?.kind === "owner") return { ok: true };
  return { ok: false, status: 403 };
}

export function ownerAdmission(
  connection: OwnerAdmissionConnection | null | undefined,
  request: unknown,
  peer?: unknown,
): OwnerAdmission {
  try {
    if (peer !== undefined) return admitSuppliedPeer(peer);
    if (connection === null || connection === undefined || typeof connection.admit !== "function") {
      return { ok: false, status: 403 };
    }
    const admission = connection.admit(request);
    if (admission === null || typeof admission !== "object") return { ok: false, status: 403 };
    if ("rejection" in admission) {
      const status = Number((admission as { rejection: unknown }).rejection);
      return { ok: false, status: Number.isInteger(status) && status >= 400 && status <= 599 ? status : 403 };
    }
    const scope = (admission as { peer?: unknown }).peer;
    if (scope && typeof scope === "object") {
      const candidate = scope as { signal?: { aborted?: boolean }; principal?: { kind?: string } };
      if (candidate.signal?.aborted === true) return { ok: false, status: 401 };
      if (candidate.principal?.kind === "owner") return { ok: true };
    }
    return { ok: false, status: 403 };
  } catch (error) {
    return { ok: false, status: 403, error };
  }
}

export function unauthorizedMessage(status: number): string {
  return status === 401
    ? "session is no longer authorized; refresh or restart DSH"
    : "only the owner of this DSH instance may access the Task Center";
}
