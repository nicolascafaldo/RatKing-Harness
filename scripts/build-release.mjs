#!/usr/bin/env node
/**
 * Builds the standalone downloadable Llamero application bundle at releases/llamero.zip.
 * Packages ONLY the standalone application (zero website code, assets, or download routes):
 *   - app-only dist/ (built from src/main.tsx)
 *   - esbuild-bundled server.mjs (with LLAMERO_STANDALONE_APP="true")
 *   - desktop/, extensions/, docs/, starter configs, and setup-fedora45.sh
 *   - dynamically derived package.json dependencies matching the exact package versions
 *     from the source repo for every external runtime module imported by server.mjs
 *
 * Optional flags / env vars for syncing from a Git repository before building:
 *   --git-repo <url>     (or LLAMERO_GIT_REPO)   Git remote URL or bare repo path
 *   --git-ref <ref>      (or LLAMERO_GIT_BRANCH) Branch / tag / ref to fetch (default: HEAD)
 *   --source-dir <path>                          Build from a specific local checkout
 */
import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeAppSourceFingerprint, FINGERPRINT_REL_PATH } from './releaseFingerprint.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const RELEASES_DIR = path.join(ROOT_DIR, 'releases');
const SYNCED_ARTIFACTS_DIR = path.join(RELEASES_DIR, 'synced');
const OUTPUT_ZIP = path.join(RELEASES_DIR, 'llamero.zip');
const FINGERPRINT_FILE = path.join(ROOT_DIR, FINGERPRINT_REL_PATH);
const META_FILE = path.join(RELEASES_DIR, '.llamero-release-meta.json');
const GIT_CACHE_DIR = path.join(ROOT_DIR, '.llamad', 'release-git-cache');
const GIT_DEPS_HASH_FILE = path.join(GIT_CACHE_DIR, '.llamero-deps.sha256');

const SAFE_GIT_REF_RE = /^[a-zA-Z0-9._\/-]{1,120}$/;

function parseArgs(argv) {
  const opts = {
    gitRepo: (process.env.LLAMERO_GIT_REPO || '').trim(),
    gitRef: (process.env.LLAMERO_GIT_BRANCH || '').trim(),
    sourceDir: '',
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--git-repo' && argv[i + 1]) {
      opts.gitRepo = argv[++i].trim();
    } else if (arg === '--git-ref' && argv[i + 1]) {
      opts.gitRef = argv[++i].trim();
    } else if (arg === '--source-dir' && argv[i + 1]) {
      opts.sourceDir = path.resolve(argv[++i].trim());
    }
  }
  return opts;
}

function validateGitRepoUrl(repoUrl) {
  if (!repoUrl || repoUrl.startsWith('-')) {
    throw new Error('Invalid Git repository URL.');
  }
  const isNetworkUrl =
    repoUrl.startsWith('https://') ||
    repoUrl.startsWith('http://') ||
    repoUrl.startsWith('ssh://') ||
    repoUrl.startsWith('git@');
  const isLocalPath = path.isAbsolute(repoUrl) && fs.existsSync(repoUrl);
  if (!isNetworkUrl && !isLocalPath) {
    throw new Error(
      `Unsupported Git repository target "${repoUrl}". Use https://, ssh://, git@, or an absolute local repo path.`
    );
  }
  return repoUrl;
}

function validateGitRef(ref) {
  if (!ref) return 'HEAD';
  if (ref.startsWith('-') || ref.includes('..') || !SAFE_GIT_REF_RE.test(ref)) {
    throw new Error(`Invalid Git ref "${ref}".`);
  }
  return ref;
}

function sanitizeRepoUrlForDisplay(repoUrl) {
  try {
    const parsed = new URL(repoUrl);
    if (parsed.username || parsed.password) {
      parsed.username = '';
      parsed.password = '';
    }
    return parsed.toString();
  } catch {
    return repoUrl;
  }
}

function buildGitArgs(baseArgs) {
  const token = (process.env.LLAMERO_GIT_TOKEN || process.env.GITHUB_TOKEN || '').trim();
  if (!token) return baseArgs;
  const authB64 = Buffer.from(`x-access-token:${token}`).toString('base64');
  return ['-c', `http.extraHeader=Authorization: Basic ${authB64}`, ...baseArgs];
}

function run(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, {
    cwd: opts.cwd || ROOT_DIR,
    stdio: 'inherit',
    ...opts,
  });
  if (res.status !== 0) {
    throw new Error(`Command failed (${res.status ?? 1}): ${cmd} ${args.join(' ')}`);
  }
}

