---
name: swarm-memory
description: Maintain SWARM.md, AGENTS.md, and the local swarm-memory MCP store so every future RatKing swarm inherits verified build commands, module boundaries, and project conventions.
---
# RatKing Swarm Memory & SWARM.md

Keep persistent swarm instructions crisp, accurate, and token-efficient.

## Where Durable Knowledge Lives
1. **`SWARM.md` (workspace root):** Automatically injected into every RatKing swarm agent. Store the exact build/lint/test commands, module ownership boundaries, and critical invariants in <60 lines.
2. **`AGENTS.md`:** Repo architecture and coding conventions. Audit for stale paths, contradictions, or secrets.
3. **`swarm-memory` MCP (`.swarm/memory.json`):** Connect via `manage_mcp({ action: "connect", server: "swarm-memory" })` to save and query cross-swarm facts (`save_fact`, `query_facts`, `list_facts`).

## Editing Rules
- Keep entries to one verified fact per bullet — no session transcripts or fluff.
- Verify every path and command against the actual workspace before saving.
- Never store credentials, tokens, or personal paths.
