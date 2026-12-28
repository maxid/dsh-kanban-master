import test from "node:test";
import assert from "node:assert/strict";

import { readStoredWorkspaceRows, workspaceMainDirectory } from "../lib/host/workspace-compat.js";
import { workspaceFace } from "../lib/host/tools.js";

test("workspaceMainDirectory reads DSH 0.4 environments.mainDirectory and falls back to legacy path", () => {
  const registry = {
    environments: {
      mainDirectory(id) {
        assert.equal(id, "env-1");
        return "/proj/from-environment";
      },
    },
  };
  assert.equal(workspaceMainDirectory(registry, { id: "ws-1", defaultEnvironmentId: "env-1" }), "/proj/from-environment");
  // DSH 0.3 records only carry the flat path.
  assert.equal(workspaceMainDirectory({}, { id: "ws-old", path: "/proj/legacy" }), "/proj/legacy");
  // A registry face without mainDirectory can still resolve resources.
  assert.equal(workspaceMainDirectory(
    { environments: { get: (id) => id === "env-2" ? { resources: [{ kind: "dir", path: "/proj/structural" }] } : undefined } },
    { defaultEnvironmentId: "env-2" },
  ), "/proj/structural");
  assert.equal(workspaceMainDirectory({ environments: { mainDirectory() { throw new Error("missing environment"); } } }, { defaultEnvironmentId: "gone", path: "/proj/fallback" }), "/proj/fallback");
  assert.equal(workspaceMainDirectory(undefined, { id: "ws-none" }), undefined);
  assert.equal(workspaceMainDirectory(registry, null), undefined);
});

test("workspaceFace exposes environment main directories to the task tools", () => {
  const workspaces = [
    { id: "ws-v3", title: "V3", defaultEnvironmentId: "env-1" },
    { id: "ws-v2", title: "V2", path: "/proj/v2" },
  ];
  const registry = {
    environments: { mainDirectory: (id) => id === "env-1" ? "/proj/v3" : undefined },
    get: (id) => workspaces.find((ws) => ws.id === id),
    list: () => workspaces,
    resolveByPath: (value) => value === "/proj/v3" ? workspaces[0] : undefined,
  };
  const face = workspaceFace(registry);
  assert.deepEqual(face.get("ws-v3"), { id: "ws-v3", title: "V3", path: "/proj/v3" });
  assert.deepEqual(face.get("ws-v2"), { id: "ws-v2", title: "V2", path: "/proj/v2" });
  assert.equal(face.get("missing"), undefined);
  assert.deepEqual(face.list(), [
    { id: "ws-v3", title: "V3", path: "/proj/v3" },
    { id: "ws-v2", title: "V2", path: "/proj/v2" },
  ]);
});

test("readStoredWorkspaceRows accepts workspace v2 and v3 snapshots", () => {
  const v2 = readStoredWorkspaceRows({
    global: { workspaceIds: ["a"] },
    tables: { workspaces: { a: { title: "A", path: "/proj/a", sessionIds: ["s-a"] } } },
  });
  assert.deepEqual(v2, [{ id: "a", sessionIds: ["s-a"], path: "/proj/a" }]);

  const v3 = readStoredWorkspaceRows({
    unit: { name: "workspace", version: 3 },
    global: { workspaceIds: ["b", "c"] },
    tables: {
      workspaces: {
        b: { title: "B", defaultEnvironmentId: "env-b", sessionIds: ["s-b"] },
        c: { title: "C", defaultEnvironmentId: "env-missing", sessionIds: [] },
      },
      environments: {
        "env-b": { resources: [{ kind: "dir", path: "/proj/b" }, { kind: "dir", path: "/proj/b-extra" }] },
      },
    },
  });
  assert.deepEqual(v3, [
    { id: "b", sessionIds: ["s-b"], path: "/proj/b" },
    { id: "c", sessionIds: [] },
  ]);
  assert.deepEqual(readStoredWorkspaceRows(null), []);
});
