# 使用 Kanban Master

在 DeepSeek Harness 里，把一段会话中的需求变成任务，交给 Agent 执行，再回到原来的卡片检查结果。

## 选择起点

- **第一次使用**：在 DSH「插件 → 添加插件」输入 `github:maxid/dsh-kanban-master` [安装插件](./installation)，再创建[第一张任务卡](./getting-started)。
- **已有 DSH 会话**：在「项目」找到对应工作区，点「扫描此工作区」，再回到看板整理待规划任务。了解[扫描如何更新任务](./concepts)。
- **已有 Kanban Master 数据**：[导入 JSON 文件](./transfer)或[恢复本机备份](./backups)。

## 日常查看

打开「待处理」查看需要你决定的事项。在「时间线」定位上次执行，在「产出」核对文件和报告。可对照[九个视图的示例](./screenshots)找到对应入口。

任务多时，先在「层级」检查依赖，再[预览串行或并行执行](./execution)。开始前请留意：执行组的范围是所选工作区，不受搜索框限制。
