import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { GitChangeFile, WorkspaceEntry } from '../shared/harnessTypes.ts';

import { findBinaryInPath, getEnrichedEnv } from './hostEnvironment.ts';

const IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'dist-app',
  '.llamad',
  '.next',
  'target',
  '__pycache__',
  '.venv',
  'venv',
  '.cache',
]);

const BINARY_EXTENSIONS = new Set([
  '.gguf',
  '.bin',
  '.safetensors',
  '.pt',
  '.pth',
  '.onnx',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.ico',
  '.woff',
  '.woff2',
  '.ttf',
  '.otf',
  '.eot',
  '.pdf',
  '.zip',
  '.tar',
  '.gz',
  '.xz',
  '.7z',
  '.mp3',
  '.mp4',
  '.wav',
  '.ogg',
  '.webm',
  '.so',
  '.dylib',
  '.dll',
  '.exe',
  '.o',
  '.a',
]);

const MAX_FILE_READ_BYTES = 512 * 1024;
const MAX_TREE_NODES = 600;
const MAX_TREE_DEPTH = 4;

export function resolveWorkspaceRoot(workspacePath: string): string {
  const resolved = path.resolve(workspacePath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`Workspace folder does not exist: ${resolved}`);
  }
  const stat = fs.statSync(resolved);
  if (!stat.isDirectory()) {
    throw new Error(`Workspace path is not a directory: ${resolved}`);
  }
  return fs.realpathSync(resolved);
}

/**
 * Strictly confines any requested relative or absolute file path inside the workspace root.
 * Blocks `..` traversal and symlink escapes.
 */
export function resolveConfinedWorkspacePath(
  workspacePath: string,
  targetPath: string,
  allowNewFile = false
): { root: string; absolutePath: string; relativePath: string } {
  const root = resolveWorkspaceRoot(workspacePath);
  const cleanedTarget = targetPath.trim();
  const candidate =
    !cleanedTarget || cleanedTarget === '.' || cleanedTarget === './'
      ? root
      : path.isAbsolute(cleanedTarget)
        ? path.resolve(cleanedTarget)
        : path.resolve(root, cleanedTarget);

  const relCheck = path.relative(root, candidate);
  if (relCheck.startsWith('..') || path.isAbsolute(relCheck)) {
    throw new Error(`Access denied: "${targetPath}" is outside the active workspace (${root}).`);
  }

  if (fs.existsSync(candidate)) {
    const real = fs.realpathSync(candidate);
    const realRel = path.relative(root, real);
    if (realRel.startsWith('..') || path.isAbsolute(realRel)) {
      throw new Error(`Access denied: symlink "${targetPath}" escapes the active workspace.`);
    }
    return {
      root,
      absolutePath: real,
      relativePath: realRel.split(path.sep).join('/'),
    };
  }

  if (!allowNewFile) {
    throw new Error(`File or directory not found in workspace (${root}): ${targetPath}`);
  }

  // Verify the nearest existing ancestor stays inside workspace root
  let ancestor = path.dirname(candidate);
  while (!fs.existsSync(ancestor)) {
    const parent = path.dirname(ancestor);
    if (parent === ancestor) break;
    ancestor = parent;
  }
  const realAncestor = fs.realpathSync(ancestor);
  const ancestorRel = path.relative(root, realAncestor);
  if (ancestorRel.startsWith('..') || path.isAbsolute(ancestorRel)) {
    throw new Error(`Access denied: target directory for "${targetPath}" escapes workspace.`);
  }

  return {
    root,
    absolutePath: candidate,
    relativePath: relCheck.split(path.sep).join('/'),
  };
}

function compileSimpleGlob(pattern: string): RegExp {
  const normalized = pattern.trim().replace(/\\/g, '/').replace(/^\.\//, '');
  const escaped = normalized
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*\//g, '::GLOBSTAR_SLASH::')
    .replace(/\*\*/g, '::GLOBSTAR::')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '[^/]')
    .replace(/::GLOBSTAR_SLASH::/g, '(?:.*/)?')
    .replace(/::GLOBSTAR::/g, '.*');
  return new RegExp(`^${escaped}$`, 'i');
}

