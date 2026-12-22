# Using Kanban Master

Turn a request from a DeepSeek Harness session into a task, send it to an agent, and review the results on the same card. Start with an empty board or bring your existing tasks.

## Choose a starting point

- **Recommended flow**: first [confirm a workspace and finish requirements and design](./workflow), let an agent use the `kanban_*` tools to generate tasks and acceptance criteria, then run them serially or in parallel and review each result.
- **New to the plugin?** In DSH, open Plugins → Add plugin and enter `github:maxid/dsh-kanban-master` to [install the plugin](./installation). Then [try a read-only task](./getting-started).
- **Already using DSH?** Open Projects, scan one workspace and review the backlog. Learn [what a scan changes](./concepts).
- **Already have Kanban Master data?** [Import a JSON file](./transfer) or [restore a local backup](./backups).

## Daily review

Open Inbox to see what needs your attention. Trace the last run in Timeline and inspect files and reports in Outputs. The [product tour](./screenshots) shows all nine views.

For batches, check prerequisites in Hierarchy, then [preview a serial or parallel run](./execution). The preview covers the selected workspace, even when a search hides some cards.
