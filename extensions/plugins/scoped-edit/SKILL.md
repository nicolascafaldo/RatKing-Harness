---
name: scoped-edit
description: Make tight, surgical edits inside your RatKing worktree — claim target files with swarm_locks, cap edits at clean boundaries, and verify with get_diagnostics.
---
# Scoped Swarm Edit

Keep edits minimal, conflict-free, and well inside local GGUF context budgets.

## Execution Rules
1. **Claim before editing:** Call `swarm_locks("claim <path> <brief>")` before modifying a file so sibling rats don't collide with your patch.
2. **Scope tightly:** Use `patch_file` for exact minimal replacements instead of rewriting whole files. Avoid unrelated formatting churn.
3. **Clean boundaries (~35–40 lines per step):** Stop at a valid syntax/function boundary, run `get_diagnostics({ path })`, and release the claim with `swarm_locks("release <path>")` once done.
4. **Report concisely on the board:** Post `file:line`, what changed, and diagnostic status via `post_message()`.
