import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface InstalledCheckEntry {
  query: string;
  installed: boolean;
  locations: string[];
  details: string[];
}

export interface HostEnvironmentSummary {
  platform: string;
  osName: string;
  arch: string;
  homeDir: string;
  shell: string;
  displayServer: string;
  packageManagers: string[];
  osPackageManagers: string[];
  appPackageManagers: string[];
  languageManagers: string[];
  containerRuntimes: string[];
  standaloneAppDirs: string[];
  packageManagerGuide: string[];
  runtimes: string[];
}

let cachedEnrichedPath: string | null = null;
let cachedEnrichedPathAt = 0;
const PATH_CACHE_TTL_MS = 5 * 60 * 1000;

let cachedHostSummary: HostEnvironmentSummary | null = null;

function safeExecFile(
  bin: string,
  args: string[],
  env: NodeJS.ProcessEnv,
  timeoutMs = 2500,
  cwd?: string
): { ok: boolean; stdout: string; stderr: string } {
  try {
    const res = spawnSync(bin, args, {
      encoding: 'utf8',
      timeout: timeoutMs,
      env,
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 1024 * 1024,
    });
    return {
      ok: res.status === 0 && !res.error,
      stdout: (res.stdout || '').trim(),
      stderr: (res.stderr || '').trim(),
    };
  } catch {
    return { ok: false, stdout: '', stderr: '' };
  }
}

function collectExtraUserBinDirs(home: string): string[] {
  const candidates = [
    path.join(home, '.local', 'bin'),
    path.join(home, 'bin'),
    path.join(home, '.cargo', 'bin'),
    path.join(home, 'go', 'bin'),
    path.join(home, '.bun', 'bin'),
    path.join(home, '.deno', 'bin'),
    path.join(home, '.pyenv', 'shims'),
    path.join(home, '.pyenv', 'bin'),
    path.join(home, '.rbenv', 'shims'),
    path.join(home, '.asdf', 'shims'),
    path.join(home, '.mise', 'shims'),
    path.join(home, '.volta', 'bin'),
    path.join(home, '.fnm', 'current', 'bin'),
    path.join(home, '.npm-global', 'bin'),
    path.join(home, '.pnpm'),
    path.join(home, '.local', 'share', 'pnpm'),
    path.join(home, '.opencode', 'bin'),
    path.join(home, '.nix-profile', 'bin'),
    path.join(home, '.local', 'share', 'flatpak', 'exports', 'bin'),
    path.join(home, 'miniconda3', 'bin'),
    path.join(home, 'anaconda3', 'bin'),
    path.join(home, 'miniforge3', 'bin'),
    '/opt/homebrew/bin',
    '/opt/homebrew/sbin',
    '/home/linuxbrew/.linuxbrew/bin',
    '/home/linuxbrew/.linuxbrew/sbin',
    '/usr/local/bin',
    '/usr/local/sbin',
    '/usr/bin',
    '/usr/sbin',
    '/bin',
    '/sbin',
    '/var/lib/flatpak/exports/bin',
    '/snap/bin',
    '/run/current-system/sw/bin',
    '/nix/var/nix/profiles/default/bin',
  ];

  // Include newest installed nvm node bin if present
  const nvmDir = path.join(home, '.nvm', 'versions', 'node');
  try {
    if (fs.existsSync(nvmDir)) {
      const versions = fs
        .readdirSync(nvmDir)
        .filter((v) => v.startsWith('v'))
        .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
      for (const ver of versions.slice(0, 2)) {
        candidates.unshift(path.join(nvmDir, ver, 'bin'));
      }
    }
  } catch {
    // ignore
  }

  return candidates.filter((dir) => {
    try {
      return fs.existsSync(dir) && fs.statSync(dir).isDirectory();
    } catch {
      return false;
    }
  });
}

