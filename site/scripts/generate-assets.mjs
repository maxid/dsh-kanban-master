#!/usr/bin/env node
// DOC-03 reproducible synthetic assets: demo tasks, SVG diagrams/favicon, OG cover, site screenshots.
// No real tasks/sessions/paths. Run after site build: node site/scripts/generate-assets.mjs
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const here = path.dirname(fileURLToPath(import.meta.url))
const site = path.resolve(here, '..')
const pub = path.join(site, 'public')
const now = 1793694532136
const mkTask = (id, title, status, extra = {}) => ({ schemaVersion: 3, id: `demo-${id}`, title, description: '合成演示任务（无真实数据）', prompt: '', workspaceId: 'demo-workspace', status, blocked: false, priority: 'P2', tags: ['demo'], origin: 'manual', lockedFields: [], comments: [], executions: [], version: 1, createdAt: now, updatedAt: now, ...extra })
const demo = {
  note: 'Synthetic demo data for screenshots and docs. Not real cards, sessions or personal paths.',
  generatedAt: new Date(now).toISOString(),
  tasks: [
    mkTask('design', '梳理任务中心的信息架构', 'done', { priority: 'P1' }),
    mkTask('schema', '为统一账本写迁移与回滚', 'in_review', { priority: 'P1', checklist: [{ id: 'demo-c1', text: '备份旧账本', checked: true }, { id: 'demo-c2', text: '真实验收', checked: false }] }),
    mkTask('ui', '统一看板：看板与列表视图', 'in_progress', { claimedBy: 'demo-session-ui', priority: 'P0' }),
    mkTask('busy', '修复观察扫描的计数边界', 'todo', { priority: 'P2' }),
    mkTask('blocked', '多仓 worktree 合并演练', 'todo', { blocked: true, priority: 'P1' }),
    mkTask('backlog', '考虑审批倒计时与 hold', 'backlog', { priority: 'P3' }),
  ],
}
fs.mkdirSync(path.join(pub, 'demo'), { recursive: true })
fs.writeFileSync(path.join(pub, 'demo', 'demo-tasks.json'), JSON.stringify(demo, null, 2) + '\n')

