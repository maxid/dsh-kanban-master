import { defineConfig } from 'vitepress'

export default defineConfig({
  base: '/dsh-kanban-master/',
  title: 'dsh-kanban-master',
  description: 'DSH 的统一任务中心：证据、执行与人工验收归在一本账上。',
  cleanUrls: true,
  lastUpdated: true,
  head: [['meta', { name: 'theme-color', content: '#b93d26' }]],
  locales: {
    root: { label: '简体中文', lang: 'zh-CN', title: 'dsh-kanban-master', description: 'DSH 的统一任务中心' },
    en: { label: 'English', lang: 'en-US', title: 'dsh-kanban-master', description: 'The unified task center for DSH', link: '/en/' },
  },
  themeConfig: {
    nav: [
      { text: '指南', link: '/guide/', activeMatch: '/guide/' },
      { text: '参考', link: '/reference/', activeMatch: '/reference/' },
      { text: '架构', link: '/architecture' },
    ],
    sidebar: {
      '/guide/': [{ text: '指南', items: [{ text: '概览', link: '/guide/' }, { text: '快速开始', link: '/guide/getting-started' }, { text: '迁移', link: '/guide/migration' }] }],
      '/reference/': [{ text: '参考', items: [{ text: '参考索引', link: '/reference/' }] }],
      '/en/guide/': [{ text: 'Guide', items: [{ text: 'Overview', link: '/en/guide/' }, { text: 'Getting started', link: '/en/guide/getting-started' }, { text: 'Migration', link: '/en/guide/migration' }] }],
      '/en/reference/': [{ text: 'Reference', items: [{ text: 'Reference index', link: '/en/reference/' }] }],
    },
    outline: { level: [2, 3], label: '本页目录' },
    search: { provider: 'local' },
    footer: { message: 'MIT licensed. Third-party notices in the repository.', copyright: '© 2026 maxid' },
    docFooter: { prev: '上一页', next: '下一页' },
  },
  ignoreDeadLinks: false,
})
