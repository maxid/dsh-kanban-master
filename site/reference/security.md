# 安全与数据边界

- HTTP API 全部 owner-only：没有 owner 会话返回 401/403，测试覆盖。
- 旧前缀只读兼容，不提供写或绕过通道。
- UI 只请求同源 `/kanban-master/api/state` 与 `/command`；Chrome 测试断言没有外部请求。
- 观察扫描和 checkpoint/handoff 对 `sk-…`/Bearer/password 等做脱敏。
- AI 调用可关闭；无 key 或失败时回退本地规则。
- 完整依赖许可证审计、真实宿主中断恢复仍未完成。

详见仓库 `docs/M4-RELEASE-READINESS.md`。
