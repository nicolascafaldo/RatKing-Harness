# RATKING

**Local-first `llama.cpp` multi-agent swarm engine, exact GGUF VRAM auto-tuner, OpenAI-compatible proxy, and DIY punk-zine desktop studio.**

Run **any** local GGUF model (Llama, Qwen, DeepSeek, Gemma, Mistral, Phi, or custom fine-tunes) across isolated parallel git worktrees — 100% offline, zero telemetry, full hardware control.

[Downloads & Site](./docs/downloads.html) · [Architecture](./docs/ARCHITECTURE.md) · [Models & VRAM Guide](./docs/MODELS_AND_VRAM.md) · [Swarm & Tooling](./docs/SWARM_AND_TOOLING.md) · [Setup & Hosting](./docs/SETUP_AND_HOSTING.md) · [Terms of Service](./TERMS.md) · [Apache 2.0 License](./LICENSE)

---

## Application Screenshots

### Home Launch Spread (`Anarchy Zine` Theme)
Saddle-stitched punk-zine launch spread floating over the multilingual rat-tabloid newspaper collage backdrop, with instant access to Swarm Workspace, Models & Hub, Settings, and live theme switching.

![RatKing Home Launch Spread](docs/assets/screenshots/home-cover.jpg)

### Swarm-First Workspace (`Anarchy Zine` Theme)
Configure Peer Swarm or Coordinator Team topologies, choose your local GGUF model and agent count, and isolate parallel workers in git worktrees with shared GPU slot management.

![RatKing Multi-Agent Swarm Workspace](docs/assets/screenshots/swarm-workspace.jpg)

### Models, Hugging Face GGUF Hub & System Telemetry
Live System RAM, CPU, and GPU/VRAM sparklines alongside configured GGUF presets, integrated Hugging Face Hub search/downloads, local `.gguf` folder discovery, and GGUF security scanning.

![RatKing Models and System Resources](docs/assets/screenshots/models-vram-autotune.jpg)

### Settings, Swarm-Native Tooling & MCP Servers (`Xerox Flyer` Theme)
Manage `llamero.jsonc`, drop-in MCP servers (`swarm-memory`), built-in and custom script tools, slash plugins, and agent personas — shown here in the high-contrast **Xerox Flyer** light theme.

![RatKing Settings and Tooling in Xerox Flyer Theme](docs/assets/screenshots/settings-xerox-flyer.jpg)

### Local `llama.cpp` GPU Compute Backend Builder (`Toxic Pit` Theme)
Switch and rebuild `llama-server` locally for Vulkan, ROCm/HIP, CUDA, SYCL/oneAPI, Apple Metal, or CPU directly from Settings — shown here in the **Toxic Pit** theme.

![RatKing Compute Backend Builder in Toxic Pit Theme](docs/assets/screenshots/toxic-pit-backend.jpg)

---

## Core Features

- **Swarm-First Workspace (Model-Agnostic)**: Launch and steer multi-agent coding swarms with **any** local GGUF model or configured provider. Workers run in isolated `.swarm/` git worktrees backed by a GPU slot semaphore (`-np`) and per-slot context budgeting.
- **Exact GGUF VRAM & Auto-Setup Engine**:
  - Reads exact GGUF binary header geometry (`block_count`, `head_count_kv`, per-layer hybrid arrays, `key_length`, `value_length`, DeepSeek MLA `kv_lora_rank`, and native `context_length`).
  - Sums all shards (`-00001-of-0000N.gguf`) for split GGUF models automatically.
  - Budgets against **real free VRAM** (NVIDIA `nvidia-smi`, AMD Linux sysfs + APU GTT unified pool, Apple Silicon Metal unified memory) and Linux `/proc/meminfo` `MemAvailable`, cleanly downgrading from `full-gpu` to `partial-gpu` using real layer counts when KV cache exceeds headroom.
  - One-click **Apply Swarm Preset (`-np 4`)** auto-tunes context and persists `--no-mmproj` + `--ctx-checkpoints 4` safely without OOMing.
- **Integrated Hugging Face GGUF Hub & Security Scanner**: Search, inspect, and pull quantized GGUFs directly inside **Models**, with passive GGUF structural safety scanning (oversized metadata blobs, malformed headers, slack/trailing-byte checks) and automatic sibling `mmproj` pairing.
- **Turn-Level Shadow Git Checkpoints & Instant Rewind**: Captures zero-side-effect shadow git tree snapshots before every turn (never mutating your real `HEAD`, index, or stash) with one-click **Chat + Files** or **Chat Only** rewind.
- **Swarm-Native Tooling, MCP Servers, Plugins & Hooks**: Unified under **Settings** — drop-in stdio/HTTP MCP servers, executable custom tools, slash-command skills, personas, and deterministic `PreToolUse` / `PostToolUse` / `SessionStart` / `TurnComplete` hooks in `llamero.jsonc`.
- **Desktop-First Isolation**: In Electron desktop mode (`npm run desktop`), the UI talks over a private ephemeral `127.0.0.1` loopback bridge protected by a per-launch desktop token, keeping the user-facing web server (`:3000`) **OFF** until explicitly started in Settings.
- **Three Punk-Zine Themes**: **Anarchy Zine** (inverted xerox dark + crimson/yellow), **Xerox Flyer** (aged newsprint light + toner black/riot red), and **Toxic Pit** (club-wall dark + highlighter lime/magenta), layered over a multilingual black-and-white rat-tabloid collage backdrop.

