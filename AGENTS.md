# AGENTS.md

Repository guide for AI coding agents working on **RatKing**.

## Architecture Overview

RatKing is a full-stack TypeScript application running as either a standalone Electron desktop app (private ephemeral loopback bridge + optional manual web server) or a single-port HTTP server (`3000`):

- **Server (`server.ts` + `server/`)**: Express HTTP server (`tsx server.ts` in dev, `node server.ts` / `server.mjs` in prod) that mounts Vite middleware in dev and serves `dist/` in prod. Handles:
  - `llama-server` process lifecycle, on-demand swapping, and idle unloading (`server/lifecycle.ts`, `server/configStore.ts`, `server/mockLlamaChild.mjs`)
  - Exact GGUF header metadata parsing, split-shard summing, KV-cache & partial-GPU (`-ngl`) auto-tuning (`server/autoTunerService.ts`, `server/ggufSecurityScanner.ts`)
  - Live GPU/VRAM (NVIDIA, AMD sysfs + APU GTT, Apple Silicon Metal) and Linux `/proc/meminfo` `MemAvailable` RAM telemetry (`server/telemetry.ts`)
  - OpenAI-compatible proxy, exact KV-cache token accounting, & remote OAuth provider routing (`server/providerRouter.ts`, `server/oauthManager.ts`)
  - Local coding-agent orchestrator, workspace tools, host environment discovery, and browser preview (`server/agentOrchestrator.ts`, `server/workspaceService.ts`, `server/hostEnvironment.ts`, `server/browserService.ts`, `server/harnessStore.ts`)
  - Turn-level shadow git checkpoints & instant rewind (`server/checkpointService.ts`)
  - Repo symbol map, symbol lookup, workspace diagnostics, and fast post-edit syntax checks (`server/codeIntelligenceService.ts`)
  - Declarative lifecycle hooks (`PreToolUse`, `PostToolUse`, `SessionStart`, `TurnComplete`) (`server/hooksService.ts`)
  - Native multi-agent swarm orchestration with git worktrees & GPU slot semaphore (`server/swarmManager.ts`)
  - Swarm-native drop-in MCP servers, custom scripts, slash-command plugins, and community marketplace (`server/extensionsStore.ts`, `server/mcpManager.ts`, `server/storeService.ts`)
  - Network/tunnel management & manual desktop web-server control (`server/networkManager.ts`, `server.ts`)
  - Hugging Face GGUF downloads, local scanning, security inspection, and backend rebuilds (`server/hfService.ts`, `server/localScanner.ts`, `server/backendBuilder.ts`)
- **Application Frontend (`src/`)**: Pure React 19 + Tailwind CSS v4 punk-zine SPA (`src/main.tsx` → `src/App.tsx`).
  - Three punk-zine themes (`anarchy-zine`, `xerox-flyer`, `toxic-pit`) layered over `NewspaperCollageBackdrop.tsx` with stylized `RatKingIcon` / `RatKingBrandMark` in `LlameroMark.tsx`.
  - Swarm-first main workspace (`src/components/workspace/WorkspaceView.tsx`, `SwarmBoardPanel.tsx`, `ArtifactsWorkbench.tsx`), integrated Models + Hugging Face Hub (`src/components/ModelConfigView.tsx`, `ModelEditorDrawer.tsx`), and unified Settings + Swarm Tooling + Daemon Logs (`src/components/SettingsView.tsx`, `ToolingView.tsx`, `StorePanel.tsx`, `WebServerControlCard.tsx`).
