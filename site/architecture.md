# 架构

统一任务中心由账本（Task v3）、TaskCenterService、HTTP/SSE 契约、taskboard_* 工具、观察引擎、ExecutionEngine、调度器、依赖门、Git 隔离与统一 UI 组成。

- **单一真相**：`$DSH_HOME/dsh-kanban-master.json`。
- **写入门禁**：版本检查 + 串行写入；`done` 只能由人类验收。
- **兼容窗口**：旧两个前缀只读 200，写请求 405。

完整设计和任务规范在仓库 `docs/design/`。


<figure>
<img src="/architecture.svg" alt="统一任务中心架构：TaskCenterService、HTTP/SSE、统一 UI、观察、执行与 Git 隔离，唯一真相账本。" width="1200" height="680" loading="lazy">
<figcaption>新绘制架构图；合成设计图，无真实数据。</figcaption>
</figure>
