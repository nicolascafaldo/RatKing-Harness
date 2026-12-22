---
name: swarm-handoff
description: Context-budget handoff protocol for local GGUF swarm agents approaching compaction or turn limits — releases file claims and posts a structured continuation block on the board.
---
# RatKing Swarm Context Handoff

Local GGUF slots have finite context windows. When context pressure rises or you near your turn limit, hand off cleanly instead of rushing half-finished edits.

## When to Trigger
- Your worktree edit is at a clean boundary and remaining work would exceed your remaining turns or trigger heavy compaction.
- You discovered a dependency owned by another rat in the swarm.

## Required Steps
1. **Leave the worktree valid:** Finish or cleanly revert any half-written edit and run `get_diagnostics()` on touched files.
2. **Release claims:** Call `swarm_locks("clear")` (or release specific finished files) so another member can pick up cleanly.
3. **Post a compact handoff via `post_message()`:**
   - **Completed:** exact `file:line` edits and verified checks (`PASS`/`FAIL`)
   - **Key Discoveries:** 1–3 verified facts (persist durable ones via `swarm-memory` MCP if connected)
   - **Next Step:** exact remaining task and files, tagging the receiving `@peer` or `@coordinator`
