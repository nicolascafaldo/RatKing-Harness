---
name: swarm-git
description: Git worktree and branch integration protocol for RatKing swarms — inspect cross-branch diffs, keep worktree commits clean, and coordinate safe swarm_merge without force-pushing.
---
# RatKing Swarm Git & Worktree Protocol

Manage isolated `.swarm/worktrees/` branches cleanly across parallel swarm agents.

## Rules
1. **Never edit outside your worktree or force-push remotes.** Each worker/peer edits on its dedicated `swarm/<swarmId>/<member>` branch.
2. **Check sibling diffs before editing shared modules:** Run `swarm_diff("stat")` and `swarm_locks("list")` to avoid merge conflicts.
3. **Keep changes clean:** Never stage `.env*`, secrets, build outputs, or unrelated formatting churn. Verify with `git status --short` and `swarm_check("auto")`.
4. **Safe integration:** When all workers report done and `@verifier` signs off, the coordinator or lead peer calls `swarm_merge()` to auto-commit pending worktree edits and `--no-ff` merge each branch into the primary workspace.
5. **Conflict handling:** If `swarm_merge()` reports a conflicting branch, inspect the branch diff via `swarm_diff("<member>")`, reconcile carefully in a clean pass, and re-verify with `swarm_check("auto")`.
