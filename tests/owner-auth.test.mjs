import test from "node:test";
import assert from "node:assert/strict";
import { ownerAdmission } from "../lib/host/owner-auth.js";

const ownerPeer = () => ({ principal: { kind: "owner" } });
const conn = (result) => ({ admit: () => result });
const forbidden = (value) => value.ok === false && value.status === 403;

test("a pre-admitted owner PeerScope is admitted without falling back to connection.admit", () => {
  let called = false;
  const connection = { admit() { called = true; return { peer: ownerPeer() }; } };
  assert.deepEqual(ownerAdmission(connection, {}, ownerPeer()), { ok: true });
  assert.equal(called, false);
});

test("supplied malformed/non-owner/aborted peers are rejected and never fall back", () => {
  const ownerFallback = { admit: () => ({ peer: ownerPeer() }) };
  for (const peer of [null, {}, { principal: { kind: "other" } }, { principal: { kind: "user" } }, "owner"]) {
    assert.ok(forbidden(ownerAdmission(ownerFallback, {}, peer)), JSON.stringify(peer));
  }
  const aborted = new AbortController(); aborted.abort();
  assert.deepEqual(ownerAdmission(ownerFallback, {}, { ...ownerPeer(), signal: aborted.signal }), { ok: false, status: 401 });
});

test("legacy connection.admit fallback admits only the owner and passes through rejections", () => {
  assert.deepEqual(ownerAdmission(conn({ peer: ownerPeer() }), {}), { ok: true });
  assert.ok(forbidden(ownerAdmission(conn({ peer: { principal: { kind: "other" } } }), {})));
  assert.deepEqual(ownerAdmission(conn({ rejection: 401 }), {}), { ok: false, status: 401 });
  assert.deepEqual(ownerAdmission(conn({ rejection: 403 }), {}), { ok: false, status: 403 });
  assert.deepEqual(ownerAdmission(conn({ rejection: 200 }), {}), { ok: false, status: 403 });
  assert.deepEqual(ownerAdmission(conn({ rejection: "yes" }), {}), { ok: false, status: 403 });
  const aborted = new AbortController(); aborted.abort();
  assert.deepEqual(ownerAdmission(conn({ peer: { ...ownerPeer(), signal: aborted.signal } }), {}), { ok: false, status: 401 });
});

test("missing or throwing admission fails closed", () => {
  assert.ok(forbidden(ownerAdmission(null, {})));
  assert.ok(forbidden(ownerAdmission({}, {})));
  assert.ok(forbidden(ownerAdmission(conn(null), {})));
  assert.ok(forbidden(ownerAdmission(conn("owner"), {})));
  assert.ok(forbidden(ownerAdmission({ admit() { throw new Error("broken"); } }, {})));
});
