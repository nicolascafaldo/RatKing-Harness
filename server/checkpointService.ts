import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { SessionCheckpoint } from '../shared/harnessTypes.ts';

const TREE_SHA_RE = /^[0-9a-f]{40}$/i;

function runGit(
  cwd: string,
  args: string[],
  envExtra?: Record<string, string>,
  timeoutMs = 15_000
): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, ...(envExtra || {}) },
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: timeoutMs,
    maxBuffer: 10 * 1024 * 1024,
  }).trim();
}

function isGitWorkspace(workspacePath: string): boolean {
  try {
    return runGit(workspacePath, ['rev-parse', '--is-inside-work-tree']) === 'true';
  } catch {
    return false;
  }
}

/**
 * Captures a zero-side-effect shadow git tree snapshot of the current workspace
 * (tracked + non-ignored untracked files) using a temporary GIT_INDEX_FILE so the
 * user's real git index, HEAD, branches, and stash are never touched.
 */
export function captureWorkspaceCheckpoint(
  workspacePath: string,
  messageId: string,
  promptPreview: string
): SessionCheckpoint {
  const id = `chk-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
  const label = promptPreview.replace(/\s+/g, ' ').trim().slice(0, 72) || 'Turn checkpoint';
  const timestamp = Date.now();

  if (!fs.existsSync(workspacePath) || !isGitWorkspace(workspacePath)) {
    return {
      id,
      messageId,
      label,
      treeSha: null,
      workspacePath,
      changedFilesCount: 0,
      timestamp,
    };
  }

  const tmpIndex = path.join(
    os.tmpdir(),
    `llamero-chk-idx-${process.pid}-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`
  );
  try {
    const statusOut = runGit(workspacePath, ['status', '--porcelain']);
    const changedFilesCount = statusOut ? statusOut.split('\n').filter(Boolean).length : 0;

    // Seed temp index from HEAD if it exists, then stage all working-tree changes into temp index only
    try {
      runGit(workspacePath, ['read-tree', 'HEAD'], { GIT_INDEX_FILE: tmpIndex });
    } catch {
      // Unborn HEAD (brand-new repo with no commits yet) — empty temp index is fine
    }
    runGit(workspacePath, ['add', '-A'], { GIT_INDEX_FILE: tmpIndex });
    const treeSha = runGit(workspacePath, ['write-tree'], { GIT_INDEX_FILE: tmpIndex });

    return {
      id,
      messageId,
      label,
      treeSha: TREE_SHA_RE.test(treeSha) ? treeSha : null,
      workspacePath,
      changedFilesCount,
      timestamp,
    };
  } catch {
    return {
      id,
      messageId,
      label,
      treeSha: null,
      workspacePath,
      changedFilesCount: 0,
      timestamp,
    };
  } finally {
    try {
      if (fs.existsSync(tmpIndex)) fs.unlinkSync(tmpIndex);
    } catch {
      // ignore
    }
  }
}

/**
 * Restores the workspace working tree to a previously captured shadow git tree SHA
 * without altering the user's real git HEAD, branches, or staging index.
 */
export function restoreWorkspaceCheckpoint(
  workspacePath: string,
  treeSha: string
): { restored: boolean; removedFiles: number; restoredFiles: number } {
  if (!TREE_SHA_RE.test(treeSha)) {
    throw new Error(`Invalid checkpoint tree SHA "${treeSha}".`);
  }
  if (!fs.existsSync(workspacePath) || !isGitWorkspace(workspacePath)) {
    throw new Error('Workspace is not a valid git repository.');
  }

  // Verify the tree object still exists in git object db
  const objType = runGit(workspacePath, ['cat-file', '-t', treeSha]);
  if (objType !== 'tree') {
    throw new Error(`Checkpoint object ${treeSha} is not a git tree.`);
  }

  const tmpIndex = path.join(
    os.tmpdir(),
    `llamero-rst-idx-${process.pid}-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`
  );
  try {
    // 1. Collect files that exist in the target snapshot
    const targetListRaw = runGit(workspacePath, ['ls-tree', '-r', '--name-only', '-z', treeSha]);
    const targetFiles = new Set(targetListRaw.split('\0').filter(Boolean));

    // 2. Collect currently present non-ignored working tree files (tracked + untracked)
    const currentTrackedRaw = runGit(workspacePath, ['ls-files', '-z']);
    const currentUntrackedRaw = runGit(workspacePath, [
      'ls-files',
      '--others',
      '--exclude-standard',
      '-z',
    ]);
    const currentFiles = new Set([
      ...currentTrackedRaw.split('\0').filter(Boolean),
      ...currentUntrackedRaw.split('\0').filter(Boolean),
    ]);

    // 3. Remove files that were created AFTER the checkpoint
    const resolvedRoot = path.resolve(workspacePath);
    let removedFiles = 0;
    for (const rel of currentFiles) {
      if (targetFiles.has(rel)) continue;
      const full = path.resolve(resolvedRoot, rel);
      if (!full.startsWith(resolvedRoot + path.sep)) continue;
      try {
        if (fs.existsSync(full) && fs.statSync(full).isFile()) {
          fs.unlinkSync(full);
          removedFiles += 1;
        }
      } catch {
        // ignore individual file errors
      }
    }

    // 4. Checkout all files from the target tree using a temporary GIT_INDEX_FILE
    runGit(workspacePath, ['read-tree', treeSha], { GIT_INDEX_FILE: tmpIndex });
    runGit(workspacePath, ['checkout-index', '-a', '-f'], { GIT_INDEX_FILE: tmpIndex });

    return {
      restored: true,
      removedFiles,
      restoredFiles: targetFiles.size,
    };
  } finally {
    try {
      if (fs.existsSync(tmpIndex)) fs.unlinkSync(tmpIndex);
    } catch {
      // ignore
    }
  }
}
