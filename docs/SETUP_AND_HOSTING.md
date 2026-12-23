# Setup, Packaging & GitHub Pages Hosting

---

## 1. Local Installation

### Linux / macOS / Windows (From Source)

```bash
git clone https://github.com/<your-org>/ratking.git
cd ratking
npm install
```

Copy `.env.example` to `.env` if you want to customize `PORT`, `HOST`, `LLAMA_SERVER_BIN`, or `HF_TOKEN` (for gated Hugging Face models):

```bash
cp .env.example .env
```

Launch in your preferred mode:

```bash
# Standalone Electron desktop app (recommended — private loopback bridge)
npm run desktop

# Local HTTP + Web UI server on http://127.0.0.1:3000
npm run dev
```

### Fedora 45 One-Shot Installer

The automated setup script detects your GPU (NVIDIA CUDA, AMD ROCm/Vulkan, or CPU), installs build dependencies, compiles `llama.cpp`, and installs a desktop launcher:

```bash
chmod +x scripts/setup-fedora45.sh
./scripts/setup-fedora45.sh
```

---

## 2. Building Standalone Release Bundles

To produce a portable application archive (`releases/llamero.zip`) containing the compiled SPA, bundled `server.mjs`, desktop launcher, starter configs, and setup script:

```bash
npm run package:release
```

To verify all checks before cutting a release:

```bash
npm run lint
npm run test:unit
npm run build
npm run build:app
```

---

## 3. Publishing the Punk-Zine Site on GitHub Pages

RatKing ships a complete, zero-dependency static punk-zine website inside `docs/` (plus a root `downloads.html`) that visually matches the desktop application — complete with the multilingual rat-tabloid collage backdrop, live 3-theme switcher (**Anarchy Zine**, **Xerox Flyer**, **Toxic Pit**), application screenshots, interactive OS install tabs, Terms of Service, and Apache 2.0 License.

### Enable GitHub Pages (Recommended: `/docs` Folder)

1. Push your repository to GitHub.
2. Open **Settings → Pages** in your GitHub repository.
3. Under **Build and deployment**, set:
   - **Source**: `Deploy from a branch`
   - **Branch**: `main`
   - **Folder**: `/docs`
4. Click **Save**.

GitHub Pages will serve:
- `https://<username>.github.io/<repo>/` (`docs/index.html`)
- `https://<username>.github.io/<repo>/downloads.html` (`docs/downloads.html`)
- `https://<username>.github.io/<repo>/tos.html` (`docs/tos.html`)
- `https://<username>.github.io/<repo>/license.html` (`docs/license.html`)

### Automatic Download Link Detection

`docs/assets/ratking-site.js` automatically detects your GitHub repository owner and name when hosted on `*.github.io/<repo>` and wires the download buttons straight to your repository's **GitHub Releases** (`releases/latest`), raw setup script (`scripts/setup-fedora45.sh`), and starter configs (`models.yaml`, `llamero.jsonc`). You can also override it via `data-github-repo="owner/repo"` on `<body>` if using a custom domain.

---

## 4. Optional LAN & Tunnel Access

In Electron desktop mode, the external web server is **OFF** by default. To access RatKing from another machine on your local network or through a tunnel:

1. Open **Settings → Network & Tunnels**.
2. Start the web server manually and select loopback (`127.0.0.1`) or LAN (`0.0.0.0`).
3. Always protect LAN/tunneled instances with your firewall or private mesh VPN (e.g., Tailscale / WireGuard).
