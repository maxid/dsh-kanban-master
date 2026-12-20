#!/usr/bin/env node
// DOC-05 basic static-site audit (no Lighthouse; uses local Chrome).
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const here = path.dirname(fileURLToPath(import.meta.url))
const dist = path.resolve(here, '..', '.vitepress', 'dist')
const base = '/dsh-kanban-master/'
if (!fs.existsSync(dist)) { console.error('run site build first'); process.exit(1) }
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.xml': 'application/xml', '.txt': 'text/plain; charset=utf-8', '.json': 'application/json', '.woff2': 'font/woff2', '.png': 'image/png' }
const server = http.createServer((req, res) => {
  const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname)
  if (!pathname.startsWith(base)) { res.writeHead(404); res.end('not found'); return }
  let rel = pathname.slice(base.length) || 'index.html'
  if (rel.endsWith('/')) rel += 'index.html'
  const file = path.resolve(dist, rel)
  if (!file.startsWith(dist + path.sep) && file !== dist) { res.writeHead(403); res.end(); return }
  const candidate = [file, file + '.html', path.join(file, 'index.html')].find((candidatePath) => fs.existsSync(candidatePath) && fs.statSync(candidatePath).isFile())
  if (!candidate) { res.writeHead(404); res.end('not found'); return }
  fs.readFile(candidate, (error, data) => {
    if (error) { res.writeHead(404); res.end('not found'); return }
    res.writeHead(200, { 'content-type': mime[path.extname(candidate)] ?? 'application/octet-stream' }); res.end(data)
  })
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const origin = `http://127.0.0.1:${server.address().port}`
let browser
try { browser = await chromium.launch({ channel: 'chrome', headless: true }) } catch (error) { console.error('Chrome unavailable', String(error)); process.exit(2) }
const pagesToAudit = ['/dsh-kanban-master/', '/dsh-kanban-master/guide/', '/dsh-kanban-master/en/', '/dsh-kanban-master/guide/execution', '/dsh-kanban-master/guide/limitations', '/dsh-kanban-master/guide/screenshots', '/dsh-kanban-master/en/guide/screenshots']
const report = { generatedAt: new Date().toISOString(), base, pages: [], dark: null, keyboard: null, content: null, lighthouse: 'not run (no Lighthouse/PSI access; targets only)', notes: ['Chrome channel headless audit; no axe-core/Lighthouse.'] }
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
for (const pathname of pagesToAudit) {
  await page.goto(origin + pathname, { waitUntil: 'networkidle' })
  const baseResult = await page.evaluate(() => {
    const imgs = [...document.querySelectorAll('img')]
    return {
      title: document.title, lang: document.documentElement.lang, h1: document.querySelectorAll('h1').length,
      headings: [...document.querySelectorAll('h1,h2,h3')].slice(0, 8).map((h) => `${h.tagName}:${(h.textContent || '').trim().slice(0, 60)}`),
      images: imgs.length, imagesWithoutAlt: imgs.filter((img) => !img.hasAttribute('alt')).length,
      emptyLinks: [...document.querySelectorAll('a')].filter((a) => !(a.getAttribute('aria-label') || a.textContent?.trim() || a.querySelector('img[alt]'))).length,
      canonical: document.querySelector('link[rel="canonical"]')?.getAttribute('href') ?? null,
      metaDescription: document.querySelector('meta[name="description"]')?.getAttribute('content') ?? null,
      overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
    }
  })
  await page.setViewportSize({ width: 390, height: 844 })
  const mobile = await page.evaluate(() => ({ overflow: document.documentElement.scrollWidth > window.innerWidth + 1, width: document.documentElement.scrollWidth, viewport: window.innerWidth }))
  await page.setViewportSize({ width: 1280, height: 900 })
  report.pages.push({ path: pathname, ...baseResult, mobile })
}

// Dark mode on the home and guide pages.
await page.emulateMedia({ colorScheme: 'dark' })
await page.goto(origin + '/dsh-kanban-master/', { waitUntil: 'networkidle' })
report.dark = await page.evaluate(() => ({ darkClass: document.documentElement.classList.contains('dark'), bg: getComputedStyle(document.body).backgroundColor, brand: getComputedStyle(document.documentElement).getPropertyValue('--vp-c-brand-1').trim() }))
await page.emulateMedia({ colorScheme: 'light' })
await page.goto(origin + '/dsh-kanban-master/', { waitUntil: 'networkidle' })
await page.keyboard.press('Tab')
report.keyboard = await page.evaluate(() => { const el = document.activeElement; const style = el ? getComputedStyle(el) : null; return { tag: el?.tagName, text: (el?.textContent || '').trim().slice(0, 50), outline: style?.outlineStyle ?? null } })

const zh = fs.readdirSync(path.join(dist, 'guide')).filter((f) => f.endsWith('.html')).length
const en = fs.readdirSync(path.join(dist, 'en', 'guide')).filter((f) => f.endsWith('.html')).length
report.content = { zhGuideHtml: zh, enGuideHtml: en, countsMatch: zh === en, requiredTerms: { metrics: ['acceptance', 'todo', 'done'].every((term) => fs.readFileSync(path.join(dist, 'guide', 'execution.html'), 'utf8').includes(term)), limitationsVisible: fs.existsSync(path.join(dist, 'guide', 'limitations.html')) } }
await page.close(); await browser.close(); server.close()
console.log(JSON.stringify(report, null, 2))
const hardFailures = []
if (report.pages.some((p) => p.h1 !== 1)) hardFailures.push('each page must have exactly one h1')
if (report.pages.some((p) => p.imagesWithoutAlt > 0)) hardFailures.push('images missing alt')
if (report.pages.some((p) => p.mobile.overflow)) hardFailures.push('mobile horizontal overflow')
if (!report.dark?.darkClass) hardFailures.push('dark class missing')
if (hardFailures.length) { console.error('HARD FAILURES', hardFailures); process.exit(1) }
