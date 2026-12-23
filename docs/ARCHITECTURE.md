# RatKing Architecture Guide

RatKing is a single-port, local-first TypeScript application that wraps `llama.cpp` (`llama-server`) with an OpenAI-compatible API proxy, exact GGUF VRAM auto-tuner, multi-agent git-worktree swarm orchestrator, and punk-zine desktop/web interface.

---

## 1. Runtime Modes

### Standalone Electron Desktop Mode (Default for End Users)
- Launched via `npm run desktop` (`desktop/launch.mjs` → `desktop/main.mjs`).
- `desktop/main.mjs` allocates an ephemeral `127.0.0.1` port (`findFreePort(0)`) and generates a cryptographic per-launch `LLAMERO_DESKTOP_TOKEN`.
- Every IPC/HTTP request from the Electron renderer attaches `X-Llamero-Desktop-Token`, isolating the local API from other browser tabs or LAN devices.
- The user-facing HTTP web server (`:3000`) remains **OFF** by default until explicitly started in **Settings → Network & Tunnels** (`/api/web-server/start`).

### Single-Port Web Server Mode
- Launched via `npm run dev` (`tsx server.ts`) in development or `npm run start` (`node server.ts` / `server.mjs`) in production.
- Serves both the React 19 SPA (Vite middleware in dev, `dist/` in prod) and all `/api/*` + `/v1/*` routes on port `3000`.
- Streams real-time daemon logs, telemetry samples, pull job progress, agent turns, and swarm board snapshots over Server-Sent Events (`/api/events`).

---

## 2. Backend Subsystems (`server/`)

| Module | Responsibility |
| --- | --- |
| `server/lifecycle.ts` | Manages the `llama-server` child process: on-demand model swapping, idle VRAM unloading, health probing, and graceful shutdown. |
| `server/configStore.ts` | Reads and validates `models.yaml`, builds `llama-server` CLI flags, and resolves local GGUF paths safely within `modelsDir`. |
| `server/autoTunerService.ts` | Computes exact VRAM/RAM footprints from GGUF headers, sums split shards, respects live free VRAM, and recommends safe `-ngl`, `-c`, `-b`, `-ub`, and KV quantization flags. |
| `server/ggufSecurityScanner.ts` | Passive forensic inspection of GGUF head/metadata/padding/tensors/tail plus fast cached `readGgufArchitectureMetadata()` for exact transformer dimensions. |
| `server/telemetry.ts` | Samples NVIDIA (`nvidia-smi`), AMD Linux sysfs (including APU GTT unified memory), Apple Silicon Metal unified memory, CPU utilization, and Linux `/proc/meminfo` `MemAvailable`. |
| `server/swarmManager.ts` | Orchestrates parallel swarm workers in isolated `.swarm/` git worktrees, enforces a GPU slot semaphore matching `-np`, and merges worker branches with `--no-ff` traceability. |
| `server/agentOrchestrator.ts` | Runs the coding-agent loop (Plan/Build modes, personas, streaming thoughts, tool approval policies, exact KV-cache token accounting). |
| `server/checkpointService.ts` | Captures zero-side-effect shadow git tree snapshots (`GIT_INDEX_FILE` temp index) before every user prompt for instant **Chat + Files** or **Chat Only** rewind. |
| `server/codeIntelligenceService.ts` | Provides `repo_map`, `find_symbol`, workspace diagnostics (`tsc`, `ruff`, `cargo check`, `go vet`), and fast post-edit syntax validation. |
| `server/hooksService.ts` | Executes declarative `PreToolUse` (exit code `2` blocks execution), `PostToolUse`, `SessionStart`, and `TurnComplete` hooks from `llamero.jsonc`. |
| `server/extensionsStore.ts` & `server/mcpManager.ts` | Loads swarm-native stdio/HTTP MCP servers, custom scripts (`extensions/tools/`), and slash-command plugins (`extensions/plugins/<name>/SKILL.md`). |
| `server/hfService.ts` & `server/localScanner.ts` | Searches Hugging Face GGUF repos, streams downloads, scans local `.gguf` folders, sums split shards, and auto-pairs sibling `mmproj` encoders. |
| `server/backendBuilder.ts` | Compiles `llama.cpp` from source with auto-detected GPU backends (CUDA, Vulkan, ROCm, Metal, or CPU). |

---

## 3. Frontend Architecture (`src/`)

- **React 19 + Tailwind CSS v4** single-page application using CSS custom properties for zero-flicker theme switching across 3 punk-zine themes (`anarchy-zine`, `xerox-flyer`, `toxic-pit`).
- **Visual Stack**:
  1. `NewspaperCollageBackdrop.tsx` — Fixed viewport layer rendering multilingual rat-tabloid newspaper clippings with calibrated contrast veil.
  2. `.kinetic-canvas-bg` & `.zine-grain` — Photocopier halftone dot grid and fractal noise paper grain.
  3. Three primary views:
     - **Workspace (`WorkspaceView.tsx`)** — Swarm-first prompting & live multi-agent board in the main viewport, resizable workbench for git diffs, artifacts, and browser preview.
     - **Models (`ModelConfigView.tsx`, `ModelEditorDrawer.tsx`)** — Live GPU/RAM telemetry, configured model registry, integrated Hugging Face GGUF Hub, Local `.gguf` scanner, GGUF Security audit tab, and VRAM-safe Auto-Tune drawer.
     - **Settings (`SettingsView.tsx`, `ToolingView.tsx`, `StorePanel.tsx`)** — Theme switcher, swarm-native tools/MCP/plugins, lifecycle hooks, GPU backend builder, LAN/tunnel controls, and daemon logs.

---

## 4. Data & Security Boundaries

- **No Cloud Dependency**: Every session, checkpoint, model preset, and log is persisted locally under `.llamad/`, `models.yaml`, and `llamero.jsonc`.
- **Path Confinement**: File downloads and workspace tools validate resolved paths against the configured workspace or `modelsDir` root and reject traversal escapes.
- **Passive GGUF Inspection**: `ggufSecurityScanner.ts` reads bounded slices from file descriptors without ever loading model weights into memory or executing code.
