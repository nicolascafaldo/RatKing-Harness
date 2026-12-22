---
name: scoped-test-runner
description: Run fast, fail-fast targeted checks with swarm_check and get_diagnostics without flooding local GGUF context windows with raw logs.
---
# Scoped Swarm Test & Build Runner

Verify worktree edits fast and return only actionable failure diagnostics to the swarm board.

## Execution Rules
1. **Start with fast static checks:** Call `get_diagnostics()` first to catch type/syntax errors in seconds.
2. **Run targeted fail-fast checks:** Call `swarm_check("<targeted test or lint command>")` (or `swarm_check("auto")`) — it automatically caps verbose output and extracts only the first failing lines.
3. **Report compactly via `post_message()`:**
   - **Command:** exact check run
   - **Status:** `PASS` or `FAIL (exit N)`
   - **First Failure:** `file:line` and concise root cause (omit passing noise)
