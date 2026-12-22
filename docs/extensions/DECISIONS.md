# Decisions — what each SAMPLE plugin becomes

Personal-first, publishable later. Original implementation language is kept
where the original engine is real (Python security/hookify cores, Node
reporting); prompt-only material becomes native OpenCode skills/agents/commands.
Target names are generic (no vendor branding); source directory names are kept
in the first column only for traceability. Modes per `MODES.md`:
**A**ssurance, **C**leanroom, **U**tilities, **G**eneral.

Shape key: **CLI+MCP** = standalone CLI core with thin MCP wrapper ·
**Skill/Agent/Command** = native OpenCode markdown definitions ·
**Plugin** = native OpenCode plugin (hooks/tools) · **Config** = config
reference only · **Ref** = reference/template material.

## Priority 1 — build first

| Source | Target (generic) | Shape | Lang | Mode | Notes |
|---|---|---|---|---|---|
| `reporting/session-report` | `session-report` | CLI+MCP + skill | Node | G | Pilot. Data source: `opencode stats --json` (verified: sessions, subagents, tokens incl. cache, per-model/tool). |
| `reporting/receipts` | `receipts` | CLI+MCP + skill | Node | G | Same engine, receipts rendering. No inferred $ figures; share-of-use % only. |
| `security/security-guidance` | `code-safety-scan` | CLI + skill, plugin hook later | Python (kept) | A | Pattern engine over diffs/files → JSON findings. Extract core; live edit/stop warnings become a plugin only after CLI works. |
| `domain-skills/cwc-makers` | `device-onboarding` | CLI + skill | Python (kept) | C (flash) / A (detect, hash, readback) | Real flashing playbook (detect → fetch → flash → verify). Generalise device profiles; car/ECU flashing is a new profile under Cleanroom rules, never an auto-extension of M5Stack steps. |
| `claude-configuration/hookify` | `guardrails` | Plugin + CLI core | Python core (kept), TS hook adapter | A | Must interpose on tool calls → plugin-first; rule engine stays Python behind the adapter. |

## Priority 2 — build next

| Source | Target (generic) | Shape | Lang | Mode | Notes |
|---|---|---|---|---|---|
| `security/claude-security` | `security-audit` | CLI+MCP (extracted pieces) + agents | Python (kept) | A | 137 scripts: do not port wholesale. Extract inventory, attack-surface scan, report rendering, verdict logic as CLI/MCP tools; multi-agent orchestration becomes OpenCode subagents. Sandbox/cloud-runner parts deferred. |
| `code-development/code-modernization` | `code-modernization` | CLI+MCP + agents/commands | Python + TS (kept) | A then U | Assessment/reporting scripts are the engine (Assurance); transformation phases are Utilities. Big — after pilot pattern is proven. |
| `claude-configuration/claude-code-setup` | `agent-setup` | Skill | Markdown | G | Rewrite recommendations in OpenCode terms (agents, hooks, MCP, skills). |
| `claude-md-management` | `project-memory` | Skill + command (+ optional linter CLI) | Markdown (+ Python if linter built) | U | AGENTS.md/project-memory hygiene; git-adjacent. |
| `code-development/commit-commands` | `git-commands` | Commands | Markdown | U | Cheap, immediate. push/PR steps gated per Utilities rules. |
| `domain-skills/claude-for-manufacturing` | `manufacturing` + `cad-onshape` connector | Skills (kept) + Python computes (kept) + new Onshape MCP/CLI connector | Markdown, Python | U (CAD/cloud), A (plant safety reviews) | Source CAD skills are Fusion-based; Onshape appears only as a vendor MCP (FeatureScript, unused). Onshape support is therefore *new* connector work (vendor MCP config + API CLI), not a port. Deterministic computes (`pulse_compute`, consolidation) worth extracting as MCP tools. |
| `mcp-and-plugin-development/mcp-tunnels` | `private-mcp-tunnel` | CLI + skill/command | Shell/Python (new, thin) | U | Docker/cloudflared tunnel setup as deterministic CLI; secret handling per Assurance review. Relevant to Cloud Run-hosted MCPs. |
| `mcp-and-plugin-development/plugin-dev` | `opencode-plugin-development` | Skills + validator CLI | Markdown, shell (kept/ported) | G | Rewrite for OpenCode plugin API. |
| `mcp-and-plugin-development/skill-creator` | `skill-development` | Skill + CLI | Python (kept) | G | Package/validate/report scripts are a real mini-engine; keep. |
| `mcp-and-plugin-development/mcp-server-dev` | `mcp-development` | Skill | Markdown | G | Rewrite for OpenCode MCP config (local/remote, Code Mode). |
| `review-tools/code-review` | `code-review` | Command + agents | Markdown | A | Prompt-only. Optional later: deterministic PR diff fetch via `gh` as a small Utilities tool. |
| `review-tools/pr-review-toolkit` | `pr-review` | Subagents + command | Markdown | A, U for posting | Reviewers are agents; posting comments is a Utilities action needing confirmation. |
| `code-development/feature-dev` | `feature-development` | Command + agents | Markdown | G | Prompt-only workflow port. |
| `code-development/code-simplifier` | `code-simplifier` | Subagent | Markdown | G | Single-agent port. |
| `code-development/agent-sdk-dev` | `agent-sdk` | Skill | Markdown | G | Rewrite against the OpenCode SDK/client instead of a vendor SDK. |