function probeUserLoginShellPath(): string[] {
  if (process.platform === 'win32' || process.env.LLAMERO_SKIP_SHELL_PROBE === '1') return [];
  const sh = [process.env.SHELL, '/bin/bash', '/bin/zsh'].find(
    (s): s is string => Boolean(s && s.startsWith('/') && fs.existsSync(s))
  );
  if (!sh) return [];

  // Tight timeout so slow user shell rc files never stall server startup or inference
  const res = safeExecFile(
    sh,
    ['-lc', 'printf "__LLAMERO_PATH__%s__END__" "$PATH"'],
    { ...process.env, BASH_ENV: '' },
    800
  );
  const match = res.stdout.match(/__LLAMERO_PATH__([\s\S]*?)__END__/);
  if (match && match[1]) {
    return match[1].split(path.delimiter).filter(Boolean);
  }
  return [];
}

/**
 * Returns a deduplicated PATH combining the current process PATH, the user's
 * login shell PATH, and standard user/distro/Flatpak/Homebrew/Nix/Cargo/Go/Node
 * binary directories so desktop/systemd launches never miss installed software.
 */
export function getEnrichedPath(): string {
  const now = Date.now();
  if (cachedEnrichedPath && now - cachedEnrichedPathAt < PATH_CACHE_TTL_MS) {
    return cachedEnrichedPath;
  }

  const seen = new Set<string>();
  const ordered: string[] = [];
  const pushDir = (dir: string) => {
    const trimmed = dir.trim();
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    ordered.push(trimmed);
  };

  for (const d of (process.env.PATH || '').split(path.delimiter)) pushDir(d);
  for (const d of probeUserLoginShellPath()) pushDir(d);
  for (const d of collectExtraUserBinDirs(os.homedir())) pushDir(d);

  cachedEnrichedPath = ordered.join(path.delimiter);
  cachedEnrichedPathAt = now;
  return cachedEnrichedPath;
}

/** Pre-warms enriched PATH and host summary cache off the critical startup path. */
export function warmHostEnvironment(): void {
  setImmediate(() => {
    try {
      getEnrichedPath();
      getHostEnvironmentSummary();
    } catch {
      // ignore background warm-up errors
    }
  });
}

export function getEnrichedEnv(extra?: Record<string, string>): NodeJS.ProcessEnv {
  return {
    ...process.env,
    ...(extra || {}),
    PATH: extra?.PATH
      ? `${extra.PATH}${path.delimiter}${getEnrichedPath()}`
      : getEnrichedPath(),
  };
}

export function findBinaryInPath(binaryName: string, envOverride?: NodeJS.ProcessEnv): string | null {
  const cleaned = binaryName.trim();
  if (!cleaned) return null;
  if (cleaned.includes('/') || cleaned.includes(path.sep)) {
    const expanded = cleaned.startsWith('~/')
      ? path.join(os.homedir(), cleaned.slice(2))
      : cleaned;
    try {
      fs.accessSync(expanded, fs.constants.X_OK);
      return expanded;
    } catch {
      return null;
    }
  }

  const pathVar = (envOverride?.PATH ?? getEnrichedPath()).split(path.delimiter);
  for (const dir of pathVar) {
    if (!dir) continue;
    const candidate = path.join(dir, cleaned);
    try {
      const st = fs.statSync(candidate);
      if (st.isFile()) {
        fs.accessSync(candidate, fs.constants.X_OK);
        return candidate;
      }
    } catch {
      // keep scanning
    }
  }
  return null;
}

function detectOsPrettyName(): string {
  if (process.platform === 'linux') {
    try {
      const raw = fs.readFileSync('/etc/os-release', 'utf8');
      const m = raw.match(/^PRETTY_NAME=(?:"([^"]+)"|([^\n]+))/m);
      if (m) return (m[1] || m[2] || '').trim();
    } catch {
      // fallback
    }
    return `Linux ${os.release()}`;
  }
  if (process.platform === 'darwin') {
    const res = safeExecFile('sw_vers', ['-productVersion'], getEnrichedEnv(), 1000);
    return res.ok && res.stdout ? `macOS ${res.stdout}` : `macOS (${os.release()})`;
  }
  return `${process.platform} ${os.release()}`;
}

