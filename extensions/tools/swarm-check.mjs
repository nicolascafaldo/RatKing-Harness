#!/usr/bin/env node
// Description: Fast, token-budgeted scoped lint/test/build check for RatKing swarm workers and verifiers. Usage: [auto | <shell command>]

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

function parseCommandArg() {
  const argv = process.argv.slice(2).filter(Boolean);
  let cmd = argv.join(' ').trim();
  if (!cmd && process.env.LLAMERO_TOOL_INPUT) {
    try {
      const parsed = JSON.parse(process.env.LLAMERO_TOOL_INPUT);
      cmd = String(parsed.args || parsed.command || parsed.input || '').trim();
    } catch {
      // ignore
    }
  }
  return cmd;
}

function detectAutoCommand(cwd) {
  const pkgPath = path.join(cwd, 'package.json');
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      const scripts = pkg.scripts || {};
      if (scripts.lint) return 'npm run lint';
      if (scripts.typecheck) return 'npm run typecheck';
      if (scripts.test) return 'npm test';
      if (scripts.build) return 'npm run build';
    } catch {
      // fall through
    }
  }
  if (fs.existsSync(path.join(cwd, 'Cargo.toml'))) return 'cargo check --message-format=short';
  if (fs.existsSync(path.join(cwd, 'go.mod'))) return 'go vet ./...';
  if (
    fs.existsSync(path.join(cwd, 'pyproject.toml')) ||
    fs.existsSync(path.join(cwd, 'pytest.ini'))
  ) {
    return 'pytest -x -q';
  }
  return null;
}

const cwd = process.env.RATKING_WORKSPACE || process.env.LLAMERO_WORKSPACE || process.cwd();
const rawArg = parseCommandArg();
const command = !rawArg || rawArg.toLowerCase() === 'auto' ? detectAutoCommand(cwd) : rawArg;

if (!command) {
  console.log('No default check command detected in workspace. Pass an explicit command (e.g. "npm test").');
  process.exit(1);
}

const started = Date.now();
const res = spawnSync(command, {
  cwd,
  shell: true,
  encoding: 'utf8',
  timeout: 90_000,
  maxBuffer: 4 * 1024 * 1024,
});
const elapsedMs = Date.now() - started;
const exitCode = res.status ?? (res.error ? 1 : 0);
const combined = [res.stdout || '', res.stderr || '']
  .filter(Boolean)
  .join('\n')
  .replace(/\r/g, '')
  .trim();

if (exitCode === 0) {
  const tailLines = combined.split('\n').filter(Boolean).slice(-8);
  console.log(`PASS (${elapsedMs}ms) — ${command}`);
  if (tailLines.length > 0) {
    console.log(tailLines.join('\n').slice(0, 1200));
  }
  process.exit(0);
}

// On failure: surface error/failure lines cleanly without flooding local GGUF context
const lines = combined.split('\n');
const interesting = lines.filter((l) =>
  /\b(error|fail|failed|exception|traceback|assertion|ts\d{4}|syntaxerror|typeerror)\b/i.test(l)
);
const excerpt = (interesting.length > 0 ? interesting.slice(0, 45) : lines.slice(-50))
  .join('\n')
  .slice(0, 4500);

console.log(`FAIL (exit ${exitCode}, ${elapsedMs}ms) — ${command}`);
console.log(excerpt || '(no output captured)');
process.exit(exitCode);
