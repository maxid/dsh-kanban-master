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
import { exportLedger } from "../lib/host/transfer.js";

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
      if (name === "modelDirectories") return window.__kmModelDirectories;
      if (name === "remote") return window.__kmRemote;
      if (name === "layout") return { selectPanel(panel) { window.__kmOpenedPanel = panel; } };
      if (name === "uiWorkspace") return {
        openSession(id) { window.__kmOpenedSession = id; },
        async pickDirectory() { return typeof window.__kmPickDirectory === "function" ? await window.__kmPickDirectory() : null; },
      };
      return undefined;
    },
  };
  mod.apply(ctx);
  window.__kmTest = { registrations: registrations.map(r => ({ name: r.config.name, key: r.config.key, id: r.config.id, label: typeof r.config.label === "function" ? r.config.label() : null })), sidebarTabDefs: sidebarTabDefs.map(d => ({ id: d.id, kind: d.kind, title: typeof d.title === "function" ? d.title() : d.title })) };
  window.__kmRenderEntry = function (name, props = {}) {
    const registration = registrations.find(r => r.config.name === name);
    if (!registration) return false;
    const container = document.createElement("div"); container.id = "km-extra-" + name.replaceAll(".", "-"); container.dataset.kmExtra = name;
    document.body.appendChild(container);
    ReactDOM.createRoot(container).render(React.createElement(registration.component, props));
    return true;
  };
  const main = registrations.find(r => r.config.name === "main");
  ReactDOM.createRoot(document.getElementById("app")).render(React.createElement(main.component, {}));
})();`;

const HTML = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>dsh-kanban-master UI test</title>
<style>html,body,#app { margin:0; height:100%; } body { font-family:system-ui,sans-serif; }</style></head>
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
      description: "Delta owner notes for the reviewer",
      prompt: "Wait for human after verifying checks",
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
      description: "Implement feature X in the fixture repo",
      prompt: "Run tests and open a PR",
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
    if (pathname.startsWith("/kanban-master/api/")) {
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
  const requests = [];
  const pending = Promise.withResolvers();
  const engine = new ExecutionEngine({ service: fixture.service, backend: {
    async start(request) {
      requests.push(request);
      return { sessionId: "fresh-run", completion: pending.promise };
    },
  } });
  fixture.service.executionEngine = engine;
  await fixture.service.store.mutate("archived-source", (draft) => {
    const todo = draft.tasks.find((task) => task.id === "t-ui-todo");
    todo.primarySessionId = "archived-planning";
    todo.createdBy = { kind: "agent", sessionId: "archived-planning" };
  });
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

  await page.getByLabel("只看阻塞").check();
  await page.waitForFunction(() => document.querySelectorAll(".km-card").length === 1);
  assert.equal(await page.locator(".km-card").getAttribute("data-task-id"), "t-ui-backlog");
  await page.getByLabel("只看阻塞").uncheck();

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
  const before = await (await page.request.get(fixture.base + "/kanban-master/api/state")).json();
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
  const after = await (await page.request.get(fixture.base + "/kanban-master/api/state")).json();
  assert.equal(after.ledger.tasks.find((task) => task.id === "t-ui-todo").status, "in_progress");
  assert.equal(after.ledger.tasks.find((task) => task.id === "t-ui-todo").version, todoBefore.version + 1);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].resumeSessionId, undefined);
  const running = after.ledger.tasks.find((task) => task.id === "t-ui-todo");
  assert.equal(running.primarySessionId, "archived-planning");
  assert.equal(running.claimedBy, "fresh-run");
  assert.equal(running.executions[0].sessionId, "fresh-run");
  await page.locator('[data-task-id="t-ui-todo"] [aria-label="打开任务关联会话 fresh-run"]').waitFor();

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
  assert.match(await page.locator(".km-toast").innerText(), /执行|cannot move task/);
  assert.equal(requests.length, 1);
  pending.resolve({ ok: true });
  await engine.waitForIdle();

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
  await page.route("**/kanban-master/api/state", (route) => route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ ok: false, error: "boom", message: "boom" }) }));
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.locator(".km-error").waitFor();
  assert.match(await page.locator(".km-error").innerText(), /boom/);
  await page.getByRole("button", { name: "重试" }).waitFor();
  await page.unroute("**/kanban-master/api/state");
  // The reconnected SSE snapshot may already trigger a successful reload;
  // click synchronously so Playwright does not retry a button that unmounts
  // as soon as loading starts.
  await page.evaluate(() => document.querySelector(".km-error .km-btn")?.click());
  await page.locator(".km-column").first().waitFor();
});

test("Chrome: detail drawer covers observation & execution tasks, checklist/comment ifVersion, conflict feedback, keyboard and narrow width", async (t) => {
  const fixture = await startFixture(t);
  const browser = await launch(t);
  if (browser === null) return;
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  t.after(() => page.close());
  await page.addInitScript(() => { window.EventSource = undefined; });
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
  for (const expected of ["目标与来源会话", "Review the delivery", "sess-ui-review", "描述", "Delta owner notes for the reviewer", "执行提示词", "Wait for human after verifying checks", "All checks pass", "Check it", "pre-filled note", "证据", "Observed quote", "问题", "Unresolved issue", "下一步", "next step", "产出", "draft.md", "子任务", "subtask", "评论与历史", "first comment", "handoff", "关系与属性", "AI 建议 · 待人工确认", "锁定 progress"]) {
    assert.ok(observationText.includes(expected), expected);
  }
  const box = await page.locator(".km-drawer").boundingBox();
  assert.ok(box.width <= 391, `drawer fits 390 viewport: ${box.width}`);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "narrow layout does not overflow");

  assert.equal(await page.locator(".km-drawer").getAttribute("role"), "region");
  assert.equal(await page.locator(".km-drawer").getAttribute("aria-modal"), null, "bottom drawer is not a modal dialog");
  assert.equal(await page.locator(".km-scrim").count(), 0, "bottom drawer renders no modal scrim");

  const checklistItem = page.locator('.km-drawer .km-cl-item').filter({ hasText: "Check it" });
  await checklistItem.waitFor();
  assert.equal(await checklistItem.getAttribute("data-alert"), "true", "agent-unimplemented in-review item is flagged");
  assert.notEqual(await checklistItem.getAttribute("data-checked"), "true");
  const checklistBox = await checklistItem.evaluate((el) => {
    const style = getComputedStyle(el);
    const text = el.querySelector(".km-cl-text");
    return { radius: style.borderRadius, display: style.display, color: text ? getComputedStyle(text).color : "" };
  });
  assert.equal(checklistBox.display, "grid");
  assert.equal(checklistBox.radius, "0px", "checklist rows use hairline separators, not boxed cards");
  assert.match(checklistBox.color, /229,\s*72,\s*77/, `unimplemented item uses error red: ${checklistBox.color}`);
  assert.ok(await checklistItem.locator(".km-cl-text").count());
  assert.doesNotMatch(await checklistItem.innerText(), /未勾选|未实现/, "row does not repeat checkbox state as a label");
  assert.match(await checklistItem.locator(".km-cl-note").innerText(), /证据/);
  assert.doesNotMatch(observationText, /还有 \d+ 项验收清单未勾选/, "detail does not show a redundant unchecked banner");
  assert.match(await page.locator('[data-section="description"]').innerText(), /Delta owner notes for the reviewer/);
  const promptBlock = page.locator('[data-section="prompt"] .km-prompt');
  assert.match(await page.locator('[data-section="prompt"]').innerText(), /Wait for human after verifying checks/);
  const promptEdge = await promptBlock.evaluate((el) => getComputedStyle(el).borderLeftWidth);
  assert.ok(Number.parseFloat(promptEdge) >= 2, `execution prompt is visually distinct: ${promptEdge}`);

  await page.getByRole("checkbox", { name: "验收项：Check it" }).click();
  await waitState((ledger) => ledger.tasks.find((task) => task.id === "t-ui-review").checklist[0].checked === true, "checklist did not persist");
  assert.equal(fixture.service.snapshot().tasks.find((task) => task.id === "t-ui-review").version, 1, "in-drawer checklist does not bump version");
  await page.waitForFunction(() => {
    const el = [...document.querySelectorAll(".km-drawer .km-cl-item")].find((node) => (node.textContent || "").includes("Check it"));
    return el && el.getAttribute("data-checked") === "true" && el.getAttribute("data-alert") !== "true";
  });
  assert.notEqual(await checklistItem.getAttribute("data-alert"), "true");
  const strike = await checklistItem.locator(".km-cl-text").evaluate((el) => getComputedStyle(el).textDecorationLine);
  assert.match(strike, /line-through/, `checked item is struck through: ${strike}`);

  await page.getByLabel("评论内容").fill("nice work");
  await page.getByRole("button", { name: "添加评论" }).click();
  await waitState((ledger) => ledger.tasks.find((task) => task.id === "t-ui-review").comments.some((comment) => comment.body === "nice work"), "comment not added");
  // Wait for addComment's load(true) to finish rendering the comment before
  // bumping the task on the server; otherwise that refresh can already read
  // the new version and the stale-UI conflict below no longer happens.
  await page.locator(".km-drawer").getByText("nice work", { exact: true }).waitFor();
  assert.equal(fixture.service.snapshot().tasks.find((task) => task.id === "t-ui-review").version, 1, "in-drawer comment does not bump version");

  // Another writer bumps the task; the stale UI click must show the server conflict.
  await fixture.service.dispatch("task.update", { id: "t-ui-review", ifVersion: 1, patch: { title: "Server changed" } });
  await page.getByRole("button", { name: "移至 进行中" }).click();
  await page.waitForFunction(() => /未移动|version conflict/.test(document.querySelector(".km-toast")?.textContent || ""));
  assert.match(await page.locator(".km-toast").innerText(), /未移动/);
  assert.equal(fixture.service.snapshot().tasks.find((task) => task.id === "t-ui-review").title, "Server changed");
  await page.keyboard.press("Escape");
  await page.locator(".km-drawer").waitFor({ state: "detached" });

  await page.goto(fixture.base + "/?task=t-ui-exec", { waitUntil: "domcontentloaded" });
  await page.locator(".km-drawer").waitFor();
  const executionText = await page.locator(".km-drawer").innerText();
  for (const expected of ["描述", "Implement feature X in the fixture repo", "执行提示词", "Run tests and open a PR", "执行配置", "fixture/m1 · high", "preset：standard", "permission：workspace-write", "isolation：worktree", "task/exec+t-ui-exec", "执行记录", "attempt 2", "implemented X", "改动文件：a.ts", "自验：npm test", "产出：out.txt", "剩余风险：none", "exec comment"]) {
    assert.ok(executionText.includes(expected), expected);
  }
  await page.getByRole("button", { name: "移至 待验收" }).click();
  await waitState((ledger) => ledger.tasks.find((task) => task.id === "t-ui-exec").status === "in_review", "execution task transition did not land");
  assert.deepEqual(external, [], "the page only talks to the same-origin owner API");
});

test("Chrome: closing the detail drawer bumps version once after in-session checklist edits", async (t) => {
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
  await page.goto(fixture.base + "/?task=t-ui-review", { waitUntil: "domcontentloaded" });
  await page.locator(".km-drawer").waitFor();
  assert.equal(fixture.service.snapshot().tasks.find((task) => task.id === "t-ui-review").version, 1);
  await page.getByRole("checkbox", { name: "验收项：Check it" }).click();
  await waitState((ledger) => ledger.tasks.find((task) => task.id === "t-ui-review").checklist[0].checked === true, "checklist did not persist");
  assert.equal(fixture.service.snapshot().tasks.find((task) => task.id === "t-ui-review").version, 1);
  await page.locator(".km-drawer-close").click();
  await page.locator(".km-drawer").waitFor({ state: "detached" });
  await waitState((ledger) => ledger.tasks.find((task) => task.id === "t-ui-review").version === 2, "closing the drawer did not coalesce the version bump");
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
  assert.doesNotMatch(await page.locator(".km-drawer").innerText(), /还有 \d+ 项验收清单未勾选/);
  const acceptColor = await page.locator('[data-action="accept"]').evaluate((el) => getComputedStyle(el).color);
  assert.match(acceptColor, /46,\s*160,\s*67/, `detail accept uses done green: ${acceptColor}`);
  assert.equal(await page.getByRole("button", { name: "验收通过" }).isEnabled(), true);
  await page.getByRole("button", { name: "验收通过" }).click();
  await page.getByRole("alert").filter({ hasText: "还有 1 项未实现" }).waitFor();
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
  await waitState((ledger) => ledger.tasks.find((task) => task.id === "t-ui-todo").executions.at(-1)?.outcome === "canceled", "stop did not cancel the running execution");
  assert.equal(fixture.service.snapshot().tasks.find((task) => task.id === "t-ui-todo").status, "in_progress");
  await page.locator('.km-column[data-status="in_progress"]').getByText("Beta todo task").waitFor();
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

  assert.equal(await page.evaluate(() => window.__kmRenderEntry("sidebar.panellist", { size: 22 })), true);
  const icon = page.locator("#km-extra-sidebar-panellist svg");
  assert.equal(await icon.getAttribute("width"), "22");
  assert.equal(await icon.getAttribute("height"), "22");
  assert.equal(await icon.getAttribute("aria-hidden"), "true");
  assert.equal(await icon.getAttribute("fill"), "none", "sidebar icon uses hollow outline style");
  assert.equal(await icon.getAttribute("stroke"), "currentColor");
  assert.ok(Number(await icon.getAttribute("stroke-width")) >= 1.5);
  const iconParts = await icon.locator("rect, path").evaluateAll((nodes) => nodes.map((node) => ({
    fill: getComputedStyle(node).fill,
    stroke: getComputedStyle(node).stroke,
  })));
  assert.ok(iconParts.length >= 4);
  assert.ok(iconParts.every((part) => part.fill === "none"), "icon shapes must stay hollow");
  assert.ok(iconParts.every((part) => part.stroke !== "none"), "icon outlines use the current theme color");
  assert.equal(await page.evaluate(() => window.__kmRenderEntry("conversation.session.header.utilities")), true);
  await page.locator(".km-header-entry svg").waitFor();
  await page.locator('[data-km-entry="header"]').click();
  assert.equal(await page.evaluate(() => window.__kmOpenedPanel), "dsh-kanban-master");

  assert.equal(await page.evaluate(() => window.__kmRenderEntry("sidebar.right.pane.tab")), true);
  await page.locator(".km-embedded").waitFor();
  assert.equal(await page.locator(".km-embedded .km-column").count(), 5);
  assert.equal(await page.locator(".km-embedded .km-tab").count(), 9);

  assert.equal(await page.evaluate(() => window.__kmRenderEntry("shell.overlay")), true);
  const floatButton = page.locator(".km-float-btn");
  await floatButton.locator("svg").waitFor();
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

test("Chrome: one-click clear waiting resets budgets and asks the engine to recover auto retries", async (t) => {
  const fixture = await startFixture(t, [
    { id: "ws-ui", title: "UI Workspace", path: "/Users/demo/ui" },
    { id: "ws-other", title: "Other Workspace", path: "/Users/demo/other" },
  ]);
  const other = (await fixture.service.dispatch("task.create", { title: "Other waiting", workspaceId: "ws-other", status: "todo" })).data;
  await fixture.service.store.mutateTask(other.id, other.version, "seed other waiting", (task) => {
    task.waitingForHuman = true; task.waitingReason = "other waiting"; task.version += 1;
  });
  const calls = [];
  fixture.service.executionEngine = {
    wakeQueue() { calls.push("wake"); },
    async recoverRetryableFailures(options) { calls.push(`recover:${options.taskIds.length}`); return 1; },
    async retry(executionId) { calls.push(`retry:${executionId}`); return { executionId: "e-new", state: "queued" }; },
    async startTask() { calls.push("start"); return {}; },
  };
  const browser = await launch(t);
  if (browser === null) return;
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 } });
  t.after(() => page.close());
  const waitState = async (predicate, message) => {
    for (let i = 0; i < 250; i += 1) { if (predicate(fixture.service.snapshot())) return; await new Promise((resolve) => setTimeout(resolve, 20)); }
    throw new Error(message);
  };
  await page.goto(fixture.base + "/", { waitUntil: "domcontentloaded" });
  const bar = page.locator('[data-section="workspace-group-actions"]');
  await bar.waitFor();
  await bar.getByLabel("执行组工作区").selectOption("ws-ui");
  const button = bar.locator('[data-action="clear-waiting"]');
  await button.waitFor();
  assert.match(await button.innerText(), /2/);
  await button.click();
  await waitState((ledger) => {
    const review = ledger.tasks.find((task) => task.id === "t-ui-review");
    const retry = ledger.tasks.find((task) => task.id === "t-ui-retry");
    return review.waitingForHuman === false && retry.waitingForHuman === false;
  }, "waiting flags were not cleared in the selected workspace");
  await page.waitForFunction(() => /已清理 2 个/.test(document.querySelector(".km-toast")?.textContent || ""));
  await page.waitForFunction(() => /重新排队自动重试/.test(document.querySelector(".km-toast")?.textContent || ""));
  const ledger = fixture.service.snapshot();
  assert.equal(ledger.tasks.find((task) => task.id === other.id).waitingForHuman, true);
  assert.equal(ledger.tasks.find((task) => task.id === "t-ui-review").version, 2);
  const retry = ledger.tasks.find((task) => task.id === "t-ui-retry");
  assert.equal(retry.version, 2);
  assert.equal(retry.retryState.transientRetries, 0, "clearing the hold resets retry budgets");
  assert.ok(retry.history.some((entry) => entry.kind === "retry_budget_reset"));
  assert.deepEqual(calls, ["recover:2", "wake"], "clearing asks the engine to recover retries without direct retry/start calls");
});

test("Chrome: task detail requeues a stopped auto-serial card into the automatic queue", async (t) => {
  const fixture = await startFixture(t);
  const retried = [];
  fixture.service.executionEngine = {
    async retry(executionId) { retried.push(executionId); return { executionId: "e-requeued", state: "queued" }; },
  };
  await fixture.service.store.mutate("auto serial stopped card", (draft) => {
    draft.settings = { ...(draft.settings ?? {}), progressPolicies: { "ws-ui": "serial" } };
    const task = draft.tasks.find((candidate) => candidate.id === "t-ui-retry");
    task.waitingForHuman = false; delete task.waitingReason;
    task.retryState = { transientRetries: 3, continuationRound: 2, noProgressStreak: 1 };
    task.executions = [{ id: "e-ui-stopped", outcome: "canceled", attempt: 1, progress: true, endedAt: Date.now() }];
  });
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
  const button = page.locator('[data-action="requeue-auto"]');
  await button.waitFor();
  assert.equal(await page.locator('[data-action="execution-retry"]').count(), 0);
  await button.click();
  await waitState((ledger) => {
    const task = ledger.tasks.find((candidate) => candidate.id === "t-ui-retry");
    return task.version === 2 && task.retryState?.transientRetries === 0;
  }, "stopped card was not reset for automatic retry");
  await page.waitForFunction(() => /重新加入自动执行队列/.test(document.querySelector(".km-toast")?.textContent || ""));
  assert.deepEqual(retried, ["e-ui-stopped"]);
  const task = fixture.service.snapshot().tasks.find((candidate) => candidate.id === "t-ui-retry");
  assert.equal(task.waitingForHuman, false);
  assert.ok(task.history.some((entry) => entry.kind === "retry_budget_reset"));
});

test("Chrome: task cards show bright state chips for in-progress, waiting, blocked and queued", async (t) => {
  const fixture = await startFixture(t);
  await fixture.service.store.mutate("state chips fixture", (draft) => {
    const todo = draft.tasks.find((task) => task.id === "t-ui-todo");
    todo.status = "in_progress";
    todo.executions = [{ id: "e-queued", outcome: "queued", attempt: 1, progress: true, queuedAt: Date.now() }];
  });
  const network = (await fixture.service.dispatch("task.create", {
    title: "Epsilon network wait", workspaceId: "ws-ui", status: "todo",
  })).data;
  await fixture.service.store.mutateTask(network.id, network.version, "seed network wait", (task) => {
    task.status = "in_progress";
    task.executions = [{
      id: "e-ui-network", outcome: "failed", attempt: 1, progress: true,
      errorMessage: "NETWORK: dsh-opencode-go/deepseek-v4.1-flash: getaddrinfo ENOTFOUND opencode.ai",
      errorCategory: "network", retryAction: "retry", nextRetryAt: Date.now() + 30_000,
    }];
    task.version += 1;
  });
  const retryWait = (await fixture.service.dispatch("task.create", {
    title: "Eta automatic retry wait", workspaceId: "ws-ui", status: "todo",
  })).data;
  await fixture.service.store.mutateTask(retryWait.id, retryWait.version, "seed retry wait", (task) => {
    task.status = "in_progress";
    task.executions = [{
      id: "e-ui-retry-wait", outcome: "failed", attempt: 1, progress: true,
      errorMessage: "HTTP 503 service unavailable",
      errorCategory: "transient", retryAction: "retry", nextRetryAt: Date.now() + 30_000,
    }];
    task.version += 1;
  });
  const browser = await launch(t);
  if (browser === null) return;
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 } });
  t.after(() => page.close());
  await page.goto(fixture.base + "/", { waitUntil: "domcontentloaded" });
  await page.locator(".km-card").first().waitFor();
  const chips = {
    running: page.locator('.km-card[data-task-id="t-ui-progress"] [data-state-chip="running"]'),
    waiting: page.locator('.km-card[data-task-id="t-ui-retry"] [data-state-chip="waiting"]'),
    reviewWaiting: page.locator('.km-card[data-task-id="t-ui-review"] [data-state-chip="waiting"]'),
    blocked: page.locator('.km-card[data-task-id="t-ui-backlog"] [data-state-chip="blocked"]'),
    queued: page.locator('.km-card[data-task-id="t-ui-todo"] [data-state-chip="queued"]'),
    network: page.locator(`.km-card[data-task-id="${network.id}"] [data-state-chip="waiting"][data-wait-reason="network"]`),
    retryWait: page.locator(`.km-card[data-task-id="${retryWait.id}"] [data-state-chip="waiting"][data-wait-reason="retry"]`),
  };
  for (const [key, locator] of Object.entries(chips)) await locator.waitFor();
  assert.equal((await chips.running.innerText()).trim(), "进行中");
  assert.equal((await chips.waiting.innerText()).trim(), "待人工");
  assert.equal(await chips.waiting.getAttribute("data-wait-reason"), "human");
  assert.equal((await chips.reviewWaiting.innerText()).trim(), "待人工");
  assert.equal((await chips.blocked.innerText()).trim(), "阻塞中");
  assert.equal((await chips.queued.innerText()).trim(), "排队中");
  assert.equal((await chips.network.innerText()).trim(), "等待中");
  assert.equal((await chips.retryWait.innerText()).trim(), "等待中");
  assert.match(await chips.network.getAttribute("title"), /等待网络恢复/);
  assert.match(await chips.retryWait.getAttribute("title"), /等待自动重试/);
  assert.equal(await chips.network.locator("svg.km-chip-icon").count(), 1);
  assert.equal(await chips.retryWait.locator("svg.km-chip-icon").count(), 1);
  const iconMarkup = (locator) => locator.locator("svg.km-chip-icon").evaluate((el) => el.innerHTML);
  assert.notEqual(await iconMarkup(chips.network), await iconMarkup(chips.retryWait), "each wait reason has its own icon");
  assert.equal(await page.locator('.km-card[data-task-id="t-ui-todo"] [data-state-chip="running"]').count(), 0, "queued cards show only the queued state chip");
  assert.equal(await page.locator(`.km-card[data-task-id="${network.id}"] [data-state-chip="running"]`).count(), 0, "network-waiting cards are not shown as running");
  assert.equal(await page.locator(`.km-card[data-task-id="${retryWait.id}"] [data-state-chip="running"]`).count(), 0, "automatic-retry waiting cards are not shown as running");
  const styles = await page.evaluate(() => {
    const read = (selector) => {
      const el = document.querySelector(selector);
      const style = getComputedStyle(el);
      return { color: style.color, background: style.backgroundColor, weight: style.fontWeight };
    };
    return {
      running: read('.km-card[data-task-id="t-ui-progress"] [data-state-chip="running"]'),
      waiting: read('.km-card[data-task-id="t-ui-retry"] [data-state-chip="waiting"]'),
      blocked: read('.km-card[data-task-id="t-ui-backlog"] [data-state-chip="blocked"]'),
      queued: read('.km-card[data-task-id="t-ui-todo"] [data-state-chip="queued"]'),
    };
  });
  const rgb = (value) => (value.match(/\d+/g) || []).slice(0, 3).map(Number);
  const running = rgb(styles.running.color), waiting = rgb(styles.waiting.color), blocked = rgb(styles.blocked.color);
  assert.ok(running[1] >= 180 && running[1] > running[0] && running[1] > running[2], `in-progress must be bright green: ${styles.running.color}`);
  assert.ok(waiting[0] >= 230 && waiting[1] >= 100 && waiting[1] <= 190 && waiting[2] <= 90, `waiting must be bright orange: ${styles.waiting.color}`);
  assert.ok(blocked[0] >= 230 && blocked[1] <= 110 && blocked[2] <= 110, `blocked must be bright red: ${styles.blocked.color}`);
  for (const style of Object.values(styles)) {
    assert.notEqual(style.background, "rgba(0, 0, 0, 0)");
    assert.ok(Number(style.weight) >= 600 || style.weight === "bold", "state chips are emphasized");
  }
});

test("Chrome: SSE task updates refresh incrementally without refetching full state", async (t) => {
  const fixture = await startFixture(t);
  const browser = await launch(t);
  if (browser === null) return;
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 } });
  t.after(() => page.close());
  let stateRequests = 0;
  let changeRequests = 0;
  page.on("request", (request) => {
    const pathname = new URL(request.url()).pathname;
    if (pathname === "/kanban-master/api/state") stateRequests += 1;
    if (pathname === "/kanban-master/api/changes") changeRequests += 1;
  });
  await page.goto(fixture.base + "/", { waitUntil: "domcontentloaded" });
  await page.locator(".km-card").first().waitFor();
  await page.waitForTimeout(300);
  stateRequests = 0;
  changeRequests = 0;

  await fixture.service.dispatch("task.update", { id: "t-ui-todo", ifVersion: 1, patch: { title: "Incremental title" } });
  await page.locator('.km-card[data-task-id="t-ui-todo"]', { hasText: "Incremental title" }).waitFor();
  assert.equal(stateRequests, 0, "task updates must not refetch the full ledger state");
  assert.ok(changeRequests >= 1, "task updates fetch the incremental changes endpoint");

  await fixture.service.dispatch("task.delete", { id: "t-ui-todo", ifVersion: 2 });
  await page.locator('.km-card[data-task-id="t-ui-todo"]').waitFor({ state: "detached" });
  assert.equal(stateRequests, 0, "task deletion also refreshes incrementally");

  await fixture.service.dispatch("settings.update", { patch: { locale: "en" } });
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline && stateRequests === 0) await new Promise((resolve) => setTimeout(resolve, 25));
  assert.ok(stateRequests >= 1, "settings changes trigger a full resync fallback");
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

test("Chrome: manual start queued behind a serial workspace run names the blocking task", async (t) => {
  const fixture = await startFixture(t);
  const pending = Promise.withResolvers();
  const engine = new ExecutionEngine({ service: fixture.service, backend: {
    async start({ task }) {
      if (task.title === "Serial blocker") return { sessionId: "blocker-session", completion: pending.promise };
      return { sessionId: "waiter-session", completion: Promise.resolve({ ok: true }) };
    },
  } });
  fixture.service.executionEngine = engine;
  const blocker = (await fixture.service.dispatch("task.create", { title: "Serial blocker", workspaceId: "ws-queue", status: "todo" })).data;
  const waiting = (await fixture.service.dispatch("task.create", { title: "Serial waiter", workspaceId: "ws-queue", status: "todo" })).data;
  const confirmed = (await fixture.service.dispatch("progress.preview", { workspaceId: "ws-queue" })).data;
  await fixture.service.dispatch("progress.update", { workspaceId: "ws-queue", policy: "serial", confirmed });
  await fixture.service.dispatch("execution.start", { id: blocker.id, ifVersion: blocker.version });
  for (let i = 0; i < 100; i += 1) {
    if (fixture.service.snapshot().tasks.find((task) => task.id === blocker.id)?.executions.at(-1)?.outcome === "running") break;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.equal(fixture.service.snapshot().tasks.find((task) => task.id === blocker.id)?.executions.at(-1)?.outcome, "running");
  const browser = await launch(t);
  if (browser === null) return;
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 } });
  t.after(() => page.close());
  await page.goto(fixture.base + `/?task=${waiting.id}`, { waitUntil: "domcontentloaded" });
  await page.locator(".km-drawer").waitFor();
  await page.locator('[data-action="execution-start"]').click();
  await page.waitForFunction(() => /Serial blocker/.test(document.querySelector(".km-toast")?.textContent || ""));
  const toast = await page.locator(".km-toast").innerText();
  assert.match(toast, /等待|排队/);
  assert.equal(fixture.service.snapshot().tasks.find((task) => task.id === waiting.id)?.executions.at(-1)?.outcome, "queued");
  pending.resolve({ ok: true });
  await engine.waitForIdle();
});

test("Chrome: workspace execution previews only eligible tasks and requires confirmation before dispatch", async (t) => {
  const fixture = await startFixture(t, [
    { id: "ws-ui", title: "DeepSeek Workspace", path: "/Users/demo/deepseek" },
    { id: "ws-other", title: "Other Workspace", path: "/Users/demo/other" },
  ]);
  const other = (await fixture.service.dispatch("task.create", { title: "Other ws task", workspaceId: "ws-other", status: "todo" })).data;
  fixture.service.executionEngine = new ExecutionEngine({ service: fixture.service, backend: {
    async start() { return { sessionId: "test-group", completion: Promise.resolve({ ok: true }) }; },
  } });
  const browser = await launch(t);
  if (browser === null) return;
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 } });
  t.after(() => page.close());
  await page.goto(fixture.base + "/", { waitUntil: "domcontentloaded" });
  await page.locator(".km-column").first().waitFor();
  assert.equal(await page.locator(".km-card input[type=checkbox]").count(), 0, "task cards must not render selection checkboxes");
  assert.equal(await page.getByLabel("选择任务 Beta todo task").count(), 0);

  const bar = page.locator('[data-section="workspace-group-actions"]');
  await bar.waitFor();
  await bar.getByLabel("执行组工作区").selectOption("ws-ui");
  const progress = bar.getByLabel("进行中自动执行");
  await progress.selectOption("serial");
  const auto = page.getByRole("dialog", { name: "核对自动执行" });
  assert.match(await auto.innerText(), /中断最多自动恢复 3 次/);
  assert.doesNotMatch(await auto.innerText(), /Gamma in progress|Retry exhausted task/);
  assert.equal(fixture.service.snapshot().settings.progressPolicies, undefined);
  await auto.getByRole("button", { name: "开启自动执行" }).click();
  await page.waitForFunction(() => document.querySelector('[aria-label="进行中自动执行"]')?.value === "serial");
  assert.equal(fixture.service.snapshot().settings.progressPolicies["ws-ui"], "serial");
  await bar.getByLabel("执行组工作区").selectOption("ws-other");
  assert.equal(await progress.inputValue(), "manual");
  await bar.getByLabel("执行组工作区").selectOption("ws-ui");
  await progress.selectOption("manual");
  await page.waitForFunction(() => document.querySelector('[aria-label="进行中自动执行"]')?.value === "manual");
  assert.deepEqual(fixture.service.snapshot().settings.progressPolicies, {});
  await bar.locator('[data-action="group-serial"]').click();
  const preview = page.getByRole("dialog", { name: "核对执行组" });
  await preview.waitFor();
  assert.doesNotMatch(await preview.innerText(), /Other ws task|Theta scheduled/);
  assert.equal(fixture.service.snapshot().settings.executionGroups?.length ?? 0, 0);
  await preview.getByRole("button", { name: "确认执行" }).click();
  for (let i = 0; i < 200; i += 1) {
    const groups = fixture.service.snapshot().settings?.executionGroups ?? [];
    if (groups.length === 1) break;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  let groups = fixture.service.snapshot().settings.executionGroups;
  assert.equal(groups.length, 1);
  assert.equal(groups[0].policy, "serial");
  assert.equal(groups[0].workspaceId, "ws-ui");
  assert.ok(groups[0].startedAt);
  const wsUiIds = fixture.service.snapshot().tasks.filter((task) => task.workspaceId === "ws-ui" && !task.trashedAt && task.status === "todo" && task.execution?.mode !== "scheduled").map((task) => task.id);
  assert.deepEqual(groups[0].taskIds, wsUiIds);
  assert.equal(groups[0].taskIds.includes(other.id), false, "group must not include tasks from another workspace");

  await bar.getByLabel("执行组工作区").selectOption("ws-other");
  await bar.locator('[data-action="group-parallel"]').click();
  await preview.getByRole("button", { name: "确认执行" }).click();
  for (let i = 0; i < 200; i += 1) {
    const next = fixture.service.snapshot().settings?.executionGroups ?? [];
    if (next.length === 2) break;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  groups = fixture.service.snapshot().settings.executionGroups;
  assert.equal(groups.length, 2);
  assert.equal(groups[1].policy, "parallel");
  assert.equal(groups[1].workspaceId, "ws-other");
  assert.deepEqual(groups[1].taskIds, [other.id]);

  await page.getByRole("tab", { name: "维护" }).click();
  await page.locator('[data-section="groups"]').waitFor();
  const text = await page.locator('[data-section="groups"]').innerText();
  assert.match(text, /串行/);
  assert.match(text, /并行/);
  const entry = page.locator(`[data-group-id="${groups[1].id}"]`);
  await entry.getByText("暂停调度").click();
  await entry.getByText("继续调度").waitFor();
  await entry.getByText("取消后续调度").click();
  await entry.getByText(/已取消/).waitFor();
});

test("Chrome: a long workspace path cannot push project counts, meters or actions outside the card", async (t) => {
  const longPath = "/Users/demo/Documents/deepseek-harness/default-workspace/projects/drawing-app";
  const fixture = await startFixture(t, [
    { id: "design", title: "Design", path: "/projects/design" },
    { id: "ws-ui", title: "default-workspace", path: longPath },
    { id: "client", title: "Client", path: "/projects/client" },
    { id: "web", title: "Web", path: "/projects/web" },
    { id: "docs", title: "Documentation", path: "/projects/docs" },
  ]);
  const browser = await launch(t);
  if (!browser) return;
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1720, height: 740 } });
  await page.goto(fixture.base + "/?view=projects");
  const project = page.locator(".km-project").filter({ hasText: "default-workspace" });
  await project.waitFor();
  for (const width of [1720, 1280, 390, 320]) {
    await page.setViewportSize({ width, height: 740 });
    const overflow = await project.evaluate((card) => {
      const bounds = card.getBoundingClientRect();
      const padding = parseFloat(getComputedStyle(card).paddingRight);
      return [...card.querySelectorAll(":scope > *, .km-caption, .km-key, button")]
        .filter((child) => child.getBoundingClientRect().right > bounds.right - padding + 1)
        .map((child) => child.className || child.tagName);
    });
    assert.deepEqual(overflow, [], `card overflow at ${width}px`);
    assert.equal(await project.locator("small[title]").getAttribute("title"), longPath);
    assert.equal(await project.locator(".km-key").count(), 5);
  }
  await project.getByRole("button", { name: "看板" }).click();
  assert.equal(await page.getByLabel("按工作区筛选").inputValue(), "ws-ui");
});

test("Chrome: the secondary views expose real events, dependencies, calendar days and deliverables", async (t) => {
  const fixture = await startFixture(t, [{ id: "ws-ui", title: "Studio" }]);
  await fixture.service.store.mutate("view fixtures", (draft) => {
    draft.tasks.find((task) => task.id === "t-ui-review").blockedBy = ["t-ui-todo"];
    draft.tasks.find((task) => task.id === "t-ui-search").dueDate = "2027-03-09";
    draft.tasks.find((task) => task.id === "t-ui-scheduled").execution = { mode: "scheduled", runAt: "2027-03-09T09:15:00" };
  });
  const browser = await launch(t);
  if (!browser) return;
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.setDefaultTimeout(4500);
  const tab = (name) => page.getByRole("tab", { name, exact: true }).click();
  await page.goto(fixture.base + "/?view=inbox");
  await page.locator(".km-inbox-group").first().waitFor();
  assert.equal(await page.locator('.km-inbox-line[data-task-id="t-ui-review"]').count(), 1);
  await page.getByRole("tab", { name: "待处理" }).press("ArrowRight");
  await page.locator(".km-project .km-meter").waitFor();
  await page.locator(".km-project").getByText("时间线").click();
  await page.locator(".km-event time").first().waitFor();
  assert.equal(await page.getByLabel("按工作区筛选").inputValue(), "ws-ui");
  const dates = await page.locator(".km-event time").evaluateAll((els) => els.map((el) => el.dateTime));
  assert.ok(dates.length > 40);
  assert.deepEqual(dates, [...dates].sort().reverse());
  await page.locator(".km-filters").getByText("评论").click();
  assert.equal(await page.locator(".km-event").count(), 2);
  await page.getByText(/first comment/).click();
  await page.locator(".km-drawer").getByText("Delta in review").waitFor();
  await page.keyboard.press("Escape");
  await tab("层级");
  const child = page.locator('.km-tree [data-task-id="t-ui-todo"] [data-task-id="t-ui-review"]');
  await child.getByText(/subtask/).waitFor();
  await page.getByLabel("折叠 Beta todo task").click();
  assert.equal(await child.count(), 0);
  await tab("日程");
  await page.locator('.km-agenda button').filter({ hasText: "2027-03-09" }).click();
  assert.equal(await page.locator('[data-date="2027-03-09"] .km-entry').count(), 2);
  assert.match(await page.locator(".km-agenda").innerText(), /09:15/);
  await page.getByText("新建当日截止的任务", { exact: false }).click();
  assert.equal(await page.getByRole("dialog").getByLabel("截止日期").inputValue(), "2027-03-09");
  await page.keyboard.press("Escape");
  await page.getByLabel("下个月").click();
  await page.locator('[data-date="2027-04-01"][aria-pressed=true]').waitFor();
  await tab("产出");
  await page.locator(".km-filters").getByText("改动文件").click();
  await page.locator(".km-output strong").getByText("a.ts").click();
  await page.locator(".km-drawer").getByText("Execution detail").waitFor();
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 390, height: 844 });
  for (const name of ["待处理", "项目", "列表", "层级", "时间线", "日程", "产出", "维护"]) {
    await tab(name);
    assert.ok(await page.locator(".km-pane").evaluate((el) => el.scrollWidth <= el.clientWidth + 1), name);
  }
  await page.locator(".km-maint-nav").getByText("统一设置").click();
  assert.equal(await page.evaluate(() => document.activeElement.dataset.section), "settings");
});

test("Chrome: unified UI screenshot capture (set KM_CAPTURE_UI_SCREENSHOTS=1)", async (t) => {
  if (process.env.KM_CAPTURE_UI_SCREENSHOTS !== "1") { t.skip("set KM_CAPTURE_UI_SCREENSHOTS=1 to regenerate site screenshots"); return; }
  const fixture = await startFixture(t, [{ id: "demo-workspace", title: "Atlas Studio" }]);
  const demo = JSON.parse(fs.readFileSync(path.join(ROOT, "site/public/demo/demo-tasks.json"), "utf8"));
  await fixture.service.store.mutate("demo", (draft) => { draft.tasks = demo.tasks; });
  const browser = await launch(t);
  if (browser === null) return;
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, colorScheme: "light", timezoneId: "Asia/Shanghai", locale: "zh-CN" });
  await page.clock.setFixedTime(new Date(demo.generatedAt));
  t.after(() => page.close());
  const out = (name) => path.join(ROOT, "site", "public", "screenshots", name);
  await page.goto(fixture.base + "/", { waitUntil: "domcontentloaded" });
  await page.locator(".km-column").first().waitFor();
  await page.getByLabel("按工作区筛选").selectOption("demo-workspace");
  await page.locator(".km-grouphead").first().waitFor({ state: "detached" });
  await page.screenshot({ path: out("ui-board-light.png") });
  await page.locator('[data-action="new-task"]').click();
  const form = page.getByRole("dialog", { name: "新建任务" });
  await form.getByLabel("任务标题").fill("支持按图层导出透明 PNG");
  await form.getByLabel("任务描述").fill("导出选中的图层，保留原有透明度。用户可以直接将图片放到其他画布上。");
  await form.getByLabel("执行提示词").fill("复用现有导出逻辑，增加透明背景选项。完成后提供预览文件和测试结果。");
  await form.getByLabel("验收清单").fill("透明区域没有白色背景\n未选中的图层不出现在导出结果中");
  await form.getByLabel("任务标题").focus();
  await page.screenshot({ path: out("ui-new-task.png") });
  await page.keyboard.press("Escape");
  await form.waitFor({ state: "detached" });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.locator(".km-column").first().waitFor();
  await page.screenshot({ path: out("ui-board-dark.png") });
  await page.emulateMedia({ colorScheme: "light" });
  for (const [view, label] of [["timeline", "时间线"], ["schedule", "日程"], ["outputs", "产出"], ["hierarchy", "层级"]]) {
    await page.getByRole("tab", { name: label }).click();
    await page.locator(`.km-root[data-view="${view}"] .km-pane`).waitFor();
    await page.screenshot({ path: out(`ui-${view}.png`) });
  }
  await page.getByRole("tab", { name: "看板" }).click();
  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, colorScheme: "light", timezoneId: "Asia/Shanghai", locale: "zh-CN" });
  await mobile.clock.setFixedTime(new Date(demo.generatedAt));
  await mobile.goto(fixture.base + "/");
  await mobile.locator(".km-column").first().waitFor();
  await mobile.getByLabel("按工作区筛选").selectOption("demo-workspace");
  await mobile.locator(".km-grouphead").first().waitFor({ state: "detached" });
  await mobile.screenshot({ path: out("ui-board-mobile.png") });
  await mobile.close();
  await page.locator('[data-task-id="demo-export"] .km-card-open').click();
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
  assert.match(await page.locator(".km-ws-group .km-groupname").first().innerText(), /DeepSeek Workspace/);
  assert.doesNotMatch(await page.locator(".km-card").first().innerText(), /DeepSeek Workspace/, "workspace is shown once in the group header, not repeated on every card");
  await page.getByLabel("按工作区筛选").selectOption("ws-ui");
  assert.ok(await page.locator(".km-card").count() > 0);
  // A store change must arrive over SSE without reloading the page.
  await fixture.service.dispatch("task.create", { title: "SSE live task", status: "todo", workspaceId: "ws-ui" });
  await page.locator(".km-card", { hasText: "SSE live task" }).waitFor({ timeout: 5000 });
});

test("Chrome: new-task dialog can create a planning (backlog) task with workspace, priority and checklist", async (t) => {
  const fixture = await startFixture(t, [{ id: "ws-ui", title: "DeepSeek Workspace", path: "/Users/demo/deepseek" }]);
  const browser = await launch(t);
  if (browser === null) return;
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 } });
  t.after(() => page.close());
  await page.goto(fixture.base + "/", { waitUntil: "domcontentloaded" });
  await page.locator(".km-column").first().waitFor();
  await page.getByRole("button", { name: /新建任务/ }).first().click();
  const dialog = page.getByRole("dialog", { name: "新建任务" });
  await dialog.waitFor();
  assert.equal(await dialog.getByLabel("初始状态").inputValue(), "backlog");
  await dialog.getByLabel("任务标题").fill("Plan a new task");
  await dialog.getByLabel("任务描述").fill("Created from UI");
  await dialog.getByLabel("任务工作区").selectOption("ws-ui");
  await dialog.getByLabel("任务优先级").selectOption("P1");
  await dialog.getByLabel("验收清单").fill("First criterion\nSecond criterion");
  await dialog.getByLabel("任务模型").fill("prov-ui/model-ui");
  await dialog.getByLabel("执行提示词").fill("Run the plan");
  await dialog.getByLabel("执行权限").selectOption("read-only");
  await dialog.getByLabel("隔离方式").selectOption("worktree");
  await dialog.getByLabel("子智能体").selectOption("claude-code");
  await dialog.getByRole("button", { name: "创建任务" }).click();
  await page.locator(".km-card", { hasText: "Plan a new task" }).waitFor();
  const task = fixture.service.snapshot().tasks.find((candidate) => candidate.title === "Plan a new task");
  assert.equal(task.status, "backlog"); assert.equal(task.priority, "P1"); assert.equal(task.workspaceId, "ws-ui");
  assert.equal(task.checklist.length, 2); assert.equal(task.description, "Created from UI");
  assert.deepEqual(task.model, { provider: "prov-ui", model: "model-ui" });
  assert.equal(task.prompt, "Run the plan");
  assert.equal(task.permission, "read-only");
  assert.equal(task.isolation, "worktree");
  assert.equal(task.subagent, "claude-code");
  // Starting from the 待规划 column plus should also default to backlog.
  await page.locator('[data-action="new-task-column"]').first().click();
  const columnDialog = page.getByRole("dialog", { name: "新建任务" });
  await columnDialog.waitFor();
  assert.equal(await columnDialog.getByLabel("初始状态").inputValue(), "backlog");
});

test("Chrome: new-task composer keeps actions in view, preserves drafts and only submits the active schedule", async (t) => {
  const fixture = await startFixture(t, [{ id: "ws-ui", title: "Studio" }]);
  const browser = await launch(t);
  if (!browser) return;
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.setDefaultTimeout(4000);
  await page.goto(fixture.base + "/");
  await page.locator(".km-column").first().waitFor();
  await page.evaluate(() => {
    window.__kmModelDirectories = { catalog: { load: async () => ({ groups: [{ id: "local", models: [{ id: "demo" }] }] }) } };
    window.__kmRemote = { agentPresets: { list: async () => ({ ok: true, value: { presets: [{ id: "review" }] } }) } };
  });
  const trigger = page.locator('[data-action="new-task"]');
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "新建任务" });
  const title = dialog.getByLabel("任务标题");
  const submit = dialog.getByRole("button", { name: "创建任务" });
  await title.waitFor();
  assert.ok(await title.evaluate((el) => document.activeElement === el));
  assert.ok((await title.boundingBox()).x < (await dialog.getByLabel("任务描述").boundingBox()).x);
  await dialog.locator('option[value="local/demo"]').waitFor({ state: "attached" });
  await dialog.locator('option[value="review"]').waitFor({ state: "attached" });
  await title.fill("New scheduled task");
  await page.mouse.click(3, 3);
  assert.equal(await title.inputValue(), "New scheduled task");
  assert.equal(await dialog.locator('[name="cron"], [name="runAt"]').count(), 0);
  await dialog.getByRole("button", { name: "周期执行" }).click();
  await dialog.getByRole("button", { name: "工作日 9:00" }).click();
  assert.equal(await dialog.getByLabel("编辑 cron").inputValue(), "0 9 * * 1-5");
  await dialog.getByRole("button", { name: "定时执行" }).click();
  assert.equal(await dialog.locator('[name="cron"]').count(), 0);
  await dialog.getByLabel("编辑 runAt").fill("2099-04-09T09:30");
  await dialog.getByLabel("初始状态").selectOption("todo");
  await page.emulateMedia({ colorScheme: "dark" });
  await page.setViewportSize({ width: 390, height: 580 });
  await dialog.getByLabel("验收清单").fill("Check output");
  const box = await submit.boundingBox();
  assert.ok(box.y > 0 && box.y + box.height <= 580);
  assert.ok(await dialog.locator(".km-composer-body").evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight > el.clientHeight));
  await submit.click();
  await dialog.waitFor({ state: "detached" });
  const created = fixture.service.snapshot().tasks.filter((row) => row.title === "New scheduled task");
  assert.equal(created.length, 1);
  assert.equal(created[0].execution.cron, undefined);
  assert.equal(new Date(created[0].execution.runAt).getTime(), new Date("2099-04-09T09:30").getTime());
  await trigger.click();
  await title.waitFor();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  assert.ok(await trigger.evaluate((el) => document.activeElement === el));
});

test("Chrome: project scan, scoped task defaults, prerequisites, scheduling and recycle bin recovery", async (t) => {
  const fixture = await startFixture(t, [{ id: "other", title: "Other workspace" }, { id: "ws-ui", title: "UI workspace" }]);
  await fixture.service.dispatch("settings.update", { patch: { defaultPermission: "read-only", defaultIsolation: "worktree" } });
  const scans = [];
  fixture.service.observationRunner = {
    async start(mode, workspaceId) {
      scans.push({ mode, workspaceId });
      return { state: "done", created: 1, updated: 0, total: 1, processed: 1, skipped: 0 };
    },
  };
  const browser = await launch(t);
  if (!browser) return;
  t.after(() => browser.close());
  const page = await browser.newPage();
  t.after(() => page.close());
  page.setDefaultTimeout(5000);
  await page.goto(fixture.base + "/?view=projects");
  const project = page.locator("li.km-row").filter({ hasText: "UI workspace" });
  await project.getByText("扫描此工作区").click();
  await page.getByText(/扫描完成：新增 1/).waitFor();
  assert.deepEqual(scans, [{ mode: "incremental", workspaceId: "ws-ui" }]);
  await project.getByText("UI workspace").click();
  await page.locator('[data-action="new-task"]').click();
  const dialog = page.getByRole("dialog", { name: "新建任务" });
  assert.equal(await dialog.getByLabel("任务工作区").inputValue(), "ws-ui");
  assert.equal(await dialog.getByLabel("执行权限").inputValue(), "read-only");
  assert.equal(await dialog.getByLabel("隔离方式").inputValue(), "worktree");
  await dialog.getByLabel("任务标题").fill("Scheduled dependent");
  await dialog.getByLabel("初始状态").selectOption("todo");
  await dialog.getByLabel("添加前置任务").selectOption("t-ui-todo");
  await dialog.getByRole("button", { name: "周期执行" }).click();
  await dialog.getByLabel("编辑 cron").fill("0 9 * * 1-5");
  await dialog.getByRole("button", { name: "创建任务" }).click();
  await page.getByRole("button", { name: "Scheduled dependent", exact: true }).click();
  const row = fixture.service.snapshot().tasks.find((task) => task.title === "Scheduled dependent");
  assert.equal(row.workspaceId, "ws-ui");
  assert.deepEqual(row.blockedBy, ["t-ui-todo"]);
  assert.equal(row.execution.cron, "0 9 * * 1-5");
  await page.getByText("移入回收站").click();
  const trashDialog = page.getByRole("dialog", { name: /移至回收站/ });
  await trashDialog.waitFor();
  assert.equal(fixture.service.snapshot().tasks.find((task) => task.id === row.id).trashedAt, undefined, "opening the trash confirmation must not delete anything");
  await trashDialog.locator('[data-action="confirm-trash"]').click();
  await page.getByText("恢复任务").waitFor();
  await page.reload();
  await page.getByRole("tab", { name: "维护" }).click();
  await page.locator('[data-section="trash"]').getByText("Scheduled dependent").click();
  assert.ok(await page.getByText("编辑任务").isDisabled());
  await page.getByText("恢复任务").click();
  await page.getByText("已从回收站恢复任务。").waitFor();
  assert.equal((await fixture.service.getTask(row.id)).data.trashedAt, undefined);
});

test("Chrome: maintenance exports JSON and CSV, rejects third-party data and merges native JSON", async (t) => {
  const fixture = await startFixture(t, [{ id: "ws-ui", title: "DeepSeek Workspace", path: "/Users/demo/deepseek" }]);
  const browser = await launch(t);
  if (browser === null) return;
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1320, height: 1000 } });
  t.after(() => page.close());
  await page.goto(fixture.base + "/?view=maintenance", { waitUntil: "domcontentloaded" });
  await page.locator('[data-section="transfer"]').waitFor();
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "导出 JSON" }).click()]);
  const jsonPath = await download.path(); assert.ok(jsonPath); const envelope = JSON.parse(fs.readFileSync(jsonPath, "utf8"));
  assert.equal(envelope.format, "dsh-kanban-master/export@1"); assert.ok(envelope.ledger.tasks.length >= 41);
  const taskCount = envelope.ledger.tasks.length;
  const [csvDownload] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "导出 CSV" }).click()]);
  const csvPath = await csvDownload.path(); assert.ok(csvPath); assert.match(fs.readFileSync(csvPath, "utf8"), /id,title,status/);

  const confirm = page.getByRole("button", { name: "确认导入" });
  await page.getByLabel("导入 JSON 内容").fill(JSON.stringify({ schemaVersion: 1, revision: 1, tasks: [] }));
  await page.getByRole("button", { name: "预览导入" }).click();
  await page.getByText(/无法导入.*Kanban Master/).waitFor();
  assert.ok(await confirm.isDisabled());
  envelope.ledger.tasks = [{ ...envelope.ledger.tasks[0], id: "t-ui-imported", title: "Imported native task" }];
  await page.getByLabel("选择导入文件").setInputFiles({ name: "kanban.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(envelope)) });
  await page.getByLabel("导入模式").selectOption("replace");
  await page.getByRole("button", { name: "预览导入" }).click();
  await page.getByText(new RegExp(`替换模式：待导入 1 张.*移除 ${taskCount}$`)).waitFor();
  await page.getByLabel("导入模式").selectOption("merge");
  assert.ok(await confirm.isDisabled());
  await page.getByRole("button", { name: "预览导入" }).click();
  await page.getByText(/合并模式：待导入 1 张.*新增 1/).waitFor();
  await confirm.click();
  const importDialog = page.getByRole("dialog", { name: "确认导入" });
  await importDialog.waitFor();
  assert.equal(fixture.service.snapshot().tasks.length, taskCount, "import waits for modal confirmation");
  await importDialog.locator('[data-action="confirm-import-apply"]').click();
  await page.locator(".km-toast", { hasText: "已导入" }).waitFor();
  assert.equal(fixture.service.snapshot().tasks.length, taskCount + 1);
  assert.equal(fixture.service.snapshot().tasks.some((task) => task.id === "t-ui-imported"), true);
});

test("Chrome: long task detail has an internal vertical scrollbar that can scroll", async (t) => {
  const fixture = await startFixture(t);
  const browser = await launch(t);
  if (browser === null) return;
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1000, height: 420 } });
  t.after(() => page.close());
  await page.goto(fixture.base + "/?task=t-ui-review", { waitUntil: "domcontentloaded" });
  await page.locator(".km-drawer").waitFor();
  const metrics = await page.locator(".km-drawer").evaluate((el) => {
    const scroll = el.querySelector(".km-detail-scroll");
    const head = el.querySelector(".km-drawer-head");
    const actions = el.querySelector(".km-drawer-actions");
    return {
      drawerOverflowY: getComputedStyle(el).overflowY,
      overflowY: scroll ? getComputedStyle(scroll).overflowY : "",
      scrollHeight: scroll ? scroll.scrollHeight : 0,
      clientHeight: scroll ? scroll.clientHeight : 0,
      headTop: head ? head.getBoundingClientRect().top : 0,
      actionsTop: actions ? actions.getBoundingClientRect().top : 0,
    };
  });
  assert.equal(metrics.drawerOverflowY, "hidden", "drawer chrome stays pinned");
  assert.equal(metrics.overflowY, "auto");
  assert.ok(metrics.scrollHeight > metrics.clientHeight, JSON.stringify(metrics));
  await page.locator(".km-detail-scroll").evaluate((el) => { el.scrollTop = 320; });
  const after = await page.locator(".km-drawer").evaluate((el) => {
    const scroll = el.querySelector(".km-detail-scroll");
    const head = el.querySelector(".km-drawer-head");
    const actions = el.querySelector(".km-drawer-actions");
    return {
      scrollTop: scroll ? scroll.scrollTop : 0,
      headTop: head ? head.getBoundingClientRect().top : 0,
      actionsTop: actions ? actions.getBoundingClientRect().top : 0,
    };
  });
  assert.ok(after.scrollTop > 0);
  assert.equal(after.headTop, metrics.headTop, "drawer header does not scroll with the body");
  assert.equal(after.actionsTop, metrics.actionsTop, "drawer action bar does not scroll with the body");
});

test("Chrome: in-review detail wraps long tokens without horizontal overflow and scrolls vertically inside the dialog", async (t) => {
  const fixture = await startFixture(t, [{ id: "ws-ui", title: "DeepSeek Workspace", path: "/Users/demo/deepseek" }]);
  await fixture.service.store.mutate("ui-long-token", (draft) => {
    const task = draft.tasks.find((candidate) => candidate.id === "t-ui-review");
    task.comments.push({ id: "c-long-1", body: "long-token-".repeat(70), createdAt: 100, author: { kind: "user" } });
    task.comments.push({ id: "c-long-2", body: "https://example.test/" + "segment".repeat(100), createdAt: 101, author: { kind: "user" } });
    task.description = "描述-".repeat(1000);
  });
  const browser = await launch(t);
  if (browser === null) return;
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1000, height: 560 } });
  t.after(() => page.close());
  await page.goto(fixture.base + "/?task=t-ui-review", { waitUntil: "domcontentloaded" });
  await page.locator(".km-drawer").waitFor();
  const m = await page.locator(".km-drawer").evaluate((el) => {
    const scroll = el.querySelector(".km-detail-scroll") || el;
    return { sw: el.scrollWidth, cw: el.clientWidth, sh: scroll.scrollHeight, ch: scroll.clientHeight, pageW: document.documentElement.scrollWidth, vw: window.innerWidth };
  });
  assert.ok(m.sw <= m.cw + 1, "detail must not overflow horizontally: " + JSON.stringify(m));
  assert.ok(m.pageW <= m.vw + 1, "page must not overflow horizontally: " + JSON.stringify(m));
  assert.ok(m.sh > m.ch, "detail must scroll vertically for long content: " + JSON.stringify(m));
  await page.locator(".km-detail-scroll").evaluate((el) => { el.scrollTop = el.scrollHeight; });
  assert.ok((await page.locator(".km-detail-scroll").evaluate((el) => el.scrollTop)) > 0);
});


test("Chrome: dragging over cards keeps the lane drop target stable without remounting cards", async (t) => {
  const fixture = await startFixture(t);
  const browser = await launch(t);
  if (browser === null) return;
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 } });
  await page.goto(fixture.base + "/");
  const source = page.locator('.km-card[data-task-id="t-ui-search"]');
  await source.waitFor();
  await source.evaluate((card) => {
    const lane = document.querySelector('.km-column[data-status="in_progress"]');
    const targetCard = lane.querySelector(".km-card");
    window.__kmDragState = { laneBefore: lane.querySelector(".km-cards"), targetCard, targetTop: targetCard.getBoundingClientRect().top, dt: new DataTransfer() };
    card.dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer: window.__kmDragState.dt }));
    targetCard.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: window.__kmDragState.dt }));
  });
  await page.waitForTimeout(50);
  const afterOver = await page.evaluate(() => {
    const lane = document.querySelector('.km-column[data-status="in_progress"]');
    const state = window.__kmDragState;
    return {
      dropped: lane.classList.contains("km-drop"),
      sameCards: lane.querySelector(".km-cards") === state.laneBefore,
      sameTargetCard: lane.contains(state.targetCard),
      targetTop: state.targetCard.getBoundingClientRect().top,
      targetTopBefore: state.targetTop,
      note: lane.querySelector(".km-colnote")?.textContent || null,
    };
  });
  assert.equal(afterOver.dropped, true);
  assert.equal(afterOver.sameCards, true, "hover hint must not remount the card list");
  assert.equal(afterOver.sameTargetCard, true, "dragged-over card keeps its DOM node");
  assert.ok(Math.abs(afterOver.targetTop - afterOver.targetTopBefore) <= 1, `hover hint must not shift cards (${afterOver.targetTopBefore} -> ${afterOver.targetTop})`);
  assert.match(afterOver.note || "", /新会话/);
  await page.evaluate(() => {
    const lane = document.querySelector('.km-column[data-status="in_progress"]');
    lane.dispatchEvent(new DragEvent("dragleave", { bubbles: true, relatedTarget: window.__kmDragState.targetCard, dataTransfer: window.__kmDragState.dt }));
  });
  await page.waitForTimeout(30);
  assert.equal(await page.locator('.km-column[data-status="in_progress"]').evaluate((el) => el.classList.contains("km-drop")), true, "moving onto a lane child must not clear the drop target");
  await page.evaluate(() => {
    const source = document.querySelector('.km-card[data-task-id="t-ui-search"]');
    const lane = document.querySelector('.km-column[data-status="backlog"]');
    const target = lane.querySelector(".km-card");
    const dt = new DataTransfer();
    source.dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer: dt }));
    target.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: dt }));
    target.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt }));
  });
  await page.waitForFunction(() => !!document.querySelector('.km-column[data-status="backlog"] .km-card[data-task-id="t-ui-search"]'));
});

test("Chrome: dragging backlog to In progress starts a fresh session and never accepts an external text drop", async (t) => {
  const { service, base } = await startFixture(t);
  const browser = await launch(t);
  if (browser === null) return;
  t.after(() => browser.close());
  const { data: task } = await service.dispatch("task.create", {
    title: "Plan to run", workspaceId: "ws-ui", status: "backlog",
  }, { actorKind: "agent", sessionId: "old-plan" });
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 } });
  page.setDefaultTimeout(5000);
  await page.goto(base + "/");
  const card = page.locator(`.km-card[data-task-id="${task.id}"]`);
  const lane = page.locator('[data-lane="in_progress"]');
  await card.waitFor();
  await card.dragTo(lane);
  await page.locator(".km-toast", { hasText: "执行操作未完成" }).waitFor();
  assert.equal((await service.getTask(task.id)).data.status, "backlog", "no backend means no fake move");
  const requests = [];
  const pending = Promise.withResolvers();
  service.executionEngine = new ExecutionEngine({ service, backend: {
    async start(request) { requests.push(request); return { sessionId: "new-agent", completion: pending.promise }; },
  } });
  await lane.evaluate((el, id) => {
    const dataTransfer = new DataTransfer();
    dataTransfer.setData("text/plain", id);
    el.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer }));
  }, task.id);
  await card.dragTo(lane);
  await lane.locator(`[data-task-id="${task.id}"]`).waitFor();
  assert.equal(requests.length, 1);
  assert.equal(requests[0].resumeSessionId, undefined);
  assert.equal((await service.getTask(task.id)).data.claimedBy, "new-agent");
  await card.getByRole("button", { name: "Plan to run" }).click();
  await page.getByRole("button", { name: "打开来源会话 old-plan" }).waitFor();
  await page.getByRole("button", { name: "打开主会话 new-agent" }).waitFor();
  pending.resolve({ ok: true });
  await service.executionEngine.waitForIdle();
});

test("Chrome: task sessions link to DSH navigation and execution action buttons are primary", async (t) => {
  const fixture = await startFixture(t);
  await fixture.service.store.mutate("ui-retry-visible", (draft) => {
    draft.tasks.find((x) => x.id === "t-ui-retry").waitingForHuman = false;
    const task = draft.tasks.find((x) => x.id === "t-ui-exec");
    task.primarySessionId = "sess-deleted";
    Object.assign(task.executions[0], { resumeSessionId: "sess-deleted", model: { provider: "host", model: "default" } });
  });
  const browser = await launch(t);
  if (browser === null) return;
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 } });
  t.after(() => page.close());
  await page.goto(fixture.base + "/?task=t-ui-review", { waitUntil: "domcontentloaded" });
  await page.locator(".km-drawer").waitFor();
  await page.getByRole("button", { name: "打开来源会话 sess-ui-review" }).click();
  await page.waitForFunction(() => window.__kmOpenedSession === "sess-ui-review");
  await page.locator(".km-drawer").waitFor({ state: "detached" });

  await page.goto(fixture.base + "/", { waitUntil: "domcontentloaded" });
  await page.locator(".km-column").first().waitFor();
  const label = await page.locator('[aria-label^="打开任务关联会话"]').first().getAttribute("aria-label");
  await page.locator('[aria-label^="打开任务关联会话"]').first().click();
  await page.waitForFunction(() => typeof window.__kmOpenedSession === "string");

  for (const [id, action] of [["t-ui-todo", "execution-start"], ["t-ui-exec", "execution-resume"], ["t-ui-retry", "execution-retry"]]) {
    await page.goto(fixture.base + "/?task=" + id, { waitUntil: "domcontentloaded" });
    await page.locator(".km-drawer").waitFor();
    const cls = await page.locator(`[data-action="${action}"]`).getAttribute("class");
    assert.match(cls || "", /km-btn-primary/, `${action} should be a primary action button (${id}); card link was ${label}`);
    if (id === "t-ui-exec") {
      assert.match(await page.locator('[data-section="executions"]').innerText(), /模型 host\/default.*已在新会话续跑/s);
      assert.ok(await page.getByRole("button", { name: "打开来源会话 sess-deleted" }).isVisible());
      await page.getByRole("button", { name: "打开主会话 sess-exec-1" }).click();
      await page.waitForFunction(() => window.__kmOpenedSession === "sess-exec-1");
    }
    await page.keyboard.press("Escape");
  }
});

test("Chrome: board view, workspace filter, search, blocked-only and sort survive leaving/re-entering", async (t) => {
  const fixture = await startFixture(t, [{ id: "ws-ui", title: "DeepSeek Workspace", path: "/Users/demo/deepseek" }]);
  const browser = await launch(t);
  if (browser === null) return;
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 } });
  t.after(() => page.close());
  await page.goto(fixture.base + "/", { waitUntil: "domcontentloaded" });
  await page.locator(".km-column").first().waitFor();
  await page.getByLabel("按工作区筛选").selectOption("ws-ui");
  await page.getByLabel("搜索任务").fill("Gamma");
  await page.getByLabel("排序").selectOption("title");
  await page.locator("label.km-toggle input").check();
  await page.getByRole("tab", { name: "项目" }).click();
  await page.getByRole("tab", { name: "项目" }).waitFor();
  // Reload simulates leaving and re-entering the main panel (BoardPage unmount/remount).
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByLabel("按工作区筛选").waitFor();
  assert.equal(await page.getByLabel("按工作区筛选").inputValue(), "ws-ui");
  assert.equal(await page.getByLabel("搜索任务").inputValue(), "Gamma");
  assert.equal(await page.getByLabel("排序").inputValue(), "title");
  assert.equal(await page.locator("label.km-toggle input").isChecked(), true);
  assert.equal(await page.getByRole("tab", { name: "项目" }).getAttribute("aria-selected"), "true");
  await page.getByLabel("按工作区筛选").selectOption("");
  await page.getByRole("tab", { name: "看板" }).click();
  await page.locator(".km-column").first().waitFor();
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.locator(".km-column").first().waitFor();
  assert.equal(await page.getByLabel("按工作区筛选").inputValue(), "");
  assert.equal(await page.getByLabel("搜索任务").inputValue(), "Gamma");
  // A stored workspace id that no longer exists in the host list is cleared after ledger load.
  await page.evaluate(() => { const raw = JSON.parse(localStorage.getItem("dsh-kanban-master.ui-state.v1")); raw.workspaceFilter = "missing-workspace-id"; localStorage.setItem("dsh-kanban-master.ui-state.v1", JSON.stringify(raw)); });
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.locator(".km-column").first().waitFor();
  await page.waitForFunction(() => document.querySelector('[aria-label="按工作区筛选"]')?.value === "");
});

test("Chrome: compact board chrome and internal vertical scrolling for overflowing columns", async (t) => {
  const fixture = await startFixture(t, [{ id: "ws-ui", title: "DeepSeek Workspace", path: "/Users/demo/deepseek" }]);
  const browser = await launch(t);
  if (browser === null) return;
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 } });
  t.after(() => page.close());
  await page.goto(fixture.base + "/", { waitUntil: "domcontentloaded" });
  await page.locator(".km-column").first().waitFor();
  const layout = await page.evaluate(() => {
    const root = document.querySelector(".km-root");
    const head = document.querySelector(".km-head");
    const controls = document.querySelector(".km-controls");
    const board = document.querySelector(".km-board");
    const cards = document.querySelector('.km-column[data-status="todo"] .km-cards');
    return {
      rootHeight: root.getBoundingClientRect().height, viewport: window.innerHeight,
      headHeight: head.getBoundingClientRect().height, controlsHeight: controls.getBoundingClientRect().height,
      boardTop: board.getBoundingClientRect().top, boardBottom: board.getBoundingClientRect().bottom,
      boardScrollHeight: board.scrollHeight, boardClientHeight: board.clientHeight,
      cardsScrollHeight: cards.scrollHeight, cardsClientHeight: cards.clientHeight, cardsOverflowY: getComputedStyle(cards).overflowY,
      pageScrollHeight: document.documentElement.scrollHeight,
    };
  });
  assert.ok(layout.headHeight <= 60, "header compact: " + JSON.stringify(layout));
  assert.ok(layout.boardTop <= 120, "board starts near top: " + JSON.stringify(layout));
  assert.ok(layout.rootHeight <= layout.viewport + 1, "root fills but does not exceed viewport: " + JSON.stringify(layout));
  assert.ok(layout.boardBottom <= layout.viewport + 2, "board fits in page height: " + JSON.stringify(layout));
  assert.equal(layout.cardsOverflowY, "auto");
  assert.ok(layout.cardsScrollHeight > layout.cardsClientHeight, "todo column overflows and scrolls internally: " + JSON.stringify(layout));
  assert.ok(layout.pageScrollHeight <= layout.viewport + 2, "page itself does not extend: " + JSON.stringify(layout));
  await page.locator('.km-column[data-status="todo"] .km-cards').evaluate((el) => { el.scrollTop = 300; });
  assert.ok((await page.locator('.km-column[data-status="todo"] .km-cards').evaluate((el) => el.scrollTop)) > 0);
  // The ordinary list view should scroll inside its pane instead of growing the page.
  await page.getByRole("tab", { name: "列表" }).click();
  await page.locator(".km-pane").waitFor();
  const pane = await page.locator(".km-pane").evaluate((el) => ({ overflowY: getComputedStyle(el).overflowY, sh: el.scrollHeight, ch: el.clientHeight }));
  assert.equal(pane.overflowY, "auto");
  assert.ok(pane.sh > pane.ch, "list view scrolls vertically inside its pane: " + JSON.stringify(pane));
});

test("Chrome: blocked lane shares the running column, respects dependency gates and returns cards to their original status", async (t) => {
  const fixture = await startFixture(t, [{ id: "ws-ui", title: "Studio" }]);
  await fixture.service.store.mutate("blockers", (draft) => {
    draft.tasks.find((task) => task.id === "t-ui-search").blockedBy = ["t-ui-todo"];
    draft.tasks.find((task) => task.id === "t-ui-attention").blockedBy = ["t-ui-review"];
    draft.tasks.find((task) => task.id === "t-ui-done").blocked = true;
  });
  const browser = await launch(t);
  if (!browser) return;
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1320, height: 840 } });
  page.setDefaultTimeout(4000);
  await page.goto(fixture.base + "/");
  const lane = page.locator('[data-lane="blocked"]');
  const original = (status) => page.locator(`.km-column[data-status="${status}"]`);
  const card = (id) => `.km-card[data-task-id="t-ui-${id}"]`;
  await lane.waitFor();
  assert.equal(await page.locator(".km-board > *").count(), 5);
  const upper = await original("in_progress").boundingBox(), lower = await lane.boundingBox();
  assert.equal(upper.x, lower.x);
  assert.ok(upper.y + upper.height <= lower.y && Math.abs(upper.height - lower.height) < 2);
  assert.equal(await lane.locator(".km-card").count(), 2);
  assert.equal(await page.locator(card("search")).count(), 1);
  assert.match(await lane.locator(card("search")).innerText(), /Beta todo task/);
  assert.equal(await original("in_progress").locator(card("retry")).count(), 1);
  await page.getByLabel("只看阻塞").check();
  assert.equal(await page.locator(".km-board .km-card").count(), 2);
  assert.ok((await lane.boundingBox()).width > 1000);
  await page.getByLabel("搜索任务").fill("specialneedle");
  assert.equal(await lane.locator(".km-card").count(), 1);
  await page.getByLabel("搜索任务").fill("");
  await page.getByLabel("只看阻塞").uncheck();
  await lane.locator(card("backlog")).getByRole("button", { name: "解除阻塞" }).click();
  await original("backlog").locator(card("backlog")).waitFor();
  await fixture.service.store.mutate("deliver prerequisite", (draft) => {
    draft.tasks.find((task) => task.id === "t-ui-todo").status = "in_review";
  });
  await original("todo").locator(card("search")).waitFor();
  assert.equal(await lane.locator(".km-card").count(), 0);
  await original("backlog").locator(card("backlog")).dragTo(lane);
  await lane.locator(card("backlog")).waitFor();
  const row = fixture.service.snapshot().tasks.find((task) => task.id === "t-ui-backlog");
  assert.equal(row.status, "backlog");
  assert.equal(row.blocked, true);
  await page.setViewportSize({ width: 390, height: 720 });
  await page.getByLabel("只看阻塞").check();
  assert.ok(await page.locator(".km-board").evaluate((el) => el.scrollWidth <= el.clientWidth));
  await lane.getByRole("button", { name: "解除阻塞" }).click();
  await lane.getByText("没有匹配的阻塞任务。").waitFor();
});

test("Chrome: all-workspaces board groups cards by workspace with collapsible headers; single workspace is flat", async (t) => {
  const fixture = await startFixture(t, [
    { id: "ws-ui", title: "DeepSeek Workspace", path: "/Users/demo/deepseek" },
    { id: "ws-other", title: "Other Workspace", path: "/Users/demo/other" },
  ]);
  await fixture.service.store.mutate("ui-group-seed", (draft) => { draft.tasks.find((x) => x.id === "t-ui-todo").workspaceId = "ws-other"; });
  const browser = await launch(t);
  if (browser === null) return;
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 } });
  t.after(() => page.close());
  await page.goto(fixture.base + "/", { waitUntil: "domcontentloaded" });
  await page.locator(".km-column").first().waitFor();
  const todo = page.locator('.km-column[data-status="todo"]');
  const heads = await todo.locator(".km-grouphead").allTextContents();
  assert.ok(heads.some((text) => /DeepSeek Workspace/.test(text)), JSON.stringify(heads));
  assert.ok(heads.some((text) => /Other Workspace/.test(text)), JSON.stringify(heads));
  const otherGroup = todo.locator('.km-ws-group[data-workspace-id="ws-other"]');
  assert.equal(await otherGroup.locator(".km-card").count(), 1);
  await otherGroup.locator(".km-grouphead").click();
  assert.equal(await otherGroup.locator(".km-card").count(), 0);
  assert.equal(await otherGroup.locator(".km-grouphead").getAttribute("aria-expanded"), "false");
  await otherGroup.locator(".km-grouphead").click();
  assert.equal(await otherGroup.locator(".km-card").count(), 1);
  await page.getByLabel("按工作区筛选").selectOption("ws-other");
  assert.equal(await todo.locator(".km-grouphead").count(), 0, "single-workspace filter uses flat cards");
  assert.equal(await todo.locator(".km-card").count(), 1);
});

test("Chrome: task cards and detail text use distinct primary/secondary/faint color tiers", async (t) => {
  const fixture = await startFixture(t);
  const browser = await launch(t);
  if (browser === null) return;
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 } });
  t.after(() => page.close());
  await page.goto(fixture.base + "/", { waitUntil: "domcontentloaded" });
  await page.locator(".km-card").first().waitFor();
  const card = page.locator('.km-card').filter({ hasText: "Zeta special window" });
  const cardColors = await card.evaluate((el) => ({
    title: getComputedStyle(el.querySelector("h3")).color,
    meta: getComputedStyle(el.querySelector(".km-card-meta")).color,
    time: getComputedStyle(el.querySelector(".km-card-time")).color,
    weight: getComputedStyle(el.querySelector("h3")).fontWeight,
  }));
  assert.ok(new Set([cardColors.title, cardColors.meta, cardColors.time]).size >= 3, "card has 3 distinct text color depths: " + JSON.stringify(cardColors));
  assert.ok(Number(cardColors.weight) < 600, "task card title is not bold: " + JSON.stringify(cardColors));
  await page.goto(fixture.base + "/?task=t-ui-review", { waitUntil: "domcontentloaded" });
  await page.locator(".km-drawer").waitFor();
  const detail = await page.locator(".km-drawer").evaluate((el) => ({
    title: getComputedStyle(el.querySelector("h2")).color,
    titleWeight: getComputedStyle(el.querySelector("h2")).fontWeight,
    section: getComputedStyle(el.querySelector("h3")).color,
    body: getComputedStyle(el.querySelector("p")).color,
    small: getComputedStyle(el.querySelector("small")).color,
  }));
  assert.ok(Number(detail.titleWeight) < 600, "detail task title is not bold: " + JSON.stringify(detail));
  assert.notEqual(detail.title, detail.section, "detail title vs section heading colors differ: " + JSON.stringify(detail));
  assert.notEqual(detail.body, detail.small, "detail body vs metadata colors differ: " + JSON.stringify(detail));
  const hierarchy = await page.locator(".km-drawer").evaluate((el) => {
    const mainSec = el.querySelector(".km-detail-main section[data-section]");
    const side = el.querySelector(".km-detail-side");
    const sideSec = el.querySelector(".km-detail-side section[data-section]");
    const ms = mainSec ? getComputedStyle(mainSec) : null;
    const ss = side ? getComputedStyle(side) : null;
    const ssec = sideSec ? getComputedStyle(sideSec) : null;
    return {
      mainBg: ms && ms.backgroundColor,
      sideBg: ss && ss.backgroundColor,
      mainBorderW: ms && ms.borderBottomWidth,
      sideBorderW: ss && ss.borderTopWidth !== "0px" ? ss.borderWidth : ss && ss.borderWidth,
      sideSecRadius: ssec && ssec.borderRadius,
    };
  });
  assert.notEqual(hierarchy.mainBg, hierarchy.sideBg, "main column and side rail use different surfaces: " + JSON.stringify(hierarchy));
  assert.notEqual(hierarchy.sideBorderW, "0px", "side rail has a visible frame: " + JSON.stringify(hierarchy));
});

test("Chrome: list view groups rows by workspace when all workspaces are selected", async (t) => {
  const fixture = await startFixture(t, [
    { id: "ws-ui", title: "DeepSeek Workspace", path: "/Users/demo/deepseek" },
    { id: "ws-other", title: "Other Workspace", path: "/Users/demo/other" },
  ]);
  await fixture.service.store.mutate("ui-list-group-seed", (draft) => { draft.tasks.find((x) => x.id === "t-ui-todo").workspaceId = "ws-other"; });
  const browser = await launch(t);
  if (browser === null) return;
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 } });
  t.after(() => page.close());
  await page.goto(fixture.base + "/?view=list", { waitUntil: "domcontentloaded" });
  await page.locator(".km-pane").waitFor();
  const heads = await page.locator(".km-list-group-title").allTextContents();
  assert.ok(heads.some((text) => /DeepSeek Workspace/.test(text)), JSON.stringify(heads));
  assert.ok(heads.some((text) => /Other Workspace/.test(text)), JSON.stringify(heads));
});

test("Chrome: task detail can edit fields, move to recycle bin and restore", async (t) => {
  const fixture = await startFixture(t, [{ id: "ws-ui", title: "DeepSeek Workspace", path: "/Users/demo/deepseek" }]);
  const browser = await launch(t);
  if (browser === null) return;
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 } });
  t.after(() => page.close());
  const waitState = async (predicate, message) => {
    for (let i = 0; i < 250; i += 1) { if (predicate(fixture.service.snapshot())) return; await new Promise((resolve) => setTimeout(resolve, 20)); }
    throw new Error(message);
  };
  await page.goto(fixture.base + "/?task=t-ui-todo", { waitUntil: "domcontentloaded" });
  await page.locator(".km-drawer").waitFor();
  await page.getByRole("button", { name: "编辑任务" }).click();
  const dialog = page.getByRole("dialog", { name: "编辑任务" });
  await dialog.waitFor();
  await dialog.getByLabel("任务标题").fill("Edited via UI");
  await dialog.getByLabel("执行提示词").fill("Updated prompt");
  await dialog.getByLabel("任务模型").fill("prov-ui/model-ui");
  await dialog.getByLabel("子智能体").selectOption("codex");
  await dialog.getByLabel("编辑 cron").fill("*/15 * * * *");
  await dialog.getByRole("button", { name: "保存任务" }).click();
  await waitState((ledger) => ledger.tasks.find((task) => task.id === "t-ui-todo").title === "Edited via UI", "edit did not land");
  const edited = fixture.service.snapshot().tasks.find((task) => task.id === "t-ui-todo");
  assert.equal(edited.prompt, "Updated prompt");
  assert.deepEqual(edited.model, { provider: "prov-ui", model: "model-ui" });
  assert.equal(edited.subagent, "codex");
  assert.equal(edited.execution.cron, "*/15 * * * *");
  assert.equal(edited.execution.mode, "scheduled");
  await page.locator(".km-drawer").getByText("子智能体：Codex").waitFor();

  await page.locator(".km-drawer").getByRole("button", { name: "移入回收站", exact: true }).click();
  const trashDialog = page.getByRole("dialog", { name: /移至回收站/ });
  await trashDialog.waitFor();
  assert.equal(fixture.service.snapshot().tasks.find((task) => task.id === "t-ui-todo").trashedAt, undefined, "opening the trash confirmation must not delete anything");
  await trashDialog.locator('[data-action="confirm-trash"]').click();
  await waitState((ledger) => ledger.tasks.find((task) => task.id === "t-ui-todo").trashedAt !== undefined, "delete did not land");
  await page.getByRole("button", { name: "恢复任务" }).click();
  await waitState((ledger) => ledger.tasks.find((task) => task.id === "t-ui-todo").trashedAt === undefined, "restore did not land");
});

test("Chrome: maintenance backup panel lists backups and restores the latest one", async (t) => {
  const fixture = await startFixture(t, [{ id: "ws-ui", title: "DeepSeek Workspace", path: "/Users/demo/deepseek" }]);
  const first = await fixture.service.dispatch("task.update", { id: "t-ui-todo", ifVersion: 1, patch: { title: "Before restore" } });
  await fixture.service.dispatch("task.update", { id: "t-ui-todo", ifVersion: first.data.version, patch: { title: "After restore" } });
  const browser = await launch(t);
  if (browser === null) return;
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 } });
  t.after(() => page.close());
  await page.goto(fixture.base + "/?view=maintenance", { waitUntil: "domcontentloaded" });
  const panel = page.locator('[data-section="backups"]');
  await panel.waitFor();
  await panel.locator('[data-action="backup-restore"]').first().click();
  const backupDialog = page.getByRole("dialog", { name: "恢复备份" });
  await backupDialog.waitFor();
  assert.equal(fixture.service.snapshot().tasks.find((task) => task.id === "t-ui-todo").title, "After restore", "opening the backup confirmation must not restore yet");
  await backupDialog.locator('[data-action="cancel-backup-restore"]').click();
  await backupDialog.waitFor({ state: "detached" });
  assert.equal(fixture.service.snapshot().tasks.find((task) => task.id === "t-ui-todo").title, "After restore");
  await panel.locator('[data-action="backup-restore"]').first().click();
  await page.getByRole("dialog", { name: "恢复备份" }).locator('[data-action="confirm-backup-restore"]').click();
  for (let i = 0; i < 250 && fixture.service.snapshot().tasks.find((task) => task.id === "t-ui-todo").title !== "Before restore"; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.equal(fixture.service.snapshot().tasks.find((task) => task.id === "t-ui-todo").title, "Before restore");
  await page.locator(".km-toast", { hasText: "已恢复备份" }).waitFor();
});

test("Chrome: done column caps rendered cards at doneColumnLimit, expands on demand and folds", async (t) => {
  const fixture = await startFixture(t, [{ id: "ws-ui", title: "DeepSeek Workspace", path: "/Users/demo/deepseek" }]);
  await fixture.service.store.mutate("seed-done-extra", (draft) => {
    const now = Date.now();
    for (let i = 0; i < 14; i += 1) {
      draft.tasks.push({
        schemaVersion: 3, id: `t-ui-done-extra-${i}`, title: `Done extra ${i}`, description: "", prompt: "",
        workspaceId: "ws-ui", status: "done", blocked: false, priority: "P2", tags: [], origin: "manual",
        lockedFields: [], comments: [], executions: [], version: 1, createdAt: now + i, updatedAt: now + i,
      });
    }
  });
  await fixture.service.dispatch("settings.update", { patch: { doneColumnLimit: 10 } });
  const browser = await launch(t);
  if (browser === null) return;
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 } });
  t.after(() => page.close());
  await page.goto(fixture.base + "/", { waitUntil: "domcontentloaded" });
  const done = page.locator('.km-column[data-status="done"]');
  await done.waitFor();
  assert.equal(await done.locator(".km-card").count(), 10);
  await done.getByRole("button", { name: /显示全部/ }).click();
  assert.equal(await done.locator(".km-card").count(), 15);
  await done.getByRole("button", { name: "折叠已完成列" }).click();
  assert.equal(await done.locator(".km-card").count(), 0);
  await done.getByRole("button", { name: "展开已完成列" }).click();
  assert.equal(await done.locator(".km-card").count(), 15);
});

test("Chrome: maintenance recycle bin groups trashed tasks by project and previews each group", async (t) => {
  const fixture = await startFixture(t, [
    { id: "ws-ui", title: "UI Workspace", path: "/Users/demo/ui" },
    { id: "ws-other", title: "Other Project", path: "/Users/demo/other" },
  ]);
  const now = Date.now();
  await fixture.service.store.mutate("seed trash groups", (draft) => {
    const seedTrash = (id, title, workspaceId, trashedAt) => draft.tasks.push({
      schemaVersion: 3, id, title, description: "", prompt: "", workspaceId, status: "todo", blocked: false,
      priority: "P2", tags: [], origin: "manual", lockedFields: [], comments: [], executions: [],
      version: 1, createdAt: trashedAt, updatedAt: trashedAt, trashedAt,
    });
    for (let i = 0; i < 10; i += 1) {
      seedTrash(`t-trash-ui-${i}`, `Trashed UI ${String(i).padStart(2, "0")}`, "ws-ui", now - i * 1000);
    }
    seedTrash("t-trash-other-0", "Trashed Other 0", "ws-other", now - 20_000);
    seedTrash("t-trash-other-1", "Trashed Other 1", "ws-other", now - 30_000);
  });
  const browser = await launch(t);
  if (browser === null) return;
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1320, height: 1000 } });
  t.after(() => page.close());
  await page.goto(fixture.base + "/?view=maintenance", { waitUntil: "domcontentloaded" });
  const section = page.locator('[data-section="trash"]');
  await section.waitFor();
  const groups = section.locator(".km-trash-group");
  await groups.first().waitFor();
  assert.equal(await groups.count(), 2, "trashed tasks are grouped by project");
  const headers = await groups.locator(".km-grouphead").allInnerTexts();
  assert.match(headers[0], /Other Project/);
  assert.match(headers[1], /UI Workspace/);

  const uiGroup = section.locator('[data-trash-group="ws-ui"]');
  const otherGroup = section.locator('[data-trash-group="ws-other"]');
  assert.match(await uiGroup.locator(".km-grouphead").innerText(), /10/);
  assert.equal(await otherGroup.locator(".km-list .km-row").count(), 2);
  assert.equal(await otherGroup.locator('[data-action="toggle-trash-group"]').count(), 0);
  assert.equal(await uiGroup.locator(".km-list .km-row").count(), 8, "a large recycle group is previewed instead of rendering every task");
  assert.equal(await uiGroup.locator(".km-row", { hasText: "Trashed UI 00" }).count(), 1);
  assert.equal(await uiGroup.locator(".km-row", { hasText: "Trashed UI 09" }).count(), 0);
  const showAll = uiGroup.locator('[data-action="toggle-trash-group"]');
  assert.match(await showAll.innerText(), /显示全部（10）/);
  await showAll.click();
  assert.equal(await uiGroup.locator(".km-list .km-row").count(), 10);
  assert.equal(await uiGroup.locator(".km-row", { hasText: "Trashed UI 09" }).count(), 1);
  assert.match(await showAll.innerText(), /收起/);
  await uiGroup.locator(".km-grouphead").click();
  assert.equal(await uiGroup.locator(".km-grouphead").getAttribute("aria-expanded"), "false");
  assert.equal(await uiGroup.locator(".km-list .km-row").count(), 0);
  await uiGroup.locator(".km-grouphead").click();
  assert.equal(await uiGroup.locator(".km-grouphead").getAttribute("aria-expanded"), "true");
  assert.equal(await uiGroup.locator(".km-list .km-row").count(), 10);
});

test("Chrome: done lane defaults to recent 1 day, offers 1 week/1 month and trashes older completed tasks", async (t) => {
  const fixture = await startFixture(t, [{ id: "ws-ui", title: "DeepSeek Workspace", path: "/Users/demo/deepseek" }]);
  const now = Date.now();
  const hour = 60 * 60 * 1000;
  const day = 24 * hour;
  await fixture.service.store.mutate("seed done ranges", (draft) => {
    const seedDone = (id, title, patch) => draft.tasks.push({
      schemaVersion: 3, id, title, description: "", prompt: "", workspaceId: "ws-ui", status: "done", blocked: false,
      priority: "P2", tags: [], origin: "manual", lockedFields: [], comments: [], executions: [],
      version: 1, createdAt: now - 90 * day, updatedAt: now, ...patch,
    });
    seedDone("t-done-recent", "Done recent", { updatedAt: now - 2 * hour, review: { acceptedAt: now - 2 * hour } });
    seedDone("t-done-3d", "Done three days", { updatedAt: now, review: { acceptedAt: now - 3 * day } });
    seedDone("t-done-20d", "Done twenty days", { updatedAt: now - 20 * day });
    seedDone("t-done-60d", "Done sixty days", { updatedAt: now, review: { acceptedAt: now - 60 * day } });
  });
  const browser = await launch(t);
  if (browser === null) return;
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 } });
  t.after(() => page.close());
  const waitCount = async (locator, expected, message) => {
    for (let i = 0; i < 250; i += 1) {
      if (await locator.count() === expected) return;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error(message || `expected ${expected} matching elements, got ${await locator.count()}`);
  };
  const waitState = async (predicate, message) => {
    for (let i = 0; i < 250; i += 1) {
      if (predicate(fixture.service.snapshot())) return;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error(message);
  };
  await page.goto(fixture.base + "/", { waitUntil: "domcontentloaded" });
  const done = page.locator('.km-column[data-status="done"]');
  await done.waitFor();
  const rangeButton = (value) => done.locator(`[data-action="done-range"][data-range="${value}"]`);
  await rangeButton("1d").waitFor();
  assert.equal(await done.locator('.km-colhead [data-action="done-range"]').count(), 4, "range controls are icons in the done lane header");
  assert.equal(await done.locator('.km-colhead [role="group"][aria-label="已完成时间范围"] [data-action="done-range"]').count(), 4, "range icons are grouped as one segmented button group");
  assert.equal(await done.locator('.km-colhead [data-section="done-range-group"]').count(), 1);
  const groupBorder = await done.locator('[data-section="done-range-group"]').evaluate((el) => {
    const style = getComputedStyle(el);
    return { width: style.borderTopWidth, line: style.borderTopStyle, radius: style.borderTopLeftRadius, color: style.borderTopColor };
  });
  assert.equal(groupBorder.width, "1px");
  assert.equal(groupBorder.line, "solid");
  assert.equal(groupBorder.radius, "6px");
  assert.notEqual(groupBorder.color, "rgba(0, 0, 0, 0)");
  assert.equal(await done.locator('.km-colhead [data-action="done-range"] svg').count(), 4);
  assert.equal(await done.locator(".km-colhead select").count(), 0, "range controls are no longer a select row");
  assert.equal(await rangeButton("1d").getAttribute("data-tooltip"), "最近 1 天");
  assert.equal(await rangeButton("7d").getAttribute("data-tooltip"), "最近 1 周");
  assert.equal(await rangeButton("30d").getAttribute("data-tooltip"), "最近 1 月");
  assert.equal(await rangeButton("all").getAttribute("data-tooltip"), "全部");
  await rangeButton("7d").hover();
  await page.waitForTimeout(80);
  const rangeTooltip = await rangeButton("7d").evaluate((el) => {
    const style = getComputedStyle(el, "::after");
    return { content: style.content, opacity: style.opacity };
  });
  assert.match(rangeTooltip.content, /最近 1 周/, "range buttons expose a hover tooltip");
  assert.equal(rangeTooltip.opacity, "1", "hovering a range button shows its tooltip");
  assert.equal(await rangeButton("1d").getAttribute("aria-pressed"), "true");
  assert.equal(await rangeButton("7d").getAttribute("aria-pressed"), "false");
  assert.equal(await done.locator(".km-card").count(), 2, "default done list shows only tasks completed within 1 day");
  assert.equal(await done.locator('.km-card[data-task-id="t-done-recent"]').count(), 1);
  for (const id of ["t-done-3d", "t-done-20d", "t-done-60d"]) {
    assert.equal(await done.locator(`.km-card[data-task-id="${id}"]`).count(), 0);
  }
  assert.match(await done.locator('[data-section="done-hidden"]').innerText(), /已隐藏 3 张更早完成/);
  const bulkTrash = done.locator('.km-colhead [data-action="trash-lane"][data-trash-lane="done"]');
  await bulkTrash.waitFor();
  assert.equal(await done.locator('.km-colhead [data-section="done-range-group"] [data-action="trash-lane"][data-trash-lane="done"]').count(), 1, "bulk cleanup is part of the done range button group");
  assert.match(await bulkTrash.getAttribute("aria-label"), /更早完成移入回收站 \(3\)/);
  assert.equal(await bulkTrash.getAttribute("data-count"), "3");
  assert.equal(await bulkTrash.getAttribute("data-tooltip"), "更早完成移入回收站 (3)");
  assert.equal(await bulkTrash.locator(".km-iconbadge").innerText(), "3");

  await rangeButton("7d").click();
  await waitCount(done.locator(".km-card"), 3, "1 week range did not include the 3-day task");
  assert.equal(await rangeButton("7d").getAttribute("aria-pressed"), "true");
  assert.equal(await done.locator('.km-card[data-task-id="t-done-3d"]').count(), 1);
  assert.match(await done.locator('[data-section="done-hidden"]').innerText(), /已隐藏 2 张更早完成/);
  await rangeButton("30d").click();
  await waitCount(done.locator(".km-card"), 4, "1 month range did not include the 20-day task");
  assert.equal(await done.locator('.km-card[data-task-id="t-done-20d"]').count(), 1);
  await rangeButton("all").click();
  await waitCount(done.locator(".km-card"), 5, "all range did not show every completed task");
  assert.equal(await done.locator('[data-section="done-hidden"]').count(), 0);
  assert.equal(await bulkTrash.count(), 1, "the lane trash button stays present even when no tasks are hidden");
  assert.equal(await bulkTrash.isDisabled(), false);
  assert.match(await bulkTrash.getAttribute("aria-label"), /移入回收站 \(5\)/);

  await rangeButton("1d").click();
  await waitCount(done.locator(".km-card"), 2);
  const olderIds = ["t-done-3d", "t-done-20d", "t-done-60d"];
  const olderTrashed = () => olderIds.filter((id) => fixture.service.snapshot().tasks.find((task) => task.id === id)?.trashedAt !== undefined);
  await bulkTrash.click();
  const bulkDialog = page.getByRole("dialog", { name: /更早完成移入回收站/ });
  await bulkDialog.waitFor();
  assert.deepEqual(olderTrashed(), [], "opening the bulk trash confirmation must not delete anything");
  await bulkDialog.locator('[data-action="cancel-trash"]').click();
  await bulkDialog.waitFor({ state: "detached" });
  assert.deepEqual(olderTrashed(), [], "cancelling the bulk trash confirmation keeps every task");
  await bulkTrash.click();
  await page.getByRole("dialog", { name: /更早完成移入回收站/ }).locator('[data-action="confirm-trash"]').click();
  await waitState((ledger) => olderIds
    .every((id) => typeof ledger.tasks.find((task) => task.id === id)?.trashedAt === "number"), "older completed tasks were not moved to the recycle bin");
  await page.locator(".km-toast", { hasText: /已将 3 个更早完成的任务移入回收站/ }).waitFor();
  assert.equal(fixture.service.snapshot().tasks.find((task) => task.id === "t-done-recent").trashedAt, undefined);
  await waitCount(done.locator(".km-card"), 2);
  assert.equal(await bulkTrash.count(), 1, "the lane trash button remains after older tasks are cleaned up");
  assert.match(await bulkTrash.getAttribute("aria-label"), /移入回收站 \(2\)/);

  const cardTrash = done.locator('.km-card[data-task-id="t-done-recent"] [data-action="card-trash"]');
  const cardTrashStyle = await cardTrash.evaluate((el) => {
    const style = getComputedStyle(el);
    return { width: style.width, height: style.height, color: style.color, background: style.backgroundColor, border: style.borderTopColor, borderWidth: style.borderTopWidth, borderStyle: style.borderTopStyle };
  });
  assert.equal(cardTrashStyle.width, "24px");
  assert.equal(cardTrashStyle.height, "24px");
  assert.match(cardTrashStyle.color, /229,\s*72,\s*77/, `card trash icon uses danger red: ${cardTrashStyle.color}`);
  assert.equal(cardTrashStyle.borderWidth, "1px");
  assert.equal(cardTrashStyle.borderStyle, "solid");
  assert.doesNotMatch(cardTrashStyle.border, /rgba\(0, 0, 0, 0\)|transparent/, "card trash button has a visible danger border");
  assert.doesNotMatch(cardTrashStyle.background, /rgba\(0, 0, 0, 0\)|transparent/, "card trash button has a tinted background");
  await cardTrash.click();
  const cardDialog = page.getByRole("dialog", { name: /移至回收站/ });
  await cardDialog.waitFor();
  assert.equal(fixture.service.snapshot().tasks.find((task) => task.id === "t-done-recent").trashedAt, undefined, "opening the card trash confirmation must not delete anything");
  await cardDialog.locator('[data-action="confirm-trash"]').click();
  await waitState((ledger) => typeof ledger.tasks.find((task) => task.id === "t-done-recent")?.trashedAt === "number", "done card quick trash did not land");
  await page.locator(".km-toast", { hasText: "已移入回收站。" }).waitFor();
  await waitCount(done.locator(".km-card"), 1);
});

test("Chrome: every lane has an always-present scoped bulk trash toolbar action", async (t) => {
  const fixture = await startFixture(t, [
    { id: "ws-ui", title: "DeepSeek Workspace", path: "/Users/demo/deepseek" },
    { id: "ws-other", title: "Other Project", path: "/Users/demo/other" },
  ]);
  const now = Date.now();
  await fixture.service.store.mutate("seed lane trash scope", (draft) => {
    const seed = (id, title, workspaceId, status) => draft.tasks.push({
      schemaVersion: 3, id, title, description: "", prompt: "", workspaceId, status, blocked: false,
      priority: "P2", tags: [], origin: "manual", lockedFields: [], comments: [], executions: [],
      version: 1, createdAt: now, updatedAt: now,
    });
    seed("t-other-review", "Other review", "ws-other", "in_review");
    seed("t-other-todo", "Other todo", "ws-other", "todo");
  });
  const browser = await launch(t);
  if (browser === null) return;
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 } });
  t.after(() => page.close());
  const waitUntil = async (predicate, message) => {
    for (let i = 0; i < 250; i += 1) {
      if (await predicate()) return;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error(message);
  };
  await page.goto(fixture.base + "/", { waitUntil: "domcontentloaded" });
  const board = page.locator(".km-board");
  await board.waitFor();
  for (const lane of ["backlog", "todo", "in_progress", "in_review", "done"]) {
    assert.equal(await board.locator(`.km-column[data-status="${lane}"] .km-colhead [data-action="trash-lane"][data-trash-lane="${lane}"]`).count(), 1, `${lane} lane exposes a trash toolbar icon`);
  }
  assert.equal(await board.locator('.km-colhead [data-action="trash-lane"][data-trash-lane="blocked"]').count(), 1, "blocked lane exposes a trash toolbar icon");

  const reviewTrash = board.locator('.km-column[data-status="in_review"] .km-colhead [data-action="trash-lane"]');
  const reviewIds = fixture.service.snapshot().tasks
    .filter((task) => task.status === "in_review" && !task.blocked && task.trashedAt === undefined)
    .map((task) => task.id);
  assert.ok(reviewIds.includes("t-other-review") && reviewIds.includes("t-ui-review"));
  assert.equal(await reviewTrash.getAttribute("data-count"), String(reviewIds.length), "all-workspaces lane trash counts tasks across every workspace");
  await reviewTrash.click();
  const allDialog = page.getByRole("dialog", { name: "移入回收站" });
  await allDialog.waitFor();
  assert.match(await allDialog.innerText(), new RegExp(`「待验收」泳道的 ${reviewIds.length} 个任务`));
  await allDialog.locator('[data-action="cancel-trash"]').click();
  await allDialog.waitFor({ state: "detached" });
  assert.equal(fixture.service.snapshot().tasks.find((task) => task.id === "t-other-review").trashedAt, undefined, "cancel keeps tasks in place");
  await reviewTrash.click();
  await page.getByRole("dialog", { name: "移入回收站" }).locator('[data-action="confirm-trash"]').click();
  await waitUntil(() => reviewIds.every((id) => typeof fixture.service.snapshot().tasks.find((task) => task.id === id)?.trashedAt === "number"), "all-workspaces lane trash moves tasks from every workspace");
  await page.locator(".km-toast", { hasText: `已将 ${reviewIds.length} 个「待验收」任务移入回收站。` }).waitFor();

  await page.getByLabel("按工作区筛选").selectOption("ws-other");
  const todoTrash = board.locator('.km-column[data-status="todo"] .km-colhead [data-action="trash-lane"]');
  await waitUntil(async () => await todoTrash.getAttribute("data-count") === "1", "selected workspace lane trash is scoped to that workspace");
  assert.match(await todoTrash.getAttribute("data-tooltip"), /移入回收站 \(1\)/);
  const emptyDoneTrash = board.locator('.km-column[data-status="done"] .km-colhead [data-action="trash-lane"]');
  assert.equal(await emptyDoneTrash.count(), 1, "an empty lane still keeps its trash toolbar button");
  assert.equal(await emptyDoneTrash.isDisabled(), true);
  await todoTrash.click();
  const scopedDialog = page.getByRole("dialog", { name: "移入回收站" });
  await scopedDialog.waitFor();
  assert.match(await scopedDialog.innerText(), /「待办」泳道的 1 个任务/);
  await scopedDialog.locator('[data-action="confirm-trash"]').click();
  await waitUntil(() => typeof fixture.service.snapshot().tasks.find((task) => task.id === "t-other-todo")?.trashedAt === "number", "selected workspace lane trash did not land");
  assert.equal(fixture.service.snapshot().tasks.find((task) => task.id === "t-ui-todo").trashedAt, undefined, "selected workspace bulk trash must not touch other workspaces");
});

test("Chrome: every priority level gets its own bright chip color and card edge", async (t) => {
  const fixture = await startFixture(t, [{ id: "ws-ui", title: "DeepSeek Workspace", path: "/Users/demo/deepseek" }]);
  const browser = await launch(t);
  if (browser === null) return;
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 } });
  t.after(() => page.close());
  await page.goto(fixture.base + "/", { waitUntil: "domcontentloaded" });
  await page.locator(".km-card").first().waitFor();
  const info = await page.evaluate(() => {
    const out = {};
    for (const prio of ["P0", "P1", "P2", "P3"]) {
      const card = document.querySelector(`.km-card[data-priority="${prio}"]`);
      if (!card) continue;
      const chip = card.querySelector(".km-card-meta .km-chip");
      const swatch = card.querySelector(".km-swatch");
      const chipStyle = getComputedStyle(chip);
      const swatchStyle = getComputedStyle(swatch);
      out[prio] = { text: chip.textContent.trim(), color: chipStyle.color, background: chipStyle.backgroundColor, swatch: swatchStyle.backgroundColor, swatchWidth: swatchStyle.width, swatchHeight: swatchStyle.height, swatchRadius: swatchStyle.borderRadius };
    }
    return out;
  });
  assert.deepEqual(Object.keys(info).sort(), ["P0", "P1", "P2", "P3"], "fixture needs one card per priority");
  assert.equal(new Set(Object.values(info).map((row) => row.color)).size, 4, "all four priority chip colors must differ");
  assert.equal(new Set(Object.values(info).map((row) => row.background)).size, 4, "all four priority chip backgrounds must differ");
  assert.equal(new Set(Object.values(info).map((row) => row.swatch)).size, 4, "all four priority card swatches must differ");
  for (const prio of ["P0", "P1", "P2", "P3"]) {
    assert.equal(info[prio].text, prio, `${prio} chip must show only the plain priority code`);
    assert.equal(info[prio].swatchWidth, "9px", `${prio} swatch is a 9px color chip`);
    assert.equal(info[prio].swatchHeight, "9px", `${prio} swatch is square`);
    assert.equal(info[prio].swatchRadius, "2px", `${prio} swatch is a small chip, not an edge bar`);
    assert.equal(info[prio].swatch, info[prio].color, `${prio} swatch matches its chip color`);
  }
  // Detail drawer uses the same priority tone.
  await page.goto(fixture.base + "/?task=t-ui-done", { waitUntil: "domcontentloaded" });
  await page.locator(".km-drawer").waitFor();
  const drawerChip = await page.evaluate(() => {
    const chip = [...document.querySelectorAll(".km-drawer .km-chip")].find((el) => /^P3/.test(el.textContent || ""));
    return chip ? getComputedStyle(chip).color : null;
  });
  assert.equal(drawerChip, info.P3.color);
});

test("Chrome: task cards show only lane-specific information and quick review actions", async (t) => {
  const fixture = await startFixture(t, [{ id: "ws-ui", title: "DeepSeek Workspace", path: "/Users/demo/deepseek" }]);
  await fixture.service.store.mutate("lane-card-seed", (draft) => {
    const output = draft.tasks.find((task) => task.id === "t-ui-output");
    output.model = { provider: "fixture", model: "deepseek-v4.1-flash", reasoningEffort: "max" };
    output.permission = "workspace-write";
    output.checklist = [
      { id: "lc-1", text: "a", checked: true },
      { id: "lc-2", text: "b", checked: true },
      { id: "lc-3", text: "c", checked: true },
    ];
    output.executions = [{
      id: "ex-out", outcome: "succeeded", attempt: 1,
      report: { summary: "ok", changedFiles: [] },
      worktree: { branch: "task/out", evidence: [{ repo: "", facts: { commits: [], commitsTotal: 1, dirtyFiles: [], dirtyFilesTotal: 0, changedFiles: 2 } }] },
    }];
    const done = draft.tasks.find((task) => task.id === "t-ui-done");
    done.model = { provider: "fixture", model: "deepseek-v4.1-flash" };
    done.permission = "read-only";
    done.checklist = [{ id: "dc-1", text: "a", checked: true }];
    done.executions = [{ id: "ex-done", outcome: "succeeded", attempt: 1, report: { summary: "done", changedFiles: ["x.ts"] } }];
  });
  const browser = await launch(t);
  if (browser === null) return;
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 } });
  t.after(() => page.close());
  await page.goto(fixture.base + "/", { waitUntil: "domcontentloaded" });
  await page.locator(".km-card").first().waitFor();

  // Planning lanes: title + priority/checklist/session/time only, no description, id, workspace or lane-specific summaries.
  for (const [id, title, hiddenDesc] of [["t-ui-search", "Zeta special window", "specialneedle"], ["t-ui-backlog", "Alpha blocked task", "Alpha search needle"]]) {
    const card = page.locator(`.km-card[data-task-id="${id}"]`);
    const text = await card.innerText();
    assert.match(text, new RegExp(title));
    assert.doesNotMatch(text, new RegExp(hiddenDesc), `${id} description must be hidden`);
    assert.doesNotMatch(text, new RegExp(id), `${id} must not show raw task id`);
    assert.doesNotMatch(text, /DeepSeek Workspace/, `${id} must not repeat workspace label`);
    assert.equal(await card.locator(".km-card-desc").count(), 0);
    assert.equal(await card.locator('[data-card-line]').count(), 0);
    assert.equal(await card.locator('[data-action="card-accept"]').count(), 0);
    assert.equal(await card.locator(".km-card-meta .km-chip").first().getAttribute("data-priority-chip") !== null, true, `${id} priority chip is first`);
    assert.ok(await card.locator(".km-card-time").count(), `${id} shows time`);
  }

  // In-progress lane: waiting reason chip + session shortcut, no review summaries or actions.
  const retry = page.locator('.km-card[data-task-id="t-ui-retry"]');
  assert.match(await retry.innerText(), /待人工/);
  assert.equal(await retry.locator('[data-card-line]').count(), 0);
  assert.equal(await retry.locator('[data-action="card-accept"]').count(), 0);
  const exec = page.locator('.km-card[data-task-id="t-ui-exec"]');
  assert.ok(await exec.locator('[aria-label^="打开任务关联会话"]').count(), "in_progress card keeps the session shortcut");
  assert.equal(await exec.locator('[data-card-line]').count(), 0);

  // In-review lane: git summary, acceptance summary, model/permission, session and quick actions.
  const review = page.locator('.km-card[data-task-id="t-ui-output"]');
  const reviewText = await review.innerText();
  assert.match(reviewText, /改动文件（Git）[\s:·]*2 个文件/);
  assert.match(reviewText, /验收核对[\s:·]*Checklist 3\/3/);
  assert.match(reviewText, /deepseek-v4\.1-flash\(max\)/);
  assert.match(reviewText, /工作区写入/);
  assert.ok(await review.locator('[data-card-line="git"]').count());
  assert.ok(await review.locator('[data-card-line="acceptance"]').count());
  assert.equal(await review.locator('[data-action="card-accept"]').count(), 1);
  assert.equal(await review.locator('[data-action="card-reject"]').count(), 1);
  const actionColors = await review.evaluate((el) => {
    const accept = getComputedStyle(el.querySelector('[data-action="card-accept"]'));
    const reject = getComputedStyle(el.querySelector('[data-action="card-reject"]'));
    return { accept: accept.color, reject: reject.color, acceptBg: accept.backgroundColor, primary: el.querySelector('[data-action="card-accept"]').classList.contains("km-btn-primary") };
  });
  assert.equal(actionColors.primary, false, "card accept is a green capsule, not the solid primary fill");
  assert.match(actionColors.accept, /46,\s*160,\s*67/, `accept button uses done green: ${actionColors.accept}`);
  assert.match(actionColors.reject, /229,\s*72,\s*77/, `reject button uses error red: ${actionColors.reject}`);

  const delta = page.locator('.km-card[data-task-id="t-ui-review"]');
  const deltaText = await delta.innerText();
  assert.match(deltaText, /改动文件（Git）[\s:·]*未登记（可能无文件改动）/);
  assert.match(deltaText, /验收核对[\s:·]*Checklist 0\/1/);
  assert.ok(await delta.locator('[data-card-line="acceptance"][data-state="warn"]').count(), "unchecked checklist is flagged");

  // Done lane: summaries kept, completion marker, no quick actions.
  const done = page.locator('.km-card[data-task-id="t-ui-done"]');
  const doneText = await done.innerText();
  assert.match(doneText, /改动文件（Git）[\s:·]*1 个文件/);
  assert.match(doneText, /验收核对[\s:·]*Checklist 1\/1/);
  assert.match(doneText, /只读/);
  assert.match(doneText, /已完成/);
  assert.equal(await done.locator('[data-action="card-accept"]').count(), 0);
  assert.equal(await done.locator('[data-action="card-reject"]').count(), 0);

  // Quick accept on a fully checked card transitions it to done.
  await review.locator('[data-action="card-accept"]').click();
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline && fixture.service.snapshot().tasks.find((task) => task.id === "t-ui-output").status !== "done") await new Promise((resolve) => setTimeout(resolve, 25));
  assert.equal(fixture.service.snapshot().tasks.find((task) => task.id === "t-ui-output").status, "done");

  // Quick reject expands an inline reason field on the card (taskboard-style).
  await delta.locator('[data-action="card-reject"]').click();
  await delta.locator(".km-quick-reject").waitFor();
  assert.equal(await page.locator(".km-drawer").count(), 0, "inline reject does not open the detail drawer");
  await delta.getByLabel("退回原因").fill("needs more tests");
  await delta.locator('[data-action="card-reject-confirm"]').click();
  const rejectDeadline = Date.now() + 5000;
  while (Date.now() < rejectDeadline && fixture.service.snapshot().tasks.find((task) => task.id === "t-ui-review").status !== "in_progress") await new Promise((resolve) => setTimeout(resolve, 25));
  assert.equal(fixture.service.snapshot().tasks.find((task) => task.id === "t-ui-review").status, "in_progress");
});

test("Chrome: task detail is a non-modal bottom drawer docked under the board", async (t) => {
  const fixture = await startFixture(t, [{ id: "ws-ui", title: "DeepSeek Workspace", path: "/Users/demo/deepseek" }]);
  const browser = await launch(t);
  if (browser === null) return;
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 } });
  t.after(() => page.close());
  await page.goto(fixture.base + "/", { waitUntil: "domcontentloaded" });
  await page.locator(".km-card").first().waitFor();
  await page.locator('.km-card[data-task-id="t-ui-review"] .km-card-open').click();
  const drawer = page.locator(".km-drawer");
  await drawer.waitFor();
  const geometry = await page.evaluate(() => {
    const drawer = document.querySelector(".km-drawer");
    const board = document.querySelector(".km-board");
    const root = document.querySelector(".km-root");
    const drawerRect = drawer.getBoundingClientRect();
    const boardRect = board.getBoundingClientRect();
    const rootRect = root.getBoundingClientRect();
    const style = getComputedStyle(drawer);
    return {
      drawerTop: drawerRect.top, drawerBottom: drawerRect.bottom, drawerLeft: drawerRect.left, drawerRight: drawerRect.right,
      boardTop: boardRect.top, boardBottom: boardRect.bottom,
      rootLeft: rootRect.left, rootRight: rootRect.right, vh: window.innerHeight,
      position: style.position, role: drawer.getAttribute("role"), ariaModal: drawer.getAttribute("aria-modal"),
      scrims: document.querySelectorAll(".km-scrim").length, overflowY: style.overflowY,
      bodyOverflowY: document.querySelector(".km-detail-scroll") ? getComputedStyle(document.querySelector(".km-detail-scroll")).overflowY : "",
    };
  });
  assert.equal(geometry.position, "static", "detail is an in-flow panel, not a fixed overlay: " + JSON.stringify(geometry));
  assert.equal(geometry.scrims, 0, "detail drawer must not render a modal scrim");
  assert.equal(geometry.role, "region");
  assert.equal(geometry.ariaModal, null);
  assert.ok(geometry.drawerTop >= geometry.boardBottom - 1, "drawer sits below the board: " + JSON.stringify(geometry));
  assert.ok(geometry.drawerBottom <= geometry.vh + 1, "drawer stays inside the viewport: " + JSON.stringify(geometry));
  assert.ok(geometry.boardTop < geometry.boardBottom, "board keeps its space above the drawer");
  assert.ok(geometry.drawerRight - geometry.drawerLeft > (geometry.rootRight - geometry.rootLeft) * 0.9, "drawer spans the board width: " + JSON.stringify(geometry));
  assert.equal(geometry.overflowY, "hidden");
  assert.equal(geometry.bodyOverflowY, "auto");
  assert.ok(await drawer.locator(".km-drawer-head .km-drawer-close").count(), "close button lives in the drawer header");
  // Clicking a card switches the selected task directly.
  await page.locator('.km-card[data-task-id="t-ui-backlog"]').click();
  await page.waitForFunction(() => /Alpha blocked task/.test(document.querySelector(".km-drawer h2")?.textContent || ""));
  // Resizing the window resizes the drawer with it.
  await page.setViewportSize({ width: 900, height: 700 });
  const resized = await page.evaluate(() => {
    const rect = document.querySelector(".km-drawer").getBoundingClientRect();
    return { width: rect.width, right: rect.right, vw: window.innerWidth };
  });
  assert.ok(resized.width > resized.vw * 0.85, "drawer follows viewport resize: " + JSON.stringify(resized));
  assert.ok(resized.right <= resized.vw + 1, "resized drawer stays inside the viewport: " + JSON.stringify(resized));
  // Clicking outside dismisses the drawer.
  await page.locator(".km-title").click();
  await drawer.waitFor({ state: "detached" });
});

test("Chrome: bottom drawer width and columns adapt to a narrow container (embedded side pane)", async (t) => {
  const fixture = await startFixture(t, [{ id: "ws-ui", title: "DeepSeek Workspace", path: "/Users/demo/deepseek" }]);
  const browser = await launch(t);
  if (browser === null) return;
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  t.after(() => page.close());
  await page.goto(fixture.base + "/", { waitUntil: "domcontentloaded" });
  await page.locator(".km-card").first().waitFor();
  await page.evaluate(() => {
    window.__kmRenderEntry("sidebar.right.pane.tab");
    const host = document.getElementById("km-extra-sidebar-right-pane-tab");
    host.style.cssText = "position:fixed;left:0;top:0;width:420px;height:800px;background:#fff;z-index:9999;";
  });
  const pane = page.locator("#km-extra-sidebar-right-pane-tab");
  await pane.locator(".km-column").first().waitFor();
  await pane.locator('.km-card[data-task-id="t-ui-review"]').evaluate((el) => el.click());
  await pane.locator(".km-drawer").waitFor();
  const m = await pane.evaluate((host) => {
    const drawer = host.querySelector(".km-drawer");
    const root = host.querySelector(".km-root");
    const body = host.querySelector(".km-detail-body");
    const form = host.querySelector('section[data-section="comment"] form');
    const hostRect = host.getBoundingClientRect();
    const drawerRect = drawer.getBoundingClientRect();
    const rootRect = root.getBoundingClientRect();
    return {
      hostW: hostRect.width, rootW: rootRect.width, drawerW: drawerRect.width, drawerRight: drawerRect.right, rootRight: rootRect.right,
      drawerScrollW: drawer.scrollWidth, drawerClientW: drawer.clientWidth,
      bodyCols: getComputedStyle(body).gridTemplateColumns,
      formDirection: form ? getComputedStyle(form).flexDirection : null,
    };
  });
  assert.ok(m.rootW <= m.hostW + 1, "embedded root fits its host: " + JSON.stringify(m));
  assert.ok(m.drawerW >= m.rootW * 0.85, "drawer fills the container width instead of a fixed width: " + JSON.stringify(m));
  assert.ok(m.drawerRight <= m.rootRight + 1, "drawer does not overflow the container: " + JSON.stringify(m));
  assert.ok(m.drawerScrollW <= m.drawerClientW + 1, "drawer content does not overflow horizontally: " + JSON.stringify(m));
  assert.equal(m.bodyCols.trim().split(/\s+/).length, 1, "detail columns stack in a narrow container: " + JSON.stringify(m));
  assert.equal(m.formDirection, "column", "comment composer stacks in a narrow container: " + JSON.stringify(m));
});

test("Chrome: workspace group headers in columns match taskboard styling and icon sizes", async (t) => {
  const fixture = await startFixture(t, [
    { id: "ws-ui", title: "DeepSeek Workspace", path: "/Users/demo/deepseek" },
    { id: "ws-other", title: "Other Workspace", path: "/Users/demo/other" },
  ]);
  await fixture.service.store.mutate("group-style-seed", (draft) => {
    for (const task of draft.tasks) if (task.id === "t-ui-todo" || task.id === "t-ui-search") task.workspaceId = "ws-other";
  });
  const browser = await launch(t);
  if (browser === null) return;
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 } });
  t.after(() => page.close());
  await page.goto(fixture.base + "/", { waitUntil: "domcontentloaded" });
  await page.locator(".km-column").first().waitFor();
  const styles = await page.evaluate(() => {
    const column = document.querySelector('.km-column[data-status="todo"]');
    const group = column.querySelector(".km-ws-group");
    const head = group.querySelector(".km-grouphead");
    const chevron = head.querySelector(".km-groupchev");
    const folder = head.querySelector(".km-groupicon svg");
    const count = head.querySelector(".km-groupcount");
    const items = group.querySelector(".km-groupitems");
    const card = items.querySelector(".km-card");
    const headStyle = getComputedStyle(head);
    const chevronRect = chevron.getBoundingClientRect();
    const folderRect = folder.getBoundingClientRect();
    return {
      svgCount: head.querySelectorAll("svg").length,
      chevronRect: { w: chevronRect.width, h: chevronRect.height },
      folderRect: { w: folderRect.width, h: folderRect.height },
      headDisplay: headStyle.display, headGap: headStyle.gap, headPadding: headStyle.padding,
      headRadius: headStyle.borderRadius, headFontSize: headStyle.fontSize, headWeight: headStyle.fontWeight,
      headPosition: headStyle.position, headTop: headStyle.top,
      countFontSize: getComputedStyle(count).fontSize, countWeight: getComputedStyle(count).fontWeight,
      countRadius: getComputedStyle(count).borderRadius, countPadding: getComputedStyle(count).padding,
      groupDirection: getComputedStyle(group).flexDirection, groupGap: getComputedStyle(group).gap,
      itemsGap: getComputedStyle(items).gap, cardMarginBottom: getComputedStyle(card).marginBottom,
      chevronTransformCollapsed: getComputedStyle(chevron).transform,
      expanded: head.getAttribute("aria-expanded"),
    };
  });
  assert.equal(styles.svgCount, 2, "group header has chevron + folder icons");
  assert.deepEqual(styles.chevronRect, { w: 12, h: 12 }, "chevron icon is 12x12 like taskboard");
  assert.deepEqual(styles.folderRect, { w: 12, h: 12 }, "folder icon is 12x12 like taskboard");
  assert.equal(styles.headDisplay, "flex");
  assert.equal(styles.headGap, "5px");
  assert.equal(styles.headPadding, "3px 6px");
  assert.equal(styles.headRadius, "6px");
  assert.equal(styles.headFontSize, "11.5px");
  assert.equal(styles.headWeight, "600");
  assert.equal(styles.headPosition, "sticky");
  assert.equal(styles.headTop, "0px");
  assert.equal(styles.countFontSize, "10px");
  assert.equal(styles.countWeight, "500");
  assert.equal(styles.countRadius, "10px");
  assert.equal(styles.countPadding, "0.5px 5px");
  assert.equal(styles.groupDirection, "column");
  assert.equal(styles.groupGap, "6px");
  assert.equal(styles.itemsGap, "8px");
  assert.equal(styles.cardMarginBottom, "0px");
  assert.equal(styles.expanded, "true");
  assert.notEqual(styles.chevronTransformCollapsed, "none", "expanded chevron is rotated");
  // Collapsing rotates the chevron back to a right-pointing arrow.
  await page.locator('.km-column[data-status="todo"] .km-grouphead').first().click();
  const collapsedTransform = await page.locator('.km-column[data-status="todo"] .km-grouphead').first().locator(".km-groupchev").evaluate((el) => getComputedStyle(el).transform);
  assert.notEqual(collapsedTransform, styles.chevronTransformCollapsed, "collapsed chevron returns to the unrotated state");
  await page.locator('.km-column[data-status="todo"] .km-grouphead').first().click();
  // Sticky: the group header stays pinned at the top while the column scrolls.
  const sticky = await page.evaluate(() => {
    const cards = document.querySelector('.km-column[data-status="todo"] .km-cards');
    cards.scrollTop = 180;
    const head = cards.querySelector(".km-grouphead").getBoundingClientRect();
    const view = cards.getBoundingClientRect();
    return { scrollTop: cards.scrollTop, delta: Math.abs(head.top - view.top) };
  });
  assert.ok(sticky.scrollTop > 0, JSON.stringify(sticky));
  assert.ok(sticky.delta <= 2, "group header stays pinned while scrolling: " + JSON.stringify(sticky));
});

test("Chrome: every single-line select dropdown uses the unified custom styling", async (t) => {
  const fixture = await startFixture(t, [{ id: "ws-ui", title: "DeepSeek Workspace", path: "/Users/demo/deepseek" }]);
  const browser = await launch(t);
  if (browser === null) return;
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 } });
  t.after(() => page.close());
  await page.goto(fixture.base + "/", { waitUntil: "domcontentloaded" });
  await page.locator(".km-card").first().waitFor();
  const styleOf = (selector) => page.locator(selector).first().evaluate((el) => {
    const style = getComputedStyle(el);
    return {
      appearance: style.appearance, bgImage: style.backgroundImage, bgRepeat: style.backgroundRepeat,
      paddingRight: style.paddingRight, radius: style.borderTopLeftRadius, borderStyle: style.borderTopStyle,
      optionBg: getComputedStyle(el.querySelector("option") || el).backgroundColor,
    };
  });
  const expectCustom = (s, name) => {
    assert.equal(s.appearance, "none", `${name}: native select chrome is replaced: ${JSON.stringify(s)}`);
    assert.match(s.bgImage, /data:image\/svg\+xml/, `${name}: custom chevron image: ${JSON.stringify(s)}`);
    assert.equal(s.bgRepeat, "no-repeat", `${name}: chevron not tiled: ${JSON.stringify(s)}`);
    assert.equal(s.paddingRight, "26px", `${name}: room for the chevron: ${JSON.stringify(s)}`);
    assert.equal(s.radius, "7px", `${name}: consistent radius: ${JSON.stringify(s)}`);
    assert.equal(s.borderStyle, "solid", `${name}: consistent border: ${JSON.stringify(s)}`);
  };
  for (const [name, selector] of [
    ["toolbar workspace", 'select[aria-label="按工作区筛选"]'],
    ["toolbar sort", 'select[aria-label="排序"]'],
    ["group workspace", 'select[aria-label="执行组工作区"]'],
    ["auto run mode", 'select[aria-label="进行中自动执行"]'],
  ]) expectCustom(await styleOf(selector), name);

  // Maintenance settings selects use the same custom chrome.
  await page.getByRole("tab", { name: "维护" }).click();
  await page.locator('select[aria-label="默认权限"]').waitFor();
  expectCustom(await styleOf('select[aria-label="默认权限"]'), "settings permission");
  expectCustom(await styleOf('select[aria-label="主题"]'), "settings theme");

  // New-task dialog selects use the same custom chrome.
  await page.getByRole("button", { name: /新建任务/ }).first().click();
  await page.getByRole("dialog", { name: "新建任务" }).waitFor();
  expectCustom(await styleOf('dialog[aria-label="新建任务"] select[name="workspaceId"]'), "new-task workspace");
  expectCustom(await styleOf('dialog[aria-label="新建任务"] select[name="permission"]'), "new-task permission");
});

test("Chrome: edit task dialog mirrors new task dialog layout, dropdowns and model placeholder", async (t) => {
  const fixture = await startFixture(t, [{ id: "ws-ui", title: "DeepSeek Workspace", path: "/Users/demo/deepseek" }]);
  const browser = await launch(t);
  if (browser === null) return;
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 } });
  t.after(() => page.close());
  await page.goto(fixture.base + "/", { waitUntil: "domcontentloaded" });
  await page.locator(".km-card").first().waitFor();
  const readForm = (dialog) => dialog.evaluate((el) => {
    const opts = (name) => [...el.querySelectorAll(`select[name="${name}"] option`)].map((o) => o.textContent.trim());
    const model = el.querySelector('input[name="model"]');
    const preset = el.querySelector('input[name="presetId"]');
    return {
      composer: el.classList.contains("km-composer"),
      optionsColumn: !!el.querySelector(".km-composer-options"),
      notesColumn: !!el.querySelector(".km-composer-notes"),
      modelPlaceholder: model ? model.placeholder : null,
      modelHasCatalog: !!(model && model.getAttribute("list") && document.getElementById(model.getAttribute("list"))),
      presetPlaceholder: preset ? preset.placeholder : null,
      priority: opts("priority"), permission: opts("permission"), isolation: opts("isolation"),
      subagent: opts("subagent"),
    };
  });
  await page.getByRole("button", { name: /新建任务/ }).first().click();
  const newDialog = page.getByRole("dialog", { name: "新建任务" });
  await newDialog.waitFor();
  const newForm = await readForm(newDialog);
  assert.equal(newForm.modelPlaceholder, "跟随工作区默认模型");
  assert.deepEqual(newForm.priority, ["P0", "P1", "P2", "P3"], "new-task priority options use plain codes");
  assert.deepEqual(newForm.subagent, ["不使用子智能体", "Codex 子智能体", "Claude Code 子智能体"]);
  await newDialog.getByRole("button", { name: "取消" }).click();
  await newDialog.waitFor({ state: "detached" });

  await page.goto(fixture.base + "/?task=t-ui-todo", { waitUntil: "domcontentloaded" });
  await page.locator(".km-drawer").waitFor();
  await page.getByRole("button", { name: "编辑任务" }).click();
  const editDialog = page.getByRole("dialog", { name: "编辑任务" });
  await editDialog.waitFor();
  const editForm = await readForm(editDialog);
  assert.equal(editForm.composer, true, "edit dialog uses the same composer shell as new task");
  assert.equal(editForm.optionsColumn, true);
  assert.equal(editForm.notesColumn, true);
  assert.equal(editForm.modelPlaceholder, "跟随工作区默认模型");
  assert.equal(editForm.presetPlaceholder, "跟随宿主默认预设");
  assert.equal(editForm.modelHasCatalog, true, "edit dialog offers the same model catalog datalist");
  assert.deepEqual(editForm.priority, newForm.priority);
  assert.deepEqual(editForm.permission, newForm.permission);
  assert.deepEqual(editForm.isolation, newForm.isolation);
  assert.deepEqual(editForm.subagent, newForm.subagent);
  assert.ok(await editDialog.getByLabel("执行预设").count(), "edit dialog uses the same preset label");
  const columns = await editDialog.evaluate((el) => {
    const options = el.querySelector(".km-composer-options").getBoundingClientRect();
    const notes = el.querySelector(".km-composer-notes").getBoundingClientRect();
    const prompt = el.querySelector('textarea[name="prompt"]').getBoundingClientRect();
    const permission = el.querySelector('select[name="permission"]').getBoundingClientRect();
    return { optionsLeft: options.left, notesLeft: notes.left, promptLeft: prompt.left, permissionLeft: permission.left };
  });
  assert.ok(columns.optionsLeft < columns.notesLeft, JSON.stringify(columns));
  assert.ok(columns.permissionLeft < columns.notesLeft, "dropdowns stay in the left options column");
  assert.ok(columns.promptLeft >= columns.notesLeft - 1, "execution prompt stays in the right notes column");
});


test("Chrome: projects tab merges a missing workspace into an existing workspace or creates a new one", async (t) => {
  const workspaceList = [
    { id: "ws-ui", title: "Local workspace", path: "/local" },
    { id: "ws-other", title: "Other workspace", path: "/other" },
  ];
  const fixture = await startFixture(t, workspaceList);
  const created = [];
  fixture.service.workspaceCreator = async ({ path, title }) => {
    const row = { id: `ws-created-${created.length + 1}`, title: title || path.split("/").pop(), path };
    created.push({ path, title, row });
    workspaceList.push(row);
    return row;
  };
  await fixture.service.store.mutate("orphans", (draft) => {
    const template = draft.tasks[0];
    draft.tasks.push({ ...structuredClone(template), id: "t-orphan-merge", title: "Orphan merge", workspaceId: "ws-missing-merge", workspaceTitle: "Old merge", workspacePath: "/old/merge", history: [] });
    draft.tasks.push({ ...structuredClone(template), id: "t-orphan-created", title: "Orphan created", workspaceId: "ws-missing-create", workspaceTitle: "Old create", workspacePath: "/old/create", history: [] });
  });
  const browser = await launch(t);
  if (!browser) return;
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 } });
  t.after(() => page.close());
  await page.goto(fixture.base + "/?view=projects", { waitUntil: "domcontentloaded" });
  const mergeCard = page.locator('[data-missing-workspace="ws-missing-merge"]');
  await mergeCard.waitFor();
  assert.match(await mergeCard.innerText(), /本机不存在/);
  await mergeCard.locator('[data-action="merge-workspace-target"]').selectOption("ws-ui");
  await mergeCard.locator('[data-action="merge-workspace"]').click();
  await page.locator(".km-toast", { hasText: "已将 1 个任务合并到" }).waitFor();
  await mergeCard.waitFor({ state: "detached" });
  const moved = fixture.service.snapshot().tasks.find((task) => task.id === "t-orphan-merge");
  assert.equal(moved.workspaceId, "ws-ui");
  assert.equal(moved.workspacePath, undefined);
  assert.equal(moved.workspaceTitle, undefined);
  assert.equal(moved.history.at(-1).kind, "workspace_reassigned");

  const createCard = page.locator('[data-missing-workspace="ws-missing-create"]');
  await createCard.waitFor();
  await createCard.locator('[data-action="create-workspace-path"]').fill("/tmp/created-project");
  await createCard.locator('[data-action="create-workspace-title"]').fill("Created project");
  await createCard.locator('[data-action="create-workspace-merge"]').click();
  await page.locator(".km-toast", { hasText: "已将 1 个任务合并到「Created project」" }).waitFor();
  await createCard.waitFor({ state: "detached" });
  assert.deepEqual(created.map((item) => ({ path: item.path, title: item.title })), [{ path: "/tmp/created-project", title: "Created project" }]);
  const moved2 = fixture.service.snapshot().tasks.find((task) => task.id === "t-orphan-created");
  assert.equal(moved2.workspaceId, "ws-created-1");
  assert.equal(moved2.workspacePath, undefined);
  await page.locator(".km-project").filter({ hasText: "Created project" }).waitFor();
  assert.equal(await page.locator('[data-missing-workspace="ws-created-1"]').count(), 0);
});

test("Chrome: import preview maps unknown workspaces by merging or creating a local workspace", async (t) => {
  const workspaceList = [{ id: "ws-ui", title: "Local workspace", path: "/local" }];
  const fixture = await startFixture(t, workspaceList);
  const created = [];
  fixture.service.workspaceCreator = async ({ path, title }) => {
    const row = { id: `ws-import-created-${created.length + 1}`, title: title || "imported", path };
    created.push({ path, title, row });
    workspaceList.push(row);
    return row;
  };
  const ledger = structuredClone(fixture.service.snapshot());
  const template = ledger.tasks[0];
  ledger.tasks = [
    { ...structuredClone(template), id: "t-remote-merge", title: "Remote merge task", workspaceId: "ws-remote-merge", workspaceTitle: "Remote Merge", workspacePath: "/remote/merge", blockedBy: [], executions: [], comments: [], history: [] },
    { ...structuredClone(template), id: "t-remote-create", title: "Remote create task", workspaceId: "ws-remote-create", workspaceTitle: "Remote Create", workspacePath: "/remote/create", blockedBy: [], executions: [], comments: [], history: [] },
  ];
  const envelope = exportLedger(ledger);
  const browser = await launch(t);
  if (!browser) return;
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1320, height: 1000 } });
  t.after(() => page.close());
  await page.goto(fixture.base + "/?view=maintenance", { waitUntil: "domcontentloaded" });
  await page.locator('[data-section="transfer"]').waitFor();
  await page.getByLabel("导入 JSON 内容").fill(envelope);
  await page.getByRole("button", { name: "预览导入" }).click();
  const mergeRow = page.locator('[data-missing-import-workspace="ws-remote-merge"]');
  const createRow = page.locator('[data-missing-import-workspace="ws-remote-create"]');
  await mergeRow.waitFor();
  await createRow.waitFor();
  assert.match(await mergeRow.innerText(), /本机不存在/);
  const confirm = page.getByRole("button", { name: "确认导入" });
  assert.ok(await confirm.isDisabled());
  await mergeRow.locator('[data-action="import-workspace-target"]').selectOption("ws-ui");
  await page.locator(".km-import-preview", { hasText: "待导入 2 张" }).waitFor();
  assert.ok(await confirm.isDisabled(), "still missing the second workspace");
  await createRow.locator('[data-action="import-workspace-mode"]').selectOption("create");
  await page.evaluate(() => { window.__kmPickDirectory = async () => "/tmp/import-project"; });
  await createRow.locator('[data-action="import-pick-workspace-path"]').click();
  await createRow.locator('[data-action="import-create-workspace-path"]').waitFor();
  assert.equal(await createRow.locator('[data-action="import-create-workspace-path"]').inputValue(), "/tmp/import-project");
  await createRow.locator('[data-action="import-create-workspace-title"]').fill("Import project");
  await createRow.locator('[data-action="import-create-workspace"]').click();
  await confirm.click();
  await page.getByRole("dialog", { name: "确认导入" }).locator('[data-action="confirm-import-apply"]').click();
  await page.locator(".km-toast", { hasText: "已导入" }).waitFor();
  assert.deepEqual(created.map((item) => ({ path: item.path, title: item.title })), [{ path: "/tmp/import-project", title: "Import project" }]);
  const merged = fixture.service.snapshot().tasks.find((task) => task.id === "t-remote-merge");
  const fresh = fixture.service.snapshot().tasks.find((task) => task.id === "t-remote-create");
  assert.equal(merged.workspaceId, "ws-ui");
  assert.equal(merged.workspacePath, undefined);
  assert.equal(fresh.workspaceId, "ws-import-created-1");
  assert.equal(fresh.workspacePath, undefined);
  assert.equal(fresh.workspaceTitle, undefined);
});


test("Chrome: projects tab picks a system directory for a new workspace and removes a missing-workspace project", async (t) => {
  const workspaceList = [
    { id: "ws-ui", title: "Local workspace", path: "/local" },
    { id: "ws-other", title: "Other workspace", path: "/other" },
  ];
  const fixture = await startFixture(t, workspaceList);
  const created = [];
  fixture.service.workspaceCreator = async ({ path, title }) => {
    const row = { id: `ws-picked-${created.length + 1}`, title: title || "picked", path };
    created.push({ path, title, row });
    workspaceList.push(row);
    return row;
  };
  await fixture.service.store.mutate("remove-and-pick", (draft) => {
    const template = draft.tasks[0];
    draft.tasks.push({ ...structuredClone(template), id: "t-pick-1", title: "Pick one", workspaceId: "ws-pick-src", workspaceTitle: "Pick source", workspacePath: "/old/pick", history: [] });
    draft.tasks.push({ ...structuredClone(template), id: "t-pick-2", title: "Pick two", workspaceId: "ws-pick-src", workspaceTitle: "Pick source", workspacePath: "/old/pick", history: [] });
    draft.tasks.push({ ...structuredClone(template), id: "t-remove-1", title: "Remove one", workspaceId: "ws-remove-src", workspaceTitle: "Remove source", workspacePath: "/old/remove", history: [] });
    draft.tasks.push({ ...structuredClone(template), id: "t-remove-2", title: "Remove two", workspaceId: "ws-remove-src", workspaceTitle: "Remove source", workspacePath: "/old/remove", history: [] });
  });
  const browser = await launch(t);
  if (!browser) return;
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 } });
  t.after(() => page.close());
  await page.goto(fixture.base + "/?view=projects", { waitUntil: "domcontentloaded" });
  const pickCard = page.locator('[data-missing-workspace="ws-pick-src"]');
  await pickCard.waitFor();
  await page.evaluate(() => { window.__kmPickDirectory = async () => "/tmp/picked/project"; });
  await pickCard.locator('[data-action="pick-workspace-path"]').click();
  await page.waitForFunction(() => document.querySelector('[data-missing-workspace="ws-pick-src"] [data-action="create-workspace-path"]')?.value === "/tmp/picked/project");
  await pickCard.locator('[data-action="create-workspace-title"]').fill("Picked project");
  await pickCard.locator('[data-action="create-workspace-merge"]').click();
  await page.locator(".km-toast", { hasText: "已将 2 个任务合并到「Picked project」" }).waitFor();
  await pickCard.waitFor({ state: "detached" });
  assert.deepEqual(created.map((item) => ({ path: item.path, title: item.title })), [{ path: "/tmp/picked/project", title: "Picked project" }]);
  assert.equal(fixture.service.snapshot().tasks.find((task) => task.id === "t-pick-1").workspaceId, "ws-picked-1");
  assert.equal(fixture.service.snapshot().tasks.find((task) => task.id === "t-pick-2").workspaceId, "ws-picked-1");

  const removeCard = page.locator('[data-missing-workspace="ws-remove-src"]');
  await removeCard.waitFor();
  const headBox = await removeCard.locator(".km-ws-missing-head").boundingBox();
  const removeButton = removeCard.locator('[data-action="remove-missing-workspace"]');
  const removeBox = await removeButton.boundingBox();
  assert.ok(headBox && removeBox && removeBox.y >= headBox.y && removeBox.y <= headBox.y + headBox.height + 1, "remove button sits in the missing-workspace header row");
  assert.match(await removeButton.getAttribute("class"), /km-btn-danger/);
  const dangerColor = await removeButton.evaluate((el) => getComputedStyle(el).color);
  const chipColor = await removeCard.locator(".km-chip.km-red").evaluate((el) => getComputedStyle(el).color);
  assert.equal(dangerColor, chipColor);
  assert.equal(await page.getByRole("dialog", { name: "移除项目 Remove source" }).count(), 0);
  await removeButton.click();
  const confirmDialog = page.getByRole("dialog", { name: "移除项目 Remove source" });
  await confirmDialog.waitFor();
  assert.equal(await fixture.service.snapshot().tasks.find((task) => task.id === "t-remove-1").trashedAt, undefined, "opening the dialog must not delete anything");
  await confirmDialog.locator('[data-action="cancel-remove-workspace"]').click();
  await confirmDialog.waitFor({ state: "detached" });
  assert.equal(await fixture.service.snapshot().tasks.find((task) => task.id === "t-remove-1").trashedAt, undefined);
  await removeButton.click();
  await page.getByRole("dialog", { name: "移除项目 Remove source" }).locator('[data-action="confirm-remove-workspace"]').click();
  await page.locator(".km-toast", { hasText: "已将「Remove source」的 2 个任务移入回收站" }).waitFor();
  await removeCard.waitFor({ state: "detached" });
  const removed = fixture.service.snapshot().tasks.filter((task) => task.id === "t-remove-1" || task.id === "t-remove-2");
  assert.equal(removed.length, 2);
  assert.ok(removed.every((task) => typeof task.trashedAt === "number" && task.version === 2));
  assert.equal(await page.locator(".km-project").filter({ hasText: "Remove source" }).count(), 0);
  await page.getByRole("tab", { name: "维护" }).click();
  const removedProject = page.locator('[data-removed-workspace="ws-remove-src"]');
  await removedProject.waitFor();
  assert.match(await removedProject.innerText(), /Remove source/);
  assert.match(await removedProject.innerText(), /2 个任务/);
  await removedProject.locator('[data-action="restore-workspace"]').click();
  await page.locator(".km-toast", { hasText: "已恢复项目「Remove source」" }).waitFor();
  await removedProject.waitFor({ state: "detached" });
  const restoredTasks = fixture.service.snapshot().tasks.filter((task) => task.id === "t-remove-1" || task.id === "t-remove-2");
  assert.ok(restoredTasks.every((task) => task.trashedAt === undefined && task.version === 3));
  assert.equal(fixture.service.snapshot().settings.dismissedWorkspaces.length, 0);
  await page.getByRole("tab", { name: "项目" }).click();
  await page.locator('[data-missing-workspace="ws-remove-src"]').waitFor();

  await page.evaluate(() => { window.__kmPickDirectory = async () => null; });
  await fixture.service.store.mutate("add-pick-cancel", (draft) => {
    draft.tasks.push({ ...structuredClone(draft.tasks[0]), id: "t-pick-cancel", title: "Cancel pick", workspaceId: "ws-pick-cancel", workspaceTitle: "Cancel source", workspacePath: "/old/cancel", history: [] });
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  const cancelCard = page.locator('[data-missing-workspace="ws-pick-cancel"]');
  await cancelCard.waitFor();
  await cancelCard.locator('[data-action="pick-workspace-path"]').click();
  assert.equal(await cancelCard.locator('[data-action="create-workspace-path"]').inputValue(), "");
  assert.equal(await cancelCard.locator('[data-action="create-workspace-merge"]').isDisabled(), true);
});


test("Chrome: a missing-workspace project with only trashed tasks stays visible until removed, then stays dismissed", async (t) => {
  const fixture = await startFixture(t, [{ id: "ws-ui", title: "Local workspace", path: "/local" }]);
  await fixture.service.store.mutate("ghost-workspace", (draft) => {
    const template = draft.tasks[0];
    draft.tasks.push({ ...structuredClone(template), id: "t-ghost", title: "Ghost task", workspaceId: "ws-ghost", workspaceTitle: "Ghost project", workspacePath: "/old/ghost", trashedAt: Date.now(), version: 2 });
  });
  const browser = await launch(t);
  if (!browser) return;
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 } });
  t.after(() => page.close());
  await page.goto(fixture.base + "/?view=projects", { waitUntil: "domcontentloaded" });
  const card = page.locator('[data-missing-workspace="ws-ghost"]');
  await card.waitFor();
  assert.match(await card.innerText(), /0 个任务/);
  await card.locator('[data-action="remove-missing-workspace"]').click();
  const confirmDialog = page.getByRole("dialog", { name: "移除项目 Ghost project" });
  await confirmDialog.waitFor();
  await confirmDialog.locator('[data-action="confirm-remove-workspace"]').click();
  await page.locator(".km-toast", { hasText: "已移除项目「Ghost project」" }).waitFor();
  await card.waitFor({ state: "detached" });
  assert.ok(fixture.service.snapshot().settings.dismissedWorkspaces.includes("ws-ghost"));
  assert.ok(typeof fixture.service.snapshot().tasks.find((task) => task.id === "t-ghost").trashedAt === "number");
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.locator(".km-project").first().waitFor();
  assert.equal(await page.locator('[data-missing-workspace="ws-ghost"]').count(), 0);

  // The removed project appears in Maintenance → recycle bin and can be restored.
  await page.getByRole("tab", { name: "维护" }).click();
  const removedEntry = page.locator('[data-removed-workspace="ws-ghost"]');
  await removedEntry.waitFor();
  assert.match(await removedEntry.innerText(), /Ghost project/);
  await removedEntry.locator('[data-action="restore-workspace"]').click();
  await page.locator(".km-toast", { hasText: "已恢复项目「Ghost project」" }).waitFor();
  await removedEntry.waitFor({ state: "detached" });
  assert.equal(fixture.service.snapshot().settings.dismissedWorkspaces.length, 0);
  // Restoring a project whose tasks were already in the recycle bin leaves those tasks in the bin.
  assert.ok(typeof fixture.service.snapshot().tasks.find((task) => task.id === "t-ghost").trashedAt === "number");
  await page.getByRole("tab", { name: "项目" }).click();
  await page.locator('[data-missing-workspace="ws-ghost"]').waitFor();
});
