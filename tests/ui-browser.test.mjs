import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { createRequire } from "node:module";
import { chromium } from "playwright";

import { LedgerStore } from "../lib/host/ledger-store.js";
import { TaskCenterService } from "../lib/host/task-center.js";
import { createTaskCenterRoutes } from "../lib/host/task-center-http.js";
import { ExecutionEngine } from "../lib/host/execution.js";

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");

function staticFile(name) {
  if (name === "react.js") return fs.readFileSync(path.join(path.dirname(require.resolve("react/package.json")), "umd", "react.development.js"));
  if (name === "react-dom.js") return fs.readFileSync(path.join(path.dirname(require.resolve("react-dom/package.json")), "umd", "react-dom.development.js"));
  return fs.readFileSync(path.join(ROOT, name));
}

const APP_JS = `(function () {
  const React = window.React, ReactDOM = window.ReactDOM;
  const moduleDef = window.__loadedModule;
  const mod = moduleDef.factory((name) => { if (name === "react") return React; throw new Error("unknown module " + name); });
  const registrations = [];
  const sidebarTabDefs = [];
  const ctx = {
    slots: {
      inject(name, callback) {
        const returned = callback();
        if (returned && typeof returned.next === "function") { let step = returned.next(); while (!step.done) step = returned.next(); }
      },
      register(config, component) { registrations.push({ config, component }); return function () {}; },
    },
    inject(names, callback) {
      if (names.includes("sidebarRightTabs")) callback({
        effect(fn) { fn(); },
        sidebarRightTabs: { register(def) { sidebarTabDefs.push(def); return function () {}; } },
        sidebarRight: {},
      });
    },
    get(name) {
      if (name === "layout") return { selectPanel(panel) { window.__kmOpenedPanel = panel; } };
      return undefined;
    },
  };
  mod.apply(ctx);
  window.__kmTest = { registrations: registrations.map(r => ({ name: r.config.name, key: r.config.key, id: r.config.id, label: typeof r.config.label === "function" ? r.config.label() : null })), sidebarTabDefs: sidebarTabDefs.map(d => ({ id: d.id, kind: d.kind, title: typeof d.title === "function" ? d.title() : d.title })) };
  window.__kmRenderEntry = function (name) {
    const registration = registrations.find(r => r.config.name === name);
    if (!registration) return false;
    const container = document.createElement("div"); container.id = "km-extra-" + name.replaceAll(".", "-"); container.dataset.kmExtra = name;
    document.body.appendChild(container);
    ReactDOM.createRoot(container).render(React.createElement(registration.component, {}));
    return true;
  };
  const main = registrations.find(r => r.config.name === "main");
  ReactDOM.createRoot(document.getElementById("app")).render(React.createElement(main.component, {}));
})();`;

