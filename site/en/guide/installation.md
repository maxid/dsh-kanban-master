# Install Kanban Master

Kanban Master requires DeepSeek Harness `^0.3.0-rc.4 || ^0.4.0-rc.1` (verified through `0.4.0-rc.2`). Choose one installation method.

## Install from GitHub (recommended)

In DSH, open **Plugins** (插件), click **+ Add plugin** (添加插件) in the top right and paste this address:

```text
github:maxid/dsh-kanban-master
```

Check the source and install location, then click **Install**. Under **Installed**, make sure Kanban Master is enabled. No manual clone or build is needed.

## Install from source (local development)

To change the plugin or test local edits, use Git, Node.js 22.19 or later and the `dsh` CLI. The example uses the `web` profile.

```bash
git clone https://github.com/maxid/dsh-kanban-master
cd dsh-kanban-master
npm ci
npm run build
dsh plugin --profile web add "link:$PWD"
```

Run the last command from the repository root. Replace `web` with the profile you actually use. Keep the directory in place: `link:` points directly to it. Rebuild and restart the host after changing the source.

## Verify installation

Refresh DSH and open Task board (任务看板) in the sidebar. Once Board, Inbox and Projects are visible, [try your first task](./getting-started) or [import a Kanban Master export](./transfer).

If the entry is missing, check that the plugin is enabled in the active profile and restart the host. For a local link, also check the profile name, `DSH_HOME` and the presence of `lib/index.js`.
