# RatKing Terms of Service

**Effective Date:** December 2026  
**Applies to:** RatKing software, desktop application, local HTTP daemon, extensions, and static GitHub Pages website.

---

## 1. Local-First Software & Acceptance of Terms

By downloading, compiling, running, or distributing **RatKing** (including its source code, prebuilt release bundles, desktop wrapper, shell setup scripts, and bundled extensions), you agree to these Terms of Service and the accompanying [Apache License 2.0](./LICENSE).

RatKing is **local-first, self-hosted software**. It runs directly on hardware you own or control and does not operate a hosted cloud inference service, user account database, or telemetry collection backend on your behalf.

## 2. Open-Source License Precedence

Your rights to copy, modify, redistribute, and commercially use RatKing's source code and binaries are governed by the [Apache License 2.0](./LICENSE). In the event of any conflict between these Terms of Service and the Apache License 2.0 regarding source code permissions, the Apache License 2.0 controls.

## 3. Third-Party Models, Weights & External Services

RatKing allows you to download, inspect, and execute third-party machine learning weights (such as GGUF files from Hugging Face) and optionally connect to external MCP servers or OAuth model providers:

- **Model Licenses:** Each GGUF model or multimodal projector (`mmproj`) carries its own upstream license and acceptable-use policy (e.g., Llama Community License, Apache 2.0, MIT, Gemma Terms). You are solely responsible for reviewing and complying with the license of every model you download or run.
- **No Endorsement:** RatKing does not host, verify the training provenance of, or guarantee the factual accuracy or safety of third-party weights, community plugins, or external APIs.
- **GGUF Security Scanner:** The built-in passive GGUF structural scanner is a best-effort defense-in-depth tool to flag malformed headers, suspicious metadata blobs, or trailing bytes. It is **not** a substitute for antivirus software or cryptographic provenance verification.

## 4. Autonomous Code Execution, Git Worktrees & Host Safety

RatKing's coding-agent harness and multi-agent swarm can read files, edit code, run shell commands, and create or merge git worktrees on your local machine:

- **Your Responsibility:** You are solely responsible for reviewing diffs, configuring permission policies (`Allow` / `Ask` / `Deny`), writing `PreToolUse` safety hooks in `llamero.jsonc`, and auditing commands executed in your workspaces.
- **Backups & Version Control:** Although RatKing captures turn-level shadow git checkpoints and isolates swarm workers in separate git worktrees, always maintain independent backups and clean remote pushes for critical repositories.
- **Network Exposure:** In desktop mode, the optional web server (`:3000`) is disabled by default. If you manually enable LAN binding or an external tunnel in **Settings → Network & Tunnels**, you assume full responsibility for securing access to your machine and API endpoints.

## 5. Privacy & Zero Telemetry

RatKing collects **zero** usage analytics, prompt logs, model outputs, crash telemetry, or personally identifiable information. All sessions, checkpoints, configuration files (`models.yaml`, `llamero.jsonc`), and runtime logs (`.llamad/`) remain strictly on your local filesystem unless you explicitly configure a remote provider, tunnel, or Hugging Face download.

## 6. Acceptable Use

You agree not to use RatKing or its distribution site to:

1. Violate applicable local, national, or international laws.
2. Distribute malicious GGUF payloads, trojanized MCP servers, or supply-chain attacks under the RatKing name.
3. Misrepresent modified forks as official RatKing releases.

## 7. Disclaimer of Warranty & Limitation of Liability

RATKING IS PROVIDED **"AS IS"** AND **"AS AVAILABLE"**, WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, NON-INFRINGEMENT, OR HARDWARE SAFETY (INCLUDING GPU MEMORY OR THERMAL LIMITS).

IN NO EVENT SHALL THE RATKING AUTHORS OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING DATA LOSS, REPOSITORY CORRUPTION, HARDWARE STRESS, OR BUSINESS INTERRUPTION) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE.

## 8. Updates to These Terms

These Terms may be updated alongside new releases in the repository. Continued use of updated versions constitutes acceptance of the revised Terms.

---

- Full open-source license: [`LICENSE`](./LICENSE)
- Styled web version for GitHub Pages: [`docs/tos.html`](./docs/tos.html)
- Governance & sensitive-space modes: [`docs/MODES.md`](./docs/MODES.md)