const HTML = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>dsh-kanban-master UI test</title>
<style>html,body,#app { margin:0; min-height:100%; } body { background:#f5eedc; }</style></head>
<body><div id="app"></div>
<script src="/react.js"></script><script src="/react-dom.js"></script>
<script>window.__ModuleLoader__ = { load(module) { window.__loadedModule = module; } };</script>
<script src="/client.js"></script><script src="/app.js"></script></body></html>`;

function seedTasks() {
  const now = Date.now();
  const base = (id, title, status, extra = {}) => ({
    schemaVersion: 3, id, title, description: "", prompt: "", workspaceId: "ws-ui", status, blocked: false,
    priority: "P2", tags: [], origin: "manual", lockedFields: [], comments: [], executions: [], version: 1,
    createdAt: now, updatedAt: now, ...extra,
  });
  const tasks = [
    base("t-ui-backlog", "Alpha blocked task", "backlog", { blocked: true, priority: "P1", description: "Alpha search needle" }),
    base("t-ui-todo", "Beta todo task", "todo", { priority: "P0" }),
    base("t-ui-progress", "Gamma in progress", "in_progress", { claimedBy: "s-ui" }),
    base("t-ui-review", "Delta in review", "in_review", {
      priority: "P1", waitingForHuman: true, waitingReason: "please check",
      goal: { text: "Review the delivery", status: "active", source: "session" },
      primarySessionId: "sess-ui-review", sessions: [{ id: "sess-ui-review", title: "Origin session", seqEnd: 42 }],
      acceptanceCriteria: "All checks pass", checklist: [{ id: "ch-ui-1", text: "Check it", checked: false, note: "pre-filled note" }],
      evidence: [{ id: "e-ui-1", kind: "user", text: "Observed quote", quote: "Observed quote", seq: 3, time: now - 3000 }],
      issues: [{ id: "i-ui-1", text: "Unresolved issue" }], nextSteps: ["next step"], artifacts: [{ id: "a-ui-1", name: "draft.md", path: "draft.md" }],
      subtasks: [{ id: "st-ui-1", text: "subtask", done: false }],
      comments: [{ id: "c-ui-1", body: "first comment", createdAt: now - 1000, author: { kind: "user" } }],
      history: [{ kind: "edit", from: "todo", to: "in_review", at: now - 500, by: "user", note: "handoff" }],
      lockedFields: ["progress"], completionBasis: "ai-suggestion", review: { requiresHuman: true },
    }),
    base("t-ui-exec", "Execution detail", "in_progress", {
      model: { provider: "fixture", model: "m1", reasoningEffort: "high" }, presetId: "standard",
      permission: "workspace-write", isolation: "worktree", branch: "task/exec+t-ui-exec", execution: { mode: "claim" },
      claimedBy: "sess-exec-1", primarySessionId: "sess-exec-1",
      executions: [{ id: "e-exec", outcome: "succeeded", attempt: 2, continuationRound: 1, sessionId: "sess-exec-1", startedAt: now - 2000, endedAt: now - 1000,
        report: { summary: "implemented X", changedFiles: ["a.ts"], checks: ["npm test"], artifacts: ["out.txt"], risk: "none" } }],
      comments: [{ id: "c-ui-2", body: "exec comment", createdAt: now - 400, author: { kind: "agent", sessionId: "sess-exec-1" } }],
      history: [{ kind: "edit", from: "todo", to: "in_progress", at: now - 2500, by: "agent" }],
    }),
    base("t-ui-done", "Epsilon done", "done", { priority: "P3" }),
    base("t-ui-search", "Zeta special window", "todo", { description: "unique specialneedle for search" }),
    base("t-ui-attention", "Eta follow up", "todo", { attention: "review" }),
    base("t-ui-scheduled", "Theta scheduled", "todo", { execution: { mode: "scheduled", cron: "*/5 * * * *", nextRunAt: now + 600_000 } }),
    base("t-ui-output", "Iota report", "in_review", { artifacts: [{ id: "a1", name: "report.md", path: "report.md" }], evidence: [{ id: "e1", text: "evidence text" }] }),
    base("t-ui-retry", "Retry exhausted task", "in_progress", { waitingForHuman: true, waitingReason: "retry exhausted", retryState: { transientRetries: 3, continuationRound: 0, noProgressStreak: 0 }, executions: [{ id: "e-ui-failed", outcome: "failed", attempt: 1, errorMessage: "429 too many", errorCategory: "transient" }] }),
  ];
  for (let i = 0; i < 30; i += 1) tasks.push(base(`t-ui-bulk-${i}`, `Bulk task ${String(i).padStart(2, "0")}`, i % 2 === 0 ? "backlog" : "todo"));
  return tasks;
}

async function startFixture(t, workspaceList = null) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "kanban-ui-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const store = new LedgerStore({ filePath: path.join(home, "ledger.json") });
  const service = new TaskCenterService({ store });
  await service.init();
  await service.store.mutate("ui-seed", (draft) => { draft.tasks = seedTasks(); });
  const routes = createTaskCenterRoutes({ service, ...(workspaceList ? { workspaces: () => workspaceList } : {}) });
  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url ?? "/", "http://localhost").pathname;
    if (pathname.startsWith("/task-center/api/")) {
      const route = routes.find((candidate) => pathname === candidate.prefix || pathname.startsWith(candidate.prefix + "/"));
      if (route === undefined) { res.writeHead(404); res.end(); return; }
      void route.handler(req, res, { principal: { kind: "owner" } }).catch(() => { try { res.writeHead(500); res.end("{}"); } catch { /* closed */ } });
      return;
    }
    const statics = { "/": ["index.html", "text/html; charset=utf-8", HTML], "/client.js": ["client.js", "application/javascript; charset=utf-8"], "/app.js": ["app.js", "application/javascript; charset=utf-8"], "/react.js": ["react.js", "application/javascript; charset=utf-8"], "/react-dom.js": ["react-dom.js", "application/javascript; charset=utf-8"] };
    const entry = statics[pathname];
    if (entry === undefined) { res.writeHead(404); res.end(); return; }
    const body = entry[0] === "index.html" ? entry[2] : entry[0] === "app.js" ? APP_JS : staticFile(entry[0]);
    res.writeHead(200, { "content-type": entry[1], "cache-control": "no-store" });
    res.end(body);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => { server.closeAllConnections?.(); await new Promise((resolve) => server.close(resolve)); });
  const address = server.address();
  return { service, base: `http://127.0.0.1:${address.port}` };
}

