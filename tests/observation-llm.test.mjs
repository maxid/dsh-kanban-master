import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { zstdCompressSync } from "node:zlib";

import { LedgerStore } from "../lib/host/ledger-store.js";
import { TaskCenterService } from "../lib/host/task-center.js";
import { runObservationScan } from "../lib/host/observation.js";
import { createObservationLlm } from "../lib/host/observation-llm.js";

const session = {
  id: "s1", source: "v4", sigKey: "k", lastSeq: 5, lastActivityAt: 1, title: "Session title", workspaceId: "ws-a",
  userMessages: [{ text: "please build X", seq: 2, time: 1 }], todos: [{ text: "step one", done: false }], eventCount: 3,
};

function fakeStream(text) {
  const calls = [];
  return {
    calls,
    async *stream(options) {
      calls.push(options);
      yield { type: "text-delta", text: text.slice(0, 5) };
      yield { type: "text-delta", text: text.slice(5) };
      yield { type: "finish", reason: { kind: "stop" } };
    },
  };
}

test("createObservationLlm turns streamed JSON into a proposal using the configured provider/model", async () => {
  const stream = fakeStream('{"title":"LLM title","description":"desc","nextSteps":["a"]}');
  const llm = createObservationLlm({ llm: () => stream, model: () => "prov/mdl" });
  const proposal = await llm(session);
  assert.equal(proposal.title, "LLM title");
  assert.equal(proposal.description, "desc");
  assert.deepEqual(proposal.nextSteps, ["a"]);
  assert.equal(stream.calls.length, 1);
  assert.equal(stream.calls[0].provider, "prov");
  assert.equal(stream.calls[0].model, "mdl");
  assert.match(stream.calls[0].messages[0].content[0].text, /please build X/);
});

test("createObservationLlm returns undefined without calling the model when no model is configured", async () => {
  const stream = fakeStream('{"title":"unused"}');
  const llm = createObservationLlm({ llm: () => stream, model: () => "" });
  assert.equal(await llm(session), undefined);
  assert.equal(stream.calls.length, 0);
  const noService = createObservationLlm({ llm: () => undefined, model: () => "prov/mdl" });
  assert.equal(await noService(session), undefined);
});

test("createObservationLlm rejects non-JSON output and failed stream finishes", async () => {
  assert.equal(await createObservationLlm({ llm: () => fakeStream("not json at all"), model: () => "p/m" })(session), undefined);
  const failing = {
    async *stream() {
      yield { type: "text-delta", text: "{}" };
      yield { type: "finish", reason: { kind: "error" } };
    },
  };
  assert.equal(await createObservationLlm({ llm: () => failing, model: () => "p/m" })(session), undefined);
});

test("model input is redacted, cancellation reaches the host, and incomplete streams cannot write proposals", async () => {
  const abort = new AbortController();
  let request;
  const llm = createObservationLlm({ model: () => "p/m", llm: () => ({
    async *stream(options) {
      request = options;
      yield { type: "text-delta", text: '{"title":"partial"}' };
      abort.abort();
      yield { type: "finish", reason: { kind: "stop" } };
    },
  }) });
  assert.equal(await llm({ ...session, title: "token=secretvalue" }, abort.signal), undefined);
  assert.equal(request.signal.aborted, true);
  assert.doesNotMatch(JSON.stringify(request.messages), /secretvalue/);
  const partial = createObservationLlm({ model: () => "p/m", llm: () => ({
    async *stream() { yield { type: "text-delta", text: '{"title":"partial"}' }; },
  }) });
  assert.equal(await partial(session), undefined);
});

