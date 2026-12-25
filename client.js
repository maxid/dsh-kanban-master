// dsh-kanban-master client — unified Task Center page (INT-306).
// Plain browser JS; React is supplied by the DSH web module loader.
window.__ModuleLoader__.load({
  id: "dsh-kanban-master",
  factory: (require) => {
    const React = require("react");
    const h = React.createElement;
    const { useCallback, useEffect, useMemo, useRef, useState } = React;

    const PANEL_ID = "dsh-kanban-master";
    const STATUSES = ["backlog", "todo", "in_progress", "in_review", "done"];
    const STATUS_LABEL = { backlog: "待规划", todo: "待办", in_progress: "进行中", in_review: "待验收", done: "已完成", canceled: "已取消", archived: "已归档" };
    const PRIORITY_LABEL = { P0: "P0", P1: "P1", P2: "P2", P3: "P3" };
    const TRANSITIONS = {
      backlog: ["todo", "canceled"], todo: ["in_progress", "backlog", "canceled"],
      in_progress: ["in_review", "todo", "canceled"], in_review: ["in_progress", "todo", "done", "canceled", "archived"],
      done: ["archived", "todo"], canceled: ["archived", "todo"], archived: [],
    };
    const VIEWS = [
      ["board", "看板"], ["inbox", "待处理"], ["projects", "项目"], ["list", "列表"],
      ["hierarchy", "层级"], ["timeline", "时间线"], ["schedule", "日程"], ["outputs", "产出"], ["maintenance", "维护"],
    ];
    const DONE_RANGE_OPTIONS = [["1d", "最近 1 天"], ["7d", "最近 1 周"], ["30d", "最近 1 月"], ["all", "全部"]];
    const DONE_RANGE_MS = { "1d": 24 * 60 * 60 * 1000, "7d": 7 * 24 * 60 * 60 * 1000, "30d": 30 * 24 * 60 * 60 * 1000 };
    const DONE_RANGE_LABEL = { "1d": "最近 1 天", "7d": "最近 1 周", "30d": "最近 1 月", "all": "全部" };
    const TRASH_GROUP_PREVIEW = 8;

    let uiLocale = "zh";
    const I18N_EN = {
      "任务看板": "Task board", "DSH KANBAN MASTER · 统一任务中心": "DSH KANBAN MASTER · UNIFIED TASK CENTER",
      "来自 DSH 会话的证据、可认领的执行与人工验收，归在一本账上。": "Evidence from DSH sessions, claimable executions and human acceptance on one ledger.",
      "待规划": "Backlog", "待办": "Todo", "进行中": "In progress", "待验收": "In review", "已完成": "Done", "已取消": "Canceled", "已归档": "Archived",
      "看板": "Board", "待处理": "Inbox", "项目": "Projects", "列表": "List", "层级": "Hierarchy",
      "时间线": "Timeline", "日程": "Schedule", "产出": "Outputs", "维护": "Maintenance", "未命名任务": "Untitled task",
      "任务详情": "Task details", "验收通过": "Accept", "退回修改": "Send back", "立即执行": "Run now", "停止": "Stop", "重试": "Retry", "续跑": "Resume", "释放认领": "Release claim", "继续并重置预算": "Continue & reset budget",
      "搜索标题、ID 或描述": "Search title, ID or description", "描述": "Description", "执行提示词": "Execution prompt", "全部工作区": "All workspaces", "只看阻塞": "Blocked only", "最近更新": "Recently updated", "优先级": "Priority", "标题": "Title",
      "正在读取任务台账…": "Loading task ledger…", "重试": "Retry", "刷新台账": "Reload ledger", "保存设置": "Save settings",
      "统一设置": "Unified settings", "最大并发": "Max concurrency", "默认权限": "Default permission", "默认隔离": "Default isolation", "扫描启用": "Scan enabled", "AI 预算": "AI budget", "数据存储位置": "Data path", "语言": "Language", "主题": "Theme", "模型": "Model",
      "任务列表": "Task list", "任务": "Tasks", "状态": "Status", "验收清单": "Checklist", "截止日期": "Due date",
      "全部": "All", "执行": "Runs", "评论": "Comments", "交付物": "Deliverables", "改动文件": "Changes", "执行报告": "Reports", "证据": "Evidence",
      "等待人工": "Waiting for you", "已阻塞": "Blocked", "需要关注": "Needs attention", "创建任务": "Created", "更新任务": "Updated",
      "解除阻塞": "Unblock", "手动阻塞": "Manually blocked", "等待前置": "Waiting on", "没有匹配的阻塞任务。": "No matching blocked tasks.",
      "添加评论": "Comment", "开始执行": "Started", "执行成功": "Succeeded", "执行失败": "Failed", "任务变更": "Changed",
      "会话": "Sessions", "会话更新": "Session updated", "新增产出": "Output added", "新增证据": "Evidence added",
      "停止执行": "Stopped", "执行中断": "Interrupted", "结束执行": "Finished", "状态变更": "Status changed", "计划重试": "Retry scheduled", "编辑任务": "Edit task",
      "今天": "Today", "上个月": "Previous month", "下个月": "Next month", "＋ 新建当日截止的任务": "＋ New task due this day",
      "截止": "Due", "已逾期": "Overdue", "周期执行": "Recurring run", "一次执行": "One-time run", "当日没有安排。": "Nothing scheduled for this day.",
      "截止日期与下次执行 · 本地时间": "Due dates and next runs · Local time", "复制路径": "Copy path", "全部折叠": "Collapse all", "全部展开": "Expand all",
    };
    const tr = (text) => uiLocale === "en" ? (I18N_EN[text] || text) : text;

    const UI_STATE_KEY = "dsh-kanban-master.ui-state.v1";
    function readUiState() {
      try { const parsed = JSON.parse(localStorage.getItem(UI_STATE_KEY) || "null"); return parsed && typeof parsed === "object" ? parsed : {}; } catch { return {}; }
    }
    function writeUiState(value) { try { localStorage.setItem(UI_STATE_KEY, JSON.stringify(value)); } catch { /* storage unavailable */ } }
    function readViewFromUrl() { try { return new URLSearchParams(window.location.search).get("view"); } catch { return null; } }
    const CSS = `
    .km-root { --km-ink:var(--dsw-alias-label-primary,#1f2328); --km-paper:var(--dsw-alias-bg-base,#ffffff); --km-panel:var(--dsw-alias-bg-layer-1,#ffffff); --km-rule:var(--dsw-alias-border-l1,rgba(128,128,128,.22)); --km-red:var(--dsw-alias-state-error-primary,#e5484d); --km-teal:var(--dsw-alias-brand-primary,#4d6bfe); --km-gold:var(--dsw-alias-state-warn-primary,#d9822b); --km-green:#2ea043; --km-state-running:#22c55e; --km-state-waiting:#ff8c00; --km-state-blocked:#ff3b30; --km-muted:var(--dsw-alias-label-secondary,#6b7280); --km-border:var(--dsw-alias-border-l1,rgba(128,128,128,.22)); --km-border-strong:var(--dsw-alias-border-l2,rgba(128,128,128,.4)); --km-inset:var(--dsw-bg-inset,rgba(128,128,128,.07)); --km-hover:var(--dsw-bg-hover,rgba(128,128,128,.12));
      --km-p0:#e5484d; --km-p1:#f0880a; --km-p2:#2f7bff; --km-p3:#1f9d61; --km-faint:color-mix(in srgb,var(--km-muted) 72%, transparent);
      height:100%; min-height:0; max-height:100%; box-sizing:border-box; padding:10px 16px 8px; color:var(--km-ink); background:var(--km-paper); font-family:inherit; font-size:13px; line-height:1.45; display:flex; flex-direction:column; overflow:hidden; }
    .km-root * { box-sizing:border-box; }
    .km-head { border-bottom:1px solid var(--km-rule); padding-bottom:12px; margin-bottom:12px; display:flex; flex-wrap:wrap; align-items:flex-end; gap:14px; justify-content:space-between; }
    .km-kicker { font-size:11px; line-height:1.4; letter-spacing:.08em; text-transform:uppercase; color:var(--km-muted); }
    .km-title { margin:4px 0 0; font-size:24px; line-height:1.25; letter-spacing:-.01em; font-weight:650; }
    .km-sub { margin:4px 0 0; max-width:72ch; color:var(--km-muted); font-size:12px; }
    .km-stamp { border:1px solid var(--km-rule); color:var(--km-muted); padding:3px 9px; border-radius:999px; background:var(--km-inset); font-size:11px; white-space:nowrap; font-variant-numeric:tabular-nums; }
    .km-tabs { display:flex; flex-wrap:wrap; gap:2px 14px; border-bottom:1px solid var(--km-rule); margin-bottom:12px; }
    .km-tab { border:0; background:transparent; color:var(--km-muted); font:inherit; font-size:12.5px; padding:7px 2px 8px; border-bottom:2px solid transparent; cursor:pointer; }
    .km-tab[aria-selected="true"] { border-color:var(--km-teal); color:var(--km-ink); font-weight:600; }
    .km-tab:hover { color:var(--km-ink); }
    .km-toolbar { display:flex; flex-wrap:wrap; align-items:center; gap:8px 10px; margin:0 0 12px; font-size:12px; }
    .km-search { flex:1 1 240px; min-width:170px; max-width:480px; padding:6px 10px; border:1px solid var(--km-border); border-radius:7px; background:var(--km-panel); color:inherit; font:inherit; }
    .km-search::placeholder { color:var(--km-muted); }
    .km-select { padding:5px 8px; border:1px solid var(--km-border); border-radius:7px; background:var(--km-panel); color:inherit; font:inherit; font-size:12.5px; color-scheme:light dark; }
    .km-toggle { display:flex; align-items:center; gap:5px; white-space:nowrap; }
    .km-board { display:grid; grid-template-columns:repeat(5,minmax(190px,1fr)); gap:10px; align-items:start; overflow-x:auto; padding-bottom:8px; }
    .km-column { background:var(--km-inset); border:1px solid var(--km-border); border-radius:10px; padding:8px; min-height:170px; position:relative; }
    .km-column.km-drop { outline:2px dashed var(--km-teal); outline-offset:-3px; }
    .km-dropnote { position:absolute; z-index:3; top:42px; left:8px; right:8px; margin:0; padding:6px 8px; border:1px solid color-mix(in srgb,var(--km-teal) 45%, transparent); border-radius:8px; background:var(--km-paper); color:var(--km-teal); font-size:11.5px; font-weight:600; text-align:center; pointer-events:none; box-shadow:0 3px 10px rgba(0,0,0,.08); }
    .km-colhead { display:flex; align-items:center; justify-content:space-between; gap:4px; margin:0 0 8px; padding:0 3px; }
    .km-colhead h2 { margin:0; font-size:12.5px; font-weight:600; display:flex; align-items:center; gap:6px; letter-spacing:0; }
    .km-colhead h2::before { content:""; display:inline-block; width:8px; height:8px; border-radius:50%; background:#8a8f98; }
    .km-column[data-status="todo"] h2::before { background:#3e63dd; }
    .km-column[data-status="in_progress"] h2::before { background:#d9822b; }
    .km-column[data-status="in_review"] h2::before { background:#8e4ec6; }
    .km-column[data-status="done"] h2::before { background:#2ea043; }
    .km-count { font-size:11px; color:var(--km-muted); font-variant-numeric:tabular-nums; }
    .km-card { background:var(--km-panel); border:1px solid var(--km-border); border-radius:9px; padding:9px 10px 8px; margin:0 0 8px; cursor:pointer; }
    .km-card:hover { border-color:var(--km-border-strong); background:var(--km-hover); }
    .km-card[data-blocked="true"] { background:color-mix(in srgb,var(--km-red) 7%, var(--km-panel)); }
    .km-card h3 { margin:0 0 5px; font-size:13.5px; line-height:1.35; font-weight:400; color:var(--km-ink); display:flex; align-items:flex-start; gap:7px; }
    .km-swatch { flex:none; width:9px; height:9px; min-width:9px; min-height:9px; margin-top:4px; border-radius:2px; background:var(--km-p3); box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--km-ink) 12%, transparent); }
    .km-card[data-priority="P0"] .km-swatch, .km-drawer[data-priority="P0"] .km-swatch { background:var(--km-p0); }
    .km-card[data-priority="P1"] .km-swatch, .km-drawer[data-priority="P1"] .km-swatch { background:var(--km-p1); }
    .km-card[data-priority="P2"] .km-swatch, .km-drawer[data-priority="P2"] .km-swatch { background:var(--km-p2); }
    .km-card[data-priority="P3"] .km-swatch, .km-drawer[data-priority="P3"] .km-swatch { background:var(--km-p3); }
    .km-card-open { min-width:0; word-break:break-word; }
    .km-card-line { margin:0 0 4px; font-size:11.5px; line-height:1.4; color:var(--km-ink); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .km-card-line-faint { color:var(--km-muted); }
    .km-card-line.km-warn { color:var(--km-red); font-weight:600; }
    .km-card-line.km-ok { color:var(--km-green); }
    .km-card-meta { display:flex; flex-wrap:wrap; gap:4px 6px; align-items:center; font-size:11px; line-height:1.35; color:var(--km-muted); }
    .km-card-time { margin-left:auto; color:var(--km-faint); font-variant-numeric:tabular-nums; white-space:nowrap; }
    .km-card-deliverable { margin:2px 0 6px; padding:0; display:flex; flex-direction:column; gap:2px; font-size:11.5px; }
    .km-card-deliv-row { display:flex; align-items:baseline; gap:6px; overflow:hidden; white-space:nowrap; }
    .km-card-deliv-tag { flex-shrink:0; color:var(--km-faint); font-variant-numeric:tabular-nums; }
    .km-card-deliv-tag::after { content:" · "; }
    .km-card-deliv-val { overflow:hidden; text-overflow:ellipsis; color:var(--km-ink); }
    .km-deliv-warn { color:var(--km-red); font-weight:600; }
    .km-card-actions { display:flex; justify-content:flex-end; gap:5px; margin-top:8px; }
    .km-card-actions .km-btn { flex:none; padding:2px 9px; font-size:11px; border-radius:999px; }
    .km-card-action[data-act="done"] { background:color-mix(in srgb,var(--km-green) 14%, transparent); color:var(--km-green); border-color:color-mix(in srgb,var(--km-green) 40%, transparent); font-weight:600; }
    .km-card-action[data-act="done"]:hover:not(:disabled) { background:color-mix(in srgb,var(--km-green) 22%, transparent); }
    .km-card-action[data-act="reject"] { background:transparent; color:var(--km-red); border-color:color-mix(in srgb,var(--km-red) 28%, transparent); }
    .km-card-action[data-act="reject"]:hover:not(:disabled) { background:color-mix(in srgb,var(--km-red) 10%, transparent); }
    .km-card-actions .km-card-iconbtn { display:inline-flex; align-items:center; justify-content:center; width:24px; height:24px; padding:0; color:var(--km-red); border-color:color-mix(in srgb,var(--km-red) 40%, var(--km-border)); background:color-mix(in srgb,var(--km-red) 9%, var(--km-panel)); border-radius:999px; }
    .km-card-actions .km-card-iconbtn svg { width:14px; height:14px; }
    .km-card-actions .km-card-iconbtn:hover:not(:disabled) { color:var(--km-red); background:color-mix(in srgb,var(--km-red) 18%, var(--km-panel)); border-color:var(--km-red); }
    .km-done-tools { display:inline-flex; align-items:center; gap:2px; flex:none; }
    .km-done-range { display:inline-flex; align-items:center; border:1px solid var(--km-border-strong); border-radius:6px; overflow:visible; background:var(--km-panel); }
    .km-done-range .km-iconbtn { width:19px; height:20px; border-radius:0; }
    .km-done-range .km-iconbtn:first-child { border-radius:5px 0 0 5px; }
    .km-done-range .km-iconbtn:last-child { border-radius:0 5px 5px 0; }
    .km-done-range .km-iconbtn:only-child { border-radius:5px; }
    .km-done-range .km-iconbtn + .km-iconbtn { box-shadow:inset 1px 0 0 var(--km-border-strong); }
    .km-lane-tools { display:inline-flex; align-items:center; flex:none; }
    .km-iconbtn { position:relative; display:inline-flex; align-items:center; justify-content:center; width:20px; height:20px; padding:0; border:0; border-radius:5px; background:transparent; color:var(--km-muted); font:inherit; cursor:pointer; flex:none; }
    .km-iconbtn svg { display:block; }
    .km-iconbtn:hover:not(:disabled) { background:var(--km-hover); color:var(--km-ink); }
    .km-iconbtn[aria-pressed="true"] { background:color-mix(in srgb,var(--km-teal) 16%, transparent); color:var(--km-teal); }
    .km-iconbtn:disabled { opacity:.5; cursor:default; }
    .km-iconbtn-danger:hover:not(:disabled) { color:var(--km-red); background:color-mix(in srgb,var(--km-red) 12%, transparent); }
    .km-iconbtn[data-tooltip]::after { content:attr(data-tooltip); position:absolute; top:calc(100% + 5px); right:0; padding:4px 7px; border-radius:5px; background:var(--km-ink); color:var(--km-paper); font-size:10.5px; line-height:1.35; white-space:nowrap; opacity:0; pointer-events:none; z-index:40; box-shadow:0 4px 12px rgba(0,0,0,.22); }
    .km-iconbtn[data-tooltip]:hover::after, .km-iconbtn[data-tooltip]:focus-visible::after { opacity:1; }
    .km-iconbadge { position:absolute; top:-4px; right:-4px; min-width:12px; height:12px; padding:0 3px; border-radius:999px; background:var(--km-red); color:#fff; font-size:8px; line-height:12px; font-weight:700; text-align:center; font-variant-numeric:tabular-nums; }
    .km-done-hidden-note { margin:0 0 4px; font-size:11px; color:var(--km-muted); }
    .km-quick-reject { display:flex; gap:6px; margin-top:8px; align-items:center; }
    .km-quick-note { flex:1; min-width:0; font-size:12px; padding:4px 8px; border-radius:999px; }
    .km-chip { display:inline-flex; align-items:center; border:1px solid transparent; padding:1px 7px; border-radius:999px; white-space:nowrap; background:var(--km-inset); color:var(--km-muted); }
    .km-chip-icon { flex:none; margin-right:4px; }
    .km-chip.km-red { color:var(--km-red); background:color-mix(in srgb,var(--km-red) 12%,transparent); }
    .km-chip.km-teal { color:var(--km-teal); background:color-mix(in srgb,var(--km-teal) 12%,transparent); }
    .km-chip.km-gold { color:var(--km-gold); background:color-mix(in srgb,var(--km-gold) 13%,transparent); }
    .km-chip.km-state-running { color:var(--km-state-running); background:color-mix(in srgb,var(--km-state-running) 16%,transparent); border-color:color-mix(in srgb,var(--km-state-running) 42%,transparent); font-weight:600; }
    .km-chip.km-state-waiting { color:var(--km-state-waiting); background:color-mix(in srgb,var(--km-state-waiting) 16%,transparent); border-color:color-mix(in srgb,var(--km-state-waiting) 42%,transparent); font-weight:600; }
    .km-chip.km-state-blocked { color:var(--km-state-blocked); background:color-mix(in srgb,var(--km-state-blocked) 16%,transparent); border-color:color-mix(in srgb,var(--km-state-blocked) 42%,transparent); font-weight:600; }
    .km-chip.km-state-queued { font-weight:600; }
    .km-chip.km-ok { color:var(--km-p3); background:color-mix(in srgb,var(--km-p3) 13%,transparent); }
    .km-chip.km-prio-P0 { color:var(--km-p0); background:color-mix(in srgb,var(--km-p0) 14%,transparent); border-color:color-mix(in srgb,var(--km-p0) 40%,transparent); font-weight:600; }
    .km-chip.km-prio-P1 { color:var(--km-p1); background:color-mix(in srgb,var(--km-p1) 15%,transparent); border-color:color-mix(in srgb,var(--km-p1) 40%,transparent); font-weight:600; }
    .km-chip.km-prio-P2 { color:var(--km-p2); background:color-mix(in srgb,var(--km-p2) 13%,transparent); border-color:color-mix(in srgb,var(--km-p2) 38%,transparent); font-weight:600; }
    .km-chip.km-prio-P3 { color:var(--km-p3); background:color-mix(in srgb,var(--km-p3) 14%,transparent); border-color:color-mix(in srgb,var(--km-p3) 38%,transparent); font-weight:600; }
    .km-prio-text.km-prio-P0 { color:var(--km-p0); font-weight:600; }
    .km-prio-text.km-prio-P1 { color:var(--km-p1); font-weight:600; }
    .km-prio-text.km-prio-P2 { color:var(--km-p2); font-weight:600; }
    .km-prio-text.km-prio-P3 { color:var(--km-p3); font-weight:600; }
    .km-empty { border:1px dashed var(--km-border); border-radius:8px; padding:14px; color:var(--km-muted); font-size:12px; }
    .km-shelf { margin-top:14px; border-top:1px solid var(--km-rule); padding-top:8px; display:flex; flex-wrap:wrap; gap:8px 14px; align-items:center; font-size:11px; color:var(--km-muted); }
    .km-other { margin-top:14px; }
    .km-other h2, .km-pane-title { font-size:16px; margin:0 0 8px; font-weight:600; }
    .km-pane { max-width:1120px; }
    .km-list { list-style:none; margin:0; padding:0; }
    .km-row { display:flex; flex-wrap:wrap; gap:8px 14px; align-items:baseline; padding:9px 5px; border-bottom:1px solid var(--km-rule); border-radius:6px; cursor:pointer; }
    .km-row:hover { background:var(--km-hover); }
    .km-row-title { font-weight:400; flex:1 1 240px; }
    .km-row small { font-size:11px; color:var(--km-muted); }
    .km-pager { display:flex; gap:10px; align-items:center; margin-top:12px; font-size:12px; }
    .km-btn { border:1px solid var(--km-border); background:var(--km-panel); color:inherit; padding:5px 10px; border-radius:7px; font:inherit; font-size:12px; cursor:pointer; }
    .km-btn:hover:not(:disabled) { background:var(--km-hover); }
    .km-btn:disabled { opacity:.45; cursor:not-allowed; }
    .km-error { border:1px solid var(--km-red); border-radius:8px; padding:12px; margin:16px 0; color:var(--km-red); }
    .km-scrim { position:fixed; inset:0; background:rgba(0,0,0,.35); z-index:1000; display:flex; justify-content:flex-end; }
    .km-drawer { flex:0 0 auto; align-self:stretch; width:100%; max-width:100%; max-height:55%; min-height:180px; display:flex; flex-direction:column; overflow:hidden; background:var(--km-paper); color:var(--km-ink); padding:10px 14px 0; margin-top:6px; border:1px solid var(--km-border-strong); border-radius:12px; box-shadow:0 -4px 18px rgba(0,0,0,.12); container:km-drawer / inline-size; }
    .km-drawer-chrome { flex:0 0 auto; }
    .km-detail-scroll { flex:1 1 auto; min-height:0; overflow-y:auto; overscroll-behavior:contain; padding:0 0 14px; scrollbar-width:thin; scrollbar-color:var(--km-border-strong) transparent; }
    .km-detail-scroll::-webkit-scrollbar { width:10px; }
    .km-detail-scroll::-webkit-scrollbar-thumb { background:var(--km-border-strong); border-radius:999px; border:2px solid var(--km-paper); }
    .km-detail-scroll::-webkit-scrollbar-track { background:transparent; }
    .km-drawer h2 { margin:0; font-size:17px; line-height:1.3; font-weight:400; overflow-wrap:anywhere; }
    .km-drawer h3 { font-size:11px; color:var(--km-muted); letter-spacing:.04em; text-transform:uppercase; border-bottom:1px solid var(--km-rule); padding-bottom:4px; margin:0 0 6px; }
    .km-drawer small { color:var(--km-faint); }
    .km-drawer p { white-space:pre-wrap; line-height:1.5; margin:4px 0; }
    .km-drawer-head { display:flex; align-items:flex-start; gap:10px; flex-wrap:wrap; margin-bottom:8px; }
    .km-drawer-titlewrap { flex:1 1 260px; min-width:0; display:flex; flex-direction:column; gap:6px; }
    .km-drawer-titlebar { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
    .km-drawer-titlebar .km-swatch { margin-top:0; width:10px; height:10px; min-width:10px; min-height:10px; }
    .km-drawer-sub { font-size:11px; color:var(--km-faint); font-variant-numeric:tabular-nums; }
    .km-drawer-top { display:flex; align-items:center; gap:6px; flex:0 0 auto; max-width:100%; flex-wrap:wrap; margin:0; }
    .km-drawer-top > .km-btn { flex:0 0 auto; white-space:nowrap; }
    .km-drawer, .km-drawer * { min-width:0; }
    .km-drawer p, .km-drawer li, .km-drawer h2, .km-drawer h3, .km-drawer small, .km-drawer span, .km-drawer a { overflow-wrap:anywhere; word-break:break-word; }
    .km-drawer ul { max-width:100%; padding-left:18px; margin:4px 0; }
    .km-drawer textarea, .km-drawer input, .km-drawer select { max-width:100%; }
    .km-status-pill { font-weight:600; }
    .km-status-pill[data-status-pill="backlog"], .km-status-pill[data-status-pill="canceled"], .km-status-pill[data-status-pill="archived"] { background:rgba(128,128,128,.16); color:var(--km-muted); }
    .km-status-pill[data-status-pill="todo"] { color:var(--km-p2); background:color-mix(in srgb,var(--km-p2) 14%,transparent); }
    .km-status-pill[data-status-pill="in_progress"] { color:var(--km-p1); background:color-mix(in srgb,var(--km-p1) 15%,transparent); }
    .km-status-pill[data-status-pill="in_review"] { color:#8e4ec6; background:rgba(142,78,198,.15); }
    .km-status-pill[data-status-pill="done"] { color:var(--km-p3); background:color-mix(in srgb,var(--km-p3) 14%,transparent); }
    .km-drawer-actions { display:flex; flex-wrap:wrap; align-items:center; gap:6px; padding:0 0 8px; border-bottom:1px solid var(--km-rule); margin-bottom:8px; }
    .km-drawer-actions .km-btn { padding:3px 10px; border-radius:999px; font-size:11.5px; }
    .km-drawer-actions .km-actions { gap:6px; }
    .km-acceptance-panel { border:0; border-bottom:1px solid var(--km-rule); border-radius:0; padding:0 0 8px; margin:0 0 8px; background:transparent; }
    .km-acceptance-panel p { margin:0 0 4px; }
    .km-btn.km-accept { background:color-mix(in srgb,var(--km-green) 14%, transparent); color:var(--km-green); border-color:color-mix(in srgb,var(--km-green) 40%, transparent); font-weight:600; border-radius:999px; }
    .km-btn.km-accept:hover:not(:disabled) { background:color-mix(in srgb,var(--km-green) 22%, transparent); }
    .km-btn.km-reject { background:transparent; color:var(--km-red); border-color:color-mix(in srgb,var(--km-red) 28%, transparent); border-radius:999px; }
    .km-btn.km-reject:hover:not(:disabled) { background:color-mix(in srgb,var(--km-red) 10%, transparent); }
    .km-cl-progress { margin-left:8px; font-size:11px; font-weight:400; letter-spacing:0; text-transform:none; color:var(--km-faint); }
    .km-cl-progress[data-tone="bad"] { color:var(--km-red); font-weight:600; }
    .km-cl-items { display:flex; flex-direction:column; list-style:none; padding:0; margin:2px 0 0; }
    .km-cl-item { display:grid; grid-template-columns:auto minmax(0,1fr); grid-template-rows:auto auto; column-gap:8px; row-gap:2px; padding:7px 2px; border:0; border-bottom:1px solid var(--km-rule); border-radius:0; background:transparent; cursor:pointer; }
    .km-cl-item:last-child { border-bottom:0; }
    .km-cl-item:hover { background:var(--km-hover); }
    .km-cl-item input { grid-row:1 / span 2; margin-top:3px; cursor:pointer; }
    .km-cl-item[data-checked="true"] .km-cl-text { color:var(--km-muted); text-decoration:line-through; }
    .km-cl-item[data-alert="true"] { border-bottom-color:color-mix(in srgb,var(--km-red) 45%, var(--km-rule)); }
    .km-cl-item[data-alert="true"] .km-cl-text { color:var(--km-red); font-weight:600; }
    .km-cl-item[data-alert="true"] .km-cl-meta { color:var(--km-red); }
    .km-cl-text { font-size:13px; line-height:1.4; word-break:break-word; }
    .km-cl-meta { grid-column:2; font-size:11px; color:var(--km-faint); display:flex; flex-wrap:wrap; gap:4px 10px; }
    .km-cl-note { color:var(--km-muted); }
    .km-actions { display:flex; flex-wrap:wrap; gap:6px; }
    .km-detail-meta { display:flex; flex-wrap:wrap; gap:6px 12px; font-size:12px; color:var(--km-muted); }
    .km-toast { position:fixed; pointer-events:none; left:50%; bottom:22px; transform:translateX(-50%); background:var(--dsw-alias-bg-overlay,var(--km-ink)); color:var(--dsw-alias-label-primary,var(--km-paper)); border:1px solid var(--km-border); border-radius:8px; padding:8px 14px; z-index:1200; max-width:min(620px,90vw); font-size:12.5px; }
    .km-loading { padding:42px 8px; font-size:13px; color:var(--km-muted); }
    .km-inline { display:inline-block; margin-left:4px; font-size:12px; }
    :focus-visible { outline:2px solid var(--km-teal); outline-offset:2px; }
    .km-root.km-embedded { padding:12px 14px 30px; min-height:0; }
    .km-root.km-embedded .km-title { font-size:20px; }
    .km-root.km-embedded .km-head { margin-bottom:8px; padding-bottom:8px; }
    .km-root.km-embedded .km-sub { display:none; }
    .km-root.km-embedded .km-board { grid-template-columns:repeat(2,minmax(170px,1fr)); }
    .km-mark { display:block; flex:none; }
    .km-header-entry { display:inline-flex; align-items:center; gap:5px; border:1px solid var(--dsw-alias-border-l1,#80808033); background:transparent; color:inherit; font:inherit; padding:4px 8px; cursor:pointer; border-radius:7px; }
    .km-header-entry:hover { background:var(--dsw-bg-hover,#80808018); }
    .km-float { position:fixed; right:18px; bottom:18px; z-index:900; color:var(--dsw-alias-label-primary,CanvasText); font-family:inherit; --km-panel:var(--dsw-alias-bg-layer-1,Canvas); --km-border:var(--dsw-alias-border-l1,#80808033); }
    .km-float-btn { display:grid; place-items:center; width:40px; height:40px; border-radius:13px; border:1px solid #ffffff38; background:#365ced; color:#fff; cursor:pointer; box-shadow:0 3px 10px #20388a33; }
    .km-float-btn:hover { background:#2848cb; }
    .km-float-card { position:absolute; right:0; bottom:50px; width:240px; background:var(--dsw-alias-bg-overlay,var(--km-panel)); border:1px solid var(--km-border); border-radius:10px; padding:10px 12px; box-shadow:0 8px 24px rgba(0,0,0,.18); }
    .km-float-card h3 { margin:0 0 6px; font-size:14px; font-weight:600; }
    .km-float-card p { margin:3px 0; font-size:11px; color:var(--km-muted); }
    .km-head-actions { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
    .km-btn.km-btn-primary { background:var(--km-teal); border-color:var(--km-teal); color:#fff; }
    .km-btn.km-btn-primary:hover:not(:disabled) { background:color-mix(in srgb,var(--km-teal) 88%, #000); }
    .km-btn.km-btn-danger { color:var(--km-red); border-color:color-mix(in srgb,var(--km-red) 42%, var(--km-border)); background:color-mix(in srgb,var(--km-red) 9%, var(--km-panel)); font-weight:600; }
    .km-btn.km-btn-danger:hover:not(:disabled) { background:color-mix(in srgb,var(--km-red) 16%, var(--km-panel)); border-color:var(--km-red); }
    .km-confirm-modal { width:min(460px,100%); padding:18px 20px; }
    .km-confirm-modal h2 { margin:0 0 8px; font-size:16px; }
    .km-confirm-modal p { margin:0 0 8px; color:var(--km-muted); font-size:13px; line-height:1.6; }
    .km-ws-missing-id { display:block; word-break:break-all; color:var(--km-muted); font-size:11px; }
    .km-removed-workspace { display:flex; align-items:center; justify-content:space-between; gap:10px; padding:8px 10px; border:1px solid var(--km-border); border-radius:8px; margin-bottom:8px; background:var(--km-inset); }
    .km-removed-workspace .km-inline { display:flex; flex-wrap:wrap; align-items:center; gap:6px; min-width:0; }
    .km-removed-workspace small { color:var(--km-muted); }
    .km-colhead .km-count { margin-left:auto; }
    .km-coladd { border:0; background:transparent; color:var(--km-muted); font:inherit; font-size:17px; line-height:1; padding:0 3px 1px; border-radius:4px; cursor:pointer; }
    .km-coladd:hover { background:var(--km-hover); color:var(--km-ink); }
    .km-modal-scrim { align-items:flex-start; justify-content:center; padding:36px 20px; overflow:auto; }
    .km-modal { width:min(820px,100%); background:var(--km-paper); color:var(--km-ink); border:1px solid var(--km-border); border-radius:14px; padding:20px 24px 22px; box-shadow:0 22px 70px rgba(0,0,0,.25); }
    .km-modal h2 { margin:2px 0 12px; font-size:20px; line-height:1.25; }
    .km-form-grid { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1fr); gap:12px 16px; }
    .km-field { display:flex; flex-direction:column; gap:4px; font-size:12px; color:var(--km-muted); }
    .km-field-wide { grid-column:1/-1; }
    .km-field input, .km-field select, .km-field textarea { width:100%; font:inherit; color:var(--km-ink); background:var(--km-panel); border:1px solid var(--km-border); border-radius:7px; padding:6px 8px; color-scheme:light dark; }
    .km-field textarea { resize:vertical; min-height:62px; }
    .km-field input:focus, .km-field select:focus, .km-field textarea:focus { border-color:var(--km-teal); outline:2px solid color-mix(in srgb,var(--km-teal) 35%, transparent); outline-offset:1px; }
    .km-composer { position:fixed; inset:0; margin:auto; padding:0; width:min(1056px,100vw - 40px); max-width:none; max-height:calc(100dvh - 40px); overflow:hidden; box-shadow:0 18px 70px #08112536; }
    .km-composer::backdrop { background:rgba(17,24,39,.36); }
    .km-composer form { display:flex; flex-direction:column; max-height:calc(100dvh - 42px); margin:0; }
    .km-composer-top,.km-composer-foot { display:flex; align-items:center; flex:none; gap:10px; padding:13px 20px; }
    .km-composer-top { border-bottom:1px solid var(--km-rule); }
    .km-composer-top h2 { margin:0; font-size:16px; font-weight:650; }
    .km-composer-top small { color:var(--km-muted); font-size:12px; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
    .km-app-tile { display:grid; place-items:center; width:31px; height:31px; border-radius:9px; color:white; background:#365ced; flex:none; }
    .km-composer-close { display:grid; place-items:center; padding:7px; color:var(--km-muted); background:transparent; border:0; border-radius:7px; cursor:pointer; margin-left:auto; }
    .km-composer-close:hover { background:var(--km-hover); color:var(--km-ink); }
    .km-composer-body { min-height:0; display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1.08fr); gap:20px; padding:18px 20px; overflow-y:auto; overscroll-behavior:contain; scrollbar-width:thin; }
    .km-composer-options,.km-composer-notes { display:flex; flex-direction:column; min-width:0; gap:12px; }
    .km-composer-options { padding-right:20px; border-right:1px solid var(--km-rule); }
    .km-composer-pair { display:grid; gap:12px; grid-template-columns:repeat(2,minmax(0,1fr)); }
    .km-composer .km-field { min-width:0; color:var(--km-ink); font-weight:550; gap:5px; }
    .km-composer .km-field :is(input,textarea,select) { font-size:13px; font-weight:400; min-width:0; line-height:1.5; color-scheme:inherit; }
    .km-composer .km-field :is(input,select) { height:34px; }
    .km-composer .km-field :is(input,textarea)::placeholder { color:var(--km-faint); }
    .km-root .km-composer .km-field :is(input,textarea,select):focus-visible { outline:3px solid color-mix(in srgb,var(--km-teal) 15%,transparent); outline-offset:0; }
    .km-composer .km-actions .km-btn[aria-pressed=true] { color:var(--km-teal); border-color:currentColor; }
    .km-composer .km-field label { display:grid; min-width:0; gap:5px; grid-template-columns:minmax(0,1fr); }
    .km-composer .km-field label.km-toggle { display:flex; align-items:center; gap:5px; color:var(--km-ink); font-weight:400; }
    .km-composer .km-field input[type="checkbox"] { width:auto; height:auto; padding:0; margin:0; accent-color:var(--km-teal); }
    .km-composer .km-field .km-btn { text-align:left; white-space:normal; overflow-wrap:anywhere; }
    .km-composer-notes .km-field { flex:1; }
    .km-composer-notes textarea { flex:1; min-height:78px; padding:9px 11px; line-height:1.65; }
    .km-composer-notes .km-field:nth-child(-n+2) { flex:1.35; }
    .km-composer .km-field small { color:var(--km-muted); font-weight:400; font-size:11px; }
    .km-composer em,.km-composer [role=alert] { color:var(--km-red); font-style:normal; }
    .km-mode-picker { display:flex; gap:3px; background:var(--km-inset); border-radius:9px; padding:3px; }
    .km-mode-picker button { flex:1; padding:7px 2px; color:var(--km-muted); background:none; border:1px solid transparent; border-radius:7px; cursor:pointer; font:inherit; }
    .km-mode-picker button[aria-pressed=true] { color:var(--km-teal); background:var(--km-panel); border-color:var(--km-border); box-shadow:0 1px 3px #0000000d; }
    .km-mode-picker button:hover { color:var(--km-ink); }
    .km-composer-foot { border-top:1px solid var(--km-rule); font-size:12px; color:var(--km-muted); }
    .km-composer-foot .km-btn { padding:7px 16px; font-size:13px; color:var(--km-ink); }
    .km-composer-foot .km-btn-primary { color:white; }
    .km-composer-hint { margin-right:auto; min-width:0; overflow-wrap:anywhere; }
    @media (max-width:780px) {
      .km-composer { width:calc(100vw - 16px); max-height:calc(100dvh - 16px); }
      .km-composer form { max-height:calc(100dvh - 18px); }
      .km-composer-body { grid-template-columns:minmax(0,1fr); padding:14px; gap:14px; }
      .km-composer-options { padding:0; border:0; }
      .km-composer-top,.km-composer-foot { padding:10px 14px; gap:8px; }
      .km-composer-foot { flex-wrap:wrap; justify-content:flex-end; }
      .km-composer-hint { flex:1 0 100%; font-size:11px; }
      .km-composer-hint:empty { display:none; }
      .km-composer-notes .km-field { flex:auto; }
    }
    @media (max-width:360px) { .km-composer-pair { grid-template-columns:minmax(0,1fr); } }
    .km-transfer textarea.km-select { width:100%; min-height:80px; margin-top:8px; }
    .km-transfer .km-import-preview { margin-top:10px; border:1px solid var(--km-border); border-radius:8px; padding:10px; background:var(--km-inset); font-size:12px; white-space:pre-wrap; }
    .km-transfer .km-import-preview.km-red { color:var(--km-red); }
    .km-import-workspaces { margin-top:10px; border:1px solid color-mix(in srgb,var(--km-red) 35%,var(--km-border)); border-radius:8px; padding:10px; background:var(--km-inset); display:flex; flex-direction:column; gap:8px; font-size:12px; }
    .km-import-workspace { display:flex; flex-direction:column; gap:6px; padding-top:8px; border-top:1px dashed var(--km-border); }
    .km-import-workspace:first-of-type { border-top:0; padding-top:0; }
    .km-import-workspace-row { display:flex; flex-wrap:wrap; gap:6px; align-items:center; }
    .km-import-workspace-row > select, .km-import-workspace-row > input { flex:1 1 140px; min-width:0; }
    .km-ws-missing-actions { display:flex; flex-direction:column; gap:8px; border:1px dashed color-mix(in srgb,var(--km-red) 35%,var(--km-border)); border-radius:8px; padding:8px; background:var(--km-inset); }
    .km-ws-missing-row { display:flex; flex-wrap:wrap; gap:6px; align-items:center; }
    .km-ws-missing-row > select, .km-ws-missing-row > input { flex:1 1 140px; min-width:0; }
    .km-link { border:0; background:transparent; color:var(--km-teal); font:inherit; padding:0; cursor:pointer; text-decoration:underline; text-underline-offset:2px; overflow-wrap:anywhere; }
    .km-chip.km-session-link { border:1px solid color-mix(in srgb,var(--km-teal) 35%,transparent); background:color-mix(in srgb,var(--km-teal) 10%,transparent); color:var(--km-teal); cursor:pointer; font:inherit; font-size:11px; line-height:1.35; }
    .km-chip.km-session-link:hover { background:color-mix(in srgb,var(--km-teal) 20%,transparent); }
    .km-btn.km-action-primary { font-weight:600; background:#365bdb; border-color:#365bdb; }
    .km-btn.km-action-primary:hover:not(:disabled) { background:#2848bc; }
    .km-field select[multiple] { min-height:96px; }
    .km-root[data-theme="light"] { color-scheme:light; --km-paper:#fff; --km-panel:#fff; --km-ink:#1f2328; --km-muted:#59636e; --km-border:#d7dce2; }
    .km-root[data-theme="dark"] { color-scheme:dark; --km-paper:#17181b; --km-panel:#23252b; --km-ink:#e6e8eb; --km-muted:#abb1bd; --km-border:#3b3d45; }
    .km-detail-body { display:grid; grid-template-columns:minmax(0,1.35fr) minmax(260px,.82fr); gap:14px 18px; align-items:start; }
    .km-detail-main, .km-detail-side { min-width:0; display:flex; flex-direction:column; gap:0; }
    .km-detail-main section[data-section] { background:transparent; border:0; border-radius:0; padding:12px 2px 14px; border-bottom:1px solid var(--km-border-strong); }
    .km-detail-main section[data-section]:last-child { border-bottom:0; }
    .km-detail-main h3 { color:var(--km-muted); font-size:12px; letter-spacing:.04em; text-transform:uppercase; font-weight:600; border-bottom:0; padding-bottom:0; margin:0 0 8px; }
    .km-detail-side { background:var(--km-inset); border:1px solid var(--km-border-strong); border-radius:10px; padding:4px 12px 8px; }
    .km-detail-side section[data-section] { background:transparent; border:0; border-radius:0; padding:10px 0; border-bottom:1px solid var(--km-border); }
    .km-detail-side section[data-section]:last-child { border-bottom:0; }
    .km-detail-body section[data-section="acceptance"] h3 { display:flex; align-items:baseline; flex-wrap:wrap; gap:4px; }
    .km-desc { margin:0; font-size:13px; line-height:1.55; white-space:pre-wrap; }
    .km-prompt { margin:0; padding:10px 12px; font:inherit; font-size:13px; line-height:1.55; white-space:pre-wrap; background:var(--km-inset); border:0; border-left:3px solid var(--km-teal); border-radius:0 8px 8px 0; color:var(--km-ink); }
    .km-detail-body [data-section="report"] { margin-top:6px; border-top:1px dashed var(--km-rule); padding-top:6px; }
    .km-comment-form { display:flex; gap:8px; align-items:flex-end; }
    .km-comment-form textarea { flex:1 1 auto; min-height:44px; }
    @container km-drawer (max-width: 760px) {
      .km-detail-body { grid-template-columns:minmax(0,1fr); }
    }
    @container km-drawer (max-width: 520px) {
      .km-drawer-top { width:100%; justify-content:flex-end; }
      .km-comment-form { flex-direction:column; align-items:stretch; }
      .km-comment-form button { align-self:flex-end; }
    }
    @media (max-width: 860px) { .km-detail-body { grid-template-columns:minmax(0,1fr); } .km-form-grid { grid-template-columns:minmax(0,1fr); } }
    @media (max-width: 760px) { .km-root { padding:16px 12px 45px; } .km-board { grid-template-columns:repeat(5, minmax(82vw, 1fr)); scroll-snap-type:x mandatory; } .km-column { scroll-snap-align:start; } .km-tabs { gap:0 12px; } .km-tabs .km-tab { font-size:12px; } .km-drawer { padding:10px; max-height:60%; } .km-form-grid { grid-template-columns:minmax(0,1fr); } .km-scrim { padding:10px 8px; } }
    .km-root.km-embedded .km-drawer { max-height:420px; }
    @media (prefers-reduced-motion: reduce) { .km-card, .km-card:hover { transition:none; transform:none; } }
    @media (prefers-color-scheme: dark) { .km-root { --km-ink:var(--dsw-alias-label-primary,#e6e8eb); --km-paper:var(--dsw-alias-bg-base,#17181b); --km-panel:var(--dsw-alias-bg-layer-1,#23252b); --km-rule:var(--dsw-alias-border-l1,#3b3d45); --km-muted:var(--dsw-alias-label-secondary,#9aa0a6); --km-border:var(--dsw-alias-border-l1,#3b3d45); --km-border-strong:var(--dsw-alias-border-l2,#50535d); --km-inset:var(--dsw-bg-inset,rgba(128,128,128,.12)); --km-hover:var(--dsw-bg-hover,rgba(128,128,128,.18)); color-scheme:dark; --km-p0:#ff6b6f; --km-p1:#ffa63d; --km-p2:#6b9bff; --km-p3:#45c98a; --km-green:#3fb950; --km-state-running:#4ade80; --km-state-waiting:#ffa726; --km-state-blocked:#ff5c5c; } }
    /* INT-324 compact full-height board */
    .km-head { border-bottom:0; padding-bottom:0; margin-bottom:4px; align-items:center; gap:8px 12px; }
    .km-head-title { display:flex; align-items:baseline; gap:8px; min-width:0; }
    .km-head-count { font-size:11px; color:var(--km-muted); white-space:nowrap; }
    .km-kicker, .km-sub { display:none; }
    .km-title { margin:0; font-size:18px; line-height:1.25; }
    .km-tabs { margin:0; border-bottom:0; flex:0 0 auto; gap:0 12px; }
    .km-tab { padding:4px 1px 5px; font-size:12px; }
    .km-controls { display:flex; flex-wrap:wrap; align-items:center; gap:6px 14px; flex:none; border-bottom:1px solid var(--km-rule); margin-bottom:6px; padding-bottom:4px; }
    .km-toolbar { margin:0; flex:1 1 520px; min-width:0; gap:6px 8px; }
    .km-search { padding:4px 8px; font-size:12px; }
    .km-select { padding:4px 6px; font-size:12px; }
    .km-root > .km-pane { flex:1 1 auto; min-height:0; max-width:100%; overflow-y:auto; padding-right:4px; }
    .km-board { flex:1 1 auto; min-height:0; align-items:stretch; overflow-x:auto; overflow-y:hidden; padding-bottom:4px; }
    .km-column { display:flex; flex-direction:column; min-height:0; max-height:100%; overflow:hidden; }
    .km-colhead { flex:0 0 auto; }
    .km-cards { flex:1 1 auto; min-height:0; overflow-y:auto; overscroll-behavior:contain; padding-right:2px; scrollbar-width:thin; scrollbar-color:var(--km-border-strong) transparent; }
    .km-cards::-webkit-scrollbar { width:8px; }
    .km-cards::-webkit-scrollbar-thumb { background:var(--km-border-strong); border-radius:999px; }
    .km-root.km-embedded { height:auto; max-height:none; display:block; overflow:visible; }
    .km-error { overflow-y:auto; }
    .km-ws-group { display:flex; flex-direction:column; gap:6px; }
    .km-ws-group + .km-ws-group { margin-top:6px; padding-top:6px; border-top:1px dashed var(--km-border); }
    .km-grouphead { display:flex; align-items:center; gap:5px; width:100%; box-sizing:border-box; border:0; color:var(--km-muted); font:inherit; font-size:11.5px; font-weight:600; padding:3px 6px; border-radius:6px; cursor:pointer; text-align:left; position:sticky; top:0; z-index:2; user-select:none;
      background:linear-gradient(var(--km-hover),var(--km-hover)), linear-gradient(var(--km-inset),var(--km-inset)), var(--km-paper); }
    .km-grouphead:hover { color:var(--km-ink); }
    .km-groupchev { flex-shrink:0; }
    .km-grouphead[aria-expanded="true"] .km-groupchev { transform:rotate(90deg); }
    .km-groupicon { display:inline-flex; align-items:center; justify-content:center; opacity:.8; line-height:1; }
    .km-groupname { flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .km-groupcount { font-size:10px; font-weight:500; padding:0.5px 5px; border-radius:10px; background:var(--km-inset); color:var(--km-muted); font-variant-numeric:tabular-nums; }
    .km-groupitems { display:flex; flex-direction:column; gap:8px; }
    .km-groupitems .km-card { margin:0; }
    .km-list-group-title { display:flex; align-items:center; gap:6px; font-size:12px; font-weight:600; color:var(--km-muted); margin:12px 0 4px; }
    .km-root { container:km-page / inline-size; }
    .km-root :is(button,select,input,textarea,summary):focus-visible { outline:2px solid var(--km-teal); outline-offset:2px; }
    .km-root .km-select { max-width:100%; }
    .km-toolbar select { min-width:0; max-width:min(240px,100%); }
    .km-tabs { max-width:100%; flex-wrap:nowrap; overflow-x:auto; scrollbar-width:thin; }
    .km-tabs .km-tab { white-space:nowrap; padding-inline:3px; }
    .km-tab[aria-selected="true"] { color:var(--km-teal); }
    .km-groupbar { display:flex; flex-wrap:wrap; align-items:center; gap:6px; font-size:12px; margin-bottom:6px; color:var(--km-muted); }
    .km-groupbar .km-btn { color:var(--km-ink); }
    .km-groupbar label { display:inline-flex; align-items:center; gap:6px; }
    .km-groupbar label[data-auto=true] .km-select { color:var(--km-teal); border-color:currentColor; }
    .km-groupbar .km-batch { display:inline-flex; align-items:center; gap:6px; }
    .km-column { border-top:2px solid var(--lane,#9299a6); }
    .km-progress-stack { min-width:0; min-height:0; display:grid; grid-template-rows:repeat(2,minmax(0,1fr)); gap:10px; scroll-snap-align:start; }
    .km-progress-stack[data-empty=true] { grid-template-rows:minmax(0,1fr) auto; }
    .km-blocked-lane { display:flex; flex-direction:column; min-height:0; min-width:0; overflow:hidden; padding:8px; border-radius:10px; border:1px solid var(--km-rule); border-top:2px solid var(--km-p0); background:color-mix(in srgb,var(--km-p0) 5%,var(--km-paper)); }
    .km-blocked-lane .km-colhead h2::before { background:var(--km-p0); }
    .km-blocked-lane.km-drop { outline:2px dashed var(--km-p0); outline-offset:-3px; }
    .km-progress-stack[data-empty=true] .km-blocked-lane .km-colhead { margin:0; }
    .km-blocked-lane .km-card { background:var(--km-panel); }
    .km-blocked-lane .km-card:hover { border-color:var(--km-border-strong); }
    .km-blocked-lane .km-grouphead { background:var(--km-paper); }
    .km-block-note { display:flex; flex-wrap:wrap; align-items:center; gap:4px 8px; margin-top:6px; color:var(--km-muted); font-size:11.5px; }
    .km-block-note span { min-width:0; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; flex:1; }
    .km-block-note .km-btn { padding:2px 7px; font-size:11px; }
    .km-root .km-board.km-blocked-only { grid-template-columns:minmax(0,1fr); }
    .km-blocked-only :is(.km-cards,.km-groupitems) { display:grid; grid-template-columns:repeat(auto-fill,minmax(min(100%,270px),1fr)); align-items:start; align-content:start; gap:8px; }
    .km-blocked-only .km-ws-group { grid-column:1/-1; }
    .km-blocked-only .km-card { margin:0; }
    .km-root [data-status="todo"] { --lane:var(--km-p2); }
    .km-root [data-status="in_progress"] { --lane:var(--km-p1); }
    .km-root [data-status="in_review"] { --lane:#9b69dd; }
    .km-root [data-status="done"] { --lane:var(--km-p3); }
    .km-colhead .km-count { background:var(--km-panel); padding:1px 6px; border-radius:5px; }
    .km-root > .km-pane { padding:10px 5px 24px 2px; overscroll-behavior:contain; overflow-wrap:anywhere; }
    .km-viewhead,.km-between { display:flex; flex-wrap:wrap; gap:8px 14px; align-items:center; justify-content:space-between; }
    .km-viewhead { margin-bottom:16px; }
    .km-viewhead h2,.km-section-title { margin:0; }
    .km-section-title { font-size:13px; font-weight:600; }
    .km-caption,.km-pane small { font-size:12px; color:var(--km-muted); font-variant-numeric:tabular-nums; }
    .km-plain { background:none; color:inherit; border:0; padding:0; font:inherit; text-align:left; cursor:pointer; min-width:0; overflow-wrap:anywhere; }
    .km-plain:hover { color:var(--km-teal); }
    .km-filters { display:flex; flex-wrap:wrap; gap:4px; }
    .km-filters button { border:0; color:var(--km-muted); padding:5px 10px; }
    .km-filters [aria-pressed=true] { color:var(--km-teal); background:color-mix(in srgb,var(--km-teal) 10%,transparent); font-weight:600; }
    .km-task-state { font-size:12px; white-space:nowrap; }
    .km-task-state::before,.km-key::before { content:""; display:inline-block; width:7px; height:7px; margin-right:6px; border-radius:50%; background:var(--lane,#939baa); vertical-align:1px; }
    .km-table-line { display:grid; grid-template-columns:minmax(160px,1fr) 90px 70px 84px 105px 104px; align-items:center; gap:10px; padding:10px; border-radius:0; }
    .km-table-head { background:var(--km-panel); color:var(--km-muted); font-size:12px; position:sticky; top:-10px; box-shadow:0 1px var(--km-rule); z-index:1; }
    .km-table-line .km-row-title { min-width:0; overflow-wrap:anywhere; }
    .km-table-line .km-prio-text { font-size:12px; }
    .km-grid { list-style:none; margin:0; padding:0; display:grid; gap:12px; grid-template-columns:repeat(auto-fill,minmax(min(320px,100%),1fr)); }
    .km-box,.km-root .km-project { background:var(--km-panel); border:1px solid var(--km-border); border-radius:12px; padding:16px; min-width:0; }
    .km-root .km-project { display:flex; flex-flow:column nowrap; align-items:stretch; cursor:default; gap:12px; }
    .km-project > * { min-width:0; max-width:100%; }
    .km-project .km-actions { margin-top:auto; }
    .km-project-title { font-size:15px; font-weight:600; }
    .km-project small { display:block; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
    .km-meter { display:flex; gap:2px; height:6px; border-radius:4px; overflow:hidden; background:var(--km-inset); }
    .km-meter span { background:var(--lane,#9da6b6); }
    .km-project .km-counts { display:flex; gap:8px 14px; flex-wrap:wrap; }
    .km-inbox-group { margin:0 0 22px; }
    .km-inbox-group h3 { padding:8px 10px; background:var(--km-inset); border-radius:6px; }
    .km-inbox-line { display:grid; grid-template-columns:auto minmax(0,1fr) auto; gap:12px; align-items:center; width:100%; padding:13px 10px; border-bottom:1px solid var(--km-rule); }
    .km-inbox-line small,.km-event-body small { display:block; margin-top:4px; }
    .km-inbox-line:hover,.km-branch:hover,.km-event-body:hover { background:var(--km-inset); }
    .km-tree,.km-tree ul { margin:0; list-style:none; padding:0; }
    .km-tree ul { margin-left:13px; padding-left:18px; border-left:1px solid var(--km-border-strong); }
    .km-tree ul > li { position:relative; }
    .km-tree ul > li::before { content:""; position:absolute; left:-18px; width:16px; top:18px; border-top:1px solid var(--km-border-strong); }
    .km-branch { display:flex; align-items:center; flex-wrap:wrap; gap:5px 8px; min-height:38px; padding:5px 2px; border-radius:6px; }
    .km-branch > .km-plain { flex:1 1 115px; }
    .km-disclosure { width:22px; height:22px; padding:0; font-size:12px; border-radius:5px; }
    .km-leaf { font-size:12px; min-height:34px; color:var(--km-muted); padding:8px 4px; }
    .km-timeline { max-width:1050px; margin:0 auto; }
    .km-day { font-size:13px; margin:20px 0 5px; display:flex; gap:10px; align-items:center; }
    .km-day::after { content:""; height:1px; background:var(--km-rule); flex:1; }
    .km-event { display:grid; grid-template-columns:56px 28px minmax(0,1fr); align-items:start; }
    .km-event time { margin-top:12px; font-variant-numeric:tabular-nums; color:var(--km-muted); font-size:12px; }
    .km-rail { align-self:stretch; position:relative; }
    .km-rail::before { content:""; position:absolute; inset:0 auto 0 7px; border-left:1px solid var(--km-border-strong); }
    .km-event:first-child .km-rail::before { top:21px; }
    .km-event:last-child .km-rail::before { bottom:calc(100% - 21px); }
    .km-rail::after { content:""; position:absolute; top:16px; left:3px; width:9px; height:9px; border-radius:50%; background:var(--event); box-shadow:0 0 0 3px var(--km-paper); }
    .km-event-body { padding:10px 12px; border-radius:8px; line-height:1.65; }
    .km-event-body strong { color:var(--event); font-weight:600; margin-right:10px; font-size:12px; }
    .km-event-body small { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .km-calendar-layout { display:grid; grid-template-columns:minmax(0,1fr) minmax(250px,28%); gap:16px; align-items:start; }
    .km-month { display:grid; grid-template-columns:repeat(7,minmax(0,1fr)); gap:1px; background:var(--km-rule); border:1px solid var(--km-rule); border-radius:10px; overflow:hidden; }
    .km-month > span { background:var(--km-paper); font-size:12px; padding:8px 0; text-align:center; color:var(--km-muted); }
    .km-date { display:flex; flex-direction:column; gap:4px; background:var(--km-panel); padding:7px; min-height:clamp(72px,10vh,115px); font-variant-numeric:tabular-nums; }
    .km-date:hover,.km-date[data-outside=true] { background:linear-gradient(var(--km-inset),var(--km-inset)), var(--km-paper); }
    .km-date[data-outside=true] { color:var(--km-muted); }
    .km-date[aria-pressed=true] { box-shadow:inset 0 0 0 2px var(--km-teal); }
    .km-date b { display:grid; place-items:center; width:22px; height:22px; border-radius:100%; font-weight:500; }
    .km-date[aria-current=date] b { background:var(--km-teal); color:white; }
    .km-entry { background:color-mix(in srgb,var(--lane) 12%,var(--km-panel)); border-left:3px solid var(--lane); padding:2px 5px; max-width:100%; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; font-size:11px; border-radius:3px; }
    .km-agenda h3 { margin:0 0 10px; font-size:14px; }
    .km-agenda button { width:100%; display:block; padding:9px 0; border-bottom:1px solid var(--km-rule); }
    .km-agenda .km-key { display:block; }
    .km-agenda details { margin-top:16px; }
    .km-pane summary { cursor:pointer; }
    .km-output { display:flex; flex-direction:column; gap:10px; }
    .km-output .km-plain { flex:1; }
    .km-output p { margin:5px 0 0; color:var(--km-muted); font-size:12px; display:-webkit-box; -webkit-line-clamp:3; -webkit-box-orient:vertical; overflow:hidden; }
    .km-output footer { padding-top:10px; border-top:1px solid var(--km-rule); }
    .km-maint-layout { display:grid; grid-template-columns:155px minmax(0,920px); gap:24px; align-items:start; }
    .km-maint-nav { position:sticky; top:0; display:flex; flex-direction:column; gap:3px; background:var(--km-paper); }
    .km-maint-nav button { padding:8px 12px; border-radius:7px; }
    .km-maint-nav button:hover { background:var(--km-hover); }
    .km-maint-sections > section { margin-bottom:16px; padding:16px; border:1px solid var(--km-border); border-radius:10px; }
    .km-maint-sections h3 { margin:0 0 12px; font-size:15px; }
    .km-maint-sections p { color:var(--km-muted); font-size:12px; }
    .km-maint-sections :is(input,textarea,pre) { min-width:0; max-width:100%; }
    .km-maint-sections pre { white-space:pre-wrap; }
    .km-trash-groups { display:flex; flex-direction:column; gap:8px; }
    .km-trash-group { border-top:1px solid var(--km-border); padding-top:8px; }
    .km-trash-group:first-child { border-top:0; padding-top:0; }
    .km-trash-group .km-grouphead { position:static; }
    .km-trash-group .km-list { margin-top:4px; }
    .km-trash-group > .km-btn { margin-top:6px; }
    .km-settings-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(280px,100%),1fr)); gap:12px 22px; margin:16px 0; }
    .km-settings-field { display:grid; grid-template-columns:104px 1fr; align-items:center; font-size:12px; }
    .km-settings-field input:not([type=checkbox]) { background:var(--km-panel); border:1px solid var(--km-border); color:inherit; padding:5px 8px; border-radius:6px; }
    .km-settings-field input[type=checkbox] { justify-self:start; }
    @container km-page (max-width:780px) {
      .km-table-line { grid-template-columns:minmax(0,1fr) 76px 44px; }
      .km-table-line > :nth-child(n+4) { display:none; }
      .km-calendar-layout { grid-template-columns:1fr; }
      .km-maint-layout { grid-template-columns:1fr; gap:12px; }
      .km-maint-nav { flex-direction:row; flex-wrap:wrap; position:static; }
      .km-maint-nav button { background:var(--km-inset); padding:5px 9px; font-size:12px; }
    }
    @container km-page (max-width:540px) {
      .km-stamp,.km-groupbar .km-inline { display:none; }
      .km-tabs { gap:0 13px; width:100%; }
      .km-search { max-width:none; flex-basis:100%; }
      .km-groupbar > span:first-child { display:none; }
      .km-groupbar select,.km-toolbar select:first-of-type { min-width:0; flex:1; }
      .km-date { align-items:center; gap:3px; padding:4px 0; min-height:49px; }
      .km-date .km-entry { height:4px; width:16px; padding:0; background:var(--lane); font-size:0; }
      .km-date small { font-size:10px; }
      .km-event { grid-template-columns:44px 16px minmax(0,1fr); }
      .km-event-body { padding:9px 6px; }
      .km-tree ul { padding-left:10px; margin-left:8px; }
      .km-tree ul > li::before { width:9px; left:-10px; }
      .km-inbox-line { gap:7px; padding-inline:0; }
      .km-inbox-line .km-task-state { display:none; }
    }
    /* Unified custom select chrome (replaces native OS dropdown styling) */
    .km-root select:not([multiple]):not([size]) {
      -webkit-appearance:none; appearance:none;
      padding-right:26px;
      background-color:var(--km-panel);
      background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 12 12'%3E%3Cpath d='M3 4.5 6 7.5 9 4.5' fill='none' stroke='%23868c98' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E");
      background-repeat:no-repeat;
      background-position:right 8px center;
      background-size:11px 11px;
      color:var(--km-ink);
      color-scheme:inherit;
      cursor:pointer;
    }
    .km-root select:not([multiple]):not([size]):hover:not(:disabled) { border-color:var(--km-border-strong); }
    .km-root select:not([multiple]):not([size]):disabled { opacity:.55; cursor:not-allowed; }
    .km-root select option { background:var(--km-panel); color:var(--km-ink); }
    `;

    // Hollow outline so DSH sidebar/button states carry their own theme color through.
    function KanbanIcon({ size = 18 }) {
      return h("svg", { className: "km-mark", width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true, focusable: false },
        h("rect", { x: 3, y: 3, width: 4.2, height: 18, rx: 1.6 }),
        h("rect", { x: 9.9, y: 3, width: 4.2, height: 11, rx: 1.6 }),
        h("rect", { x: 16.8, y: 3, width: 4.2, height: 7, rx: 1.6 }),
        h("path", { d: "m11 18 3.2 3 7-7.5", strokeWidth: 2 }));
    }
    function priorityLabel(value) { return tr(PRIORITY_LABEL[value] || value || ""); }
    function statusLabel(value) { return tr(STATUS_LABEL[value] || value); }
    function doneTimestamp(task) {
      const accepted = Number(task?.review?.acceptedAt);
      if (Number.isFinite(accepted) && accepted > 0) return accepted;
      const acceptedEntry = [...(task?.history ?? [])].reverse().find((entry) => entry?.kind === "accepted" && entry?.at !== undefined);
      if (acceptedEntry) {
        const at = typeof acceptedEntry.at === "number" ? acceptedEntry.at : Date.parse(String(acceptedEntry.at));
        if (Number.isFinite(at) && at > 0) return at;
      }
      return Number(task?.updatedAt ?? task?.createdAt ?? 0) || 0;
    }
    function fmtTime(value) { if (value === undefined || value === null) return ""; const date = new Date(Number.isFinite(Number(value)) ? Number(value) : value); return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString(); }
    function displayId(id) { return String(id || "").slice(0, 10); }
    function taskSessionIds(task) {
      const ids = [];
      const add = (id) => { if (typeof id === "string" && id.length > 0 && !ids.includes(id)) ids.push(id); };
      // A continuation can replace a deleted source session.
      add(task.executions?.at(-1)?.sessionId);
      add(task.primarySessionId);
      for (const session of task.sessions || []) add(session && session.id);
      for (const execution of [...(task.executions || [])].reverse()) add(execution && execution.sessionId);
      add(task.claimedBy);
      add(task.createdBy && task.createdBy.sessionId);
      add(task.updatedBy && task.updatedBy.sessionId);
      for (const comment of [...(task.comments || [])].reverse()) add(comment && comment.author && comment.author.sessionId);
      return ids;
    }
    async function openSessionTarget(sessionId) {
      if (typeof sessionId !== "string" || sessionId.length === 0) return false;
      try { const uiWorkspace = runtimeCtx?.get?.("uiWorkspace"); if (uiWorkspace?.openSession && await uiWorkspace.openSession(sessionId) !== false) return true; } catch { /* fall through */ }
      try { const sessions = runtimeCtx?.get?.("sessions"); if (sessions?.open && await sessions.open(sessionId) !== false) return true; } catch { /* fall through */ }
      return false;
    }

    async function requestJson(path, init) {
      const response = await fetch(path, { credentials: "same-origin", ...init });
      let body = null;
      try { body = await response.json(); } catch { /* non-JSON */ }
      if (!response.ok || !body || body.ok === false) {
        throw new Error(body && (body.message || body.error) ? (body.message || body.error) : `请求失败（${response.status}）`);
      }
      return body;
    }

    function command(op, payload = {}) {
      return requestJson("/kanban-master/api/command", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op, payload }) });
    }

    async function pickSystemDirectory() {
      const desktop = globalThis.__DSH_DIRECTORY_PICKER__;
      if (desktop && typeof desktop.pick === "function") {
        const picked = await desktop.pick();
        return typeof picked === "string" && picked.length > 0 ? picked : null;
      }
      let service;
      try { service = runtimeCtx?.get?.("uiWorkspace") || runtimeCtx?.uiWorkspace; } catch { service = undefined; }
      if (!service || typeof service.pickDirectory !== "function") {
        throw new Error("当前环境不支持系统目录选择，请手动输入路径。");
      }
      const picked = await service.pickDirectory();
      return typeof picked === "string" && picked.length > 0 ? picked : null;
    }

    function permissionText(value) {
      return ({ "read-only": "只读", "workspace-write": "工作区写入", "danger-full-access": "完全访问" }[value] || value || "");
    }
    function subagentText(value) {
      return ({ codex: "Codex", "claude-code": "Claude Code" }[value] || "");
    }
    function fmtShortTime(value) {
      if (value === undefined || value === null) return "";
      const date = new Date(Number(value));
      if (Number.isNaN(date.getTime())) return "";
      const pad = (number) => String(number).padStart(2, "0");
      return `${date.getMonth() + 1}/${date.getDate()} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
    }
    function gitChangeSummary(task) {
      const executions = Array.isArray(task.executions) ? task.executions.slice().reverse() : [];
      for (const execution of executions) {
        const evidence = execution && execution.worktree && Array.isArray(execution.worktree.evidence) ? execution.worktree.evidence : null;
        if (evidence && evidence.length > 0) {
          let files = 0, commits = 0, dirty = 0;
          for (const entry of evidence) {
            const facts = entry && entry.facts ? entry.facts : {};
            files += Number(facts.changedFiles) || 0;
            commits += Number(facts.commitsTotal) || 0;
            dirty += Number(facts.dirtyFilesTotal) || 0;
          }
          if (files === 0 && commits === 0) return { text: "未登记（可能无文件改动）", registered: false };
          const parts = [];
          if (files > 0) parts.push(`${files} 个文件`);
          if (commits > 0) parts.push(`${commits} 个提交`);
          if (dirty > 0) parts.push(`${dirty} 个未提交`);
          return { text: parts.join(" · "), registered: true };
        }
        const report = execution && execution.report;
        if (report && Array.isArray(report.changedFiles) && report.changedFiles.length > 0) {
          return { text: `${report.changedFiles.length} 个文件`, registered: true, detail: report.changedFiles.join(", ") };
        }
      }
      return { text: "未登记（可能无文件改动）", registered: false };
    }
    function tasksWithBlockers({ ledger, dependencyBlocks }) {
      const tasks = ledger?.tasks || [];
      if (!dependencyBlocks?.length) return tasks;
      // Derived from the complete ledger, before search or workspace filtering.
      const byId = new Map(dependencyBlocks.map((row) => [row.taskId, row.waiting]));
      return tasks.map((task) => byId.has(task.id) ? { ...task, waitingOn: byId.get(task.id) } : task);
    }
    function isBlocked(task) {
      return task.trashedAt == null && !["done", "archived", "canceled"].includes(task.status)
        && (task.blocked === true || !!task.waitingOn?.length);
    }
    function blockReason(task) {
      return [task.blocked && tr("手动阻塞"), task.waitingOn?.length && `${tr("等待前置")}：${task.waitingOn.map((row) => row.title).join("、")}`].filter(Boolean).join(" · ");
    }
    /** Automatic backoff waits share one visible state; the reason selects the icon and tooltip. */
    function autoWaitInfo(task) {
      if (task.status !== "in_progress" || task.blocked || task.waitingForHuman) return null;
      const last = task.executions?.at(-1);
      if (!last || last.outcome !== "failed") return null;
      if (typeof last.nextRetryAt !== "number" && !last.retryAction) return null;
      const error = String(last.errorMessage || "").trim();
      if (last.errorCategory === "network") {
        return { reason: "network", title: error ? `等待中 · 等待网络恢复：${error}` : "等待中 · 等待网络恢复" };
      }
      const category = last.errorCategory ? `（${last.errorCategory}）` : "";
      return { reason: "retry", title: `等待中 · 等待自动重试${category}${error ? `：${error}` : ""}` };
    }
    function WaitReasonIcon({ reason }) {
      const props = { className: "km-chip-icon", width: 11, height: 11, viewBox: "0 0 16 16", fill: "none", stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true, focusable: false };
      if (reason === "network") {
        return h("svg", props,
          h("circle", { cx: 8, cy: 8, r: 6 }),
          h("path", { d: "M2 8h12M8 2c2 2 2 10 0 12M8 2c-2 2-2 10 0 12" }));
      }
      return h("svg", props,
        h("circle", { cx: 8, cy: 8, r: 6 }),
        h("path", { d: "M8 4.5V8l2.5 1.5" }));
    }
    function DoneRangeIcon({ range }) {
      const props = { width: 13, height: 13, viewBox: "0 0 16 16", fill: "none", stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true, focusable: false };
      if (range === "1d") {
        return h("svg", props,
          h("circle", { cx: 8, cy: 8, r: 2.6 }),
          h("path", { d: "M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M12.6 3.4l-1.4 1.4M4.8 11.2l-1.4 1.4" }));
      }
      if (range === "7d") {
        return h("svg", props,
          h("rect", { x: 2, y: 3, width: 12, height: 11, rx: 1.5 }),
          h("path", { d: "M2 6.5h12M5 2v2.5M11 2v2.5M5 9.5h6" }));
      }
      if (range === "30d") {
        return h("svg", props,
          h("rect", { x: 2, y: 3, width: 12, height: 11, rx: 1.5 }),
          h("path", { d: "M2 6.5h12M5 2v2.5M11 2v2.5M5 9.2h.01M8 9.2h.01M11 9.2h.01M5 11.8h.01M8 11.8h.01M11 11.8h.01" }));
      }
      return h("svg", props,
        h("path", { d: "M2.5 4h11M2.5 8h11M2.5 12h7" }));
    }
    function TrashIcon({ className } = {}) {
      return h("svg", { className, width: 13, height: 13, viewBox: "0 0 16 16", fill: "none", stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true, focusable: false },
        h("path", { d: "M3 4.5h10M6 4.5V3h4v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5M6.8 7v3.5M9.2 7v3.5" }));
    }
    function ConfirmModal({ title, message, confirmLabel = "确认", cancelLabel = "取消", confirmAction, cancelAction, busy = false, onConfirm, onCancel, children }) {
      useEffect(() => {
        const onKeyDown = (event) => { if (event.key === "Escape" && !busy) onCancel(); };
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
      }, [busy, onCancel]);
      return h("div", { className: "km-scrim km-modal-scrim", onMouseDown: (event) => { if (event.target === event.currentTarget && !busy) onCancel(); } },
        h("section", { className: "km-modal km-confirm-modal", role: "dialog", "aria-modal": "true", "aria-label": title },
          h("h2", null, title),
          h("p", null, message),
          children || null,
          h("div", { className: "km-actions", style: { justifyContent: "flex-end", marginTop: "14px" } },
            h("button", { type: "button", className: "km-btn", "data-action": cancelAction || "confirm-cancel", disabled: busy, autoFocus: true, onClick: onCancel }, cancelLabel),
            h("button", { type: "button", className: "km-btn km-btn-danger", "data-action": confirmAction || "confirm-ok", disabled: busy, onClick: onConfirm }, busy ? "处理中…" : confirmLabel))));
    }
    function TaskCard({ task, onOpen, onDragStart, onOpenSession, onAccept, onReject, onUnblock, onTrash, busy }) {
      const status = task.status;
      const [rejectOpen, setRejectOpen] = useState(false);
      const [rejectNote, setRejectNote] = useState("");
      const checklist = Array.isArray(task.checklist) ? task.checklist : [];
      const checked = checklist.filter((item) => item && item.checked).length;
      const unchecked = checklist.length - checked;
      const sessionId = task.claimedBy || taskSessionIds(task)[0];
      const priorityChip = h("span", { className: `km-chip km-prio-${task.priority || "P3"}`, key: "priority", "data-priority-chip": task.priority || "" }, priorityLabel(task.priority));
      const blocked = isBlocked(task);
      const reason = blocked ? blockReason(task) : "";
      const lastRun = task.executions?.at(-1);
      const blockedChip = blocked ? h("span", { className: "km-chip km-state-blocked", key: "blocked", "data-state-chip": "blocked", title: reason }, "阻塞中") : null;
      const waitingChip = task.waitingForHuman && status !== "done" ? h("span", { className: "km-chip km-state-waiting", key: "wait", "data-state-chip": "waiting", "data-wait-reason": "human", title: task.waitingReason || "等待人工处理" }, "待人工") : null;
      const checklistChip = checklist.length > 0 && (status === "backlog" || status === "todo" || status === "in_progress") ? h("span", { className: "km-chip km-teal", key: "check" }, `☑ ${checked}/${checklist.length}`) : null;
      const sessionLabel = task.claimedBy || task.executions?.at(-1)?.sessionId ? "执行" : "来源";
      const sessionChip = sessionId ? h("button", { type: "button", className: "km-chip km-session-link", key: "session-link", title: `打开${sessionLabel}会话 ${sessionId}`, "aria-label": `打开任务关联会话 ${displayId(sessionId)}`, onClick: (event) => { event.stopPropagation(); if (onOpenSession) onOpenSession(sessionId); } }, `${sessionLabel}: ${displayId(sessionId)}`) : null;
      const waitInfo = autoWaitInfo(task);
      const autoWaitChip = waitInfo ? h("span", { key: "wait-auto", className: "km-chip km-state-waiting", "data-state-chip": "waiting", "data-wait-reason": waitInfo.reason, title: waitInfo.title, "aria-label": waitInfo.title }, h(WaitReasonIcon, { reason: waitInfo.reason }), "等待中") : null;
      const queuedChip = lastRun?.outcome === "queued" ? h("span", { key: "queued", className: "km-chip km-teal km-state-queued", "data-state-chip": "queued" }, "排队中") : null;
      const runningChip = status === "in_progress" && !blocked && !task.waitingForHuman && lastRun?.outcome !== "queued"
        && !["failed", "canceled", "interrupted"].includes(String(lastRun?.outcome))
        ? h("span", { key: "running", className: "km-chip km-state-running", "data-state-chip": "running" }, "进行中") : null;
      const timeNode = h("span", { className: "km-card-time", key: "time", title: `更新时间 ${fmtTime(task.updatedAt)}` }, fmtShortTime(task.updatedAt));
      const reviewMode = status === "in_review" || status === "done";
      const chips = reviewMode
        ? [
          priorityChip,
          blockedChip,
          waitingChip,
          autoWaitChip,
          queuedChip,
          status === "done" ? h("span", { className: "km-chip km-ok", key: "done" }, "已完成") : null,
          task.model && task.model.model ? h("span", { className: "km-chip", key: "model", title: `模型 ${task.model.provider || ""}/${task.model.model}` }, `${task.model.model}${task.model.reasoningEffort ? `(${task.model.reasoningEffort})` : ""}`) : null,
          task.permission ? h("span", { className: "km-chip", key: "permission", title: `执行权限 ${task.permission}` }, permissionText(task.permission)) : null,
          sessionChip,
          timeNode,
        ].filter(Boolean)
        : [priorityChip, blockedChip, waitingChip, autoWaitChip, queuedChip, runningChip, checklistChip, sessionChip, timeNode].filter(Boolean);
      const submitReject = () => {
        const reason = rejectNote.trim();
        if (!reason || !onReject) return;
        void onReject(task, reason).then((ok) => { if (ok) { setRejectOpen(false); setRejectNote(""); } });
      };
      let deliverable = null;
      if (reviewMode) {
        const git = gitChangeSummary(task);
        const rows = [
          h("div", { className: "km-card-deliv-row", key: "git", "data-card-line": "git", title: git.detail || git.text },
            h("span", { className: "km-card-deliv-tag" }, "改动文件（Git）"),
            h("span", { className: `km-card-deliv-val${git.registered ? "" : " km-card-line-faint"}` }, git.text)),
        ];
        if (checklist.length > 0) {
          rows.push(h("div", { className: "km-card-deliv-row", key: "acceptance", "data-card-line": "acceptance", "data-state": unchecked > 0 ? "warn" : "ok", title: unchecked > 0 ? `还有 ${unchecked} 项未实现` : "验收清单已全部勾选" },
            h("span", { className: "km-card-deliv-tag" }, "验收核对"),
            h("span", { className: `km-card-deliv-val ${unchecked > 0 ? "km-warn" : "km-ok"}` }, `Checklist ${checked}/${checklist.length}`,
              status === "in_review" && unchecked > 0 ? h("span", { className: "km-deliv-warn" }, " 未实现") : null)));
        }
        deliverable = h("div", { className: "km-card-deliverable" }, rows);
      }
      const actions = status === "done"
        ? h("div", { className: "km-card-actions" },
            h("button", { type: "button", className: "km-btn km-card-action km-card-iconbtn", "data-action": "card-trash", disabled: busy, title: "移至回收站", "aria-label": "移至回收站", onClick: (event) => { event.stopPropagation(); if (onTrash) void onTrash(task, "delete"); } }, h(TrashIcon)))
        : status !== "in_review" ? null : rejectOpen
        ? h("div", { className: "km-quick-reject", onClick: (event) => event.stopPropagation() },
            h("input", { className: "km-select km-quick-note", value: rejectNote, "aria-label": "退回原因", placeholder: "退回原因", autoFocus: true, onChange: (event) => setRejectNote(event.target.value),
              onKeyDown: (event) => { if (event.key === "Enter") submitReject(); else if (event.key === "Escape") { event.preventDefault(); setRejectOpen(false); setRejectNote(""); } } }),
            h("button", { type: "button", className: "km-btn km-card-action", "data-act": "reject", "data-action": "card-reject-confirm", disabled: !rejectNote.trim(), onClick: submitReject }, "确认"),
            h("button", { type: "button", className: "km-btn km-card-action", "data-action": "card-reject-cancel", onClick: () => { setRejectOpen(false); setRejectNote(""); } }, "取消"))
        : h("div", { className: "km-card-actions" },
            h("button", { type: "button", className: "km-btn km-card-action", "data-act": "done", "data-action": "card-accept", onClick: (event) => { event.stopPropagation(); if (unchecked > 0 || !onAccept) onOpen(task.id); else void onAccept(task, false); } }, "✓ 完成"),
            h("button", { type: "button", className: "km-btn km-card-action", "data-act": "reject", "data-action": "card-reject", onClick: (event) => { event.stopPropagation(); setRejectOpen(true); } }, "✗ 退回"));
      return h("article", {
        className: "km-card", "data-task-id": task.id, "data-priority": task.priority, "data-status": status, "data-blocked": blocked,
        draggable: !rejectOpen, onDragStart: (event) => onDragStart(event, task),
        onClick: (event) => { if (event.target.closest("button,a,input,textarea")) return; onOpen(task.id); },
      },
        h("h3", null,
          h("span", { className: "km-swatch", "data-priority-swatch": task.priority || "P3", "aria-hidden": "true" }),
          h("button", { type: "button", className: "km-card-open", onClick: () => onOpen(task.id), style: { all: "unset", cursor: "pointer" } }, task.title || "未命名任务")),
        deliverable,
        h("div", { className: "km-card-meta" }, chips),
        blocked ? h("div", { className: "km-block-note" },
          h("span", { title: reason }, reason),
          task.blocked ? h("button", { type: "button", className: "km-btn", disabled: busy, onClick: () => onUnblock(task) }, tr("解除阻塞")) : null) : null,
        actions);
    }

    function taskState(task) {
      return h("span", { className: "km-task-state", "data-status": task.status }, statusLabel(task.status));
    }
    function viewHead(title, count, actions) {
      return h("div", { className: "km-viewhead" },
        h("div", { className: "km-between" }, h("h2", { className: "km-pane-title" }, tr(title)), h("span", { className: "km-caption" }, count)), actions);
    }
    function empty(text) { return h("div", { className: "km-empty" }, text); }
    function filters(labels, selected, select) {
      return h("div", { className: "km-filters" }, labels.map((label) =>
        h("button", { key: label, type: "button", className: "km-btn", "aria-pressed": label === selected, onClick: () => select(label) }, tr(label))));
    }
    function TaskRow({ task, onOpen, extra }) {
      const checklist = task.checklist || [];
      return h("li", { className: `km-row${extra ? "" : " km-table-line"}`, "data-task-id": task.id, onClick: () => onOpen(task.id) },
        h("button", { type: "button", className: "km-plain km-row-title" }, task.title || tr("未命名任务"),
          isBlocked(task) ? h("span", { className: "km-chip km-red", title: blockReason(task) }, tr("已阻塞")) : null),
        taskState(task),
        h("span", { className: `km-prio-text km-prio-${task.priority || "P3"}` }, priorityLabel(task.priority)),
        extra || h(React.Fragment, null,
          h("small", null, checklist.length ? `${checklist.filter((item) => item.checked).length} / ${checklist.length}` : "—"),
          h("small", null, task.dueDate || "—"),
          h("small", { title: fmtTime(task.updatedAt) }, fmtShortTime(task.updatedAt))));
    }

    function InboxView({ tasks, onOpen, workspaceName }) {
      const groups = new Map(["待验收", "等待人工", "已阻塞", "需要关注"].map((label) => [label, []]));
      for (const task of tasks) {
        if (["done", "archived", "canceled"].includes(task.status)) continue;
        const reason = task.status === "in_review" ? "待验收" : task.waitingForHuman ? "等待人工" : isBlocked(task) ? "已阻塞"
          : task.attention && task.attention !== "none" ? "需要关注" : null;
        if (reason) groups.get(reason).push(task);
      }
      const count = [...groups.values()].reduce((sum, rows) => sum + rows.length, 0);
      return h("div", { className: "km-pane" }, viewHead("待处理", `${count} 项`),
        !count ? empty("目前没有待处理事项。") : [...groups].map(([label, rows]) => !rows.length ? null :
          h("section", { className: "km-inbox-group", key: label },
            h("h3", { className: "km-section-title" }, tr(label), ` · ${rows.length}`),
            rows.map((task) => {
              const pending = task.checklist?.filter((item) => !item.checked).length;
              const hint = task.waitingReason || task.executions?.at(-1)?.errorMessage ||
                (isBlocked(task) ? blockReason(task) : pending ? `还有 ${pending} 项清单待确认` : task.executions?.at(-1)?.report?.summary);
              return h("button", { key: task.id, type: "button", className: "km-plain km-inbox-line", "data-task-id": task.id, onClick: () => onOpen(task.id) },
                h("span", { className: `km-chip km-prio-${task.priority}` }, task.priority),
                h("span", null, task.title, h("small", null, [workspaceName(task.workspaceId), hint, fmtShortTime(task.updatedAt)].filter(Boolean).join(" · "))),
                taskState(task));
            }))));
    }

    function MissingWorkspaceActions({ workspace, registeredOptions, busy, onMerge, onCreate, onRemove }) {
      const [target, setTarget] = useState(registeredOptions[0]?.id || "");
      const [pathValue, setPathValue] = useState("");
      const [title, setTitle] = useState("");
      const [working, setWorking] = useState(false);
      const [confirming, setConfirming] = useState(false);
      const [error, setError] = useState("");
      const label = workspace.title || workspace.path || displayId(workspace.id);
      const pickPath = async () => {
        if (working || busy) return;
        try {
          const picked = await pickSystemDirectory();
          if (picked) { setPathValue(picked); setError(""); }
        } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
      };
      const remove = async () => {
        if (working || busy) return;
        setWorking(true);
        setError("");
        try { await onRemove(workspace.id); setConfirming(false); }
        catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
        finally { setWorking(false); }
      };
      const merge = async () => {
        if (working || busy) return;
        if (!target) { setError("请选择要合并到的已有工作区。"); return; }
        setWorking(true);
        setError("");
        try { await onMerge(workspace.id, target); }
        catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
        finally { setWorking(false); }
      };
      const create = async () => {
        if (working || busy) return;
        if (!pathValue.trim()) { setError("请填写新工作区路径。"); return; }
        setWorking(true);
        setError("");
        try {
          const created = await onCreate({ path: pathValue.trim(), ...(title.trim() ? { title: title.trim() } : {}) });
          await onMerge(workspace.id, created.id);
        } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
        finally { setWorking(false); }
      };
      return h("div", { className: "km-ws-missing-actions" },
        h("div", { className: "km-between km-ws-missing-head" },
          h("span", { className: "km-chip km-red" }, "本机不存在"),
          h("button", { type: "button", className: "km-btn km-btn-danger", "data-action": "remove-missing-workspace", disabled: working || busy, onClick: () => { setError(""); setConfirming(true); } }, "移除项目")),
        h("small", { className: "km-ws-missing-id" }, `工作区 ID：${workspace.id}`),
        registeredOptions.length
          ? h("div", { className: "km-ws-missing-row" },
              h("select", { className: "km-select", "aria-label": `合并到已有工作区 ${label}`, "data-action": "merge-workspace-target", value: target, disabled: working || busy, onChange: (event) => { setTarget(event.target.value); setError(""); } },
                h("option", { value: "" }, "选择已有工作区…"),
                registeredOptions.map((row) => h("option", { key: row.id, value: row.id }, row.title || row.path || displayId(row.id)))),
              h("button", { type: "button", className: "km-btn", "data-action": "merge-workspace", disabled: working || busy || !target, onClick: () => void merge() }, working ? "处理中…" : "合并到此工作区"))
          : h("small", null, "本机暂无可合并的已有工作区，请直接新建。"),
        h("div", { className: "km-ws-missing-row" },
          h("input", { type: "text", className: "km-select", "aria-label": `新工作区路径 ${label}`, "data-action": "create-workspace-path", placeholder: "/path/to/project", value: pathValue, disabled: working || busy, onChange: (event) => { setPathValue(event.target.value); setError(""); } }),
          h("button", { type: "button", className: "km-btn", "data-action": "pick-workspace-path", "aria-label": `选择系统目录 ${label}`, disabled: working || busy, onClick: () => void pickPath() }, "选择目录"),
          h("input", { type: "text", className: "km-select", "aria-label": `新工作区标题 ${label}`, "data-action": "create-workspace-title", placeholder: "标题（可选）", value: title, disabled: working || busy, onChange: (event) => { setTitle(event.target.value); setError(""); } }),
          h("button", { type: "button", className: "km-btn", "data-action": "create-workspace-merge", disabled: working || busy || !pathValue.trim(), onClick: () => void create() }, working ? "处理中…" : "新建工作区并合并")),
        error && !confirming ? h("div", { className: "km-red", role: "alert" }, error) : null,
        confirming ? h("div", { className: "km-scrim km-modal-scrim", onMouseDown: (event) => { if (event.target === event.currentTarget && !working) setConfirming(false); } },
          h("section", { className: "km-modal km-confirm-modal", role: "dialog", "aria-modal": "true", "aria-label": `移除项目 ${label}`, onKeyDown: (event) => { if (event.key === "Escape" && !working) setConfirming(false); } },
            h("h2", null, "移除项目？"),
            h("p", null, `将移除「${label}」的项目卡片；其中未删除的任务会移入回收站，可在「维护 → 回收站」恢复。`),
            error ? h("div", { className: "km-red", role: "alert" }, error) : null,
            h("div", { className: "km-actions", style: { justifyContent: "flex-end", marginTop: "14px" } },
              h("button", { type: "button", className: "km-btn", "data-action": "cancel-remove-workspace", autoFocus: true, disabled: working, onClick: () => setConfirming(false) }, "取消"),
              h("button", { type: "button", className: "km-btn km-btn-danger", "data-action": "confirm-remove-workspace", disabled: working, onClick: () => void remove() }, working ? "处理中…" : "确认移除")))) : null);
    }

    function ProjectsView({ tasks, workspaces, workspacesKnown, scanButton, visit, query, blockedOnly, workspaceFilter, sortBy, onCreateWorkspace, onReassignWorkspace, onRemoveWorkspace, busy }) {
      const byId = new Map(workspaces.map((ws) => [ws.id, []]));
      for (const task of tasks) byId.get(task.workspaceId)?.push(task);
      const rank = new Map(tasks.map((task, index) => [task.id, index]));
      const visible = workspaces.filter((ws) => (!workspaceFilter || workspaceFilter === ws.id) &&
        (byId.get(ws.id).length || (!query.trim() && !blockedOnly)));
      visible.sort((a, b) => sortBy === "title" ? (a.title || a.path || a.id).localeCompare(b.title || b.path || b.id)
        : (rank.get(byId.get(a.id)[0]?.id) ?? tasks.length) - (rank.get(byId.get(b.id)[0]?.id) ?? tasks.length));
      const missingCount = visible.filter((ws) => workspacesKnown && ws.registered === false).length;
      const registeredOptions = workspaces.filter((ws) => ws.registered !== false);
      return h("div", { className: "km-pane" }, viewHead("项目", `${visible.length} 个工作区${missingCount ? ` · ${missingCount} 个本机不存在` : ""}`),
        !visible.length ? empty("没有匹配的工作区。") : h("ul", { className: "km-grid" }, visible.map((ws) => {
          const rows = byId.get(ws.id);
          const counts = STATUSES.map((status) => [status, rows.filter((row) => row.status === status).length]);
          const active = counts.reduce((sum, [, count]) => sum + count, 0);
          const done = counts.at(-1)[1];
          const missing = workspacesKnown && ws.registered === false;
          return h("li", { key: ws.id, className: `km-row km-project${missing ? " km-project-missing" : ""}`, "data-workspace-id": ws.id, ...(missing ? { "data-missing-workspace": ws.id } : {}) },
            h("div", { className: "km-between" },
              h("button", { className: "km-plain km-project-title", type: "button", onClick: () => visit(ws.id, "list") }, ws.title || displayId(ws.id)),
              h("span", { className: "km-caption" }, `${rows.length} 个任务`)),
            !missing && ws.path ? h("small", { title: ws.path }, ws.path) : null,
            missing ? h(MissingWorkspaceActions, {
              workspace: ws,
              registeredOptions: registeredOptions.filter((row) => row.id !== ws.id),
              busy: !!busy,
              onMerge: onReassignWorkspace,
              onCreate: onCreateWorkspace,
              onRemove: onRemoveWorkspace,
            }) : null,
            h("div", { className: "km-between" }, h("small", null, `已完成 ${done} / ${active}`), h("small", null, active ? `${Math.round(done * 100 / active)}%` : "—")),
            h("div", { className: "km-meter" }, counts.map(([status, count]) => count ? h("span", { key: status, "data-status": status, style: { flex: count } }) : null)),
            h("div", { className: "km-counts" }, counts.map(([status, count]) => h("small", { key: status, "data-status": status, className: "km-key" }, `${statusLabel(status)} ${count}`))),
            h("div", { className: "km-actions" }, ["board", "timeline", "schedule"].map((id) => h("button", {
              key: id, type: "button", className: "km-btn", onClick: () => visit(ws.id, id),
            }, tr(VIEWS.find(([key]) => key === id)[1]))), scanButton(ws.id, "扫描此工作区")));
        })));
    }

    function HierarchyView({ tasks, onOpen, workspaceName }) {
      const [folded, setFolded] = useState(new Set());
      const nodes = new Map(tasks.map((task) => [task.id, { task, children: [] }]));
      // One visible parent per card; name the other prerequisites. Break stale import cycles.
      for (const node of nodes.values()) {
        for (const id of node.task.blockedBy || []) {
          const parent = nodes.get(id);
          if (!parent || parent.task.workspaceId !== node.task.workspaceId) continue;
          let cursor = parent;
          while (cursor && cursor !== node) cursor = cursor.parent;
          if (cursor) continue;
          node.parent = parent;
          parent.children.push(node);
          break;
        }
      }
      const roots = [...nodes.values()].filter((node) => !node.parent);
      function render({ task, children, parent }) {
        const leaves = task.subtasks || [];
        const expandable = children.length + leaves.length > 0;
        const collapsed = folded.has(task.id);
        const toggle = () => setFolded((old) => {
          const next = new Set(old);
          if (next.has(task.id)) next.delete(task.id); else next.add(task.id);
          return next;
        });
        return h("li", { key: task.id, "data-task-id": task.id },
          h("div", { className: "km-branch" },
            expandable ? h("button", { className: "km-btn km-disclosure", type: "button", "aria-label": `${collapsed ? "展开" : "折叠"} ${task.title}`, "aria-expanded": !collapsed, onClick: toggle }, collapsed ? "▸" : "▾")
              : h("span", { className: "km-disclosure" }),
            h("button", { type: "button", className: "km-plain", onClick: () => onOpen(task.id) }, task.title),
            (task.blockedBy || []).filter((id) => id !== parent?.task.id).map((id) => h("small", { key: id }, `另需：${nodes.get(id)?.task.title || displayId(id)}`)),
            !parent ? h("small", null, workspaceName(task.workspaceId)) : null,
            expandable ? h("small", null, [children.length && `${children.length} 后续`, leaves.length && `${leaves.filter((item) => item.done).length}/${leaves.length} 子任务`].filter(Boolean).join(" · ")) : null,
            taskState(task)),
          expandable && !collapsed ? h("ul", null,
            leaves.map((item) => h("li", { key: item.id, className: "km-leaf" }, item.done ? "✓ " : "○ ", item.text)),
            children.map(render)) : null);
      }
      return h("div", { className: "km-pane" }, viewHead("层级", `${roots.length} 个根任务 · 前置任务在上，后续任务和子任务在下`,
        h("button", { className: "km-btn", type: "button", onClick: () => setFolded(folded.size ? new Set() : new Set(nodes.keys())) }, tr(folded.size ? "全部展开" : "全部折叠"))),
        roots.length ? h("ul", { className: "km-tree" }, roots.map(render)) : empty("暂无可显示任务。"));
    }

    const pad2 = (value) => String(value).padStart(2, "0");
    function localDate(value) {
      if (value == null || value === "") return null;
      const date = new Date(/^\d{4}-\d\d-\d\d$/.test(value) ? `${value}T00:00:00` : Number.isFinite(+value) ? +value : value);
      return Number.isFinite(date.getTime()) ? date : null;
    }
    const dayKey = (date) => `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
    const clock = (date) => `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
    function taskEvents(tasks) {
      const events = [];
      const outcomes = { succeeded: "执行成功", failed: "执行失败", canceled: "停止执行", interrupted: "执行中断" };
      const historyLabels = { accepted: "验收通过", rejected: "退回修改", edit: "编辑任务", retry_scheduled: "计划重试", status: "状态变更" };
      for (const task of tasks) {
        const add = (at, type, label, detail, color) => {
          const date = localDate(at);
          if (date) events.push({ task, date, type, label, detail, color, id: events.length });
        };
        const first = events.length;
        add(task.createdAt, "任务", "创建任务", "", "--km-muted");
        for (const item of task.history || []) {
          const change = item.from && item.to ? `${statusLabel(item.from)} → ${statusLabel(item.to)}` : "";
          add(item.at, "任务", historyLabels[item.kind] || "任务变更", [change, item.note].filter(Boolean).join(" · "), item.kind === "accepted" ? "--km-p3" : "--km-teal");
        }
        for (const item of task.comments || []) add(item.createdAt, "评论", "添加评论", item.body, "--km-p1");
        for (const run of task.executions || []) {
          add(run.startedAt, "执行", "开始执行", run.attempt ? `第 ${run.attempt} 次执行` : "", "--km-teal");
          add(run.endedAt, "执行", outcomes[run.outcome] || "结束执行", run.errorMessage || run.report?.summary, run.outcome === "succeeded" ? "--km-p3" : "--km-p0");
        }
        for (const file of task.artifacts || []) add(file.time, "产出", "新增产出", file.name || file.path, "--km-p3");
        for (const entry of task.evidence || []) add(entry.time, "产出", "新增证据", entry.text || entry.quote, "--km-p3");
        const updated = localDate(task.updatedAt);
        const activity = localDate(task.lastActivityAt);
        const seen = new Set(events.slice(first).map((event) => +event.date));
        if (activity && !seen.has(+activity)) add(+activity, "会话", "会话更新", task.goal?.text, "--km-teal");
        if (updated && !seen.has(+updated) && +updated !== +activity) add(+updated, "任务", "更新任务", "", "--km-muted");
      }
      return events.sort((a, b) => b.date - a.date || b.id - a.id);
    }
    function TimelineView({ tasks, onOpen, workspaceName }) {
      const [kind, setKind] = useState("全部");
      const [limit, setLimit] = useState(60);
      const events = useMemo(() => taskEvents(tasks), [tasks, uiLocale]);
      const visible = kind === "全部" ? events : events.filter((event) => event.type === kind);
      const days = new Map();
      for (const event of visible.slice(0, limit)) {
        const key = dayKey(event.date);
        if (!days.has(key)) days.set(key, []);
        days.get(key).push(event);
      }
      const today = dayKey(new Date());
      return h("div", { className: "km-pane" }, h("div", { className: "km-timeline" },
        viewHead("时间线", `${visible.length} 条动态`, filters(["全部", "任务", "会话", "执行", "评论", "产出"], kind, (label) => { setKind(label); setLimit(60); })),
        !days.size ? empty("没有匹配的动态。") : [...days].map(([day, items]) => h("section", { key: day },
          h("h3", { className: "km-day" }, day === today ? `${tr("今天")} · ${day}` : day),
          h("ol", { className: "km-list" }, items.map(({ id, date, task, label, detail, color }) =>
            h("li", { className: "km-event", key: id, style: { "--event": `var(${color})` } },
              h("time", { dateTime: date.toISOString(), title: fmtTime(+date) }, clock(date)),
              h("span", { className: "km-rail", "aria-hidden": true }),
              h("button", { type: "button", className: "km-plain km-event-body", "data-task-id": task.id, onClick: () => onOpen(task.id) },
                h("strong", null, tr(label)), task.title,
                h("small", null, [workspaceName(task.workspaceId), detail].filter(Boolean).join(" · ")))))))),
        visible.length > limit ? h("button", { type: "button", className: "km-btn", onClick: () => setLimit(limit + 60) }, `加载更多动态（还剩 ${visible.length - limit} 条）`) : null));
    }

    function ScheduleView({ tasks, onOpen, onPlan }) {
      const [selected, setSelected] = useState(() => new Date());
      const y = selected.getFullYear(), m = selected.getMonth();
      const first = new Date(y, m, 1);
      const offset = (first.getDay() + 6) % 7;
      const today = dayKey(new Date()), current = dayKey(selected);
      const byDay = new Map(), undated = [];
      for (const task of tasks) {
        if (["done", "archived", "canceled"].includes(task.status)) continue;
        const run = task.execution;
        const add = (date, label, color) => {
          const key = dayKey(date);
          if (!byDay.has(key)) byDay.set(key, []);
          byDay.get(key).push({ task, date, label, color });
        };
        const due = localDate(task.dueDate);
        if (due) add(due, "截止", dayKey(due) < today ? "--km-p0" : "--km-p1");
        if (run?.mode !== "scheduled") continue;
        const next = localDate(run.nextRunAt ?? run.runAt);
        if (next) add(next, run.cron ? "周期执行" : "一次执行", "--km-teal");
        else undated.push(task);
      }
      for (const entries of byDay.values()) entries.sort((a, b) => a.date - b.date);
      const days = Array.from({ length: 7 * Math.ceil((offset + new Date(y, m + 1, 0).getDate()) / 7) }, (_, i) => new Date(y, m, i - offset + 1));
      const agenda = byDay.get(current) || [];
      const dated = [...byDay.keys()].sort();
      const controls = h("div", { className: "km-actions" },
        h("button", { type: "button", className: "km-btn", "aria-label": tr("上个月"), onClick: () => setSelected(new Date(y, m - 1, 1)) }, "‹"),
        h("strong", { "aria-live": "polite" }, uiLocale === "en" ? first.toLocaleDateString("en", { month: "long", year: "numeric" }) : `${y} 年 ${m + 1} 月`),
        h("button", { type: "button", className: "km-btn", "aria-label": tr("下个月"), onClick: () => setSelected(new Date(y, m + 1, 1)) }, "›"),
        h("button", { type: "button", className: "km-btn", onClick: () => setSelected(new Date()) }, tr("今天")));
      return h("div", { className: "km-pane" }, viewHead("日程", tr("截止日期与下次执行 · 本地时间"), controls),
        h("div", { className: "km-calendar-layout" },
          h("div", { className: "km-month", "aria-label": "月历" },
            (uiLocale === "en" ? ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] : [..."一二三四五六日"].map((day) => `周${day}`)).map((day) => h("span", { key: day }, day)),
            days.map((date) => {
              const key = dayKey(date), entries = byDay.get(key) || [];
              return h("button", { key, type: "button", className: "km-plain km-date", "data-date": key, "data-outside": date.getMonth() !== m,
                "aria-label": `${key} · ${entries.length} 项`, "aria-current": key === today ? "date" : undefined, "aria-pressed": current === key,
                onClick: () => setSelected(date) }, h("b", null, date.getDate()),
                entries.slice(0, 2).map(({ task, color, label }) => h("span", {
                  key: task.id + label, className: "km-entry", style: { "--lane": `var(${color})` }, title: `${tr(label)} · ${task.title}`,
                }, task.title)),
                entries.length > 2 ? h("small", null, `+${entries.length - 2}`) : null);
            })),
          h("aside", { className: "km-box km-agenda" },
            h("h3", null, `${current} · ${agenda.length} 项`),
            h("button", { className: "km-plain", type: "button", onClick: () => onPlan(current) }, tr("＋ 新建当日截止的任务")),
            !agenda.length ? h("small", null, tr("当日没有安排。")) : agenda.map(({ task, date, label, color }) =>
              h("button", { type: "button", key: task.id + label, className: "km-plain", "data-task-id": task.id, onClick: () => onOpen(task.id) },
                h("small", { className: "km-key", style: { "--lane": `var(${color})` } }, label === "截止" ? tr(current < today ? "已逾期" : label) : `${clock(date)} · ${tr(label)}`),
                task.title, task.execution?.cron ? h("small", { style: { display: "block" } }, task.execution.cron) : null,
                task.execution?.lastSkipReason ? h("small", null, `跳过：${task.execution.lastSkipReason}`) : null)),
            dated.length ? h("details", { open: !agenda.length }, h("summary", null, `有安排的日期（${dated.length}）`),
              dated.map((day) => h("button", { type: "button", key: day, className: "km-plain", onClick: () => setSelected(localDate(day)) }, `${day} · ${byDay.get(day).length} 项`))) : null,
            undated.length ? h("details", { open: true }, h("summary", null, `待计算执行时间（${undated.length}）`),
              undated.map((task) => h("button", { key: task.id, type: "button", className: "km-plain", "data-task-id": task.id, onClick: () => onOpen(task.id) },
                task.title, h("small", null, ` · ${task.execution.cron || task.execution.lastSkipReason || "待排期"}`)))) : null)));
    }

    function OutputsView({ tasks, onOpen, notify }) {
      const [kind, setKind] = useState("全部");
      const [limit, setLimit] = useState(48);
      const items = useMemo(() => {
        const result = [];
        for (const task of tasks) {
          const seen = new Set();
          function file(item, type) {
            const path = typeof item === "string" ? item : item?.path || item?.absPath;
            const key = path || item?.name;
            if (typeof key !== "string" || !key || seen.has(key)) return;
            seen.add(key);
            result.push({ task, type, path, title: item.name || key.split(/[\\/]/).at(-1), detail: path || item.description });
          }
          for (const item of task.artifacts || []) file(item, "交付物");
          for (const run of [...(task.executions || [])].reverse()) {
            const report = run.report;
            if (!report) continue;
            if (report.summary) result.push({ task, type: "执行报告", title: `执行报告 · ${run.attempt || 1}`, detail: report.summary });
            for (const item of Array.isArray(report.artifacts) ? report.artifacts : []) file(item, "交付物");
            for (const item of Array.isArray(report.changedFiles) ? report.changedFiles : []) file(item, "改动文件");
          }
          for (const item of task.evidence || []) result.push({ task, type: "证据", title: item.kind || "会话摘录", detail: item.quote || item.text });
        }
        return result;
      }, [tasks]);
      const visible = kind === "全部" ? items : items.filter((item) => item.type === kind);
      async function copy(path) {
        try { await navigator.clipboard.writeText(path); notify("已复制路径。"); }
        catch { notify("无法访问剪贴板，请手动复制路径。"); }
      }
      return h("div", { className: "km-pane" },
        viewHead("产出", `${visible.length} 项`, filters(["全部", "交付物", "改动文件", "执行报告", "证据"], kind, (value) => { setKind(value); setLimit(48); })),
        !visible.length ? empty("暂无匹配的产出。") : h("ul", { className: "km-grid" },
          visible.slice(0, limit).map(({ task, type, path, title, detail }, index) => h("li", { key: index, className: "km-box km-output", "data-task-id": task.id },
            h("div", { className: "km-between" }, h("span", { className: "km-chip km-teal" }, tr(type)), taskState(task)),
            h("button", { type: "button", className: "km-plain", onClick: () => onOpen(task.id) }, h("strong", null, title), h("p", { title: detail }, detail)),
            h("footer", { className: "km-between" }, h("button", { className: "km-plain km-caption", type: "button", onClick: () => onOpen(task.id) }, task.title),
              path ? h("button", { className: "km-btn", type: "button", onClick: () => copy(path) }, tr("复制路径")) : null)))),
        visible.length > limit ? h("button", { type: "button", className: "km-btn", onClick: () => setLimit(limit + 48) }, "加载更多产出") : null);
    }

    function DetailDrawer({ task, tasks, busy, autoPolicy, onClose, onMove, onChecklist, onComment, onAccept, onReject, onExecution, onRelease, onRetryContinue, onRequeueAuto, onOpenSession, onGitAction, onEdit, onTrash }) {
      const [note, setNote] = useState("");
      const [sending, setSending] = useState(false);
      const [confirmUnchecked, setConfirmUnchecked] = useState(false);
      const [rejectReason, setRejectReason] = useState("");
      const [actionHint, setActionHint] = useState("");
      const closeRef = useRef(null);
      const drawerRef = useRef(null);
      useEffect(() => { setNote(""); setConfirmUnchecked(false); setRejectReason(""); setActionHint(""); }, [task.id]);
      useEffect(() => { if (closeRef.current) closeRef.current.focus(); }, [task.id]);
      useEffect(() => {
        const onKey = (event) => { if (event.key === "Escape" && !document.querySelector(".km-modal")) { event.preventDefault(); onClose(); } };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
      }, [onClose]);
      useEffect(() => {
        const onPointerDown = (event) => {
          const panel = drawerRef.current;
          if (!panel) return;
          const target = event.target;
          if (!(target instanceof Element) || panel.contains(target)) return;
          if (target.closest("[data-task-id], .km-row, .km-scrim, .km-toast, dialog, .km-modal, .km-composer")) return;
          onClose();
        };
        document.addEventListener("pointerdown", onPointerDown);
        return () => document.removeEventListener("pointerdown", onPointerDown);
      }, [onClose]);
      if (!task) return null;
      const transitions = (TRANSITIONS[task.status] || []).filter((to) => to !== "done" && !(task.status === "todo" && to === "in_progress"));
      const blocked = (task.blockedBy || []).map((id) => tasks.find((candidate) => candidate.id === id) || { id, title: id, status: "missing" });
      const checklist = task.checklist || [];
      const unchecked = checklist.filter((item) => !item.checked).length;
      const comments = task.comments || [];
      const executions = task.executions || [];
      const active = executions.find((run) => run.outcome === "running" || run.outcome === "queued");
      const readOnly = task.trashedAt !== undefined;
      const goal = task.goal || null;
      const sessions = task.sessions || [];
      const evidence = task.evidence || [];
      const issues = task.issues || [];
      const nextSteps = task.nextSteps || [];
      const artifacts = task.artifacts || [];
      const subtasks = task.subtasks || [];
      const relations = task.relations || [];
      const history = task.history || [];
      const latestReport = [...executions].reverse().find((execution) => execution && execution.report)?.report;
      const relatedSessionIds = taskSessionIds(task);
      const primarySessionId = relatedSessionIds[0];
      const sourceSessionId = task.primarySessionId || task.createdBy?.sessionId || sessions[0]?.id;
      const sourceSessions = sessions.slice();
      if (sourceSessionId && !sourceSessions.some((entry) => entry.id === sourceSessionId)) sourceSessions.unshift({ id: sourceSessionId });
      const timeline = [
        ...comments.map((comment, index) => ({ key: comment.id || `c-${index}`, at: Number(comment.createdAt) || 0, who: comment.author && comment.author.kind === "agent" ? `agent ${displayId(comment.author.sessionId)}` : "user", text: comment.body || "", kind: "comment" })),
        ...history.map((entry, index) => ({ key: `h-${index}`, at: typeof entry.at === "number" ? entry.at : Date.parse(entry.at || "") || 0, who: entry.by || "system", text: `${entry.kind || "history"}${entry.from || entry.to ? ` ${entry.from || ""}→${entry.to || ""}` : ""}${entry.note ? ` · ${entry.note}` : ""}`, kind: "history" })),
      ].sort((a, b) => a.at - b.at).map((entry) => h("li", { key: entry.key, "data-timeline-kind": entry.kind }, h("small", null, `${fmtTime(entry.at)} · ${entry.who}`), h("span", null, ` ${entry.text}`)));
      const canEditChecklist = task.trashedAt === undefined && task.status !== "archived";
      const section = (key, title, content, extra) => content ? h("section", { key, "data-section": key, ...(extra || {}) }, h("h3", null, title), content) : null;
      const list = (items, render) => h("ul", null, items.map(render));
      const chip = (key, text, tone) => h("span", { key, className: `km-chip${tone ? ` ${tone}` : ""}` }, text);
      const metaChips = [
        chip("priority", priorityLabel(task.priority), `km-prio-${task.priority || "P3"}`),
        chip("version", `v${task.version}`),
        task.workspaceId ? chip("workspace", task.workspaceId) : null,
        primarySessionId ? h("button", { type: "button", className: "km-chip km-session-link", "data-action": "open-session", title: `打开会话 ${primarySessionId}`, "aria-label": `打开关联会话 ${primarySessionId}`, onClick: () => onOpenSession(primarySessionId) }, "打开会话") : null,
        isBlocked(task) ? chip("blocked", tr("已阻塞"), "km-red") : null,
        task.waitingForHuman ? chip("waiting", `等待人工：${task.waitingReason || ""}`, "km-gold") : null,
        task.completionBasis === "ai-suggestion" ? chip("completion", "AI 建议 · 待人工确认", "km-gold") : null,
        task.review && task.review.requiresHuman ? chip("review", "审核待确认") : null,
        task.trashedAt ? chip("trashed", "回收站", "km-red") : null,
        ...(task.lockedFields || []).map((field) => chip(`lock-${field}`, `锁定 ${field}`, "km-teal")),
        ...(task.tags || []).map((tag) => chip(`tag-${tag}`, `#${tag}`)),
      ].filter(Boolean);

      return h("aside", { ref: drawerRef, className: "km-drawer", "data-surface": "bottom-drawer", "data-priority": task.priority || "P3", "data-status": task.status, role: "region", "aria-label": "任务详情" },
        h("div", { className: "km-drawer-chrome" },
        h("div", { className: "km-drawer-head" },
          h("div", { className: "km-drawer-titlewrap" },
            h("div", { className: "km-drawer-titlebar" },
              h("span", { className: "km-swatch", "data-priority-swatch": task.priority || "P3", "aria-hidden": "true" }),
              h("h2", null, task.title || "未命名任务"),
              h("span", { className: "km-chip km-status-pill", "data-status-pill": task.status }, statusLabel(task.status))),
            h("div", { className: "km-detail-meta" }, metaChips),
            h("div", { className: "km-drawer-sub" }, `更新 ${fmtTime(task.updatedAt)} · TASK ${task.id}`)),
          h("div", { className: "km-drawer-top" },
            h("button", { type: "button", className: "km-btn", "data-action": "edit-task", disabled: busy || readOnly || !!active, onClick: () => onEdit && onEdit(task) }, "编辑任务"),
            h("button", { type: "button", className: "km-btn km-drawer-close", ref: closeRef, onClick: onClose, "aria-label": "关闭任务详情" }, "关闭"))),
        h("div", { className: "km-drawer-actions", "data-section": "workflow-actions" },
            transitions.map((to) => h("button", { key: to, type: "button", className: "km-btn km-move", disabled: busy || readOnly || !!active,
              onClick: () => onMove(task, to) }, `移至 ${statusLabel(to)}`)),
            task.trashedAt !== undefined ? h("span", { className: "km-inline" }, "该任务在回收站，只读查看。") : null,
            task.trashedAt !== undefined
              ? h("button", { type: "button", className: "km-btn km-btn-primary", "data-action": "task-restore", disabled: busy, onClick: () => onTrash && onTrash(task, "restore") }, "恢复任务")
              : h("button", { type: "button", className: "km-btn", "data-action": "task-delete", disabled: busy || !!active, onClick: () => onTrash && onTrash(task, "delete") }, "移入回收站"),
            (() => {
              const latest = executions[executions.length - 1];
              const reusesSession = Boolean(latest && (latest.sessionId || latest.resumeSessionId) && ["failed", "interrupted", "canceled", "succeeded"].includes(latest.outcome));
              if (readOnly || (!active && !["backlog", "todo", "in_progress", "in_review"].includes(task.status))) return null;
              const canStart = !isBlocked(task) && !task.claimedBy && !active && (["backlog", "todo"].includes(task.status) || (task.status === "in_progress" && !latest));
              const canStop = active !== undefined;
              const failed = task.status !== "backlog" && !active && !isBlocked(task) && !task.claimedBy && ["failed", "interrupted", "canceled"].includes(latest?.outcome);
              const autoQueue = autoPolicy === "serial" || autoPolicy === "parallel";
              const canRequeueAuto = failed && autoQueue && task.status === "in_progress";
              const canContinue = failed && task.waitingForHuman && !canRequeueAuto;
              const canRetry = failed && !task.waitingForHuman && !canRequeueAuto;
              const canResume = task.status !== "backlog" && !isBlocked(task) && !active && latest?.outcome === "succeeded" && (!task.claimedBy || task.claimedBy === latest.sessionId);
              const canRelease = !active && task.status === "in_progress" && !!task.claimedBy;
              if (!canStart && !canStop && !canRequeueAuto && !canContinue && !canRetry && !canResume && !canRelease) return null;
              return h("span", { className: "km-actions", "data-section": "execution-actions" },
                canStart && !failed ? h("button", { type: "button", className: "km-btn km-btn-primary km-action-primary", "data-action": "execution-start", title: reusesSession ? "在已有任务会话中继续执行" : "在独立的新会话中执行此任务", disabled: busy, onClick: () => onExecution(task, "start") }, tr("立即执行")) : null,
                canStop ? h("button", { type: "button", className: "km-btn", "data-action": "execution-stop", disabled: busy, onClick: () => onExecution(task, "stop", active.id) }, "停止") : null,
                canRequeueAuto ? h("button", { type: "button", className: "km-btn km-btn-primary km-action-primary", "data-action": "requeue-auto", title: "清除等待标记、重置重试预算，并重新加入自动执行队列", disabled: busy, onClick: () => onRequeueAuto && onRequeueAuto(task) }, "重新加入自动执行") : null,
                canContinue ? h("button", { type: "button", className: "km-btn km-btn-primary km-action-primary", "data-action": "retry-continue", disabled: busy, onClick: () => onRetryContinue(task) }, "继续并重置预算") : null,
                canRetry ? h("button", { type: "button", className: "km-btn km-btn-primary km-action-primary", "data-action": "execution-retry", disabled: busy, onClick: () => onExecution(task, "retry", latest.id) }, "重试") : null,
                canResume ? h("button", { type: "button", className: "km-btn km-btn-primary km-action-primary", "data-action": "execution-resume", disabled: busy, onClick: () => onExecution(task, "resume", latest.id) }, "续跑") : null,
                canRelease ? h("button", { type: "button", className: "km-btn", "data-action": "release", disabled: busy, onClick: () => onRelease(task) }, "释放认领") : null);
            })()),
        task.status === "in_review" && !readOnly && !active ? h("div", { className: "km-acceptance-panel", "data-section": "acceptance-actions" },
            unchecked > 0 ? h("label", { className: "km-toggle" }, h("input", { type: "checkbox", checked: confirmUnchecked, disabled: busy, "aria-label": "未勾完也确认验收", onChange: (event) => setConfirmUnchecked(event.target.checked) }), "未勾完也确认验收") : null,
            h("div", { className: "km-actions", style: { marginTop: unchecked > 0 ? "8px" : "0" } },
              h("button", { type: "button", className: "km-btn km-accept", "data-action": "accept", disabled: busy || task.trashedAt !== undefined, onClick: async () => {
                if (unchecked > 0 && !confirmUnchecked) { setActionHint(`还有 ${unchecked} 项未实现：请先勾选，或勾选「未勾完也确认验收」。`); return; }
                setActionHint("");
                const ok = await onAccept(task, confirmUnchecked);
                if (ok) setConfirmUnchecked(false);
              } }, "验收通过"),
              h("button", { type: "button", className: "km-btn km-reject", "data-action": "reject", disabled: busy || !rejectReason.trim(), onClick: async () => {
                const ok = await onReject(task, rejectReason.trim());
                if (ok) setRejectReason("");
              } }, "退回修改")),
            h("input", { className: "km-select", style: { width: "100%", marginTop: "8px" }, "aria-label": "退回原因", placeholder: "退回原因（验收不通过时填写）", value: rejectReason, disabled: busy, maxLength: 4000, onChange: (event) => setRejectReason(event.target.value) }),
            actionHint ? h("p", { className: "km-error-detail", role: "alert", style: { color: "var(--km-red)" } }, actionHint) : null) : null),
        h("div", { className: "km-detail-scroll" },
        h("div", { className: "km-detail-body" },
            h("div", { className: "km-detail-main" },
          section("overview", "目标与来源会话",
            h(React.Fragment, null,
              goal && goal.text ? h("p", null, `${goal.text}（${goal.status || "active"}${goal.source ? ` · ${goal.source}` : ""}）`) : null,
              executions.at(-1)?.sessionId ? h("p", null, "执行会话：", h("button", { type: "button", className: "km-link", "aria-label": `打开主会话 ${primarySessionId}`, onClick: () => onOpenSession(primarySessionId) }, primarySessionId)) : null,
              sourceSessions.length ? list(sourceSessions, (entry) => h("li", { key: entry.id }, "来源会话：", h("button", { type: "button", className: "km-link", "aria-label": `打开来源会话 ${entry.id}`, onClick: () => onOpenSession(entry.id) }, entry.id), `${entry.title ? ` · ${entry.title}` : ""}${entry.seqEnd !== undefined ? ` · seq ${entry.seqEnd}` : ""}`)) : null,
              h("p", null, `创建：${fmtTime(task.createdAt)} · 更新：${fmtTime(task.updatedAt)}`))),
          section("description", tr("描述"), task.description ? h("p", { className: "km-desc", "data-field": "description" }, task.description) : null),
          section("prompt", tr("执行提示词"), task.prompt ? h("p", { className: "km-prompt", "data-field": "prompt" }, task.prompt) : null),
          section("acceptance", ["验收", checklist.length ? h("span", { key: "progress", className: "km-cl-progress", "data-tone": task.status === "in_review" && unchecked > 0 ? "bad" : undefined },
            `☑ ${checklist.length - unchecked}/${checklist.length}`) : null],
            (task.acceptanceCriteria || checklist.length || latestReport) ? h(React.Fragment, null,
              task.acceptanceCriteria ? h("p", null, task.acceptanceCriteria) : null,
              checklist.length ? h("div", { className: "km-cl-items" }, checklist.map((item) => {
                const agentChecked = item.checkedBy && typeof item.checkedBy === "object" && item.checkedBy.kind === "agent";
                const who = agentChecked ? `agent ${displayId(item.checkedBy.sessionId)}` : "本人";
                const unimplemented = item.checked !== true;
                const meta = [
                  item.checked === true ? `${who}${item.checkedAt ? ` · ${fmtTime(item.checkedAt)}` : ""}` : null,
                  item.note ? h("span", { className: "km-cl-note", title: item.note }, `证据: ${item.note}`) : null,
                ].filter(Boolean);
                return h("label", { key: item.id, className: "km-cl-item", "data-checked": item.checked === true ? "true" : undefined, "data-alert": task.status === "in_review" && unimplemented ? "true" : undefined },
                  h("input", { type: "checkbox", checked: item.checked === true, disabled: !canEditChecklist || busy, "aria-label": `验收项：${item.text}`, onChange: () => onChecklist(task, item) }),
                  h("span", { className: "km-cl-text" }, item.text),
                  meta.length ? h("span", { className: "km-cl-meta" }, meta) : null);
              })) : null,
              latestReport ? h("div", { "data-section": "report" }, h("h3", null, "最近执行报告"), latestReport.summary ? h("p", null, latestReport.summary) : null,
                (latestReport.changedFiles || []).length ? h("p", null, `改动文件：${latestReport.changedFiles.join("、")}`) : null,
                (latestReport.checks || []).length ? h("p", null, `自验：${latestReport.checks.join("；")}`) : null,
                (latestReport.artifacts || []).length ? h("p", null, `产出：${latestReport.artifacts.join("；")}`) : null,
                latestReport.risk ? h("p", null, `剩余风险：${latestReport.risk}`) : null) : null) : h("p", null, "尚无验收条件或 checklist。")),
          section("timeline", "评论与历史", timeline.length ? list(timeline, (item) => item) : h("p", null, "暂无评论或历史。")),
          section("comment", "添加评论",
            h("form", { className: "km-comment-form", onSubmit: async (event) => {
              event.preventDefault();
              if (!note.trim() || sending) return;
              setSending(true);
              const ok = await onComment(task, note);
              if (ok) setNote("");
              setSending(false);
            } },
              h("textarea", { className: "km-select", value: note, onChange: (event) => setNote(event.target.value), "aria-label": "评论内容", maxLength: 4000, placeholder: "写下补充或验收意见…" }),
              h("button", { type: "submit", className: "km-btn", disabled: sending || !note.trim() || task.trashedAt !== undefined }, sending ? "添加中…" : "添加评论"))),
            ),
            h("div", { className: "km-detail-side" },
          section("execution-config", "执行配置",
            (task.model || task.presetId || task.permission || task.isolation || task.subagent || task.branch || task.execution) ? h(React.Fragment, null,
              h("p", null, `模型：${task.model ? `${task.model.provider}/${task.model.model}${task.model.reasoningEffort ? ` · ${task.model.reasoningEffort}` : ""}` : "跟随默认"}`),
              task.presetId ? h("p", null, `preset：${task.presetId}`) : null,
              task.subagent ? h("p", null, `子智能体：${subagentText(task.subagent)}`) : null,
              h("p", null, `permission：${task.permission || "—"} · isolation：${task.isolation || "—"}${task.branch ? ` · branch：${task.branch}` : ""}`),
              task.execution ? h("p", null, `调度：${task.execution.mode || "claim"}${task.execution.cron ? ` · cron ${task.execution.cron}` : ""}${task.execution.runAt ? ` · runAt ${fmtTime(task.execution.runAt)}` : ""}${task.execution.nextRunAt ? ` · 下次 ${fmtTime(task.execution.nextRunAt)}` : ""}${task.execution.lastSkipReason ? ` · 跳过原因 ${task.execution.lastSkipReason}` : ""}`) : null) : h("p", null, "未配置执行参数。")),
          section("executions", "执行记录",
            executions.length ? list(executions, (execution) => h("li", { key: execution.id }, `${execution.id} · ${execution.outcome}${execution.attempt !== undefined ? ` · attempt ${execution.attempt}` : ""}${execution.sessionId ? ` · ${displayId(execution.sessionId)}` : ""}${execution.startedAt ? ` · 开始 ${fmtTime(execution.startedAt)}` : ""}${execution.endedAt ? ` · 结束 ${fmtTime(execution.endedAt)}` : ""}${execution.errorMessage ? ` · ${execution.errorMessage}` : ""}`,
              execution.model?.model && execution.startedAt ? h("span", null, ` · 模型 ${execution.model.provider}/${execution.model.model}`) : null,
              execution.subagent ? h("span", null, ` · 子智能体 ${subagentText(execution.subagent)}`) : null,
              execution.resumeSessionId && execution.sessionId && execution.resumeSessionId !== execution.sessionId ? h("span", null, " · 已在新会话续跑") : null,
              execution.worktree?.degraded ? h("strong", { className: "km-red" }, ` · 未隔离：${execution.worktree.degraded}`) : null,
              execution.sessionId ? h("button", { type: "button", className: "km-inline km-link", "data-action": "open-execution-session", "aria-label": `打开执行会话 ${execution.sessionId}`, onClick: () => onOpenSession(execution.sessionId) }, "打开会话") : null)) : h("p", null, "尚无执行记录。")),
          section("diff-worktree", "分支 / worktree",
            (task.branch || task.branches) ? h(React.Fragment, null, task.branch ? h("p", null, `分支：${task.branch}`) : null,
              task.branches ? h("ul", null, Object.entries(task.branches).map(([repo, branch]) => h("li", { key: repo }, `${repo === "." ? "根仓" : repo}：${branch}`))) : null,
              h("div", { className: "km-actions", "data-section": "git-actions", style: { marginTop: "8px" } },
                h("button", { type: "button", className: "km-btn", "data-action": "git-merge", disabled: busy || readOnly || !!active, onClick: () => onGitAction && onGitAction(task, "merge") }, "合并分支"),
                h("button", { type: "button", className: "km-btn", "data-action": "git-cleanup", disabled: busy || readOnly || !!active, onClick: () => onGitAction && onGitAction(task, "cleanup") }, "清理 worktree"))) : h("p", null, "尚未记录 worktree / diff 摘要。")),
          section("evidence", "证据", evidence.length ? list(evidence.slice(0, 8), (item, index) => h("li", { key: item.id || index }, `“${String(item.quote || item.text || "").slice(0, 200)}”${item.seq !== undefined ? ` · seq ${item.seq}` : ""}`)) : null),
          section("issues", "问题", issues.length ? list(issues.slice(0, 8), (item, index) => h("li", { key: item.id || index }, String(item.text || ""))) : null),
          section("next", "下一步", nextSteps.length ? list(nextSteps, (step, index) => h("li", { key: index }, step)) : null),
          section("artifacts", "产出", artifacts.length ? list(artifacts, (item) => h("li", { key: item.id }, `${item.name || item.path || "artifact"}${item.path ? ` · ${item.path}` : ""}`)) : null),
          section("subtasks", "子任务", subtasks.length ? list(subtasks, (item) => h("li", { key: item.id }, `${item.done ? "☑" : "☐"} ${item.text || ""}`)) : null),
          section("relations", "关系与属性",
            (relations.length || blocked.length || task.dueDate || task.projectId) ? h(React.Fragment, null,
              blocked.length ? h("p", null, `前置：${blocked.map((entry) => `${entry.title || entry.id} (${entry.status || "?"})`).join("、")}`) : null,
              relations.length ? h("p", null, `关系：${relations.map((entry) => `${entry.type || "relation"}:${entry.taskId || entry.targetId || ""}`).join("、")}`) : null,
              task.dueDate ? h("p", null, `截止：${task.dueDate}`) : null,
              task.projectId ? h("p", null, `项目：${task.projectId}`) : null,
              task.origin ? h("p", null, `来源：${task.origin} · 创建者：${task.createdBy && task.createdBy.kind ? task.createdBy.kind : "—"} · 更新者：${task.updatedBy && task.updatedBy.kind ? task.updatedBy.kind : "—"}`) : null,
              task.legacyRefs && task.legacyRefs.length ? h("p", null, `来源记录：${task.legacyRefs.map((ref) => `${ref.system}:${ref.id}`).join("、")}`) : null) : h("p", null, "无附加关系。")),
            )))
          );
    }

    function SettingsPanel({ ledger, busy, onSave }) {
      const unified = ledger && ledger.settings && ledger.settings.unified ? ledger.settings.unified : {};
      const make = (source) => ({
        locale: source.locale || "zh", theme: source.theme || "auto", model: source.model || "",
        maxConcurrent: source.maxConcurrent ?? 3, defaultPermission: source.defaultPermission || "workspace-write",
        defaultIsolation: source.defaultIsolation || "none", scanEnabled: source.scanEnabled !== false,
        aiEnabled: source.aiEnabled === true, aiBudget: source.aiBudget ?? 10, doneColumnLimit: source.doneColumnLimit ?? 50,
      });
      const [form, setForm] = useState(() => make(unified));
      const serialized = JSON.stringify(unified);
      useEffect(() => { setForm(make(unified)); }, [serialized]);
      const update = (key, value) => setForm((previous) => ({ ...previous, [key]: value }));
      const field = (label, key, type = "text", extra = {}) => h("label", { className: "km-settings-field" },
        h("span", null, `${label} `), h("input", { type, "aria-label": label, name: key, value: form[key], checked: type === "checkbox" ? form[key] : undefined,
          onChange: (event) => update(key, type === "checkbox" ? event.target.checked : type === "number" ? Number(event.target.value) : event.target.value), ...extra }));
      const select = (label, key, options) => h("label", { className: "km-settings-field" },
        h("span", null, `${label} `), h("select", { "aria-label": label, name: key, value: form[key], className: "km-select", onChange: (event) => update(key, event.target.value) }, options.map(([value, text]) => h("option", { key: value, value }, text))));
      return h("section", { "data-section": "settings", "aria-label": "统一设置" },
        h("h3", null, "统一设置"),
        h("p", null, "任务未指定模型时使用这里的模型，留空则跟随 DSH 默认模型。扫描默认使用本地规则；开启 AI 研判后，会将会话摘要发送给所选模型。预算为每次扫描最多调用次数。"),
        h("div", { className: "km-settings-grid" },
        field("模型", "model", "text", { maxLength: 200, placeholder: "provider/model" }),
        field("最大并发", "maxConcurrent", "number", { min: 1, max: 16 }),
        select("默认权限", "defaultPermission", [["read-only", "read-only"], ["workspace-write", "workspace-write"], ["danger-full-access", "danger-full-access"]]),
        select("默认隔离", "defaultIsolation", [["none", "none"], ["worktree", "worktree"]]),
        field("扫描启用", "scanEnabled", "checkbox"),
        field("开启 AI 研判", "aiEnabled", "checkbox"),
        field("AI 预算", "aiBudget", "number", { min: 0, max: 100 }),
        field("完成列显示上限", "doneColumnLimit", "number", { min: 10, max: 500 }),
        select("语言", "locale", [["zh", "简体中文"], ["en", "English"]]),
        select("主题", "theme", [["auto", "跟随系统"], ["light", "浅色"], ["dark", "深色"]])),
        h("button", { type: "button", className: "km-btn km-btn-primary km-save-settings", disabled: busy, onClick: () => onSave({ ...form }) }, "保存设置"));
    }

    function Toolbar({ view, query, setQuery, blockedOnly, setBlockedOnly, sortBy, setSortBy, workspaceFilter, setWorkspaceFilter, workspaces }) {
      return h("div", { className: "km-toolbar", role: "search" },
        view !== "maintenance" ? h("input", { className: "km-search", type: "search", value: query, onChange: (event) => setQuery(event.target.value), placeholder: tr("搜索标题、ID 或描述"), "aria-label": "搜索任务" }) : null,
        h("select", { className: "km-select", value: workspaceFilter, onChange: (event) => setWorkspaceFilter(event.target.value), "aria-label": "按工作区筛选" },
          h("option", { value: "" }, tr("全部工作区")), workspaces.map((ws) => h("option", { key: ws.id, value: ws.id, title: ws.path || undefined }, ws.title || ws.path || displayId(ws.id)))),
        view !== "maintenance" ? h("label", { className: "km-toggle" }, h("input", { type: "checkbox", checked: blockedOnly, onChange: (event) => setBlockedOnly(event.target.checked) }), tr("只看阻塞")) : null,
        !["maintenance", "timeline", "schedule"].includes(view) ? h("select", { className: "km-select", value: sortBy, onChange: (event) => setSortBy(event.target.value), "aria-label": "排序" },
          h("option", { value: "updated" }, tr("最近更新")), h("option", { value: "priority" }, tr("优先级")), h("option", { value: "title" }, tr("标题"))) : null);
    }

    function Pager({ page, setPage, pageCount, total, pageSize }) {
      if (pageCount <= 1) return h("div", { className: "km-pager" }, `共 ${total} 条`);
      return h("div", { className: "km-pager" },
        h("button", { type: "button", className: "km-btn", disabled: page <= 1, onClick: () => setPage(page - 1), "aria-label": "上一页" }, "上一页"),
        h("span", null, `第 ${page} / ${pageCount} 页 · 共 ${total} 条`),
        h("button", { type: "button", className: "km-btn", disabled: page >= pageCount, onClick: () => setPage(page + 1), "aria-label": "下一页" }, "下一页"));
    }

    function useSchedule(execution = {}, creating = false) {
      const [mode, setMode] = useState("manual");
      const [cron, setCron] = useState(execution.cron || "");
      const [runAt, setRunAt] = useState(String(execution.runAt ?? ""));
      const [periodic, setPeriodic] = useState(execution.periodicCompletion || "spawn");
      // Keep drafts when switching modes, but never submit the inactive field.
      const showCron = !creating || mode === "periodic";
      const showTime = !creating || mode === "once";
      const expression = showCron ? cron.trim() : "";
      const time = showTime ? runAt.trim() : "";
      const scheduled = creating ? mode !== "manual" : !!(expression || time);
      const value = scheduled ? { mode: "scheduled",
        ...(expression ? { cron: expression, periodicCompletion: periodic } : {}),
        ...(time ? { runAt: creating ? Date.parse(time) : time } : {}) } : { mode: "claim" };
      let error = "";
      if (expression && time) error = "请只填 cron 或一次性运行时间中的一项。";
      else if (creating && mode === "once" && !(Date.parse(time) > Date.now())) error = "请选择未来的执行时间。";
      else if (creating && mode === "periodic" && expression.split(/\s+/).length !== 5) error = "请填写五段 cron 或选择常用周期。";
      else if (time && !Number.isFinite(Number(time)) && Number.isNaN(Date.parse(time))) error = "一次性运行时间无效。";
      const changed = cron !== (execution.cron || "") || runAt !== String(execution.runAt ?? "") || periodic !== (execution.periodicCompletion || "spawn");
      return { scheduled, value, changed, error, fields: h(React.Fragment, null,
        creating ? h("div", { className: "km-field" }, "执行方式",
          h("div", { className: "km-mode-picker", role: "group", "aria-label": "执行方式" },
            [["manual", "手动执行"], ["once", "定时执行"], ["periodic", "周期执行"]].map(([id, label]) =>
              h("button", { key: id, type: "button", "aria-pressed": mode === id, onClick: () => setMode(id) }, label)))) : null,
        showTime ? h("label", { className: "km-field" }, creating ? "执行时间（本地时间）" : "一次性运行时间（与 cron 二选一）",
          h("input", { type: creating ? "datetime-local" : "text", name: "runAt", "aria-label": "编辑 runAt", value: runAt, onChange: (e) => setRunAt(e.target.value), maxLength: 120, placeholder: "YYYY-MM-DD HH:mm 或毫秒时间戳" })) : null,
        showCron ? h("label", { className: "km-field" }, "周期执行（五段 cron）", h("input", { name: "cron", "aria-label": "编辑 cron", value: cron, onChange: (e) => setCron(e.target.value), maxLength: 120, placeholder: "如 0 9 * * 1-5" })) : null,
        creating && showCron ? h("div", { className: "km-actions" },
          [["每天 9:00", "0 9 * * *"], ["工作日 9:00", "0 9 * * 1-5"], ["每周一 9:00", "0 9 * * 1"]].map(([label, rule]) =>
            h("button", { type: "button", key: rule, className: "km-btn", "aria-pressed": expression === rule, onClick: () => setCron(rule) }, label))) : null,
        expression ? h("label", { className: "km-field" }, "周期完成策略", h("select", { name: "periodicCompletion", "aria-label": "周期完成策略", value: periodic, onChange: (e) => setPeriodic(e.target.value) }, h("option", { value: "spawn" }, "保留本卡并新建下一轮"), h("option", { value: "rearm" }, "回到待办等待下一轮"))) : null,
        !creating && scheduled ? h("small", { className: "km-field-wide" }, "仅待办任务会自动执行。两个时间字段均留空表示手动执行。") : null) };
    }

    function Dependencies({ tasks, workspaceId, taskId, ids, setIds }) {
      const choices = tasks.filter((row) => row.id !== taskId && row.workspaceId === workspaceId && !row.trashedAt && !["archived", "canceled"].includes(row.status));
      return h("div", { className: "km-field km-field-wide" },
        h("label", null, "前置任务（同工作区）", h("select", { "aria-label": "添加前置任务", value: "", onChange: (e) => { if (e.target.value) setIds([...ids, e.target.value]); } },
          h("option", { value: "" }, "选择任务，前置任务交付后才能启动"),
          choices.filter((row) => !ids.includes(row.id)).map((row) => h("option", { key: row.id, value: row.id }, `${row.title} · ${statusLabel(row.status)}`)))),
        ids.map((id) => h("button", { key: id, type: "button", className: "km-btn", onClick: () => setIds(ids.filter((value) => value !== id)) }, `移除前置：${tasks.find((row) => row.id === id)?.title || id} ×`)));
    }

    // Host services are optional; keep manual entry available even if a catalog fails to load.
    function useTaskCatalogs() {
      const [models, setModels] = useState([]);
      const [presets, setPresets] = useState([]);
      useEffect(() => {
        let active = true;
        const service = (key) => runtimeCtx?.get?.(key) ?? runtimeCtx?.[key];
        async function load(sources, map, set) {
          for (const source of sources) {
            try {
              const response = await source();
              if (!active) return;
              const rows = map(response?.result?.value ?? response?.value ?? response);
              if (rows?.length) { set(rows); return; }
            } catch { /* try the next host interface */ }
          }
        }
        void load([
          () => service("modelDirectories")?.catalog?.load?.(),
          () => service("remote")?.session?.modelCatalog?.(),
          () => service("remote")?.llm?.models?.({}),
          () => service("connection")?.api?.llm?.models?.({}),
        ], (data) => data?.groups?.flatMap((group) => group.models.map((item) => ({ id: `${group.id}/${item.id}`, name: item.name }))), setModels);
        void load([() => service("remote")?.agentPresets?.list?.()], (data) => data?.presets, setPresets);
        return () => { active = false; };
      }, []);
      return { models, presets };
    }

    function NewTaskDialog({ workspaces, tasks, defaults, initialWorkspace, initialStatus = "backlog", initialDueDate = "", busy, onClose, onCreate }) {
      const dialogRef = useRef(null);
      const catalogId = React.useId();
      const { models, presets } = useTaskCatalogs();
      const [title, setTitle] = useState("");
      const [dueDate, setDueDate] = useState(initialDueDate);
      const [description, setDescription] = useState("");
      const [criteria, setCriteria] = useState("");
      const [checklistText, setChecklistText] = useState("");
      const [status, setStatus] = useState(initialStatus === "todo" ? "todo" : "backlog");
      const [priority, setPriority] = useState("P2");
      const [workspaceId, setWorkspaceId] = useState(initialWorkspace || workspaces[0]?.id || "inbox");
      const [blockedBy, setBlockedBy] = useState([]);
      const schedule = useSchedule({}, true);
      const [modelInput, setModelInput] = useState("");
      const [promptText, setPromptText] = useState("");
      const [presetId, setPresetId] = useState("");
      const [permission, setPermission] = useState(defaults?.defaultPermission || "workspace-write");
      const [isolation, setIsolation] = useState(defaults?.defaultIsolation || "none");
      const [subagent, setSubagent] = useState("");
      const [submitting, setSubmitting] = useState(false);
      const [error, setError] = useState("");
      React.useLayoutEffect(() => {
        const dialog = dialogRef.current;
        dialog.showModal();
        dialog.querySelector('[name="title"]').focus();
        return () => dialog.close();
      }, []);
      const checklist = checklistText.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
      const hint = schedule.scheduled
        ? status === "backlog" ? "待规划任务不会自动运行，移至待办后才会按计划执行。" : "到达计划时间后，将按所选权限自动执行。"
        : "创建后不会自动执行。";
      const submit = async (event) => {
        event.preventDefault();
        if (submitting || busy) return;
        if (!title.trim()) { setError("请填写任务标题。"); return; }
        let model;
        if (modelInput.trim()) {
          const slash = modelInput.indexOf("/");
          const provider = slash > 0 ? modelInput.slice(0, slash).trim() : "";
          const modelName = slash > 0 ? modelInput.slice(slash + 1).trim() : "";
          if (!provider || !modelName) { setError("模型格式应为 provider/model。"); return; }
          model = { provider, model: modelName };
        }
        if (schedule.error) { setError(schedule.error); return; }
        if (workspaces.length && !workspaces.some((ws) => ws.id === workspaceId)) { setError("请选择有效工作区。"); return; }
        if (checklist.length > 30 || checklist.some((item) => item.length > 200)) { setError("验收清单最多 30 项，每项不超过 200 字。"); return; }
        setSubmitting(true); setError("");
        const failure = await onCreate({ title: title.trim(), description: description.trim(), workspaceId, status, priority,
          blockedBy, ...(dueDate ? { dueDate } : {}), ...(schedule.scheduled ? { execution: schedule.value } : {}),
          ...(promptText.trim() ? { prompt: promptText.trim() } : {}),
          ...(model ? { model } : {}),
          ...(presetId.trim() ? { presetId: presetId.trim() } : {}),
          ...(subagent ? { subagent } : {}),
          permission, isolation,
          ...(criteria.trim() ? { acceptanceCriteria: criteria.trim() } : {}), ...(checklist.length ? { checklist } : {}) });
        setSubmitting(false);
        if (failure) setError(failure); else onClose();
      };
      const field = (label, control) => h("label", { className: "km-field" }, label, control);
      const pair = (...children) => h("div", { className: "km-composer-pair" }, ...children);
      const options = (items) => items.map(([value, label]) => h("option", { key: value, value }, label));
      const catalog = (name, label, value, change, choices, placeholder) => field(label, h(React.Fragment, null,
        h("input", { name, list: catalogId + name, "aria-label": label, value, onChange: (e) => change(e.target.value), maxLength: name === "model" ? 200 : 100, placeholder }),
        h("datalist", { id: catalogId + name }, options(choices.map((item) => [item.id, item.name || item.id])))));
      const workspace = workspaces.find((ws) => ws.id === workspaceId);
      return h("dialog", { className: "km-modal km-composer", ref: dialogRef, "aria-label": "新建任务",
        onCancel: (event) => { event.preventDefault(); if (!submitting) onClose(); } },
        h("form", { onSubmit: submit, onChange: () => setError(""), onClick: (event) => {
          if (event.target.closest("button[type=button]")) setError("");
        }, onKeyDown: (event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !event.nativeEvent.isComposing) {
            event.preventDefault();
            event.currentTarget.requestSubmit();
          }
        } },
          h("header", { className: "km-composer-top" },
            h("span", { className: "km-app-tile" }, h(KanbanIcon, { size: 19 })),
            h("h2", null, "新建任务"),
            h("small", null, workspace?.title || workspace?.path || displayId(workspaceId)),
            h("button", { type: "button", className: "km-composer-close", "aria-label": "关闭新建任务", disabled: submitting, onClick: onClose },
              h("svg", { width: 16, height: 16, viewBox: "0 0 16 16", "aria-hidden": true }, h("path", { d: "m3 3 10 10M3 13 13 3", stroke: "currentColor", strokeWidth: 1.6, strokeLinecap: "round" })))),
          h("div", { className: "km-composer-body" },
            h("div", { className: "km-composer-options" },
              field(h("span", null, "任务标题 ", h("em", { "aria-hidden": true }, "*")),
                h("input", { name: "title", "aria-label": "任务标题", value: title, onChange: (e) => setTitle(e.target.value), maxLength: 300, required: true, placeholder: "用一句话说明要完成的事" })),
              pair(
                field("工作区", h("select", { name: "workspaceId", "aria-label": "任务工作区", value: workspaceId, onChange: (e) => { setWorkspaceId(e.target.value); setBlockedBy([]); } },
                  options(workspaces.length ? workspaces.map((ws) => [ws.id, ws.title || ws.path || displayId(ws.id)]) : [["inbox", "inbox"]]))),
                field("初始状态", h("select", { name: "status", value: status, onChange: (e) => setStatus(e.target.value) }, options([["backlog", "待规划"], ["todo", "待办"]])))),
              pair(
                field("优先级", h("select", { name: "priority", "aria-label": "任务优先级", value: priority, onChange: (e) => setPriority(e.target.value) },
                  options(["P0", "P1", "P2", "P3"].map((value) => [value, priorityLabel(value)])))),
                field(tr("截止日期"), h("input", { name: "dueDate", type: "date", value: dueDate, onChange: (event) => setDueDate(event.target.value) }))),
              h(Dependencies, { tasks, workspaceId, ids: blockedBy, setIds: setBlockedBy }),
              pair(
                catalog("model", "任务模型", modelInput, setModelInput, models, "跟随工作区默认模型"),
                catalog("presetId", "执行预设", presetId, setPresetId, presets, "跟随宿主默认预设")),
              pair(
                field("执行权限", h("select", { name: "permission", value: permission, onChange: (e) => setPermission(e.target.value) },
                  options(["read-only", "workspace-write", "danger-full-access"].map((value) => [value, permissionText(value)])))),
                field("隔离方式", h("select", { name: "isolation", value: isolation, onChange: (e) => setIsolation(e.target.value) },
                  options([["none", "不隔离"], ["worktree", "Git worktree"]])))),
              field("子智能体", h("select", { name: "subagent", "aria-label": "子智能体", value: subagent, onChange: (e) => setSubagent(e.target.value) },
                options([["", "不使用子智能体"], ["codex", "Codex 子智能体"], ["claude-code", "Claude Code 子智能体"]]))),
              schedule.fields),
            h("div", { className: "km-composer-notes" },
              field("任务描述", h("textarea", { name: "description", value: description, onChange: (e) => setDescription(e.target.value), maxLength: 8000, placeholder: "任务背景、目标和范围" })),
              field("执行提示词", h("textarea", { name: "prompt", value: promptText, onChange: (e) => setPromptText(e.target.value), maxLength: 8000, placeholder: "交给 Agent 的具体指令，留空使用描述或标题" })),
              field("验收标准", h("textarea", { name: "acceptanceCriteria", value: criteria, onChange: (e) => setCriteria(e.target.value), placeholder: "怎样的结果可以验收通过？" })),
              field(h("span", { className: "km-between" }, "验收清单", h("small", null, `${checklist.length} / 30`)),
                h("textarea", { name: "checklist", "aria-label": "验收清单", value: checklistText, onChange: (e) => setChecklistText(e.target.value), placeholder: "每行一项，最多 30 项" })))),
          h("footer", { className: "km-composer-foot" },
            h("span", { className: "km-composer-hint", role: error ? "alert" : "status" }, error || hint),
            h("button", { type: "button", className: "km-btn", disabled: submitting, onClick: onClose }, "取消"),
            h("button", { type: "submit", className: "km-btn km-btn-primary", "data-action": "submit-new-task", title: "创建任务（⌘ / Ctrl + Enter）", disabled: busy || submitting || !title.trim() }, submitting ? "创建中…" : "创建任务"))));
    }

    function EditTaskDialog({ task, tasks, busy, onClose, onSave }) {
      const dialogRef = useRef(null);
      const catalogId = React.useId();
      const { models, presets } = useTaskCatalogs();
      const [title, setTitle] = useState(task.title || "");
      const [dueDate, setDueDate] = useState(task.dueDate?.slice(0, 10) || "");
      const [description, setDescription] = useState(task.description || "");
      const [promptText, setPromptText] = useState(task.prompt || "");
      const [priority, setPriority] = useState(task.priority || "P2");
      const [criteria, setCriteria] = useState(task.acceptanceCriteria || "");
      const [modelInput, setModelInput] = useState(task.model ? `${task.model.provider}/${task.model.model}` : "");
      const [presetId, setPresetId] = useState(task.presetId || "");
      const [permission, setPermission] = useState(task.permission || "workspace-write");
      const [isolation, setIsolation] = useState(task.isolation || "none");
      const [subagent, setSubagent] = useState(task.subagent || "");
      const schedule = useSchedule(task.execution || {});
      const [blockedBy, setBlockedBy] = useState(task.blockedBy || []);
      const [blocked, setBlocked] = useState(!!task.blocked);
      const [waitingForHuman, setWaiting] = useState(!!task.waitingForHuman);
      const [waitingReason, setReason] = useState(task.waitingReason || "");
      const [submitting, setSubmitting] = useState(false);
      const [error, setError] = useState("");
      React.useLayoutEffect(() => {
        const dialog = dialogRef.current;
        dialog.showModal();
        dialog.querySelector('[name="title"]').focus();
        return () => dialog.close();
      }, []);
      const submit = async (event) => {
        event.preventDefault();
        if (submitting || busy) return;
        if (!title.trim()) { setError("请填写任务标题。"); return; }
        let model = null;
        if (modelInput.trim()) {
          const slash = modelInput.indexOf("/");
          const provider = slash > 0 ? modelInput.slice(0, slash).trim() : "";
          const modelName = slash > 0 ? modelInput.slice(slash + 1).trim() : "";
          if (!provider || !modelName) { setError("模型格式应为 provider/model。"); return; }
          model = { provider, model: modelName };
        }
        if (schedule.changed && schedule.error) { setError(schedule.error); return; }
        if (model && model.provider === task.model?.provider && model.model === task.model.model) model = task.model;
        setSubmitting(true); setError("");
        const ok = await onSave(task, {
          title: title.trim(), description: description.trim(), prompt: promptText.trim(),
          priority, acceptanceCriteria: criteria.trim(), model, presetId: presetId.trim(),
          permission, isolation, subagent: subagent || null, blocked, waitingForHuman, waitingReason: waitingReason.trim(),
          ...(dueDate !== (task.dueDate?.slice(0, 10) || "") ? { dueDate: dueDate || null } : {}),
          ...(blockedBy !== task.blockedBy && (blockedBy.length || task.blockedBy?.length) ? { blockedBy } : {}),
          ...(schedule.changed ? { execution: schedule.value } : {}),
        });
        setSubmitting(false);
        if (ok) onClose(); else setError("保存失败，请查看页面提示。");
      };
      const field = (label, control) => h("label", { className: "km-field" }, label, control);
      const pair = (...children) => h("div", { className: "km-composer-pair" }, ...children);
      const options = (items) => items.map(([value, label]) => h("option", { key: value, value }, label));
      const catalog = (name, label, value, change, choices, placeholder) => field(label, h(React.Fragment, null,
        h("input", { name, list: catalogId + name, "aria-label": label, value, onChange: (e) => change(e.target.value), maxLength: name === "model" ? 200 : 100, placeholder }),
        h("datalist", { id: catalogId + name }, options(choices.map((item) => [item.id, item.name || item.id])))));
      return h("dialog", { className: "km-modal km-composer", ref: dialogRef, "aria-label": "编辑任务",
        onCancel: (event) => { event.preventDefault(); if (!submitting) onClose(); } },
        h("form", { onSubmit: submit, onChange: () => setError(""), onClick: (event) => {
          if (event.target.closest("button[type=button]")) setError("");
        }, onKeyDown: (event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !event.nativeEvent.isComposing) {
            event.preventDefault();
            event.currentTarget.requestSubmit();
          }
        } },
          h("header", { className: "km-composer-top" },
            h("span", { className: "km-app-tile" }, h(KanbanIcon, { size: 19 })),
            h("h2", null, "编辑任务"),
            h("small", null, task.title || task.id),
            h("button", { type: "button", className: "km-composer-close", "aria-label": "关闭编辑任务", disabled: submitting, onClick: onClose },
              h("svg", { width: 16, height: 16, viewBox: "0 0 16 16", "aria-hidden": true }, h("path", { d: "m3 3 10 10M3 13 13 3", stroke: "currentColor", strokeWidth: 1.6, strokeLinecap: "round" })))),
          h("div", { className: "km-composer-body" },
            h("div", { className: "km-composer-options" },
              field(h("span", null, "任务标题 ", h("em", { "aria-hidden": true }, "*")),
                h("input", { name: "title", "aria-label": "任务标题", value: title, onChange: (e) => setTitle(e.target.value), maxLength: 300, required: true, placeholder: "用一句话说明要完成的事" })),
              pair(
                field("优先级", h("select", { name: "priority", "aria-label": "任务优先级", value: priority, onChange: (e) => setPriority(e.target.value) }, options(["P0", "P1", "P2", "P3"].map((p) => [p, priorityLabel(p)])))),
                field(tr("截止日期"), h("input", { name: "dueDate", type: "date", value: dueDate, onChange: (event) => setDueDate(event.target.value) }))),
              h(Dependencies, { tasks, workspaceId: task.workspaceId, taskId: task.id, ids: blockedBy, setIds: setBlockedBy }),
              pair(
                catalog("model", "任务模型", modelInput, setModelInput, models, "跟随工作区默认模型"),
                catalog("presetId", "执行预设", presetId, setPresetId, presets, "跟随宿主默认预设")),
              pair(
                field("执行权限", h("select", { name: "permission", "aria-label": "执行权限", value: permission, onChange: (e) => setPermission(e.target.value) }, options(["read-only", "workspace-write", "danger-full-access"].map((value) => [value, permissionText(value)])))),
                field("隔离方式", h("select", { name: "isolation", "aria-label": "隔离方式", value: isolation, onChange: (e) => setIsolation(e.target.value) }, options([["none", "不隔离"], ["worktree", "Git worktree"]])))),
              field("子智能体", h("select", { name: "subagent", "aria-label": "子智能体", value: subagent, onChange: (e) => setSubagent(e.target.value) }, options([["", "不使用子智能体"], ["codex", "Codex 子智能体"], ["claude-code", "Claude Code 子智能体"]]))),
              h("div", { className: "km-field" }, h("span", null, "状态标记"),
                h("div", { className: "km-actions" },
                  h("label", { className: "km-toggle" }, h("input", { type: "checkbox", checked: blocked, onChange: (e) => setBlocked(e.target.checked) }), "阻塞执行"),
                  h("label", { className: "km-toggle" }, h("input", { type: "checkbox", checked: waitingForHuman, onChange: (e) => setWaiting(e.target.checked) }), "等待人工处理")),
                waitingForHuman ? h("input", { "aria-label": "等待原因", value: waitingReason, onChange: (e) => setReason(e.target.value), placeholder: "等待原因" }) : null),
              schedule.fields),
            h("div", { className: "km-composer-notes" },
              field("任务描述", h("textarea", { name: "description", "aria-label": "任务描述", value: description, onChange: (e) => setDescription(e.target.value), maxLength: 8000, placeholder: "任务背景、目标和范围" })),
              field("执行提示词", h("textarea", { name: "prompt", "aria-label": "执行提示词", value: promptText, onChange: (e) => setPromptText(e.target.value), maxLength: 8000, placeholder: "交给 Agent 的具体指令，留空使用描述或标题" })),
              field("验收标准", h("textarea", { name: "acceptanceCriteria", "aria-label": "验收标准", value: criteria, onChange: (e) => setCriteria(e.target.value), placeholder: "怎样的结果可以验收通过？" })))),
          h("footer", { className: "km-composer-foot" },
            h("span", { className: "km-composer-hint", role: error ? "alert" : "status" }, error || "保存后会更新任务并记录版本。"),
            h("button", { type: "button", className: "km-btn", disabled: submitting, onClick: onClose }, "取消"),
            h("button", { type: "submit", className: "km-btn km-btn-primary", "data-action": "submit-edit-task", title: "保存任务（⌘ / Ctrl + Enter）", disabled: busy || submitting || !title.trim() }, submitting ? "保存中…" : "保存任务"))));
    }

    function TransferPanel({ busy, onChanged, onNotify, workspaces = [], createWorkspace }) {
      const [text, setText] = useState("");
      const fileInput = useRef(null);
      const [mode, setMode] = useState("merge");
      const [preview, setPreview] = useState(null);
      const [workspaceMaps, setWorkspaceMaps] = useState({});
      const [working, setWorking] = useState(false);
      const [error, setError] = useState("");
      const [confirmingApply, setConfirmingApply] = useState(false);
      const previewSeq = useRef(0);
      const post = async (path, body) => {
        const response = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok || payload.ok === false) throw new Error(payload.message || payload.error || `请求失败（${response.status}）`);
        return payload;
      };
      const mapPayload = (entries) => Object.fromEntries(Object.entries(entries || {}).flatMap(([from, entry]) =>
        entry && typeof entry.target === "string" && entry.target ? [[from, entry.target]] : []));
      const resetInput = (value) => {
        if (fileInput.current) fileInput.current.value = "";
        previewSeq.current += 1;
        setText(value);
        setPreview(null);
        setWorkspaceMaps({});
        setError("");
      };
      const chooseFile = async (event) => {
        const file = event.target.files?.[0];
        if (!file) return;
        setWorking(true);
        previewSeq.current += 1;
        setPreview(null);
        setWorkspaceMaps({});
        setError("");
        setText("");
        try { setText(await file.text()); }
        catch { setError("无法读取文件，请重新选择或粘贴 JSON。"); }
        finally { setWorking(false); }
      };
      const previewRequest = async (entries, modeValue, textValue) => {
        if (!String(textValue || "").trim()) return;
        const seq = ++previewSeq.current;
        setWorking(true);
        setError("");
        try {
          const payload = await post("/kanban-master/api/import/preview", { input: textValue, mode: modeValue, workspaceMap: mapPayload(entries) });
          if (seq !== previewSeq.current) return;
          const nextPreview = payload.preview;
          setPreview(nextPreview);
          setWorkspaceMaps((current) => {
            if (!nextPreview?.ok) return current;
            const next = { ...current };
            for (const ws of nextPreview.missingWorkspaces || []) {
              if (!next[ws.id]) next[ws.id] = { mode: "merge", target: "", path: "", title: "" };
            }
            return next;
          });
        } catch (cause) {
          if (seq !== previewSeq.current) return;
          setError(cause instanceof Error ? cause.message : String(cause));
          setPreview(null);
        } finally {
          if (seq === previewSeq.current) setWorking(false);
        }
      };
      const previewNow = async () => { if (!text.trim() || working) return; await previewRequest(workspaceMaps, mode, text); };
      const updateMap = (id, patch, previewAfter = false) => {
        const next = { ...workspaceMaps, [id]: { mode: "merge", target: "", path: "", title: "", ...(workspaceMaps[id] || {}), ...patch } };
        setWorkspaceMaps(next);
        setError("");
        if (previewAfter) void previewRequest(next, mode, text);
      };
      const createForImport = async (id) => {
        const entry = workspaceMaps[id] || { mode: "create", target: "", path: "", title: "" };
        const pathValue = String(entry.path || "").trim();
        if (!pathValue) { setError("请填写新工作区路径。"); return; }
        if (working || busy || typeof createWorkspace !== "function") return;
        setWorking(true);
        setError("");
        try {
          const created = await createWorkspace({ path: pathValue, ...(String(entry.title || "").trim() ? { title: String(entry.title).trim() } : {}) });
          const next = { ...workspaceMaps, [id]: { ...entry, mode: "create", target: created.id } };
          setWorkspaceMaps(next);
          await previewRequest(next, mode, text);
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : String(cause));
          setWorking(false);
        }
      };
      const pickForImport = async (id) => {
        if (working || busy) return;
        try {
          const picked = await pickSystemDirectory();
          if (picked) updateMap(id, { path: picked });
        } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
      };
      const applyNow = async () => {
        if (working || busy || !preview?.ok || (preview.missingWorkspaces || []).length > 0) return;
        setWorking(true);
        setError("");
        try {
          const { result } = await post("/kanban-master/api/import/apply", { input: text, mode, workspaceMap: mapPayload(workspaceMaps) });
          resetInput("");
          onNotify(`已导入：新增 ${result.added.length}，更新 ${result.updated.length}，未变 ${result.unchanged.length}。`);
          await onChanged();
        } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
        finally { setWorking(false); }
      };
      const missing = preview?.ok ? (preview.missingWorkspaces || []) : [];
      const workspaceLabel = (id) => { const row = workspaces.find((item) => item.id === id); return row ? (row.title || row.path || displayId(id)) : displayId(id); };
      return h(React.Fragment, null,
        h("section", { "data-section": "transfer", "aria-label": "导入导出" },
        h("h3", null, "导入 / 导出"),
        h("p", null, "仅支持导入 Kanban Master 导出的 JSON 或本插件的 v3 台账备份。CSV 只用于查看，不能导入。"),
        h("div", { className: "km-actions" },
          h("a", { className: "km-btn", style: { textDecoration: "none" }, href: "/kanban-master/api/export?format=json", download: "dsh-kanban-master-export.json" }, "导出 JSON"),
          h("a", { className: "km-btn", style: { textDecoration: "none" }, href: "/kanban-master/api/export?format=csv", download: "dsh-kanban-master-export.csv" }, "导出 CSV")),
        h("div", { className: "km-actions", style: { marginTop: "10px", alignItems: "center" } },
          h("input", { ref: fileInput, type: "file", accept: ".json,application/json", "aria-label": "选择导入文件", disabled: working, onChange: chooseFile }),
          h("select", { className: "km-select", "aria-label": "导入模式", value: mode, disabled: working, onChange: (e) => { setMode(e.target.value); setPreview(null); setWorkspaceMaps({}); setError(""); } }, h("option", { value: "merge" }, "合并任务"), h("option", { value: "replace" }, "替换整个台账"))),
        mode === "replace"
          ? h("p", { className: "km-red" }, "替换会覆盖当前设置，并移除文件中没有的任务。请先导出 JSON 备份。")
          : h("p", null, "合并会覆盖同 ID 的任务，保留其他任务和当前设置。"),
        h("textarea", { className: "km-select", "aria-label": "导入 JSON 内容", placeholder: "也可以把导出的 JSON 粘贴到这里…", disabled: working, value: text, onChange: (e) => resetInput(e.target.value) }),
        h("div", { className: "km-actions", style: { marginTop: "8px" } },
          h("button", { type: "button", className: "km-btn", disabled: working || busy || !text.trim(), onClick: () => void previewNow() }, "预览导入"),
          h("button", { type: "button", className: "km-btn km-btn-primary", disabled: working || busy || !preview?.ok || missing.length > 0, onClick: () => setConfirmingApply(true) }, "确认导入")),
        error ? h("div", { className: "km-import-preview km-red", role: "alert" }, error) : null,
        preview ? h("div", { className: "km-import-preview", role: "status" }, preview.ok
          ? `${mode === "replace" ? "替换" : "合并"}模式：待导入 ${preview.incomingTasks} 张 · 新增 ${preview.added.length} · 更新 ${preview.updated.length} · 未变 ${preview.unchanged.length}${mode === "replace" ? ` · 移除 ${preview.removedCount}` : ""}${preview.attachmentsOmitted ? ` · 附件元数据 ${preview.attachmentsOmitted}` : ""}${missing.length ? ` · 本机不存在工作区 ${missing.map((ws) => ws.id).join("、")}` : ""}`
          : `无法导入：${preview.error || "未知错误"}`) : null,
        missing.length ? h("div", { className: "km-import-workspaces", role: "group", "aria-label": "本机不存在的工作区" },
          h("strong", null, `本机不存在的工作区（${missing.length}）`),
          h("small", null, "选择合并到已有工作区，或创建新工作区后再导入。"),
          missing.map((ws) => {
            const entry = workspaceMaps[ws.id] || { mode: "merge", target: "", path: "", title: "" };
            return h("div", { key: ws.id, className: "km-import-workspace", "data-missing-import-workspace": ws.id },
              h("div", { className: "km-between" },
                h("span", null, h("code", null, ws.id), ` · ${ws.count} 个任务`),
                h("span", { className: "km-chip km-red" }, "本机不存在")),
              h("div", { className: "km-import-workspace-row" },
                h("select", { className: "km-select", "aria-label": `处理方式 ${ws.id}`, "data-action": "import-workspace-mode", value: entry.mode, disabled: working || busy, onChange: (e) => updateMap(ws.id, { mode: e.target.value, target: "" }, true) },
                  h("option", { value: "merge" }, "合并到已有工作区"),
                  h("option", { value: "create" }, "创建新工作区"))),
              entry.mode === "merge"
                ? h("div", { className: "km-import-workspace-row" },
                    workspaces.length
                      ? h(React.Fragment, null,
                          h("select", { className: "km-select", "aria-label": `合并到工作区 ${ws.id}`, "data-action": "import-workspace-target", value: entry.target || "", disabled: working || busy, onChange: (e) => updateMap(ws.id, { target: e.target.value }, true) },
                            h("option", { value: "" }, "选择已有工作区…"),
                            workspaces.map((row) => h("option", { key: row.id, value: row.id }, row.title || row.path || displayId(row.id)))),
                          entry.target ? h("span", { className: "km-chip km-ok" }, `→ ${workspaceLabel(entry.target)}`) : null)
                      : h("small", null, "本机暂无可合并的已有工作区，请创建新工作区。"))
                : h("div", { className: "km-import-workspace-row" },
                    h("input", { type: "text", className: "km-select", "aria-label": `新工作区路径 ${ws.id}`, "data-action": "import-create-workspace-path", placeholder: "/path/to/project", value: entry.path || "", disabled: working || busy || !!entry.target, onChange: (e) => updateMap(ws.id, { path: e.target.value }) }),
                    h("button", { type: "button", className: "km-btn", "data-action": "import-pick-workspace-path", "aria-label": `选择系统目录 ${ws.id}`, disabled: working || busy || !!entry.target, onClick: () => void pickForImport(ws.id) }, "选择目录"),
                    h("input", { type: "text", className: "km-select", "aria-label": `新工作区标题 ${ws.id}`, "data-action": "import-create-workspace-title", placeholder: "标题（可选）", value: entry.title || "", disabled: working || busy || !!entry.target, onChange: (e) => updateMap(ws.id, { title: e.target.value }) }),
                    h("button", { type: "button", className: "km-btn", "data-action": "import-create-workspace", disabled: working || busy || !!entry.target || !(entry.path || "").trim(), onClick: () => void createForImport(ws.id) }, entry.target ? "已创建" : "新建工作区")));
          })) : null),
        confirmingApply ? h(ConfirmModal, {
          title: "确认导入",
          message: mode === "replace" ? "替换会覆盖当前设置并移除文件中没有的任务，确定继续吗？" : "合并会覆盖同 ID 的任务，确定继续吗？",
          confirmLabel: mode === "replace" ? "确认替换" : "确认合并",
          confirmAction: "confirm-import-apply",
          cancelAction: "cancel-import-apply",
          busy: working || busy,
          onConfirm: () => { setConfirmingApply(false); void applyNow(); },
          onCancel: () => { if (!working && !busy) setConfirmingApply(false); },
        }) : null);
    }

    function BackupsPanel({ revision, busy, onChanged, onNotify }) {
      const [backups, setBackups] = useState([]);
      const [error, setError] = useState("");
      const [working, setWorking] = useState(false);
      const [pendingRestore, setPendingRestore] = useState(null);
      const loadBackups = async () => {
        try {
          const payload = await requestJson("/kanban-master/api/command", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op: "backup.list", payload: {} }) });
          setBackups((payload.data && payload.data.backups) || []);
          setError("");
        } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
      };
      useEffect(() => { void loadBackups(); }, [revision]);
      const restore = async (file) => {
        if (working || busy) return;
        setWorking(true);
        try {
          await requestJson("/kanban-master/api/command", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op: "backup.restore", payload: { file } }) });
          onNotify(`已恢复备份：${String(file).split("/").pop()}`);
          await onChanged();
        } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
        finally { setWorking(false); }
      };
      const recent = backups.slice().reverse().slice(0, 10);
      return h(React.Fragment, null,
        h("section", { "data-section": "backups", "aria-label": "备份与恢复" },
        h("h3", null, `备份与恢复（${backups.length}）`),
        h("p", null, "系统会定期自动生成备份（导入、恢复前也会强制备份）；恢复会把账本回滚到该备份并重新递增 revision。"),
        recent.length === 0 ? h("p", null, "还没有可用备份。") : h("ul", { className: "km-list" }, recent.map((file) => h("li", { key: file, className: "km-row" },
          h("span", { className: "km-inline" }, String(file).split("/").pop()),
          h("button", { type: "button", className: "km-btn", "data-action": "backup-restore", disabled: working || busy, onClick: () => setPendingRestore(file) }, "恢复")))),
        error ? h("div", { role: "alert", className: "km-red" }, error) : null),
        pendingRestore ? h(ConfirmModal, {
          title: "恢复备份",
          message: `确定将账本恢复到备份 ${String(pendingRestore).split("/").pop()} 吗？恢复会回滚当前账本到该备份。`,
          confirmLabel: "确认恢复",
          confirmAction: "confirm-backup-restore",
          cancelAction: "cancel-backup-restore",
          busy: working || busy,
          onConfirm: () => { const file = pendingRestore; setPendingRestore(null); void restore(file); },
          onCancel: () => { if (!working && !busy) setPendingRestore(null); },
        }) : null);
    }

    function BoardPage({ embedded = false } = {}) {
      const initialUi = useMemo(() => readUiState(), []);
      const queryView = readViewFromUrl();
      const [state, setState] = useState({ loading: true, error: null, ledger: null, revision: 0, workspaces: [], workspacesKnown: false });
      const [view, setView] = useState(() => (VIEWS.some(([id]) => id === queryView) ? queryView : (VIEWS.some(([id]) => id === initialUi.view) ? initialUi.view : "board")));
      const [query, setQuery] = useState(() => typeof initialUi.query === "string" ? initialUi.query : "");
      const [blockedOnly, setBlockedOnly] = useState(() => initialUi.blockedOnly === true);
      const [sortBy, setSortBy] = useState(() => ["updated", "priority", "title"].includes(initialUi.sortBy) ? initialUi.sortBy : "updated");
      const [workspaceFilter, setWorkspaceFilter] = useState(() => typeof initialUi.workspaceFilter === "string" ? initialUi.workspaceFilter : "");
      const [page, setPage] = useState(() => Number.isInteger(initialUi.page) && initialUi.page > 0 ? initialUi.page : 1);
      const [focusId, setFocusId] = useState(() => new URLSearchParams(window.location.search).get("task"));
      const [toast, setToast] = useState("");
      const [pendingTrash, setPendingTrash] = useState(null);
      const [busy, setBusy] = useState(false);
      const dragging = useRef(null);
      const [dropTarget, setDropTarget] = useState(null);
      const [groupWorkspaceId, setGroupWorkspaceId] = useState("");
      const [collapsedGroups, setCollapsedGroups] = useState(() => new Set(Array.isArray(initialUi.collapsedGroups) ? initialUi.collapsedGroups.filter((value) => typeof value === "string") : []));
      const [expandedTrashGroups, setExpandedTrashGroups] = useState(() => new Set());
      const [doneRange, setDoneRange] = useState(() => DONE_RANGE_OPTIONS.some(([value]) => value === initialUi.doneRange) ? initialUi.doneRange : "1d");
      const [createStatus, setCreateStatus] = useState(null);
      const [createDueDate, setCreateDueDate] = useState("");
      const [editTask, setEditTask] = useState(null);
      const [preview, setPreview] = useState(null);
      const [scanning, setScanning] = useState(false);
      const [scanResult, setScanResult] = useState(null);
      const [showAllDone, setShowAllDone] = useState(false);
      const [doneCollapsed, setDoneCollapsed] = useState(() => initialUi.doneCollapsed === true);
      const pageSize = 24;
      const sessionEdits = useRef(new Map());
      const tasksRef = useRef([]);
      const stateRef = useRef(null);
      stateRef.current = state;

      const load = useCallback(async (quiet = false) => {
        if (!quiet) setState((previous) => ({ ...previous, loading: true, error: null }));
        try {
          const payload = await requestJson("/kanban-master/api/state");
          setState((current) => current.revision > payload.revision ? current : {
            loading: false, error: null, ledger: payload.ledger, revision: payload.revision,
            executionRuntime: payload.executionRuntime, scanRunning: payload.scanRunning, groupPlans: payload.groupPlans || [], dependencyBlocks: payload.dependencyBlocks,
            workspaces: Array.isArray(payload.workspaces) ? payload.workspaces : [],
            workspacesKnown: payload.workspacesKnown === true,
          });
          return payload;
        } catch (error) {
          setState((previous) => ({ ...previous, loading: false, error: error instanceof Error ? error.message : String(error) }));
          return null;
        }
      }, []);

      const refreshIncremental = useCallback(async () => {
        const current = stateRef.current;
        if (!current || !current.ledger || !Number.isInteger(current.revision)) {
          await load(true);
          return;
        }
        try {
          const payload = await requestJson(`/kanban-master/api/changes?since=${current.revision}`);
          if (payload && payload.resync === false && Number.isInteger(payload.revision)) {
            setState((previous) => {
              if (!previous.ledger || payload.revision <= previous.revision) return previous;
              const deleted = new Set(Array.isArray(payload.deleted) ? payload.deleted : []);
              const incoming = Array.isArray(payload.tasks) ? payload.tasks : [];
              const nextTasks = previous.ledger.tasks.filter((task) => !deleted.has(task.id)).slice();
              const indexById = new Map(nextTasks.map((task, index) => [task.id, index]));
              for (const task of incoming) {
                const index = indexById.get(task.id);
                if (index === undefined) {
                  indexById.set(task.id, nextTasks.length);
                  nextTasks.push(task);
                } else {
                  nextTasks[index] = task;
                }
              }
              return {
                ...previous,
                loading: false,
                error: null,
                revision: payload.revision,
                ledger: { ...previous.ledger, revision: payload.revision, tasks: nextTasks },
                ...(Array.isArray(payload.dependencyBlocks) ? { dependencyBlocks: payload.dependencyBlocks } : {}),
              };
            });
            return;
          }
        } catch { /* fall back to a full state refresh */ }
        await load(true);
      }, [load]);

      useEffect(() => { void load(); }, [load]);
      useEffect(() => {
        const policies = state.ledger?.settings?.progressPolicies;
        if (!policies || typeof policies !== "object" || !Object.keys(policies).length) return;
        if (state.ledger.settings?.progressSort === sortBy) return;
        void command("progress.sort", { sortBy }).catch(() => {});
      }, [state.ledger, sortBy]);
      useEffect(() => {
        if (typeof EventSource === "undefined") return undefined;
        const source = new EventSource("/kanban-master/api/events");
        let timer;
        let fullReload = false;
        const refresh = (forceFull) => {
          fullReload = fullReload || forceFull;
          if (timer) return;
          timer = setTimeout(() => {
            const runFull = fullReload;
            fullReload = false;
            timer = undefined;
            void (runFull ? load(true) : refreshIncremental());
          }, 60);
        };
        source.addEventListener("snapshot", () => refresh(true));
        source.addEventListener("change", () => refresh(false));
        return () => { if (timer) clearTimeout(timer); source.close(); };
      }, [load, refreshIncremental]);
      useEffect(() => {
        if (!toast) return undefined;
        const timer = setTimeout(() => setToast(""), 6000);
        return () => clearTimeout(timer);
      }, [toast]);
      useEffect(() => {
        const onLegacy = (event) => { if (event?.detail?.id) setFocusId(String(event.detail.id)); };
        window.addEventListener("super-kanban:open-task", onLegacy);
        window.addEventListener("dsh-taskboard:focus-task", onLegacy);
        return () => { window.removeEventListener("super-kanban:open-task", onLegacy); window.removeEventListener("dsh-taskboard:focus-task", onLegacy); };
      }, []);

      uiLocale = state.ledger && state.ledger.settings && state.ledger.settings.unified && state.ledger.settings.unified.locale === "en" ? "en" : "zh";
      const tasks = useMemo(() => tasksWithBlockers(state), [state.ledger, state.dependencyBlocks]);
      const workspacesKnown = state.workspacesKnown === true || (Array.isArray(state.workspaces) && state.workspaces.length > 0);
      const workspaces = useMemo(() => {
        const rows = Array.isArray(state.workspaces) ? state.workspaces : [];
        const byId = new Map(rows.map((row) => [String(row.id), row]));
        const activeInfo = new Map();
        const anyInfo = new Map();
        for (const task of tasks) {
          if (!task.workspaceId) continue;
          if (!anyInfo.has(task.workspaceId)) anyInfo.set(task.workspaceId, task);
          if (task.trashedAt === undefined && !activeInfo.has(task.workspaceId)) activeInfo.set(task.workspaceId, task);
        }
        const dismissed = new Set(Array.isArray(state.ledger?.settings?.dismissedWorkspaces)
          ? state.ledger.settings.dismissedWorkspaces.filter((id) => typeof id === "string")
          : []);
        const ids = new Set([...byId.keys(), ...anyInfo.keys()]);
        return [...ids].filter((id) => byId.has(id) || activeInfo.has(id) || !dismissed.has(id)).map((id) => {
          const row = byId.get(id);
          const sample = row ? undefined : (activeInfo.get(id) || anyInfo.get(id));
          return {
            id,
            title: row && row.title ? row.title : (sample && sample.workspaceTitle ? sample.workspaceTitle : ""),
            path: row && row.path ? row.path : (sample && sample.workspacePath ? sample.workspacePath : ""),
            registered: Boolean(row),
          };
        });
      }, [state.workspaces, tasks, state.ledger?.settings?.dismissedWorkspaces]);
      const registryWorkspaces = useMemo(() => workspaces.filter((ws) => ws.registered), [workspaces]);
      const workspaceName = useCallback((id) => { const row = workspaces.find((item) => item.id === id); return row ? (row.title || row.path || displayId(id)) : (id ? displayId(id) : ""); }, [workspaces]);
      const workspaceOptions = useMemo(() => {
        const map = new Map();
        for (const ws of workspaces) map.set(ws.id, ws.title || ws.path || displayId(ws.id));
        for (const task of tasks) if (task.workspaceId && !map.has(task.workspaceId)) map.set(task.workspaceId, workspaceName(task.workspaceId) || displayId(task.workspaceId));
        return [...map.entries()].map(([id, label]) => ({ id, label }));
      }, [workspaces, tasks, workspaceName]);
      const effectiveGroupWorkspaceId = workspaceFilter || (workspaceOptions.some((option) => option.id === groupWorkspaceId)
        ? groupWorkspaceId : (workspaceOptions[0]?.id || ""));
      const filtered = useMemo(() => {
        const needle = query.trim().toLowerCase();
        let list = tasks.filter((task) => task.trashedAt == null);
        if (workspaceFilter) list = list.filter((task) => task.workspaceId === workspaceFilter);
        if (blockedOnly) list = list.filter(isBlocked);
        if (needle) list = list.filter((task) => [task.id, task.title, task.description, task.prompt, ...taskSessionIds(task),
          ...(task.artifacts || []).flatMap((item) => [item.name, item.path, item.absPath, item.description]),
          ...(task.executions || []).flatMap((run) => [run.report?.summary, run.report?.changedFiles, run.report?.artifacts]),
          ...(task.comments || []).map((comment) => comment.body),
          ...(task.evidence || []).flatMap((item) => [item.text, item.quote]),
        ].filter(Boolean).join(" ").toLowerCase().includes(needle));
        const priorityRank = { P0: 0, P1: 1, P2: 2, P3: 3 };
        list = [...list].sort((a, b) => sortBy === "title" ? String(a.title || "").localeCompare(String(b.title || ""))
          : sortBy === "priority" ? (priorityRank[a.priority] ?? 9) - (priorityRank[b.priority] ?? 9) || (b.updatedAt || 0) - (a.updatedAt || 0)
            : (b.updatedAt || 0) - (a.updatedAt || 0));
        return list;
      }, [tasks, query, blockedOnly, sortBy, workspaceFilter]);
      const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
      useEffect(() => { if (page > pageCount) setPage(pageCount); }, [page, pageCount]);
      useEffect(() => { setPage(1); }, [query, blockedOnly, sortBy, workspaceFilter, view]);
      useEffect(() => { writeUiState({ view, query, blockedOnly, sortBy, workspaceFilter, page, collapsedGroups: Array.from(collapsedGroups), doneCollapsed, doneRange }); }, [view, query, blockedOnly, sortBy, workspaceFilter, page, collapsedGroups, doneCollapsed, doneRange]);
      useEffect(() => {
        if (state.ledger && workspaceFilter && !workspaces.some((ws) => ws.id === workspaceFilter)) setWorkspaceFilter("");
      }, [state.ledger, workspaces, workspaceFilter]);

      const toggleWorkspaceGroup = (key) => setCollapsedGroups((previous) => { const next = new Set(previous); if (next.has(key)) next.delete(key); else next.add(key); return next; });
      const toggleTrashGroup = (key) => setExpandedTrashGroups((previous) => { const next = new Set(previous); if (next.has(key)) next.delete(key); else next.add(key); return next; });
      const scanSessions = async (mode, workspaceId) => {
        if (scanning) return;
        setScanning(true);
        setScanResult(null);
        try {
          const { data, revision } = await command("observation.scan.start", { mode, workspaceId });
          setScanResult({ data, revision });
          setToast(`扫描${data.state === "cancelled" ? "已取消" : data.state === "error" ? "失败" : "完成"}：新增 ${data.created}，更新 ${data.updated}，跳过 ${data.skipped}，异常 ${data.errors?.length || 0}`);
        } catch (error) { setToast(`扫描失败：${error.message}`); }
        finally { await load(true); setScanning(false); }
      };
      const scanBusy = scanning || state.scanRunning;
      const scanButton = (workspaceId, label, mode = "incremental") => h("button", { type: "button", className: "km-btn", disabled: !!scanBusy || busy, onClick: () => void scanSessions(mode, workspaceId) }, label);
      const cancelScan = async () => {
        try { const { data } = await command("observation.scan.cancel"); setToast(data.cancelling ? "正在取消扫描…" : "扫描已结束。"); }
        catch (error) { setToast(`取消扫描失败：${error.message}`); }
        finally { await load(true); }
      };
      const createWorkspace = async (input) => {
        const { data } = await command("workspace.create", input);
        await load(true);
        const label = data.workspace.title || data.workspace.path || data.workspace.id;
        setToast(`已创建工作区「${label}」`);
        return data.workspace;
      };
      const reassignWorkspace = async (from, to) => {
        if (!from || !to) throw new Error("请选择目标工作区。");
        if (from === to) throw new Error("目标工作区不能与原工作区相同。");
        const { data } = await command("workspace.reassign", { from, to });
        const payload = await load(true);
        const row = (Array.isArray(payload?.workspaces) ? payload.workspaces : []).find((item) => String(item.id) === String(to));
        const label = row && (row.title || row.path) ? (row.title || row.path) : (workspaceName(to) || displayId(to));
        setToast(`已将 ${data.moved} 个任务合并到「${label}」`);
        return data;
      };      const restoreWorkspace = async (record) => {
        const workspaceId = typeof record === "string" ? record : record.workspaceId;
        const label = record && typeof record === "object"
          ? (record.title || record.path || displayId(workspaceId))
          : (workspaceName(workspaceId) || displayId(workspaceId));
        const { data } = await command("workspace.restore", { workspaceId });
        await load(true);
        setToast(data.restored ? `已恢复项目「${label}」` : `项目「${label}」已恢复`);
        return data;
      };
      const removeWorkspace = async (workspaceId) => {
        const label = workspaceName(workspaceId) || displayId(workspaceId);
        const { data } = await command("workspace.remove", { workspaceId });
        await load(true);
        setToast(data.removed > 0 ? `已将「${label}」的 ${data.removed} 个任务移入回收站` : `已移除项目「${label}」`);
        return data;
      };

      const staleRuntime = state.ledger && !(state.executionRuntime?.protocol >= 2);
      const reloadHint = "DSH 仍在使用旧版执行服务，请完全退出并重新打开 DSH，再刷新看板。";
      const progressPolicy = state.ledger?.settings?.progressPolicies?.[effectiveGroupWorkspaceId] || "manual";
      const clearWaitingCount = tasks.filter((task) => task.trashedAt == null && task.workspaceId === effectiveGroupWorkspaceId && (task.waitingForHuman === true || task.waitingReason != null)).length;
      const previewGroup = async (policy, progress = false) => {
        if (busy) return;
        if (staleRuntime) { setToast(reloadHint); return; }
        const targetWorkspace = effectiveGroupWorkspaceId;
        if (!targetWorkspace) { setToast("请先选择要执行的工作区。"); return; }
        if (progress && policy === "manual") return groupAction("progress.update", { workspaceId: targetWorkspace, policy, sortBy });
        setBusy(true);
        try {
          const label = workspaceName(targetWorkspace) || displayId(targetWorkspace);
          const title = `${label} · ${progress ? "进行中自动" : ""}${policy === "serial" ? "串行" : "并行"}执行`;
          const { data } = await command(progress ? "progress.preview" : "group.preview", { workspaceId: targetWorkspace, sortBy });
          if (!progress && !data.length) { setToast("没有可执行的待办任务，请检查依赖、定时配置、认领和阻塞状态。"); return; }
          setPreview({ title, policy, progress, workspaceId: targetWorkspace, rows: data });
        } catch (error) { setToast(`读取执行列表失败：${error.message}`); }
        finally { setBusy(false); }
      };
      const groupAction = async (op, payload) => {
        if (busy) return;
        setBusy(true);
        try {
          await command(op, payload);
          setToast(op === "progress.update" ? (payload.policy === "manual" ? "已暂停自动调度，正在运行的会话继续，排队任务保留。" : "已开启进行中自动执行和中断恢复。")
            : op === "group.create" ? "执行组已启动，可在「维护」查看或暂停。" : "执行组已更新。");
          await load(true);
        } catch (error) { setToast(`调度操作失败：${error.message}`); }
        finally { setBusy(false); setPreview(null); }
      };
      tasksRef.current = tasks;
      const markSessionDirty = (task) => {
        const current = sessionEdits.current.get(task.id);
        if (current) current.dirty = true;
        else sessionEdits.current.set(task.id, { baseVersion: task.version, dirty: true });
      };
      const commitSessionVersion = async (task) => {
        const session = sessionEdits.current.get(task.id);
        sessionEdits.current.delete(task.id);
        if (!session || !session.dirty) return;
        const latest = tasksRef.current.find((row) => row.id === task.id) || task;
        if (latest.version !== session.baseVersion) return;
        try {
          await requestJson("/kanban-master/api/command", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op: "task.update", payload: { id: latest.id, ifVersion: latest.version, patch: {} } }) });
          await load(true);
        } catch { /* content already saved; skip if another writer bumped version */ }
      };
      const closeDetail = () => {
        const current = focusId ? tasksRef.current.find((row) => row.id === focusId) : null;
        if (current) void commitSessionVersion(current);
        setFocusId(null);
      };
      const openTask = (id) => {
        if (focusId && focusId !== id) {
          const previous = tasksRef.current.find((row) => row.id === focusId);
          if (previous) void commitSessionVersion(previous);
        }
        setFocusId(id);
      };
      const moveTask = async (task, to) => {
        if (busy) return;
        if (to === "in_progress" && ["backlog", "todo"].includes(task.status)) {
          return executionAction(task, "start");
        }
        if (to === "done" && task.status === "in_review") {
          if (task.checklist?.some((item) => !item.checked)) { openTask(task.id); setToast("清单尚未勾完，请在详情中核对后验收。"); return; }
          return acceptTask(task, false);
        }
        setBusy(true);
        try {
          await requestJson("/kanban-master/api/command", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op: "task.move", payload: { id: task.id, ifVersion: task.version, to } }) });
          setToast(`已把「${task.title || task.id}」移至${statusLabel(to)}`);
          await load(true);
        } catch (error) {
          setToast(`未移动：${error instanceof Error ? error.message : String(error)}`);
        } finally { setBusy(false); }
      };
      const toggleChecklist = async (task, item) => {
        if (busy) return;
        setBusy(true);
        try {
          await requestJson("/kanban-master/api/command", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op: "task.checklist", payload: { id: task.id, ifVersion: task.version, action: item.checked ? "uncheck" : "check", itemId: item.id, bumpVersion: false } }) });
          markSessionDirty(task);
          setToast(`验收项已${item.checked ? "取消勾选" : "勾选"}：${item.text}`);
          await load(true);
        } catch (error) { setToast(`验收项更新失败：${error instanceof Error ? error.message : String(error)}`); }
        finally { setBusy(false); }
      };
      const addComment = async (task, body) => {
        if (busy) return false;
        setBusy(true);
        try {
          await requestJson("/kanban-master/api/command", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op: "task.comment_add", payload: { id: task.id, ifVersion: task.version, body, bumpVersion: false } }) });
          markSessionDirty(task);
          setToast("评论已添加。");
          await load(true);
          return true;
        } catch (error) { setToast(`评论未添加：${error instanceof Error ? error.message : String(error)}`); return false; }
        finally { setBusy(false); }
      };
      const acceptTask = async (task, confirmUnchecked) => {
        if (busy) return false;
        setBusy(true);
        try {
          await requestJson("/kanban-master/api/command", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op: "task.accept", payload: { id: task.id, ifVersion: task.version, confirmUnchecked: confirmUnchecked === true } }) });
          setToast(`已验收通过「${task.title || task.id}」——done 只能由人确认。`);
          await load(true);
          return true;
        } catch (error) { setToast(`验收未通过：${error instanceof Error ? error.message : String(error)}`); return false; }
        finally { setBusy(false); }
      };
      const rejectTask = async (task, reason) => {
        if (busy) return false;
        setBusy(true);
        try {
          await requestJson("/kanban-master/api/command", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op: "task.reject", payload: { id: task.id, ifVersion: task.version, reason } }) });
          setToast("已退回修改，退回原因会进入下一轮执行提示词。");
          await load(true);
          return true;
        } catch (error) { setToast(`退回未完成：${error instanceof Error ? error.message : String(error)}`); return false; }
        finally { setBusy(false); }
      };
      const activeSerialBlocker = (task) => {
        if (!task || !state.ledger) return null;
        if (state.ledger.settings?.progressPolicies?.[task.workspaceId] !== "serial") return null;
        const active = tasksRef.current.filter((row) => row.id !== task.id && row.workspaceId === task.workspaceId
          && row.trashedAt == null && row.status === "in_progress"
          && (row.claimedBy || (row.executions || []).some((run) => run.outcome === "running")));
        return active.find((row) => (row.executions || []).some((run) => run.outcome === "running")) || active[0] || null;
      };
      const executionAction = async (task, action, executionId) => {
        if (busy) return;
        if (staleRuntime && action !== "stop") { setToast(reloadHint); return; }
        setBusy(true);
        try {
          const blocker = action === "stop" ? null : activeSerialBlocker(task);
          const payload = action === "start"
            ? { id: task.id, ifVersion: task.version, sortBy, ...(task.status === "backlog" && { promoteBacklog: true }) }
            : { executionId, sortBy };
          const latestRun = Array.isArray(task.executions) ? task.executions[task.executions.length - 1] : undefined;
          const reusesSession = action === "start" && Boolean(latestRun && (latestRun.sessionId || latestRun.resumeSessionId) && ["failed", "interrupted", "canceled", "succeeded"].includes(latestRun.outcome));
          const { data } = await command(`execution.${action}`, payload);
          if (action === "stop" && !data.stopped) throw new Error("该执行已经结束。");
          const serialWorkspace = state.ledger?.settings?.progressPolicies?.[task.workspaceId] === "serial";
          setToast(blocker
            ? `已加入执行队列，正在等待同工作区任务「${blocker.title || blocker.id}」结束后${reusesSession ? "在原任务会话中继续运行" : "运行"}。`
            : action === "stop" && serialWorkspace
              ? "已停止执行；同工作区后续任务会继续按泳道顺序执行，当前卡片重新加入自动执行后按排序参与队列。"
              : reusesSession
                ? "已加入执行队列，将在原任务会话中继续运行。"
                : { start: "已加入执行队列，将在新会话中运行。", stop: "已停止执行。", retry: "已重试执行。", resume: "已请求续跑。" }[action] || "执行操作已提交。");
          await load(true);
        } catch (error) { setToast(`执行操作未完成：${error instanceof Error ? error.message : String(error)}`); }
        finally { setBusy(false); }
      };
      const retryContinue = async (task) => {
        if (busy) return;
        if (staleRuntime) { setToast(reloadHint); return; }
        setBusy(true);
        try {
          const blocker = activeSerialBlocker(task);
          await requestJson("/kanban-master/api/command", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op: "task.retry_continue", payload: { id: task.id, ifVersion: task.version, sortBy } }) });
          setToast(blocker
            ? `已重置重试/续跑预算，正在等待同工作区任务「${blocker.title || blocker.id}」结束后继续执行。`
            : "已重置重试/续跑预算并请求继续执行。");
          await load(true);
        } catch (error) { setToast(`继续执行未完成：${error instanceof Error ? error.message : String(error)}`); }
        finally { setBusy(false); }
      };
      const clearWaiting = async () => {
        if (busy) return;
        const workspaceId = effectiveGroupWorkspaceId;
        if (!workspaceId) { setToast("请先选择要清理的工作区。"); return; }
        setBusy(true);
        try {
          const { data } = await command("task.clear_waiting", { workspaceId });
          const cleared = Number(data?.cleared || 0);
          const retried = Number(data?.retried || 0);
          setToast(cleared > 0
            ? `已清理 ${cleared} 个任务的人工等待标记${retried > 0 ? `，其中 ${retried} 个已重新排队自动重试` : ""}；重试预算已重置。`
            : "当前工作区没有等待人工的任务。");
          await load(true);
        } catch (error) { setToast(`清理等待状态失败：${error instanceof Error ? error.message : String(error)}`); }
        finally { setBusy(false); }
      };
      const requeueAuto = async (task) => {
        if (busy) return;
        if (staleRuntime) { setToast(reloadHint); return; }
        setBusy(true);
        try {
          const blocker = activeSerialBlocker(task);
          await command("task.retry_continue", { id: task.id, ifVersion: task.version, sortBy });
          setToast(blocker
            ? `已重新加入自动执行队列，正在等待同工作区任务「${blocker.title || blocker.id}」结束后执行。`
            : "已重新加入自动执行队列，将按当前泳道顺序自动执行。");
          await load(true);
        } catch (error) { setToast(`重新加入自动执行失败：${error instanceof Error ? error.message : String(error)}`); }
        finally { setBusy(false); }
      };
      const gitAction = async (task, action) => {
        if (busy) return;
        setBusy(true);
        try {
          const payload = await requestJson("/kanban-master/api/command", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op: `git.${action}`, payload: { id: task.id } }) });
          if (action === "merge") {
            const merged = (payload.data && payload.data.merged) || [];
            const failed = (payload.data && payload.data.failed) || [];
            const conflicted = (payload.data && payload.data.conflicted) || [];
            setToast(`合并结果：成功 ${merged.length} · 冲突 ${conflicted.length} · 失败 ${failed.length}`);
          } else {
            const removed = (payload.data && payload.data.removed) || [];
            setToast(`已清理 ${removed.length} 个 worktree。`);
          }
          await load(true);
        } catch (error) { setToast(`Git 操作未完成：${error instanceof Error ? error.message : String(error)}`); }
        finally { setBusy(false); }
      };
      const updateTask = async (task, patch) => {
        if (busy) return false;
        setBusy(true);
        try {
          await requestJson("/kanban-master/api/command", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op: "task.update", payload: { id: task.id, ifVersion: task.version, patch } }) });
          setToast("已保存任务。");
          await load(true);
          return true;
        } catch (error) { setToast(`保存失败：${error instanceof Error ? error.message : String(error)}`); return false; }
        finally { setBusy(false); }
      };
      const trashAction = async (task, action) => {
        if (busy) return;
        setBusy(true);
        try {
          await requestJson("/kanban-master/api/command", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op: action === "restore" ? "task.restore" : "task.delete", payload: { id: task.id, ifVersion: task.version } }) });
          setToast(action === "restore" ? "已从回收站恢复任务。" : "已移入回收站。");
          await load(true);
        } catch (error) { setToast(`操作未完成：${error instanceof Error ? error.message : String(error)}`); }
        finally { setBusy(false); }
      };
      const trashTasks = async (items, successMessage) => {
        if (busy || !items.length) return;
        setBusy(true);
        let trashed = 0;
        let firstError = "";
        try {
          for (const task of items) {
            try {
              await requestJson("/kanban-master/api/command", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op: "task.delete", payload: { id: task.id, ifVersion: task.version } }) });
              trashed += 1;
            } catch (error) {
              if (!firstError) firstError = error instanceof Error ? error.message : String(error);
            }
          }
          if (trashed === 0 && firstError) setToast(`移入回收站失败：${firstError}`);
          else if (firstError) setToast(`已将 ${trashed} 个任务移入回收站，部分失败：${firstError}`);
          else setToast(successMessage(trashed));
          await load(true);
        } finally { setBusy(false); }
      };
      const requestTrash = (task, action = "delete") => {
        if (busy) return;
        if (action === "restore") { void trashAction(task, action); return; }
        setPendingTrash({ kind: "single", task });
      };
      const requestBulkTrash = (items) => {
        if (busy || !items.length) return;
        setPendingTrash({
          kind: "items",
          items,
          title: "更早完成移入回收站",
          message: `确定将 ${items.length} 个更早完成的任务移至回收站吗？可在维护 → 回收站中恢复。`,
          successMessage: (count) => `已将 ${count} 个更早完成的任务移入回收站。`,
        });
      };
      const requestLaneTrash = (laneLabel, items) => {
        if (busy || !items.length) return;
        setPendingTrash({
          kind: "items",
          items,
          title: "移入回收站",
          message: `确定将「${laneLabel}」泳道的 ${items.length} 个任务移至回收站吗？可在维护 → 回收站中恢复。`,
          successMessage: (count) => `已将 ${count} 个「${laneLabel}」任务移入回收站。`,
        });
      };
      const confirmPendingTrash = async () => {
        const pending = pendingTrash;
        if (!pending || busy) return;
        setPendingTrash(null);
        if (pending.kind === "items") await trashTasks(pending.items, pending.successMessage);
        else await trashAction(pending.task, "delete");
      };
      const createTask = async (draft) => {
        if (busy) return "正在处理其他操作，请稍后再试。";
        setBusy(true);
        try {
          const payload = await requestJson("/kanban-master/api/command", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op: "task.create", payload: draft }) });
          setToast(`已创建任务 ${displayId(payload.data.id)}。`);
          if (workspaceFilter && workspaceFilter !== draft.workspaceId) setWorkspaceFilter(draft.workspaceId);
          setQuery(""); setBlockedOnly(false); setPage(1); setView("board");
          setCollapsedGroups((previous) => { const next = new Set(previous); next.delete(`${draft.status}:${draft.workspaceId}`); return next; });
          await load(true);
          return null;
        } catch (error) { return `创建失败：${error instanceof Error ? error.message : String(error)}`; }
        finally { setBusy(false); }
      };
      const jumpToSession = async (sessionId) => {
        if (await openSessionTarget(sessionId)) { closeDetail(); return; }
        setToast("当前 DSH 无法打开该会话（可能已归档或不可用）。");
      };
      const saveSettings = async (patch) => {
        if (busy) return false;
        setBusy(true);
        try {
          await requestJson("/kanban-master/api/command", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op: "settings.update", payload: { patch } }) });
          setToast("设置已保存。");
          await load(true);
          return true;
        } catch (error) { setToast(`设置未保存：${error instanceof Error ? error.message : String(error)}`); return false; }
        finally { setBusy(false); }
      };
      const releaseClaim = async (task) => {
        if (busy) return;
        setBusy(true);
        try {
          await requestJson("/kanban-master/api/command", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op: "task.release", payload: { id: task.id, ifVersion: task.version } }) });
          setToast("已释放认领。");
          await load(true);
        } catch (error) { setToast(`释放未完成：${error instanceof Error ? error.message : String(error)}`); }
        finally { setBusy(false); }
      };
      const onDragStart = (event, task) => { dragging.current = task; try { event.dataTransfer.setData("text/plain", task.id); event.dataTransfer.effectAllowed = "move"; } catch { /* ignore */ } };
      const endDrag = () => { setDropTarget(null); dragging.current = null; };
      const setBlock = async (task, blocked) => {
        if (await updateTask(task, { blocked })) {
          setToast(blocked ? "已标记阻塞，任务状态不变。" : task.waitingOn?.length ? "已解除手动阻塞，仍需等待前置任务。" : `已解除阻塞，任务回到${statusLabel(task.status)}。`);
        }
      };
      const onDrop = async (event, lane) => {
        event.preventDefault();
        const source = dragging.current;
        endDrag();
        if (!source) return;
        const task = filtered.find((candidate) => candidate.id === source.id);
        if (!task || busy) return;
        if (task.version !== source.version || task.status !== source.status) { setToast("任务已变更，请核对后重新拖动。"); return; }
        if (lane === "blocked") {
          if (task.status === "done") { setToast("已完成的任务不能标记阻塞。"); return; }
          if (!isBlocked(task)) await setBlock(task, true);
          return;
        }
        if (isBlocked(task)) {
          if (task.blocked && task.status === lane) await setBlock(task, false);
          else setToast(task.waitingOn?.length ? blockReason(task) : `请先解除阻塞，或拖回${statusLabel(task.status)}。`);
          return;
        }
        if (task.status !== lane) await moveTask(task, lane);
      };
      const focusTask = focusId ? tasks.find((task) => task.id === focusId) : null;

      const columns = VIEWS.map(([id, label], index) => h("button", {
        key: id, type: "button", role: "tab", className: "km-tab", "aria-selected": view === id, tabIndex: view === id ? 0 : -1,
        onClick: () => setView(id), onKeyDown: (event) => {
          const next = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: VIEWS.length - 1 }[event.key];
          if (next === undefined) return;
          event.preventDefault();
          const target = (next + VIEWS.length) % VIEWS.length;
          event.currentTarget.parentElement.children[target].focus();
          setView(VIEWS[target][0]);
        },
      }, tr(label)));
      const viewProps = { tasks: filtered, onOpen: openTask, workspaceName };
      let body = null;
      if (state.loading) body = h("div", { className: "km-loading", role: "status" }, "正在读取任务台账…");
      else if (state.error) body = h("div", { className: "km-error", role: "alert" }, h("p", null, `无法读取任务台账：${state.error}`), h("button", { type: "button", className: "km-btn", onClick: () => void load() }, "重试"));
      else if (tasks.length === 0 && view === "board") body = h("div", { className: "km-empty" }, h("p", null, "还没有任务。"), scanButton(workspaceFilter || undefined, "扫描会话"), h("button", { type: "button", className: "km-btn km-btn-primary", "data-action": "new-task-empty", onClick: () => setCreateStatus("backlog") }, "＋ 新建任务"));
      else if (view === "board") {
        const blockedRows = filtered.filter(isBlocked);
        const groupBar = h("div", { className: "km-groupbar", "data-section": "workspace-group-actions" },
            h("span", null, "执行工作区"),
            h("select", { className: "km-select", "aria-label": "执行组工作区", value: effectiveGroupWorkspaceId, disabled: busy || !!workspaceFilter || workspaceOptions.length === 0, onChange: (event) => setGroupWorkspaceId(event.target.value) },
              workspaceOptions.length === 0 ? h("option", { value: "" }, "暂无工作区") : workspaceOptions.map((option) => h("option", { key: option.id, value: option.id }, option.label))),
            h("label", { "data-auto": progressPolicy !== "manual" }, "进行中",
              h("select", { className: "km-select", "aria-label": "进行中自动执行", value: progressPolicy, disabled: busy || !effectiveGroupWorkspaceId || !!staleRuntime, onChange: (event) => void previewGroup(event.target.value, true) },
                h("option", { value: "manual" }, "手动执行"), h("option", { value: "serial" }, "自动串行"), h("option", { value: "parallel" }, "自动并行"))),
            h("span", { className: "km-batch" }, "批量待办",
              h("button", { type: "button", className: "km-btn", disabled: busy || !effectiveGroupWorkspaceId, "data-action": "group-serial", onClick: () => void previewGroup("serial") }, "串行执行"),
              h("button", { type: "button", className: "km-btn", disabled: busy || !effectiveGroupWorkspaceId, "data-action": "group-parallel", onClick: () => void previewGroup("parallel") }, "并行执行")),
            h("button", { type: "button", className: "km-btn", "data-action": "clear-waiting", disabled: busy || !effectiveGroupWorkspaceId || clearWaitingCount === 0, title: "清除所选工作区的待人工标记、重置重试预算，并自动重试可恢复的自动执行任务。", onClick: () => void clearWaiting() }, clearWaitingCount > 0 ? `清理待人工 (${clearWaitingCount})` : "清理待人工"),
            staleRuntime ? h("span", { role: "alert" }, reloadHint) : null);
        const renderLane = (status) => {
            const blockedLane = status === "blocked";
            const isDone = status === "done";
            const rows = blockedLane ? blockedRows : filtered.filter((task) => task.status === status && !isBlocked(task));
            const doneLimitRaw = state.ledger && state.ledger.settings && state.ledger.settings.unified ? state.ledger.settings.unified.doneColumnLimit : undefined;
            const doneLimit = Number.isInteger(doneLimitRaw) && doneLimitRaw >= 10 && doneLimitRaw <= 500 ? doneLimitRaw : 50;
            const doneWindow = isDone && !query.trim() && doneRange !== "all" ? DONE_RANGE_MS[doneRange] : undefined;
            const doneCutoff = doneWindow === undefined ? null : Date.now() - doneWindow;
            const inRangeRows = doneCutoff === null ? rows : rows.filter((task) => doneTimestamp(task) >= doneCutoff);
            const hiddenDoneRows = doneCutoff === null ? [] : rows.filter((task) => doneTimestamp(task) < doneCutoff);
            const collapsed = isDone && doneCollapsed;
            const capped = isDone && !collapsed && !query.trim() && !showAllDone && inRangeRows.length > doneLimit;
            const rendered = capped
              ? inRangeRows.slice().sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0)).slice(0, doneLimit)
              : inRangeRows;
            const cardFor = (task) => h(TaskCard, { key: task.id, task, onOpen: openTask, onDragStart, onOpenSession: jumpToSession, onAccept: acceptTask, onReject: rejectTask, busy, onUnblock: (row) => setBlock(row, false), onTrash: requestTrash });
            const groupedCards = (list) => {
              const byWorkspace = new Map();
              for (const task of list) { const wsId = task.workspaceId || ""; if (!byWorkspace.has(wsId)) byWorkspace.set(wsId, []); byWorkspace.get(wsId).push(task); }
              return [...byWorkspace.entries()].sort(([a], [b]) => workspaceName(a).localeCompare(workspaceName(b))).map(([wsId, items]) => {
                const groupKey = `${status}:${wsId}`;
                const collapsed = collapsedGroups.has(groupKey);
                return h("section", { key: wsId || "none", className: "km-ws-group", "data-workspace-id": wsId },
                  h("button", { type: "button", className: "km-grouphead", "data-group-key": groupKey, "aria-expanded": collapsed ? "false" : "true", onClick: () => toggleWorkspaceGroup(groupKey) },
                    h("svg", { className: "km-groupchev", viewBox: "0 0 16 16", width: 12, height: 12, fill: "none", stroke: "currentColor", strokeWidth: 1.5, "aria-hidden": "true" }, h("path", { d: "m5 3 5 5-5 5" })),
                    h("span", { className: "km-groupicon", "aria-hidden": "true" },
                      h("svg", { viewBox: "0 0 16 16", width: 12, height: 12, fill: "none", stroke: "currentColor", strokeWidth: 1.3, strokeLinecap: "round", strokeLinejoin: "round" }, h("path", { d: "M1.5 3.5a1 1 0 0 1 1-1h3.5a1 1 0 0 1 .8.4L8 4.5h5.5a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1v-8z" }))),
                    h("span", { className: "km-groupname" }, workspaceName(wsId) || "未分配"),
                    h("span", { className: "km-groupcount" }, String(items.length))),
                  collapsed ? null : h("div", { className: "km-groupitems" }, items.map(cardFor)));
              });
            };
            const laneClass = blockedLane ? `km-blocked-lane${blockedOnly ? " km-column" : ""}` : "km-column";
            const laneLabel = blockedLane ? tr("已阻塞") : statusLabel(status);
            const laneTrashItems = isDone && hiddenDoneRows.length > 0 ? hiddenDoneRows : rows;
            const laneTrashHint = isDone && hiddenDoneRows.length > 0
              ? `更早完成移入回收站 (${hiddenDoneRows.length})`
              : laneTrashItems.length > 0 ? `移入回收站 (${laneTrashItems.length})` : "移入回收站（暂无任务）";
            const openLaneTrash = () => {
              if (isDone && hiddenDoneRows.length > 0) requestBulkTrash(hiddenDoneRows);
              else requestLaneTrash(laneLabel, rows);
            };
            return h("section", { key: status, className: `${laneClass}${dropTarget === status ? " km-drop" : ""}`, "data-lane": status, "data-status": blockedLane ? undefined : status,
              onDragOver: (event) => {
                event.preventDefault();
                if (!dragging.current) return;
                if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
                setDropTarget((current) => current === status ? current : status);
              },
              onDragLeave: (event) => {
                const next = event.relatedTarget;
                if (next instanceof Node && event.currentTarget.contains(next)) return;
                const rect = event.currentTarget.getBoundingClientRect();
                if (event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom) return;
                setDropTarget((current) => current === status ? null : current);
              },
              onDrop: (event) => void onDrop(event, status) },
              h("div", { key: "head", className: "km-colhead", title: blockedLane ? "拖入卡片可标记阻塞，不改变原状态，也不会停止正在运行的会话。" : status === "in_progress" ? "将待规划或待办任务拖到这里，启动独立的新会话。" : undefined },
                h("h2", null, blockedLane ? tr("已阻塞") : statusLabel(status)),
                h("span", { className: "km-count", title: isDone && doneCutoff !== null && hiddenDoneRows.length ? `当前显示 ${inRangeRows.length} / 共 ${rows.length} 张` : undefined }, String(isDone && doneCutoff !== null ? inRangeRows.length : rows.length)),
                isDone ? h("span", { className: "km-done-tools", "data-section": "done-tools" },
                  h("span", { className: "km-done-range", role: "group", "aria-label": "已完成时间范围", "data-section": "done-range-group" },
                    DONE_RANGE_OPTIONS.map(([value, label]) =>
                      h("button", { key: value, type: "button", className: "km-iconbtn", "data-action": "done-range", "data-range": value, "aria-label": label, "data-tooltip": label, title: label, "aria-pressed": doneRange === value ? "true" : "false", disabled: busy,
                        onClick: () => { setDoneRange(value); setShowAllDone(false); } }, h(DoneRangeIcon, { range: value }))),
                    h("button", { type: "button", className: "km-iconbtn km-iconbtn-danger", "data-action": "trash-lane", "data-trash-lane": "done", "data-count": String(laneTrashItems.length), disabled: busy || laneTrashItems.length === 0,
                      "aria-label": laneTrashHint, "data-tooltip": laneTrashHint, title: laneTrashHint, onClick: openLaneTrash },
                      h(TrashIcon), laneTrashItems.length > 0 ? h("span", { className: "km-iconbadge" }, String(laneTrashItems.length)) : null))) : h("span", { className: "km-lane-tools" },
                  h("button", { type: "button", className: "km-iconbtn km-iconbtn-danger", "data-action": "trash-lane", "data-trash-lane": blockedLane ? "blocked" : status, "data-count": String(laneTrashItems.length), disabled: busy || laneTrashItems.length === 0,
                    "aria-label": laneTrashHint, "data-tooltip": laneTrashHint, title: laneTrashHint, onClick: openLaneTrash }, h(TrashIcon))),
                blockedLane ? h("button", { className: "km-coladd", type: "button", "aria-label": blockedOnly ? "返回全部泳道" : "展开阻塞泳道", onClick: () => setBlockedOnly(!blockedOnly) },
                  h("svg", { width: 14, height: 14, viewBox: "0 0 16 16", fill: "none", stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true },
                    h("path", { d: blockedOnly ? "M2 6h4V2M14 10h-4v4" : "M6 2H2v4m8 8h4v-4" }))) : null,
                status === "done" ? h("button", { type: "button", className: "km-coladd", "data-action": "toggle-done-collapsed", "aria-label": doneCollapsed ? "展开已完成列" : "折叠已完成列", onClick: () => setDoneCollapsed((value) => !value) }, doneCollapsed ? "▸" : "▾") : null,
                (status === "backlog" || status === "todo") ? h("button", { type: "button", className: "km-coladd", "data-action": "new-task-column", "aria-label": `在${statusLabel(status)}中新建任务`, onClick: () => setCreateStatus(status) }, "＋") : null),
              status === "in_progress" && dropTarget === status && ["backlog", "todo"].includes(dragging.current?.status) && !isBlocked(dragging.current)
                ? h("div", { key: "dropnote", className: "km-colnote km-dropnote" }, "松开后将在新会话中执行") : null,
              collapsed
                ? h("div", { key: "collapsed", className: "km-empty", "data-section": "done-collapsed" }, `已完成列已折叠 · 共 ${rows.length} 张`)
                : blockedLane && !rows.length ? (blockedOnly ? empty(tr("没有匹配的阻塞任务。")) : null)
                : rows.length === 0 ? empty(({ backlog: "从会话扫描或新建任务开始。", todo: "将准备好的任务移到这里。", in_progress: "暂无正在执行的任务。", in_review: "待验收的结果会显示在这里。", done: "验收通过的任务会保留在这里。" })[status])
                  : h(React.Fragment, null,
                    isDone && hiddenDoneRows.length ? h("div", { key: "done-hidden-note", className: "km-done-hidden-note", "data-section": "done-hidden" }, `已隐藏 ${hiddenDoneRows.length} 张更早完成`) : null,
                    inRangeRows.length === 0
                      ? h("div", { key: "done-empty-range", className: "km-empty", "data-section": "done-range-empty" }, `没有${DONE_RANGE_LABEL[doneRange]}内完成的任务，共 ${rows.length} 张更早完成。`)
                      : h(React.Fragment, null,
                        capped ? h("div", { className: "km-colnote", "data-section": "done-cap" }, `仅显示最近 ${doneLimit} / 共 ${inRangeRows.length} 张 `, h("button", { type: "button", className: "km-btn", "data-action": "show-all-done", onClick: () => setShowAllDone(true) }, "显示全部")) : null,
                        h("div", { key: "cards", className: "km-cards" }, !workspaceFilter ? groupedCards(rendered) : rendered.map(cardFor)))));
        };
        body = h(React.Fragment, null,
          !blockedOnly && groupBar,
          h("div", { className: `km-board${blockedOnly ? " km-blocked-only" : ""}`, "aria-label": "任务看板", onDragEnd: endDrag },
            blockedOnly ? renderLane("blocked") : STATUSES.map((status) => status !== "in_progress" ? renderLane(status) :
              h("div", { key: status, className: "km-progress-stack", "data-empty": !blockedRows.length },
                renderLane(status), renderLane("blocked")))),
          !blockedOnly && (() => {
            const others = filtered.filter((task) => task.status === "canceled" || task.status === "archived");
            const trash = tasks.filter((task) => task.trashedAt !== undefined);
            if (others.length === 0 && trash.length === 0) return null;
            return h("div", { className: "km-shelf" },
              h("span", null, `已取消 ${filtered.filter((t) => t.status === "canceled").length}`), h("span", null, `已归档 ${filtered.filter((t) => t.status === "archived").length}`), h("button", { type: "button", className: "km-btn", onClick: () => setView("maintenance") }, `回收站 ${trash.length}`),
              others.slice(0, 8).map((task) => h("button", { key: task.id, type: "button", className: "km-btn", onClick: () => openTask(task.id) }, `${statusLabel(task.status)} · ${task.title || task.id}`)));
          })());
      } else if (view === "list") {
        const paged = filtered.slice((page - 1) * pageSize, page * pageSize);
        let listContent;
        if (paged.length === 0) listContent = h("div", { className: "km-empty" }, "没有匹配的任务。");
        else if (!workspaceFilter) {
          const byWorkspace = new Map();
          for (const task of paged) { const wsId = task.workspaceId || ""; if (!byWorkspace.has(wsId)) byWorkspace.set(wsId, []); byWorkspace.get(wsId).push(task); }
          listContent = h(React.Fragment, null, [...byWorkspace.entries()].sort(([a], [b]) => workspaceName(a).localeCompare(workspaceName(b))).map(([wsId, items]) => h("section", { key: wsId || "none", className: "km-ws-group", "data-workspace-id": wsId },
            h("h3", { className: "km-list-group-title" }, `${workspaceName(wsId) || "未分配"} `, h("span", { className: "km-groupcount" }, String(items.length))),
            h("ul", { className: "km-list" }, items.map((task) => h(TaskRow, { key: task.id, task, onOpen: openTask }))))));
        } else listContent = h("ul", { className: "km-list" }, paged.map((task) => h(TaskRow, { key: task.id, task, onOpen: openTask })));
        body = h("div", { className: "km-pane", key: view }, viewHead("任务列表", `${filtered.length} 项`),
          paged.length ? h("div", { className: "km-table-line km-table-head" }, ["任务", "状态", "优先级", "验收清单", "截止日期", "最近更新"].map((label) => h("span", { key: label }, tr(label)))) : null,
          listContent,
          h(Pager, { page, setPage, pageCount, total: filtered.length, pageSize }));
      } else if (view === "inbox") {
        body = h(InboxView, viewProps);
      } else if (view === "projects") {
        body = h(ProjectsView, { ...viewProps, workspaces, workspacesKnown, scanButton, query, blockedOnly, workspaceFilter, sortBy,
          onCreateWorkspace: createWorkspace, onReassignWorkspace: reassignWorkspace, onRemoveWorkspace: removeWorkspace, busy,
          visit: (id, target) => { setWorkspaceFilter(id); setQuery(""); setBlockedOnly(false); setView(target); } });
      } else if (view === "hierarchy") {
        body = h(HierarchyView, viewProps);
      } else if (view === "timeline") {
        body = h(TimelineView, viewProps);
      } else if (view === "schedule") {
        body = h(ScheduleView, { ...viewProps, onPlan: (date) => { setCreateDueDate(date); setCreateStatus("todo"); } });
      } else if (view === "outputs") {
        body = h(OutputsView, { ...viewProps, notify: setToast });
      } else {
        const scan = scanResult && scanResult.revision >= state.revision ? scanResult.data : state.ledger?.observation?.scan;
        const trash = tasks.filter((task) => task.trashedAt !== undefined);
        const removedWorkspaces = (() => {
          const rawRecords = Array.isArray(state.ledger?.settings?.dismissedWorkspaceRecords) ? state.ledger.settings.dismissedWorkspaceRecords.filter((row) => row && typeof row.workspaceId === "string") : [];
          const rawDismissed = Array.isArray(state.ledger?.settings?.dismissedWorkspaces) ? state.ledger.settings.dismissedWorkspaces.filter((id) => typeof id === "string") : [];
          const byId = new Map(rawRecords.map((row) => [row.workspaceId, row]));
          const ids = new Set([...rawDismissed, ...byId.keys()]);
          return [...ids].map((workspaceId) => {
            const record = byId.get(workspaceId) || {};
            const sample = tasks.find((task) => task.workspaceId === workspaceId);
            return {
              workspaceId,
              title: typeof record.title === "string" && record.title ? record.title : (sample && sample.workspaceTitle ? sample.workspaceTitle : ""),
              path: typeof record.path === "string" && record.path ? record.path : (sample && sample.workspacePath ? sample.workspacePath : ""),
              removedAt: typeof record.removedAt === "number" ? record.removedAt : null,
              removedTasks: Number.isInteger(record.removedTasks) ? record.removedTasks : null,
            };
          });
        })();
        const trashGroups = (() => {
          const removedById = new Map(removedWorkspaces.map((record) => [record.workspaceId, record]));
          const byWorkspace = new Map();
          for (const task of trash) {
            const wsId = task.workspaceId || "";
            if (!byWorkspace.has(wsId)) byWorkspace.set(wsId, []);
            byWorkspace.get(wsId).push(task);
          }
          const labelFor = (wsId) => {
            const record = removedById.get(wsId);
            return (record && (record.title || record.path)) || workspaceName(wsId) || "未分配";
          };
          return [...byWorkspace.entries()]
            .sort(([a], [b]) => labelFor(a).localeCompare(labelFor(b)))
            .map(([wsId, items]) => ({
              wsId: wsId || "none",
              label: labelFor(wsId),
              items: [...items].sort((a, b) => Number(b.trashedAt || 0) - Number(a.trashedAt || 0)),
            }));
        })();
        const sections = { scan: "会话扫描", trash: "回收站", groups: "执行组", settings: "统一设置", transfer: "导入导出", backups: "备份与恢复" };
        body = h("div", { className: "km-pane", key: view }, viewHead("维护", `台账版本 ${state.revision} · ${tasks.length} 张任务`),
          h("div", { className: "km-maint-layout" },
          h("nav", { className: "km-maint-nav", "aria-label": "维护导航" }, Object.entries(sections).map(([id, label]) =>
            h("button", { type: "button", key: id, className: "km-plain", onClick: (event) => {
              const section = event.currentTarget.closest(".km-maint-layout").querySelector(`[data-section="${id}"]`);
              section.tabIndex = -1;
              section.focus({ preventScroll: true });
              section.scrollIntoView({ block: "start" });
            } }, label))),
          h("div", { className: "km-maint-sections" },
          h("section", { "data-section": "scan" }, h("h3", null, "会话扫描"),
          h("div", { className: "km-actions" },
            h("button", { type: "button", className: "km-btn", onClick: () => { setScanResult(null); void load(); } }, "刷新台账"),
            scanButton(workspaceFilter || undefined, workspaceFilter ? "扫描当前工作区" : "增量扫描全部工作区"),
            scanButton(workspaceFilter || undefined, workspaceFilter ? "全量重扫当前工作区" : "全量重扫全部工作区", "full"),
            scanBusy ? h("button", { type: "button", className: "km-btn", onClick: cancelScan }, "取消扫描") : null),
          h("p", { role: "status", "data-section": "scan-result" }, scan ? `会话扫描：${({ running: "进行中", done: "已完成", cancelled: "已取消", error: "失败" })[scan.state] || scan.state} · 已处理 ${scan.processed || 0}/${scan.total || 0} · 新增 ${scan.created || 0} · 更新 ${scan.updated || 0} · 跳过 ${scan.skipped || 0} · AI 调用 ${scan.aiCalls || 0} · 回退 ${scan.aiFallbacks || 0}` : "尚无观察扫描记录。"),
          scanBusy && scan ? h("progress", { max: Math.max(1, scan.total || 0), value: scan.processed || 0, "aria-label": "会话扫描进度" }) : null,
          scan?.errors?.length ? h("details", null, h("summary", null, `扫描异常 ${scan.errors.length} 条`), h("pre", null, scan.errors.join("\n"))) : null),
          h("section", { "data-section": "trash" }, h("h3", null, `回收站（${trash.length + removedWorkspaces.length}）`),
            removedWorkspaces.length ? h("div", { className: "km-trash-workspaces", "aria-label": "已移除的项目" },
              removedWorkspaces.map((record) => h("div", { key: record.workspaceId, className: "km-removed-workspace", "data-removed-workspace": record.workspaceId },
                h("span", { className: "km-inline" },
                  h("span", { className: "km-chip km-red" }, "项目"),
                  h("strong", null, record.title || record.path || displayId(record.workspaceId)),
                  h("small", null, [record.removedTasks !== null ? `${record.removedTasks} 个任务随项目移入回收站` : "已移除项目", record.removedAt ? fmtTime(record.removedAt) : null].filter(Boolean).join(" · "))),
                h("button", { type: "button", className: "km-btn", "data-action": "restore-workspace", disabled: busy, onClick: () => void restoreWorkspace(record) }, "恢复项目")))) : null,
            trash.length ? h("div", { className: "km-trash-groups" }, trashGroups.map((group) => {
              const groupKey = `trash:${group.wsId}`;
              const collapsed = collapsedGroups.has(groupKey);
              const expanded = expandedTrashGroups.has(groupKey);
              const preview = expanded ? group.items : group.items.slice(0, TRASH_GROUP_PREVIEW);
              return h("section", { key: group.wsId, className: "km-ws-group km-trash-group", "data-trash-group": group.wsId },
                h("button", { type: "button", className: "km-grouphead", "data-group-key": groupKey, "aria-expanded": collapsed ? "false" : "true", onClick: () => toggleWorkspaceGroup(groupKey) },
                  h("svg", { className: "km-groupchev", viewBox: "0 0 16 16", width: 12, height: 12, fill: "none", stroke: "currentColor", strokeWidth: 1.5, "aria-hidden": "true" }, h("path", { d: "m5 3 5 5-5 5" })),
                  h("span", { className: "km-groupicon", "aria-hidden": "true" },
                    h("svg", { viewBox: "0 0 16 16", width: 12, height: 12, fill: "none", stroke: "currentColor", strokeWidth: 1.3, strokeLinecap: "round", strokeLinejoin: "round" }, h("path", { d: "M1.5 3.5a1 1 0 0 1 1-1h3.5a1 1 0 0 1 .8.4L8 4.5h5.5a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1v-8z" }))),
                  h("span", { className: "km-groupname" }, group.label),
                  h("span", { className: "km-groupcount" }, String(group.items.length))),
                collapsed ? null : h(React.Fragment, null,
                  h("ul", { className: "km-list" }, preview.map((task) => h(TaskRow, { key: task.id, task, onOpen: openTask, extra: h("small", null, fmtTime(task.trashedAt)) }))),
                  group.items.length > TRASH_GROUP_PREVIEW ? h("button", { type: "button", className: "km-btn", "data-action": "toggle-trash-group", "data-group-key": groupKey, onClick: () => toggleTrashGroup(groupKey) }, expanded ? "收起" : `显示全部（${group.items.length}）`) : null));
            })) : removedWorkspaces.length ? null : h("p", null, "回收站为空。")),
          (() => {
            const groups = (state.ledger && state.ledger.settings && state.ledger.settings.executionGroups) || [];
            return h("section", { "data-section": "groups", "aria-label": "执行组" },
              h("h3", null, `执行组（${groups.length}）`),
              groups.length === 0 ? h("p", null, "还没有执行组。回到看板选择工作区后可创建串行/并行执行组。") : h("ul", null, groups.map((group) => {
                const rows = (group.taskIds || []).map((id) => tasks.find((task) => task.id === id)).filter(Boolean);
                const gate = group.gateOn || "in_review";
                const reached = rows.filter((task) => task.status === gate || task.status === "done" || (task.status === "archived" && task.completionBasis === "user")).length;
                const stopped = group.cancelledAt != null || group.finishedAt != null || group.startedAt == null;
                const plan = state.groupPlans?.find((item) => item.groupId === group.id);
                const blocked = plan?.blocked.find((item) => !item.reason.startsWith("previous_not_"));
                const reason = ({
                  task_changed: "任务已改动，请取消后重新核对", task_missing: "任务已移除", workspace_mismatch: "工作区已变更",
                  group_halted: "执行失败或中断，等待重试", waiting_for_human: "等待人工处理", task_unavailable: "任务不可执行",
                  already_dispatched: "已派发，请手动处理", dependency_blocked: "等待前置任务", concurrency_limit: "等待空闲执行名额",
                  workspace_concurrency_limit: "等待同工作区任务结束", model_concurrency_limit: "等待模型空闲", status_in_review: "等待人工验收",
                })[blocked?.reason];
                const status = group.cancelledAt != null ? "已取消" : group.finishedAt != null ? "已结束" : group.startedAt == null ? "仅规划" : group.paused ? "已暂停" : reason || "调度中";
                return h("li", { key: group.id, "data-group-id": group.id }, `${group.title} · ${status} · ${plan?.progress.gateReached ?? reached}/${group.taskIds.length} 已到达${statusLabel(gate)} `,
                  !stopped ? h("span", { className: "km-actions" },
                    h("button", { type: "button", className: "km-btn", disabled: busy, onClick: () => groupAction("group.update", { id: group.id, patch: { paused: !group.paused } }) }, group.paused ? "继续调度" : "暂停调度"),
                    h("button", { type: "button", className: "km-btn", disabled: busy, onClick: () => groupAction("group.cancel", { id: group.id }) }, "取消后续调度")) : null,
                  h("details", null, h("summary", null, "组内任务"), rows.map((task) => h("button", { type: "button", className: "km-btn", key: task.id, onClick: () => openTask(task.id) }, `${task.title} · ${statusLabel(task.status)}`))));
              })));
          })(),
          h(SettingsPanel, { ledger: state.ledger, busy, onSave: saveSettings }),
          h(TransferPanel, { busy, onChanged: () => load(true), onNotify: setToast, workspaces: registryWorkspaces, createWorkspace }),
          h(BackupsPanel, { revision: state.revision, busy, onChanged: () => load(true), onNotify: setToast }))));
      }

      return h("div", { className: `km-root${embedded ? " km-embedded" : ""}`, "data-super-kanban": "page", "data-view": view, "data-theme": state.ledger?.settings?.unified?.theme || "auto" },
        h("style", null, CSS),
        h("header", { className: "km-head" },
          h("div", { className: "km-head-title" }, h("h1", { className: "km-title" }, tr("任务看板")), h("span", { className: "km-head-count" }, `${tasks.length} 个任务`)),
          h("div", { className: "km-head-actions" },
            h("button", { type: "button", className: "km-btn km-btn-primary", "data-action": "new-task", disabled: busy, onClick: () => setCreateStatus("backlog") }, "＋ 新建任务"),
            h("div", { className: "km-stamp" }, `台账 rev ${state.revision ?? "—"} · ${tasks.length} 张任务`))),
        h("div", { className: "km-controls" },
          h("nav", { className: "km-tabs", role: "tablist", "aria-label": "任务视图" }, columns),
          h(Toolbar, { view, query, setQuery, blockedOnly, setBlockedOnly, sortBy, setSortBy, workspaceFilter, setWorkspaceFilter, workspaces })),
        body,
        focusTask ? h(DetailDrawer, { task: focusTask, tasks, busy, autoPolicy: state.ledger?.settings?.progressPolicies?.[focusTask.workspaceId] || "manual", onClose: closeDetail, onMove: moveTask, onChecklist: toggleChecklist, onComment: addComment, onAccept: acceptTask, onReject: rejectTask, onExecution: executionAction, onRelease: releaseClaim, onRetryContinue: retryContinue, onRequeueAuto: requeueAuto, onOpenSession: jumpToSession, onGitAction: gitAction, onEdit: setEditTask, onTrash: requestTrash }) : null,
        editTask ? h(EditTaskDialog, { task: editTask, tasks, busy, onClose: () => setEditTask(null), onSave: updateTask }) : null,
        createStatus !== null ? h(NewTaskDialog, { workspaces, tasks, defaults: state.ledger?.settings?.unified, initialWorkspace: workspaceFilter, initialStatus: createStatus, initialDueDate: createDueDate, busy, onClose: () => { setCreateStatus(null); setCreateDueDate(""); }, onCreate: createTask }) : null,
        preview ? h("div", { className: "km-scrim km-modal-scrim" },
          h("section", { className: "km-modal", role: "dialog", "aria-modal": "true", "aria-label": preview.progress ? "核对自动执行" : "核对执行组", onKeyDown: (event) => { if (event.key === "Escape" && !busy) setPreview(null); } },
            h("h2", null, `${preview.title}（${preview.rows.length}）`),
            h("p", null, preview.progress
              ? `此工作区会持续执行下列任务及以后移入「进行中」的任务，消耗模型额度。${preview.policy === "parallel" ? `最多并发 ${state.ledger?.settings?.unified?.maxConcurrent ?? 3} 个，同目录写入会排队；可使用独立 worktree。` : "按当前泳道排序依次执行，前一个任务结束后才启动下一个；前面的任务终止或等待人工不影响后续任务继续串行执行，终止任务重新加入后按当前排序参与队列。"}会话中断最多自动恢复 3 次。跳过阻塞、待人工、定时及已认领任务。切回手动可暂停队列。`
              : "确认后将启动 DSH 会话并使用模型额度。按当前泳道排序并兼顾依赖，跳过定时、已认领和阻塞任务。同工作区未隔离任务不会并发写入。"),
            h("ol", null, preview.rows.map((row) => h("li", { key: row.id }, `${row.title} · ${permissionText(row.permission)} · ${row.isolation === "worktree" ? "Git worktree" : "不隔离"}${row.subagent ? ` · ${subagentText(row.subagent)} 子智能体` : ""}`))),
            h("div", { className: "km-actions" },
              h("button", { type: "button", className: "km-btn", autoFocus: true, disabled: busy, onClick: () => setPreview(null) }, "取消"),
              h("button", { type: "button", className: "km-btn km-btn-primary", disabled: busy, onClick: () => groupAction(preview.progress ? "progress.update" : "group.create", {
                title: preview.title, policy: preview.policy, workspaceId: preview.workspaceId, run: true, sortBy,
                confirmed: preview.rows.map(({ id, version }) => ({ id, version })),
              }) }, preview.progress ? "开启自动执行" : "确认执行")))) : null,
        pendingTrash ? h(ConfirmModal, {
          title: pendingTrash.kind === "single" ? "移至回收站" : pendingTrash.title,
          message: pendingTrash.kind === "single"
            ? `确定将任务「${pendingTrash.task.title || displayId(pendingTrash.task.id)}」移至回收站吗？可在维护 → 回收站中恢复。`
            : pendingTrash.message,
          confirmLabel: "确认移入回收站",
          confirmAction: "confirm-trash",
          cancelAction: "cancel-trash",
          busy,
          onConfirm: () => void confirmPendingTrash(),
          onCancel: () => { if (!busy) setPendingTrash(null); },
        }) : null,
        toast ? h("div", { className: "km-toast", role: "status" }, toast) : null);
    }

    const CSS_ID = "dsh-kanban-master-style";
    const SIDE_ID = "dsh-kanban-master";
    let runtimeCtx = null;
    function SideBoardBody() { return h("div", { className: "km-side-surface", "data-km-surface": "side" }, h(BoardPage, { embedded: true })); }
    function HeaderEntry() {
      const open = () => {
        try { const layout = runtimeCtx?.get?.("layout"); if (layout && typeof layout.selectPanel === "function") { layout.selectPanel(PANEL_ID); return; } } catch { /* fall through */ }
        try { window.dispatchEvent(new CustomEvent("dsh-kanban-master:open")); } catch { /* ignore */ }
      };
      return h("button", { type: "button", className: "km-header-entry", "data-km-entry": "header", "aria-label": "打开任务看板", title: "打开任务看板", onClick: open }, h(KanbanIcon, { size: 15 }), "任务");
    }
    function FloatingEntry() {
      const [summary, setSummary] = useState(null);
      const [open, setOpen] = useState(false);
      useEffect(() => {
        let alive = true;
        const read = async () => { try { const payload = await requestJson("/kanban-master/api/state"); if (alive) setSummary(tasksWithBlockers(payload)); } catch { /* quiet */ } };
        void read();
        const timer = setInterval(read, 15000);
        return () => { alive = false; clearInterval(timer); };
      }, []);
      const openMain = () => { setOpen(false); try { const layout = runtimeCtx?.get?.("layout"); if (layout && typeof layout.selectPanel === "function") layout.selectPanel(PANEL_ID); else window.dispatchEvent(new CustomEvent("dsh-kanban-master:open")); } catch { /* ignore */ } };
      const rows = summary || [];
      const counts = { review: rows.filter((task) => task.status === "in_review").length, waiting: rows.filter((task) => task.waitingForHuman || isBlocked(task)).length, running: rows.filter((task) => task.status === "in_progress").length, recent: rows.length };
      return h("div", { className: "km-float", "data-km-entry": "floating" },
        h("button", { type: "button", className: "km-float-btn", "aria-label": "任务看板悬浮入口", "aria-expanded": open ? "true" : "false", onClick: () => setOpen((value) => !value) }, h(KanbanIcon, { size: 23 })),
        open ? h("div", { className: "km-float-card", role: "dialog", "aria-label": "任务看板悬浮摘要" },
          h("h3", null, "任务看板"),
          h("p", null, `待验收 ${counts.review} · 待处理 ${counts.waiting}`),
          h("p", null, `运行中 ${counts.running} · 最近 ${counts.recent}`),
          h("button", { type: "button", className: "km-btn", onClick: openMain }, "打开统一看板")) : null);
    }
    function apply(ctx) {
      runtimeCtx = ctx;
      if (typeof document !== "undefined" && !document.getElementById(CSS_ID)) {
        const style = document.createElement("style");
        style.id = CSS_ID;
        style.textContent = CSS;
        document.head.appendChild(style);
      }
      ctx.slots.inject("main", function* registerMain() {
        yield ctx.slots.register({ name: "main", key: PANEL_ID, locale: "dsh-kanban-master" }, BoardPage);
      });
      ctx.slots.inject("sidebar.panellist", () => ctx.slots.register({ name: "sidebar.panellist", id: PANEL_ID, order: 2, label: () => "任务看板", locale: "dsh-kanban-master" }, KanbanIcon));
      ctx.slots.inject("sidebar.right.pane.tab", () => ctx.slots.register({ name: "sidebar.right.pane.tab", key: SIDE_ID }, SideBoardBody));
      ctx.slots.inject("conversation.session.header.utilities", () => ctx.slots.register({ name: "conversation.session.header.utilities", id: "dsh-kanban-master-open", order: -4 }, HeaderEntry));
      ctx.slots.inject("shell.overlay", () => ctx.slots.register({ name: "shell.overlay", id: "dsh-kanban-master-floating" }, FloatingEntry));
      ctx.inject?.(["sidebarRightTabs", "sidebarRight"], (sideCtx) => {
        sideCtx.effect(() => sideCtx.sidebarRightTabs.register({
          id: SIDE_ID, kind: SIDE_ID, priority: "extension", title: () => "任务看板",
          guide: [{ id: "kanban", order: 20, title: () => "任务看板", description: () => "统一任务中心，查看证据、执行与验收" }],
        }), "dsh-kanban-master: side tab type");
      });
    }

    return { apply, inject: ["slots"] };
  },
});