async function launch(t) {
  try { return await chromium.launch({ channel: "chrome", headless: true }); }
  catch { t.skip("Chrome channel unavailable for UI test"); return null; }
}

test("Chrome: unified task board shell, five columns, filters, paging, drag transitions, detail links and error recovery", async (t) => {
  const fixture = await startFixture(t);
  const browser = await launch(t);
  if (browser === null) return;
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 } });
  t.after(() => page.close());
  await page.goto(fixture.base + "/", { waitUntil: "domcontentloaded" });
  await page.locator(".km-column").first().waitFor();

  const shell = await page.evaluate(() => window.__kmTest.registrations);
  assert.equal(shell.filter((entry) => entry.name === "sidebar.panellist").length, 1);
  assert.equal(shell.find((entry) => entry.name === "sidebar.panellist").id, "dsh-kanban-master");
  assert.equal(shell.find((entry) => entry.name === "sidebar.panellist").label, "任务看板");
  assert.equal(shell.find((entry) => entry.name === "main").key, shell.find((entry) => entry.name === "sidebar.panellist").id);
  assert.equal(await page.locator(".km-tab").count(), 9);

  for (const [tabName, title] of [["待处理", "待处理"], ["项目", "项目"], ["列表", "任务列表"], ["层级", "层级"], ["时间线", "时间线"], ["日程", "日程"], ["产出", "产出"], ["维护", "维护"]]) {
    await page.getByRole("tab", { name: tabName }).click();
    await page.getByRole("heading", { name: title, level: 2 }).waitFor();
  }
  await page.getByRole("tab", { name: "看板" }).click();
  await page.locator(".km-column").first().waitFor();

  assert.equal(await page.locator(".km-column").count(), 5);
  for (const status of ["backlog", "todo", "in_progress", "in_review", "done"]) {
    assert.equal(await page.locator(`.km-column[data-status="${status}"]`).count(), 1, status);
  }
  assert.ok(await page.locator('.km-card[data-task-id="t-ui-backlog"][data-blocked="true"]').count());

  await page.getByLabel("只看 blocked").check();
  await page.waitForFunction(() => document.querySelectorAll(".km-card").length === 1);
  assert.equal(await page.locator(".km-card").getAttribute("data-task-id"), "t-ui-backlog");
  await page.getByLabel("只看 blocked").uncheck();

  await page.getByRole("tab", { name: "列表" }).click();
  await page.locator(".km-row").first().waitFor();
  assert.match(await page.locator(".km-pager").innerText(), /第 1 \/ 2 页/);
  await page.getByRole("button", { name: "下一页" }).click();
  await page.waitForFunction(() => /第 2 \/ 2 页/.test(document.querySelector(".km-pager")?.textContent || ""));
  await page.locator('input[type="search"]').fill("specialneedle");
  await page.waitForFunction(() => document.querySelectorAll(".km-row").length === 1);
  assert.match(await page.locator(".km-row").innerText(), /Zeta special window/);
  await page.locator('input[type="search"]').fill("nothing-matches-this");
  await page.getByText("没有匹配的任务。").waitFor();
  await page.locator('input[type="search"]').fill("");

  await page.getByRole("tab", { name: "看板" }).click();
  await page.locator(".km-column").first().waitFor();
  const before = await (await page.request.get(fixture.base + "/task-center/api/state")).json();
  const todoBefore = before.ledger.tasks.find((task) => task.id === "t-ui-todo");
  await page.evaluate(() => {
    const card = document.querySelector('.km-card[data-task-id="t-ui-todo"]');
    const column = document.querySelector('.km-column[data-status="in_progress"]');
    const dt = new DataTransfer();
    card.dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer: dt }));
    column.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: dt }));
    column.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt }));
  });
  await page.waitForFunction(() => !!document.querySelector('.km-column[data-status="in_progress"] .km-card[data-task-id="t-ui-todo"]'));
  const after = await (await page.request.get(fixture.base + "/task-center/api/state")).json();
  assert.equal(after.ledger.tasks.find((task) => task.id === "t-ui-todo").status, "in_progress");
  assert.equal(after.ledger.tasks.find((task) => task.id === "t-ui-todo").version, todoBefore.version + 1);

  // Invalid drop (in_progress → done) is rejected by the state machine and surfaced as a toast.
  await page.evaluate(() => {
    const card = document.querySelector('.km-card[data-task-id="t-ui-todo"]');
    const column = document.querySelector('.km-column[data-status="done"]');
    const dt = new DataTransfer();
    card.dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer: dt }));
    column.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: dt }));
    column.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt }));
  });
  await page.waitForFunction(() => /未移动/.test(document.querySelector(".km-toast")?.textContent || ""));
  assert.match(await page.locator(".km-toast").innerText(), /cannot move task/);

  await page.evaluate(() => window.dispatchEvent(new CustomEvent("super-kanban:open-task", { detail: { id: "t-ui-review" } })));
  await page.locator(".km-drawer").waitFor();
  assert.match(await page.locator(".km-drawer h2").innerText(), /Delta in review/);
  assert.match(await page.locator(".km-drawer").innerText(), /等待人工：please check/);
  await page.locator(".km-drawer-close").click();
  await page.locator(".km-drawer").waitFor({ state: "detached" });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("dsh-taskboard:focus-task", { detail: { id: "t-ui-scheduled" } })));
  await page.locator(".km-drawer").waitFor();
  assert.match(await page.locator(".km-drawer h2").innerText(), /Theta scheduled/);
  await page.locator(".km-drawer-close").click();

  // An API error is shown with a retry action; retry restores the board.
  await page.route("**/task-center/api/state", (route) => route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ ok: false, error: "boom", message: "boom" }) }));
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.locator(".km-error").waitFor();
  assert.match(await page.locator(".km-error").innerText(), /boom/);
  await page.unroute("**/task-center/api/state");
  await page.getByRole("button", { name: "重试" }).click();
  await page.locator(".km-column").first().waitFor();
});

