import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, it } from 'node:test';
import { SwarmManager } from '../../server/swarmManager.ts';

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' }).trim();

const logs: string[] = [];
const lifecycle = { addLog: (_l: string, _s: string, m: string) => logs.push(m) };
const mgr = new SwarmManager(new EventEmitter() as never, lifecycle as never);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const m = mgr as any;
// Avoid touching .llamad/ on disk and the snapshot machinery; only git behaviour is under test.
m.saveRunToDisk = () => {};
m.emitUpdate = () => {};

let repo: string;
let run: { id: string; workspacePath: string; members: Array<Record<string, unknown>> };

function addMember(name: string) {
  const wt = m.createMemberWorktree(repo, run.id, name) as { worktreePath: string; worktreeBranch: string };
  assert.ok(wt.worktreePath, 'worktree should be created');
  run.members.push({ name, ...wt });
  return wt;
}

beforeEach(() => {
  repo = fs.mkdtempSync(path.join(os.tmpdir(), 'swarm-test-'));
  git(repo, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(repo, 'f.txt'), 'line1\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-qm', 'init');
  run = { id: 'swm-test', workspacePath: repo, members: [] };
  m.runs.set(run.id, run);
});

describe('swarm worktrees', () => {
  it('starts members from the primary workspace including uncommitted tracked edits', () => {
    fs.writeFileSync(path.join(repo, 'f.txt'), 'line1\nuncommitted\n');
    const wt = addMember('a');
    assert.equal(fs.readFileSync(path.join(wt.worktreePath, 'f.txt'), 'utf8'), 'line1\nuncommitted\n');
  });

  it('git-excludes .swarm so it never shows as untracked', () => {
    addMember('a');
    assert.equal(git(repo, 'status', '--porcelain'), '');
  });
});

describe('swarm merge', () => {
  it('auto-commits and merges member work into the primary workspace', () => {
    const a = addMember('a');
    fs.writeFileSync(path.join(a.worktreePath, 'a.txt'), 'from a\n');
    const res = mgr.mergeMemberBranches(run.id);
    assert.deepEqual(res.merged, ['a']);
    assert.equal(fs.readFileSync(path.join(repo, 'a.txt'), 'utf8'), 'from a\n');
  });

  it('records a real merge commit (--no-ff) for traceability', () => {
    const a = addMember('a');
    fs.writeFileSync(path.join(a.worktreePath, 'a.txt'), 'from a\n');
    mgr.mergeMemberBranches(run.id);
    const parents = git(repo, 'log', '-1', '--format=%P').split(' ').filter(Boolean);
    assert.equal(parents.length, 2);
  });

  it('reports members without new commits as empty', () => {
    addMember('a');
    const res = mgr.mergeMemberBranches(run.id);
    assert.deepEqual(res.empty, ['a']);
    assert.deepEqual(res.merged, []);
  });

  it('merges non-overlapping members and reports conflicts without leaving a merge in progress', () => {
    const a = addMember('a');
    const b = addMember('b');
    const c = addMember('c');
    fs.writeFileSync(path.join(a.worktreePath, 'f.txt'), 'A\n');
    fs.writeFileSync(path.join(b.worktreePath, 'f.txt'), 'B\n');
    fs.writeFileSync(path.join(c.worktreePath, 'c.txt'), 'c\n');
    const res = mgr.mergeMemberBranches(run.id);
    assert.deepEqual(res.merged.sort(), ['a', 'c']);
    assert.deepEqual(res.conflicts, ['b']);
    assert.equal(fs.existsSync(path.join(repo, '.git', 'MERGE_HEAD')), false);
    assert.equal(git(repo, 'status', '--porcelain'), '');
    assert.ok(git(repo, 'branch', '--list', b.worktreeBranch).includes('swarm/'), 'conflicting branch is kept');
    assert.match(res.summary, /CONFLICTS/);
  });
});

describe('swarm cleanup', () => {
  it('keeps a branch that has unmerged work (including previously uncommitted files)', () => {
    const a = addMember('a');
    fs.writeFileSync(path.join(a.worktreePath, 'lost.txt'), 'precious\n');
    mgr.cleanupWorktrees(run.id);
    assert.equal(fs.existsSync(a.worktreePath), false);
    assert.equal(git(repo, 'show', `${a.worktreeBranch}:lost.txt`), 'precious');
    assert.equal(run.members[0].worktreeBranch, a.worktreeBranch);
  });

  it('deletes branches that are already merged or empty', () => {
    const a = addMember('a');
    const b = addMember('b');
    fs.writeFileSync(path.join(a.worktreePath, 'a.txt'), 'a\n');
    mgr.mergeMemberBranches(run.id);
    mgr.cleanupWorktrees(run.id);
    assert.equal(git(repo, 'branch', '--list', a.worktreeBranch), '');
    assert.equal(git(repo, 'branch', '--list', b.worktreeBranch), '');
    assert.equal(run.members[0].worktreeBranch, null);
  });
});
