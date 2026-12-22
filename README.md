# Llamero

Local-first `llama.cpp` model daemon, OpenAI-compatible API proxy, native Electron desktop app, and autonomous coding-agent harness — built for privacy, speed, and full local control.

## Highlights

- **Local Model Daemon & OpenAI Proxy**: Config-driven `llama-server` lifecycle (`models.yaml`) with on-demand model swapping, idle VRAM unloading, exact KV-cache prompt/context token accounting, Hugging Face GGUF pulling, GGUF security scanning, GPU backend rebuilding (Vulkan, CUDA, ROCm, Metal, CPU), and optional remote OAuth provider routing.
- **Coding-Agent Harness & Resizable Workspace**: Plan & Build modes, switchable personas, streaming reasoning thoughts, drag-resizable right-side workbench (embedded Browser preview, Artifacts & Git Diff viewer, Swarm Board), and automatic host-environment discovery (OS, Flatpak, RPM/DNF, npm, Python, Cargo, containers, AppImages, and `/opt` installs).
- **Turn-Level Checkpoints & Instant Rewind**: Automatic zero-side-effect shadow git tree snapshots before every user prompt (never touches your real git index, `HEAD`, or stash) with one-click **Chat + Files** or **Chat Only** rewind directly from any user message.
- **Repo Symbol Map & Live Diagnostics**: Built-in `repo_map` (mtime-cached symbol index for TS/JS/Python/Rust/Go), `find_symbol` (definitions + ripgrep references), `get_diagnostics` (`tsc`, `ruff`, `cargo check`, `go vet`), and instant post-edit syntax validation (`esbuild`, `node --check`, `py_compile`, JSON) right after `write_file` / `patch_file`.
- **Native Multi-Agent Swarm**: Parallel worker orchestration in isolated git worktrees with GPU slot semaphore, per-slot context budgeting, and a live Swarm Board UI.
- **Declarative Lifecycle Hooks (`llamero.jsonc`)**: Deterministic `PreToolUse` (exit code `2` blocks tool calls), `PostToolUse`, `SessionStart`, and `TurnComplete` shell hooks with glob tool matchers, configurable in **Settings → Policies & Rules**.
- **`llamero-store` Community Marketplace**: Browse, inspect, and install community **Plugins (Skills)**, **MCP Servers**, **Custom Tools**, and **Personas** from **Tooling → Store** with SHA-256 verification, zip-slip protection, and pre-install static security auditing (see [`README-STORE.md`](./README-STORE.md)).
- **Desktop-First Isolation**: In Electron desktop mode (`npm run desktop`), the UI communicates over a private ephemeral loopback bridge authenticated by a per-launch token. The user-facing web server (`:3000`) stays **OFF** by default until manually started in **Settings → Network & Tunnels**.

---

## System Architecture

```mermaid
flowchart LR
    subgraph Clients["Clients & Entry Points"]
        Desktop["Electron Desktop App (desktop/main.mjs)"]
        WebUI["Optional Web UI (:3000, OFF by default in desktop mode)"]
        API["OpenAI-Compatible API Clients (/v1/*)"]
    end

    subgraph Core["Llamero Backend (server.ts)"]
        Bridge["Private Ephemeral Bridge (127.0.0.1 + Desktop Token)"]
        Express["Express Router + SSE Event Stream"]
    end

    subgraph Runtime["Model & Provider Layer"]
        Lifecycle["llama-server Lifecycle (Swap / Idle Unload / KV Accounting)"]
        HF["HF GGUF Puller + Security Scanner + Backend Builder"]
        OAuth["Remote OAuth Provider Router"]
    end

    subgraph Harness["Coding-Agent Harness"]
        Orch["Agent Orchestrator (Plan / Build / Personas)"]
        Checkpoints["Shadow Git Checkpoints (checkpointService)"]
        CodeIntel["Repo Map, Symbol Lookup & Diagnostics"]
        Hooks["Lifecycle Hooks (PreToolUse / PostToolUse / SessionStart / TurnComplete)"]
        HostEnv["Host Environment Discovery (OS / Flatpak / DNF / npm / Containers)"]
    end

    subgraph Extensions["Swarm & Extensions"]
        Swarm["Native Swarm Manager (Git Worktrees + GPU Slot Semaphore)"]
        MCP["MCP Servers, Custom Tools & Slash Plugins"]
        Store["llamero-store Marketplace (SHA-256 + Static Audit)"]
    end

    Desktop -->|"X-Llamero-Desktop-Token"| Bridge
    Bridge --> Express
    WebUI -->|"Manual Start in Settings"| Express
    API --> Express

    Express --> Lifecycle
    Express --> HF
    Express --> OAuth
    Express --> Orch
    Express --> Swarm
    Express --> Store

    Orch --> Checkpoints
    Orch --> CodeIntel
    Orch --> Hooks
    Orch --> HostEnv
    Orch --> MCP
    Orch --> Lifecycle
    Swarm --> Orch
```