test("observation scan accepts dynamic aiEnabled and maxAiCalls functions", async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "kanban-obs-llm-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  fs.mkdirSync(path.join(home, "storages"), { recursive: true });
  fs.writeFileSync(path.join(home, "storages", "workspace.json"), JSON.stringify({
    tables: { workspaces: { "ws-a": { path: "/proj/a", title: "A", sessionIds: ["sess-1"] } } },
    global: { workspaceIds: ["ws-a"] },
  }));
  const directory = path.join(home, "sessions", "fixture", "sess-1");
  fs.mkdirSync(directory, { recursive: true });
  const events = [
    { type: "session", seq: 1, time: 1000, data: { id: "sess-1", cwd: "/proj/a", createdAt: 1000, version: 4, isSeeded: false } },
    { type: "user/message", seq: 2, time: 1001, data: { content: [{ type: "text", text: "please build X" }] } },
    { type: "turn/end", seq: 3, time: 1002, data: { reason: { kind: "completed" } } },
  ];
  fs.writeFileSync(path.join(directory, "session.v4.jsonl.zstd"), zstdCompressSync(Buffer.from(events.map((e) => JSON.stringify(e)).join("\n") + "\n")));
  const service = new TaskCenterService({ store: new LedgerStore({ filePath: path.join(home, "dsh-kanban-master.json") }) });
  await service.init();
  const llm = async () => ({ title: "AI title" });

  const disabled = await runObservationScan(service, { dshHome: home, mode: "full", llm, aiEnabled: () => false });
  assert.equal(disabled.aiCalls, 0);
  assert.equal(disabled.created, 1);

  const overBudget = await runObservationScan(service, { dshHome: home, mode: "full", llm, aiEnabled: () => true, maxAiCalls: () => 0 });
  assert.equal(overBudget.aiCalls, 0);
  assert.equal(overBudget.aiBudgetSkipped, 1);
  assert.equal(overBudget.created, 0); // same session, title unchanged unless LLM applies

  const allowed = await runObservationScan(service, { dshHome: home, mode: "full", llm, aiEnabled: () => true, maxAiCalls: () => 5 });
  assert.equal(allowed.aiCalls, 1);
  const task = service.snapshot().tasks.find((row) => row.id.startsWith("t_obs_"));
  assert.equal(task.title, "AI title");
});

test("host entry wires the observation LLM and an incremental auto scan timer", async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "kanban-obs-entry-"));
  const previousHome = process.env.DSH_HOME;
  const previousInterval = process.env.DSH_KANBAN_MASTER_SCAN_INTERVAL_MS;
  process.env.DSH_HOME = home;
  process.env.DSH_KANBAN_MASTER_SCAN_INTERVAL_MS = "40";
  t.after(() => {
    if (previousHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = previousHome;
    if (previousInterval === undefined) delete process.env.DSH_KANBAN_MASTER_SCAN_INTERVAL_MS; else process.env.DSH_KANBAN_MASTER_SCAN_INTERVAL_MS = previousInterval;
    fs.rmSync(home, { recursive: true, force: true });
  });
  fs.mkdirSync(path.join(home, "storages"), { recursive: true });
  fs.writeFileSync(path.join(home, "storages", "workspace.json"), JSON.stringify({
    tables: { workspaces: { "ws-a": { path: "/proj/a", title: "A", sessionIds: ["sess-auto"] } } },
    global: { workspaceIds: ["ws-a"] },
  }));
  const directory = path.join(home, "sessions", "fixture", "sess-auto");
  fs.mkdirSync(directory, { recursive: true });
  const events = [
    { type: "session", seq: 1, time: 1000, data: { id: "sess-auto", cwd: "/proj/a", createdAt: 1000, version: 4, isSeeded: false } },
    { type: "user/message", seq: 2, time: 1001, data: { content: [{ type: "text", text: "auto scan this session" }] } },
    { type: "turn/end", seq: 3, time: 1002, data: { reason: { kind: "completed" } } },
  ];
  fs.writeFileSync(path.join(directory, "session.v4.jsonl.zstd"), zstdCompressSync(Buffer.from(events.map((e) => JSON.stringify(e)).join("\n") + "\n")));
  fs.writeFileSync(path.join(home, "dsh-kanban-master.json"), JSON.stringify({
    schemaVersion: 3, revision: 0, tasks: [], settings: { unified: { model: "prov/mdl", aiEnabled: true, aiBudget: 5, scanEnabled: true } },
  }));
  const mod = await import("../lib/index.js");
  const llmCalls = [];
  const llmService = {
    async *stream(options) {
      llmCalls.push(options);
      yield { type: "text-delta", text: '{"title":"AI auto title"}' };
      yield { type: "finish", reason: { kind: "stop" } };
    },
  };
  let service;
  mod.apply({
    logger: { info() {}, warn() {} },
    provide: (_name, value) => { service = value; },
    effect: (setup) => { const dispose = setup(); if (dispose) t.after(dispose); },
    get: (name) => (name === "llm" ? llmService : undefined),
    inject: () => {},
  });
  await service.ready();
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline && !service.snapshot().tasks.some((task) => task.id.startsWith("t_obs_"))) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  const task = service.snapshot().tasks.find((row) => row.id.startsWith("t_obs_"));
  assert.ok(task, "auto scan must create the observed task");
  assert.equal(task.title, "AI auto title");
  assert.ok(llmCalls.length >= 1);
  assert.equal(llmCalls[0].provider, "prov");
  assert.equal(llmCalls[0].model, "mdl");
});