## Priority 3 — later / reference

| Source | Target (generic) | Shape | Lang | Mode | Notes |
|---|---|---|---|---|---|
| `lsp-servers/*` (12: clangd, csharp, gopls, jdtls, kotlin, lua, php, pyright, ruby, rust-analyzer, swift, typescript) | `config/lsp` checklist | Config | — | G | Config-only sources (verified: `lspServers` entry + README, no code). OpenCode has native LSP; deliverable is a coverage checklist + custom `lsp` entries only where missing. Not MCPs. |
| `claude-configuration/explanatory-output-style` | `output-explainer` | Plugin (prompt transform) | TS | G | Behaviour-change, not a tool. |
| `claude-configuration/learning-output-style` | `output-learning` | Plugin | TS | G | Decision-point prompts; plugin only if it must interpose. |
| `claude-configuration/ralph-loop` | `loop-runner` | Plugin (stop-hook) + setup script | TS + shell (kept) | G, escalates to C/U by what the loop runs | Loops that execute actions inherit the mode of those actions. |
| `claude-configuration/theme-examples` | `ui-themes` | Plugin reference (TUI/GUI) | TS | G | Creative reference; mine for parts, don't port wholesale. |
| `domain-skills/frontend-design` | `frontend-design` | Skill | Markdown | G | Prompt-only. |
| `domain-skills/playground` | `html-playground` | Skill | Markdown | G | Built-in file tools suffice; no MCP. |
| `domain-skills/champion-kit` | `team-adoption` | Skills + agent | Markdown | G | Org/adoption workflows. Personal use; publish only if genericised. |
| `domain-skills/math-olympiad` | `math-competition` | Skill | Markdown | G | Adversarial-verification workflow. A deterministic verifier tool (e.g. CAS) would be new building, not a port. |
| `domain-skills/math-proof` | `math-proof` | Skill + subagents | Markdown | G | As above. |
| `reporting/project-artifact` | `project-status` | Skill (uses reporting renderers) | Markdown | G/U | Overlaps reporting pilot's render layer; build on it later. |
| `mcp-and-plugin-development/example-plugin` | `templates/opencode-plugin` | Ref | TS/Markdown | G | Template for our own plugins/MCPs. |

## Vendor MCPs (`NEW/`) — staged in `mcp-servers/`, supersession

Three vendor MCP configs (no code). Staged as merge-ready OpenCode snippets
in `mcp-servers/<name>/server.json`; **not enabled in any live config**.
All are Utilities-mode for mutations; their read operations are
Assurance-compatible.

