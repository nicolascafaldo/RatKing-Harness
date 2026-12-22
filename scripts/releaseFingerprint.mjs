import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const APP_BUNDLE_INPUTS = [
  'src',
  'server',
  'server.ts',
  'shared',
  'desktop',
  'extensions',
  'docs',
  'scripts/setup-fedora45.sh',
  'scripts/build-release.mjs',
  'scripts/releaseFingerprint.mjs',
  'models.yaml',
  'llamero.jsonc',
  'package.json',
  '.env.example',
  'README.md',
  'AGENTS.md',
  'vite.config.ts',
];

export const FINGERPRINT_REL_PATH = 'releases/.llamero-source.sha256';

function collectFiles(rootDir, absTarget, out) {
  let stat;
  try {
    stat = fs.statSync(absTarget);
  } catch {
    return;
  }
  if (stat.isFile()) {
    out.push({ absPath: absTarget, relPath: path.relative(rootDir, absTarget) });
    return;
  }
  if (!stat.isDirectory()) return;

  let entries;
  try {
    entries = fs.readdirSync(absTarget, { withFileTypes: true });
  } catch {
    return;
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (
      entry.name === 'node_modules' ||
      entry.name === '__pycache__' ||
      entry.name === '.git' ||
      entry.name === '.DS_Store' ||
      entry.name.endsWith('.pyc') ||
      entry.name.endsWith('.pyo')
    ) {
      continue;
    }
    collectFiles(rootDir, path.join(absTarget, entry.name), out);
  }
}

/**
 * Computes a deterministic SHA-256 fingerprint of all standalone app inputs.
 * Immune to mtime resets during container restores or git checkouts.
 */
export function computeAppSourceFingerprint(rootDir, fileHashCache) {
  const files = [];
  for (const rel of APP_BUNDLE_INPUTS) {
    collectFiles(rootDir, path.join(rootDir, rel), files);
  }
  files.sort((a, b) => a.relPath.localeCompare(b.relPath));

  const rootHash = crypto.createHash('sha256');
  for (const file of files) {
    let stat;
    try {
      stat = fs.statSync(file.absPath);
    } catch {
      continue;
    }
    let fileDigest;
    const cached = fileHashCache?.get(file.absPath);
    if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
      fileDigest = cached.sha256;
    } else {
      const buf = fs.readFileSync(file.absPath);
      fileDigest = crypto.createHash('sha256').update(buf).digest('hex');
      fileHashCache?.set(file.absPath, {
        mtimeMs: stat.mtimeMs,
        size: stat.size,
        sha256: fileDigest,
      });
    }
    rootHash.update(`${file.relPath}:${fileDigest}\n`);
  }
  return rootHash.digest('hex');
}
