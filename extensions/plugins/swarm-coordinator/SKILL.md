---
name: swarm-coordinator
description: Playbook for leading a RatKing Coordinator Team or Peer Swarm — decomposing goals into non-overlapping worktree tasks, tracking claims, running verification, and merging branches cleanly.
---
# RatKing Swarm Coordinator Playbook

Coordinate a local GGUF swarm using RatKing's native board, worktrees, and verification tools.

## Workflow
1. **Scout once, share with everyone:** Call `repo_map` or `search_files` briefly to identify exact target files and module boundaries so workers don't duplicate discovery.
2. **Partition by file ownership:** Divide the goal into non-overlapping subtasks (different files or modules). If two workers need different domains, optionally create topic channels via `swarm_create_channel`.
3. **Dispatch crisp briefs:** Use `post_message` tagging each worker (`@worker-1`, `@worker-2`) with:
   - Exact files they own
   - Concrete acceptance criteria
   - Reminder to claim files via `swarm_locks("claim <path>")` and run `swarm_check` before reporting done
   - Need an extra specialist? Spawn one with `swarm_add_member({ name, brief, role })`.
4. **Track without churning tokens:** Use `swarm_status` and `read_board` to monitor completion. Call `swarm_wait` only when waiting on active workers.
5. **Verify before merge:** Once workers report completion, inspect diffs with `swarm_diff` and tag `@verifier` via `post_message` to audit correctness and run `swarm_check` / `get_diagnostics`.
6. **Merge & settle:** After verification passes, call `swarm_merge` to integrate all worktree branches into the primary workspace. Post the final unified summary **without** `@mentioning` teammates so the swarm settles cleanly.