export function listWorkspaceTree(workspacePath: string): WorkspaceEntry[] {
  const root = resolveWorkspaceRoot(workspacePath);
  let visited = 0;

  const walk = (dir: string, depth: number): WorkspaceEntry[] => {
    if (depth > MAX_TREE_DEPTH || visited >= MAX_TREE_NODES) return [];
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return [];
    }

    entries.sort((a, b) => {
      if (a.isDirectory() && !b.isDirectory()) return -1;
      if (!a.isDirectory() && b.isDirectory()) return 1;
      return a.name.localeCompare(b.name);
    });

    const out: WorkspaceEntry[] = [];
    for (const entry of entries) {
      if (visited >= MAX_TREE_NODES) break;
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory() && IGNORED_DIRS.has(entry.name)) continue;

      const abs = path.join(dir, entry.name);
      const rel = path.relative(root, abs).split(path.sep).join('/');
      visited += 1;

      if (entry.isDirectory()) {
        out.push({
          name: entry.name,
          relativePath: rel,
          type: 'dir',
          children: walk(abs, depth + 1),
        });
      } else if (entry.isFile()) {
        let sizeBytes = 0;
        try {
          sizeBytes = fs.statSync(abs).size;
        } catch {
          // ignore
        }
        out.push({
          name: entry.name,
          relativePath: rel,
          type: 'file',
          sizeBytes,
        });
      }
    }
    return out;
  };

  return walk(root, 0);
}

/**
 * Lists directories and files inside the workspace root or any requested subdirectory.
 * Supports configurable depth so models can navigate large repos without blind truncation.
 */
