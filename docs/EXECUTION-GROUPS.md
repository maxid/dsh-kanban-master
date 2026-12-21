# 执行组（INT-314）

## 确认范围

在看板选择工作区，点「串行执行」或「并行执行」先预览。列表按前置任务优先排列，范围是整个工作区，而非当前搜索结果。仅纳入可执行的待办；排除定时、阻塞、待人工、已认领、正在执行或重试、已由另一执行组保留的任务。不满足依赖且无法一起执行的任务也会排除。

`group.preview {workspaceId}` 返回候选。`group.create {title,workspaceId,policy,run:true,confirmed:[{id,version}]}` 在写入时重新核对顺序和版本；有变化就拒绝并要求重新预览。未传 `run:true` 的命令和旧版执行组都只是规划，不会派发。

确认后不追加新卡。待派发任务的提示词、权限、执行配置、清单或依赖等有变化时，需取消该组再重新核对；临时阻塞再解除不会改变原任务内容。

## 运行与恢复

- `group-runner.ts` 在宿主对账后订阅台账变化。`execution-group.ts` 负责规划，`ExecutionEngine` 负责入队、实际执行、租约与重试。
- 串行组默认等前一张卡到「待验收」才派发下一张；严格模式等到人工完成。并行组默认最多 2 张，全局默认 3 张。未隔离任务同一工作区最多 1 张；要求 worktree 的组内任务准备失败就停止，不会降级到原目录并发写入。跨组按轮次分配空位。
- 「维护」显示当前进度及阻塞原因。`group.update {id,patch:{paused:true|false}}` 暂停或继续，`group.cancel {id}` 取消后续调度。已开始的会话需在任务详情单独停止。自动重试到期时若组已暂停或取消，需要手动重试。
- 失败、中断或停止会阻止后续派发；成功重试后继续检查依赖。所有任务达标后封组，后续退回不会重开旧组。
- 普通重启继续已确认且未结束的组；导入或备份恢复则暂停组并中断旧执行记录。合并导入不能改写仍在组内的任务。

回归测试：`tests/execution-group.test.mjs`、`tests/group-commands.test.mjs`、`tests/group-runner.test.mjs`、`tests/transfer.test.mjs` 和 `tests/ui-browser.test.mjs`。
