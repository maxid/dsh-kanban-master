# Kanban Master 文档站

VitePress 1.6 站点，发布路径 `/dsh-kanban-master/`。中文在根路径，英文在 `/en/`。文档与插件分开构建，不进入插件 npm 包。

```bash
cd site
npm ci
npm run dev       # 本地预览
npm run build     # 输出 site/.vitepress/dist
npm run preview
```

## 编辑与验证

首页共用 `.vitepress/theme/Home.vue`，导航和侧栏由 `.vitepress/config.mts` 按语言生成。新增页面时请同时提供对应语言的页面并检查两边的导航。

从仓库根目录运行以下命令。截图与浏览器检查需要根目录依赖及本机 Chrome。

- `npm run docs:check`：构建站点，检查中英文对照路由、站内链接、图片、canonical、语言标记和 sitemap。
- `npm run audit:site`：在本地 Chrome 中检查页面宽度、标题、暗色主题与两种语言的首页视图切换。
- `npm run build && npm run assets:site`：使用固定的 Atlas Studio 示例和真实插件界面重新生成演示数据、产品截图、图标、插图、分享图和首页截图。不会读取个人 DSH 工作区。

## GitHub Pages 部署

- 工作流 `.github/workflows/pages.yml`：push 到 main 且 `site/**` 改动（或 workflow_dispatch）会跑 build job：Node 24 → `cd site && npm ci && npm run check` → `actions/configure-pages` → `actions/upload-pages-artifact`（`site/.vitepress/dist`）；随后 deploy job `actions/deploy-pages`，environment `github-pages`。
- 在 GitHub 仓库 Settings → Pages，把 Source 设为 **GitHub Actions**。站点 base 固定 `/dsh-kanban-master/`（项目页 URL `https://maxid.github.io/dsh-kanban-master/`）。
- 本地构建或预览不会部署站点。