function runCapture(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, {
    cwd: opts.cwd || ROOT_DIR,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    ...opts,
  });
  if (res.status !== 0) {
    const errOut = (res.stderr || res.stdout || '').trim();
    throw new Error(`Command failed (${res.status ?? 1}): ${cmd} ${args.join(' ')}${errOut ? `\n${errOut}` : ''}`);
  }
  return (res.stdout || '').trim();
}

function hashFiles(filePaths) {
  const h = crypto.createHash('sha256');
  for (const fp of filePaths) {
    if (fs.existsSync(fp)) {
      h.update(path.basename(fp));
      h.update(fs.readFileSync(fp));
    }
  }
  return h.digest('hex');
}

function syncGitCheckout(repoUrl, ref) {
  validateGitRepoUrl(repoUrl);
  const safeRef = validateGitRef(ref);
  fs.mkdirSync(path.dirname(GIT_CACHE_DIR), { recursive: true });

  const gitEnv = {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',
  };

  if (!fs.existsSync(path.join(GIT_CACHE_DIR, '.git'))) {
    console.log(`==> Cloning latest source from ${sanitizeRepoUrlForDisplay(repoUrl)}...`);
    fs.rmSync(GIT_CACHE_DIR, { recursive: true, force: true });
    const cloneArgs = ['clone', '--depth', '1'];
    if (safeRef !== 'HEAD') {
      cloneArgs.push('--branch', safeRef);
    }
    cloneArgs.push(repoUrl, GIT_CACHE_DIR);
    run('git', buildGitArgs(cloneArgs), { cwd: ROOT_DIR, env: gitEnv });
  } else {
    console.log(`==> Fetching latest commits from ${sanitizeRepoUrlForDisplay(repoUrl)} (${safeRef})...`);
    run('git', ['remote', 'set-url', 'origin', repoUrl], { cwd: GIT_CACHE_DIR, env: gitEnv });
    run('git', buildGitArgs(['fetch', '--depth', '1', 'origin', safeRef]), {
      cwd: GIT_CACHE_DIR,
      env: gitEnv,
    });
    run('git', ['reset', '--hard', 'FETCH_HEAD'], { cwd: GIT_CACHE_DIR, env: gitEnv });
    // Keep node_modules cached between builds unless package manifests change
    run('git', ['clean', '-fdx', '-e', 'node_modules', '-e', '.llamero-deps.sha256'], {
      cwd: GIT_CACHE_DIR,
      env: gitEnv,
    });
  }

  const commitSha = runCapture('git', ['rev-parse', 'HEAD'], { cwd: GIT_CACHE_DIR, env: gitEnv });

  // Install the newest packages declared in the synced git repository when package manifests change
  const depHash = hashFiles([
    path.join(GIT_CACHE_DIR, 'package.json'),
    path.join(GIT_CACHE_DIR, 'package-lock.json'),
    path.join(GIT_CACHE_DIR, 'bun.lock'),
  ]);
  const prevDepHash = fs.existsSync(GIT_DEPS_HASH_FILE)
    ? fs.readFileSync(GIT_DEPS_HASH_FILE, 'utf8').trim()
    : '';
  const hasNodeModules = fs.existsSync(path.join(GIT_CACHE_DIR, 'node_modules', '.bin', 'vite'));

  if (!hasNodeModules || depHash !== prevDepHash) {
    console.log('==> Installing newest packages from synced git repository...');
    const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    const installRes = spawnSync(npmCmd, ['install', '--no-audit', '--no-fund'], {
      cwd: GIT_CACHE_DIR,
      stdio: 'inherit',
      env: process.env,
    });
    if (installRes.status !== 0) {
      run(npmCmd, ['install', '--no-audit', '--no-fund', '--legacy-peer-deps'], {
        cwd: GIT_CACHE_DIR,
        env: process.env,
      });
    }
    fs.writeFileSync(GIT_DEPS_HASH_FILE, `${depHash}\n`, 'utf8');
  } else {
    console.log('==> Synced repository packages already up to date.');
  }

  return {
    sourceDir: GIT_CACHE_DIR,
    commitSha,
    ref: safeRef,
    repoUrl: sanitizeRepoUrlForDisplay(repoUrl),
  };
}

function copyDirFiltered(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (
      entry.name === '__pycache__' ||
      entry.name === '.DS_Store' ||
      entry.name.endsWith('.pyc') ||
      entry.name.endsWith('.pyo')
    ) {
      continue;
    }
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirFiltered(srcPath, destPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
      fs.chmodSync(destPath, fs.statSync(srcPath).mode);
    }
  }
}