## Agent Turn, Safety & Rewind Flow

```mermaid
flowchart TD
    Start["User Sends Prompt"] --> Snap["Capture Shadow Git Checkpoint (Temp GIT_INDEX_FILE)"]
    Snap --> Model["Model Reasoning & Tool Call"]
    Model --> PreHook{"PreToolUse Hook (llamero.jsonc)"}
    PreHook -->|"Exit Code 2"| Blocked["Block Tool Call & Return Reason to Model"]
    Blocked --> Model
    PreHook -->|"Allow / Exit 0"| Policy{"Permission Policy Check"}
    Policy -->|"Ask / Deny"| Approval["User Approval Prompt or Deny"]
    Policy -->|"Allow"| Exec["Execute Tool (Workspace / Code Intel / Shell / MCP / Swarm)"]
    Approval -->|"Approved"| Exec
    Exec --> EditCheck{"Was write_file or patch_file?"}
    EditCheck -->|"Yes"| Syntax["Run Fast Post-Edit Syntax Check (esbuild / node / py_compile / JSON)"]
    EditCheck -->|"No"| PostHook["Run PostToolUse Hooks"]
    Syntax --> PostHook
    PostHook --> MoreTools{"More Tool Calls?"}
    MoreTools -->|"Yes"| Model
    MoreTools -->|"No"| Done["Run TurnComplete Hooks & Stream Final Response"]
    Done -.->|"One-Click Rewind on Any User Turn"| Rewind["Restore Chat + Files (or Chat Only) to Shadow Tree SHA"]
```

---

## Quick Start

### Desktop App (Recommended)

```bash
npm install
npm run desktop
```

Launches the standalone Electron desktop window with the local backend running privately on an ephemeral loopback port. To expose the local web UI or LAN/tunnel access, enable the web server manually in **Settings → Network & Tunnels**.

### Development Web Server

```bash
npm install
npm run dev
```

Starts the Express API + Vite dev server on `http://127.0.0.1:3000` (configured via `.env` / `.env.example`).

### Common Commands

| Command | Purpose |
| --- | --- |
| `npm run desktop` | Launch the standalone Electron desktop app (`desktop/launch.mjs`) |
| `npm run dev` | Start Express API + Vite dev server on port 3000 (`tsx server.ts`) |
| `npm run start` | Start the production server (`node server.ts`) |
| `npm run lint` | Type-check the TypeScript codebase (`tsc --noEmit`) |
| `npm run build` | Build the hosted public website bundle to `dist/` |
| `npm run build:app` | Build the standalone Llamero application UI (no website) to `dist-app/` |
| `npm run package:release` | Package the standalone app-only bundle at `releases/llamero.zip` |
| `./scripts/setup-fedora45.sh` | Detect GPU backend, compile `llama.cpp`, and install Llamero on Fedora 45 |

---

## Repository Structure