- **GitHub Pages Static Site & Docs (`docs/` + root `downloads.html`)**: Self-contained punk-zine HTML site (`docs/index.html`, `docs/downloads.html`, `docs/tos.html`, `docs/license.html`), shared styling/scripts (`docs/assets/ratking-site.css`, `docs/assets/ratking-site.js`), application screenshots (`docs/assets/screenshots/`), collage plates (`docs/assets/collage/`), and Markdown technical guides.
- **Shared (`shared/`)**: Isomorphic types and helpers imported by both `server/` and `src/` (`types.ts`, `harnessTypes.ts`, `swarmTypes.ts`, `storeTypes.ts`, `oauthTypes.ts`, `networkTypes.ts`, `llamaFlags.ts`, `cliArgs.ts`).
- **Desktop (`desktop/`)**: Electron wrapper (`launch.mjs`, `main.mjs`, `preload.mjs`) and Fedora launcher installer (`install-fedora-desktop.sh`).

## File Placement Rules

Keep the repository tidy — do not drop loose scripts, scratch logs, archives, or stray `.md` files in the root or inside unrelated folders:

| What you are adding | Where it belongs |
| --- | --- |
| Backend service or manager | `server/<name>.ts` |
| Shared type or pure helper | `shared/<name>.ts` |
| App React view / component | `src/components/` (or `src/components/workspace/`, `src/components/ui/`) |
| Documentation & guides | `docs/` (or `docs/extensions/` for extension-suite docs) |
| GitHub Pages HTML & site assets | `docs/*.html` and `docs/assets/` (root `downloads.html` mirrors `docs/downloads.html`) |
| Shell / setup / utility scripts | `scripts/` (or `desktop/` for desktop-only installers) |
| Release archives (`.zip`, etc.) | `releases/` |
| Local MCP server | `extensions/mcps/<server-name>/` (register in `llamero.jsonc`) |
| Executable custom tool | `extensions/tools/<tool-name>.{sh,py,mjs,json}` |
| Slash-command plugin / skill | `extensions/plugins/<plugin-name>/SKILL.md` (always a folder, no loose `.md` files) |
| Unit tests | `tests/js/<name>.test.ts` |

## Verification Commands

Always run after code changes:

```bash
npm run lint            # tsc --noEmit (note: tsconfig excludes dist/ and extensions/)
npm run test:unit       # node --import tsx --test tests/js/*.test.ts
npm run build           # build frontend bundle (dist/)
npm run build:app       # build standalone app-only UI (dist-app/)
npm run package:release # build app-only UI + server.mjs into releases/llamero.zip
```

## Key Invariants

1. **Desktop-first isolation**: In Electron desktop mode (`LLAMERO_DESKTOP_MODE=1`), the primary port is an ephemeral `127.0.0.1` bridge protected by `X-Llamero-Desktop-Token`, and the user-facing web server (`:3000`) stays OFF until manually started via `/api/web-server/start`.
2. **Root config manifests**: `models.yaml` (`server/configStore.ts`) and `llamero.jsonc` (`server/extensionsStore.ts` — MCP servers, disabled tools, store registries, and lifecycle hooks) are loaded from `process.cwd()` at repo root. Do not relocate them without updating those stores and setup scripts.
3. **Exact VRAM arithmetic**: Auto-tune estimates must always satisfy `estimatedModelGb + estimatedKvGb + estimatedOverheadGb ≈ estimatedTotalGb`, sum all split GGUF shards, budget against real `freeVramGb` unless `llama-server` currently holds an active model, and resolve `parallel === -1` to `4` slots.
4. **Standalone setup script**: `scripts/setup-fedora45.sh` auto-detects `APP_DIR` so it works both when invoked from `./scripts/setup-fedora45.sh` in a git checkout and when downloaded standalone into a release directory. Preserve that behavior.
5. **TypeScript imports**: Backend files under `server/` and `server.ts` use explicit `.ts` extensions in relative imports (`./shared/types.ts`).
6. **Runtime state**: `.llamad/` holds local session/harness/persona/crash-log runtime data; never commit session outputs, `__pycache__/`, or terminal logs.
7. **Sensitive-space governance**: Tasks involving security/safety audits, firmware/device flashing, or state-changing git/cloud/CAD operations follow the mode rules in `docs/MODES.md`.