function extractExternalPackageImportsFromMetafile(metafilePath) {
  const allowedDevOnly = new Set(['vite']);
  const meta = JSON.parse(fs.readFileSync(metafilePath, 'utf8'));
  const pkgs = new Set();

  for (const output of Object.values(meta.outputs || {})) {
    for (const imp of output.imports || []) {
      const spec = imp?.path;
      if (
        !spec ||
        !imp.external ||
        spec.startsWith('.') ||
        spec.startsWith('/') ||
        spec.startsWith('node:')
      ) {
        continue;
      }
      const pkgName = spec.startsWith('@')
        ? spec.split('/').slice(0, 2).join('/')
        : spec.split('/')[0];
      if (allowedDevOnly.has(pkgName)) continue;
      pkgs.add(pkgName);
    }
  }
  return [...pkgs].sort();
}

const cliOpts = parseArgs(process.argv.slice(2));
let sourceDir = cliOpts.sourceDir || ROOT_DIR;
let sourceMode = 'local-workspace';
let gitCommitSha = null;
let gitRef = cliOpts.gitRef || null;
let gitRepoDisplay = null;

if (cliOpts.gitRepo) {
  const synced = syncGitCheckout(cliOpts.gitRepo, cliOpts.gitRef);
  sourceDir = synced.sourceDir;
  sourceMode = 'git-remote';
  gitCommitSha = synced.commitSha;
  gitRef = synced.ref;
  gitRepoDisplay = synced.repoUrl;
} else if (fs.existsSync(path.join(sourceDir, '.git'))) {
  try {
    gitCommitSha = runCapture('git', ['rev-parse', 'HEAD'], { cwd: sourceDir });
    gitRef = runCapture('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: sourceDir });
  } catch {
    // ignore if git metadata is unavailable
  }
}

const resolveToolBin = (toolName) => {
  const sourceBin = path.join(sourceDir, 'node_modules', '.bin', toolName);
  if (fs.existsSync(sourceBin)) return sourceBin;
  const rootBin = path.join(ROOT_DIR, 'node_modules', '.bin', toolName);
  if (fs.existsSync(rootBin)) return rootBin;
  throw new Error(`Could not locate required build tool "${toolName}" in node_modules/.bin.`);
};

const VITE_BIN = resolveToolBin('vite');
const ESBUILD_BIN = resolveToolBin('esbuild');
const sourcePkg = JSON.parse(fs.readFileSync(path.join(sourceDir, 'package.json'), 'utf8'));
const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'llamero-release-'));
const stageRoot = path.join(tmpBase, 'llamero');
const serverMetafilePath = path.join(tmpBase, 'server-meta.json');

