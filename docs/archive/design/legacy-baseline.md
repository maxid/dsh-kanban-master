# 旧项目回归基线与隔离宿主启动方式（INT-003）

- 记录日期：2026-12-20
- DSH：0.3.0-rc.4（macOS 桌面版，内置 Node 24.22.3）
- 本机 `node --version`：v24.14.1
- 所有命令从各自 repo 根目录执行；测试均为合成数据/临时目录。

## Super Kanban（maxid/dsh-super-kanban）

- 版本：0.12.8 @ `643d7c9`（含 DSH 0.3.0-rc.4 适配；上游 PR #31 待合）
- Node：v24.14.1（本机命令行 Node）

| 命令 | 观测结果 |
| --- | --- |
| `npm test` | `tests 1115 / pass 1115 / fail 0 / skipped 0` |
| `npm run check` | exit 0（client/validate/privacy/docs/version；当次 1115 项测试全过） |
| `KANBAN_CHROMIUM_CHANNEL=chrome npm test --prefix tests/browser` | exit 0；56 条 `Passed ...` 工作流 |
| `npm pack --dry-run --ignore-scripts --json \| node scripts/check-package.mjs` | 55 files 通过 |

真实宿主方式：隔离 `DSH_HOME=/tmp/dsh-sk-home`，`DSH_PROFILE=web ./install.sh -y`
（把源 checkout 以 `link:` 加入 profile 并加入 `dsh.profile.bundles`），随后
`DSH_HOME=/tmp/dsh-sk-home ELECTRON_RUN_AS_NODE=1 "$DSH_NODE_EXECUTABLE" "$DSH_INSTALL_DIR/lib/bin.js" web --host 127.0.0.1 --port 56790 --no-open`
启动，用日志中的 token URL 认证。此前实测：加载插件、`GET /super-kanban/api/state` 200、自动扫描 3 条会话、新建任务、打开详情、Chrome 打开看板；无 console error。

## dsh-taskboard（maxid/dsh-taskboard）

- 版本：0.10.6 @ `92acb31`（dev）
- 本机 Node：v24.14.1

| 步骤 | 观测结果 |
| --- | --- |
| `npm ci` | exit 0 |
| `npm run build` | exit 0 |
| `npm test`（构建后） | `Test Files 1 failed / 65 passed (66)`；`Tests 4 failed / 835 passed (839)` |
| `npm test`（未构建直接跑） | 10 failed / 829 passed；`client-wrap` 因缺 `lib/client.js` 等 —— 先 `npm run build` 再跑即可减少 |

构建后的 4 个失败均在 `tests/mirror-real-git.spec.ts`（真实 git 的 worktree status 读取失败：
`worktree-status-unavailable`）；属于本机环境下的**既有基线**问题，与本整合仓库的改动无关。
Linux CI 的权威基线以该 repo 的 workflow 为准。

真实宿主方式：在该桌面 profile 通过 DSH 插件管理安装/启用（`dsh-taskboard@0.10.6`），
`plugin_manager` 的结果为 enabled；其账本位于 `~/.dsh/dsh-taskboard.json`，只读统计。
它不要求额外的插件 runner；本次未改它的数据。

## 隔离 DSH 启动方式（本仓库骨架实测）

```bash
export DSH_HOME=/tmp/dsh-km-home
# 1) 首次运行让 DSH 创建 profile（只读取 --help 也会建立 web profile）
ELECTRON_RUN_AS_NODE=1 "$DSH_NODE_EXECUTABLE" "$DSH_INSTALL_DIR/lib/bin.js" web --help
# 2) 在 $DSH_HOME/profiles/web/package.json 的 dependencies 写 "dsh-kanban-master": "link:<repo>"，
#    并把 dsh-kanban-master 加入 dsh.profile.bundles；再建 node_modules 软链接
# 3) 启动
ELECTRON_RUN_AS_NODE=1 "$DSH_NODE_EXECUTABLE" "$DSH_INSTALL_DIR/lib/bin.js" \
  web --host 127.0.0.1 --port 56791 --no-open
```

实测日志：`[dsh-kanban-master] loaded (M0 scaffold)`（随后停止实例；不占端口）。

## 本整合仓库（dsh-kanban-master）

- `npm ci` → `npm run build` → `npm test`：当前 13/13 通过（3 个测试文件：scaffold / task-v3 / migration-fixtures）
- 干净克隆（`/tmp/km-clean-clone`）同命令通过；GitHub Actions CI 记录见仓库 Actions。
- 合成夹具与 golden：`tests/fixtures/legacy/*`（6 张 SK 任务 / 8 张 TB 任务）→
  `tests/fixtures/golden/task-v3-migrated.json`（14 张 Task v3）；
  `node scripts/migrate-dry-run.mjs` 输出 counts，`writes: 0`。
