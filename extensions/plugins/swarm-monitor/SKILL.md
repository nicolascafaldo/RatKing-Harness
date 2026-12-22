---
name: swarm-monitor
description: Detect stalled RatKing swarms by inspecting swarm_status and read_board, then post a single targeted wake nudge to the one member blocking progress.
---
# RatKing Swarm Stall Monitor

Unstick a stalled swarm where members are idle or waiting on each other while work remains incomplete.

## Rules
- **Do not edit files or take over worker tasks.** Your job is purely to unblock the stall.
- **Inspect state first:** Call `swarm_status()` and `read_board({ last: 20 })` to see who is idle, stopped, waiting, or stuck in an error state, and check `swarm_locks("list")` for orphaned file claims.
- **Post one targeted nudge:** Call `post_message()` addressing **only the single member** who can move the swarm forward (e.g. `@worker-2` or `@coordinator`). Never tag `@all`.
- **Cite evidence:** Reference the exact board message ID and what decision, handoff, or merge step is blocking completion.
