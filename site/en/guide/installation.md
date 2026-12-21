# Install from source

This preview is not published to npm. You need Git, Node.js 24.9 or later and the DeepSeek Harness CLI (`>=0.3.0-rc.4 <0.4.0-0`). The example uses the `web` profile.

## Build and link

```bash
git clone https://github.com/maxid/dsh-kanban-master
cd dsh-kanban-master
npm ci
npm run build
dsh plugin --profile web add "link:$PWD"
```

Run the last command from the repository root. Replace `web` with the profile you actually use. Keep the directory in place: `link:` points directly to it.

## Verify installation

Restart the corresponding DSH host, refresh the page and open Task board (任务看板) in the sidebar. Once Board, Inbox and Projects are visible, [try your first task](./getting-started).

If the entry is missing, check that the profile and `DSH_HOME` used for installation match the running host and that `lib/index.js` exists. Rebuild and restart after updating the source. Old boards require a separate [migration](./migration).
