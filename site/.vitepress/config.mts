import { defineConfig } from 'vitepress'

const SITE_ORIGIN = 'https://maxid.github.io'
const SITE_BASE = '/dsh-kanban-master/'

export default defineConfig({
  base: '/dsh-kanban-master/',
  title: 'dsh-kanban-master',
  description: 'DSH 的统一任务中心：证据、执行与人工验收归在一本账上。',
  cleanUrls: true,
  srcExclude: ['README.md'],
  lastUpdated: true,
  head: [
    ['meta', { name: 'theme-color', content: '#b93d26' }], ['meta', { name: 'robots', content: 'index,follow' }],
    ['link', { rel: 'icon', href: '/dsh-kanban-master/favicon.svg', type: 'image/svg+xml' }],
    ['meta', { property: 'og:image', content: 'https://maxid.github.io/dsh-kanban-master/og-cover.png' }],
    ['meta', { name: 'twitter:card', content: 'summary_large_image' }],
  ],
  locales: {
    root: { label: '简体中文', lang: 'zh-CN', title: 'dsh-kanban-master', description: 'DSH 的统一任务中心' },
    en: { label: 'English', lang: 'en-US', title: 'dsh-kanban-master', description: 'The unified task center for DSH', link: '/en/' },
  },
  themeConfig: {
    nav: [
      { text: '指南', link: '/guide/', activeMatch: '/guide/' },
      { text: '参考', link: '/reference/', activeMatch: '/reference/' },
      { text: '架构', link: '/architecture' },
      { text: '已知限制', link: '/guide/limitations' },
      { text: '贡献', link: '/contributing' },
    ],
    sidebar: {
      '/guide/': [{ text: '指南', items: [
        { text: '概览', link: '/guide/' }, { text: '安装', link: '/guide/installation' }, { text: '核心概念', link: '/guide/concepts' },
        { text: '快速开始', link: '/guide/getting-started' }, { text: '执行与验收', link: '/guide/execution' }, { text: '迁移', link: '/guide/migration' },
        { text: '回滚', link: '/guide/rollback' }, { text: '已知限制', link: '/guide/limitations' }, { text: 'UI 截图', link: '/guide/screenshots' },
      ] }],
      '/reference/': [{ text: '参考', items: [
        { text: '参考索引', link: '/reference/' }, { text: 'API', link: '/reference/api' }, { text: '工具', link: '/reference/tools' },
        { text: '设置', link: '/reference/settings' }, { text: '安全', link: '/reference/security' },
      ] }],
      '/en/guide/': [{ text: 'Guide', items: [
        { text: 'Overview', link: '/en/guide/' }, { text: 'Installation', link: '/en/guide/installation' }, { text: 'Core concepts', link: '/en/guide/concepts' },
        { text: 'Getting started', link: '/en/guide/getting-started' }, { text: 'Execution & acceptance', link: '/en/guide/execution' }, { text: 'Migration', link: '/en/guide/migration' },
        { text: 'Rollback', link: '/en/guide/rollback' }, { text: 'Known limitations', link: '/en/guide/limitations' }, { text: 'UI screenshots', link: '/en/guide/screenshots' },
      ] }],
      '/en/reference/': [{ text: 'Reference', items: [
        { text: 'Reference index', link: '/en/reference/' }, { text: 'API', link: '/en/reference/api' }, { text: 'Tools', link: '/en/reference/tools' },
        { text: 'Settings', link: '/en/reference/settings' }, { text: 'Security', link: '/en/reference/security' },
      ] }],
    },
    outline: { level: [2, 3], label: '本页目录' },
    search: { provider: 'local' },
    footer: { message: 'MIT licensed. Third-party notices in the repository.', copyright: '© 2026 maxid' },
    docFooter: { prev: '上一页', next: '下一页' },
  },
  sitemap: { hostname: SITE_ORIGIN + SITE_BASE },
  transformHead({ pageData }) {
    const rel = String(pageData.relativePath || '').replace(/(^|\/)index\.md$/, '').replace(/\.md$/, '')
    const path = rel ? `${rel}/` : ''
    if (!rel && pageData.relativePath !== 'index.md') return []
    const href = `${SITE_ORIGIN}${SITE_BASE}${path}`
    return [['link', { rel: 'canonical', href }], ['meta', { property: 'og:url', content: href }], ['meta', { property: 'og:type', content: 'website' }]]
  },
  transformHtml(html) { return html.replace(/id="VPContent"/, 'id="VPContent" role="main"') },
  ignoreDeadLinks: false,
})
