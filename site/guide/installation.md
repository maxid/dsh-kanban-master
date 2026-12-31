# 安装插件

Kanban Master 支持 DeepSeek Harness（`^0.3.0-rc.4 || ^0.4.0-rc.1`，已验证至 `0.4.0-rc.2`）。以下两种方式任选一种。

## 从 GitHub 安装（推荐）

打开 DSH 的「插件」页，点击右上角「＋ 添加插件」。把下面这行粘贴到插件地址栏：

```text
github:maxid/dsh-kanban-master
```

确认来源和安装位置，点击「安装」。安装完成后，在「已安装」中确认 Kanban Master 已启用。无需手动克隆仓库或运行构建命令。

## 从源码安装（本地开发）

如果要修改插件或验证本地改动，请准备 Git、Node.js 22.19 或更新版本和 `dsh` 命令。以下示例使用 `web` 配置：

```bash
git clone https://github.com/maxid/dsh-kanban-master
cd dsh-kanban-master
npm ci
npm run build
dsh plugin --profile web add "link:$PWD"
```

在仓库根目录执行最后一条命令。`link:` 引用本地目录，使用期间请保留它。如果你使用其他配置，请将 `web` 换成实际配置名。更新源码后重新构建并重启宿主。

## 确认入口

刷新 DSH 页面，从侧栏打开「任务看板」。能看到「看板」「待处理」「项目」等标签，即可[创建第一张任务卡](./getting-started)或[导入已有的 Kanban Master 数据](./transfer)。

如果没有入口，检查当前 DSH 配置中是否已启用插件，再重启对应宿主。使用本地链接时，还需核对 `DSH_HOME` 和配置名，确认仓库下存在 `lib/index.js`。
