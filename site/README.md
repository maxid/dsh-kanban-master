# dsh-kanban-master 文档站（DOC-01 骨架）

VitePress 1.6，独立 `site/` 目录，不进入插件 npm tarball（package.json `files` 不含 site）。站点 base 为 `/dsh-kanban-master/`；中文根路径，英文在 `/en/`；本地搜索、暗色主题和自定义暖纸/朱红主题 CSS。

```bash
cd site
npm install
npm run dev       # 本地预览
npm run build     # 输出 site/.vitepress/dist
npm run preview
```

当前仅为 DOC-01 骨架：页面内容少量、尚未有截图；内容与视觉资产由 DOC-02/03 补全，部署/SEO 由 DOC-04/05 处理。

## GitHub Pages 部署（DOC-04）

- 工作流 `.github/workflows/pages.yml`：push 到 main 且 `site/**` 改动（或 workflow_dispatch）会跑 build job：Node 24 → `cd site && npm ci && npm run check` → `actions/configure-pages` → `actions/upload-pages-artifact`（`site/.vitepress/dist`）；随后 deploy job `actions/deploy-pages`，environment `github-pages`。
- 在 GitHub 仓库 Settings → Pages，把 Source 设为 **GitHub Actions**。站点 base 固定 `/dsh-kanban-master/`（项目页 URL `https://maxid.github.io/dsh-kanban-master/`）。
- 质量门命令：`npm run check`（在 site/ 下）= `npm run build && node scripts/check-site.mjs`（根可用 `npm run docs:check`）。检查：build 成功、≥20 HTML 页、zh/en `<html lang>`、zh/en canonical、og:url、robots.txt sitemap 行、sitemap.xml 合法且全部 URL 在 base 下、至少含 guide 页、无 localhost URL。
- SEO：`sitemap`（hostname+base）、`site/public/robots.txt`、canonical + `og:url` + `og:type` + robots meta、每页 title/description（VitePress 默认）。`site/public/.nojekyll`。
- 本轮仅本地验证了 build、sitemap/robots/canonical 与 quality gate；**没有实际触发 GitHub Actions Pages 部署**（需仓库权限/远端；未验证线上 URL）。缺：站点 favicon/OG 图、真实 SEO 审核、已部署验收。