const svg = (name, body) => fs.writeFileSync(path.join(pub, name), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 680" role="img" aria-label="${name}">\n${body}\n</svg>\n`)
const bg = '<rect width="1200" height="680" fill="#f5eedc"/><rect x="24" y="24" width="1152" height="632" fill="none" stroke="#211d16" stroke-width="2"/>'
const title = (text) => `<text x="64" y="92" font-family="Georgia, serif" font-size="38" font-weight="bold" fill="#211d16">${text}</text><line x1="64" y1="112" x2="1136" y2="112" stroke="#211d16" stroke-width="3"/>`
svg('architecture.svg', bg + title('dsh-kanban-master 架构') + `
<rect x="70" y="160" width="300" height="110" fill="#fffaf0" stroke="#b93d26" stroke-width="2"/><text x="92" y="202" font-family="Georgia" font-size="22">TaskCenterService</text><text x="92" y="232" font-family="monospace" font-size="16">Task v3 · ifVersion · 串行写</text>
<rect x="450" y="160" width="300" height="110" fill="#fffaf0" stroke="#236b62" stroke-width="2"/><text x="470" y="202" font-family="Georgia" font-size="22">HTTP / SSE + 工具</text><text x="470" y="232" font-family="monospace" font-size="16">owner-only · taskboard_*</text>
<rect x="830" y="160" width="300" height="110" fill="#fffaf0" stroke="#a57928" stroke-width="2"/><text x="850" y="202" font-family="Georgia" font-size="22">统一 UI</text><text x="850" y="232" font-family="monospace" font-size="16">9 视图 · 详情 · 验收</text>
<path d="M370 215 H450 M750 215 H830" stroke="#211d16" stroke-width="2" marker-end="url(#a)"/><defs><marker id="a" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0 0 L8 4 L0 8z" fill="#211d16"/></marker></defs>
<rect x="70" y="330" width="300" height="120" fill="#fffaf0" stroke="#211d16" stroke-width="1.5"/><text x="92" y="372" font-family="Georgia" font-size="22">观察与迁移</text><text x="92" y="404" font-family="monospace" font-size="16">会话 · 规则 · 可选 AI</text>
<rect x="450" y="330" width="300" height="120" fill="#fffaf0" stroke="#211d16" stroke-width="1.5"/><text x="470" y="372" font-family="Georgia" font-size="22">执行内核</text><text x="470" y="404" font-family="monospace" font-size="16">Engine · Scheduler · Gates</text>
<rect x="830" y="330" width="300" height="120" fill="#fffaf0" stroke="#211d16" stroke-width="1.5"/><text x="850" y="372" font-family="Georgia" font-size="22">Git 隔离 / 多仓镜像</text><text x="850" y="404" font-family="monospace" font-size="16">worktree · collect · diff · merge</text>
<text x="70" y="560" font-family="monospace" font-size="18" fill="#236b62">唯一真相：$DSH_HOME/dsh-kanban-master.json　·　done 只能由人类确认</text>`)
svg('state-machine.svg', bg + title('任务状态机') + `
<g font-family="Georgia" font-size="22" fill="#211d16" text-anchor="middle">
<rect x="55" y="260" width="130" height="70" fill="#fffaf0" stroke="#211d16"/><text x="120" y="302">backlog</text>
<rect x="235" y="260" width="130" height="70" fill="#fffaf0" stroke="#211d16"/><text x="300" y="302">todo</text>
<rect x="415" y="260" width="150" height="70" fill="#fffaf0" stroke="#236b62" stroke-width="2"/><text x="490" y="302">in_progress</text>
<rect x="615" y="260" width="150" height="70" fill="#fffaf0" stroke="#a57928" stroke-width="2"/><text x="690" y="302">in_review</text>
<rect x="815" y="260" width="120" height="70" fill="#fffaf0" stroke="#363"/><text x="875" y="302">done</text>
<rect x="960" y="260" width="140" height="70" fill="#fffaf0" stroke="#b93d26"/><text x="1030" y="302">canceled</text>
<rect x="960" y="430" width="140" height="70" fill="#fffaf0" stroke="#777"/><text x="1030" y="472">archived</text>
<path d="M185 295 H235 M365 295 H415 M565 295 H615 M765 295 H815" stroke="#211d16" stroke-width="2" marker-end="url(#a)"/>
<text x="600" y="205" font-family="monospace" font-size="18">普通流转；done 仅 task.accept(user)，agent 被拒</text>
<text x="600" y="600" font-family="monospace" font-size="17">backlog→todo、in_progress→todo（含释放认领）、archived→…；checklist 未勾时验收需 confirmUnchecked</text>
<defs><marker id="a" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0 0 L8 4 L0 8z" fill="#211d16"/></marker></defs></g>`)
svg('reliability-timeline.svg', bg + title('可靠性 / 恢复时间线（规划与 fixture）') + `
<line x1="70" y1="360" x2="1130" y2="360" stroke="#211d16" stroke-width="3"/>
${[[130,'start','attempt 1'],[310,'turn failed','429 / timeout'],[500,'backoff','30s→2m→10m'],[700,'resume','checkpoint/handoff'],[890,'in_review','human acceptance'],[1070,'done','user only']].map(([x,a,b])=>`<circle cx="${x}" cy="360" r="9" fill="#b93d26"/><text x="${x}" y="320" text-anchor="middle" font-family="Georgia" font-size="20">${a}</text><text x="${x}" y="405" text-anchor="middle" font-family="monospace" font-size="15">${b}</text>`).join('\n')}
<text x="70" y="545" font-family="monospace" font-size="17" fill="#b93d26">注意：lease/retry/checkpoint 尚未接入 ExecutionEngine 派发；本图是设计意图，不是已证实行为。</text>`)
svg('execution-groups.svg', bg + title('执行组：串行门禁 vs 并行并发') + `
<text x="70" y="185" font-family="Georgia" font-size="26">serial</text>
<rect x="70" y="220" width="170" height="70" fill="#fffaf0" stroke="#236b62"/><text x="95" y="262" font-family="monospace">A  in_review</text>
<rect x="280" y="220" width="170" height="70" fill="#fffaf0" stroke="#a57928"/><text x="305" y="262" font-family="monospace">B  todo</text>
<rect x="490" y="220" width="170" height="70" fill="#fffaf0" stroke="#999"/><text x="515" y="262" font-family="monospace">C  todo</text>
<text x="70" y="325" font-family="monospace" font-size="16">只有前一个达到 gateOn 才放行下一个（默认 in_review；可选 done）</text>
<text x="70" y="405" font-family="Georgia" font-size="26">parallel</text>
<rect x="70" y="445" width="260" height="90" fill="#fffaf0" stroke="#236b62"/><text x="95" y="498" font-family="monospace">task 1: running</text>
<rect x="350" y="445" width="260" height="90" fill="#fffaf0" stroke="#236b62"/><text x="375" y="498" font-family="monospace">task 2: dispatch</text>
<rect x="630" y="445" width="260" height="90" fill="#fffaf0" stroke="#999"/><text x="655" y="498" font-family="monospace">task 3: concurrency_limit</text>
<text x="70" y="600" font-family="monospace" font-size="16">dispatch ≤ min(组上限, 全局 3, 未隔离 workspace 1, model 上限) · 规划层，未接 Engine</text>`)
fs.writeFileSync(path.join(pub, 'favicon.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="10" fill="#f5eedc"/><path d="M15 17h34v5H15zM15 30h34v5H15zM15 43h23v5H15z" fill="#211d16"/><circle cx="50" cy="46" r="6" fill="#b93d26"/></svg>\n')

// OG cover + docs-site screenshots (not the unified UI; unified-UI screenshots are NOT generated here).
const coverHtml = `<!doctype html><html><body style="margin:0;background:#f5eedc;font-family:Georgia,serif;color:#211d16"><div style="width:1200px;height:630px;padding:70px;box-sizing:border-box;background-image:repeating-linear-gradient(0deg,rgba(70,50,20,.035) 0 1px,transparent 1px 29px);border-top:14px solid #b93d26"><div style="font:18px monospace;color:#236b62;letter-spacing:.12em">DEEPSEEK HARNESS · TASK CENTER</div><h1 style="font-size:88px;letter-spacing:-.04em;line-height:1;margin:26px 0 14px">dsh-kanban-master</h1><p style="font-size:34px;max-width:900px">Evidence, execution and acceptance on one ledger.</p><div style="position:absolute;left:70px;bottom:60px;font:22px monospace">MIT · DSH 0.3.0-rc.4 · work in progress</div><div style="position:absolute;right:70px;bottom:60px;border:2px solid #b93d26;color:#b93d26;padding:12px 20px;font:20px monospace;transform:rotate(-1.4deg)">§4.10 · unified</div></div></body></html>`
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const p = await browser.newPage({ viewport: { width: 1200, height: 630 } })
await p.setContent(coverHtml); await p.screenshot({ path: path.join(pub, 'og-cover.png') }); await p.close()
const dist = path.join(site, '.vitepress', 'dist')
if (fs.existsSync(dist)) {
  const mime = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.txt': 'text/plain' }
  const server = http.createServer((req, res) => { const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/dsh-kanban-master\//, '') || 'index.html'; const file = path.join(dist, rel); fs.readFile(file, (error, data) => { if (error) { res.writeHead(404); res.end(); return } res.writeHead(200, { 'content-type': mime[path.extname(file)] ?? 'application/octet-stream' }); res.end(data) }) })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const baseUrl = `http://127.0.0.1:${server.address().port}/dsh-kanban-master/`
  fs.mkdirSync(path.join(pub, 'screenshots'), { recursive: true })
  for (const [name, viewport, colorScheme] of [['site-home-light', { width: 1440, height: 900 }, 'light'], ['site-home-dark', { width: 1440, height: 900 }, 'dark'], ['site-home-mobile', { width: 390, height: 844 }, 'light']]) {
    const shot = await browser.newPage({ viewport, colorScheme }); await shot.goto(baseUrl, { waitUntil: 'networkidle' }); await shot.screenshot({ path: path.join(pub, 'screenshots', `${name}.png`) }); await shot.close()
  }
  server.close()
}
await browser.close()
console.log('generated demo data, 4 SVG diagrams, favicon, og-cover.png, and docs-site screenshots')
