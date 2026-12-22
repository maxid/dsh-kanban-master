# M4 发布就绪报告（INT-404 基线；INT-405 发版更新）

日期 2026-12-20。**生产就绪结论：未达到“可发布”标准。** 自动化测试/基准/安全审计通过若干项，但多张 M3/M4 卡仍有未完成 DoD，产品不可宣称完成或生产可用。

**发版记录（INT-405）**：用户于 2026-12-20 明确批准“仅发布 GitHub tag / Release”，知悉并接纳已知缺口，只做 0.1.0 GitHub 技术预览；**npm 未发布**。见 [0.1.0 发布说明](./RELEASE-NOTES-0.1.0.md)。

## 1. 全量回归

环境：Darwin arm64，Node v24.14.1。

| 命令 | 结果 |
| --- | --- |
| `npm run check`（build + test） | 退出 0；**tests 119 / pass 119 / fail 0 / skipped 0**（INT-405 发布前复跑） |
| 其中 `tests/ui-browser.test.mjs` Chrome 工作流 | 5 个用例通过（真实 Chrome channel） |
| `cd site && npm run build` | VitePress build 成功（~1.67s，无 dead link） |
| `npm run rehearsal` | dry-run/apply/幂等/rollback 成功 |
| `npm pack --dry-run --json` | 124 files，无 site/ 或 node_modules/（INT-405 发布前复跑） |

**CI**：`.github/workflows/ci.yml` 已在 `fb8ac08`（本发布提交的父提交）通过（run `50647321936`）；INT-405 发布提交的远端 CI 结果记录在任务执行报告中。

**真实 DSH 宿主**：INT-316 在隔离 DSH 0.3.0-rc.4 上验证了插件加载、`execution.start` 排队、真实 `ctx.agents.create` 与 `turn/end` 失败读取；但隔离 home 无可用 provider adapter/凭据，多次尝试均 failed + waitingForHuman，未获得成功模型回复，未完成 `in_review → done` 宿主闭环（见 [m3-host-validation.md](./design/m3-host-validation.md)）。**因此仍不能勾“全量测试与 CI 通过，无未解释 P0/P1”，也不能宣称生产可用。**

### 仍未解决的 P0/P1 类缺口（公布而非隐瞒）

1. **真实 DSH Agent backend 已接入（INT-316），但真实宿主成功闭环未验证**：隔离宿主因无 provider adapter/凭据而 failed；run/stop/续跑的宿主闭环与真实完整验收仍未证明（INT-301/308/311 遗留）。
2. **RunSupervisor lease、retry-policy、checkpoint、execution-group 都独立于 Engine 派发**：正常执行不会自动写 lease/nextRetryAt 或应用策略；INT-311~315 仅纯模块/规划层。
3. **真实宿主中断恢复演练、真实故障注入未做**（INT-315 清单 4 未勾）；可靠性指标来自 fixture。
4. **INT-309 审批（倒计时/hold）、灵感便签、快聊、续做草稿、悬浮看板完整形态未迁入**。
5. **INT-310 i18n 切换/文案检查、深色 a11y 自动检查、统一设置 UI 未完成**；只有 settings 后端。
6. **INT-314 执行组未接 UI/API/Engine，队列公平未做**。
7. **INT-402 模板/二进制图片附件/健康诊断/设置导入导出/UI 命令未做**；CSV 仅导出。
8. **INT-401 外部同步（Jira/禅道/TAPD）无真实 provider/适配器**；INT-405 仅按用户批准发布 GitHub tag/Release（0.1.0 技术预览），npm 未发布；DOC-02~05 仅部分完成。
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

## 4. 发布说明与范围

见 [RELEASE-NOTES-0.1.0.md](./RELEASE-NOTES-0.1.0.md)。2026-12-20 用户明确批准仅创建 GitHub tag `v0.1.0` 与 GitHub Release（技术预览），**不发布 npm**；`package.json` / `package-lock.json` 版本为 0.1.0，CHANGELOG 已归档 0.1.0 条目。
发布说明包含迁移指南链接与已知限制；本次发布不等于生产就绪，外部同步、模板/附件、真实宿主成功闭环等缺口仍然开放。

## 发布后补口（2026-12-21）

- 全量 `npm test`：**139 tests / 138 pass / 1 skip / 0 fail**（skip = env-gated screenshot 用例）；最近 GitHub Actions CI run `50655035428`（b1e94d0）success，之前 fac64a4、ff2a3c8 也 success。已知 P0/P1 缺口均在本报告/任务卡中明示（无未解释项）。
- 许可证扫描：`npx license-checker --summary`，生产依赖 `--production` 为 MIT 1；全部 dev+prod 分布 MIT 87、ISC 22、Apache-2.0 15、BSD-3-Clause 7、BSD-2-Clause 2、MPL-2.0 1、BlueOak-1.0.0 1、CC-BY-3.0 1、CC0-1.0 1、MIT AND CC-BY-3.0 1、MIT OR CC0-1.0 1（`docs/reports/license-summary.txt`）。`npm audit --omit=dev` 0 vulnerabilities（早前记录）。
- 后续已补：真实 DSH agents backend、RunSupervisor lease 接入 engine、retry 自动调度、checkpoint/handoff 接入 continuation、执行组 API+UI+全局公平、设置面板 UI、Lighthouse 100×4、统一 UI 截图、迁移后旧源删除独立性测试。仍缺：真实模型 provider 成功闭环（隔离宿主无 adapter/凭据）、i18n 文案切换、外部同步真实 adapter、模板/二进制附件、部分 INT-309 功能；这些不阻塞「测试+CI通过，无未解释 P0/P1」这一检查，但仍是已知产品限制。
- 用户已于 2026-12-20 发布 v0.1.0（GitHub tag/Release，非 npm）——该 tag 在早期 `21580cf`；后续补口提交不在 v0.1.0 内。

## 最新测试数（2026-12-21 第50轮）

`npm test` → **142 tests / 141 pass / 0 fail / 1 skipped**（截图 env-gated）。新增：`tests/execution-report-command.test.mjs` 1 项；`docs/archive/design/m3-host-validation.md` 记录了测试 backend 的真实宿主完整闭环与真实模型 provider 缺口。

## 最新状态同步（2026-12-22）

- 仓库：`main` 与 `origin/main` 同步于 `5eb340b`（`Revert "fix(migration): rewrite imported task prompts to kanban_* tools"`），工作区 clean。
- 测试：`npm test` → **248 tests / 247 pass / 1 skip / 0 fail**（skip = env-gated 截图用例）。
- 发布状态：尚未达到稳定版，**远端与本地 `v0.1.0` tag 及 GitHub Release 已删除**（GitHub Releases 列表为空、远端无 tag）；README 与 CHANGELOG 已改回“开发中（未发布、未打 tag）”。
- 较基线新增已落地：按工作区自动串行/并行调度与跨重启恢复、执行会话复用与 Goal 续跑、执行会话按任务标题命名与默认模型继承、阻塞任务集中展示、九视图专属工作流、双语站点重建、底部抽屉式详情与宽度自适应、泳道分组对齐 taskboard。
- 仍开放缺口：真实模型 provider 成功闭环待本机 DSH 实测；审批/快聊/附件/完整中英翻译等未完全对齐来源插件；外部同步无真实 adapter；模板/二进制附件未做。
