#!/usr/bin/env node
// DOC-04 post-build quality gate: run after `npm run build` (from site/).
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const dist = path.join(root, '.vitepress', 'dist')
const origin = 'https://maxid.github.io'
const base = '/dsh-kanban-master/'
const errors = []
const check = (ok, message) => { if (!ok) errors.push(message) }
const read = (file) => { try { return fs.readFileSync(path.join(dist, file), 'utf8') } catch { errors.push(`missing ${file}`); return '' } }

check(fs.existsSync(dist), 'dist directory missing (run npm run build first)')
const index = read('index.html')
const enIndex = read('en/index.html')
const sitemap = read('sitemap.xml')
const robots = read('robots.txt')
check(index.includes('lang="zh-CN"'), 'index.html should declare lang=zh-CN')
check(enIndex.includes('lang="en-US"'), 'en/index.html should declare lang=en-US')
check(index.includes(`rel="canonical" href="${origin}${base}"`), 'zh index canonical missing/mismatched')
check(enIndex.includes(`rel="canonical" href="${origin}${base}en/"`), 'en index canonical missing/mismatched')
check(/property="og:url" content="https:\/\/maxid\.github\.io\/dsh-kanban-master\//.test(index), 'og:url missing')
check(robots.includes('Sitemap: https://maxid.github.io/dsh-kanban-master/sitemap.xml'), 'robots.txt sitemap line missing')
check(/<urlset/.test(sitemap), 'sitemap.xml missing or invalid')
const urls = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1])
check(urls.length > 10, `sitemap should contain pages; got ${urls.length}`)
check(urls.every((url) => url.startsWith(origin + base)), 'sitemap contains URL outside the site base')
check(urls.some((url) => url.endsWith('/guide/limitations/') || url.endsWith('/guide/limitations')), 'sitemap does not include a guide page')
check(!index.includes('http://localhost'), 'index.html contains localhost URL')
for (const url of urls) {
  const route = url.slice((origin + base).length)
  const file = !route || route.endsWith('/') ? `${route}index.html` : `${route}.html`
  const html = read(file)
  const local = route.replace(/^en\//, '')
  check(html.includes(`lang="${route.startsWith('en/') ? 'en-US' : 'zh-CN'}"`), `wrong language on ${file}`)
  check(!/DOC-01|站点参考页是骨架|reference pages are placeholders/i.test(html), `unfinished documentation: ${file}`)
  check(html.includes(`rel="canonical" href="${url}"`), `canonical does not match sitemap: ${route}`)
  for (const [lang, prefix] of [['zh-CN', ''], ['en-US', 'en/']]) {
    const target = origin + base + prefix + local
    check(urls.includes(target) && html.includes(`hreflang="${lang}" href="${target}"`), `missing ${lang} alternate on ${file}`)
  }
  for (const [, href] of html.matchAll(/<(?:a|img)\b[^>]*?\s(?:src|href)="([^"]+)"/g)) {
    const target = new URL(href, url)
    if (target.origin !== origin) continue
    const pathname = decodeURIComponent(target.pathname)
    const asset = pathname.slice(base.length)
    check(pathname.startsWith(base) && (urls.includes(origin + pathname) || fs.existsSync(path.join(dist, asset))), `broken link ${href} in ${file}`)
  }
}
const htmlCount = (dir) => { let n = 0; for (const entry of fs.readdirSync(dir, { withFileTypes: true })) { const full = path.join(dir, entry.name); if (entry.isDirectory()) n += htmlCount(full); else if (entry.name.endsWith('.html')) n += 1; } return n }
check(fs.existsSync(dist) && htmlCount(dist) >= 20, 'expected at least 20 built HTML pages')
if (errors.length) { console.error('SITE QUALITY GATE FAILED'); for (const error of errors) console.error(' - ' + error); process.exit(1) }
console.log(`site quality gate OK: ${urls.length} sitemap URLs, ${htmlCount(dist)} HTML pages, canonical/robots/SEO metadata present`)
