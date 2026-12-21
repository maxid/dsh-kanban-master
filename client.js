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

    let uiLocale = "zh";
    const I18N_EN = {
      "任务看板": "Task board", "DSH KANBAN MASTER · 统一任务中心": "DSH KANBAN MASTER · UNIFIED TASK CENTER",
      "来自 DSH 会话的证据、可认领的执行与人工验收，归在一本账上。": "Evidence from DSH sessions, claimable executions and human acceptance on one ledger.",
      "待规划": "Backlog", "待办": "Todo", "进行中": "In progress", "待验收": "In review", "已完成": "Done", "已取消": "Canceled", "已归档": "Archived",
      "看板": "Board", "待处理": "Inbox", "项目": "Projects", "列表": "List", "层级": "Hierarchy",
      "时间线": "Timeline", "日程": "Schedule", "产出": "Outputs", "维护": "Maintenance", "未命名任务": "Untitled task",
      "任务详情": "Task details", "验收通过": "Accept", "退回修改": "Send back", "立即执行": "Run now", "停止": "Stop", "重试": "Retry", "续跑": "Resume", "释放认领": "Release claim", "继续并重置预算": "Continue & reset budget",
      "搜索标题、ID 或描述": "Search title, ID or description", "描述": "Description", "执行提示": "Execution prompt", "全部工作区": "All workspaces", "只看 blocked": "Blocked only", "最近更新": "Recently updated", "优先级": "Priority", "标题": "Title",
      "正在读取任务台账…": "Loading task ledger…", "重试": "Retry", "刷新台账": "Reload ledger", "保存设置": "Save settings",
      "统一设置": "Unified settings", "最大并发": "Max concurrency", "默认权限": "Default permission", "默认隔离": "Default isolation", "扫描启用": "Scan enabled", "AI 预算": "AI budget", "数据存储位置": "Data path", "语言": "Language", "主题": "Theme", "模型": "Model",
    };
    const tr = (text) => uiLocale === "en" ? (I18N_EN[text] || text) : text;

    const UI_STATE_KEY = "dsh-kanban-master.ui-state.v1";
    function readUiState() {
      try { const parsed = JSON.parse(localStorage.getItem(UI_STATE_KEY) || "null"); return parsed && typeof parsed === "object" ? parsed : {}; } catch { return {}; }
    }
    function writeUiState(value) { try { localStorage.setItem(UI_STATE_KEY, JSON.stringify(value)); } catch { /* storage unavailable */ } }
    function readViewFromUrl() { try { return new URLSearchParams(window.location.search).get("view"); } catch { return null; } }
    const CSS = `
    .km-root { --km-ink:var(--dsw-alias-label-primary,#1f2328); --km-paper:var(--dsw-alias-bg-base,#ffffff); --km-panel:var(--dsw-alias-bg-layer-1,#ffffff); --km-rule:var(--dsw-alias-border-l1,rgba(128,128,128,.22)); --km-red:var(--dsw-alias-state-error-primary,#e5484d); --km-teal:var(--dsw-alias-brand-primary,#4d6bfe); --km-gold:var(--dsw-alias-state-warn-primary,#d9822b); --km-green:#2ea043; --km-muted:var(--dsw-alias-label-secondary,#6b7280); --km-border:var(--dsw-alias-border-l1,rgba(128,128,128,.22)); --km-border-strong:var(--dsw-alias-border-l2,rgba(128,128,128,.4)); --km-inset:var(--dsw-bg-inset,rgba(128,128,128,.07)); --km-hover:var(--dsw-bg-hover,rgba(128,128,128,.12));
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
    .km-column { background:var(--km-inset); border:1px solid var(--km-border); border-radius:10px; padding:8px; min-height:170px; }
    .km-column.km-drop { outline:2px dashed var(--km-teal); outline-offset:-3px; }
    .km-colhead { display:flex; align-items:center; justify-content:space-between; gap:8px; margin:0 0 8px; padding:0 3px; }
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
    .km-quick-reject { display:flex; gap:6px; margin-top:8px; align-items:center; }
    .km-quick-note { flex:1; min-width:0; font-size:12px; padding:4px 8px; border-radius:999px; }
    .km-chip { display:inline-flex; align-items:center; border:1px solid transparent; padding:1px 7px; border-radius:999px; white-space:nowrap; background:var(--km-inset); color:var(--km-muted); }
    .km-chip.km-red { color:var(--km-red); background:color-mix(in srgb,var(--km-red) 12%,transparent); }
    .km-chip.km-teal { color:var(--km-teal); background:color-mix(in srgb,var(--km-teal) 12%,transparent); }
    .km-chip.km-gold { color:var(--km-gold); background:color-mix(in srgb,var(--km-gold) 13%,transparent); }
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
    .km-toast { position:fixed; left:50%; bottom:22px; transform:translateX(-50%); background:var(--dsw-alias-bg-overlay,var(--km-ink)); color:var(--dsw-alias-label-primary,var(--km-paper)); border:1px solid var(--km-border); border-radius:8px; padding:8px 14px; z-index:1200; max-width:min(620px,90vw); font-size:12.5px; }
    .km-loading { padding:42px 8px; font-size:13px; color:var(--km-muted); }
    .km-inline { display:inline-block; margin-left:4px; font-size:12px; }
    :focus-visible { outline:2px solid var(--km-teal); outline-offset:2px; }
    .km-root.km-embedded { padding:12px 14px 30px; min-height:0; }
    .km-root.km-embedded .km-title { font-size:20px; }
    .km-root.km-embedded .km-head { margin-bottom:8px; padding-bottom:8px; }
    .km-root.km-embedded .km-sub { display:none; }
    .km-root.km-embedded .km-board { grid-template-columns:repeat(2,minmax(170px,1fr)); }
    .km-header-entry { border:1px solid var(--km-border); background:var(--km-panel); color:inherit; font:inherit; padding:4px 8px; cursor:pointer; border-radius:6px; }
    .km-float { position:fixed; right:18px; bottom:18px; z-index:900; color:var(--km-ink); font-family:inherit; }
    .km-float-btn { width:40px; height:40px; border-radius:50%; border:1px solid var(--km-border); background:var(--km-panel); color:var(--km-ink); cursor:pointer; box-shadow:0 2px 10px rgba(0,0,0,.15); font-size:18px; }
    .km-float-card { position:absolute; right:0; bottom:50px; width:240px; background:var(--dsw-alias-bg-overlay,var(--km-panel)); border:1px solid var(--km-border); border-radius:10px; padding:10px 12px; box-shadow:0 8px 24px rgba(0,0,0,.18); }
    .km-float-card h3 { margin:0 0 6px; font-size:14px; font-weight:600; }
    .km-float-card p { margin:3px 0; font-size:11px; color:var(--km-muted); }
    .km-head-actions { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
    .km-btn.km-btn-primary { background:var(--km-teal); border-color:var(--km-teal); color:#fff; }
    .km-btn.km-btn-primary:hover:not(:disabled) { background:color-mix(in srgb,var(--km-teal) 88%, #000); }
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
    .km-transfer textarea.km-select { width:100%; min-height:80px; margin-top:8px; }
    .km-transfer .km-import-preview { margin-top:10px; border:1px solid var(--km-border); border-radius:8px; padding:10px; background:var(--km-inset); font-size:12px; white-space:pre-wrap; }
    .km-transfer .km-import-preview.km-red { color:var(--km-red); }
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
    @media (prefers-color-scheme: dark) { .km-root { --km-ink:var(--dsw-alias-label-primary,#e6e8eb); --km-paper:var(--dsw-alias-bg-base,#17181b); --km-panel:var(--dsw-alias-bg-layer-1,#23252b); --km-rule:var(--dsw-alias-border-l1,#3b3d45); --km-muted:var(--dsw-alias-label-secondary,#9aa0a6); --km-border:var(--dsw-alias-border-l1,#3b3d45); --km-border-strong:var(--dsw-alias-border-l2,#50535d); --km-inset:var(--dsw-bg-inset,rgba(128,128,128,.12)); --km-hover:var(--dsw-bg-hover,rgba(128,128,128,.18)); color-scheme:dark; --km-p0:#ff6b6f; --km-p1:#ffa63d; --km-p2:#6b9bff; --km-p3:#45c98a; --km-green:#3fb950; } }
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
    `;

    function priorityLabel(value) { return tr(PRIORITY_LABEL[value] || value || ""); }
    function statusLabel(value) { return tr(STATUS_LABEL[value] || value); }
    function fmtTime(value) { if (value === undefined || value === null) return ""; const date = new Date(Number.isFinite(Number(value)) ? Number(value) : value); return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString(); }
    function displayId(id) { return String(id || "").slice(0, 10); }
    function taskSessionIds(task) {
      const ids = [];
      const add = (id) => { if (typeof id === "string" && id.length > 0 && !ids.includes(id)) ids.push(id); };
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

    function permissionText(value) {
      return ({ "read-only": "只读", "workspace-write": "工作区写入", "danger-full-access": "完全访问" }[value] || value || "");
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
    function TaskCard({ task, onOpen, onDragStart, onOpenSession, onAccept, onReject }) {
      const status = task.status;
      const [rejectOpen, setRejectOpen] = useState(false);
      const [rejectNote, setRejectNote] = useState("");
      const checklist = Array.isArray(task.checklist) ? task.checklist : [];
      const checked = checklist.filter((item) => item && item.checked).length;
      const unchecked = checklist.length - checked;
      const sessionId = task.claimedBy || taskSessionIds(task)[0];
      const priorityChip = h("span", { className: `km-chip km-prio-${task.priority || "P3"}`, key: "priority", "data-priority-chip": task.priority || "" }, priorityLabel(task.priority));
      const blockedChip = task.blocked ? h("span", { className: "km-chip km-red", key: "blocked", title: "存在未满足的依赖" }, "blocked") : null;
      const waitingChip = task.waitingForHuman && status !== "done" ? h("span", { className: "km-chip km-gold", key: "wait", title: task.waitingReason || "等待人工处理" }, "待人工") : null;
      const checklistChip = checklist.length > 0 && (status === "backlog" || status === "todo" || status === "in_progress") ? h("span", { className: "km-chip km-teal", key: "check" }, `☑ ${checked}/${checklist.length}`) : null;
      const sessionChip = sessionId ? h("button", { type: "button", className: "km-chip km-session-link", key: "session-link", title: `打开会话 ${sessionId}`, "aria-label": `打开任务关联会话 ${displayId(sessionId)}`, onClick: (event) => { event.stopPropagation(); if (onOpenSession) onOpenSession(sessionId); } }, `会话: ${displayId(sessionId)}`) : null;
      const timeNode = h("span", { className: "km-card-time", key: "time", title: `更新时间 ${fmtTime(task.updatedAt)}` }, fmtShortTime(task.updatedAt));
      const reviewMode = status === "in_review" || status === "done";
      const chips = reviewMode
        ? [
          priorityChip,
          status === "done" ? h("span", { className: "km-chip km-ok", key: "done" }, "已完成") : null,
          task.model && task.model.model ? h("span", { className: "km-chip", key: "model", title: `模型 ${task.model.provider || ""}/${task.model.model}` }, `${task.model.model}${task.model.reasoningEffort ? `(${task.model.reasoningEffort})` : ""}`) : null,
          task.permission ? h("span", { className: "km-chip", key: "permission", title: `执行权限 ${task.permission}` }, permissionText(task.permission)) : null,
          sessionChip,
          timeNode,
        ].filter(Boolean)
        : [priorityChip, blockedChip, waitingChip, checklistChip, sessionChip, timeNode].filter(Boolean);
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
      const actions = status !== "in_review" ? null : rejectOpen
        ? h("div", { className: "km-quick-reject", onClick: (event) => event.stopPropagation() },
            h("input", { className: "km-select km-quick-note", value: rejectNote, "aria-label": "退回原因", placeholder: "退回原因", autoFocus: true, onChange: (event) => setRejectNote(event.target.value),
              onKeyDown: (event) => { if (event.key === "Enter") submitReject(); else if (event.key === "Escape") { event.preventDefault(); setRejectOpen(false); setRejectNote(""); } } }),
            h("button", { type: "button", className: "km-btn km-card-action", "data-act": "reject", "data-action": "card-reject-confirm", disabled: !rejectNote.trim(), onClick: submitReject }, "确认"),
            h("button", { type: "button", className: "km-btn km-card-action", "data-action": "card-reject-cancel", onClick: () => { setRejectOpen(false); setRejectNote(""); } }, "取消"))
        : h("div", { className: "km-card-actions" },
            h("button", { type: "button", className: "km-btn km-card-action", "data-act": "done", "data-action": "card-accept", onClick: (event) => { event.stopPropagation(); if (unchecked > 0 || !onAccept) onOpen(task.id); else void onAccept(task, false); } }, "✓ 完成"),
            h("button", { type: "button", className: "km-btn km-card-action", "data-act": "reject", "data-action": "card-reject", onClick: (event) => { event.stopPropagation(); setRejectOpen(true); } }, "✗ 退回"));
      return h("article", {
        className: "km-card", "data-task-id": task.id, "data-priority": task.priority, "data-status": status, "data-blocked": task.blocked ? "true" : "false",
        draggable: !rejectOpen, onDragStart: (event) => onDragStart(event, task),
        onClick: (event) => { if (event.target.closest("button,a,input,textarea")) return; onOpen(task.id); },
      },
        h("h3", null,
          h("span", { className: "km-swatch", "data-priority-swatch": task.priority || "P3", "aria-hidden": "true" }),
          h("button", { type: "button", className: "km-card-open", onClick: () => onOpen(task.id), style: { all: "unset", cursor: "pointer" } }, task.title || "未命名任务")),
        deliverable,
        h("div", { className: "km-card-meta" }, chips),
        actions);
    }

    function TaskRow({ task, onOpen, extra }) {
      return h("li", { className: "km-row", "data-task-id": task.id, onClick: () => onOpen(task.id) },
        h("span", { className: "km-row-title" }, task.title || "未命名任务"),
        h("small", null, statusLabel(task.status)),
        h("small", { className: `km-prio-text km-prio-${task.priority || "P3"}` }, priorityLabel(task.priority)),
        extra || null,
        h("small", null, `v${task.version}`));
    }

    function DetailDrawer({ task, tasks, busy, onClose, onMove, onChecklist, onComment, onAccept, onReject, onExecution, onRelease, onRetryContinue, onOpenSession, onGitAction, onEdit, onTrash }) {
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
          if (target.closest(".km-card, .km-row, .km-scrim, .km-toast")) return;
          onClose();
        };
        document.addEventListener("pointerdown", onPointerDown);
        return () => document.removeEventListener("pointerdown", onPointerDown);
      }, [onClose]);
      if (!task) return null;
      const transitions = (TRANSITIONS[task.status] || []).filter((to) => to !== "done");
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
        task.blocked ? chip("blocked", "blocked", "km-red") : null,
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
              if (readOnly || (!active && !["todo", "in_progress", "in_review"].includes(task.status))) return null;
              const canStart = !task.blocked && !task.claimedBy && !active && (task.status === "todo" || (task.status === "in_progress" && !latest));
              const canStop = active !== undefined;
              const failed = !active && !task.blocked && !task.claimedBy && ["failed", "interrupted", "canceled"].includes(latest?.outcome);
              const canContinue = failed && task.waitingForHuman;
              const canRetry = failed && !canContinue;
              const canResume = !task.blocked && !active && latest?.outcome === "succeeded" && (!task.claimedBy || task.claimedBy === latest.sessionId);
              const canRelease = !active && task.status === "in_progress" && !!task.claimedBy;
              if (!canStart && !canStop && !canContinue && !canRetry && !canResume && !canRelease) return null;
              return h("span", { className: "km-actions", "data-section": "execution-actions" },
                canStart && !failed ? h("button", { type: "button", className: "km-btn km-btn-primary km-action-primary", "data-action": "execution-start", disabled: busy, onClick: () => onExecution(task, "start") }, tr("立即执行")) : null,
                canStop ? h("button", { type: "button", className: "km-btn", "data-action": "execution-stop", disabled: busy, onClick: () => onExecution(task, "stop", active.id) }, "停止") : null,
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
              h("p", null, "主会话：", primarySessionId ? h("button", { type: "button", className: "km-link", "aria-label": `打开主会话 ${primarySessionId}`, onClick: () => onOpenSession(primarySessionId) }, primarySessionId) : "—"),
              sessions.length ? list(sessions, (entry) => h("li", { key: entry.id }, h("button", { type: "button", className: "km-link", "aria-label": `打开会话 ${entry.id}`, onClick: () => onOpenSession(entry.id) }, entry.id), `${entry.title ? ` · ${entry.title}` : ""}${entry.seqEnd !== undefined ? ` · seq ${entry.seqEnd}` : ""}`)) : null,
              h("p", null, `创建：${fmtTime(task.createdAt)} · 更新：${fmtTime(task.updatedAt)}`))),
          section("description", tr("描述"), task.description ? h("p", { className: "km-desc", "data-field": "description" }, task.description) : null),
          section("prompt", tr("执行提示"), task.prompt ? h("p", { className: "km-prompt", "data-field": "prompt" }, task.prompt) : null),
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
            (task.model || task.presetId || task.permission || task.isolation || task.branch || task.execution) ? h(React.Fragment, null,
              h("p", null, `模型：${task.model ? `${task.model.provider}/${task.model.model}${task.model.reasoningEffort ? ` · ${task.model.reasoningEffort}` : ""}` : "跟随默认"}`),
              task.presetId ? h("p", null, `preset：${task.presetId}`) : null,
              h("p", null, `permission：${task.permission || "—"} · isolation：${task.isolation || "—"}${task.branch ? ` · branch：${task.branch}` : ""}`),
              task.execution ? h("p", null, `调度：${task.execution.mode || "claim"}${task.execution.cron ? ` · cron ${task.execution.cron}` : ""}${task.execution.runAt ? ` · runAt ${fmtTime(task.execution.runAt)}` : ""}${task.execution.nextRunAt ? ` · 下次 ${fmtTime(task.execution.nextRunAt)}` : ""}${task.execution.lastSkipReason ? ` · 跳过原因 ${task.execution.lastSkipReason}` : ""}`) : null) : h("p", null, "未配置执行参数。")),
          section("executions", "执行记录",
            executions.length ? list(executions, (execution) => h("li", { key: execution.id }, `${execution.id} · ${execution.outcome}${execution.attempt !== undefined ? ` · attempt ${execution.attempt}` : ""}${execution.sessionId ? ` · ${displayId(execution.sessionId)}` : ""}${execution.startedAt ? ` · 开始 ${fmtTime(execution.startedAt)}` : ""}${execution.endedAt ? ` · 结束 ${fmtTime(execution.endedAt)}` : ""}${execution.errorMessage ? ` · ${execution.errorMessage}` : ""}`,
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
              task.legacyRefs && task.legacyRefs.length ? h("p", null, `旧账本：${task.legacyRefs.map((ref) => `${ref.system}:${ref.id}`).join("、")}`) : null) : h("p", null, "无附加关系。")),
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
      const field = (label, key, type = "text", extra = {}) => h("label", { className: "km-settings-field", style: { display: "block", margin: "7px 0", fontFamily: "ui-monospace,monospace", fontSize: "12px" } },
        h("span", null, `${label} `), h("input", { type, "aria-label": label, name: key, value: form[key], checked: type === "checkbox" ? form[key] : undefined,
          onChange: (event) => update(key, type === "checkbox" ? event.target.checked : type === "number" ? Number(event.target.value) : event.target.value), ...extra }));
      const select = (label, key, options) => h("label", { className: "km-settings-field", style: { display: "block", margin: "7px 0", fontFamily: "ui-monospace,monospace", fontSize: "12px" } },
        h("span", null, `${label} `), h("select", { "aria-label": label, name: key, value: form[key], className: "km-select", onChange: (event) => update(key, event.target.value) }, options.map(([value, text]) => h("option", { key: value, value }, text))));
      return h("section", { "data-section": "settings", "aria-label": "统一设置", style: { marginTop: "20px", borderTop: "1px solid var(--km-rule)", paddingTop: "12px" } },
        h("h3", null, "统一设置"),
        h("p", null, "执行模型留空时跟随 DSH。扫描默认使用本地规则；开启 AI 研判后，会将会话摘要发送给所选模型。预算为每次扫描最多调用次数。"),
        field("模型", "model", "text", { maxLength: 200, placeholder: "provider/model" }),
        field("最大并发", "maxConcurrent", "number", { min: 1, max: 16 }),
        select("默认权限", "defaultPermission", [["read-only", "read-only"], ["workspace-write", "workspace-write"], ["danger-full-access", "danger-full-access"]]),
        select("默认隔离", "defaultIsolation", [["none", "none"], ["worktree", "worktree"]]),
        field("扫描启用", "scanEnabled", "checkbox"),
        field("开启 AI 研判", "aiEnabled", "checkbox"),
        field("AI 预算", "aiBudget", "number", { min: 0, max: 100 }),
        field("完成列显示上限", "doneColumnLimit", "number", { min: 10, max: 500 }),
        select("语言", "locale", [["zh", "简体中文"], ["en", "English"]]),
        select("主题", "theme", [["auto", "auto"], ["light", "light"], ["dark", "dark"]]),
        h("button", { type: "button", className: "km-btn km-save-settings", disabled: busy, onClick: () => onSave({ ...form }) }, "保存设置"));
    }

    function Toolbar({ query, setQuery, blockedOnly, setBlockedOnly, sortBy, setSortBy, workspaceFilter, setWorkspaceFilter, workspaces }) {
      return h("div", { className: "km-toolbar", role: "search" },
        h("input", { className: "km-search", type: "search", value: query, onChange: (event) => setQuery(event.target.value), placeholder: tr("搜索标题、ID 或描述"), "aria-label": "搜索任务" }),
        h("select", { className: "km-select", value: workspaceFilter, onChange: (event) => setWorkspaceFilter(event.target.value), "aria-label": "按工作区筛选" },
          h("option", { value: "" }, tr("全部工作区")), workspaces.map((ws) => h("option", { key: ws.id, value: ws.id, title: ws.path || undefined }, ws.title || ws.path || displayId(ws.id)))),
        h("label", { className: "km-toggle" }, h("input", { type: "checkbox", checked: blockedOnly, onChange: (event) => setBlockedOnly(event.target.checked) }), tr("只看 blocked")),
        h("select", { className: "km-select", value: sortBy, onChange: (event) => setSortBy(event.target.value), "aria-label": "排序" },
          h("option", { value: "updated" }, "最近更新"), h("option", { value: "priority" }, "优先级"), h("option", { value: "title" }, "标题")));
    }

    function Pager({ page, setPage, pageCount, total, pageSize }) {
      if (pageCount <= 1) return h("div", { className: "km-pager" }, `共 ${total} 条`);
      return h("div", { className: "km-pager" },
        h("button", { type: "button", className: "km-btn", disabled: page <= 1, onClick: () => setPage(page - 1), "aria-label": "上一页" }, "上一页"),
        h("span", null, `第 ${page} / ${pageCount} 页 · 共 ${total} 条`),
        h("button", { type: "button", className: "km-btn", disabled: page >= pageCount, onClick: () => setPage(page + 1), "aria-label": "下一页" }, "下一页"));
    }

    function useSchedule(execution = {}) {
      const [cron, setCron] = useState(execution.cron || "");
      const [runAt, setRunAt] = useState(String(execution.runAt ?? ""));
      const [periodic, setPeriodic] = useState(execution.periodicCompletion || "spawn");
      const scheduled = !!(cron.trim() || runAt.trim());
      const value = scheduled ? { mode: "scheduled",
        ...(cron.trim() ? { cron: cron.trim(), periodicCompletion: periodic } : {}),
        ...(runAt.trim() ? { runAt: runAt.trim() } : {}) } : { mode: "claim" };
      let error = "";
      if (cron.trim() && runAt.trim()) error = "请只填 cron 或一次性运行时间中的一项。";
      else if (runAt.trim() && !Number.isFinite(Number(runAt)) && Number.isNaN(Date.parse(runAt))) error = "一次性运行时间无效。";
      const changed = cron !== (execution.cron || "") || runAt !== String(execution.runAt ?? "") || periodic !== (execution.periodicCompletion || "spawn");
      return { scheduled, value, changed, error, fields: h(React.Fragment, null,
        h("label", { className: "km-field" }, "周期执行（五段 cron）", h("input", { name: "cron", "aria-label": "编辑 cron", value: cron, onChange: (e) => setCron(e.target.value), maxLength: 120, placeholder: "如 0 9 * * 1-5" })),
        h("label", { className: "km-field" }, "一次性运行时间（与 cron 二选一）", h("input", { name: "runAt", "aria-label": "编辑 runAt", value: runAt, onChange: (e) => setRunAt(e.target.value), maxLength: 120, placeholder: "YYYY-MM-DD HH:mm 或毫秒时间戳" })),
        cron.trim() ? h("label", { className: "km-field" }, "周期完成策略", h("select", { name: "periodicCompletion", "aria-label": "周期完成策略", value: periodic, onChange: (e) => setPeriodic(e.target.value) }, h("option", { value: "spawn" }, "保留本卡并新建下一轮"), h("option", { value: "rearm" }, "回到待办等待下一轮"))) : null,
        scheduled ? h("small", { className: "km-field-wide" }, "仅待办任务会自动执行。两个时间字段均留空表示手动执行。") : null) };
    }

    function Dependencies({ tasks, workspaceId, taskId, ids, setIds }) {
      const choices = tasks.filter((row) => row.id !== taskId && row.workspaceId === workspaceId && !row.trashedAt && !["archived", "canceled"].includes(row.status));
      return h("div", { className: "km-field km-field-wide" },
        h("label", null, "前置任务（同工作区）", h("select", { "aria-label": "添加前置任务", value: "", onChange: (e) => { if (e.target.value) setIds([...ids, e.target.value]); } },
          h("option", { value: "" }, "选择任务，前置任务交付后才能启动"),
          choices.filter((row) => !ids.includes(row.id)).map((row) => h("option", { key: row.id, value: row.id }, `${row.title} · ${statusLabel(row.status)}`)))),
        ids.map((id) => h("button", { key: id, type: "button", className: "km-btn", onClick: () => setIds(ids.filter((value) => value !== id)) }, `移除前置：${tasks.find((row) => row.id === id)?.title || id} ×`)));
    }

    function NewTaskDialog({ workspaces, tasks, defaults, initialWorkspace, initialStatus = "backlog", busy, onClose, onCreate }) {
      const [title, setTitle] = useState("");
      const [description, setDescription] = useState("");
      const [criteria, setCriteria] = useState("");
      const [checklistText, setChecklistText] = useState("");
      const [status, setStatus] = useState(initialStatus === "todo" ? "todo" : "backlog");
      const [priority, setPriority] = useState("P2");
      const [workspaceId, setWorkspaceId] = useState(initialWorkspace || workspaces[0]?.id || "inbox");
      const [blockedBy, setBlockedBy] = useState([]);
      const schedule = useSchedule();
      const [modelInput, setModelInput] = useState("");
      const [promptText, setPromptText] = useState("");
      const [presetId, setPresetId] = useState("");
      const [permission, setPermission] = useState(defaults?.defaultPermission || "workspace-write");
      const [isolation, setIsolation] = useState(defaults?.defaultIsolation || "none");
      const [submitting, setSubmitting] = useState(false);
      const [error, setError] = useState("");
      useEffect(() => { const onKey = (event) => { if (event.key === "Escape") { event.preventDefault(); onClose(); } }; window.addEventListener("keydown", onKey); return () => window.removeEventListener("keydown", onKey); }, [onClose]);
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
        const checklist = checklistText.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
        if (checklist.length > 30 || checklist.some((item) => item.length > 200)) { setError("验收清单最多 30 项，每项不超过 200 字。"); return; }
        setSubmitting(true); setError("");
        const ok = await onCreate({ title: title.trim(), description: description.trim(), workspaceId, status, priority,
          blockedBy, ...(schedule.scheduled ? { execution: schedule.value } : {}),
          ...(promptText.trim() ? { prompt: promptText.trim() } : {}),
          ...(model ? { model } : {}),
          ...(presetId.trim() ? { presetId: presetId.trim() } : {}),
          permission, isolation,
          ...(criteria.trim() ? { acceptanceCriteria: criteria.trim() } : {}), ...(checklist.length ? { checklist } : {}) });
        setSubmitting(false);
        if (ok) onClose(); else setError("创建失败，请查看页面提示。");
      };
      return h("div", { className: "km-scrim km-modal-scrim", onMouseDown: (event) => { if (event.target === event.currentTarget) onClose(); } },
        h("form", { className: "km-modal", role: "dialog", "aria-modal": "true", "aria-label": "新建任务", onSubmit: submit },
          h("div", { className: "km-drawer-top" },
            h("div", null, h("div", { className: "km-kicker" }, "NEW TASK"), h("h2", null, "新建任务")),
            h("button", { type: "button", className: "km-btn", "aria-label": "关闭新建任务", onClick: onClose }, "取消")),
          h("div", { className: "km-form-grid" },
            h("label", { className: "km-field km-field-wide" }, "标题", h("input", { name: "title", "aria-label": "任务标题", value: title, onChange: (e) => setTitle(e.target.value), maxLength: 300, required: true, autoFocus: true })),
            h("label", { className: "km-field km-field-wide" }, "描述", h("textarea", { name: "description", "aria-label": "任务描述", value: description, onChange: (e) => setDescription(e.target.value), maxLength: 8000 })),
            h("label", { className: "km-field" }, "工作区", h("select", { name: "workspaceId", "aria-label": "任务工作区", value: workspaceId, onChange: (e) => { setWorkspaceId(e.target.value); setBlockedBy([]); } }, workspaces.length === 0 ? h("option", { value: "inbox" }, "inbox") : workspaces.map((ws) => h("option", { key: ws.id, value: ws.id }, ws.title || ws.path || displayId(ws.id))))),
            h("label", { className: "km-field" }, "初始状态", h("select", { name: "status", "aria-label": "初始状态", value: status, onChange: (e) => setStatus(e.target.value) }, h("option", { value: "backlog" }, "待规划"), h("option", { value: "todo" }, "待办"))),
            h("label", { className: "km-field" }, "优先级", h("select", { name: "priority", "aria-label": "任务优先级", value: priority, onChange: (e) => setPriority(e.target.value) }, ["P0", "P1", "P2", "P3"].map((p) => h("option", { key: p, value: p }, priorityLabel(p))))),
            h("label", { className: "km-field" }, "验收标准", h("textarea", { name: "acceptanceCriteria", "aria-label": "验收标准", value: criteria, onChange: (e) => setCriteria(e.target.value) })),
            h("label", { className: "km-field km-field-wide" }, "执行提示", h("textarea", { name: "prompt", "aria-label": "执行提示", value: promptText, onChange: (e) => setPromptText(e.target.value), maxLength: 8000, placeholder: "交给执行会话的任务指令（留空使用描述或标题）" })),
            h("label", { className: "km-field" }, "任务模型", h("input", { name: "model", "aria-label": "任务模型", value: modelInput, onChange: (e) => setModelInput(e.target.value), maxLength: 200, placeholder: "provider/model（留空跟随设置）" })),
            h("label", { className: "km-field" }, "执行模式（preset）", h("input", { name: "presetId", "aria-label": "执行模式（preset）", value: presetId, onChange: (e) => setPresetId(e.target.value), maxLength: 100 })),
            h("label", { className: "km-field" }, "执行权限", h("select", { name: "permission", "aria-label": "执行权限", value: permission, onChange: (e) => setPermission(e.target.value) }, h("option", { value: "read-only" }, "只读"), h("option", { value: "workspace-write" }, "工作区写入"), h("option", { value: "danger-full-access" }, "完全访问"))),
            h("label", { className: "km-field" }, "隔离方式", h("select", { name: "isolation", "aria-label": "隔离方式", value: isolation, onChange: (e) => setIsolation(e.target.value) }, h("option", { value: "none" }, "不隔离"), h("option", { value: "worktree" }, "Git worktree"))),
            h("label", { className: "km-field km-field-wide" }, "验收清单（每行一项）", h("textarea", { name: "checklist", "aria-label": "验收清单", value: checklistText, onChange: (e) => setChecklistText(e.target.value), placeholder: "例如：看板出现新任务" })),
            h(Dependencies, { tasks, workspaceId, ids: blockedBy, setIds: setBlockedBy }),
            schedule.fields),
          error ? h("div", { role: "alert", style: { color: "var(--km-red)", marginTop: "10px", fontSize: "12px" } }, error) : null,
          h("div", { className: "km-actions", style: { marginTop: "14px" } },
            h("button", { type: "submit", className: "km-btn km-btn-primary", "data-action": "submit-new-task", disabled: busy || submitting || !title.trim() }, submitting ? "创建中…" : "创建任务"))));
    }

    function EditTaskDialog({ task, tasks, busy, onClose, onSave }) {
      const [title, setTitle] = useState(task.title || "");
      const [description, setDescription] = useState(task.description || "");
      const [promptText, setPromptText] = useState(task.prompt || "");
      const [priority, setPriority] = useState(task.priority || "P2");
      const [criteria, setCriteria] = useState(task.acceptanceCriteria || "");
      const [modelInput, setModelInput] = useState(task.model ? `${task.model.provider}/${task.model.model}` : "");
      const [presetId, setPresetId] = useState(task.presetId || "");
      const [permission, setPermission] = useState(task.permission || "workspace-write");
      const [isolation, setIsolation] = useState(task.isolation || "none");
      const schedule = useSchedule(task.execution || {});
      const [blockedBy, setBlockedBy] = useState(task.blockedBy || []);
      const [blocked, setBlocked] = useState(!!task.blocked);
      const [waitingForHuman, setWaiting] = useState(!!task.waitingForHuman);
      const [waitingReason, setReason] = useState(task.waitingReason || "");
      const [submitting, setSubmitting] = useState(false);
      const [error, setError] = useState("");
      useEffect(() => { const onKey = (event) => { if (event.key === "Escape") { event.preventDefault(); onClose(); } }; window.addEventListener("keydown", onKey); return () => window.removeEventListener("keydown", onKey); }, [onClose]);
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
          permission, isolation, blocked, waitingForHuman, waitingReason: waitingReason.trim(),
          ...(blockedBy !== task.blockedBy && (blockedBy.length || task.blockedBy?.length) ? { blockedBy } : {}),
          ...(schedule.changed ? { execution: schedule.value } : {}),
        });
        setSubmitting(false);
        if (ok) onClose(); else setError("保存失败，请查看页面提示。");
      };
      return h("div", { className: "km-scrim km-modal-scrim", onMouseDown: (event) => { if (event.target === event.currentTarget) onClose(); } },
        h("form", { className: "km-modal", role: "dialog", "aria-modal": "true", "aria-label": "编辑任务", onSubmit: submit },
          h("div", { className: "km-drawer-top" },
            h("div", null, h("div", { className: "km-kicker" }, "EDIT TASK"), h("h2", null, "编辑任务")),
            h("button", { type: "button", className: "km-btn", "aria-label": "关闭编辑任务", onClick: onClose }, "取消")),
          h("div", { className: "km-form-grid" },
            h("label", { className: "km-field km-field-wide" }, "标题", h("input", { name: "title", "aria-label": "任务标题", value: title, onChange: (e) => setTitle(e.target.value), maxLength: 300, required: true, autoFocus: true })),
            h("label", { className: "km-field km-field-wide" }, "描述", h("textarea", { name: "description", "aria-label": "任务描述", value: description, onChange: (e) => setDescription(e.target.value), maxLength: 8000 })),
            h("label", { className: "km-field km-field-wide" }, "执行提示", h("textarea", { name: "prompt", "aria-label": "执行提示", value: promptText, onChange: (e) => setPromptText(e.target.value), maxLength: 8000 })),
            h("label", { className: "km-field" }, "优先级", h("select", { name: "priority", "aria-label": "任务优先级", value: priority, onChange: (e) => setPriority(e.target.value) }, ["P0", "P1", "P2", "P3"].map((p) => h("option", { key: p, value: p }, priorityLabel(p))))),
            h("label", { className: "km-field" }, "任务模型", h("input", { name: "model", "aria-label": "任务模型", value: modelInput, onChange: (e) => setModelInput(e.target.value), maxLength: 200, placeholder: "provider/model（留空跟随设置）" })),
            h("label", { className: "km-field" }, "执行模式（preset）", h("input", { name: "presetId", "aria-label": "执行模式（preset）", value: presetId, onChange: (e) => setPresetId(e.target.value), maxLength: 100 })),
            h("label", { className: "km-field" }, "执行权限", h("select", { name: "permission", "aria-label": "执行权限", value: permission, onChange: (e) => setPermission(e.target.value) }, h("option", { value: "read-only" }, "只读"), h("option", { value: "workspace-write" }, "工作区写入"), h("option", { value: "danger-full-access" }, "完全访问"))),
            h("label", { className: "km-field" }, "隔离方式", h("select", { name: "isolation", "aria-label": "隔离方式", value: isolation, onChange: (e) => setIsolation(e.target.value) }, h("option", { value: "none" }, "不隔离"), h("option", { value: "worktree" }, "Git worktree"))),
            h(Dependencies, { tasks, workspaceId: task.workspaceId, taskId: task.id, ids: blockedBy, setIds: setBlockedBy }),
            h("label", { className: "km-toggle" }, h("input", { type: "checkbox", checked: blocked, onChange: (e) => setBlocked(e.target.checked) }), "阻塞执行"),
            h("label", { className: "km-toggle" }, h("input", { type: "checkbox", checked: waitingForHuman, onChange: (e) => setWaiting(e.target.checked) }), "等待人工处理"),
            waitingForHuman ? h("label", { className: "km-field km-field-wide" }, "等待原因", h("input", { value: waitingReason, onChange: (e) => setReason(e.target.value) })) : null,
            schedule.fields,
            h("label", { className: "km-field km-field-wide" }, "验收标准", h("textarea", { name: "acceptanceCriteria", "aria-label": "验收标准", value: criteria, onChange: (e) => setCriteria(e.target.value) }))),
          error ? h("div", { role: "alert", style: { color: "var(--km-red)", marginTop: "10px", fontSize: "12px" } }, error) : null,
          h("div", { className: "km-actions", style: { marginTop: "14px" } },
            h("button", { type: "submit", className: "km-btn km-btn-primary", "data-action": "submit-edit-task", disabled: busy || submitting || !title.trim() }, submitting ? "保存中…" : "保存任务"))));
    }

    function TransferPanel({ busy, onChanged, onNotify }) {
      const [text, setText] = useState("");
      const [fileName, setFileName] = useState("");
      const [mode, setMode] = useState("merge");
      const [preview, setPreview] = useState(null);
      const [working, setWorking] = useState(false);
      const [error, setError] = useState("");
      const post = async (path, body) => {
        const response = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok || payload.ok === false) throw new Error(payload.message || payload.error || `请求失败（${response.status}）`);
        return payload;
      };
      const chooseFile = async (event) => { const file = event.target.files && event.target.files[0]; if (!file) return; setFileName(file.name); setText(await file.text()); setPreview(null); setError(""); };
      const previewNow = async () => { if (!text.trim() || working) return; setWorking(true); setError(""); try { const payload = await post("/kanban-master/api/import/preview", { input: text, mode }); setPreview(payload.preview); } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); setPreview(null); } finally { setWorking(false); } };
      const applyNow = async () => { if (working || !preview || !preview.ok) return; setWorking(true); setError(""); try { const payload = await post("/kanban-master/api/import/apply", { input: text, mode }); setPreview(null); setText(""); setFileName(""); onNotify(`已导入：新增 ${payload.result.added.length}，更新 ${payload.result.updated.length}，未变 ${payload.result.unchanged.length}。`); await onChanged(); } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); } finally { setWorking(false); } };
      const dirty = Boolean(preview);
      return h("section", { "data-section": "transfer", "aria-label": "导入导出", style: { marginTop: "20px", borderTop: "1px solid var(--km-rule)", paddingTop: "12px" } },
        h("h3", null, "导入 / 导出"),
        h("p", null, "导出当前台账 JSON 或 CSV。导入支持统一导出 JSON，也支持旧 dsh-taskboard 的 schemaVersion 1 账本；合并不会删除现有任务。"),
        h("div", { className: "km-actions" },
          h("a", { className: "km-btn", style: { textDecoration: "none" }, href: "/kanban-master/api/export?format=json", download: "dsh-kanban-master-export.json" }, "导出 JSON"),
          h("a", { className: "km-btn", style: { textDecoration: "none" }, href: "/kanban-master/api/export?format=csv", download: "dsh-kanban-master-export.csv" }, "导出 CSV")),
        h("div", { className: "km-actions", style: { marginTop: "10px", alignItems: "center" } },
          h("input", { type: "file", accept: ".json,application/json", "aria-label": "选择导入文件", onChange: chooseFile }),
          h("select", { className: "km-select", "aria-label": "导入模式", value: mode, onChange: (e) => { setMode(e.target.value); setPreview(null); } }, h("option", { value: "merge" }, "合并导入（保留现有任务）"), h("option", { value: "replace" }, "替换整个台账"))),
        fileName ? h("p", null, `已选择：${fileName}`) : null,
        h("textarea", { className: "km-select", "aria-label": "导入 JSON 内容", placeholder: "也可以把导出的 JSON 粘贴到这里…", value: text, onChange: (e) => { setText(e.target.value); setPreview(null); } }),
        h("div", { className: "km-actions", style: { marginTop: "8px" } },
          h("button", { type: "button", className: "km-btn", disabled: working || busy || !text.trim(), onClick: () => void previewNow() }, "预览导入"),
          h("button", { type: "button", className: "km-btn km-btn-primary", disabled: working || busy || !dirty, onClick: () => void applyNow() }, "确认导入")),
        error ? h("div", { className: "km-import-preview km-red", role: "alert" }, error) : null,
        preview ? h("div", { className: "km-import-preview", role: "status" }, preview.ok ? `合并模式：待导入 ${preview.incomingTasks} 张 · 新增 ${preview.added.length} · 更新 ${preview.updated.length} · 未变 ${preview.unchanged.length}${preview.attachmentsOmitted ? ` · 附件元数据 ${preview.attachmentsOmitted}` : ""}` : `无法导入：${preview.error || "未知错误"}`) : null);
    }

    function BackupsPanel({ busy, onChanged, onNotify }) {
      const [backups, setBackups] = useState([]);
      const [error, setError] = useState("");
      const [working, setWorking] = useState(false);
      const loadBackups = async () => {
        try {
          const payload = await requestJson("/kanban-master/api/command", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op: "backup.list", payload: {} }) });
          setBackups((payload.data && payload.data.backups) || []);
          setError("");
        } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
      };
      useEffect(() => { void loadBackups(); }, []);
      const restore = async (file) => {
        if (working || busy) return;
        setWorking(true);
        try {
          await requestJson("/kanban-master/api/command", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op: "backup.restore", payload: { file } }) });
          onNotify(`已恢复备份：${String(file).split("/").pop()}`);
          await loadBackups();
          await onChanged();
        } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
        finally { setWorking(false); }
      };
      const recent = backups.slice().reverse().slice(0, 10);
      return h("section", { "data-section": "backups", "aria-label": "备份与恢复", style: { marginTop: "20px", borderTop: "1px solid var(--km-rule)", paddingTop: "12px" } },
        h("h3", null, `备份与恢复（${backups.length}）`),
        h("p", null, "每次账本变更前都会自动生成备份；恢复会把账本回滚到该备份并重新递增 revision。"),
        recent.length === 0 ? h("p", null, "还没有可用备份。") : h("ul", { className: "km-list" }, recent.map((file) => h("li", { key: file, className: "km-row" },
          h("span", { className: "km-inline" }, String(file).split("/").pop()),
          h("button", { type: "button", className: "km-btn", "data-action": "backup-restore", disabled: working || busy, onClick: () => void restore(file) }, "恢复")))),
        error ? h("div", { role: "alert", className: "km-red" }, error) : null);
    }

    function BoardPage({ embedded = false } = {}) {
      const initialUi = useMemo(() => readUiState(), []);
      const queryView = readViewFromUrl();
      const [state, setState] = useState({ loading: true, error: null, ledger: null, revision: 0, workspaces: [] });
      const [view, setView] = useState(() => (VIEWS.some(([id]) => id === queryView) ? queryView : (VIEWS.some(([id]) => id === initialUi.view) ? initialUi.view : "board")));
      const [query, setQuery] = useState(() => typeof initialUi.query === "string" ? initialUi.query : "");
      const [blockedOnly, setBlockedOnly] = useState(() => initialUi.blockedOnly === true);
      const [sortBy, setSortBy] = useState(() => ["updated", "priority", "title"].includes(initialUi.sortBy) ? initialUi.sortBy : "updated");
      const [workspaceFilter, setWorkspaceFilter] = useState(() => typeof initialUi.workspaceFilter === "string" ? initialUi.workspaceFilter : "");
      const [page, setPage] = useState(() => Number.isInteger(initialUi.page) && initialUi.page > 0 ? initialUi.page : 1);
      const [focusId, setFocusId] = useState(() => new URLSearchParams(window.location.search).get("task"));
      const [toast, setToast] = useState("");
      const [busy, setBusy] = useState(false);
      const [dragging, setDragging] = useState(null);
      const [dropTarget, setDropTarget] = useState(null);
      const [groupWorkspaceId, setGroupWorkspaceId] = useState("");
      const [collapsedGroups, setCollapsedGroups] = useState(() => new Set(Array.isArray(initialUi.collapsedGroups) ? initialUi.collapsedGroups.filter((value) => typeof value === "string") : []));
      const [createStatus, setCreateStatus] = useState(null);
      const [editTask, setEditTask] = useState(null);
      const [preview, setPreview] = useState(null);
      const [scanning, setScanning] = useState(false);
      const [scanResult, setScanResult] = useState(null);
      const [showAllDone, setShowAllDone] = useState(false);
      const [doneCollapsed, setDoneCollapsed] = useState(() => initialUi.doneCollapsed === true);
      const pageSize = 24;
      const sessionEdits = useRef(new Map());
      const tasksRef = useRef([]);

      const load = useCallback(async (quiet = false) => {
        if (!quiet) setState((previous) => ({ ...previous, loading: true, error: null }));
        try {
          const payload = await requestJson("/kanban-master/api/state");
          setState((current) => current.revision > payload.revision ? current : {
            loading: false, error: null, ledger: payload.ledger, revision: payload.revision,
            scanRunning: payload.scanRunning, groupPlans: payload.groupPlans || [],
            workspaces: Array.isArray(payload.workspaces) ? payload.workspaces : [],
          });
        } catch (error) {
          setState((previous) => ({ ...previous, loading: false, error: error instanceof Error ? error.message : String(error) }));
        }
      }, []);

      useEffect(() => { void load(); }, [load]);
      useEffect(() => {
        if (typeof EventSource === "undefined") return undefined;
        const source = new EventSource("/kanban-master/api/events");
        let timer;
        const refresh = () => { if (timer) return; timer = setTimeout(() => { timer = undefined; void load(true); }, 60); };
        source.addEventListener("snapshot", refresh);
        source.addEventListener("change", refresh);
        return () => { if (timer) clearTimeout(timer); source.close(); };
      }, [load]);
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
      const tasks = useMemo(() => (state.ledger && Array.isArray(state.ledger.tasks) ? state.ledger.tasks : []), [state.ledger]);
      const workspaces = useMemo(() => {
        const rows = Array.isArray(state.workspaces) ? state.workspaces : [];
        const byId = new Map(rows.map((row) => [String(row.id), row]));
        const ids = new Set([...rows.map((row) => String(row.id)), ...tasks.map((task) => task.workspaceId).filter(Boolean)]);
        return [...ids].map((id) => { const row = byId.get(String(id)); return { id: String(id), title: row && row.title ? row.title : "", path: row && row.path ? row.path : "" }; });
      }, [state.workspaces, tasks]);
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
        let list = tasks.filter((task) => !task.trashedAt);
        if (workspaceFilter) list = list.filter((task) => task.workspaceId === workspaceFilter);
        if (blockedOnly) list = list.filter((task) => task.blocked === true);
        if (needle) list = list.filter((task) => [task.id, task.title, task.description, task.prompt, ...taskSessionIds(task)].filter(Boolean).join(" ").toLowerCase().includes(needle));
        const priorityRank = { P0: 0, P1: 1, P2: 2, P3: 3 };
        list = [...list].sort((a, b) => sortBy === "title" ? String(a.title || "").localeCompare(String(b.title || ""))
          : sortBy === "priority" ? (priorityRank[a.priority] ?? 9) - (priorityRank[b.priority] ?? 9) || (b.updatedAt || 0) - (a.updatedAt || 0)
            : (b.updatedAt || 0) - (a.updatedAt || 0));
        return list;
      }, [tasks, query, blockedOnly, sortBy, workspaceFilter]);
      const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
      useEffect(() => { if (page > pageCount) setPage(pageCount); }, [page, pageCount]);
      useEffect(() => { setPage(1); }, [query, blockedOnly, sortBy, workspaceFilter, view]);
      useEffect(() => { writeUiState({ view, query, blockedOnly, sortBy, workspaceFilter, page, collapsedGroups: Array.from(collapsedGroups), doneCollapsed }); }, [view, query, blockedOnly, sortBy, workspaceFilter, page, collapsedGroups, doneCollapsed]);
      useEffect(() => {
        if (state.ledger && workspaceFilter && !workspaces.some((ws) => ws.id === workspaceFilter)) setWorkspaceFilter("");
      }, [state.ledger, workspaces, workspaceFilter]);

      const toggleWorkspaceGroup = (key) => setCollapsedGroups((previous) => { const next = new Set(previous); if (next.has(key)) next.delete(key); else next.add(key); return next; });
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
      const previewGroup = async (policy) => {
        if (busy) return;
        const targetWorkspace = effectiveGroupWorkspaceId;
        if (!targetWorkspace) { setToast("请先选择要执行的工作区。"); return; }
        setBusy(true);
        try {
          const label = workspaceName(targetWorkspace) || displayId(targetWorkspace);
          const title = `${label} · ${policy === "serial" ? "串行" : "并行"}执行`;
          const { data } = await command("group.preview", { workspaceId: targetWorkspace });
          if (!data.length) { setToast("没有可执行的待办任务，请检查依赖、定时配置、认领和阻塞状态。"); return; }
          setPreview({ title, policy, workspaceId: targetWorkspace, rows: data });
        } catch (error) { setToast(`读取执行列表失败：${error.message}`); }
        finally { setBusy(false); }
      };
      const groupAction = async (op, payload) => {
        if (busy) return;
        setBusy(true);
        try {
          await command(op, payload);
          setToast(op === "group.create" ? "执行组已启动，可在「维护」查看或暂停。" : "执行组已更新。");
          await load(true);
        } catch (error) { setToast(`执行组操作失败：${error.message}`); }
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
          setToast("已退回修改，退回原因会进入下一轮执行提示。");
          await load(true);
          return true;
        } catch (error) { setToast(`退回未完成：${error instanceof Error ? error.message : String(error)}`); return false; }
        finally { setBusy(false); }
      };
      const executionAction = async (task, action, executionId) => {
        if (busy) return;
        setBusy(true);
        try {
          const payload = action === "start" ? { id: task.id, ifVersion: task.version } : { executionId };
          const { data } = await command(`execution.${action}`, payload);
          if (action === "stop" && !data.stopped) throw new Error("该执行已经结束。");
          setToast({ start: "已加入执行队列。", stop: "已停止执行。", retry: "已重试执行。", resume: "已请求续跑。" }[action] || "执行操作已提交。");
          await load(true);
        } catch (error) { setToast(`执行操作未完成：${error instanceof Error ? error.message : String(error)}`); }
        finally { setBusy(false); }
      };
      const retryContinue = async (task) => {
        if (busy) return;
        setBusy(true);
        try {
          await requestJson("/kanban-master/api/command", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op: "task.retry_continue", payload: { id: task.id, ifVersion: task.version } }) });
          setToast("已重置重试/续跑预算并请求继续执行。");
          await load(true);
        } catch (error) { setToast(`继续执行未完成：${error instanceof Error ? error.message : String(error)}`); }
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
      const createTask = async (draft) => {
        if (busy) return false;
        setBusy(true);
        try {
          const payload = await requestJson("/kanban-master/api/command", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op: "task.create", payload: draft }) });
          setToast(`已创建任务 ${displayId(payload.data.id)}。`);
          if (workspaceFilter && workspaceFilter !== draft.workspaceId) setWorkspaceFilter(draft.workspaceId);
          setQuery(""); setBlockedOnly(false); setPage(1); setView("board");
          setCollapsedGroups((previous) => { const next = new Set(previous); next.delete(`${draft.status}:${draft.workspaceId}`); return next; });
          await load(true);
          return true;
        } catch (error) { setToast(`创建失败：${error instanceof Error ? error.message : String(error)}`); return false; }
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
      const onDragStart = (event, task) => { setDragging(task.id); try { event.dataTransfer.setData("text/plain", task.id); event.dataTransfer.effectAllowed = "move"; } catch { /* ignore */ } };
      const onDrop = async (event, status) => { event.preventDefault(); setDropTarget(null); const id = dragging || event.dataTransfer.getData("text/plain"); setDragging(null); const task = tasks.find((candidate) => candidate.id === id); if (task && task.status !== status) await moveTask(task, status); };
      const focusTask = focusId ? tasks.find((task) => task.id === focusId) : null;

      const columns = VIEWS.map(([id, label]) => h("button", { key: id, type: "button", role: "tab", className: "km-tab", "aria-selected": view === id ? "true" : "false", onClick: () => setView(id) }, tr(label)));
      let body = null;
      if (state.loading) body = h("div", { className: "km-loading", role: "status" }, "正在读取任务台账…");
      else if (state.error) body = h("div", { className: "km-error", role: "alert" }, h("p", null, `无法读取任务台账：${state.error}`), h("button", { type: "button", className: "km-btn", onClick: () => void load() }, "重试"));
      else if (tasks.length === 0 && view === "board") body = h("div", { className: "km-empty" }, h("p", null, "还没有任务。"), scanButton(workspaceFilter || undefined, "扫描会话"), h("button", { type: "button", className: "km-btn km-btn-primary", "data-action": "new-task-empty", onClick: () => setCreateStatus("backlog") }, "＋ 新建任务"));
      else if (view === "board") {
        body = h(React.Fragment, null,
          h("div", { className: "km-groupbar", "data-section": "workspace-group-actions", style: { display: "flex", flexWrap: "wrap", gap: "8px", alignItems: "center", marginBottom: "6px", flex: "0 0 auto", fontFamily: "ui-monospace,monospace", fontSize: "12px" } },
            h("span", null, "按工作区执行："),
            h("select", { className: "km-select", "aria-label": "执行组工作区", value: effectiveGroupWorkspaceId, disabled: busy || !!workspaceFilter || workspaceOptions.length === 0, onChange: (event) => setGroupWorkspaceId(event.target.value) },
              workspaceOptions.length === 0 ? h("option", { value: "" }, "暂无工作区") : workspaceOptions.map((option) => h("option", { key: option.id, value: option.id }, option.label))),
            h("button", { type: "button", className: "km-btn", disabled: busy || !effectiveGroupWorkspaceId, "data-action": "group-serial", onClick: () => void previewGroup("serial") }, "串行执行"),
            h("button", { type: "button", className: "km-btn", disabled: busy || !effectiveGroupWorkspaceId, "data-action": "group-parallel", onClick: () => void previewGroup("parallel") }, "并行执行"),
            h("span", { className: "km-inline" }, "仅工作区可执行待办，确认后启动")),
          h("div", { className: "km-board", "aria-label": "任务看板" }, STATUSES.map((status) => {
            const rows = filtered.filter((task) => task.status === status);
            const doneLimitRaw = state.ledger && state.ledger.settings && state.ledger.settings.unified ? state.ledger.settings.unified.doneColumnLimit : undefined;
            const doneLimit = Number.isInteger(doneLimitRaw) && doneLimitRaw >= 10 && doneLimitRaw <= 500 ? doneLimitRaw : 50;
            const collapsed = status === "done" && doneCollapsed;
            const capped = status === "done" && !collapsed && !query.trim() && !showAllDone && rows.length > doneLimit;
            const rendered = capped
              ? rows.slice().sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0)).slice(0, doneLimit)
              : rows;
            const cardFor = (task) => h(TaskCard, { key: task.id, task, onOpen: openTask, onDragStart, onOpenSession: jumpToSession, onAccept: acceptTask, onReject: rejectTask });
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
            return h("section", { key: status, className: `km-column${dropTarget === status ? " km-drop" : ""}`, "data-status": status,
              onDragOver: (event) => { event.preventDefault(); if (dropTarget !== status) setDropTarget(status); }, onDragLeave: () => { if (dropTarget === status) setDropTarget(null); },
              onDrop: (event) => void onDrop(event, status) },
              h("div", { className: "km-colhead" }, h("h2", null, statusLabel(status)), h("span", { className: "km-count" }, String(rows.length)),
                status === "done" ? h("button", { type: "button", className: "km-coladd", "data-action": "toggle-done-collapsed", "aria-label": doneCollapsed ? "展开已完成列" : "折叠已完成列", onClick: () => setDoneCollapsed((value) => !value) }, doneCollapsed ? "▸" : "▾") : null,
                (status === "backlog" || status === "todo") ? h("button", { type: "button", className: "km-coladd", "data-action": "new-task-column", "aria-label": `在${statusLabel(status)}中新建任务`, onClick: () => setCreateStatus(status) }, "＋") : null),
              collapsed
                ? h("div", { className: "km-empty", "data-section": "done-collapsed" }, `已完成列已折叠 · 共 ${rows.length} 张`)
                : rows.length === 0 ? h("div", { className: "km-empty" }, "这一列没有任务。")
                  : h(React.Fragment, null,
                    capped ? h("div", { className: "km-colnote", "data-section": "done-cap" }, `仅显示最近 ${doneLimit} / 共 ${rows.length} 张 `, h("button", { type: "button", className: "km-btn", "data-action": "show-all-done", onClick: () => setShowAllDone(true) }, "显示全部")) : null,
                    h("div", { className: "km-cards" }, !workspaceFilter ? groupedCards(rendered) : rendered.map(cardFor))));
          })),
          (() => {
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
        body = h("div", { className: "km-pane" }, h("h2", { className: "km-pane-title" }, "任务列表"), listContent,
          h(Pager, { page, setPage, pageCount, total: filtered.length, pageSize }));
      } else if (view === "inbox") {
        const waiting = filtered.filter((task) => !["done", "archived", "canceled"].includes(task.status) && (task.status === "in_review" || task.waitingForHuman || task.blocked || (task.attention && task.attention !== "none")));
        body = h("div", { className: "km-pane" }, h("h2", { className: "km-pane-title" }, "待处理"), h("p", null, "等待人工、待验收、阻塞或需要关注的卡片。"),
          waiting.length === 0 ? h("div", { className: "km-empty" }, "目前没有待处理事项。") : h("ul", { className: "km-list" }, waiting.map((task) => h(TaskRow, { key: task.id, task, onOpen: openTask, extra: h("small", null, task.waitingForHuman ? `等待：${task.waitingReason || ""}` : task.status === "in_review" ? "待验收" : task.attention || "blocked") }))));
      } else if (view === "projects") {
        body = h("div", { className: "km-pane" }, h("h2", { className: "km-pane-title" }, "项目"),
          workspaces.length === 0 ? h("div", { className: "km-empty" }, "暂无工作区。") : h("ul", { className: "km-list" }, workspaces.map((ws) => {
            const rows = tasks.filter((task) => !task.trashedAt && task.workspaceId === ws.id);
            return h("li", { key: ws.id, className: "km-row" }, h("button", { type: "button", className: "km-btn", onClick: () => { setWorkspaceFilter(ws.id); setQuery(""); setBlockedOnly(false); setView("list"); } }, ws.title || ws.path || displayId(ws.id)), ws.path ? h("small", null, ws.path) : null, h("span", null, `${rows.length} 个任务`), h("small", null, `${rows.filter((t) => t.status === "in_progress").length} 进行中`), scanButton(ws.id, "扫描此工作区"));
          })));
      } else if (view === "hierarchy") {
        body = h("div", { className: "km-pane" }, h("h2", { className: "km-pane-title" }, "层级"), h("p", null, "按前置依赖展示的简单层级（子任务先于前驱缩进）。"),
          filtered.length === 0 ? h("div", { className: "km-empty" }, "暂无可显示任务。") : h("ul", { className: "km-list" }, filtered.slice((page - 1) * pageSize, page * pageSize).map((task) => h(TaskRow, { key: task.id, task, onOpen: openTask, extra: h("small", null, (task.blockedBy || []).length ? `前置 ${task.blockedBy.length}` : "根任务") }))),
          h(Pager, { page, setPage, pageCount, total: filtered.length, pageSize }));
      } else if (view === "timeline") {
        body = h("div", { className: "km-pane" }, h("h2", { className: "km-pane-title" }, "时间线"),
          h("ul", { className: "km-list" }, filtered.slice(0, 40).map((task) => h(TaskRow, { key: task.id, task, onOpen: openTask, extra: h("small", null, fmtTime(task.updatedAt)) }))));
      } else if (view === "schedule") {
        const scheduled = filtered.filter((task) => task.execution && task.execution.mode === "scheduled");
        body = h("div", { className: "km-pane" }, h("h2", { className: "km-pane-title" }, "日程"), h("p", null, "已配置一次性 runAt 或 cron 的任务。"),
          scheduled.length === 0 ? h("div", { className: "km-empty" }, "暂无定时任务。") : h("ul", { className: "km-list" }, scheduled.map((task) => h(TaskRow, { key: task.id, task, onOpen: openTask, extra: h("small", null, `${task.execution.cron || "一次性"}${task.execution.nextRunAt ? ` · 下次 ${fmtTime(task.execution.nextRunAt)}` : ""}${task.execution.lastSkipReason ? ` · ${task.execution.lastSkipReason}` : ""}`) }))));
      } else if (view === "outputs") {
        const withOutputs = filtered.filter((task) => (task.artifacts || []).length > 0 || (task.evidence || []).length > 0);
        body = h("div", { className: "km-pane" }, h("h2", { className: "km-pane-title" }, "产出"),
          withOutputs.length === 0 ? h("div", { className: "km-empty" }, "还没有产出或证据。") : h("ul", { className: "km-list" }, withOutputs.map((task) => h(TaskRow, { key: task.id, task, onOpen: openTask, extra: h("small", null, `${(task.artifacts || []).length} 产出 · ${(task.evidence || []).length} 证据`) }))));
      } else {
        const scan = scanResult && scanResult.revision >= state.revision ? scanResult.data : state.ledger?.observation?.scan;
        const trash = tasks.filter((task) => task.trashedAt !== undefined);
        body = h("div", { className: "km-pane" }, h("h2", { className: "km-pane-title" }, "维护"),
          h("p", null, `台账 revision ${state.revision} · ${tasks.length} 张任务`),
          h("div", { className: "km-actions" },
            h("button", { type: "button", className: "km-btn", onClick: () => { setScanResult(null); void load(); } }, "刷新台账"),
            scanButton(workspaceFilter || undefined, workspaceFilter ? "扫描当前工作区" : "增量扫描全部工作区"),
            scanButton(workspaceFilter || undefined, workspaceFilter ? "全量重扫当前工作区" : "全量重扫全部工作区", "full"),
            scanBusy ? h("button", { type: "button", className: "km-btn", onClick: cancelScan }, "取消扫描") : null),
          h("p", { role: "status", "data-section": "scan-result" }, scan ? `会话扫描：${({ running: "进行中", done: "已完成", cancelled: "已取消", error: "失败" })[scan.state] || scan.state} · 已处理 ${scan.processed || 0}/${scan.total || 0} · 新增 ${scan.created || 0} · 更新 ${scan.updated || 0} · 跳过 ${scan.skipped || 0} · AI 调用 ${scan.aiCalls || 0} · 回退 ${scan.aiFallbacks || 0}` : "尚无观察扫描记录。"),
          scan?.errors?.length ? h("details", null, h("summary", null, `扫描异常 ${scan.errors.length} 条`), h("pre", null, scan.errors.join("\n"))) : null,
          h("section", { "data-section": "trash" }, h("h3", null, `回收站（${trash.length}）`),
            trash.length ? h("ul", { className: "km-list" }, trash.map((task) => h(TaskRow, { key: task.id, task, onOpen: openTask, extra: h("small", null, fmtTime(task.trashedAt)) }))) : null),
          (() => {
            const groups = (state.ledger && state.ledger.settings && state.ledger.settings.executionGroups) || [];
            return h("section", { "data-section": "groups", "aria-label": "执行组", style: { marginTop: "20px", borderTop: "1px solid var(--km-rule)", paddingTop: "12px" } },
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
          h(TransferPanel, { busy, onChanged: () => load(true), onNotify: setToast }),
          h(BackupsPanel, { busy, onChanged: () => load(true), onNotify: setToast }));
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
          h(Toolbar, { query, setQuery, blockedOnly, setBlockedOnly, sortBy, setSortBy, workspaceFilter, setWorkspaceFilter, workspaces })),
        state.loading ? null : body,
        focusTask ? h(DetailDrawer, { task: focusTask, tasks, busy, onClose: closeDetail, onMove: moveTask, onChecklist: toggleChecklist, onComment: addComment, onAccept: acceptTask, onReject: rejectTask, onExecution: executionAction, onRelease: releaseClaim, onRetryContinue: retryContinue, onOpenSession: jumpToSession, onGitAction: gitAction, onEdit: setEditTask, onTrash: trashAction }) : null,
        editTask ? h(EditTaskDialog, { task: editTask, tasks, busy, onClose: () => setEditTask(null), onSave: updateTask }) : null,
        createStatus !== null ? h(NewTaskDialog, { workspaces, tasks, defaults: state.ledger?.settings?.unified, initialWorkspace: workspaceFilter, initialStatus: createStatus, busy, onClose: () => setCreateStatus(null), onCreate: createTask }) : null,
        preview ? h("div", { className: "km-scrim km-modal-scrim" },
          h("section", { className: "km-modal", role: "dialog", "aria-modal": "true", "aria-label": "核对执行组", onKeyDown: (event) => { if (event.key === "Escape" && !busy) setPreview(null); } },
            h("h2", null, `${preview.title}（${preview.rows.length}）`),
            h("p", null, "确认后将启动 DSH 会话并使用模型额度。按依赖排序，跳过定时、已认领和阻塞任务。同工作区未隔离任务不会并发写入。"),
            h("ol", null, preview.rows.map((row) => h("li", { key: row.id }, `${row.title} · ${permissionText(row.permission)} · ${row.isolation === "worktree" ? "Git worktree" : "不隔离"}`))),
            h("div", { className: "km-actions" },
              h("button", { type: "button", className: "km-btn", autoFocus: true, disabled: busy, onClick: () => setPreview(null) }, "取消"),
              h("button", { type: "button", className: "km-btn km-btn-primary", disabled: busy, onClick: () => groupAction("group.create", {
                title: preview.title, policy: preview.policy, workspaceId: preview.workspaceId, run: true,
                confirmed: preview.rows.map(({ id, version }) => ({ id, version })),
              }) }, "确认执行")))) : null,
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
      return h("button", { type: "button", className: "km-header-entry", "data-km-entry": "header", "aria-label": "打开任务看板", title: "打开任务看板", onClick: open }, "▦ 任务");
    }
    function FloatingEntry() {
      const [summary, setSummary] = useState(null);
      const [open, setOpen] = useState(false);
      useEffect(() => {
        let alive = true;
        const read = async () => { try { const payload = await requestJson("/kanban-master/api/state"); if (alive) setSummary(payload.ledger.tasks || []); } catch { /* quiet */ } };
        void read();
        const timer = setInterval(read, 15000);
        return () => { alive = false; clearInterval(timer); };
      }, []);
      const openMain = () => { setOpen(false); try { const layout = runtimeCtx?.get?.("layout"); if (layout && typeof layout.selectPanel === "function") layout.selectPanel(PANEL_ID); else window.dispatchEvent(new CustomEvent("dsh-kanban-master:open")); } catch { /* ignore */ } };
      const rows = summary || [];
      const counts = { review: rows.filter((task) => task.status === "in_review").length, waiting: rows.filter((task) => task.waitingForHuman || task.blocked).length, running: rows.filter((task) => task.status === "in_progress").length, recent: rows.length };
      return h("div", { className: "km-float", "data-km-entry": "floating" },
        h("button", { type: "button", className: "km-float-btn", "aria-label": "任务看板悬浮入口", "aria-expanded": open ? "true" : "false", onClick: () => setOpen((value) => !value) }, "▦"),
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
      ctx.slots.inject("sidebar.panellist", () => ctx.slots.register({ name: "sidebar.panellist", id: PANEL_ID, order: 2, label: () => "任务看板", locale: "dsh-kanban-master" },
        function KanbanIcon({ size }) { return h("span", { "aria-hidden": "true", style: { fontSize: (size || 18) + "px", lineHeight: 1 } }, "▦"); }));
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
