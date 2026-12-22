#!/usr/bin/env node
// Description: Inspect git diff and changed files across the active worktree and all sibling RatKing swarm branches. Usage: [stat|full|<member-name>]

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

function parseMode() {
  const argv = process.argv.slice(2).filter(Boolean);
  let arg = argv.join(' ').trim();
  if (!arg && process.env.LLAMERO_TOOL_INPUT) {
    try {
      const parsed = JSON.parse(process.env.LLAMERO_TOOL_INPUT);
      arg = String(parsed.args || parsed.target || parsed.member || parsed.mode || '').trim();
    } catch {
      // ignore
    }
  }
  return arg || 'stat';
}

function git(cwd, args) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 15_000,
  }).trim();
}

const cwd = process.env.RATKING_WORKSPACE || process.env.LLAMERO_WORKSPACE || process.cwd();
const swarmId = (process.env.RATKING_SWARM_ID || '').trim();
const memberName = (process.env.RATKING_SWARM_MEMBER || '').trim();
const mode = parseMode();

try {
  const inside = git(cwd, ['rev-parse', '--is-inside-work-tree']);
  if (inside !== 'true') {
    console.log('Not a git repository.');
    process.exit(0);
  }
} catch {
  console.log('Not a git repository (or git is unavailable).');
  process.exit(0);
}

const sections = [];

// 1. Local uncommitted changes in active worktree
try {
  const status = git(cwd, ['status', '--short']);
  const diffStat = git(cwd, ['diff', '--stat']);
  const localLines = [
    `## Active Worktree${memberName ? ` (@${memberName})` : ''} — ${path.basename(cwd)}`,
    status ? status : '(working tree clean)',
  ];
  if (mode === 'full') {
    const fullDiff = git(cwd, ['diff', '--no-color']);
    if (fullDiff) {
      localLines.push('', fullDiff.slice(0, 12_000));
    }
  } else if (diffStat) {
    localLines.push('', diffStat);
  }
  sections.push(localLines.join('\n'));
} catch (err) {
  sections.push(`Active worktree diff error: ${err instanceof Error ? err.message : String(err)}`);
}

// 2. Sibling swarm worktree branches for the current swarm (or all swarm/* branches)
try {
  const prefix = swarmId ? `refs/heads/swarm/${swarmId}/` : 'refs/heads/swarm/';
  const rawBranches = git(cwd, [
    'for-each-ref',
    '--format=%(refname:short)',
    prefix,
  ]);
  const branches = rawBranches ? rawBranches.split('\n').filter(Boolean) : [];
  const baseBranch = (() => {
    try {
      const wtList = git(cwd, ['worktree', 'list', '--porcelain']);
      const firstBranch = wtList.match(/^branch refs\/heads\/(.+)$/m);
      return firstBranch ? firstBranch[1] : 'HEAD';
    } catch {
      return 'HEAD';
    }
  })();

  const targetFilter =
    mode !== 'stat' && mode !== 'full' ? mode.replace(/^@/, '').toLowerCase() : null;

  const branchReports = [];
  for (const branch of branches) {
    const slug = branch.split('/').pop() || branch;
    if (targetFilter && slug.toLowerCase() !== targetFilter && branch.toLowerCase() !== targetFilter) {
      continue;
    }
    try {
      const ahead = git(cwd, ['rev-list', '--count', `${baseBranch}..${branch}`]);
      const stat = git(cwd, ['diff', '--stat', `${baseBranch}...${branch}`]);
      const header = `- @${slug} (${branch}): ${ahead} commit(s) ahead of ${baseBranch}`;
      if (targetFilter || mode === 'full') {
        const patch = git(cwd, ['diff', '--no-color', `${baseBranch}...${branch}`]);
        branchReports.push(
          [header, stat || '  (no committed diff)', patch ? patch.slice(0, 8000) : ''].filter(Boolean).join('\n')
        );
      } else {
        branchReports.push(stat ? `${header}\n${stat}` : `${header} — no committed diff yet`);
      }
    } catch {
      // skip unreadable ref
    }
  }

  // Also check active claims if boardDir exists
  const boardDir = (process.env.RATKING_SWARM_BOARD_DIR || '').trim();
  if (boardDir) {
    const claimsPath = path.join(boardDir, 'claims.json');
    if (fs.existsSync(claimsPath)) {
      try {
        const claims = JSON.parse(fs.readFileSync(claimsPath, 'utf8'));
        const entries = Object.entries(claims || {});
        if (entries.length > 0) {
          sections.push(
            [
              '## Active File Claims (swarm_locks)',
              ...entries.map(([file, info]) => `- ${file} -> @${info.owner}${info.note ? ` (${info.note})` : ''}`),
            ].join('\n')
          );
        }
      } catch {
        // ignore
      }
    }
  }

  if (branchReports.length > 0) {
    sections.push(`## Swarm Member Branches\n${branchReports.join('\n\n')}`);
  }
} catch {
  // no swarm branches yet
}

console.log(sections.join('\n\n'));
