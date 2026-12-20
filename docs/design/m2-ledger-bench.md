# M2 账本存储基准（INT-201）

- 日期：2026-12-20
- 机器：macOS arm64（本机），Node **v24.14.1**
- 命令：`npm run bench:ledger`（`scripts/bench-ledger.mjs`，临时目录，1,000 张合成 Task v3）
- 提交基线：INT-201 的账本存储实现（`src/host/ledger-store.ts`）

```json
{
  "tasks": 1000,
  "ledgerBytes": 561367,
  "loadMs": 1.74,
  "mutations": 40,
  "totalMs": 906.23,
  "medianMs": 22.91,
  "p95Ms": 26,
  "maxMs": 26.61,
  "node": "v24.14.1"
}
```

说明：每次单任务变更都走唯一的 `mutate` 串行写入口：校验 → 备份旧文件 → 写临时文件并 fsync → rename → 目录 fsync → 更新快照。此基准含这些步骤，因此和旧 Super Kanban 的“单卡切换”基准（未含备份/fsync，且数据结构不同）**不可直接比较**；这里只作为后续改动回退判断的基线。若未来修改导致 median/p95 明显超过本值，需在 PR/执行报告中说明。
