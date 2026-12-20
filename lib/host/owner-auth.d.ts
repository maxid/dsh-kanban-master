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
export type OwnerAdmission = {
    ok: true;
} | {
    ok: false;
    status: number;
    error?: unknown;
};
export interface OwnerAdmissionConnection {
    admit?: (request: unknown) => unknown;
}
export declare function ownerAdmission(connection: OwnerAdmissionConnection | null | undefined, request: unknown, peer?: unknown): OwnerAdmission;
export declare function unauthorizedMessage(status: number): string;