export function listWorkspaceDirectory(
  workspacePath: string,
  options?: {
    subPath?: string;
    depth?: number;
    maxEntries?: number;
    includeIgnored?: boolean;
  }
): {
  baseRelative: string;
  entries: Array<{ path: string; type: 'dir' | 'file'; sizeBytes?: number }>;
  totalDiscovered: number;
  truncated: boolean;
} {
  const sub = options?.subPath?.trim() || '.';
  const { root, absolutePath, relativePath } = resolveConfinedWorkspacePath(workspacePath, sub, false);
  const stat = fs.statSync(absolutePath);
  if (!stat.isDirectory()) {
    return {
      baseRelative: relativePath || '.',
      entries: [{ path: relativePath, type: 'file', sizeBytes: stat.size }],
      totalDiscovered: 1,
      truncated: false,
    };
  }

  const maxDepth = Math.max(1, Math.min(8, options?.depth ?? (sub === '.' ? 2 : 3)));
  const maxEntries = Math.max(20, Math.min(500, options?.maxEntries ?? 200));
  const includeIgnored = Boolean(options?.includeIgnored);
  const results: Array<{ path: string; type: 'dir' | 'file'; sizeBytes?: number }> = [];
  let totalDiscovered = 0;

  const walk = (dir: string, currentDepth: number) => {
    if (currentDepth > maxDepth) return;
    let dirents: fs.Dirent[];
    try {
      dirents = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    dirents.sort((a, b) => {
      if (a.isDirectory() && !b.isDirectory()) return -1;
      if (!a.isDirectory() && b.isDirectory()) return 1;
      return a.name.localeCompare(b.name);
    });

    for (const d of dirents) {
      const abs = path.join(dir, d.name);
      let isDir = d.isDirectory();
      let isFile = d.isFile();
      if (d.isSymbolicLink()) {
        try {
          const targetReal = fs.realpathSync(abs);
          const relReal = path.relative(root, targetReal);
          if (relReal.startsWith('..') || path.isAbsolute(relReal)) continue;
          const st = fs.statSync(targetReal);
          isDir = st.isDirectory();
          isFile = st.isFile();
        } catch {
          continue;
        }
      }

      if (isDir && !includeIgnored && IGNORED_DIRS.has(d.name)) continue;

      const rel = path.relative(root, abs).split(path.sep).join('/');
      totalDiscovered += 1;

      if (results.length < maxEntries) {
        if (isDir) {
          results.push({ path: `${rel}/`, type: 'dir' });
        } else if (isFile) {
          let sizeBytes = 0;
          try {
            sizeBytes = fs.statSync(abs).size;
          } catch {
            // ignore
          }
          results.push({ path: rel, type: 'file', sizeBytes });
        }
      }

      if (isDir && currentDepth < maxDepth) {
        walk(abs, currentDepth + 1);
      }
    }
  };

  walk(absolutePath, 1);

  return {
    baseRelative: relativePath || '.',
    entries: results,
    totalDiscovered,
    truncated: totalDiscovered > results.length,
  };
}

/**
 * Deeply locates files across the entire workspace (up to depth 12 / 12,000 files)
 * matching a glob pattern (`*.tsx`, `**\/mcp*`) or case-insensitive filename/path substring.
 */
export function findWorkspaceFiles(
  workspacePath: string,
  options?: {
    pattern?: string;
    subPath?: string;
    maxResults?: number;
  }
): {
  baseRelative: string;
  matches: string[];
  totalMatched: number;
  scannedFiles: number;
} {
  const sub = options?.subPath?.trim() || '.';
  const { root, absolutePath, relativePath } = resolveConfinedWorkspacePath(workspacePath, sub, false);
  const rawPattern = (options?.pattern || '').trim();
  const maxResults = Math.max(10, Math.min(4000, options?.maxResults ?? 120));

  const isGlob = /[*?]/.test(rawPattern);
  const globRe = isGlob ? compileSimpleGlob(rawPattern) : null;
  const globBasenameRe = isGlob && !rawPattern.includes('/') ? compileSimpleGlob(rawPattern) : null;
  const lowerNeedle = rawPattern.toLowerCase();

  const matches: string[] = [];
  let totalMatched = 0;
  let scannedFiles = 0;
  const maxScanned = 12000;
  const maxDepth = 12;

  const walk = (dir: string, depth: number) => {
    if (depth > maxDepth || scannedFiles >= maxScanned) return;
    let dirents: fs.Dirent[];
    try {
      dirents = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const d of dirents) {
      if (scannedFiles >= maxScanned) break;
      if (d.isSymbolicLink()) continue;
      const abs = path.join(dir, d.name);
      if (d.isDirectory()) {
        // Only skip ignored directories when traversing from above (if user explicitly passed subPath into one, walk it)
        if (IGNORED_DIRS.has(d.name)) continue;
        walk(abs, depth + 1);
      } else if (d.isFile()) {
        scannedFiles += 1;
        const rel = path.relative(root, abs).split(path.sep).join('/');
        const matched = !rawPattern
          ? true
          : isGlob
            ? Boolean(globRe?.test(rel) || globBasenameRe?.test(d.name))
            : rel.toLowerCase().includes(lowerNeedle);
        if (matched) {
          totalMatched += 1;
          if (matches.length < maxResults) {
            matches.push(rel);
          }
        }
      }
    }
  };

  if (fs.statSync(absolutePath).isFile()) {
    matches.push(relativePath);
    totalMatched = 1;
    scannedFiles = 1;
  } else {
    walk(absolutePath, 0);
  }

  matches.sort((a, b) => a.localeCompare(b));
  return {
    baseRelative: relativePath || '.',
    matches,
    totalMatched,
    scannedFiles,
  };
}

export function flattenWorkspaceFiles(entries: WorkspaceEntry[]): string[] {
  const result: string[] = [];
  const visit = (nodes: WorkspaceEntry[]) => {
    for (const node of nodes) {
      if (node.type === 'file') {
        result.push(node.relativePath);
      } else if (node.children) {
        visit(node.children);
      }
    }
  };
  visit(entries);
  return result;
}

export function readWorkspaceFile(
  workspacePath: string,
  targetPath: string,
  options?: { startLine?: number; endLine?: number }
): {
  relativePath: string;
  content: string;
  truncated: boolean;
  lineCount: number;
  startLine: number;
  endLine: number;
} {
  const { absolutePath, relativePath } = resolveConfinedWorkspacePath(workspacePath, targetPath, false);
  const stat = fs.statSync(absolutePath);
  if (!stat.isFile()) {
    throw new Error(`Not a file (it is a directory — use list_files with path="${relativePath || '.'}" instead): ${relativePath}`);
  }
  const fileTruncated = stat.size > MAX_FILE_READ_BYTES;
  const fd = fs.openSync(absolutePath, 'r');
  let rawContent = '';
  try {
    const len = Math.min(stat.size, MAX_FILE_READ_BYTES);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, 0);
    rawContent = buf.toString('utf8');
  } finally {
    fs.closeSync(fd);
  }

  const allLines = rawContent.split('\n');
  const totalLines = allLines.length;
  const reqStart =
    typeof options?.startLine === 'number' && Number.isFinite(options.startLine) && options.startLine > 0
      ? Math.min(totalLines, Math.floor(options.startLine))
      : 1;
  const reqEnd =
    typeof options?.endLine === 'number' && Number.isFinite(options.endLine) && options.endLine >= reqStart
      ? Math.min(totalLines, Math.floor(options.endLine))
      : totalLines;

  const sliced = allLines.slice(reqStart - 1, reqEnd);
  return {
    relativePath,
    content: sliced.join('\n'),
    truncated: fileTruncated || reqEnd < totalLines,
    lineCount: totalLines,
    startLine: reqStart,
    endLine: reqEnd,
  };
}