export function getHostEnvironmentSummary(): HostEnvironmentSummary {
  if (cachedHostSummary) return cachedHostSummary;
  const env = getEnrichedEnv();
  const home = os.homedir();

  const osPmCandidates = ['dnf', 'rpm', 'apt', 'dpkg', 'pacman', 'zypper', 'nix', 'brew'];
  const appPmCandidates = ['flatpak', 'snap'];
  const langPmCandidates = ['npm', 'pnpm', 'yarn', 'bun', 'pip3', 'uv', 'cargo'];
  const containerCandidates = ['docker', 'podman'];
  const runtimeCandidates = [
    'node',
    'python3',
    'git',
    'go',
    'rustc',
    'java',
    'gcc',
    'clang',
    'cmake',
    'make',
    'rg',
    'fd',
    'jq',
    'curl',
    'ffmpeg',
    'llama-server',
  ];

  const osPackageManagers = osPmCandidates.filter((b) => Boolean(findBinaryInPath(b, env)));
  const appPackageManagers = appPmCandidates.filter((b) => Boolean(findBinaryInPath(b, env)));
  const languageManagers = langPmCandidates.filter((b) => Boolean(findBinaryInPath(b, env)));
  const containerRuntimes = containerCandidates.filter((b) => Boolean(findBinaryInPath(b, env)));
  const runtimes = runtimeCandidates.filter((b) => Boolean(findBinaryInPath(b, env)));

  const standaloneCandidates = [
    '/opt',
    '/usr/local/bin',
    path.join(home, '.local', 'bin'),
    path.join(home, 'bin'),
    path.join(home, 'Applications'),
    path.join(home, 'AppImages'),
    path.join(home, 'Android', 'Sdk'),
  ];
  const standaloneAppDirs = standaloneCandidates.filter((dir) => {
    try {
      return fs.existsSync(dir) && fs.statSync(dir).isDirectory();
    } catch {
      return false;
    }
  });

  const displayServer =
    process.platform === 'darwin'
      ? 'macos-gui'
      : process.env.WAYLAND_DISPLAY
        ? 'wayland'
        : process.env.DISPLAY
          ? 'x11'
          : 'headless';

  const packageManagerGuide: string[] = [];
  if (osPackageManagers.includes('dnf')) {
    packageManagerGuide.push(
      'OS packages (Fedora/RHEL): use `dnf` to install/search/remove system packages; `rpm` only queries (`rpm -qa`) or installs local `.rpm` files (never confuse `rpm` with `npm`).'
    );
  } else if (osPackageManagers.includes('apt')) {
    packageManagerGuide.push(
      'OS packages (Debian/Ubuntu): use `apt` to install/search/remove system packages; `dpkg` only queries (`dpkg -l`) or installs local `.deb` files.'
    );
  } else if (osPackageManagers.includes('pacman')) {
    packageManagerGuide.push(
      'OS packages (Arch): use `pacman` for system packages (check `pacman -Qs <name>`).'
    );
  } else if (osPackageManagers.includes('brew')) {
    packageManagerGuide.push('OS packages: use `brew` for Homebrew formulae and casks.');
  }
  if (appPackageManagers.includes('flatpak') || appPackageManagers.includes('snap')) {
    const parts: string[] = [];
    if (appPackageManagers.includes('flatpak')) {
      parts.push('`flatpak` (`flatpak list --app`, launch via `flatpak run <app-id>`)');
    }
    if (appPackageManagers.includes('snap')) {
      parts.push('`snap` (`snap list`, launch via `snap run <app>`)');
    }
    packageManagerGuide.push(
      `Sandboxed desktop apps: ${parts.join(' and ')} — many GUI apps are installed here instead of OS packages.`
    );
  }
  if (languageManagers.length > 0) {
    const langParts: string[] = [];
    const js = languageManagers.filter((m) => ['npm', 'pnpm', 'yarn', 'bun'].includes(m));
    const py = languageManagers.filter((m) => ['pip3', 'uv'].includes(m));
    if (js.length > 0) langParts.push(`Node/JS: ${js.join('/')}`);
    if (py.length > 0) langParts.push(`Python: ${py.join('/')} (prefer workspace .venv if present)`);
    if (languageManagers.includes('cargo')) langParts.push('Rust: cargo');
    packageManagerGuide.push(
      `Language package managers (project/runtime deps only, NOT OS packages): ${langParts.join(' | ')}.`
    );
  }
  if (standaloneAppDirs.length > 0) {
    packageManagerGuide.push(
      `Standalone/manual installs & AppImages may live in: ${standaloneAppDirs.join(', ')} or desktop launchers under ~/.local/share/applications and /usr/share/applications.`
    );
  }

  cachedHostSummary = {
    platform: process.platform,
    osName: detectOsPrettyName(),
    arch: process.arch,
    homeDir: home,
    shell: process.env.SHELL || '/bin/bash',
    displayServer,
    packageManagers: [...osPackageManagers, ...appPackageManagers, ...languageManagers],
    osPackageManagers,
    appPackageManagers,
    languageManagers,
    containerRuntimes,
    standaloneAppDirs,
    packageManagerGuide,
    runtimes,
  };
  return cachedHostSummary;
}

