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
    const PRIORITY_LABEL = { P0: "P0 · 紧急", P1: "P1", P2: "P2", P3: "P3" };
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
      "P0 · 紧急": "P0 · Urgent", "看板": "Board", "待处理": "Inbox", "项目": "Projects", "列表": "List", "层级": "Hierarchy",
      "时间线": "Timeline", "日程": "Schedule", "产出": "Outputs", "维护": "Maintenance", "未命名任务": "Untitled task",
      "任务详情": "Task details", "验收通过": "Accept", "退回修改": "Send back", "立即执行": "Run now", "停止": "Stop", "重试": "Retry", "续跑": "Resume", "释放认领": "Release claim", "继续并重置预算": "Continue & reset budget",
      "搜索标题、ID 或描述": "Search title, ID or description", "全部工作区": "All workspaces", "只看 blocked": "Blocked only", "最近更新": "Recently updated", "优先级": "Priority", "标题": "Title",
      "正在读取任务台账…": "Loading task ledger…", "重试": "Retry", "刷新台账": "Reload ledger", "保存设置": "Save settings",
      "统一设置": "Unified settings", "最大并发": "Max concurrency", "默认权限": "Default permission", "默认隔离": "Default isolation", "扫描启用": "Scan enabled", "AI 预算": "AI budget", "数据存储位置": "Data path", "语言": "Language", "主题": "Theme", "模型": "Model",
    };
    const tr = (text) => uiLocale === "en" ? (I18N_EN[text] || text) : text;
    const CSS = `
    .km-root { --km-ink:#211d16; --km-paper:#f5eedc; --km-panel:#fffaf0; --km-rule:#cdbf9f; --km-red:#b93d26; --km-teal:#236b62; --km-gold:#a57928;
      color:var(--km-ink); background:var(--km-paper);
      background-image: repeating-linear-gradient(0deg, rgba(70,50,20,.035) 0 1px, transparent 1px 29px);
      min-height:100%; box-sizing:border-box; padding:26px 30px 60px;
      font-family: "Iowan Old Style", "Songti SC", "Noto Serif CJK SC", Georgia, serif; }
    @media (prefers-color-scheme: dark) { .km-root { --km-ink:#ede4d2; --km-paper:#1d1a16; --km-panel:#29251f; --km-rule:#5d5240; --km-red:#ff8a6e; --km-teal:#75c4b7; --km-gold:#d7aa58; background-image: repeating-linear-gradient(0deg, rgba(255,240,200,.035) 0 1px, transparent 1px 29px); } }
    .km-root * { box-sizing:border-box; }
    .km-head { border-bottom:3px double var(--km-ink); padding-bottom:14px; margin-bottom:16px; display:flex; flex-wrap:wrap; align-items:flex-end; gap:18px; justify-content:space-between; }
    .km-kicker { font: 11px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace; letter-spacing:.15em; text-transform:uppercase; color:var(--km-teal); }
    .km-title { margin:2px 0 0; font-size: clamp(30px, 4.6vw, 58px); line-height:.95; letter-spacing:-.02em; font-weight:650; }
    .km-sub { margin:7px 0 0; max-width:62ch; color:color-mix(in srgb,var(--km-ink) 70%, transparent); font-size:14px; }
    .km-stamp { border:1.5px solid var(--km-red); color:var(--km-red); padding:7px 12px; transform:rotate(-1.4deg); font: 12px/1.2 ui-monospace,monospace; white-space:nowrap; }
    .km-tabs { display:flex; flex-wrap:wrap; gap:3px 16px; border-bottom:1px solid var(--km-rule); margin-bottom:14px; }
    .km-tab { border:0; background:transparent; color:inherit; font:inherit; font-size:15px; padding:8px 2px 9px; border-bottom:3px solid transparent; cursor:pointer; }
    .km-tab[aria-selected="true"] { border-color:var(--km-red); font-weight:700; }
    .km-tab:hover { color:var(--km-red); }
    .km-toolbar { display:flex; flex-wrap:wrap; align-items:center; gap:10px 14px; margin:0 0 14px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size:12px; }
    .km-search { flex:1 1 240px; min-width:170px; max-width:480px; padding:8px 10px; border:1px solid var(--km-rule); background:var(--km-panel); color:inherit; font:inherit; }
    .km-select { padding:7px 8px; border:1px solid var(--km-rule); background:var(--km-panel); color:inherit; font:inherit; }
    .km-toggle { display:flex; align-items:center; gap:5px; white-space:nowrap; }
    .km-board { display:grid; grid-template-columns:repeat(5,minmax(190px,1fr)); gap:13px; align-items:start; overflow-x:auto; padding-bottom:8px; }
    .km-column { background:color-mix(in srgb,var(--km-panel) 72%, transparent); border-top:3px solid var(--km-rule); padding:8px 8px 14px; min-height:170px; }
    .km-column[data-status="in_review"] { border-top-color:var(--km-gold); }
    .km-column[data-status="in_progress"] { border-top-color:var(--km-teal); }
    .km-column[data-status="done"] { border-top-color:#577343; }
    .km-column.km-drop { outline:2px dashed var(--km-red); outline-offset:-5px; }
    .km-colhead { display:flex; align-items:baseline; justify-content:space-between; gap:8px; margin:0 0 8px; padding:0 2px; }
    .km-colhead h2 { margin:0; font-size:16px; letter-spacing:.04em; }
    .km-count { font: 11px ui-monospace,monospace; color:var(--km-teal); }
    .km-card { background:var(--km-panel); border:1px solid var(--km-rule); border-left:3px solid var(--km-rule); padding:10px 11px 9px; margin:0 0 9px; box-shadow:1px 2px 0 color-mix(in srgb,var(--km-rule) 55%, transparent); cursor:pointer; }
    .km-card:hover { transform:translateY(-1px); box-shadow:2px 4px 0 color-mix(in srgb,var(--km-rule) 75%, transparent); }
    .km-card[data-priority="P0"] { border-left-color:var(--km-red); }
    .km-card[data-priority="P1"] { border-left-color:var(--km-gold); }
    .km-card[data-blocked="true"] { background:color-mix(in srgb,var(--km-red) 7%, var(--km-panel)); }
    .km-card h3 { margin:0 0 7px; font-size:15px; line-height:1.35; font-weight:650; }
    .km-card-meta { display:flex; flex-wrap:wrap; gap:5px 9px; align-items:center; font: 10.5px/1.35 ui-monospace,monospace; color:color-mix(in srgb,var(--km-ink) 68%, transparent); }
    .km-chip { display:inline-block; border:1px solid var(--km-rule); padding:1px 5px; border-radius:2px; white-space:nowrap; }
    .km-chip.km-red { color:var(--km-red); border-color:var(--km-red); }
    .km-chip.km-teal { color:var(--km-teal); border-color:var(--km-teal); }
    .km-chip.km-gold { color:var(--km-gold); border-color:var(--km-gold); }
    .km-empty { border:1px dashed var(--km-rule); padding:16px; color:color-mix(in srgb,var(--km-ink) 65%, transparent); font-size:14px; }
    .km-shelf { margin-top:16px; border-top:1px solid var(--km-rule); padding-top:8px; display:flex; flex-wrap:wrap; gap:8px 16px; align-items:center; font: 11px ui-monospace,monospace; }
    .km-other { margin-top:14px; }
    .km-other h2, .km-pane-title { font-size:21px; margin:0 0 10px; }
    .km-pane { max-width:1050px; }
    .km-list { list-style:none; margin:0; padding:0; }
    .km-row { display:flex; flex-wrap:wrap; gap:8px 14px; align-items:baseline; padding:10px 4px; border-bottom:1px solid var(--km-rule); cursor:pointer; }
    .km-row:hover { background:color-mix(in srgb,var(--km-gold) 11%, transparent); }
    .km-row-title { font-weight:650; flex:1 1 240px; }
    .km-row small { font-family:ui-monospace,monospace; color:var(--km-teal); }
    .km-pager { display:flex; gap:10px; align-items:center; margin-top:12px; font:12px ui-monospace,monospace; }
    .km-btn { border:1px solid var(--km-ink); background:var(--km-panel); color:inherit; padding:6px 10px; font:12px ui-monospace,monospace; cursor:pointer; }
    .km-btn:hover { background:var(--km-ink); color:var(--km-paper); }
    .km-btn:disabled { opacity:.45; cursor:not-allowed; }
    .km-error { border:2px solid var(--km-red); padding:16px; margin:16px 0; color:var(--km-red); }
    .km-scrim { position:fixed; inset:0; background:rgba(10,8,5,.45); z-index:1000; display:flex; justify-content:flex-end; }
    .km-drawer { width:min(720px,94vw); height:100%; overflow:auto; background:var(--km-panel); color:var(--km-ink); padding:25px 29px 50px; border-left:3px double var(--km-ink); }
    .km-drawer h2 { margin:4px 0 8px; font-size:29px; line-height:1.15; }
    .km-drawer h3 { font-size:15px; border-bottom:1px solid var(--km-rule); padding-bottom:4px; margin:22px 0 8px; }
    .km-drawer p { white-space:pre-wrap; line-height:1.55; }
    .km-drawer-top { display:flex; justify-content:space-between; gap:10px; align-items:flex-start; }
    .km-actions { display:flex; flex-wrap:wrap; gap:7px; }
    .km-detail-meta { display:flex; flex-wrap:wrap; gap:7px 12px; font:12px ui-monospace,monospace; color:var(--km-teal); }
    .km-toast { position:fixed; left:50%; bottom:22px; transform:translateX(-50%); background:var(--km-ink); color:var(--km-paper); padding:9px 15px; z-index:1200; max-width:min(620px,90vw); font-size:13px; }
    .km-loading { padding:50px 8px; font:14px ui-monospace,monospace; }
    .km-inline { display:inline-block; margin-left:4px; font:12px ui-monospace,monospace; }
    @media (max-width: 760px) { .km-root { padding:17px 14px 45px; } .km-board { grid-template-columns:repeat(5, minmax(82vw, 1fr)); scroll-snap-type:x mandatory; } .km-column { scroll-snap-align:start; } .km-tabs { gap:0 12px; } .km-tabs .km-tab { font-size:13px; } .km-drawer { width:100%; padding:18px; } }
    @media (prefers-reduced-motion: reduce) { .km-card, .km-card:hover { transition:none; transform:none; } }
    :focus-visible { outline:2px solid var(--km-red); outline-offset:2px; }
    .km-root.km-embedded { padding:12px 14px 30px; min-height:0; }
    .km-root.km-embedded .km-title { font-size:26px; }
    .km-root.km-embedded .km-head { margin-bottom:8px; padding-bottom:8px; }
    .km-root.km-embedded .km-sub { display:none; }
    .km-root.km-embedded .km-board { grid-template-columns:repeat(2,minmax(170px,1fr)); }
    .km-header-entry { border:1px solid var(--km-rule); background:var(--km-panel); color:inherit; font:inherit; padding:3px 8px; cursor:pointer; border-radius:3px; }
    .km-float { position:fixed; right:18px; bottom:18px; z-index:900; font-family:"Iowan Old Style","Songti SC",serif; color:var(--km-ink); }
    .km-float-btn { width:44px; height:44px; border-radius:50%; border:2px solid var(--km-ink); background:var(--km-paper); color:var(--km-ink); font-size:22px; cursor:pointer; box-shadow:2px 3px 0 var(--km-rule); }
    .km-float-card { position:absolute; right:0; bottom:54px; width:240px; background:var(--km-panel); border:1px solid var(--km-ink); padding:12px; box-shadow:3px 4px 0 var(--km-rule); }
    .km-float-card h3 { margin:0 0 6px; font-size:17px; }
    .km-float-card p { margin:3px 0; font:12px ui-monospace,monospace; }
    `;

    function priorityLabel(value) { return tr(PRIORITY_LABEL[value] || value || ""); }
    function statusLabel(value) { return tr(STATUS_LABEL[value] || value); }
    function fmtTime(value) { if (value === undefined || value === null) return ""; try { return new Date(Number(value)).toLocaleString(); } catch { return String(value); } }
    function displayId(id) { return String(id || "").slice(0, 10); }

    async function requestJson(path, init) {
      const response = await fetch(path, { credentials: "same-origin", ...init });
      let body = null;
      try { body = await response.json(); } catch { /* non-JSON */ }
      if (!response.ok || !body || body.ok === false) {
        throw new Error(body && (body.message || body.error) ? (body.message || body.error) : `请求失败（${response.status}）`);
      }
      return body;
    }

    function TaskCard({ task, onOpen, onDragStart, selected, onSelect }) {
      const checklist = task.checklist || [];
      const checked = checklist.filter((item) => item.checked).length;
      const chips = [
        h("span", { className: "km-chip", key: "priority" }, priorityLabel(task.priority)),
        task.blocked ? h("span", { className: "km-chip km-red", key: "blocked" }, "blocked") : null,
        task.waitingForHuman ? h("span", { className: "km-chip km-gold", key: "wait" }, "待人工") : null,
        checklist.length ? h("span", { className: "km-chip km-teal", key: "check" }, `☑ ${checked}/${checklist.length}`) : null,
        task.claimedBy ? h("span", { className: "km-chip", key: "claim" }, `认领 ${displayId(task.claimedBy)}`) : null,
      ].filter(Boolean);
      return h("article", {
        className: "km-card", "data-task-id": task.id, "data-priority": task.priority, "data-blocked": task.blocked ? "true" : "false",
        draggable: true, onDragStart: (event) => onDragStart(event, task),
        onClick: (event) => { if (event.target.closest("button,a,input")) return; onOpen(task.id); },
      },
        h("h3", null, h("button", { type: "button", className: "km-card-open", onClick: () => onOpen(task.id), style: { all: "unset", cursor: "pointer" } }, task.title || "未命名任务")),
        h("div", { className: "km-card-meta" },
          h("input", { type: "checkbox", className: "km-card-select", "aria-label": `选择任务 ${task.title || task.id}`, checked: selected === true, onChange: () => onSelect && onSelect(task.id) }),
          h("span", null, displayId(task.id)), chips));
    }

    function TaskRow({ task, onOpen, extra }) {
      return h("li", { className: "km-row", "data-task-id": task.id, onClick: () => onOpen(task.id) },
        h("span", { className: "km-row-title" }, task.title || "未命名任务"),
        h("small", null, statusLabel(task.status)),
        h("small", null, priorityLabel(task.priority)),
        extra || null,
        h("small", null, `v${task.version}`));
    }

    function DetailDrawer({ task, tasks, busy, onClose, onMove, onChecklist, onComment, onAccept, onReject, onExecution, onRelease, onRetryContinue }) {
      const [note, setNote] = useState("");
      const [sending, setSending] = useState(false);
      const [confirmUnchecked, setConfirmUnchecked] = useState(false);
      const [rejectReason, setRejectReason] = useState("");
      const [actionHint, setActionHint] = useState("");
      const closeRef = useRef(null);
      useEffect(() => { setNote(""); setConfirmUnchecked(false); setRejectReason(""); setActionHint(""); }, [task.id]);
      useEffect(() => { if (closeRef.current) closeRef.current.focus(); }, [task.id]);
      useEffect(() => {
        const onKey = (event) => { if (event.key === "Escape") { event.preventDefault(); onClose(); } };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
      }, [onClose]);
      if (!task) return null;
      const transitions = (TRANSITIONS[task.status] || []).filter((to) => to !== "done");
      const blocked = (task.blockedBy || []).map((id) => tasks.find((candidate) => candidate.id === id) || { id, title: id, status: "missing" });
      const checklist = task.checklist || [];
      const unchecked = checklist.filter((item) => !item.checked).length;
      const comments = task.comments || [];
      const executions = task.executions || [];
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
      const timeline = [
        ...comments.map((comment, index) => ({ key: comment.id || `c-${index}`, at: Number(comment.createdAt) || 0, who: comment.author && comment.author.kind === "agent" ? `agent ${displayId(comment.author.sessionId)}` : "user", text: comment.body || "", kind: "comment" })),
        ...history.map((entry, index) => ({ key: `h-${index}`, at: typeof entry.at === "number" ? entry.at : Date.parse(entry.at || "") || 0, who: entry.by || "system", text: `${entry.kind || "history"}${entry.from || entry.to ? ` ${entry.from || ""}→${entry.to || ""}` : ""}${entry.note ? ` · ${entry.note}` : ""}`, kind: "history" })),
      ].sort((a, b) => a.at - b.at).map((entry) => h("li", { key: entry.key, "data-timeline-kind": entry.kind }, h("small", null, `${fmtTime(entry.at)} · ${entry.who}`), h("span", null, ` ${entry.text}`)));
      const canEditChecklist = task.trashedAt === undefined && task.status !== "archived";
      const section = (key, title, content, extra) => content ? h("section", { key, "data-section": key, ...(extra || {}) }, h("h3", null, title), content) : null;
      const list = (items, render) => h("ul", null, items.map(render));
      const chip = (key, text, tone) => h("span", { key, className: `km-chip${tone ? ` ${tone}` : ""}` }, text);
      const metaChips = [
        chip("status", statusLabel(task.status), task.status === "in_review" ? "km-gold" : undefined),
        chip("priority", priorityLabel(task.priority)),
        chip("version", `v${task.version}`),
        task.workspaceId ? chip("workspace", task.workspaceId) : null,
        task.blocked ? chip("blocked", "blocked", "km-red") : null,
        task.waitingForHuman ? chip("waiting", `等待人工：${task.waitingReason || ""}`, "km-gold") : null,
        task.completionBasis === "ai-suggestion" ? chip("completion", "AI 建议 · 待人工确认", "km-gold") : null,
        task.review && task.review.requiresHuman ? chip("review", "审核待确认") : null,
        task.trashedAt ? chip("trashed", "回收站", "km-red") : null,
        ...(task.lockedFields || []).map((field) => chip(`lock-${field}`, `锁定 ${field}`, "km-teal")),
        ...(task.tags || []).map((tag) => chip(`tag-${tag}`, `#${tag}`)),
      ].filter(Boolean);

      return h("div", { className: "km-scrim", onMouseDown: (event) => { if (event.target === event.currentTarget) onClose(); } },
        h("aside", { className: "km-drawer", role: "dialog", "aria-modal": "true", "aria-label": "任务详情",
          onKeyDown: (event) => {
            if (event.key !== "Tab") return;
            const focusables = Array.from(event.currentTarget.querySelectorAll('button,input,textarea,select,a[href]')).filter((el) => !el.disabled && el.offsetParent !== null);
            if (focusables.length === 0) return;
            const first = focusables[0], last = focusables[focusables.length - 1];
            if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
            else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
          } },
          h("div", { className: "km-drawer-top" },
            h("div", null, h("div", { className: "km-kicker" }, `TASK · ${task.id}`), h("h2", null, task.title || "未命名任务")),
            h("button", { type: "button", className: "km-btn km-drawer-close", ref: closeRef, onClick: onClose, "aria-label": "关闭任务详情" }, "关闭")),
          h("div", { className: "km-detail-meta" }, metaChips),
          h("div", { className: "km-actions", style: { marginTop: "14px" } },
            transitions.map((to) => h("button", { key: to, type: "button", className: "km-btn km-move", disabled: busy || task.trashedAt !== undefined,
              onClick: () => onMove(task, to) }, `移至 ${statusLabel(to)}`)),
            task.trashedAt !== undefined ? h("span", { className: "km-inline" }, "该任务在回收站，只读查看。") : null,
            (() => {
              const latest = executions[executions.length - 1];
              const active = [...executions].reverse().find((execution) => execution && (execution.outcome === "running" || execution.outcome === "queued"));
              const canStart = task.status === "todo" && active === undefined && task.trashedAt === undefined;
              const canStop = active !== undefined;
              const canContinue = task.waitingForHuman === true && latest !== undefined && ["failed", "interrupted", "canceled"].includes(latest.outcome) && active === undefined;
              const canRetry = latest !== undefined && ["failed", "interrupted", "canceled"].includes(latest.outcome) && active === undefined && !canContinue;
              const canResume = latest !== undefined && latest.outcome === "succeeded" && active === undefined;
              const canRelease = task.status === "in_progress" && task.claimedBy !== undefined;
              if (!canStart && !canStop && !canContinue && !canRetry && !canResume && !canRelease) return null;
              return h("span", { className: "km-actions", "data-section": "execution-actions", style: { marginLeft: "10px" } },
                canStart ? h("button", { type: "button", className: "km-btn", "data-action": "execution-start", disabled: busy, onClick: () => onExecution(task, "start") }, "立即执行") : null,
                canStop ? h("button", { type: "button", className: "km-btn", "data-action": "execution-stop", disabled: busy, onClick: () => onExecution(task, "stop", active.id) }, "停止") : null,
                canContinue ? h("button", { type: "button", className: "km-btn", "data-action": "retry-continue", disabled: busy, onClick: () => onRetryContinue(task) }, "继续并重置预算") : null,
                canRetry ? h("button", { type: "button", className: "km-btn", "data-action": "execution-retry", disabled: busy, onClick: () => onExecution(task, "retry", latest.id) }, "重试") : null,
                canResume ? h("button", { type: "button", className: "km-btn", "data-action": "execution-resume", disabled: busy, onClick: () => onExecution(task, "resume", latest.id) }, "续跑") : null,
                canRelease ? h("button", { type: "button", className: "km-btn", "data-action": "release", disabled: busy, onClick: () => onRelease(task) }, "释放认领") : null);
            })()),
          task.status === "in_review" ? h("div", { className: "km-acceptance-panel", "data-section": "acceptance-actions", style: { marginTop: "12px" } },
            unchecked > 0 ? h(React.Fragment, null,
              h("p", { role: "note" }, `还有 ${unchecked} 项验收清单未勾选。`),
              h("label", { className: "km-toggle" }, h("input", { type: "checkbox", checked: confirmUnchecked, disabled: busy, "aria-label": "未勾完也确认验收", onChange: (event) => setConfirmUnchecked(event.target.checked) }), "未勾完也确认验收")) : h("p", null, "验收清单已全部勾选。"),
            h("div", { className: "km-actions", style: { marginTop: "8px" } },
              h("button", { type: "button", className: "km-btn km-accept", "data-action": "accept", disabled: busy || task.trashedAt !== undefined, onClick: async () => {
                if (unchecked > 0 && !confirmUnchecked) { setActionHint(`还有 ${unchecked} 项未勾选：请先勾选，或勾选「未勾完也确认验收」。`); return; }
                setActionHint("");
                const ok = await onAccept(task, confirmUnchecked);
                if (ok) setConfirmUnchecked(false);
              } }, "验收通过"),
              h("button", { type: "button", className: "km-btn km-reject", "data-action": "reject", disabled: busy || !rejectReason.trim(), onClick: async () => {
                const ok = await onReject(task, rejectReason.trim());
                if (ok) setRejectReason("");
              } }, "退回修改")),
            h("input", { className: "km-select", style: { width: "100%", marginTop: "8px" }, "aria-label": "退回原因", placeholder: "退回原因（验收不通过时填写）", value: rejectReason, disabled: busy, maxLength: 4000, onChange: (event) => setRejectReason(event.target.value) }),
            actionHint ? h("p", { className: "km-error-detail", role: "alert", style: { color: "var(--km-red)" } }, actionHint) : null) : null,
          section("overview", "目标与来源会话",
            h(React.Fragment, null,
              goal && goal.text ? h("p", null, `${goal.text}（${goal.status || "active"}${goal.source ? ` · ${goal.source}` : ""}）`) : null,
              h("p", null, `主会话：${task.primarySessionId || "—"}`),
              sessions.length ? list(sessions, (entry) => h("li", { key: entry.id }, `${entry.id}${entry.title ? ` · ${entry.title}` : ""}${entry.seqEnd !== undefined ? ` · seq ${entry.seqEnd}` : ""}`)) : null,
              h("p", null, `创建：${fmtTime(task.createdAt)} · 更新：${fmtTime(task.updatedAt)}`))),
          section("acceptance", "验收",
            (task.acceptanceCriteria || checklist.length || latestReport) ? h(React.Fragment, null,
              task.acceptanceCriteria ? h("p", null, task.acceptanceCriteria) : null,
              checklist.length ? list(checklist, (item) => h("li", { key: item.id }, h("label", null,
                h("input", { type: "checkbox", checked: item.checked === true, disabled: !canEditChecklist || busy, "aria-label": `验收项：${item.text}`,
                  onChange: () => onChecklist(task, item) }), ` ${item.text}`),
                item.note ? h("small", { className: "km-inline" }, `（证据: ${item.note}）`) : null)) : null,
              latestReport ? h("div", { "data-section": "report" }, h("h3", null, "最近执行报告"), latestReport.summary ? h("p", null, latestReport.summary) : null,
                (latestReport.changedFiles || []).length ? h("p", null, `改动文件：${latestReport.changedFiles.join("、")}`) : null,
                (latestReport.checks || []).length ? h("p", null, `自验：${latestReport.checks.join("；")}`) : null,
                (latestReport.artifacts || []).length ? h("p", null, `产出：${latestReport.artifacts.join("；")}`) : null,
                latestReport.risk ? h("p", null, `剩余风险：${latestReport.risk}`) : null) : null) : h("p", null, "尚无验收条件或 checklist。")),
          section("execution-config", "执行配置",
            (task.model || task.presetId || task.permission || task.isolation || task.branch || task.execution) ? h(React.Fragment, null,
              h("p", null, `模型：${task.model ? `${task.model.provider}/${task.model.model}${task.model.reasoningEffort ? ` · ${task.model.reasoningEffort}` : ""}` : "跟随默认"}`),
              task.presetId ? h("p", null, `preset：${task.presetId}`) : null,
              h("p", null, `permission：${task.permission || "—"} · isolation：${task.isolation || "—"}${task.branch ? ` · branch：${task.branch}` : ""}`),
              task.execution ? h("p", null, `调度：${task.execution.mode || "claim"}${task.execution.cron ? ` · cron ${task.execution.cron}` : ""}${task.execution.runAt ? ` · runAt ${fmtTime(task.execution.runAt)}` : ""}${task.execution.nextRunAt ? ` · 下次 ${fmtTime(task.execution.nextRunAt)}` : ""}${task.execution.lastSkipReason ? ` · 跳过原因 ${task.execution.lastSkipReason}` : ""}`) : null) : h("p", null, "未配置执行参数。")),
          section("executions", "执行记录",
            executions.length ? list(executions, (execution) => h("li", { key: execution.id }, `${execution.id} · ${execution.outcome}${execution.attempt !== undefined ? ` · attempt ${execution.attempt}` : ""}${execution.sessionId ? ` · ${displayId(execution.sessionId)}` : ""}${execution.startedAt ? ` · 开始 ${fmtTime(execution.startedAt)}` : ""}${execution.endedAt ? ` · 结束 ${fmtTime(execution.endedAt)}` : ""}${execution.errorMessage ? ` · ${execution.errorMessage}` : ""}`)) : h("p", null, "尚无执行记录。")),
          section("diff-worktree", "分支 / worktree",
            (task.branch || task.branches) ? h(React.Fragment, null, task.branch ? h("p", null, `分支：${task.branch}`) : null,
              task.branches ? h("ul", null, Object.entries(task.branches).map(([repo, branch]) => h("li", { key: repo }, `${repo === "." ? "根仓" : repo}：${branch}`))) : null) : h("p", null, "尚未记录 worktree / diff 摘要。")),
          section("evidence", "证据", evidence.length ? list(evidence.slice(0, 8), (item, index) => h("li", { key: item.id || index }, `“${String(item.quote || item.text || "").slice(0, 200)}”${item.seq !== undefined ? ` · seq ${item.seq}` : ""}`)) : null),
          section("issues", "问题", issues.length ? list(issues.slice(0, 8), (item, index) => h("li", { key: item.id || index }, String(item.text || ""))) : null),
          section("next", "下一步", nextSteps.length ? list(nextSteps, (step, index) => h("li", { key: index }, step)) : null),
          section("artifacts", "产出", artifacts.length ? list(artifacts, (item) => h("li", { key: item.id }, `${item.name || item.path || "artifact"}${item.path ? ` · ${item.path}` : ""}`)) : null),
          section("subtasks", "子任务", subtasks.length ? list(subtasks, (item) => h("li", { key: item.id }, `${item.done ? "☑" : "☐"} ${item.text || ""}`)) : null),
          section("timeline", "评论与历史", timeline.length ? list(timeline, (item) => item) : h("p", null, "暂无评论或历史。")),
          section("relations", "关系与属性",
            (relations.length || blocked.length || task.dueDate || task.projectId) ? h(React.Fragment, null,
              blocked.length ? h("p", null, `前置：${blocked.map((entry) => `${entry.title || entry.id} (${entry.status || "?"})`).join("、")}`) : null,
              relations.length ? h("p", null, `关系：${relations.map((entry) => `${entry.type || "relation"}:${entry.taskId || entry.targetId || ""}`).join("、")}`) : null,
              task.dueDate ? h("p", null, `截止：${task.dueDate}`) : null,
              task.projectId ? h("p", null, `项目：${task.projectId}`) : null,
              task.origin ? h("p", null, `来源：${task.origin} · 创建者：${task.createdBy && task.createdBy.kind ? task.createdBy.kind : "—"} · 更新者：${task.updatedBy && task.updatedBy.kind ? task.updatedBy.kind : "—"}`) : null,
              task.legacyRefs && task.legacyRefs.length ? h("p", null, `旧账本：${task.legacyRefs.map((ref) => `${ref.system}:${ref.id}`).join("、")}`) : null) : h("p", null, "无附加关系。")),
          section("comment", "添加评论",
            h("form", { onSubmit: async (event) => {
              event.preventDefault();
              if (!note.trim() || sending) return;
              setSending(true);
              const ok = await onComment(task, note);
              if (ok) setNote("");
              setSending(false);
            } },
              h("textarea", { className: "km-select", style: { width: "100%", minHeight: "68px" }, value: note, onChange: (event) => setNote(event.target.value), "aria-label": "评论内容", maxLength: 4000, placeholder: "写下补充或验收意见…" }),
              h("button", { type: "submit", className: "km-btn", disabled: sending || !note.trim() || task.trashedAt !== undefined }, sending ? "添加中…" : "添加评论")))));
    }

    function SettingsPanel({ ledger, busy, onSave }) {
      const unified = ledger && ledger.settings && ledger.settings.unified ? ledger.settings.unified : {};
      const make = (source) => ({
        locale: source.locale || "zh", theme: source.theme || "auto", model: source.model || "",
        maxConcurrent: source.maxConcurrent ?? 1, defaultPermission: source.defaultPermission || "workspace-write",
        defaultIsolation: source.defaultIsolation || "none", scanEnabled: source.scanEnabled !== false,
        aiBudget: source.aiBudget ?? 10, dataPath: source.dataPath || "",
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
        h("p", null, "保存会走 settings.update（严格校验，未知值/非法值会显示错误）；尚未实现全部字段的消费端。"),
        field("模型", "model", "text", { maxLength: 200 }),
        field("最大并发", "maxConcurrent", "number", { min: 1, max: 16 }),
        select("默认权限", "defaultPermission", [["read-only", "read-only"], ["workspace-write", "workspace-write"], ["danger-full-access", "danger-full-access"]]),
        select("默认隔离", "defaultIsolation", [["none", "none"], ["worktree", "worktree"]]),
        field("扫描启用", "scanEnabled", "checkbox"),
        field("AI 预算", "aiBudget", "number", { min: 0, max: 100 }),
        field("数据存储位置", "dataPath", "text", { maxLength: 500 }),
        select("语言", "locale", [["zh", "简体中文"], ["en", "English"]]),
        select("主题", "theme", [["auto", "auto"], ["light", "light"], ["dark", "dark"]]),
        h("button", { type: "button", className: "km-btn km-save-settings", disabled: busy, onClick: () => onSave({ ...form }) }, "保存设置"));
    }

    function Toolbar({ query, setQuery, blockedOnly, setBlockedOnly, sortBy, setSortBy, workspaceFilter, setWorkspaceFilter, workspaces }) {
      return h("div", { className: "km-toolbar", role: "search" },
        h("input", { className: "km-search", type: "search", value: query, onChange: (event) => setQuery(event.target.value), placeholder: tr("搜索标题、ID 或描述"), "aria-label": "搜索任务" }),
        h("select", { className: "km-select", value: workspaceFilter, onChange: (event) => setWorkspaceFilter(event.target.value), "aria-label": "按工作区筛选" },
          h("option", { value: "" }, tr("全部工作区")), workspaces.map((id) => h("option", { key: id, value: id }, id))),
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

    function BoardPage({ embedded = false } = {}) {
      const [state, setState] = useState({ loading: true, error: null, ledger: null, revision: 0 });
      const [view, setView] = useState(() => (VIEWS.some(([id]) => id === new URLSearchParams(window.location.search).get("view")) ? new URLSearchParams(window.location.search).get("view") : "board"));
      const [query, setQuery] = useState("");
      const [blockedOnly, setBlockedOnly] = useState(false);
      const [sortBy, setSortBy] = useState("updated");
      const [workspaceFilter, setWorkspaceFilter] = useState("");
      const [page, setPage] = useState(1);
      const [focusId, setFocusId] = useState(() => new URLSearchParams(window.location.search).get("task"));
      const [toast, setToast] = useState("");
      const [busy, setBusy] = useState(false);
      const [dragging, setDragging] = useState(null);
      const [dropTarget, setDropTarget] = useState(null);
      const [selectedIds, setSelectedIds] = useState([]);
      const pageSize = 24;

      const load = useCallback(async (quiet = false) => {
        if (!quiet) setState((previous) => ({ ...previous, loading: true, error: null }));
        try {
          const payload = await requestJson("/task-center/api/state");
          setState({ loading: false, error: null, ledger: payload.ledger, revision: payload.revision });
        } catch (error) {
          setState((previous) => ({ ...previous, loading: false, error: error instanceof Error ? error.message : String(error) }));
        }
      }, []);

      useEffect(() => { void load(); }, [load]);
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
      const workspaces = useMemo(() => [...new Set(tasks.map((task) => task.workspaceId).filter(Boolean))].sort(), [tasks]);
      const filtered = useMemo(() => {
        const needle = query.trim().toLowerCase();
        let list = tasks.filter((task) => !task.trashedAt);
        if (workspaceFilter) list = list.filter((task) => task.workspaceId === workspaceFilter);
        if (blockedOnly) list = list.filter((task) => task.blocked === true);
        if (needle) list = list.filter((task) => [task.id, task.title, task.description].filter(Boolean).join(" ").toLowerCase().includes(needle));
        const priorityRank = { P0: 0, P1: 1, P2: 2, P3: 3 };
        list = [...list].sort((a, b) => sortBy === "title" ? String(a.title || "").localeCompare(String(b.title || ""))
          : sortBy === "priority" ? (priorityRank[a.priority] ?? 9) - (priorityRank[b.priority] ?? 9) || (b.updatedAt || 0) - (a.updatedAt || 0)
            : (b.updatedAt || 0) - (a.updatedAt || 0));
        return list;
      }, [tasks, query, blockedOnly, sortBy, workspaceFilter]);
      const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
      useEffect(() => { if (page > pageCount) setPage(pageCount); }, [page, pageCount]);
      useEffect(() => { setPage(1); }, [query, blockedOnly, sortBy, workspaceFilter, view]);

      const toggleSelect = (id) => setSelectedIds((ids) => ids.includes(id) ? ids.filter((value) => value !== id) : [...ids, id]);
      const createGroup = async (policy) => {
        if (busy || selectedIds.length === 0) return;
        setBusy(true);
        try {
          const title = `${policy === "serial" ? "串行" : "并行"}执行组 ${new Date().toLocaleString()}`;
          await requestJson("/task-center/api/command", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op: "group.create", payload: { title, policy, taskIds: selectedIds } }) });
          setToast(`已创建${policy === "serial" ? "串行" : "并行"}执行组（${selectedIds.length} 项）。组规划尚未自动调度。`);
          setSelectedIds([]);
          await load(true);
        } catch (error) { setToast(`执行组创建失败：${error instanceof Error ? error.message : String(error)}`); }
        finally { setBusy(false); }
      };
      const openTask = (id) => setFocusId(id);
      const moveTask = async (task, to) => {
        if (busy) return;
        setBusy(true);
        try {
          await requestJson("/task-center/api/command", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op: "task.move", payload: { id: task.id, ifVersion: task.version, to } }) });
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
          await requestJson("/task-center/api/command", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op: "task.checklist", payload: { id: task.id, ifVersion: task.version, action: item.checked ? "uncheck" : "check", itemId: item.id } }) });
          setToast(`验收项已${item.checked ? "取消勾选" : "勾选"}：${item.text}`);
          await load(true);
        } catch (error) { setToast(`验收项更新失败：${error instanceof Error ? error.message : String(error)}`); }
        finally { setBusy(false); }
      };
      const addComment = async (task, body) => {
        if (busy) return false;
        setBusy(true);
        try {
          await requestJson("/task-center/api/command", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op: "task.comment_add", payload: { id: task.id, ifVersion: task.version, body } }) });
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
          await requestJson("/task-center/api/command", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op: "task.accept", payload: { id: task.id, ifVersion: task.version, confirmUnchecked: confirmUnchecked === true } }) });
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
          await requestJson("/task-center/api/command", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op: "task.reject", payload: { id: task.id, ifVersion: task.version, reason } }) });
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
          await requestJson("/task-center/api/command", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op: `execution.${action}`, payload }) });
          setToast({ start: "已加入执行队列。", stop: "已停止执行。", retry: "已重试执行。", resume: "已请求续跑。" }[action] || "执行操作已提交。");
          await load(true);
        } catch (error) { setToast(`执行操作未完成：${error instanceof Error ? error.message : String(error)}`); }
        finally { setBusy(false); }
      };
      const retryContinue = async (task) => {
        if (busy) return;
        setBusy(true);
        try {
          await requestJson("/task-center/api/command", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op: "task.retry_continue", payload: { id: task.id, ifVersion: task.version } }) });
          setToast("已重置重试/续跑预算并请求继续执行。");
          await load(true);
        } catch (error) { setToast(`继续执行未完成：${error instanceof Error ? error.message : String(error)}`); }
        finally { setBusy(false); }
      };
      const saveSettings = async (patch) => {
        if (busy) return false;
        setBusy(true);
        try {
          await requestJson("/task-center/api/command", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op: "settings.update", payload: { patch } }) });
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
          await requestJson("/task-center/api/command", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op: "task.release", payload: { id: task.id, ifVersion: task.version } }) });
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
      else if (tasks.length === 0 && view === "board") body = h("div", { className: "km-empty" }, "还没有任务。可以扫描会话，或在旧看板创建任务。");
      else if (view === "board") {
        body = h(React.Fragment, null,
          h("div", { className: "km-groupbar", "data-section": "group-actions", style: { display: "flex", flexWrap: "wrap", gap: "8px", alignItems: "center", marginBottom: "10px", fontFamily: "ui-monospace,monospace", fontSize: "12px" } },
            h("span", null, `已选 ${selectedIds.length} 项（勾选卡片可建组）`),
            h("button", { type: "button", className: "km-btn", disabled: busy || selectedIds.length === 0, "data-action": "group-serial", onClick: () => void createGroup("serial") }, "串行执行"),
            h("button", { type: "button", className: "km-btn", disabled: busy || selectedIds.length === 0, "data-action": "group-parallel", onClick: () => void createGroup("parallel") }, "并行执行"),
            h("button", { type: "button", className: "km-btn", disabled: busy || selectedIds.length === 0, onClick: () => setSelectedIds([]) }, "清除选择")),
          h("div", { className: "km-board", "aria-label": "任务看板" }, STATUSES.map((status) => {
            const rows = filtered.filter((task) => task.status === status);
            return h("section", { key: status, className: `km-column${dropTarget === status ? " km-drop" : ""}`, "data-status": status,
              onDragOver: (event) => { event.preventDefault(); if (dropTarget !== status) setDropTarget(status); }, onDragLeave: () => { if (dropTarget === status) setDropTarget(null); },
              onDrop: (event) => void onDrop(event, status) },
              h("div", { className: "km-colhead" }, h("h2", null, statusLabel(status)), h("span", { className: "km-count" }, String(rows.length))),
              rows.length === 0 ? h("div", { className: "km-empty" }, "这一列没有任务。") : rows.map((task) => h(TaskCard, { key: task.id, task, onOpen: openTask, onDragStart, selected: selectedIds.includes(task.id), onSelect: toggleSelect })));
          })),
          (() => {
            const others = filtered.filter((task) => task.status === "canceled" || task.status === "archived");
            const trash = tasks.filter((task) => task.trashedAt !== undefined);
            if (others.length === 0 && trash.length === 0) return null;
            return h("div", { className: "km-shelf" },
              h("span", null, `已取消 ${filtered.filter((t) => t.status === "canceled").length}`), h("span", null, `已归档 ${filtered.filter((t) => t.status === "archived").length}`), h("span", null, `回收站 ${trash.length}`),
              others.slice(0, 8).map((task) => h("button", { key: task.id, type: "button", className: "km-btn", onClick: () => openTask(task.id) }, `${statusLabel(task.status)} · ${task.title || task.id}`)));
          })());
      } else if (view === "list") {
        const paged = filtered.slice((page - 1) * pageSize, page * pageSize);
        body = h("div", { className: "km-pane" }, h("h2", { className: "km-pane-title" }, "任务列表"),
          paged.length === 0 ? h("div", { className: "km-empty" }, "没有匹配的任务。") : h("ul", { className: "km-list" }, paged.map((task) => h(TaskRow, { key: task.id, task, onOpen: openTask }))),
          h(Pager, { page, setPage, pageCount, total: filtered.length, pageSize }));
      } else if (view === "inbox") {
        const waiting = filtered.filter((task) => task.waitingForHuman || task.blocked || (task.attention && task.attention !== "none"));
        body = h("div", { className: "km-pane" }, h("h2", { className: "km-pane-title" }, "待处理"), h("p", null, "等待人工、blocked 或需要关注的卡片。"),
          waiting.length === 0 ? h("div", { className: "km-empty" }, "目前没有待处理事项。") : h("ul", { className: "km-list" }, waiting.map((task) => h(TaskRow, { key: task.id, task, onOpen: openTask, extra: h("small", null, task.waitingForHuman ? `等待：${task.waitingReason || ""}` : task.attention || "blocked") }))));
      } else if (view === "projects") {
        body = h("div", { className: "km-pane" }, h("h2", { className: "km-pane-title" }, "项目"),
          workspaces.length === 0 ? h("div", { className: "km-empty" }, "暂无工作区。") : h("ul", { className: "km-list" }, workspaces.map((id) => { const rows = filtered.filter((task) => task.workspaceId === id); return h("li", { key: id, className: "km-row" }, h("button", { type: "button", className: "km-btn", onClick: () => { setWorkspaceFilter(id); setView("list"); } }, id), h("span", null, `${rows.length} 个任务`), h("small", null, `${rows.filter((t) => t.status === "in_progress").length} 进行中`)); })));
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
        const scan = state.ledger && state.ledger.observation && state.ledger.observation.scan;
        body = h("div", { className: "km-pane" }, h("h2", { className: "km-pane-title" }, "维护"),
          h("p", null, `台账 revision ${state.revision} · ${tasks.length} 张任务`),
          h("p", null, scan ? `最近观察扫描：${scan.state || "unknown"} · processed ${scan.processed || 0}/${scan.total || 0} · created ${scan.created || 0} · updated ${scan.updated || 0}` : "尚无观察扫描记录。"),
          h("button", { type: "button", className: "km-btn", onClick: () => void load() }, "刷新台账"),
          h(SettingsPanel, { ledger: state.ledger, busy, onSave: saveSettings }),
          (() => {
            const groups = (state.ledger && state.ledger.settings && state.ledger.settings.executionGroups) || [];
            return h("section", { "data-section": "groups", "aria-label": "执行组", style: { marginTop: "20px", borderTop: "1px solid var(--km-rule)", paddingTop: "12px" } },
              h("h3", null, `执行组（${groups.length}）`),
              groups.length === 0 ? h("p", null, "还没有执行组。回到看板勾选多张卡片可创建串行/并行执行组。") : h("ul", null, groups.map((group) => {
                const rows = (group.taskIds || []).map((id) => tasks.find((task) => task.id === id)).filter(Boolean);
                const gate = group.gateOn || "in_review";
                const reached = rows.filter((task) => task.status === gate || task.status === "done" || (task.status === "archived" && task.completionBasis === "user")).length;
                return h("li", { key: group.id, "data-group-id": group.id }, `${group.title} · ${group.policy === "serial" ? "串行" : "并行"} · ${group.paused ? "已暂停" : group.cancelledAt ? "已取消" : "进行中"} · gateOn=${gate} · ${reached}/${group.taskIds.length} 已达门`);
              })));
          })());
      }

      return h("div", { className: `km-root${embedded ? " km-embedded" : ""}`, "data-super-kanban": "page", "data-view": view },
        h("style", null, CSS),
        h("header", { className: "km-head" },
          h("div", null, h("div", { className: "km-kicker" }, tr("DSH KANBAN MASTER · 统一任务中心")), h("h1", { className: "km-title" }, tr("任务看板")), h("p", { className: "km-sub" }, tr("来自 DSH 会话的证据、可认领的执行与人工验收，归在一本账上。"))),
          h("div", { className: "km-stamp" }, `台账 rev ${state.revision ?? "—"} · ${tasks.length} 张任务`)),
        h("nav", { className: "km-tabs", role: "tablist", "aria-label": "任务视图" }, columns),
        h(Toolbar, { query, setQuery, blockedOnly, setBlockedOnly, sortBy, setSortBy, workspaceFilter, setWorkspaceFilter, workspaces }),
        state.loading ? null : body,
        focusTask ? h(DetailDrawer, { task: focusTask, tasks, busy, onClose: () => setFocusId(null), onMove: moveTask, onChecklist: toggleChecklist, onComment: addComment, onAccept: acceptTask, onReject: rejectTask, onExecution: executionAction, onRelease: releaseClaim, onRetryContinue: retryContinue }) : null,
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
        const read = async () => { try { const payload = await requestJson("/task-center/api/state"); if (alive) setSummary(payload.ledger.tasks || []); } catch { /* quiet */ } };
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
