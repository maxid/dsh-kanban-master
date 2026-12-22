# M2 兼容回归差异（INT-207）

日期：2026-12-20。以下测试均在各自工作树当前分支运行。

| 代码库/版本 | 测试命令 | 结果 | 说明 |
| --- | --- | --- | --- |
| dsh-kanban-master（main `c1e1733` 之后，本次提交前） | `npm test` | **51/51 pass** | 新仓库全量（M0/M1 工具链不在此仓库）；新增 observation/rehearsal 脚本不影响测试数 |
| dsh-super-kanban（`feat/int-102-cross-links` @ b2e1669） | `npm test` | **1122/1122 pass** | 原 0.12.8 基线 1115/1115 + M1 新增 7 项（INT-101/102） |
| dsh-taskboard（`feat/int-102-cross-links` @ e6a6cbc） | `npm test` | **836 pass / 4 fail / 840**（67 文件，66 pass 1 fail） | 4 个失败都有既有基线：`tests/mirror-real-git.spec.ts` 的 worktree-status-unavailable 本机失败；无新增失败 |

## 差异清单

- **SK**：1115 → 1122（全部新增 M1 测试）；`npm run check` 与 `npm test` 均 exit 0（M1 当时实测）。
- **TB**：835 → 836 pass（新增 `tests/super-kanban-link.spec.ts` 1 项）；同一组 4 个 mirror-real-git 本机失败（基线 `docs/archive/design/legacy-baseline.md` 已记录），**无未解释的 P0/P1 回退**。
- **新仓库**：M0 13 → 20 (INT-201) → 26 (INT-203) → 31 (INT-202) → 40 (INT-204) → 46 (INT-205) → 51 (INT-206)。所有测试通过；无跳过用例。
- 未跑：SK/TB 的浏览器 suite（时间；M1 的 Chrome 工作流测试已单独通过，见 INT-102 记录）、既有 TS 类型检查已通过（TB `npm run typecheck`、SK build/check）。

## 未解释的问题

无已知 P0/P1 回退。未覆盖事项（在报告与复核中标注，不是新增回退）：
1. 真实宿主中由模型触发的 `taskboard_*` tool-call 尚未端到端验证（只验证了注册 + 单元契约）。
2. 迁移的模板/附件辅助存储不在本次范围（原文件未动）。
3. TB 本机 4 个 mirror-real-git 失败沿用既有机基线，Linux CI 为权威。