test("Chrome: detail drawer covers observation & execution tasks, checklist/comment ifVersion, conflict feedback, keyboard and narrow width", async (t) => {
  const fixture = await startFixture(t);
  const browser = await launch(t);
  if (browser === null) return;
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  t.after(() => page.close());
  const external = [];
  page.on("request", (request) => { if (!request.url().startsWith(fixture.base)) external.push(request.url()); });
  const waitState = async (predicate, message) => {
    for (let i = 0; i < 250; i += 1) { if (predicate(fixture.service.snapshot())) return; await new Promise((resolve) => setTimeout(resolve, 20)); }
    throw new Error(message);
  };

  await page.goto(fixture.base + "/?task=t-ui-review", { waitUntil: "domcontentloaded" });
  await page.locator(".km-drawer").waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("aria-label")), "关闭任务详情");
  const observationText = await page.locator(".km-drawer").innerText();
  for (const expected of ["目标与来源会话", "Review the delivery", "sess-ui-review", "All checks pass", "Check it", "pre-filled note", "证据", "Observed quote", "问题", "Unresolved issue", "下一步", "next step", "产出", "draft.md", "子任务", "subtask", "评论与历史", "first comment", "handoff", "关系与属性", "AI 建议 · 待人工确认", "锁定 progress"]) {
    assert.ok(observationText.includes(expected), expected);
  }
  const box = await page.locator(".km-drawer").boundingBox();
  assert.ok(box.width <= 391, `drawer fits 390 viewport: ${box.width}`);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "narrow layout does not overflow");

  for (let i = 0; i < 6; i += 1) { await page.keyboard.press("Tab"); assert.equal(await page.evaluate(() => !!document.activeElement.closest(".km-drawer")), true); }

  await page.getByRole("checkbox", { name: "验收项：Check it" }).click();
  await waitState((ledger) => ledger.tasks.find((task) => task.id === "t-ui-review").version === 2, "checklist did not bump version to 2");
  assert.equal(fixture.service.snapshot().tasks.find((task) => task.id === "t-ui-review").checklist[0].checked, true);

  await page.getByLabel("评论内容").fill("nice work");
  await page.getByRole("button", { name: "添加评论" }).click();
  await waitState((ledger) => ledger.tasks.find((task) => task.id === "t-ui-review").comments.some((comment) => comment.body === "nice work"), "comment not added");
  assert.equal(fixture.service.snapshot().tasks.find((task) => task.id === "t-ui-review").version, 3);

  // Another writer bumps the task; the stale UI click must show the server conflict.
  await fixture.service.dispatch("task.update", { id: "t-ui-review", ifVersion: 3, patch: { title: "Server changed" } });
  await page.getByRole("button", { name: "移至 进行中" }).click();
  await page.waitForFunction(() => /未移动|version conflict/.test(document.querySelector(".km-toast")?.textContent || ""));
  assert.match(await page.locator(".km-toast").innerText(), /未移动/);
  assert.equal(fixture.service.snapshot().tasks.find((task) => task.id === "t-ui-review").title, "Server changed");
  await page.keyboard.press("Escape");
  await page.locator(".km-drawer").waitFor({ state: "detached" });

  await page.goto(fixture.base + "/?task=t-ui-exec", { waitUntil: "domcontentloaded" });
  await page.locator(".km-drawer").waitFor();
  const executionText = await page.locator(".km-drawer").innerText();
  for (const expected of ["执行配置", "fixture/m1 · high", "preset：standard", "permission：workspace-write", "isolation：worktree", "task/exec+t-ui-exec", "执行记录", "attempt 2", "implemented X", "改动文件：a.ts", "自验：npm test", "产出：out.txt", "剩余风险：none", "exec comment"]) {
    assert.ok(executionText.includes(expected), expected);
  }
  await page.getByRole("button", { name: "移至 待验收" }).click();
  await waitState((ledger) => ledger.tasks.find((task) => task.id === "t-ui-exec").status === "in_review", "execution task transition did not land");
  assert.deepEqual(external, [], "the page only talks to the same-origin owner API");
});