```text
Llamero/
├── server.ts                        # Express entry point (API, OpenAI proxy, SSE, manual web server)
├── models.yaml                      # Authoritative llama-server model registry & presets
├── llamero.jsonc                    # MCP servers, disabled tools, store registries & lifecycle hooks
├── server/                          # Backend services & managers
│   ├── lifecycle.ts                 # llama-server process lifecycle, swapping & idle unloading
│   ├── agentOrchestrator.ts         # Local coding-agent loop, tool policy, KV accounting
│   ├── checkpointService.ts         # Shadow git tree snapshots & instant rewind
│   ├── codeIntelligenceService.ts   # repo_map, find_symbol, diagnostics & post-edit syntax checks
│   ├── hooksService.ts              # PreToolUse / PostToolUse / SessionStart / TurnComplete runner
│   ├── swarmManager.ts              # Multi-agent swarm with git worktrees & GPU slot semaphore
│   ├── storeService.ts              # llamero-store catalog, SHA-256 verify & static security audit
│   ├── hostEnvironment.ts           # OS, package manager, Flatpak, AppImage & /opt discovery
│   ├── workspaceService.ts          # File tree, git diff/revert & safe workspace file operations
│   ├── browserService.ts            # Embedded headless browser preview & automation
│   ├── extensionsStore.ts           # Drop-in MCP, tool & plugin loader + llamero.jsonc persistence
│   ├── mcpManager.ts                # Stdio & HTTP MCP client lifecycle
│   ├── providerRouter.ts            # Local llama-server + remote OAuth provider routing
│   ├── oauthManager.ts              # OAuth device/PKCE flows for remote providers
│   ├── networkManager.ts            # LAN & tunnel exposure management
│   ├── hfService.ts                 # Hugging Face GGUF search & downloads
│   ├── localScanner.ts              # Local GGUF discovery
│   ├── ggufSecurityScanner.ts       # GGUF metadata & safety inspection
│   ├── backendBuilder.ts            # llama.cpp GPU backend compilation (Vulkan/CUDA/ROCm/CPU)
│   ├── configStore.ts               # models.yaml persistence
│   ├── harnessStore.ts              # .llamad/ session, harness & persona persistence
│   └── telemetry.ts                 # GPU / VRAM / CPU / RAM telemetry
├── src/                             # Standalone React 19 + Tailwind CSS v4 app (zero website code)
│   ├── App.tsx                      # Root application shell & SSE state sync
│   ├── components/                  # SettingsView, ToolingView, StorePanel, WebServerControlCard, etc.
│   │   ├── workspace/               # WorkspaceView (resizable), SwarmBoardPanel, ArtifactsWorkbench
│   │   └── ui/                      # Shared UI primitives (PillSwitch, etc.)
│   ├── themes/                      # Theme definitions
│   └── utils/                       # Client helpers
├── shared/                          # Isomorphic TypeScript types & flag builders
│   ├── types.ts                     # Daemon, model, telemetry & host types
│   ├── harnessTypes.ts              # Sessions, tools, checkpoints, hooks & permissions
│   ├── swarmTypes.ts                # Swarm snapshots, workers & board messages
│   ├── storeTypes.ts                # llamero-store registry, manifest & audit report types
│   ├── oauthTypes.ts                # Remote OAuth provider types
│   ├── networkTypes.ts              # Network & tunnel state types
│   ├── llamaFlags.ts                # llama-server flag schema & per-slot context math
│   └── cliArgs.ts                   # CLI argument parsing helpers
├── desktop/                         # Standalone Electron desktop wrapper
│   ├── launch.mjs                   # Cross-platform Electron launcher
│   ├── main.mjs                     # Private ephemeral bridge, desktop token & crash logging
│   ├── preload.mjs                  # Sandboxed IPC preload bridge
│   └── install-fedora-desktop.sh    # Fedora .desktop launcher installer
├── extensions/                      # Drop-in runtime extensions
│   ├── mcps/                        # Bundled & installed local MCP servers
│   ├── tools/                       # Executable custom tools (.sh, .py, .mjs)
│   └── plugins/                     # Slash-command plugins & skills (<name>/SKILL.md)
├── website/                         # Separate public marketing/docs site (excluded from llamero.zip)
├── docs/                            # Governance modes, llamero-store spec & extension docs
├── scripts/                         # setup-fedora45.sh & build-release.mjs
├── releases/                        # Packaged app-only archive (llamero.zip)
└── .llamad/                         # Local runtime state (sessions, personas, crash logs — untracked)
```

## Further Reading

- **[`README-STORE.md`](./README-STORE.md)** — Using and publishing to `llamero-store` (community plugins, MCPs, tools, and personas)
- **[`AGENTS.md`](./AGENTS.md)** — Repository architecture, file placement rules, and invariants for coding agents
- **[`docs/MODES.md`](./docs/MODES.md)** — Sensitive-space governance modes (Assurance, Cleanroom, Utilities)
- **[`docs/LLAMERO_STORE.md`](./docs/LLAMERO_STORE.md)** — `llamero-store` technical specification and security model
- **[`docs/extensions/`](./docs/extensions/)** — Bundled extension-suite decisions and setup notes