export function buildSimpleUnifiedDiff(
  relativePath: string,
  before: string,
  after: string
): string {
  const oldLines = before.split('\n');
  const newLines = after.split('\n');
  const out: string[] = [`--- a/${relativePath}`, `+++ b/${relativePath}`];
  const maxLen = Math.max(oldLines.length, newLines.length);
  let shownChanges = 0;

  for (let i = 0; i < maxLen; i++) {
    const a = oldLines[i];
    const b = newLines[i];
    if (a === b) continue;
    out.push(`@@ line ${i + 1} @@`);
    if (a !== undefined) out.push(`- ${a}`);
    if (b !== undefined) out.push(`+ ${b}`);
    shownChanges += 1;
    if (shownChanges >= 60) {
      out.push('... (diff truncated)');
      break;
    }
  }
  return out.join('\n');
}

export function writeWorkspaceFile(
  workspacePath: string,
  targetPath: string,
  content: string
): { relativePath: string; diffPreview: string; created: boolean } {
  const { absolutePath, relativePath } = resolveConfinedWorkspacePath(workspacePath, targetPath, true);
  const existed = fs.existsSync(absolutePath);
  const before = existed ? fs.readFileSync(absolutePath, 'utf8') : '';
  fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
  fs.writeFileSync(absolutePath, content, 'utf8');
  return {
    relativePath,
    diffPreview: buildSimpleUnifiedDiff(relativePath, before, content),
    created: !existed,
  };
}

export function patchWorkspaceFile(
  workspacePath: string,
  targetPath: string,
  oldText: string,
  newText: string
): { relativePath: string; diffPreview: string } {
  const { absolutePath, relativePath } = resolveConfinedWorkspacePath(workspacePath, targetPath, false);
  const before = fs.readFileSync(absolutePath, 'utf8');
  if (!before.includes(oldText)) {
    throw new Error(`Could not find target snippet in ${relativePath}. Read the exact lines with read_file first.`);
  }
  const after = before.replace(oldText, newText);
  fs.writeFileSync(absolutePath, after, 'utf8');
  return {
    relativePath,
    diffPreview: buildSimpleUnifiedDiff(relativePath, before, after),
  };
}

