import { defineConfig } from 'vitepress'

const SITE_ORIGIN = 'https://maxid.github.io'
const SITE_BASE = '/dsh-kanban-master/'
const description = '在 DeepSeek Harness 中从会话整理任务，安排 Agent 执行，核对报告和改动后亲自验收。'
const english = 'Organize DeepSeek Harness sessions into tasks, schedule agent runs, and review the work before signing off.'

function navigation(en: boolean) {
  const text = (zh: string, eng: string) => en ? eng : zh
  const item = (zh: string, eng: string, route: string) => ({ text: text(zh, eng), link: (en ? '/en' : '') + route })
  const start = item('使用指南', 'Guide', '/guide/')
  const tour = item('视图导览', 'Product tour', '/guide/screenshots')
  const reference = item('开发参考', 'Reference', '/reference/')
  const architecture = item('架构', 'Architecture', '/architecture')
  const contribute = item('参与贡献', 'Contributing', '/contributing')
  const sidebar = [
    { text: text('开始使用', 'Get started'), items: [
      start, item('使用流程', 'Workflow', '/guide/workflow'), item('安装插件', 'Installation', '/guide/installation'), item('第一张任务卡', 'Your first task', '/guide/getting-started'), tour,
    ] },
    { text: text('工作流程', 'Workflows'), items: [
      item('任务与工作区', 'Tasks and workspaces', '/guide/concepts'), item('执行与验收', 'Run and review', '/guide/execution'),
      item('导入与导出', 'Import and export', '/guide/transfer'), item('备份与恢复', 'Backup and restore', '/guide/backups'),
      item('已知限制', 'Limitations', '/guide/limitations'),
    ] },
    { text: text('开发参考', 'Reference'), items: [
      reference, item('HTTP API', 'HTTP API', '/reference/api'), item('Agent 工具', 'Agent tools', '/reference/tools'),
      item('设置', 'Settings', '/reference/settings'), item('安全与隐私', 'Security and privacy', '/reference/security'), architecture, contribute,
    ] },
  ]
  return {
    nav: [start, tour, reference],
    sidebar,
    outline: { level: [2, 3] as [number, number], label: text('本页目录', 'On this page') },
    docFooter: { prev: text('上一页', 'Previous'), next: text('下一页', 'Next') },
    sidebarMenuLabel: text('目录', 'Menu'), returnToTopLabel: text('返回顶部', 'Back to top'),
    darkModeSwitchLabel: text('外观', 'Appearance'), langMenuLabel: text('切换语言', 'Change language'),
    footer: { message: text('Kanban Master · 基于 MIT 许可开源', 'Kanban Master · Released under the MIT License'), copyright: '© 2026 maxid' },
  }
}

export default defineConfig({
  base: SITE_BASE,
  title: 'Kanban Master',
  description,
  cleanUrls: true,
  srcExclude: ['README.md'],
  lastUpdated: true,
  head: [
    ['meta', { name: 'theme-color', content: '#365ced' }], ['meta', { name: 'robots', content: 'index,follow' }],
    ['link', { rel: 'icon', href: '/dsh-kanban-master/favicon.svg', type: 'image/svg+xml' }],
    ['meta', { property: 'og:image', content: 'https://maxid.github.io/dsh-kanban-master/og-cover.png' }],
    ['meta', { name: 'twitter:card', content: 'summary_large_image' }],
  ],
  locales: {
    root: { label: '简体中文', lang: 'zh-CN', description, themeConfig: navigation(false) },
    en: { label: 'English', lang: 'en-US', description: english, link: '/en/', themeConfig: navigation(true) },
  },
  themeConfig: {
    logo: { src: '/favicon.svg', alt: '' },
    socialLinks: [{ icon: 'github', link: 'https://github.com/maxid/dsh-kanban-master' }],
    search: { provider: 'local', options: { locales: { root: { translations: {
      button: { buttonText: '搜索文档', buttonAriaLabel: '搜索文档' },
      modal: { noResultsText: '没有匹配的结果', resetButtonTitle: '清空搜索', footer: { selectText: '选择', navigateText: '切换', closeText: '关闭' } },
    } } } } },
  },
  sitemap: { hostname: SITE_ORIGIN + SITE_BASE },
  transformHead({ pageData }) {
    if (pageData.isNotFound) return []
    const route = pageData.relativePath.replace(/(^|\/)index\.md$/, '$1').replace(/\.md$/, '')
    const base = SITE_ORIGIN + SITE_BASE
    const href = base + route
    const local = route.replace(/^en\//, '')
    return [
      ['link', { rel: 'canonical', href }],
      ['link', { rel: 'alternate', hreflang: 'zh-CN', href: base + local }],
      ['link', { rel: 'alternate', hreflang: 'en-US', href: base + 'en/' + local }],
      ['meta', { property: 'og:url', content: href }], ['meta', { property: 'og:type', content: 'website' }],
      ['meta', { property: 'og:title', content: pageData.title || 'Kanban Master' }],
      ['meta', { property: 'og:description', content: pageData.description || (route.startsWith('en/') ? english : description) }],
    ]
  },
  ignoreDeadLinks: false,
})
