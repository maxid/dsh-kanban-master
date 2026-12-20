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
  const ctx = { slots: {
    inject(name, callback) {
      const returned = callback();
      if (returned && typeof returned.next === "function") { let step = returned.next(); while (!step.done) step = returned.next(); }
    },
    register(config, component) { registrations.push({ config, component }); return function () {}; },
  } };
  mod.apply(ctx);
  window.__kmTest = { registrations: registrations.map(r => ({ name: r.config.name, key: r.config.key, id: r.config.id, label: typeof r.config.label === "function" ? r.config.label() : null })) };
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
    base("t-ui-review", "Delta in review", "in_review", { priority: "P1", waitingForHuman: true, waitingReason: "please check" }),
    base("t-ui-done", "Epsilon done", "done", { priority: "P3" }),
    base("t-ui-search", "Zeta special window", "todo", { description: "unique specialneedle for search" }),
    base("t-ui-attention", "Eta follow up", "todo", { attention: "review" }),
    base("t-ui-scheduled", "Theta scheduled", "todo", { execution: { mode: "scheduled", cron: "*/5 * * * *", nextRunAt: now + 600_000 } }),
    base("t-ui-output", "Iota report", "in_review", { artifacts: [{ id: "a1", name: "report.md", path: "report.md" }], evidence: [{ id: "e1", text: "evidence text" }] }),
  ];
  for (let i = 0; i < 30; i += 1) tasks.push(base(`t-ui-bulk-${i}`, `Bulk task ${String(i).padStart(2, "0")}`, i % 2 === 0 ? "backlog" : "todo"));
  return tasks;
}

async function startFixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "kanban-ui-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const store = new LedgerStore({ filePath: path.join(home, "ledger.json") });
  const service = new TaskCenterService({ store });
  await service.init();
  await service.store.mutate("ui-seed", (draft) => { draft.tasks = seedTasks(); });
  const routes = createTaskCenterRoutes({ service });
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