---

## System Architecture

```mermaid
flowchart LR
    subgraph Clients["Clients & Entry Points"]
        Desktop["Electron Desktop App (desktop/main.mjs)"]
        WebUI["Optional Web UI (:3000, OFF by default in desktop mode)"]
        API["OpenAI-Compatible API Clients (/v1/*)"]
    end

    subgraph Core["RatKing Backend (server.ts)"]
        Bridge["Private Ephemeral Bridge (127.0.0.1 + Desktop Token)"]
        Express["Express Router + SSE Event Stream"]
    end

    subgraph Runtime["Model, VRAM & Hardware Layer"]
        Lifecycle["llama-server Lifecycle (Swap / Idle Unload / KV Accounting)"]
        AutoTune["Exact GGUF Auto-Tuner (Headers / Split Shards / -ngl)"]
        HF["HF GGUF Hub + Security Scanner + GPU Backend Builder"]
        Telemetry["Live Telemetry (NVIDIA / AMD + APU GTT / Apple Metal / MemAvailable)"]
    end

    subgraph Swarm["Swarm-First Coding Harness"]
        Board["Swarm Manager (Git Worktrees + GPU Slot Semaphore)"]
        Orch["Agent Orchestrator (Plan / Build / Personas)"]
        Checkpoints["Shadow Git Checkpoints & Instant Rewind"]
        CodeIntel["Repo Map, Symbol Lookup & Post-Edit Diagnostics"]
        Ext["Swarm-Native MCP Servers, Tools, Plugins & Lifecycle Hooks"]
    end

    Desktop -->|"X-Llamero-Desktop-Token"| Bridge
    Bridge --> Express
    WebUI -->|"Manual Start in Settings"| Express
    API --> Express

    Express --> Lifecycle
    Express --> AutoTune
    Express --> HF
    Express --> Telemetry
    Express --> Board
    Express --> Orch

    AutoTune --> Telemetry
    Board --> Orch
    Orch --> Checkpoints
    Orch --> CodeIntel
    Orch --> Ext
    Orch --> Lifecycle
```

---

## Quick Start

### Prerequisites

