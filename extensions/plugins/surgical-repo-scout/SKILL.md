---
name: surgical-repo-scout
description: Map relevant files, symbols, and call sites using repo_map and find_symbol in minimal tokens, then post the compact index to the swarm board so teammates don't duplicate scouting.
---
# Surgical Swarm Repo Scout

Map where things live once so every rat in the swarm can jump straight to the right lines.

## Workflow
1. **Structure map:** Call `repo_map({ path })` or `find_files({ pattern })` for a compact file/symbol overview.
2. **Symbol lookup:** Call `find_symbol({ name })` or `search_files({ query })` for exact `file:line` definitions and call sites.
3. **Bounded peek:** Read only the needed line window via `read_file({ path, start_line, end_line })`.
4. **Share the map:** Post a concise structured index to the board via `post_message()`:
   - **Relevant Files:** `path` — 1-line role
   - **Key Symbols:** `Symbol` at `path:line`
   - **Ownership Split:** suggested non-overlapping file boundaries for parallel peers
