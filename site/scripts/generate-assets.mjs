// Generate the public examples independently of DSH_HOME. No user sessions are read.
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { chromium } from 'playwright'

const site = path.resolve(import.meta.dirname, '..')
const pub = path.join(site, 'public')
const write = (name, data) => fs.writeFileSync(path.join(pub, name), data + '\n')
const now = Date.parse('2026-12-16T16:30:00+08:00')
const ago = minutes => now - minutes * 60_000
const checklist = (labels, completed) => labels.map((text, i) => ({ id: `step-${i}`, text, checked: i < completed }))
const task = (id, title, status, priority, minutes, extra = {}) => ({
  schemaVersion: 3, id: `demo-${id}`, title, description: '', prompt: '', workspaceId: 'demo-workspace',
  status, blocked: false, priority, tags: [], origin: 'manual', lockedFields: [], comments: [], executions: [],
  version: 1, createdAt: ago(2880 + minutes), updatedAt: ago(minutes), ...extra,
})
const delivered = (name, summary, files, minutes) => ({
  executions: [{ id: `run-${name}`, sessionId: `atlas-${name}`, attempt: 1, startedAt: ago(minutes + 25), endedAt: ago(minutes),
    outcome: 'succeeded', report: { summary, changedFiles: files, checks: ['npm test', 'npm run build'] } }],
})
const tasks = [
  task('export', '支持按图层导出透明 PNG', 'in_review', 'P1', 4, {
    ...delivered('export', '导出时保留图层透明度，增加两种画布尺寸的回归用例。', ['src/export.ts', 'src/layer.ts', 'tests/export.ts'], 4),
    description: '设计师需要单独导出选中图层，用于制作应用商店中的产品预览。',
    acceptanceCriteria: '在浅色和深色背景上检查边缘，透明区域不应出现白边。',
    checklist: checklist(['保留透明度', '验证两倍尺寸', '对照视觉稿'], 2),
    artifacts: [{ id: 'preview', name: '透明图层预览', path: 'preview/layer@2x.png', time: ago(6) }],
    comments: [{ id: 'note', body: '请同时检查深色背景上的阴影。', createdAt: ago(34), author: { kind: 'user' } }],
    dueDate: '2026-12-16', permission: 'workspace-write',
  }),
  task('brush', '修复触控笔快速绘制时的断线', 'in_progress', 'P0', 11, {
    claimedBy: 'atlas-pen', checklist: checklist(['采样轨迹', '补间平滑', '真机复测'], 2),
    executions: [{ id: 'run-pen', outcome: 'running', startedAt: ago(11), sessionId: 'atlas-pen' }],
    subtasks: [{ id: 'a', text: '统一压感和普通触控事件', done: true }, { id: 'b', text: '复测快速转折处的笔迹' }],
    dueDate: '2026-12-17',
  }),
  task('palette', '整理品牌色板的导入格式', 'backlog', 'P2', 43, { origin: 'session', primarySessionId: 'atlas-color' }),
  task('sync', '离线草稿恢复后保留撤销记录', 'todo', 'P1', 62, { checklist: checklist(['序列化历史', '恢复草稿'], 0), dueDate: '2026-12-18' }),
  task('icons', '补齐画布工具栏的键盘操作', 'done', 'P2', 78, {
    ...delivered('keys', '新增画笔、选区与橡皮擦快捷键。', ['src/keymap.ts', 'docs/shortcuts.md'], 95),
    history: [{ kind: 'accepted', at: ago(78), note: '快捷键与焦点顺序已核对。' }],
    checklist: checklist(['键盘切换工具', '补全焦点提示'], 2),
  }),
  task('zoom', '双指缩放时锁定画布锚点', 'in_review', 'P2', 102, {
    ...delivered('zoom', '按双指中心重新计算视口原点。', ['src/viewport.ts', 'tests/zoom.ts'], 102),
    checklist: checklist(['画布缩放', '视口回正'], 2),
  }),
  task('library', '素材库增加最近使用分组', 'in_progress', 'P2', 126, { claimedBy: 'atlas-grid', dueDate: '2026-12-16' }),
  task('share', '生成只读分享链接', 'todo', 'P2', 140, { blockedBy: ['demo-export'], dueDate: '2026-12-21' }),
  task('format', '讨论矢量素材的兼容范围', 'backlog', 'P3', 165, { waitingForHuman: true, waitingReason: '确认需要兼容的编辑器版本。' }),
  task('autocheck', '定期检查示例文件完整性', 'todo', 'P3', 188, { execution: { mode: 'scheduled', cron: '0 18 * * 1-5', nextRunAt: ago(-90) } }),
  task('font', '优化大字号文本换行', 'done', 'P1', 250, { ...delivered('type', '修正字间距计算。', ['src/text.ts'], 260) }),
  task('snap', '多选元素吸附到对齐线', 'backlog', 'P2', 320, { dueDate: '2026-12-23' }),
  task('guide', '录制第一张海报的制作流程', 'todo', 'P2', 430, { blockedBy: ['demo-share', 'demo-brush'], dueDate: '2026-12-24' }),
  task('cache', '压缩画布缩略图缓存', 'in_progress', 'P1', 1480, { blocked: true, checklist: checklist(['调整编码', '检查内存峰值'], 1) }),
  task('grid', '允许隐藏画布辅助网格', 'done', 'P3', 1520, { ...delivered('grid', '支持快捷切换网格。', ['src/grid.ts'], 1540) }),
  task('print', '评估印刷色彩校样功能', 'backlog', 'P3', 1900, { primarySessionId: 'atlas-print' }),
]
write('demo/demo-tasks.json', JSON.stringify({ note: 'Synthetic Atlas Studio example', generatedAt: new Date(now).toISOString(), tasks }, null, 2))
write('favicon.svg', `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" rx="11" fill="#365ced"/><path d="M9 10h6v20H9zm8 0h6v13h-6zm8 0h6v8h-6z" fill="white"/><path d="m20 29 3 3 8-9" stroke="#b9fcdf" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>`)