test("Chrome: acceptance confirmation, reject reason, execution start/stop/retry and release controls", async (t) => {
  const fixture = await startFixture(t);
  const browser = await launch(t);
  if (browser === null) return;
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 } });
  t.after(() => page.close());
  const waitState = async (predicate, message) => {
    for (let i = 0; i < 250; i += 1) { if (predicate(fixture.service.snapshot())) return; await new Promise((resolve) => setTimeout(resolve, 20)); }
    throw new Error(message);
  };
  const requests = [], handles = [];
  let sessionCounter = 0;
  const backend = {
    async start(request) {
      requests.push(request);
      const deferred = Promise.withResolvers();
      const handle = { sessionId: `ui-session-${++sessionCounter}`, completion: deferred.promise, resolve: (outcome) => deferred.resolve(outcome), cancel: async () => {} };
      handles.push(handle); return handle;
    }, isAlive: () => false,
  };
  const engine = new ExecutionEngine({ service: fixture.service, backend, maxConcurrent: 1 });
  fixture.service.executionEngine = engine;

  await page.goto(fixture.base + "/?task=t-ui-review", { waitUntil: "domcontentloaded" });
  await page.locator(".km-drawer").waitFor();
  assert.equal(await page.getByRole("button", { name: "验收通过" }).isEnabled(), true);
  await page.getByRole("button", { name: "验收通过" }).click();
  await page.getByRole("alert").filter({ hasText: "还有 1 项未勾选" }).waitFor();
  assert.equal(fixture.service.snapshot().tasks.find((task) => task.id === "t-ui-review").status, "in_review");
  await page.getByLabel("未勾完也确认验收").check();
  await page.getByRole("button", { name: "验收通过" }).click();
  await waitState((ledger) => ledger.tasks.find((task) => task.id === "t-ui-review").status === "done", "UI acceptance did not land");
  const accepted = fixture.service.snapshot().tasks.find((task) => task.id === "t-ui-review");
  assert.equal(accepted.completionBasis, "user");
  assert.equal(accepted.review.acceptedBy, "user");
  assert.ok(accepted.history.some((entry) => entry.kind === "accepted"));

  await page.goto(fixture.base + "/?task=t-ui-output", { waitUntil: "domcontentloaded" });
  await page.locator(".km-drawer").waitFor();
  const rejectButton = page.getByRole("button", { name: "退回修改" });
  assert.equal(await rejectButton.isDisabled(), true);
  await page.getByLabel("退回原因").fill("Please add tests");
  assert.equal(await rejectButton.isEnabled(), true);
  await rejectButton.click();
  await waitState((ledger) => ledger.tasks.find((task) => task.id === "t-ui-output").status === "in_progress", "UI reject did not land");
  const rejected = fixture.service.snapshot().tasks.find((task) => task.id === "t-ui-output");
  assert.equal(rejected.review.lastRejectionReason, "Please add tests");
  assert.ok(rejected.history.some((entry) => entry.kind === "rejected" && entry.note === "Please add tests"));

  await page.goto(fixture.base + "/?task=t-ui-progress", { waitUntil: "domcontentloaded" });
  await page.locator(".km-drawer").waitFor();
  await page.getByRole("button", { name: "释放认领" }).click();
  await waitState((ledger) => ledger.tasks.find((task) => task.id === "t-ui-progress").status === "todo", "release did not clear the claim");
  assert.equal(fixture.service.snapshot().tasks.find((task) => task.id === "t-ui-progress").claimedBy, undefined);

  await page.goto(fixture.base + "/?task=t-ui-todo", { waitUntil: "domcontentloaded" });
  await page.locator(".km-drawer").waitFor();
  await page.getByRole("button", { name: "立即执行" }).click();
  await waitState(() => requests.length === 1, "backend request did not start");
  await waitState((ledger) => ledger.tasks.find((task) => task.id === "t-ui-todo").status === "in_progress", "execution did not start");
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.locator(".km-drawer").waitFor();
  await page.getByRole("button", { name: "停止" }).click();
  await waitState((ledger) => ledger.tasks.find((task) => task.id === "t-ui-todo").status === "todo", "stop did not return task to todo");
  await page.getByRole("button", { name: "重试" }).click();
  await waitState(() => requests.length === 2, "retry did not dispatch");
  handles[1].resolve({ ok: true });
  await engine.waitForIdle();
  await page.goto(fixture.base + "/?task=t-ui-todo", { waitUntil: "domcontentloaded" });
  await page.locator(".km-drawer").waitFor();
  assert.equal(fixture.service.snapshot().tasks.find((task) => task.id === "t-ui-todo").status, "in_review");
  await page.getByRole("button", { name: "验收通过" }).click();
  await waitState((ledger) => ledger.tasks.find((task) => task.id === "t-ui-todo").status === "done", "post-execution acceptance did not land");
});

