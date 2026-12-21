# 从源码安装插件

当前为源码预览版，尚未发布到 npm。准备 Git、Node.js 24.9 或更新版本，以及带 `dsh` 命令的 DeepSeek Harness（`>=0.3.0-rc.4 <0.4.0-0`）。以下示例使用 Web 配置 `web`。

## 构建并链接

```bash
git clone https://github.com/maxid/dsh-kanban-master
cd dsh-kanban-master
npm ci
npm run build
dsh plugin --profile web add "link:$PWD"
```

在仓库根目录执行最后一条命令。`link:` 引用本地目录，使用期间请保留它。如果你使用其他配置，请将 `web` 换成实际配置名。

## 确认入口

重新启动对应的 DSH 宿主，刷新页面，从侧栏打开「任务看板」。能看到「看板」「待处理」「项目」等标签，即可[创建第一张任务卡](./getting-started)。

如果没有入口，先检查安装和启动时的配置名、`DSH_HOME` 是否一致，再确认仓库下存在 `lib/index.js`。更新源码后重新构建并重启宿主。旧看板的任务不会自动出现，请单独[预演迁移](./migration)。