- **Node.js 22+** and **npm** (or Bun)
- **`llama-server`** from [`llama.cpp`](https://github.com/ggml-org/llama.cpp) (or let RatKing build it for CUDA, Vulkan, ROCm, Metal, or CPU from **Settings → GPU Backend**)
- **Git** (used for isolated swarm worktrees and shadow checkpoints)

### 1. Run as Standalone Desktop App (Recommended)

```bash
git clone https://github.com/<your-org>/ratking.git
cd ratking
npm install
npm run desktop
```

### 2. Run as Local Web Server (`http://127.0.0.1:3000`)

```bash
npm install
npm run dev
```

### 3. Fedora 45 Automated Installer (GPU Detection + `llama.cpp` Build)

```bash
chmod +x scripts/setup-fedora45.sh
./scripts/setup-fedora45.sh
```

---

## Common Commands

| Command | Purpose |
| --- | --- |
| `npm run desktop` | Launch the standalone Electron desktop app (`desktop/launch.mjs`) |
| `npm run dev` | Start Express API + Vite dev server on port 3000 (`tsx server.ts`) |
| `npm run start` | Start the production server (`node server.ts`) |
| `npm run lint` | Type-check the TypeScript codebase (`tsc --noEmit`) |
| `npm run test:unit` | Run unit tests (exact GGUF VRAM auto-tuner, MCP client, swarm worktree merge) |
| `npm run build` | Build production frontend bundle to `dist/` |
| `npm run build:app` | Build standalone app-only UI bundle to `dist-app/` |
| `npm run package:release` | Package standalone app-only archive at `releases/llamero.zip` |

---

## Repository Structure

```text
ratking/
├── server.ts                        # Express entry point (API, OpenAI proxy, SSE, web-server control)
├── models.yaml                      # Authoritative llama-server model registry & presets
├── llamero.jsonc                    # Swarm-native MCP servers, tools, plugins & lifecycle hooks
├── LICENSE                          # Apache License 2.0
├── TERMS.md                         # Terms of Service & Local-First Software Notice
├── downloads.html                   # Root GitHub Pages downloads entry (mirrors docs/downloads.html)
├── server/                          # Backend managers & services
│   ├── autoTunerService.ts          # Exact GGUF KV cache, split-shard & partial-GPU auto-tuner
│   ├── telemetry.ts                 # Live NVIDIA, AMD sysfs/APU, Apple Metal & Linux MemAvailable
│   ├── ggufSecurityScanner.ts       # Passive GGUF security audit + exact GGUF header metadata reader
│   ├── lifecycle.ts                 # llama-server lifecycle, model swapping & idle VRAM unloading
│   ├── swarmManager.ts              # Multi-agent swarm with isolated git worktrees & slot semaphore
│   ├── agentOrchestrator.ts         # Coding-agent loop, tool policy & context accounting
│   ├── checkpointService.ts         # Shadow git tree snapshots & instant turn rewind
│   ├── codeIntelligenceService.ts   # repo_map, find_symbol, diagnostics & syntax checks
│   ├── hooksService.ts              # PreToolUse / PostToolUse / SessionStart / TurnComplete runner
│   ├── hfService.ts                 # Hugging Face GGUF search, shard-aware VRAM & downloads
│   ├── localScanner.ts              # Local GGUF discovery & sibling mmproj auto-pairing
│   ├── extensionsStore.ts           # Drop-in MCP, tool & plugin registry
│   ├── mcpManager.ts                # Stdio & Streamable HTTP MCP client
│   └── backendBuilder.ts            # llama.cpp GPU backend builder (Vulkan/CUDA/ROCm/Metal/CPU)
├── src/                             # React 19 + Tailwind CSS v4 punk-zine SPA
│   ├── App.tsx                      # Root shell, theme manager & SSE state sync
│   ├── components/                  # ModelConfigView, ModelEditorDrawer, SettingsView, LlameroMark, NewspaperCollageBackdrop
│   ├── components/workspace/        # Swarm-first WorkspaceView, SwarmBoardPanel, ArtifactsWorkbench
│   └── themes/                      # Anarchy Zine, Xerox Flyer & Toxic Pit theme definitions
├── shared/                          # Isomorphic TypeScript types & llama-server flag schemas
├── desktop/                         # Electron desktop wrapper & Fedora launcher installer
├── extensions/                      # Swarm-native MCPs, executable custom tools & slash plugins
├── docs/                            # Documentation + GitHub Pages static site
│   ├── index.html                   # Punk-zine project showcase site (GitHub Pages root)
│   ├── downloads.html               # Punk-zine downloads & installer page
│   ├── tos.html                     # Styled Terms of Service page
│   ├── license.html                 # Styled Apache 2.0 & third-party licenses page
│   ├── assets/                      # Screenshots, newspaper collage plates, site CSS & JS
│   ├── ARCHITECTURE.md              # Technical architecture & data-flow guide
│   ├── MODELS_AND_VRAM.md           # GGUF auto-tune, KV math & hardware telemetry reference
│   ├── SWARM_AND_TOOLING.md         # Swarm worktrees, checkpoints, MCP, plugins & hooks guide
│   ├── SETUP_AND_HOSTING.md         # Desktop, server, Fedora 45 & GitHub Pages deployment guide
│   └── MODES.md                     # Sensitive-space governance modes
├── scripts/                         # setup-fedora45.sh & build-release.mjs
└── tests/js/                        # Unit test suites (autoTuner, mcpManager, swarmMerge)
```

---

## Documentation & Legal

- **[GitHub Pages Site & Downloads (`docs/downloads.html`)](./docs/downloads.html)** — Punk-zine static site ready for GitHub Pages (`Deploy from branch → /docs`)
- **[Architecture Guide (`docs/ARCHITECTURE.md`)](./docs/ARCHITECTURE.md)** — Backend managers, SSE streaming, Electron bridge, and invariants
- **[Models & VRAM Guide (`docs/MODELS_AND_VRAM.md`)](./docs/MODELS_AND_VRAM.md)** — Exact GGUF KV math, split shards, `-np` swarm slots, and GPU/RAM probing
- **[Swarm & Tooling Guide (`docs/SWARM_AND_TOOLING.md`)](./docs/SWARM_AND_TOOLING.md)** — Git worktree swarms, shadow checkpoints, MCP servers, plugins, and lifecycle hooks
- **[Setup & Hosting Guide (`docs/SETUP_AND_HOSTING.md`)](./docs/SETUP_AND_HOSTING.md)** — Desktop launch, Fedora 45 build script, LAN/tunnels, and GitHub Pages setup
- **[Terms of Service (`TERMS.md`)](./TERMS.md)** — Local-first notice, third-party model licensing, and autonomous execution responsibilities
- **[License (`LICENSE`)](./LICENSE)** — Apache License 2.0
