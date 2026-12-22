---
name: swarm-review
description: High-signal peer or verifier diff audit across RatKing swarm worktree branches using swarm_diff, read_file, and get_diagnostics — posts severity-ranked PASS/FAIL findings to the board.
---
# RatKing Swarm Diff Review

Audit changes across the active worktree or sibling swarm branches and report only verified, high-signal findings.

## Workflow
1. **Inspect all changes:** Run `swarm_diff("stat")` to see modified files across the active worktree and every `@member` branch, then inspect specific diffs with `swarm_diff("<member>")` or `read_file` around changed lines.
2. **Run objective checks:** Call `get_diagnostics()` and `swarm_check("auto")` to catch real compile, type, lint, or test failures first.
3. **Audit for real bugs only:** Check changed code for:
   - Syntax, type, missing import, or unresolved symbol errors
   - Logic bugs, race conditions, null/boundary errors, or broken edge cases
   - Security flaws (injection, path traversal, leaked secrets) or regressions against `AGENTS.md` / `SWARM.md`
   - Skip subjective style nits or unverified guesses.
4. **Post verdict to the board:** Call `post_message()` with:
   - **Verdict:** `PASS` or `FAIL`
   - **Blocking Findings:** `file:line` — concrete failure scenario and minimal fix
   - Tag the responsible `@worker-*` or `@coordinator` only if fixes are required.