export function searchWorkspaceText(
  workspacePath: string,
  query: string,
  maxMatchesOrOptions:
    | number
    | {
        subPath?: string;
        glob?: string;
        regex?: boolean;
        maxMatches?: number;
      } = 60
): Array<{ file: string; line: number; text: string }> {
  const q = query.trim();
  if (!q) return [];

  const opts =
    typeof maxMatchesOrOptions === 'number'
      ? { maxMatches: maxMatchesOrOptions }
      : maxMatchesOrOptions || {};
  const maxMatches = Math.max(5, Math.min(200, opts.maxMatches ?? 60));
  const sub = opts.subPath?.trim() || '.';
  const { root, absolutePath } = resolveConfinedWorkspacePath(workspacePath, sub, false);
  const globPattern = opts.glob?.trim() || '';

  // Auto-detect regex syntax when caller passes regex patterns like `foo|bar` or `fn\s+\w+`
  // Guard against overly long or nested-quantifier patterns that could cause catastrophic backtracking in JS fallback
  const looksLikeRegex = opts.regex === true || /\\(?:s|d|w|b)|[|()[\]^$+?]|(?<!\\)\.\*/.test(q);
  const unsafeBacktracking = q.length > 200 || /\([^)]*[+*][^)]*\)[+*?]/.test(q);
  let compiledRegex: RegExp | null = null;
  if (looksLikeRegex && opts.regex !== false && !unsafeBacktracking) {
    try {
      compiledRegex = new RegExp(q, 'i');
    } catch {
      compiledRegex = null;
    }
  }

  // Fast path: use ripgrep (`rg`) when installed on the host for deep, instant search
  const env = getEnrichedEnv();
  const rgBin = findBinaryInPath('rg', env);
  if (rgBin) {
    const rgArgs = [
      '--no-heading',
      '--line-number',
      '--color=never',
      '--ignore-case',
      '--max-filesize=512K',
      '--glob=!.git',
      '--glob=!node_modules',
      '--glob=!dist',
      '--glob=!dist-app',
      '--glob=!.llamad',
      '--glob=!target',
      '--glob=!__pycache__',
      '--glob=!.venv',
      '--glob=!venv',
    ];
    if (globPattern) {
      rgArgs.push('--glob', globPattern);
    }
    if (!compiledRegex) {
      rgArgs.push('--fixed-strings');
    }
    rgArgs.push('--', q, absolutePath);

    try {
      const res = spawnSync(rgBin, rgArgs, {
        cwd: root,
        encoding: 'utf8',
        timeout: 6000,
        env,
        maxBuffer: 2 * 1024 * 1024,
      });
      if ((res.status === 0 || res.status === 1) && !res.error) {
        const lines = (res.stdout || '').split('\n').filter(Boolean);
        const hits: Array<{ file: string; line: number; text: string }> = [];
        for (const line of lines) {
          if (hits.length >= maxMatches) break;
          const m = line.match(/^(.+?):(\d+):(.*)$/);
          if (!m) continue;
          const relFile = path.isAbsolute(m[1])
            ? path.relative(root, m[1]).split(path.sep).join('/')
            : m[1].split(path.sep).join('/');
          hits.push({
            file: relFile,
            line: Number.parseInt(m[2], 10) || 1,
            text: m[3].trim().slice(0, 220),
          });
        }
        return hits;
      }
    } catch {
      // fall through to built-in Node search
    }
  }

  // Pure Node deep search fallback (scans up to depth 12, not capped by 4-level UI tree!)
  const found = findWorkspaceFiles(root, {
    subPath: sub,
    pattern: globPattern || undefined,
    maxResults: 4000,
  });
  const lowerQ = q.toLowerCase();
  const matches: Array<{ file: string; line: number; text: string }> = [];

  for (const rel of found.matches) {
    if (matches.length >= maxMatches) break;
    const ext = path.extname(rel).toLowerCase();
    if (BINARY_EXTENSIONS.has(ext)) continue;
    try {
      const abs = path.join(root, rel);
      const stat = fs.statSync(abs);
      if (stat.size > 512 * 1024) continue;
      const lines = fs.readFileSync(abs, 'utf8').split('\n');
      for (let i = 0; i < lines.length; i++) {
        const matched = compiledRegex
          ? compiledRegex.test(lines[i])
          : lines[i].toLowerCase().includes(lowerQ);
        if (matched) {
          matches.push({
            file: rel,
            line: i + 1,
            text: lines[i].trim().slice(0, 220),
          });
          if (matches.length >= maxMatches) break;
        }
      }
    } catch {
      // ignore unreadable binary/locked files
    }
  }
  return matches;
}

/**
 * Produces a compact top-level orientation snapshot of the active workspace
 * (directories, files, project manifests, and git branch) so models immediately
 * know where they are before their first tool call.
 */
export function getWorkspaceOrientationSummary(workspacePath: string): string {
  try {
    const root = resolveWorkspaceRoot(workspacePath);
    const dirents = fs
      .readdirSync(root, { withFileTypes: true })
      .filter((d) => !IGNORED_DIRS.has(d.name))
      .sort((a, b) => {
        if (a.isDirectory() && !b.isDirectory()) return -1;
        if (!a.isDirectory() && b.isDirectory()) return 1;
        return a.name.localeCompare(b.name);
      });

    const dirs = dirents.filter((d) => d.isDirectory()).map((d) => `${d.name}/`);
    const files = dirents.filter((d) => d.isFile()).map((d) => d.name);

    const gitEnv = getEnrichedEnv();
    const branchRes = spawnSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
      cwd: root,
      encoding: 'utf8',
      timeout: 1500,
      env: gitEnv,
    });
    const branch = branchRes.status === 0 ? branchRes.stdout.trim() : null;

    const lines: string[] = [];
    if (branch) lines.push(`Git Branch: ${branch}`);
    if (dirs.length > 0) {
      lines.push(
        `Top-level directories: ${dirs.slice(0, 24).join(', ')}${dirs.length > 24 ? ` (+${dirs.length - 24} more)` : ''}`
      );
    }
    if (files.length > 0) {
      lines.push(
        `Top-level files: ${files.slice(0, 24).join(', ')}${files.length > 24 ? ` (+${files.length - 24} more)` : ''}`
      );
    }
    return lines.join('\n');
  } catch {
    return '';
  }
}

