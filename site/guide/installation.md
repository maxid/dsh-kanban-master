# 安装与运行

项目处于开发中，**尚不可用于生产**。完整命令以仓库 README 为准；当前可确认的本地验证路径：

```bash
git clone https://github.com/maxid/dsh-kanban-master
cd dsh-kanban-master
npm install
npm run check        # build + 106 tests（2026-12-20）
npm run docs:build   # VitePress 站点
```

- 插件加载：把本项目作为 DSH bundle 在隔离 profile 中启用（M2 隔离宿主验证见仓库 `docs/design/m2-host-validation.md`）。
- Node 24 已验证，DSH 目标版本 0.3.0-rc.4。
- 不应把开发中版本当作稳定发布版安装。
