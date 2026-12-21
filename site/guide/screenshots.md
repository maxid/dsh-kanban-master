# 九个视图，怎么选？

用虚构的绘图项目 Atlas Studio 走一遍：从整理需求，到追踪一次导出功能的交付。各视图操作的是同一批任务，切换视图时会保留搜索条件和工作区。

## 看板、待处理：下一步该做什么？

在**看板**按状态查看卡片。点击卡片打开底部详情，检查会话、验收标准和自验结果。**待处理**把待验收、等待人工、阻塞和需要关注的卡片分开，适合先处理需要你做决定的事项。

<img class="light-only" src="/screenshots/ui-board-light.png" alt="浅色看板，导出透明 PNG 的任务已进入待验收列" width="1280" height="720">
<img class="dark-only" src="/screenshots/ui-board-dark.png" alt="深色看板，导出透明 PNG 的任务已进入待验收列" width="1280" height="720">

## 项目、列表、层级：先做哪一项？

**项目**汇总每个工作区的任务分布。点击工作区名称进入**列表**，对比优先级、清单进度、截止日期和更新时间。**层级**按前置依赖展开，能看到分享链接依赖透明 PNG 导出，录制教程又依赖分享链接。

<img src="/screenshots/ui-hierarchy.png" alt="层级树中的前置任务、后续任务和子任务" width="1280" height="720" loading="lazy">

## 时间线：刚才发生了什么？

按天倒序查看执行、评论、产出和状态变化。选「执行」只看运行记录，点击节点对应的内容可打开原任务。例如在下面的记录中，16:24 生成预览，16:26 执行成功，接下来还需要人工验收。

<img src="/screenshots/ui-timeline.png" alt="时间线上按先后显示导出任务的评论、开始、生成预览和执行成功" width="1280" height="720" loading="lazy">

## 日程：什么时候要交付？

从「新建任务」或「编辑任务」填写截止日期。**截止日期不会启动执行**。一次性时间和周期规则另行设置，月历只标出下次已知的执行时间。选择日期查看当天全部安排。

<img src="/screenshots/ui-schedule.png" alt="月历选中 12 月 16 日，右侧有两项截止和一次周期执行" width="1280" height="720" loading="lazy">

## 产出：交付了哪些文件？

按交付物、改动文件、执行报告或证据筛选。复制文件路径，或点击条目回到任务，对照验收清单核查。

<img src="/screenshots/ui-outputs.png" alt="产出视图展示 PNG 预览、修改的源文件和执行报告" width="1280" height="720" loading="lazy">
<img src="/screenshots/ui-detail-execution.png" alt="在任务详情中核对导出功能的验收标准和执行结果" width="1280" height="720" loading="lazy">

## 维护：管理扫描和数据

在「维护」查看扫描进度、暂停执行组、恢复回收站任务、修改[统一设置](/reference/settings)或导出备份。迁移前请先阅读[迁移步骤](/guide/migration)。

窄屏下横向滑动标签和看板列；任务详情仍在当前页面打开。

<img src="/screenshots/ui-board-mobile.png" alt="窄屏看板可左右滑动查看其他状态列" width="390" height="844" loading="lazy">
