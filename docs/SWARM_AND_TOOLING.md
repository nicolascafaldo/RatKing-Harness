# Swarm Workspace, Checkpoints & Tooling Guide

RatKing is built around a **swarm-first workspace** where any local GGUF model can coordinate parallel coding workers across isolated git branches, backed by shadow checkpoints, swarm-native MCP servers, slash plugins, and deterministic lifecycle hooks.

---

## 1. Multi-Agent Swarm & Git Worktrees

When you launch a swarm from the main **Workspace** view:

1. **Isolated Worktrees**: Each worker receives its own git worktree inside `.swarm/<run-id>/<worker>/` branched from your current workspace state (including uncommitted tracked edits). `.swarm` is automatically added to `.git/info/exclude` so it never pollutes `git status`.
2. **GPU Slot Semaphore**: `server/swarmManager.ts` schedules concurrent worker LLM requests against your model's `-np` parallel slot limit so workers maximize throughput without overflowing KV cache.
3. **Traceable Merging**: When workers finish, RatKing auto-commits each worker's changes and merges clean branches back into your primary workspace using `--no-ff` merge commits. If a merge conflict occurs, RatKing reports the conflicting files cleanly without leaving a broken merge in progress.
4. **Safe Cleanup**: Merged or empty worktree branches can be pruned automatically, while branches containing unmerged edits are preserved until you review or discard them.

---

## 2. Shadow Git Checkpoints & Instant Rewind

Before every user prompt, `server/checkpointService.ts` writes a snapshot of your workspace tree using a temporary `GIT_INDEX_FILE` inside `.llamad/`.

- **Zero Git Side Effects**: Never modifies your real `.git/index`, `HEAD`, branches, or `git stash`.
- **Two Rewind Modes**: Click **Rewind** on any prior turn to restore either:
  - **Chat + Files** — Restores both the conversation history and your workspace files to the exact pre-turn tree snapshot.
  - **Chat Only** — Truncates the conversation back to that turn while keeping your current edits intact.

---

## 3. Swarm-Native Tooling, MCP Servers & Plugins

All extensions live inside `extensions/` and are managed from **Settings → Swarm Tooling & Extensions** as well as `llamero.jsonc` at the repository root:

| Extension Type | Location | Purpose |
| --- | --- | --- |
| **MCP Servers** | `extensions/mcps/<name>/` | Local stdio or Streamable HTTP MCP servers registered in `llamero.jsonc` (e.g., swarm coordination, repository inspection, documentation lookup). |
| **Custom Tools** | `extensions/tools/<name>.{sh,py,mjs,json}` | Executable scripts exposed as callable tools to both single agents and swarm workers. |
| **Slash Plugins (Skills)** | `extensions/plugins/<name>/SKILL.md` | Reusable prompt playbooks invoked with `/<plugin-name>` (must be a folder containing `SKILL.md`). |
| **Personas** | `.llamad/personas/` | Switchable system prompt profiles tailored for architecture, debugging, code review, or swarm leadership. |

---

## 4. Declarative Lifecycle Hooks (`llamero.jsonc`)

You can enforce deterministic guardrails around tool execution by adding shell hooks in `llamero.jsonc` (or via **Settings → Policies & Rules**):

- **`PreToolUse`**: Runs before a tool executes. Exiting with code **`2`** blocks the tool call and feeds stderr back to the model as the denial reason.
- **`PostToolUse`**: Runs after tool completion (ideal for formatters, linters, or audit trails).
- **`SessionStart`** / **`TurnComplete`**: Runs at session initialization or turn completion.

```jsonc
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "run_command*",
        "command": "node scripts/check-safe-cmd.mjs"
      }
    ]
  }
}
```

---

## 5. Code Intelligence & Post-Edit Checks

Built-in workspace tools help local models navigate large repositories with fewer tokens:

- `repo_map` — Mtime-cached symbol outline across TypeScript, JavaScript, Python, Rust, and Go.
- `find_symbol` — Fast definition + reference search.
- `get_diagnostics` — Runs project-native type/lint checks (`tsc`, `ruff`, `cargo check`, `go vet`).
- **Instant Post-Edit Syntax Check** — Automatically validates syntax (`esbuild`, `node --check`, `py_compile`, JSON) right after `write_file` or `patch_file` so syntax errors are caught on the very next turn.
