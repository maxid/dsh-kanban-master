# DOC-05 中英内容一致性与术语评审

日期 2026-12-21。评审者：AI agent（自审，**非人类内容负责人签字**）；对象为 `site/` 中英页面与 built 输出。

## 覆盖页面（中/英成对）

首页、guide/index、getting-started、installation、concepts、execution、migration、rollback、limitations、screenshots、architecture、reference/index、api、tools、settings、security、contributing。中英 guide 页面数 8=8（HTML count），site build 35 HTML / 34 sitemap URLs。

## 术语表（中 → en）

任务 task · 账本 ledger · 看板 board · 执行 execution · 验收 acceptance · 门禁 gate · 续跑 continuation / resume · 检查清单 checklist · 待验收 in_review · 已完成 done · 阻塞 blocked · 等待人工 waitingForHuman · 人工确认 human confirmation。

## 抽查结论

- 状态机：中文页「done 只能由人类确认」与英文页 “only a human can move a task to done” 一致；execution 页 `acceptance/todo/done` 术语在两端均出现。
- 迁移/回滚：中文、英文均指向 `docs/MIGRATION-GUIDE.md`/GitHub 链接；roll back 命令与描述一致。
- 已知限制：中英 limitations 页都列真实宿主、i18n、外部同步、模板/附件、DOC 等缺口；与 `M4-RELEASE-READINESS.md` 的 P0/P1 列表一致。
- 设置：两端的 default 表（locale/theme/model/maxConcurrent/defaultPermission/defaultIsolation/scanEnabled/aiBudget/dataPath）一致。
- 截图页：中英各 4 图、alt 文本语义对应，宽度/高度一致（1440×900 / 390×844）。
- 无旧站文案、无旧截图；新截图均合成 fixture。
- 用词差异（非阻塞）：「待验收 / in_review」和「待我处理 / inbox」为代表页中反复出现的写法；英文页 `in_review` 保留状态码，中文页混用状态 code 与中文标签，属于有意保留。

## 未完成的验收部分（不得掩饰）

- 没有人类内容负责人最终签字确认。上轮说「已重新设计」的首页/关键页也未由人类评审。
- 未做逐句人工翻译校对；自动化只覆盖页面数量/h1/术语出现和视觉抽查。
- DOC-05 其余已过项：site-audit、Lighthouse mobile 100/100/100/100、暗色/390 窄屏。
