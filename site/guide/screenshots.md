# 统一 UI 截图

以下截图由 Chrome 测试夹具（合成 demo 数据，41 个 `t-ui-*` 任务）生成，不含真实任务、会话或个人路径。

<img src="/screenshots/ui-board-light.png" alt="统一任务看板浅色桌面：五列状态、41 张合成任务卡、blocked 标记与工具栏" width="1440" height="900" loading="lazy">

<img src="/screenshots/ui-board-dark.png" alt="统一任务看板深色桌面：暖纸改为深棕背景，五列与卡片仍可读" width="1440" height="900" loading="lazy">

<img src="/screenshots/ui-board-mobile.png" alt="统一任务看板 390px 手机视口：横向滑动的看板列" width="390" height="844" loading="lazy">

<img src="/screenshots/ui-detail-execution.png" alt="执行任务详情抽屉：验收、执行配置、执行记录、报告、时间线与评论" width="1440" height="900" loading="lazy">

重新生成：`KM_CAPTURE_UI_SCREENSHOTS=1 node --test --test-name-pattern="screenshot capture" tests/ui-browser.test.mjs`（先 `npm test` 通过，建议 `npm run docs:build` 后重看站点）。