function diagram(name, title, steps) {
  const dx = 1100 / steps.length
  const boxes = steps.map(([label, sub], i) => {
    const center = 50 + (i + .5) * dx
    return `<g transform="translate(${center},0)">
      <circle cy="262" r="24" fill="${i === steps.length - 1 ? '#118263' : '#365ced'}"/>
      <text y="270" fill="white" font-size="22">${i + 1}</text>
      <text y="352" fill="#162440" font-size="26" font-weight="600">${label}</text>
      <text y="400" fill="#445678" font-size="20">${sub}</text>
    </g>`
  }).join('')
  write(`${name}.svg`, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 520" role="img" aria-label="${title}">
    <rect width="1200" height="520" rx="24" fill="#f1f5ff"/>
    <g font-family="system-ui,sans-serif" text-anchor="middle">
      <text x="600" y="112" fill="#172341" font-size="36" font-weight="650">${title}</text>
      <path d="M${50 + dx / 2} 262h${1100 - dx}" stroke="#a2b3ec" stroke-width="4"/>${boxes}
    </g></svg>`)
}
diagram('architecture', 'Kanban Master · Task lifecycle', [['Session', 'SQLite / JSONL'], ['Task Center', 'Local ledger'], ['Execution', 'DSH agent'], ['Review', 'Human decision']])
diagram('state-machine', 'Task status', [['backlog', 'Plan'], ['todo', 'Schedule'], ['in_progress', 'Run'], ['in_review', 'Check'], ['done', 'Accepted']])
diagram('reliability-timeline', 'Transient failure · Recovery', [['Attempt', 'Run task'], ['Failure', 'HTTP 429'], ['Backoff', 'Retry budget'], ['Retry', 'New attempt'], ['Review', 'On success']])
diagram('execution-groups', 'Execution groups', [['Preview', 'Dependency order'], ['Confirm', 'Freeze task set'], ['Serial / parallel', 'Check limits'], ['Finish', 'All gates reached']])
if (process.argv.includes('--prepare')) process.exit(0)

// The real plugin and HTTP fixture render the public tour, not an imitation of the board.
const root = path.dirname(site)
execFileSync(process.execPath, ['--test', '--test-name-pattern=screenshot capture', 'tests/ui-browser.test.mjs'],
  { cwd: root, env: { ...process.env, KM_CAPTURE_UI_SCREENSHOTS: '1' }, stdio: 'inherit' })
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } })
const board = fs.readFileSync(path.join(pub, 'screenshots/ui-board-light.png')).toString('base64')
await page.setContent(`<body style="margin:0;background:#eff3ff;color:#101f3f;font:600 24px system-ui;text-align:center">
  <div style="margin:44px 0 12px;color:#365ced">DEEPSEEK HARNESS</div>
  <div style="font-size:76px;letter-spacing:-4px">Kanban Master</div>
  <img style="width:1080px;margin-top:44px;border:1px solid #c6d2ee;border-radius:16px;box-shadow:0 12px 60px #1e36892b" src="data:image/png;base64,${board}">`)
await page.screenshot({ path: path.join(pub, 'og-cover.png') })
await browser.close()
execFileSync('npm', ['run', 'build'], { cwd: site, stdio: 'inherit' })
const dist = path.join(site, '.vitepress/dist')
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' }
const server = http.createServer((req, res) => {
  const rel = decodeURIComponent(new URL(req.url, 'http://localhost').pathname).replace(/^\/dsh-kanban-master\//, '') || 'index.html'
  const file = path.resolve(dist, rel)
  if (!file.startsWith(dist + path.sep)) return res.writeHead(403).end()
  fs.readFile(file, (error, data) => {
    if (error) return res.writeHead(404).end()
    res.writeHead(200, { 'content-type': mime[path.extname(file)] || 'application/octet-stream' }).end(data)
  })
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const chrome = await chromium.launch({ channel: 'chrome', headless: true })
try {
  for (const [name, width, height, colorScheme] of [['light', 1440, 900, 'light'], ['dark', 1440, 900, 'dark'], ['mobile', 390, 844, 'light']]) {
    const tab = await chrome.newPage({ viewport: { width, height }, colorScheme })
    await tab.goto(`http://127.0.0.1:${server.address().port}/dsh-kanban-master/`, { waitUntil: 'networkidle' })
    await tab.screenshot({ path: path.join(pub, `screenshots/site-home-${name}.png`) })
    await tab.close()
  }
} finally {
  await chrome.close()
  server.close()
}