| Server | Kind / auth | Supersedes or absorbs | Still needed from SAMPLE ports |
|---|---|---|---|
| `github` | Remote (`api.githubcopilot.com/mcp/`), PAT via `{env:GITHUB_PERSONAL_ACCESS_TOKEN}` | PR creation plumbing (`git-commands`), PR fetch + review-comment posting (`code-review`, `pr-review`) | Local git CLI (commit/push/branches); review *judgement* agents. Assurance reviews stay read-only by default — posting is a Utilities action. |
| `gitlab` | Remote (`gitlab.com/api/v4/mcp`), OAuth via `/mcps` | GitLab equivalents of the above, **plus CI/CD pipeline management (new — nothing in SAMPLE covered it)** | Same as GitHub row, for GitLab-hosted repos |
| `firebase` | Local stdio (`npx firebase-tools mcp`), existing Google sign-in | Nothing in SAMPLE covered Firestore/Auth/Functions/Hosting/Storage — new capability. Worked example of the vendor-MCP pattern behind manufacturing `custom-connector` | Cloud Run operations stay `gcloud` CLI under Utilities; Firebase ≠ Cloud Run |

Consequences for the queue: `git-commands` shrinks to local-git commands
(commit/push assistant) with PRs going through the GitHub/GitLab MCPs; the
review ports become agents over MCP data instead of custom `gh`/API plumbing;
no custom backend-connector build is needed for Firebase.

## Queue

1. **Pilot (done):** `standalone-tools/usage-report` CLI + `session-report`/`receipts` skills + dependency-free MCP wrapper (`mcp-server.mjs`, tested).
2. `code-safety-scan` core extraction (done: CLI + MCP wrapper tested; plugin live-hook adapter next).
3. `git-commands` (local-git only; PRs via vendor MCPs), `project-memory`, `agent-setup` — cheap markdown ports.
4. `guardrails` + `code-safety-scan` plugin adapters (drafted in each tool's `plugin/`, syntax-checked, load-test pending); `device-onboarding` scripts rebuilt (detect/fetch/flash/install; dry-run + confirmation gates tested, hardware-untested, Cleanroom-gated).
5. `security-audit` / `code-modernization` engine extraction.
6. Utilities expansions (done): `cad-onshape` connector staged in `mcp-servers/onshape/` + skill; `cloud-run` skill; manufacturing computes MCP wrapper (tested handshake/tools/error path).
7. Markdown ports (done, staged in `.opencode/skills/`): feature-development, code-review, pr-review, code-simplifier, frontend-design, math pair, html-playground, team-adoption, mcp-development, opencode-plugin-development, agent-sdk, project-status, manufacturing.
8. LSP coverage checklist (done: `config/lsp-checklist.md` — all 12 built into OpenCode).

9. P3 leftovers (done): `output-explainer` + `output-learning` context-hook plugins drafted (syntax-checked); `ui-themes` reference corpus staged. Also staged: `security-audit` + `code-modernization` workflow skills (command/agent playbooks as references over the dispatcher stages). Both output-style plugins are now load-tested (explainer and learning load cleanly; behaviour observed but not conclusively proven). The device-onboarding orchestrator `scripts/onboard.py` now chains detect → fetch → flash → install with the same dry-run/typed-confirmation gates (dry-run and refusal paths tested; hardware paths untested). Still open: output-style/theme *adaptation* into a real TUI/GUI plugin if ever wanted; hardware verification of the device scripts in Cleanroom mode with a real board.
10. MCP wrappers (done): every standalone tool now has an MCP server (guardrails, device-onboarding [detect/plan only], private-mcp-tunnel, skill-development, legacy-modernization, security-audit, plugin-validators + earlier usage-report/code-safety-scan/manufacturing-computes), all handshake/live-call tested. Explainer plugin load-tested without errors. Install guide: `SETUP.md`.