export function getWorkspaceGitInfo(workspacePath: string): {
  isGitRepo: boolean;
  branch: string | null;
  changes: GitChangeFile[];
} {
  const root = resolveWorkspaceRoot(workspacePath);
  const gitEnv = getEnrichedEnv();
  const branchRes = spawnSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
    cwd: root,
    encoding: 'utf8',
    timeout: 4000,
    env: gitEnv,
  });

  if (branchRes.status !== 0) {
    return { isGitRepo: false, branch: null, changes: [] };
  }

  const branch = branchRes.stdout.trim() || 'HEAD';
  const statusRes = spawnSync('git', ['status', '--porcelain=v1'], {
    cwd: root,
    encoding: 'utf8',
    timeout: 5000,
    env: gitEnv,
  });
  const lines = (statusRes.stdout || '').split('\n').filter((l) => l.trim().length > 0);
  const changes: GitChangeFile[] = [];

  for (const line of lines.slice(0, 40)) {
    const code = line.slice(0, 2).trim() || 'M';
    const rawPath = line.slice(3).trim().replace(/^"|"$/g, '');
    if (!rawPath || rawPath.startsWith('.llamad/')) continue;

    let diff = '';
    let additions = 0;
    let deletions = 0;

    if (code === '??') {
      try {
        const read = readWorkspaceFile(root, rawPath);
        const fileLines = read.content.split('\n');
        additions = fileLines.length;
        diff = [`--- /dev/null`, `+++ b/${rawPath}`, ...fileLines.slice(0, 120).map((l) => `+${l}`)].join('\n');
      } catch {
        diff = `(Untracked file: ${rawPath})`;
      }
    } else {
      const diffRes = spawnSync('git', ['diff', 'HEAD', '--', rawPath], {
        cwd: root,
        encoding: 'utf8',
        timeout: 5000,
        env: gitEnv,
      });
      diff = (diffRes.stdout || '').slice(0, 24000);
      for (const dLine of diff.split('\n')) {
        if (dLine.startsWith('+') && !dLine.startsWith('+++')) additions += 1;
        if (dLine.startsWith('-') && !dLine.startsWith('---')) deletions += 1;
      }
    }

    changes.push({
      path: rawPath,
      status: code,
      additions,
      deletions,
      diff,
    });
  }

  return { isGitRepo: true, branch, changes };
}

export function revertWorkspaceGitFile(workspacePath: string, relativePath: string): void {
  const { root, relativePath: safeRel } = resolveConfinedWorkspacePath(workspacePath, relativePath, true);
  const res = spawnSync('git', ['checkout', '--', safeRel], {
    cwd: root,
    encoding: 'utf8',
    timeout: 5000,
    env: getEnrichedEnv(),
  });
  if (res.status !== 0) {
    throw new Error(res.stderr?.trim() || `Could not revert ${safeRel} via git checkout.`);
  }
}

export function readAgentsMd(workspacePath: string): { exists: boolean; content: string } {
  try {
    const root = resolveWorkspaceRoot(workspacePath);
    const p = path.join(root, 'AGENTS.md');
    if (!fs.existsSync(p)) return { exists: false, content: '' };
    return { exists: true, content: fs.readFileSync(p, 'utf8').slice(0, 16000) };
  } catch {
    return { exists: false, content: '' };
  }
}

export function generateAgentsMdDraft(workspacePath: string): string {
  const root = resolveWorkspaceRoot(workspacePath);
  const name = path.basename(root);
  const topEntries = fs
    .readdirSync(root, { withFileTypes: true })
    .filter((e) => !IGNORED_DIRS.has(e.name))
    .slice(0, 20)
    .map((e) => `- \`${e.name}${e.isDirectory() ? '/' : ''}\``);

  let scriptsSection = '- Inspect available project scripts before running builds or tests.';
  const pkgPath = path.join(root, 'package.json');
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { scripts?: Record<string, string> };
      if (pkg.scripts) {
        scriptsSection = Object.entries(pkg.scripts)
          .map(([k, v]) => `- \`npm run ${k}\` — \`${v}\``)
          .join('\n');
      }
    } catch {
      // ignore
    }
  }

  return [
    `# AGENTS.md — ${name}`,
    '',
    '## Project Layout',
    ...topEntries,
    '',
    '## Build & Verification Commands',
    scriptsSection,
    '',
    '## Coding & Review Guidelines',
    '- Read files before modifying them and keep diffs focused.',
    '- Never commit or print secrets from `.env` files.',
    '- Run build/typecheck verification before finishing a Build task.',
    '',
  ].join('\n');
}