try {
  const stagedDist = path.join(stageRoot, 'dist');
  fs.mkdirSync(path.join(stageRoot, 'server'), { recursive: true });

  console.log(`==> Building standalone app UI from ${sourceDir} (excluding public website)...`);
  run(VITE_BIN, ['build'], {
    cwd: sourceDir,
    env: {
      ...process.env,
      LLAMERO_BUILD_TARGET: 'app',
      LLAMERO_OUT_DIR: stagedDist,
    },
  });

  console.log('==> Bundling standalone server.mjs (excluding public website routes)...');
  run(
    ESBUILD_BIN,
    [
      path.join(sourceDir, 'server.ts'),
      '--bundle',
      '--platform=node',
      '--format=esm',
      '--packages=external',
      '--minify-syntax',
      '--define:process.env.LLAMERO_STANDALONE_APP="true"',
      `--metafile=${serverMetafilePath}`,
      `--outfile=${path.join(stageRoot, 'server.mjs')}`,
    ],
    { cwd: sourceDir }
  );

  console.log('==> Staging standalone application files...');
  copyDirFiltered(path.join(sourceDir, 'desktop'), path.join(stageRoot, 'desktop'));
  copyDirFiltered(path.join(sourceDir, 'extensions'), path.join(stageRoot, 'extensions'));
  copyDirFiltered(path.join(sourceDir, 'docs'), path.join(stageRoot, 'docs'));

  fs.copyFileSync(
    path.join(sourceDir, 'server', 'mockLlamaChild.mjs'),
    path.join(stageRoot, 'server', 'mockLlamaChild.mjs')
  );

  const rootFiles = [
    '.env.example',
    'AGENTS.md',
    'README.md',
    'README-STORE.md',
    'llamero.jsonc',
    'models.yaml',
  ];
  for (const file of rootFiles) {
    const src = path.join(sourceDir, file);
    if (fs.existsSync(src)) {
      fs.copyFileSync(src, path.join(stageRoot, file));
    }
  }

  const setupSrc = path.join(sourceDir, 'scripts', 'setup-fedora45.sh');
  const setupDst = path.join(stageRoot, 'setup-fedora45.sh');
  fs.copyFileSync(setupSrc, setupDst);
  fs.chmodSync(setupDst, 0o755);

  // Dynamically derive ALL runtime dependencies imported by server.mjs directly from esbuild's AST metafile + source repo package.json
  const importedPackages = extractExternalPackageImportsFromMetafile(serverMetafilePath);
  const allSourceDeps = {
    ...(sourcePkg.devDependencies || {}),
    ...(sourcePkg.dependencies || {}),
  };

  const bundleDependencies = {};
  const missingFromSourcePkg = [];
  for (const pkgName of importedPackages) {
    const versionSpec = allSourceDeps[pkgName];
    if (!versionSpec) {
      missingFromSourcePkg.push(pkgName);
    } else {
      bundleDependencies[pkgName] = versionSpec;
    }
  }
  if (missingFromSourcePkg.length > 0) {
    throw new Error(
      `Standalone server.mjs imports package(s) missing from source package.json: ${missingFromSourcePkg.join(', ')}`
    );
  }

  const bundlePkg = {
    name: 'llamero',
    version: sourcePkg.version && sourcePkg.version !== '0.0.0' ? sourcePkg.version : '1.0.0',
    private: true,
    type: 'module',
    main: 'desktop/main.mjs',
    scripts: {
      start: 'node desktop/launch.mjs',
      desktop: 'node desktop/launch.mjs',
      server: 'node server.mjs',
    },
    dependencies: bundleDependencies,
  };

  fs.writeFileSync(
    path.join(stageRoot, 'package.json'),
    `${JSON.stringify(bundlePkg, null, 2)}\n`,
    'utf8'
  );

  fs.mkdirSync(RELEASES_DIR, { recursive: true });
  const tmpZip = path.join(RELEASES_DIR, '.llamero.zip.tmp');
  if (fs.existsSync(tmpZip)) fs.unlinkSync(tmpZip);

  console.log('==> Compressing releases/llamero.zip...');
  const pyZipScript = `
import os, sys, zipfile
src_base, out_zip = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(out_zip, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
    for root, dirs, files in os.walk(src_base):
        dirs.sort()
        files.sort()
        for fname in files:
            full = os.path.join(root, fname)
            rel = os.path.relpath(full, src_base)
            st = os.stat(full)
            zi = zipfile.ZipInfo.from_file(full, rel)
            zi.compress_type = zipfile.ZIP_DEFLATED
            zi.external_attr = (st.st_mode & 0xFFFF) << 16
            with open(full, 'rb') as fh:
                zf.writestr(zi, fh.read())
`;
  execFileSync('python3', ['-c', pyZipScript, tmpBase, tmpZip], { stdio: 'inherit' });
  fs.renameSync(tmpZip, OUTPUT_ZIP);

  // When built from a remote git repo, also mirror standalone starter artifacts so /downloads/* stays in sync
  if (sourceMode === 'git-remote') {
    fs.mkdirSync(SYNCED_ARTIFACTS_DIR, { recursive: true });
    fs.copyFileSync(setupSrc, path.join(SYNCED_ARTIFACTS_DIR, 'setup-fedora45.sh'));
    fs.chmodSync(path.join(SYNCED_ARTIFACTS_DIR, 'setup-fedora45.sh'), 0o755);
    for (const cfgFile of ['models.yaml', 'llamero.jsonc']) {
      const cfgSrc = path.join(sourceDir, cfgFile);
      if (fs.existsSync(cfgSrc)) {
        fs.copyFileSync(cfgSrc, path.join(SYNCED_ARTIFACTS_DIR, cfgFile));
      }
    }
  } else if (fs.existsSync(SYNCED_ARTIFACTS_DIR)) {
    fs.rmSync(SYNCED_ARTIFACTS_DIR, { recursive: true, force: true });
  }

  const stamp =
    sourceMode === 'git-remote' && gitCommitSha
      ? `git:${gitCommitSha}`
      : computeAppSourceFingerprint(sourceDir);
  fs.writeFileSync(FINGERPRINT_FILE, `${stamp}\n`, 'utf8');

  const releaseMeta = {
    sourceMode,
    commitSha: gitCommitSha,
    shortSha: gitCommitSha ? gitCommitSha.slice(0, 7) : null,
    ref: gitRef,
    repoUrl: gitRepoDisplay,
    builtAt: new Date().toISOString(),
    dependencies: bundleDependencies,
  };
  fs.writeFileSync(META_FILE, `${JSON.stringify(releaseMeta, null, 2)}\n`, 'utf8');

  const stat = fs.statSync(OUTPUT_ZIP);
  console.log(
    `==> Built ${OUTPUT_ZIP} (${(stat.size / (1024 * 1024)).toFixed(2)} MB) ` +
      `[mode=${sourceMode}${releaseMeta.shortSha ? `, commit=${releaseMeta.shortSha}` : ''}, ` +
      `deps=${Object.keys(bundleDependencies).join(', ')}]`
  );
} finally {
  fs.rmSync(tmpBase, { recursive: true, force: true });
}
