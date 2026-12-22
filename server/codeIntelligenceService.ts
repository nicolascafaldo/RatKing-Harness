import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { findBinaryInPath, getEnrichedEnv } from './hostEnvironment.ts';

export interface CodeSymbol {
  name: string;
  kind: 'class' | 'interface' | 'type' | 'function' | 'method' | 'struct' | 'enum' | 'trait' | 'const';
  line: number;
  signature: string;
}

interface CachedFileSymbols {
  mtimeMs: number;
  symbols: CodeSymbol[];
}

const symbolCache = new Map<string, CachedFileSymbols>();

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'dist-app',
  'build',
  'target',
  '__pycache__',
  '.venv',
  'venv',
  '.llamad',
  '.swarm',
  '.next',
  'coverage',
  'releases',
]);

const SOURCE_EXTS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.py',
  '.rs',
  '.go',
  '.java',
  '.c',
  '.cpp',
  '.cc',
  '.h',
  '.hpp',
]);

function extractSymbolsFromText(ext: string, text: string): CodeSymbol[] {
  const symbols: CodeSymbol[] = [];
  const lines = text.split('\n');

  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    const lineNum = i + 1;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('#') || trimmed.startsWith('*')) {
      continue;
    }

    if (ext === '.ts' || ext === '.tsx' || ext === '.js' || ext === '.jsx' || ext === '.mjs' || ext === '.cjs') {
      let m: RegExpMatchArray | null;
      if ((m = raw.match(/^(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/))) {
        symbols.push({ name: m[1], kind: 'class', line: lineNum, signature: trimmed.slice(0, 110) });
      } else if ((m = raw.match(/^(?:export\s+)?interface\s+([A-Za-z_$][\w$]*)/))) {
        symbols.push({ name: m[1], kind: 'interface', line: lineNum, signature: trimmed.slice(0, 110) });
      } else if ((m = raw.match(/^(?:export\s+)?type\s+([A-Za-z_$][\w$]*)\s*[=<]/))) {
        symbols.push({ name: m[1], kind: 'type', line: lineNum, signature: trimmed.slice(0, 110) });
      } else if ((m = raw.match(/^(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/))) {
        symbols.push({ name: m[1], kind: 'function', line: lineNum, signature: trimmed.slice(0, 110) });
      } else if (
        (m = raw.match(/^(?:export\s+)const\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>/))
      ) {
        symbols.push({ name: m[1], kind: 'function', line: lineNum, signature: trimmed.slice(0, 110) });
      } else if (
        (m = raw.match(/^\s{2,4}(?:public|private|protected)?\s*(?:static\s+)?(?:async\s+)?([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*(?::\s*[^{]+)?\{/)) &&
        !['if', 'for', 'while', 'switch', 'catch', 'constructor'].includes(m[1])
      ) {
        symbols.push({ name: m[1], kind: 'method', line: lineNum, signature: trimmed.slice(0, 100) });
      }
    } else if (ext === '.py') {
      let m: RegExpMatchArray | null;
      if ((m = raw.match(/^class\s+([A-Za-z_]\w*)/))) {
        symbols.push({ name: m[1], kind: 'class', line: lineNum, signature: trimmed.slice(0, 110) });
      } else if ((m = raw.match(/^(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/))) {
        symbols.push({ name: m[1], kind: 'function', line: lineNum, signature: trimmed.slice(0, 110) });
      } else if ((m = raw.match(/^\s{2,4}(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/))) {
        symbols.push({ name: m[1], kind: 'method', line: lineNum, signature: trimmed.slice(0, 100) });
      }
    } else if (ext === '.rs') {
      let m: RegExpMatchArray | null;
      if ((m = raw.match(/^(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+([A-Za-z_]\w*)/))) {
        symbols.push({ name: m[1], kind: 'function', line: lineNum, signature: trimmed.slice(0, 110) });
      } else if ((m = raw.match(/^(?:pub(?:\([^)]*\))?\s+)?struct\s+([A-Za-z_]\w*)/))) {
        symbols.push({ name: m[1], kind: 'struct', line: lineNum, signature: trimmed.slice(0, 110) });
      } else if ((m = raw.match(/^(?:pub(?:\([^)]*\))?\s+)?enum\s+([A-Za-z_]\w*)/))) {
        symbols.push({ name: m[1], kind: 'enum', line: lineNum, signature: trimmed.slice(0, 110) });
      } else if ((m = raw.match(/^(?:pub(?:\([^)]*\))?\s+)?trait\s+([A-Za-z_]\w*)/))) {
        symbols.push({ name: m[1], kind: 'trait', line: lineNum, signature: trimmed.slice(0, 110) });
      }
    } else if (ext === '.go') {
      let m: RegExpMatchArray | null;
      if ((m = raw.match(/^func\s+(?:\([^)]+\)\s+)?([A-Za-z_]\w*)\s*\(/))) {
        symbols.push({ name: m[1], kind: 'function', line: lineNum, signature: trimmed.slice(0, 110) });
      } else if ((m = raw.match(/^type\s+([A-Za-z_]\w*)\s+(?:struct|interface)\b/))) {
        symbols.push({ name: m[1], kind: 'struct', line: lineNum, signature: trimmed.slice(0, 110) });
      }
    }
  }

  return symbols;
}

function getFileSymbols(fullPath: string): CodeSymbol[] {
  try {
    const stat = fs.statSync(fullPath);
    if (!stat.isFile() || stat.size > 512 * 1024) return [];
    const cached = symbolCache.get(fullPath);
    if (cached && cached.mtimeMs === stat.mtimeMs) return cached.symbols;
    const ext = path.extname(fullPath).toLowerCase();
    const text = fs.readFileSync(fullPath, 'utf8');
    const symbols = extractSymbolsFromText(ext, text);
    symbolCache.set(fullPath, { mtimeMs: stat.mtimeMs, symbols });
    return symbols;
  } catch {
    return [];
  }
}

function walkSourceFiles(rootDir: string, startDir: string, maxFiles: number, out: string[] = []): string[] {
  if (out.length >= maxFiles) return out;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(startDir, { withFileTypes: true });
  } catch {
    return out;
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (out.length >= maxFiles) break;
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      if (IGNORED_DIRS.has(entry.name) || entry.name.startsWith('.')) continue;
      walkSourceFiles(rootDir, path.join(startDir, entry.name), maxFiles, out);
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (SOURCE_EXTS.has(ext)) {
        out.push(path.join(startDir, entry.name));
      }
    }
  }
  return out;
}

/**
 * Generates a compact structural symbol map across the workspace (or a subdirectory)
 * so agents can orient across classes, interfaces, types, and functions with minimal tokens.
 */
export function generateRepoMap(
  workspacePath: string,
  options?: { subPath?: string; maxFiles?: number; maxSymbolsPerFile?: number }
): string {
  const root = path.resolve(workspacePath);
  const targetDir = options?.subPath
    ? path.resolve(root, options.subPath)
    : root;
  if (!targetDir.startsWith(root)) {
    throw new Error('subPath escapes workspace root.');
  }
  if (!fs.existsSync(targetDir)) {
    throw new Error(`Path not found: ${options?.subPath || workspacePath}`);
  }

  const maxFiles = Math.max(1, Math.min(120, options?.maxFiles ?? 50));
  const maxSymbolsPerFile = Math.max(1, Math.min(40, options?.maxSymbolsPerFile ?? 18));
  const files = fs.statSync(targetDir).isFile()
    ? [targetDir]
    : walkSourceFiles(root, targetDir, maxFiles);

  if (files.length === 0) {
    return 'No supported source files found in the requested path.';
  }

  const blocks: string[] = [];
  for (const file of files) {
    const syms = getFileSymbols(file);
    if (syms.length === 0) continue;
    const rel = path.relative(root, file);
    const slice = syms.slice(0, maxSymbolsPerFile);
    const symLines = slice.map((s) => `  L${s.line} [${s.kind}] ${s.name}`);
    if (syms.length > maxSymbolsPerFile) {
      symLines.push(`  ... (+${syms.length - maxSymbolsPerFile} more symbols)`);
    }
    blocks.push(`${rel}:\n${symLines.join('\n')}`);
  }

  if (blocks.length === 0) {
    return `Scanned ${files.length} source file(s); no top-level symbols extracted.`;
  }
  return `Repo Symbol Map (${blocks.length} files with symbols, scanned ${files.length}):\n${blocks.join('\n')}`;
}

/**
 * Locates definitions and references of a symbol across the workspace with exact file:line citations.
 */
export function findSymbolInWorkspace(
  workspacePath: string,
  symbolName: string,
  options?: { subPath?: string; maxResults?: number }
): string {
  const needle = String(symbolName || '').trim();
  if (!needle) throw new Error('find_symbol requires a non-empty symbol name.');
  const root = path.resolve(workspacePath);
  const targetDir = options?.subPath ? path.resolve(root, options.subPath) : root;
  if (!targetDir.startsWith(root)) throw new Error('subPath escapes workspace root.');

  const maxResults = Math.max(1, Math.min(60, options?.maxResults ?? 25));
  const files = walkSourceFiles(root, targetDir, 400);
  const defs: string[] = [];
  for (const f of files) {
    const rel = path.relative(root, f);
    for (const s of getFileSymbols(f)) {
      if (s.name === needle || s.name.toLowerCase() === needle.toLowerCase()) {
        defs.push(`${rel}:${s.line} [${s.kind}] ${s.signature}`);
      }
    }
  }

  const refs: string[] = [];
  const env = getEnrichedEnv();
  const rgBin = findBinaryInPath('rg', env);
  if (rgBin) {
    const res = spawnSync(
      rgBin,
      [
        '-n',
        '--word-regexp',
        '--no-heading',
        '--glob',
        '!node_modules/**',
        '--glob',
        '!dist/**',
        '--glob',
        '!dist-app/**',
        '--glob',
        '!.git/**',
        '--max-count',
        '5',
        needle,
        targetDir,
      ],
      { encoding: 'utf8', env, timeout: 4000, maxBuffer: 1024 * 1024 }
    );
    if (res.stdout) {
      for (const line of res.stdout.split('\n').filter(Boolean).slice(0, maxResults)) {
        refs.push(line.startsWith(root + path.sep) ? line.slice(root.length + 1) : line);
      }
    }
  }

  const out: string[] = [];
  out.push(`Symbol: ${needle}`);
  out.push(
    defs.length > 0
      ? `Definitions (${defs.length}):\n${defs.slice(0, maxResults).map((d) => `- ${d}`).join('\n')}`
      : 'Definitions: none matched structurally.'
  );
  if (refs.length > 0) {
    out.push(`References (${refs.length}):\n${refs.map((r) => `- ${r}`).join('\n')}`);
  }
  return out.join('\n\n');
}

/**
 * Fast (<100ms) post-edit syntax check run automatically right after write_file / patch_file
 * so the agent sees parse/syntax errors immediately in the same tool response.
 */
export function runQuickFileSyntaxCheck(workspacePath: string, relativePath: string): string | null {
  const root = path.resolve(workspacePath);
  const full = path.resolve(root, relativePath);
  if (!full.startsWith(root + path.sep) || !fs.existsSync(full)) return null;
  const ext = path.extname(full).toLowerCase();
  const env = getEnrichedEnv();

  if (ext === '.json') {
    try {
      JSON.parse(fs.readFileSync(full, 'utf8'));
      return null;
    } catch (err) {
      return `JSON syntax error in ${relativePath}: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  if (ext === '.py') {
    const py = findBinaryInPath('python3', env);
    if (!py) return null;
    const res = spawnSync(py, ['-m', 'py_compile', full], {
      encoding: 'utf8',
      env,
      timeout: 3000,
    });
    if (res.status !== 0) {
      const msg = (res.stderr || res.stdout || '').trim();
      return msg ? `Python syntax error:\n${msg.slice(0, 600)}` : 'Python syntax check failed.';
    }
    return null;
  }

  if (ext === '.mjs' || ext === '.cjs' || ext === '.js') {
    const res = spawnSync(process.execPath, ['--check', full], {
      encoding: 'utf8',
      env,
      timeout: 3000,
    });
    if (res.status !== 0) {
      const msg = (res.stderr || res.stdout || '').trim();
      return msg ? `JavaScript syntax error:\n${msg.slice(0, 600)}` : 'JavaScript syntax check failed.';
    }
    return null;
  }

  if (ext === '.ts' || ext === '.tsx') {
    const localEsbuild = path.join(root, 'node_modules', '.bin', 'esbuild');
    const esbuildBin = fs.existsSync(localEsbuild) ? localEsbuild : findBinaryInPath('esbuild', env);
    if (!esbuildBin) return null;
    const loader = ext === '.tsx' ? 'tsx' : 'ts';
    const res = spawnSync(esbuildBin, [full, `--loader:${ext}=${loader}`, '--outfile=/dev/null', '--log-limit=5'], {
      encoding: 'utf8',
      env,
      timeout: 3000,
    });
    if (res.status !== 0) {
      const raw = (res.stderr || res.stdout || '').trim();
      const cleaned = raw.split('\nnode:child_process:')[0].trim();
      return cleaned ? `TypeScript syntax error:\n${cleaned.slice(0, 800)}` : 'TypeScript syntax check failed.';
    }
  }

  return null;
}

/**
 * Runs real, auto-detected language diagnostics (tsc, ruff/py_compile, cargo check, go vet)
 * for the workspace or a targeted file/subdirectory.
 */
export function runWorkspaceDiagnostics(
  workspacePath: string,
  options?: { subPath?: string }
): string {
  const root = path.resolve(workspacePath);
  const env = getEnrichedEnv();
  const reports: string[] = [];

  // Single-file fast check if subPath is a file
  if (options?.subPath) {
    const full = path.resolve(root, options.subPath);
    if (!full.startsWith(root)) throw new Error('subPath escapes workspace root.');
    if (fs.existsSync(full) && fs.statSync(full).isFile()) {
      const quick = runQuickFileSyntaxCheck(root, options.subPath);
      if (quick) return quick;
    }
  }

  // TypeScript project
  if (fs.existsSync(path.join(root, 'tsconfig.json'))) {
    const localTsc = path.join(root, 'node_modules', '.bin', 'tsc');
    const tscBin = fs.existsSync(localTsc) ? localTsc : findBinaryInPath('tsc', env);
    if (tscBin) {
      const res = spawnSync(tscBin, ['--noEmit', '--pretty', 'false'], {
        cwd: root,
        encoding: 'utf8',
        env,
        timeout: 20_000,
        maxBuffer: 2 * 1024 * 1024,
      });
      const combined = `${res.stdout || ''}\n${res.stderr || ''}`.trim();
      const lines = combined
        .split('\n')
        .filter((l) => l.includes(': error TS'))
        .filter((l) => !options?.subPath || l.startsWith(options.subPath));
      if (lines.length > 0) {
        reports.push(
          `TypeScript (tsc --noEmit) — ${lines.length} error(s):\n${lines.slice(0, 30).join('\n')}`
        );
      } else {
        reports.push('TypeScript (tsc --noEmit): 0 errors.');
      }
    }
  }

  // Rust project
  if (fs.existsSync(path.join(root, 'Cargo.toml'))) {
    const cargo = findBinaryInPath('cargo', env);
    if (cargo) {
      const res = spawnSync(cargo, ['check', '--message-format=short'], {
        cwd: root,
        encoding: 'utf8',
        env,
        timeout: 25_000,
        maxBuffer: 2 * 1024 * 1024,
      });
      const out = `${res.stdout || ''}\n${res.stderr || ''}`.trim();
      reports.push(
        res.status === 0
          ? 'Rust (cargo check): 0 errors.'
          : `Rust (cargo check) issues:\n${out.slice(0, 2000)}`
      );
    }
  }

  // Go project
  if (fs.existsSync(path.join(root, 'go.mod'))) {
    const goBin = findBinaryInPath('go', env);
    if (goBin) {
      const res = spawnSync(goBin, ['vet', './...'], {
        cwd: root,
        encoding: 'utf8',
        env,
        timeout: 15_000,
      });
      const out = `${res.stdout || ''}\n${res.stderr || ''}`.trim();
      reports.push(
        res.status === 0 ? 'Go (go vet): 0 issues.' : `Go (go vet) issues:\n${out.slice(0, 2000)}`
      );
    }
  }

  // Python project
  if (
    fs.existsSync(path.join(root, 'pyproject.toml')) ||
    fs.existsSync(path.join(root, 'requirements.txt'))
  ) {
    const ruff = findBinaryInPath('ruff', env);
    if (ruff) {
      const target = options?.subPath || '.';
      const res = spawnSync(ruff, ['check', '--output-format=concise', target], {
        cwd: root,
        encoding: 'utf8',
        env,
        timeout: 10_000,
      });
      const out = (res.stdout || '').trim();
      reports.push(
        res.status === 0 ? 'Python (ruff): 0 issues.' : `Python (ruff) issues:\n${out.slice(0, 2000)}`
      );
    }
  }

  if (reports.length === 0) {
    return 'No supported project diagnostic runner detected (checked tsconfig.json, Cargo.toml, go.mod, pyproject.toml).';
  }
  return reports.join('\n\n');
}