test("Chrome: side tab type, side pane, session-header button and floating summary share the same page", async (t) => {
  const fixture = await startFixture(t);
  const browser = await launch(t);
  if (browser === null) return;
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 } });
  t.after(() => page.close());
  await page.goto(fixture.base + "/", { waitUntil: "domcontentloaded" });
  await page.locator(".km-column").first().waitFor();
  const registrations = await page.evaluate(() => window.__kmTest.registrations.map((entry) => entry.name));
  for (const name of ["main", "sidebar.panellist", "sidebar.right.pane.tab", "conversation.session.header.utilities", "shell.overlay"]) {
    assert.ok(registrations.includes(name), name);
  }
  const tabDefs = await page.evaluate(() => window.__kmTest.sidebarTabDefs);
  assert.equal(tabDefs.length, 1);
  assert.equal(tabDefs[0].kind, "dsh-kanban-master");
  assert.equal(tabDefs[0].title, "任务看板");

  assert.equal(await page.evaluate(() => window.__kmRenderEntry("conversation.session.header.utilities")), true);
  await page.locator('[data-km-entry="header"]').click();
  assert.equal(await page.evaluate(() => window.__kmOpenedPanel), "dsh-kanban-master");

  assert.equal(await page.evaluate(() => window.__kmRenderEntry("sidebar.right.pane.tab")), true);
  await page.locator(".km-embedded").waitFor();
  assert.equal(await page.locator(".km-embedded .km-column").count(), 5);
  assert.equal(await page.locator(".km-embedded .km-tab").count(), 9);

  assert.equal(await page.evaluate(() => window.__kmRenderEntry("shell.overlay")), true);
  const floatButton = page.locator(".km-float-btn");
  await floatButton.waitFor();
  await floatButton.click();
  await page.locator(".km-float-card").waitFor();
  await page.waitForFunction(() => /待验收 2 · 待处理 3/.test(document.querySelector(".km-float-card")?.textContent || ""));
  assert.match(await page.locator(".km-float-card").innerText(), /运行中 3 · 最近 41/);
  await page.locator(".km-float-card button").click();
  await page.locator(".km-float-card").waitFor({ state: "detached" });
});