function detectWorkspacePythonBins(workspacePath?: string): string[] {
  const bins: string[] = [];
  if (workspacePath) {
    for (const rel of [
      '.venv/bin/python3',
      '.venv/bin/python',
      'venv/bin/python3',
      'venv/bin/python',
      'env/bin/python3',
    ]) {
      const candidate = path.join(workspacePath, rel);
      if (fs.existsSync(candidate)) bins.push(candidate);
    }
  }
  const sysPy = findBinaryInPath('python3') || findBinaryInPath('python');
  if (sysPy && !bins.includes(sysPy)) bins.push(sysPy);
  return bins;
}

function checkWorkspaceManifestDeps(
  query: string,
  workspacePath?: string
): { locations: string[]; details: string[] } {
  const locations: string[] = [];
  const details: string[] = [];
  if (!workspacePath || !fs.existsSync(workspacePath)) return { locations, details };
  const lower = query.toLowerCase();

  // Node package.json + node_modules
  const pkgPath = path.join(workspacePath, 'package.json');
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
        peerDependencies?: Record<string, string>;
      };
      const allDeps = {
        ...(pkg.dependencies || {}),
        ...(pkg.devDependencies || {}),
        ...(pkg.peerDependencies || {}),
      };
      for (const [dep, ver] of Object.entries(allDeps)) {
        if (dep.toLowerCase() === lower) {
          locations.push(pkgPath);
          details.push(`package.json dependency: ${dep}@${ver}`);
        }
      }
    } catch {
      // ignore invalid json
    }
  }
  const nmPath = path.join(workspacePath, 'node_modules', query);
  if (fs.existsSync(nmPath)) {
    locations.push(nmPath);
    details.push(`Installed in workspace node_modules/${query}`);
  }

  // Python pyproject.toml / requirements.txt
  for (const pyFile of ['pyproject.toml', 'requirements.txt']) {
    const full = path.join(workspacePath, pyFile);
    if (fs.existsSync(full)) {
      try {
        const text = fs.readFileSync(full, 'utf8');
        const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        if (new RegExp(`(^|[^a-zA-Z0-9_-])${escaped}([^a-zA-Z0-9_-]|$)`, 'i').test(text)) {
          locations.push(full);
          details.push(`Listed in ${pyFile}`);
        }
      } catch {
        // ignore
      }
    }
  }

  // Rust Cargo.toml
  const cargoPath = path.join(workspacePath, 'Cargo.toml');
  if (fs.existsSync(cargoPath)) {
    try {
      const text = fs.readFileSync(cargoPath, 'utf8');
      const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (new RegExp(`^\\s*${escaped}\\s*=`, 'im').test(text)) {
        locations.push(cargoPath);
        details.push(`Listed in Cargo.toml`);
      }
    } catch {
      // ignore
    }
  }

  return { locations, details };
}

/**
 * Safely checks whether applications, CLI binaries, distro packages, Flatpaks,
 * Homebrew formulae, Python packages, Node packages, or C/C++ shared libraries
 * are installed on this host or in the active workspace. Uses execFile/spawnSync
 * with argument arrays (zero shell interpolation).
 */
