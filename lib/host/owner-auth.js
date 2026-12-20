function admitSuppliedPeer(peer) {
    if (peer === null || typeof peer !== "object")
        return { ok: false, status: 403 };
    const scope = peer;
    if (scope.signal?.aborted === true)
        return { ok: false, status: 401 };
    if (scope.principal?.kind === "owner")
        return { ok: true };
    return { ok: false, status: 403 };
}
export function ownerAdmission(connection, request, peer) {
    try {
        if (peer !== undefined)
            return admitSuppliedPeer(peer);
        if (connection === null || connection === undefined || typeof connection.admit !== "function") {
            return { ok: false, status: 403 };
        }
        const admission = connection.admit(request);
        if (admission === null || typeof admission !== "object")
            return { ok: false, status: 403 };
        if ("rejection" in admission) {
            const status = Number(admission.rejection);
            return { ok: false, status: Number.isInteger(status) && status >= 400 && status <= 599 ? status : 403 };
        }
        const scope = admission.peer;
        if (scope && typeof scope === "object") {
            const candidate = scope;
            if (candidate.signal?.aborted === true)
                return { ok: false, status: 401 };
            if (candidate.principal?.kind === "owner")
                return { ok: true };
        }
        return { ok: false, status: 403 };
    }
    catch (error) {
        return { ok: false, status: 403, error };
    }
}
export function unauthorizedMessage(status) {
    return status === 401
        ? "session is no longer authorized; refresh or restart DSH"
        : "only the owner of this DSH instance may access the Task Center";
}
//# sourceMappingURL=owner-auth.js.map