test("Chrome: waiting-for-human failed task offers continue/reset-budget and calls engine.retry", async (t) => {
  const fixture = await startFixture(t);
  const retried = [];
  fixture.service.executionEngine = { async retry(executionId) { retried.push(executionId); return { executionId: "e-ui-new", state: "queued" }; } };
  const browser = await launch(t);
  if (browser === null) return;
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 } });
  t.after(() => page.close());
  const waitState = async (predicate, message) => {
    for (let i = 0; i < 250; i += 1) { if (predicate(fixture.service.snapshot())) return; await new Promise((resolve) => setTimeout(resolve, 20)); }
    throw new Error(message);
  };
  await page.goto(fixture.base + "/?task=t-ui-retry", { waitUntil: "domcontentloaded" });
  await page.locator(".km-drawer").waitFor();
  assert.match(await page.locator(".km-drawer").innerText(), /retry exhausted/);
  const button = page.locator('[data-action="retry-continue"]');
  await button.waitFor();
  await button.click();
  await waitState((ledger) => ledger.tasks.find((task) => task.id === "t-ui-retry").waitingForHuman === false, "waitingForHuman was not cleared");
  await waitState((ledger) => ledger.tasks.find((task) => task.id === "t-ui-retry").retryState?.transientRetries === 0, "retry budget was not reset");
  assert.deepEqual(retried, ["e-ui-failed"]);
  const task = fixture.service.snapshot().tasks.find((candidate) => candidate.id === "t-ui-retry");
  assert.equal(task.version, 2);
  assert.ok(task.history.some((entry) => entry.kind === "retry_budget_reset"));
});

test("Chrome: maintenance view exposes a strict settings panel that persists via settings.update", async (t) => {
  const fixture = await startFixture(t);
  const browser = await launch(t);
  if (browser === null) return;
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  t.after(() => page.close());
  await page.goto(fixture.base + "/?view=maintenance", { waitUntil: "domcontentloaded" });
  await page.locator('[data-section="settings"]').waitFor();
  await page.getByLabel("最大并发").fill("5");
  await page.getByLabel("AI 预算").fill("7");
  await page.getByLabel("扫描启用").uncheck();
  await page.getByLabel("语言").selectOption("en");
  await page.getByRole("button", { name: "保存设置" }).click();
  await page.waitForFunction(() => /设置已保存/.test(document.querySelector(".km-toast")?.textContent || ""));
  const settings = fixture.service.snapshot().settings.unified;
  assert.equal(settings.maxConcurrent, 5);
  assert.equal(settings.aiBudget, 7);
  assert.equal(settings.scanEnabled, false);
  assert.equal(settings.locale, "en");
  // invalid patch is rejected and surfaced
  await page.getByLabel("最大并发").fill("99");
  await page.getByRole("button", { name: "保存设置" }).click();
  await page.waitForFunction(() => /设置未保存/.test(document.querySelector(".km-toast")?.textContent || ""));
  assert.equal(fixture.service.snapshot().settings.unified.maxConcurrent, 5);
});

test("Chrome: board multi-select creates a serial execution group and maintenance shows its status", async (t) => {
  const fixture = await startFixture(t);
  const browser = await launch(t);
  if (browser === null) return;
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 } });
  t.after(() => page.close());
  await page.goto(fixture.base + "/", { waitUntil: "domcontentloaded" });
  await page.locator(".km-column").first().waitFor();
  await page.getByLabel("选择任务 Beta todo task").check();
  await page.getByLabel("选择任务 Gamma in progress").check();
  await page.locator('[data-action="group-serial"]').click();
  for (let i = 0; i < 200; i += 1) {
    const groups = fixture.service.snapshot().settings?.executionGroups ?? [];
    if (groups.length === 1) break;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  const groups = fixture.service.snapshot().settings.executionGroups;
  assert.equal(groups.length, 1); assert.equal(groups[0].policy, "serial");
  assert.equal(groups[0].taskIds.length, 2);
  await page.getByRole("tab", { name: "维护" }).click();
  await page.locator('[data-section="groups"]').waitFor();
  assert.match(await page.locator('[data-section="groups"]').innerText(), /串行/);
  assert.match(await page.locator('[data-section="groups"]').innerText(), /0\/2 已达门/);
});

