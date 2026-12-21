# Architecture

Board, Schedule and Timeline can all show the same card. They share a ledger at `$DSH_HOME/dsh-kanban-master.json`, so switching views does not copy tasks.

<img src="/architecture.svg" alt="From DSH sessions to the local ledger, agent runs and human review" width="1200" height="520">

## Writes and updates

The scanner extracts tasks and evidence from sessions. The board uses [HTTP commands](./reference/api), while sessions use [`kanban_` tools](./reference/tools). `LedgerStore` serializes writes and checks task versions for conflicts. Clients refresh on server-sent events.

## Dispatch and review

The scheduler checks run times. Groups check confirmed tasks, dependencies and available capacity. `ExecutionEngine` queues runs, starts host sessions and tracks attempts and retries. Results and reports return to the card. Only [human acceptance](./guide/execution) moves it to Done.
