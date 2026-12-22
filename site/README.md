# Kanban Master 文档站

VitePress 1.6 文档站，线上地址：<https://maxid.github.io/dsh-kanban-master/>。中文位于根路径，英文位于 `/en/`。文档与插件分开构建，不进入插件 npm 包。

## 本地开发

```bash
cd site
npm ci
npm run dev       # 本地预览
npm run build     # 输出 site/.vitepress/dist
npm run preview
```

## 编辑与检查

- 首页组件：`.vitepress/theme/Home.vue`；导航与侧栏：`.vitepress/config.mts`（按语言生成）。
- 新增页面时同时补齐中英文页面，并检查两边导航。
- 从仓库根目录运行以下命令（截图与浏览器检查需要根目录依赖及本机 Chrome）：
  - `npm run docs:check`：构建站点，检查中英文路由、站内链接、图片、canonical、语言标记和 sitemap。
  - `npm run audit:site`：使用本地 Chrome 检查页面宽度、标题、暗色主题和中英文首页视图切换。
  - `npm run build && npm run assets:site`：使用固定的 Atlas Studio 示例重新生成演示数据、截图、图标、插图、分享图和首页截图，不读取个人工作区。

## GitHub Pages 部署

- 工作流 `.github/workflows/pages.yml`：push 到 `main` 且改动 `site/**`（或手动 `workflow_dispatch`）时构建并部署 `site/.vitepress/dist` 到 `github-pages` 环境。
- 仓库 Settings → Pages 的 Source 需设为 **GitHub Actions**。
- 站点 base 固定为 `/dsh-kanban-master/`。