test("Chrome: unified UI screenshot capture (set KM_CAPTURE_UI_SCREENSHOTS=1)", async (t) => {
  if (process.env.KM_CAPTURE_UI_SCREENSHOTS !== "1") { t.skip("set KM_CAPTURE_UI_SCREENSHOTS=1 to regenerate site screenshots"); return; }
  const fixture = await startFixture(t, [{ id: "ws-ui", title: "DeepSeek Workspace", path: "/Users/demo/deepseek" }]);
  const browser = await launch(t);
  if (browser === null) return;
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: "light" });
  t.after(() => page.close());
  const out = (name) => path.join(ROOT, "site", "public", "screenshots", name);
  await page.goto(fixture.base + "/", { waitUntil: "domcontentloaded" });
  await page.locator(".km-column").first().waitFor();
  await page.screenshot({ path: out("ui-board-light.png") });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.locator(".km-column").first().waitFor();
  await page.screenshot({ path: out("ui-board-dark.png") });
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(fixture.base + "/", { waitUntil: "domcontentloaded" });
  await page.locator(".km-column").first().waitFor();
  await page.screenshot({ path: out("ui-board-mobile.png") });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(fixture.base + "/?task=t-ui-exec", { waitUntil: "domcontentloaded" });
  await page.locator(".km-drawer").waitFor();
  await page.screenshot({ path: out("ui-detail-execution.png") });
});

test("Chrome: dark color-scheme flips the board palette and reduced-motion preference is honored by the page", async (t) => {
  const fixture = await startFixture(t);
  const browser = await launch(t);
  if (browser === null) return;
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, colorScheme: "dark", reducedMotion: "reduce" });
  t.after(() => page.close());
  await page.goto(fixture.base + "/", { waitUntil: "domcontentloaded" });
  await page.locator(".km-column").first().waitFor();
  const palette = await page.evaluate(() => {
    const style = getComputedStyle(document.querySelector(".km-root"));
    return { bg: style.backgroundColor, color: style.color, reducedMotion: matchMedia("(prefers-reduced-motion: reduce)").matches, overflow: document.documentElement.scrollWidth > window.innerWidth + 1 };
  });
  assert.equal(palette.bg, "rgb(23, 24, 27)");
  assert.equal(palette.color, "rgb(230, 232, 235)");
  assert.equal(palette.reducedMotion, true);
  assert.equal(palette.overflow, false);
});

test("Chrome: locale=en from unified settings switches the UI shell labels to English", async (t) => {
  const fixture = await startFixture(t);
  await fixture.service.dispatch("settings.update", { patch: { locale: "en" } });
  const browser = await launch(t);
  if (browser === null) return;
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 } });
  t.after(() => page.close());
  await page.goto(fixture.base + "/", { waitUntil: "domcontentloaded" });
  await page.locator(".km-column").first().waitFor();
  assert.equal(await page.locator(".km-title").innerText(), "Task board");
  assert.equal(await page.locator(".km-tab").first().innerText(), "Board");
  assert.equal(await page.locator('.km-column[data-status="todo"] h2').innerText(), "Todo");
  assert.equal(await page.locator('.km-column[data-status="in_review"] h2').innerText(), "In review");
  // Locale is a real setting: switching back to zh via settings.update restores Chinese.
  await fixture.service.dispatch("settings.update", { patch: { locale: "zh" } });
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.locator(".km-column").first().waitFor();
  assert.equal(await page.locator(".km-title").innerText(), "任务看板");
});


test("Chrome: real DSH workspace titles show in filter/cards and SSE refreshes the live board", async (t) => {
  const workspaceList = [{ id: "ws-ui", title: "DeepSeek Workspace", path: "/Users/demo/deepseek" }];
  const fixture = await startFixture(t, workspaceList);
  const browser = await launch(t);
  if (browser === null) return;
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 } });
  t.after(() => page.close());
  await page.goto(fixture.base + "/", { waitUntil: "domcontentloaded" });
  await page.locator(".km-column").first().waitFor();
  const options = await page.getByLabel("按工作区筛选").locator("option").allTextContents();
  assert.ok(options.includes("DeepSeek Workspace"), JSON.stringify(options));
  assert.equal(options.includes("ws-ui"), false, "raw id should not be the visible label");
  assert.match(await page.locator(".km-card").first().innerText(), /DeepSeek Workspace/);
  await page.getByLabel("按工作区筛选").selectOption("ws-ui");
  assert.ok(await page.locator(".km-card").count() > 0);
  // A store change must arrive over SSE without reloading the page.
  await fixture.service.dispatch("task.create", { title: "SSE live task", status: "todo", workspaceId: "ws-ui" });
  await page.locator(".km-card", { hasText: "SSE live task" }).waitFor({ timeout: 5000 });
});
