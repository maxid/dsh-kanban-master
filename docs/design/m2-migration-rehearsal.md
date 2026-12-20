# M2 迁移演练报告（INT-207）

- 日期：2026-12-20
- 环境：macOS arm64，Node v24.14.1，DSH 0.3.0-rc.4（真实宿主验证见 `m2-host-validation.md`）
- 命令：`npm run rehearsal`（即 `node scripts/migration-rehearsal.mjs`，全程使用临时 DSH home，结束后删除）
- 夹具：`tests/fixtures/legacy/super-kanban-state-v2.json` 与 `dsh-taskboard-ledger-v1.json`（全部合成）

## 实测结果

```json
{
  "home": "(temporary DSH home; removed after this run)",
  "dryRun": {
    "ok": true,
    "ms": 1.62,
    "counts": {
      "superKanban": 6,
      "dshTaskboard": 8,
      "unified": 14,
      "status": {
        "backlog": 2,
        "in_progress": 3,
        "in_review": 2,
        "done": 2,
        "archived": 2,
        "todo": 2,
        "canceled": 1
      },
      "priority": {
        "P2": 2,
        "P1": 7,
        "P0": 2,
        "P3": 3
      },
      "origin": {
        "manual": 7,
        "session": 4,
        "agent": 1,
        "external": 1,
        "periodic": 1
      }
    },
    "issues": 0,
    "dedupeCandidates": 0
  },
  "apply": {
    "ok": true,
    "applied": true,
    "ms": 15.47,
    "revision": 1,
    "tasks": 14,
    "targetBytes": 27892,
    "targetSha256": "1947787a87d94bc892be6d981413ab0df10ca037de939975265a71c949e6d0f9"
  },
  "fieldPresence": {
    "artifacts": 6,
    "history": 6,
    "checklist": 2,
    "comments": 14,
    "executions": 14,
    "evidence": 6,
    "subtasks": 6,
    "relations": 6,
    "sessions": 6
  },
  "topLevel": {
    "settingsNamespaces": [
      "superKanban",
      "taskboard"
    ],
    "projects": 1,
    "ideas": 1,
    "usageKeys": 2,
    "scanPresent": true,
    "legacyVersion": 2,
    "taskboardSchemaVersion": 1,
    "externalSync": true
  },
  "secondApply": {
    "ok": true,
    "alreadyApplied": true,
    "applied": false,
    "identicalBytes": true,
    "ms": 0.66
  },
  "rollback": {
    "ok": true,
    "ms": 1.25,
    "skRestored": true,
    "tbRestored": true,
    "targetRemoved": true,
    "auxUntouched": true,
    "auxUntouchedAfterApply": true
  },
  "templatesAssets": "not migrated by INT-202 (out of ledger scope; left unchanged)"
}
```

## 交叉验证

- dry-run：`ok=true`，无 issues、无 dedupeCandidates；统一任务 **14**（SK 6 + TB 8）。状态分布 backlog 2 / in_progress 3 / in_review 2 / done 2 / archived 2 / todo 2 / canceled 1；优先级 P0 2 / P1 7 / P2 2 / P3 3；origin manual 7 / session 4 / agent 1 / external 1 / periodic 1。与 INT-003 golden 一致（`tests/ledger-migration.test.mjs` 也逐字段 deepEqual）。
- apply：目标账本 `dsh-kanban-master.json` 27,892 bytes、revision 1、14 tasks；sha256 `194778…e6d0f9`。`settings` 保留 `superKanban` 与 `taskboard` 两个命名空间；projects 1、ideas 1、usage 2 keys、scan 存在、externalSync 存在；legacy.superKanbanVersion=2、taskboardSchemaVersion=1。
- 字段在场（包括空数组）：artifacts 6、history 6、checklist 2、comments 14、executions 14、evidence 6、subtasks 6、relations 6、sessions 6。golden 校验保证内容不丢失（如 checklist 2 张任务、evidence/subtasks 等）。
- 幂等：第二次 apply 返回 alreadyApplied=true、applied=false，目标字节完全一致，耗时 0.66ms。
- 回滚：耗时 1.25ms，`ok=true`；SK/TB 两个源文件 sha256 恢复到迁移前（hashes 相同）、新 target 被删除、manifest 置 rolled-back。
- 辅助文件：`dsh-taskboard-templates.json` 与 `dsh-taskboard-assets/rehearsal.bin` 在 apply 前后哈希不变。**它们不由 INT-202 迁移**（设计 §5.3 的辅助存储使然）；这是已知未覆盖项，后续模板/附件统一里程碑处理。
- 不支持的输入（版本不符、未知 TB 状态、跨源 ID 重复等）由 `tests/ledger-migration.test.mjs` 验证：`ok=false`、源文件不变、target 不产生。多条确定性演练均通过。
- 限制/问题：issues=0、dedupeCandidates=0；`fieldPresence` 的计数包含空数组字段。fixture 不含附件和模板的业务数据，所以本次只验证辅助文件不动。
