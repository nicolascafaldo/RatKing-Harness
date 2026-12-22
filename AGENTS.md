# AGENTS.md

Repository guide for AI coding agents working on **Llamero**.

## Architecture Overview

Llamero is a full-stack TypeScript application running as either a standalone Electron desktop app (private ephemeral loopback bridge + optional manual web server) or a single-port HTTP server (`3000`):

- **Server (`server.ts` + `server/`)**: Express HTTP server (`tsx server.ts` in dev, `node server.ts` / `server.mjs` in prod) that mounts Vite middleware in dev and serves `dist/` in prod. Handles:
  - `llama-server` process lifecycle, on-demand swapping, and idle unloading (`server/lifecycle.ts`, `server/configStore.ts`, `server/mockLlamaChild.mjs`)
  - OpenAI-compatible proxy, exact KV-cache token accounting, & remote OAuth provider routing (`server/providerRouter.ts`, `server/oauthManager.ts`)
  - Local coding-agent orchestrator, workspace tools, host environment discovery, and browser preview (`server/agentOrchestrator.ts`, `server/workspaceService.ts`, `server/hostEnvironment.ts`, `server/browserService.ts`, `server/harnessStore.ts`)
  - Turn-level shadow git checkpoints & instant rewind (`server/checkpointService.ts`)
  - Repo symbol map, symbol lookup, workspace diagnostics, and fast post-edit syntax checks (`server/codeIntelligenceService.ts`)
  - Declarative lifecycle hooks (`PreToolUse`, `PostToolUse`, `SessionStart`, `TurnComplete`) (`server/hooksService.ts`)
  - Native multi-agent swarm orchestration with git worktrees & GPU slot semaphore (`server/swarmManager.ts`)
  - Drop-in MCP servers, custom scripts, slash-command plugins, and `llamero-store` community marketplace (`server/extensionsStore.ts`, `server/mcpManager.ts`, `server/storeService.ts`)
  - Network/tunnel management & manual desktop web-server control (`server/networkManager.ts`, `server.ts`)
  - Hugging Face GGUF downloads, local scanning, security inspection, and backend rebuilds (`server/hfService.ts`, `server/localScanner.ts`, `server/ggufSecurityScanner.ts`, `server/backendBuilder.ts`, `server/telemetry.ts`)
- **Application Frontend (`src/`)**: Pure React 19 + Tailwind CSS v4 SPA (`src/main.tsx` → `src/App.tsx`). Zero website dependencies.
  - App views live in `src/components/` (including `StorePanel.tsx`, `WebServerControlCard.tsx`, `SettingsView.tsx`, `ToolingView.tsx`), workspace-specific panels in `src/components/workspace/` (including `WorkspaceView.tsx`, `SwarmBoardPanel.tsx`, `ArtifactsWorkbench.tsx`), shared UI primitives in `src/components/ui/`, themes in `src/themes/`, and client helpers in `src/utils/`.
- **Public Website (`website/`)**: Completely separate public marketing/docs/downloads site (`website/main.tsx`, `website/WebsiteRouter.tsx`, `website/PublicSite.tsx`, `website/pages/`, `website/assets/images/`, and `website/serverRoutes.ts`). Never packaged into `releases/llamero.zip`.
- **Shared (`shared/`)**: Isomorphic types and helpers imported by both `server/` and `src/` (`types.ts`, `harnessTypes.ts`, `swarmTypes.ts`, `storeTypes.ts`, `oauthTypes.ts`, `networkTypes.ts`, `llamaFlags.ts`, `cliArgs.ts`).
- **Desktop (`desktop/`)**: Electron wrapper (`launch.mjs`, `main.mjs`, `preload.mjs`) and Fedora launcher installer (`install-fedora-desktop.sh`). In desktop mode, `main.mjs` binds a private ephemeral loopback port via `findFreePort(0)` protected by `LLAMERO_DESKTOP_TOKEN` and keeps the user-facing web server OFF until started in Settings.

## File Placement Rules

Keep the repository tidy — do not drop loose scripts, scratch logs, archives, or stray `.md` files in the root or inside unrelated folders:

| What you are adding | Where it belongs |
| --- | --- |
| Backend service or manager | `server/<name>.ts` |
| Shared type or pure helper | `shared/<name>.ts` |
| App React view / component | `src/components/` (or `src/components/workspace/`, `src/components/ui/`) |
| Public website page / component / server route | `website/pages/`, `website/components/`, or `website/serverRoutes.ts` |
| Public website image assets | `website/assets/images/` (copied to `dist/website/assets/` on hosted builds only) |
| Documentation & guides | `docs/` (or `docs/extensions/` for extension-suite docs) |
| Shell / setup / utility scripts | `scripts/` (or `desktop/` for desktop-only installers) |
| Release archives (`.zip`, etc.) | `releases/` |
| Local MCP server | `extensions/mcps/<server-name>/` (register in `llamero.jsonc`) |
| Executable custom tool | `extensions/tools/<tool-name>.{sh,py,mjs,json}` |
| Slash-command plugin / skill | `extensions/plugins/<plugin-name>/SKILL.md` (always a folder, no loose `.md` files) |

## Verification Commands

Always run after code changes:

```bash
npm run lint            # tsc --noEmit (note: tsconfig excludes dist/ and extensions/)
npm run build           # build hosted website bundle (dist/)
npm run build:app       # build standalone app-only UI (dist-app/)
npm run package:release # build app-only UI + server.mjs into releases/llamero.zip (no website)
```

## Key Invariants

1. **App vs. website isolation**: `src/` must never import from `website/`. `scripts/build-release.mjs` builds `releases/llamero.zip` with `LLAMERO_BUILD_TARGET=app` and `LLAMERO_STANDALONE_APP="true"` so the downloadable bundle contains zero website code, images, or download routes.
2. **Desktop-first isolation**: In Electron desktop mode (`LLAMERO_DESKTOP_MODE=1`), the primary port is an ephemeral `127.0.0.1` bridge protected by `X-Llamero-Desktop-Token`, and the user-facing web server (`:3000`) stays OFF until manually started via `/api/web-server/start`.
3. **Root config manifests**: `models.yaml` (`server/configStore.ts`) and `llamero.jsonc` (`server/extensionsStore.ts` — MCP servers, disabled tools, store registries, and lifecycle hooks) are loaded from `process.cwd()` at repo root. Do not relocate them without updating those stores and setup scripts.
4. **Download allowlist**: `website/serverRoutes.ts` (`PUBLIC_DOWNLOADS`) serves downloadable release files from `releases/llamero.zip`, `scripts/setup-fedora45.sh`, `models.yaml`, and `llamero.jsonc`. Update `PUBLIC_DOWNLOADS` if any of those paths change.
5. **Standalone setup script**: `scripts/setup-fedora45.sh` auto-detects `APP_DIR` so it works both when invoked from `./scripts/setup-fedora45.sh` in a git checkout and when downloaded standalone into a release directory. Preserve that behavior.
6. **TypeScript imports**: Backend files under `server/` and `server.ts` use explicit `.ts` extensions in relative imports (`./shared/types.ts`).
7. **Runtime state**: `.llamad/` holds local session/harness/persona/crash-log runtime data; never commit session outputs, `__pycache__/`, or terminal logs.
8. **Sensitive-space governance**: Tasks involving security/safety audits, firmware/device flashing, or state-changing git/cloud/CAD operations follow the mode rules in `docs/MODES.md`.
