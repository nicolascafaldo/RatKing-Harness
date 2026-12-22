#!/usr/bin/env node
// Description: Advisory file-claim registry so RatKing swarm peers don't edit the same file concurrently. Usage: list | claim <file> [note] | release <file> | clear

import fs from 'node:fs';
import path from 'node:path';

function parseArgs() {
  const argv = process.argv.slice(2).filter(Boolean);
  let tokens = [...argv];
  if (tokens.length === 0 && process.env.LLAMERO_TOOL_INPUT) {
    try {
      const parsed = JSON.parse(process.env.LLAMERO_TOOL_INPUT);
      if (typeof parsed.args === 'string' && parsed.args.trim()) {
        tokens = parsed.args.trim().split(/\s+/);
      } else if (typeof parsed.action === 'string') {
        tokens = [parsed.action];
        if (typeof parsed.file === 'string') tokens.push(parsed.file);
        if (typeof parsed.note === 'string') tokens.push(parsed.note);
      }
    } catch {
      // ignore
    }
  }
  const action = (tokens[0] || 'list').toLowerCase();
  const target = (tokens[1] || '').replace(/^\.\//, '').trim();
  const note = tokens.slice(2).join(' ').trim();
  return { action, target, note };
}

const workspace = process.env.RATKING_WORKSPACE || process.env.LLAMERO_WORKSPACE || process.cwd();
const boardDir =
  (process.env.RATKING_SWARM_BOARD_DIR || '').trim() ||
  path.join(workspace, '.swarm');
const owner = (process.env.RATKING_SWARM_MEMBER || 'agent').trim();
const claimsPath = path.join(boardDir, 'claims.json');

function loadClaims() {
  try {
    if (!fs.existsSync(claimsPath)) return {};
    const parsed = JSON.parse(fs.readFileSync(claimsPath, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function saveClaims(claims) {
  fs.mkdirSync(path.dirname(claimsPath), { recursive: true });
  const tmp = `${claimsPath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(claims, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, claimsPath);
}

const { action, target, note } = parseArgs();
const claims = loadClaims();

if (action === 'list' || action === 'status') {
  const entries = Object.entries(claims);
  if (entries.length === 0) {
    console.log('No active file claims in this swarm.');
  } else {
    console.log(
      entries
        .map(([file, info]) => `- ${file} — claimed by @${info.owner}${info.note ? `: ${info.note}` : ''}`)
        .join('\n')
    );
  }
  process.exit(0);
}

if (action === 'claim' || action === 'lock') {
  if (!target) {
    console.error('Usage: claim <relative-file-path> [short note]');
    process.exit(1);
  }
  const existing = claims[target];
  if (existing && existing.owner !== owner) {
    console.log(
      `CONFLICT: "${target}" is already claimed by @${existing.owner}${existing.note ? ` (${existing.note})` : ''}. Coordinate on the board before editing.`
    );
    process.exit(2);
  }
  claims[target] = {
    owner,
    note: note || undefined,
    claimedAt: new Date().toISOString(),
  };
  saveClaims(claims);
  console.log(`Claimed "${target}" for @${owner}${note ? ` (${note})` : ''}.`);
  process.exit(0);
}

if (action === 'release' || action === 'unlock') {
  if (!target) {
    console.error('Usage: release <relative-file-path>');
    process.exit(1);
  }
  if (!claims[target]) {
    console.log(`"${target}" was not claimed.`);
    process.exit(0);
  }
  const prevOwner = claims[target].owner;
  delete claims[target];
  saveClaims(claims);
  console.log(`Released "${target}" (previously claimed by @${prevOwner}).`);
  process.exit(0);
}

if (action === 'clear') {
  let removed = 0;
  for (const [file, info] of Object.entries(claims)) {
    if (info.owner === owner || target === '--all') {
      delete claims[file];
      removed += 1;
    }
  }
  saveClaims(claims);
  console.log(`Released ${removed} claim(s) for @${owner}.`);
  process.exit(0);
}

console.error(`Unknown action "${action}". Supported actions: list, claim <file> [note], release <file>, clear.`);
process.exit(1);