export function inspectInstalledTargets(
  rawNames: string[],
  options?: {
    kind?: 'any' | 'cli' | 'package' | 'python' | 'node' | 'library' | 'app';
    workspacePath?: string;
  }
): InstalledCheckEntry[] {
  const env = getEnrichedEnv();
  const kind = options?.kind || 'any';
  const workspacePath = options?.workspacePath;
  const names = rawNames
    .map((n) => n.trim())
    .filter((n) => n.length > 0 && n.length <= 128 && !/[\0\r\n]/.test(n))
    .slice(0, 16);

  const hasRpm = Boolean(findBinaryInPath('rpm', env));
  const hasDpkg = Boolean(findBinaryInPath('dpkg', env));
  const hasPacman = Boolean(findBinaryInPath('pacman', env));
  const hasBrew = Boolean(findBinaryInPath('brew', env));
  const hasFlatpak = Boolean(findBinaryInPath('flatpak', env));
  const hasSnap = Boolean(findBinaryInPath('snap', env));
  const hasPkgConfig = Boolean(findBinaryInPath('pkg-config', env));
  const hasLdconfig = Boolean(findBinaryInPath('ldconfig', env));
  const pythonBins = detectWorkspacePythonBins(workspacePath);

  // Pre-fetch flatpak list once if checking apps/packages
  let flatpakLines: string[] | null = null;
  const getFlatpakLines = () => {
    if (flatpakLines !== null) return flatpakLines;
    if (!hasFlatpak) {
      flatpakLines = [];
      return flatpakLines;
    }
    const res = safeExecFile('flatpak', ['list', '--columns=name,application,version'], env, 2500);
    flatpakLines = res.ok && res.stdout ? res.stdout.split('\n').filter(Boolean) : [];
    return flatpakLines;
  };

  let ldconfigCache: string | null = null;
  const getLdconfigCache = () => {
    if (ldconfigCache !== null) return ldconfigCache;
    if (!hasLdconfig) {
      ldconfigCache = '';
      return ldconfigCache;
    }
    const res = safeExecFile('ldconfig', ['-p'], env, 2000);
    ldconfigCache = res.ok ? res.stdout : '';
    return ldconfigCache;
  };

  const results: InstalledCheckEntry[] = [];

  for (const query of names) {
    const locations: string[] = [];
    const details: string[] = [];
    const lower = query.toLowerCase();

    // 1. CLI binary in enriched PATH (including ~/.local/bin, cargo, flatpak exports, homebrew, etc.)
    if (kind === 'any' || kind === 'cli' || kind === 'app') {
      const binPath = findBinaryInPath(query, env);
      if (binPath) {
        locations.push(binPath);
        details.push(`Executable found in PATH: ${binPath}`);
      }
      // Also check macOS /Applications/*.app or Linux .desktop entries
      if (process.platform === 'darwin') {
        for (const appDir of ['/Applications', path.join(os.homedir(), 'Applications')]) {
          try {
            if (fs.existsSync(appDir)) {
              for (const entry of fs.readdirSync(appDir)) {
                if (entry.toLowerCase().includes(lower) && entry.endsWith('.app')) {
                  const full = path.join(appDir, entry);
                  locations.push(full);
                  details.push(`macOS app bundle: ${full}`);
                }
              }
            }
          } catch {
            // ignore
          }
        }
      } else if (process.platform === 'linux') {
        for (const desktopDir of [
          '/usr/share/applications',
          '/usr/local/share/applications',
          path.join(os.homedir(), '.local/share/applications'),
          '/var/lib/flatpak/exports/share/applications',
          path.join(os.homedir(), '.local/share/flatpak/exports/share/applications'),
        ]) {
          try {
            if (!fs.existsSync(desktopDir)) continue;
            for (const entry of fs.readdirSync(desktopDir)) {
              if (entry.endsWith('.desktop') && entry.toLowerCase().includes(lower)) {
                const full = path.join(desktopDir, entry);
                locations.push(full);
                details.push(`Desktop application entry: ${entry}`);
                break;
              }
            }
          } catch {
            // ignore
          }
        }
      }
    }

    // 2. Workspace manifests & node_modules
    if (kind === 'any' || kind === 'node' || kind === 'python' || kind === 'library' || kind === 'package') {
      const ws = checkWorkspaceManifestDeps(query, workspacePath);
      locations.push(...ws.locations);
      details.push(...ws.details);
    }

    // 3. Python module / distribution check (system python3 & workspace venv)
    if ((kind === 'any' || kind === 'python' || kind === 'library') && pythonBins.length > 0) {
      const pyScript = `
import importlib.util, importlib.metadata, sys
q = sys.argv[1]
found = []
for cand in (q, q.replace('-', '_')):
    spec = importlib.util.find_spec(cand)
    if spec is not None:
        found.append('module:' + cand + '@' + str(spec.origin or 'built-in'))
        break
for cand in (q, q.replace('_', '-')):
    try:
        ver = importlib.metadata.version(cand)
        found.append('dist:' + cand + '==' + ver)
        break
    except Exception:
        pass
print('\\n'.join(found))
`;
      for (const pyBin of pythonBins.slice(0, 2)) {
        const res = safeExecFile(pyBin, ['-c', pyScript, query], env, 2500);
        if (res.ok && res.stdout) {
          for (const line of res.stdout.split('\n').filter(Boolean)) {
            details.push(`Python (${pyBin}): ${line}`);
          }
          locations.push(pyBin);
        }
      }
    }

    // 4. Distro / OS package managers & app sandboxes
    if (kind === 'any' || kind === 'package' || kind === 'app' || kind === 'library') {
      if (hasRpm) {
        const res = safeExecFile('rpm', ['-q', query], env, 2000);
        if (res.ok && res.stdout) {
          details.push(`RPM package: ${res.stdout}`);
        } else {
          // Check partial match via rpm -qa *query*
          const qa = safeExecFile('rpm', ['-qa', `*${query}*`], env, 2500);
          if (qa.ok && qa.stdout) {
            const matched = qa.stdout.split('\n').filter(Boolean).slice(0, 5);
            if (matched.length > 0) {
              details.push(`Matching RPM package(s): ${matched.join(', ')}`);
            }
          }
        }
      }
      if (hasDpkg) {
        const res = safeExecFile('dpkg-query', ['-W', '-f=${Status} ${Package} ${Version}\n', `*${query}*`], env, 2500);
        if (res.ok && res.stdout) {
          const installedPkgs = res.stdout
            .split('\n')
            .filter((l) => l.includes('install ok installed'))
            .slice(0, 5);
          if (installedPkgs.length > 0) {
            details.push(`Matching Debian package(s): ${installedPkgs.join('; ')}`);
          }
        }
      }
      if (hasPacman) {
        const res = safeExecFile('pacman', ['-Qs', query], env, 2000);
        if (res.ok && res.stdout) {
          const pkgs = res.stdout
            .split('\n')
            .filter((l) => l.startsWith('local/'))
            .slice(0, 5);
          if (pkgs.length > 0) {
            details.push(`Matching Pacman package(s): ${pkgs.join(', ')}`);
          }
        }
      }
      if (hasBrew) {
        const res = safeExecFile('brew', ['list', '--versions', query], env, 2500);
        if (res.ok && res.stdout) {
          details.push(`Homebrew: ${res.stdout}`);
        }
      }
      if (hasFlatpak) {
        const hits = getFlatpakLines()
          .filter((l) => l.toLowerCase().includes(lower))
          .slice(0, 4);
        if (hits.length > 0) {
          details.push(`Flatpak app(s): ${hits.join('; ')}`);
        }
      }
      if (hasSnap) {
        const res = safeExecFile('snap', ['list', query], env, 2000);
        if (res.ok && res.stdout) {
          const lines = res.stdout.split('\n').slice(1, 4);
          if (lines.length > 0) details.push(`Snap: ${lines.join('; ')}`);
        }
      }
    }

    // 5. Native C/C++ shared libraries (pkg-config & ldconfig)
    if (kind === 'any' || kind === 'library') {
      if (hasPkgConfig) {
        const res = safeExecFile('pkg-config', ['--modversion', query], env, 1500);
        if (res.ok && res.stdout) {
          details.push(`pkg-config ${query}: ${res.stdout}`);
        }
      }
      if (hasLdconfig) {
        const cache = getLdconfigCache();
        if (cache) {
          const libNeedle = lower.startsWith('lib') ? lower : `lib${lower}`;
          const matchedLibs = cache
            .split('\n')
            .filter((l) => l.toLowerCase().includes(libNeedle))
            .slice(0, 3)
            .map((l) => l.trim());
          if (matchedLibs.length > 0) {
            details.push(`Shared library (ldconfig): ${matchedLibs.join('; ')}`);
          }
        }
      }
    }

    // 6. Standalone installs (/opt, ~/Applications, ~/AppImages, AppImages) & .desktop launchers
    if (kind === 'any' || kind === 'app' || kind === 'cli') {
      const home = os.homedir();
      const standaloneScanDirs = [
        '/opt',
        path.join(home, 'Applications'),
        path.join(home, 'AppImages'),
        path.join(home, '.local', 'opt'),
      ];
      for (const baseDir of standaloneScanDirs) {
        try {
          if (!fs.existsSync(baseDir)) continue;
          const entries = fs.readdirSync(baseDir);
          for (const entryName of entries) {
            if (entryName.toLowerCase().includes(lower)) {
              const full = path.join(baseDir, entryName);
              locations.push(full);
              details.push(`Standalone install: ${full}`);
              if (locations.length >= 8) break;
            }
          }
        } catch {
          // ignore permission errors
        }
      }

      const desktopDirs = [
        path.join(home, '.local', 'share', 'applications'),
        '/usr/local/share/applications',
        '/usr/share/applications',
        '/var/lib/flatpak/exports/share/applications',
        path.join(home, '.local', 'share', 'flatpak', 'exports', 'share', 'applications'),
      ];
      let desktopHits = 0;
      for (const dDir of desktopDirs) {
        if (desktopHits >= 3) break;
        try {
          if (!fs.existsSync(dDir)) continue;
          for (const file of fs.readdirSync(dDir)) {
            if (!file.endsWith('.desktop')) continue;
            if (!file.toLowerCase().includes(lower)) continue;
            const full = path.join(dDir, file);
            try {
              const raw = fs.readFileSync(full, 'utf8');
              const nameMatch = raw.match(/^Name=(.+)$/m);
              const execMatch = raw.match(/^Exec=(.+)$/m);
              locations.push(full);
              details.push(
                `Desktop launcher (${file}): ${nameMatch ? nameMatch[1].trim() : file}${
                  execMatch ? ` -> Exec=${execMatch[1].trim().slice(0, 100)}` : ''
                }`
              );
              desktopHits += 1;
              if (desktopHits >= 3) break;
            } catch {
              // ignore unreadable desktop file
            }
          }
        } catch {
          // ignore
        }
      }
    }

    // 7. Global npm package check (when checking Node/JS packages)
    if (kind === 'any' || kind === 'node' || kind === 'package') {
      const npmBin = findBinaryInPath('npm', env);
      if (npmBin) {
        const rootRes = safeExecFile(npmBin, ['root', '-g'], env, 1500);
        if (rootRes.ok && rootRes.stdout) {
          const globalPkgDir = path.join(rootRes.stdout, query);
          if (fs.existsSync(globalPkgDir)) {
            locations.push(globalPkgDir);
            details.push(`Global npm package: ${globalPkgDir}`);
          }
        }
      }
    }

    const dedupLocations = Array.from(new Set(locations));
    const dedupDetails = Array.from(new Set(details));
    results.push({
      query,
      installed: dedupLocations.length > 0 || dedupDetails.length > 0,
      locations: dedupLocations,
      details: dedupDetails,
    });
  }

  return results;
}
