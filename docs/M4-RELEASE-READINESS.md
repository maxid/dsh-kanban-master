# M4 发布就绪报告（INT-404，部分）

日期 2026-12-20。**结论：未达到“可发布”标准。** 自动化测试/基准/安全审计通过若干项，但多张 M3/M4 卡仍有未完成 DoD，产品不可宣称完成或生产可用。下一步需用户确认是否接受已知缺口，或继续补齐；发版（INT-405）未经用户明确同意不执行。

## 1. 全量回归

环境：Darwin arm64，Node v24.14.1。

| 命令 | 结果 |
| --- | --- |
| `npm run check`（build + test） | 退出 0；**tests 106 / pass 106 / fail 0 / skipped 0** |
| 其中 `tests/ui-browser.test.mjs` Chrome 工作流 | 4 个用例通过（真实 Chrome channel） |
| `cd site && npm run build` | VitePress build 成功（~1.67s，无 dead link） |
| `npm run rehearsal` | dry-run/apply/幂等/rollback 成功 |
| `npm pack --dry-run --json` | 116 files，无 site/ |

**CI**：`.github/workflows/ci.yml` 存在；本轮只做本地 `npm run check`，未触发 GitHub Actions（无远端 CI 运行链接证据）。

**真实 DSH 宿主**：本轮未重跑真实宿主集成闭环（既有 M2 验证记录见 `docs/design/m2-host-validation.md`，不覆盖 M3 新命令/UI）。**因此不能勾“全量测试与 CI 通过，无未解释 P0/P1”。**

### 仍未解决的 P0/P1 类缺口（公布而非隐瞒）

1. **真实 ExecutionBackend/DSH agent 未接 `ExecutionEngine` / `index.ts`**：run/stop/续跑、真实完整验收闭环无法在宿主成立（INT-301/308/311 遗留）。
2. **RunSupervisor lease、retry-policy、checkpoint、execution-group 都独立于 Engine 派发**：正常执行不会自动写 lease/nextRetryAt 或应用策略；INT-311~315 仅纯模块/规划层。
3. **真实宿主中断恢复演练、真实故障注入未做**（INT-315 清单 4 未勾）；可靠性指标来自 fixture。
4. **INT-309 审批（倒计时/hold）、灵感便签、快聊、续做草稿、悬浮看板完整形态未迁入**。
5. **INT-310 i18n 切换/文案检查、深色 a11y 自动检查、统一设置 UI 未完成**；只有 settings 后端。
6. **INT-314 执行组未接 UI/API/Engine，队列公平未做**。
7. **INT-402 模板/二进制图片附件/健康诊断/设置导入导出/UI 命令未做**；CSV 仅导出。
8. **INT-401 外部同步（Jira/禅道/TAPD）未开始**；**INT-405 发版未获用户同意未做**；**DOC-02~05 未做**。
9. **INT-403 清单 2（真实旧插件卸载后新数据完整）未验证**。
10. **INT-308 清单 4（真实宿主建卡→执行→报告→验收）未验证**。

## 2. 性能基准（1,000 任务）

命令：`npm run bench:ledger`；脚本 `scripts/bench-ledger.mjs`；具体结果（本轮）：

```json
{ "tasks":1000, "ledgerBytes":561367, "loadMs":3.72, "mutations":40,
  "totalMs":903.48, "medianMs":22.04, "p95Ms":24.02, "maxMs":30.97, "node":"v24.14.1" }
```

说明：1,000 任务 Load 3.72ms，40 次单任务变更总 903ms，中位 22.04ms、p95 24.02ms、max 30.97ms（temp LedgerStore，本机单次测量，未做多轮统计）。

## 3. 安全 / 许可证审查

- `npm audit --omit=dev --json`：vulnerabilities `{}`（0）；prod 1 / dev 15 / optional 0 / peer ...（2026-12-20 本地 npm registry 查询）。这只说明已知 advisory 无命中，不代表无漏洞。
- owner-only：`tests/owner-auth.test.mjs` 4 项、`tests/task-center-api.test.mjs` 6 项（无 cookie/非 owner 401/403；旧前缀只读 405）。
- 凭据遮盖：`tests/observation.test.mjs`、`tests/checkpoint.test.mjs` 覆盖 token/sk-/Bearer/password 的 redaction 断言；AI 调用在无 key/失败时回退本地规则。
- 数据外发：UI Chrome 测试断言请求同源；无新外发。AI 数据范围测试见 observation（本地规则回退）。
- 许可证文件：`LICENSE`(MIT)、`NOTICE`、`THIRD_PARTY_NOTICES.md`、`LICENSES/` 存在；**未做完整逐依赖许可证合规审核**（本轮 `npm audit` 不是许可证扫描）。
- 工作树在本轮执行前为 clean；`npm test` 通过。

## 4. 发布说明（草稿）

见 [RELEASE-NOTES-0.1.0.md](./RELEASE-NOTES-0.1.0.md)。版本、tag、npm 发布、GitHub Release 均未做（需用户明确同意，INT-405）。
版本号 package.json 为 0.1.0；CHANGELOG 已列 INT-001~315/DOC-01 等。
**这不是可发布的正式说明：还缺少外部同步/模板附件/真实宿主验证等相关章节的完成项。**
