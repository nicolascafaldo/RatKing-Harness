import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import type { AgentSession } from '../shared/harnessTypes.ts';
import type {
  SwarmAddMemberRequest,
  SwarmBoardMessage,
  SwarmChannel,
  SwarmLaunchRequest,
  SwarmMember,
  SwarmRole,
  SwarmRun,
  SwarmStateSnapshot,
  SwarmTopology,
} from '../shared/swarmTypes.ts';
import type { AgentOrchestrator, SwarmToolDelegate } from './agentOrchestrator.ts';
import type { LlamaLifecycleManager } from './lifecycle.ts';
import { resolveWorkspaceRoot } from './workspaceService.ts';

const SWARMS_STORE_DIR = path.resolve(process.cwd(), '.llamad', 'swarms');
const SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,39}$/;
const MAX_BOARD_MESSAGES_IN_MEMORY = 400;
const MAX_SWARM_MD_CHARS = 4000;

interface BoardWaiter {
  swarmId: string;
  memberName: string;
  channel?: string;
  resolve: (reason: 'message' | 'timeout' | 'aborted') => void;
  cleanup: () => void;
}

function makeSwarmId(): string {
  return `swm-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
}

function makeMsgId(): string {
  return `bm-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
}

export function sanitizeSwarmSlug(raw: string, label: string): string {
  const cleaned = String(raw || '')
    .trim()
    .toLowerCase();
  if (!cleaned || !SLUG_RE.test(cleaned)) {
    throw new Error(
      `Invalid ${label} "${raw}". Must start with a letter/digit and contain only a-z, 0-9, "_", or "-" (max 40 chars).`
    );
  }
  if (cleaned === 'all' || cleaned === '.' || cleaned === '..') {
    throw new Error(`Reserved ${label} "${raw}" is not allowed.`);
  }
  return cleaned;
}

function assertPathInside(targetPath: string, baseDir: string): string {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(targetPath);
  if (
    resolvedTarget === resolvedBase ||
    !resolvedTarget.startsWith(resolvedBase + path.sep)
  ) {
    throw new Error(`Path "${targetPath}" escapes allowed boundary "${resolvedBase}".`);
  }
  return resolvedTarget;
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

function withBoardLock<T>(boardDir: string, fn: () => T): T {
  fs.mkdirSync(boardDir, { recursive: true });
  const lockPath = path.join(boardDir, '.board.lock');
  const deadline = Date.now() + 2000;
  let fd: number | null = null;

  while (fd === null) {
    try {
      fd = fs.openSync(lockPath, 'wx');
      fs.writeFileSync(fd, `${process.pid}\n`, 'utf8');
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code !== 'EEXIST') throw err;
      // Reap stale lock older than 15 seconds
      try {
        const stat = fs.statSync(lockPath);
        if (Date.now() - stat.mtimeMs > 15_000) {
          fs.unlinkSync(lockPath);
          continue;
        }
      } catch {
        continue;
      }
      if (Date.now() >= deadline) {
        // Proceed best-effort after timeout to avoid deadlocking the server
        break;
      }
      // Brief synchronous spin-wait (a few ms)
      const waitUntil = Date.now() + 12;
      while (Date.now() < waitUntil) {
        // wait
      }
    }
  }

  try {
    return fn();
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore
      }
      try {
        fs.unlinkSync(lockPath);
      } catch {
        // ignore
      }
    }
  }
}

function runGit(cwd: string, args: string[], timeoutMs = 15_000): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: timeoutMs,
  }).trim();
}

export function detectWorkspaceGitSupport(workspacePath: string): {
  gitAvailable: boolean;
  reason?: string;
} {
  try {
    const inside = runGit(workspacePath, ['rev-parse', '--is-inside-work-tree']);
    if (inside !== 'true') {
      return { gitAvailable: false, reason: 'Workspace is not a git repository.' };
    }
  } catch {
    return { gitAvailable: false, reason: 'Workspace is not a git repository (or git is unavailable).' };
  }

  try {
    runGit(workspacePath, ['rev-parse', '--verify', 'HEAD']);
  } catch {
    return {
      gitAvailable: false,
      reason: 'Git repository has no initial commit yet (unborn HEAD).',
    };
  }

  return { gitAvailable: true };
}

export function readWorkspaceSwarmMd(workspacePath: string): {
  exists: boolean;
  content: string;
} {
  try {
    const candidate = assertPathInside(path.join(workspacePath, 'SWARM.md'), workspacePath);
    if (!fs.existsSync(candidate)) {
      return { exists: false, content: '' };
    }
    const stat = fs.statSync(candidate);
    if (!stat.isFile()) return { exists: false, content: '' };
    const raw = fs.readFileSync(candidate, 'utf8');
    const content =
      raw.length > MAX_SWARM_MD_CHARS
        ? `${raw.slice(0, MAX_SWARM_MD_CHARS)}\n...[truncated — call read_file("SWARM.md") for full contents]`
        : raw;
    return { exists: true, content };
  } catch {
    return { exists: false, content: '' };
  }
}

function parseBoardMentions(text: string): {
  mentionsAll: boolean;
  directMentions: string[];
  channelMentions: string[];
} {
  const directSet = new Set<string>();
  const channelSet = new Set<string>();
  let mentionsAll = false;

  const channelRe = /(?:^|[^a-zA-Z0-9_])@#([a-z0-9][a-z0-9_-]{0,39})/gi;
  let m: RegExpExecArray | null;
  while ((m = channelRe.exec(text)) !== null) {
    channelSet.add(m[1].toLowerCase());
  }

  const directRe = /(?:^|[^a-zA-Z0-9_])@([a-z0-9][a-z0-9_-]{0,39})/gi;
  while ((m = directRe.exec(text)) !== null) {
    const token = m[1].toLowerCase();
    if (token === 'all') {
      mentionsAll = true;
    } else {
      directSet.add(token);
    }
  }

  return {
    mentionsAll,
    directMentions: Array.from(directSet),
    channelMentions: Array.from(channelSet),
  };
}

export class SwarmManager extends EventEmitter implements SwarmToolDelegate {
  private orchestrator: AgentOrchestrator;
  private lifecycle: LlamaLifecycleManager;
  private runs = new Map<string, SwarmRun>();
  private sessionToMember = new Map<string, { swarmId: string; memberName: string }>();
  private lastSeenMsgId = new Map<string, string>();
  private pendingWakes = new Map<string, string>();
  private boardWaiters: BoardWaiter[] = [];
  private activeRunId: string | null = null;

  constructor(orchestrator: AgentOrchestrator, lifecycle: LlamaLifecycleManager) {
    super();
    this.orchestrator = orchestrator;
    this.lifecycle = lifecycle;
    this.loadRunsFromDisk();

    this.orchestrator.on(
      'session-turn-complete',
      (evt: {
        sessionId: string;
        status: AgentSession['status'];
        error: string | null;
        aborted: boolean;
        usage?: AgentSession['usage'];
      }) => {
        this.handleSessionTurnComplete(evt);
      }
    );
  }

  private memberKey(swarmId: string, memberName: string): string {
    return `${swarmId}::${memberName}`;
  }

  private loadRunsFromDisk(): void {
    try {
      if (!fs.existsSync(SWARMS_STORE_DIR)) return;
      const files = fs.readdirSync(SWARMS_STORE_DIR).filter((f) => f.endsWith('.json'));
      for (const file of files) {
        try {
          const full = path.join(SWARMS_STORE_DIR, file);
          const parsed = JSON.parse(fs.readFileSync(full, 'utf8')) as SwarmRun;
          if (!parsed || typeof parsed.id !== 'string' || !Array.isArray(parsed.members)) continue;

          // Normalize legacy persisted topology values and stop any interrupted runs
          parsed.topology =
            parsed.topology === 'coordinator_team' ? 'coordinator_team' : 'peer_swarm';
          if (parsed.status === 'running') {
            parsed.status = 'stopped';
          }
          for (const member of parsed.members) {
            if (member.state === 'working' || member.state === 'waiting') {
              member.state = 'stopped';
            }
            this.sessionToMember.set(member.sessionId, {
              swarmId: parsed.id,
              memberName: member.name,
            });
          }

          // Hydrate board messages from board.jsonl if available
          parsed.messages = this.readBoardMessagesFromDisk(parsed.boardDir);
          this.runs.set(parsed.id, parsed);
        } catch {
          // ignore corrupted file
        }
      }
      const sorted = this.listRuns();
      if (sorted.length > 0) {
        this.activeRunId = sorted[0].id;
      }
    } catch {
      // ignore
    }
  }

  private saveRunToDisk(run: SwarmRun): void {
    try {
      const persisted: SwarmRun = {
        ...run,
        messages: run.messages.slice(-MAX_BOARD_MESSAGES_IN_MEMORY),
      };
      writeJsonAtomic(path.join(SWARMS_STORE_DIR, `${run.id}.json`), persisted);
      this.syncBoardMetadataFiles(run);
    } catch (err) {
      this.lifecycle.addLog(
        'warn',
        'swarm',
        `Failed to persist swarm ${run.id}: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  private syncBoardMetadataFiles(run: SwarmRun): void {
    try {
      fs.mkdirSync(run.boardDir, { recursive: true });
      const membersObj: Record<
        string,
        {
          role: SwarmRole;
          model: string;
          state: string;
          wakeMode: string;
          turnCount: number;
          worktreePath: string | null;
        }
      > = {};
      for (const m of run.members) {
        membersObj[m.name] = {
          role: m.role,
          model: m.modelAlias,
          state: m.state,
          wakeMode: m.wakeMode,
          turnCount: m.turnCount,
          worktreePath: m.worktreePath,
        };
      }
      writeJsonAtomic(path.join(run.boardDir, 'members.json'), membersObj);
      writeJsonAtomic(path.join(run.boardDir, 'channels.json'), run.channels);
    } catch {
      // ignore metadata sync failure
    }
  }

  private readBoardMessagesFromDisk(boardDir: string): SwarmBoardMessage[] {
    const boardFile = path.join(boardDir, 'board.jsonl');
    if (!fs.existsSync(boardFile)) return [];
    try {
      const raw = fs.readFileSync(boardFile, 'utf8');
      const out: SwarmBoardMessage[] = [];
      for (const line of raw.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const parsed = JSON.parse(trimmed) as Partial<SwarmBoardMessage> & {
            ts?: number | string;
          };
          const timestamp =
            typeof parsed.timestamp === 'number'
              ? parsed.timestamp
              : typeof parsed.ts === 'number'
                ? parsed.ts
                : typeof parsed.ts === 'string'
                  ? Date.parse(parsed.ts) || Date.now()
                  : Date.now();
          out.push({
            id: typeof parsed.id === 'string' && parsed.id ? parsed.id : makeMsgId(),
            agent: typeof parsed.agent === 'string' && parsed.agent ? parsed.agent : 'unknown',
            channel: typeof parsed.channel === 'string' && parsed.channel ? parsed.channel : 'general',
            text: typeof parsed.text === 'string' ? parsed.text : '',
            mentions: Array.isArray(parsed.mentions) ? parsed.mentions.map(String) : [],
            timestamp,
          });
        } catch {
          // skip malformed line
        }
      }
      return out.slice(-MAX_BOARD_MESSAGES_IN_MEMORY);
    } catch {
      return [];
    }
  }

  private appendBoardMessage(
    run: SwarmRun,
    agent: string,
    text: string,
    rawChannel?: string
  ): SwarmBoardMessage {
    const channel = rawChannel ? sanitizeSwarmSlug(rawChannel, 'channel') : 'general';
    if (!run.channels.some((c) => c.name === channel)) {
      run.channels.push({
        name: channel,
        description: `Channel #${channel}`,
        members: run.members.map((m) => m.name),
      });
    }

    const parsedMentions = parseBoardMentions(text);
    const mentions = [
      ...(parsedMentions.mentionsAll ? ['all'] : []),
      ...parsedMentions.directMentions,
      ...parsedMentions.channelMentions.map((c) => `#${c}`),
    ];

    const msg: SwarmBoardMessage = {
      id: makeMsgId(),
      agent,
      channel,
      text: text.trim().slice(0, 16_000),
      mentions,
      timestamp: Date.now(),
    };

    withBoardLock(run.boardDir, () => {
      const boardFile = path.join(run.boardDir, 'board.jsonl');
      const record = {
        id: msg.id,
        agent: msg.agent,
        channel: msg.channel,
        text: msg.text,
        mentions: msg.mentions,
        timestamp: msg.timestamp,
        ts: new Date(msg.timestamp).toISOString(),
      };
      fs.appendFileSync(boardFile, `${JSON.stringify(record)}\n`, 'utf8');
    });

    run.messages.push(msg);
    if (run.messages.length > MAX_BOARD_MESSAGES_IN_MEMORY) {
      run.messages = run.messages.slice(-MAX_BOARD_MESSAGES_IN_MEMORY);
    }
    run.updatedAt = Date.now();
    this.saveRunToDisk(run);

    // Wake any members currently parked in swarm_wait
    this.notifyBoardWaiters(run.id, msg);
    this.emitUpdate(run.workspacePath, run.modelAlias);
    return msg;
  }

  private notifyBoardWaiters(swarmId: string, msg: SwarmBoardMessage): void {
    const remaining: BoardWaiter[] = [];
    for (const waiter of this.boardWaiters) {
      const matchesSwarm = waiter.swarmId === swarmId;
      const fromOther = waiter.memberName !== msg.agent;
      const matchesChannel = !waiter.channel || waiter.channel === msg.channel;
      if (matchesSwarm && fromOther && matchesChannel) {
        waiter.cleanup();
        waiter.resolve('message');
      } else {
        remaining.push(waiter);
      }
    }
    this.boardWaiters = remaining;
  }

  private cancelBoardWaitersForSwarm(swarmId: string, memberName?: string): void {
    const remaining: BoardWaiter[] = [];
    for (const waiter of this.boardWaiters) {
      if (
        waiter.swarmId === swarmId &&
        (!memberName || waiter.memberName === memberName)
      ) {
        waiter.cleanup();
        waiter.resolve('aborted');
      } else {
        remaining.push(waiter);
      }
    }
    this.boardWaiters = remaining;
  }

  private emitUpdate(workspacePath?: string, activeModelAlias?: string | null): void {
    const ws = workspacePath || this.orchestrator.getConfig().activeWorkspace;
    const model =
      activeModelAlias ??
      this.lifecycle.getStatus().activeAlias ??
      this.orchestrator.getConfig().workspacePrefs?.lastModelAlias ??
      null;
    this.emit('swarm-update', this.getSnapshot(ws, model));
  }

  public listRuns(): SwarmRun[] {
    return Array.from(this.runs.values()).sort((a, b) => b.updatedAt - a.updatedAt);
  }

  public getRun(swarmId: string): SwarmRun | null {
    return this.runs.get(swarmId) || null;
  }

  public getSnapshot(workspacePath: string, activeModelAlias?: string | null): SwarmStateSnapshot {
    let resolvedWs: string;
    try {
      resolvedWs = resolveWorkspaceRoot(workspacePath);
    } catch {
      resolvedWs = process.cwd();
    }
    const git = detectWorkspaceGitSupport(resolvedWs);
    const swarmMd = readWorkspaceSwarmMd(resolvedWs);
    const runs = this.listRuns();
    const activeRun =
      (this.activeRunId && this.runs.get(this.activeRunId)) || runs[0] || null;
    const modelForSlots =
      activeRun?.modelAlias ||
      activeModelAlias ||
      this.lifecycle.getStatus().activeAlias ||
      Object.keys(this.lifecycle.getConfig().models)[0] ||
      null;
    const activeModelParallelSlots = this.orchestrator.getModelParallelSlots(modelForSlots);

    return {
      runs,
      activeRunId: activeRun?.id || null,
      workspacePath: resolvedWs,
      gitAvailable: git.gitAvailable,
      gitUnavailableReason: git.reason,
      swarmMdDetected: swarmMd.exists,
      activeModelParallelSlots,
    };
  }

  private ensureSwarmDirExcluded(workspacePath: string): void {
    try {
      const rel = runGit(workspacePath, ['rev-parse', '--git-path', 'info/exclude']);
      const excludePath = path.isAbsolute(rel) ? rel : path.resolve(workspacePath, rel);
      fs.mkdirSync(path.dirname(excludePath), { recursive: true });
      const existing = fs.existsSync(excludePath) ? fs.readFileSync(excludePath, 'utf8') : '';
      if (!/^\/?\.swarm\/?$/m.test(existing)) {
        fs.appendFileSync(excludePath, `${existing && !existing.endsWith('\n') ? '\n' : ''}.swarm/\n`, 'utf8');
      }
    } catch {
      // best effort; worktrees still work without the exclude entry
    }
  }

  /** Snapshot of the primary workspace (HEAD + uncommitted tracked changes) so members see current work. */
  private resolveWorktreeBase(workspacePath: string): string {
    try {
      const snap = runGit(workspacePath, ['stash', 'create']);
      if (snap) return snap;
    } catch {
      // fall through to HEAD
    }
    return 'HEAD';
  }

  private createMemberWorktree(
    workspacePath: string,
    swarmId: string,
    memberName: string
  ): { worktreePath: string | null; worktreeBranch: string | null } {
    const safeSwarm = sanitizeSwarmSlug(swarmId, 'swarmId');
    const safeMember = sanitizeSwarmSlug(memberName, 'memberName');
    const worktreesRoot = path.join(workspacePath, '.swarm', 'worktrees');
    const targetDir = assertPathInside(
      path.join(worktreesRoot, safeSwarm, safeMember),
      worktreesRoot
    );
    const branch = `swarm/${safeSwarm}/${safeMember}`;

    try {
      fs.mkdirSync(path.dirname(targetDir), { recursive: true });
      this.ensureSwarmDirExcluded(workspacePath);
      try {
        runGit(workspacePath, ['worktree', 'prune']);
      } catch {
        // ignore prune error
      }
      if (fs.existsSync(targetDir)) {
        try {
          runGit(workspacePath, ['worktree', 'remove', '--force', targetDir]);
        } catch {
          fs.rmSync(targetDir, { recursive: true, force: true });
        }
      }
      try {
        runGit(workspacePath, ['branch', '-D', branch]);
      } catch {
        // branch did not exist
      }
      const base = this.resolveWorktreeBase(workspacePath);
      runGit(workspacePath, ['worktree', 'add', '-b', branch, targetDir, base], 60_000);
      return { worktreePath: targetDir, worktreeBranch: branch };
    } catch (err) {
      this.lifecycle.addLog(
        'warn',
        'swarm',
        `Git worktree creation failed for ${memberName} (${err instanceof Error ? err.message : String(err)}); falling back to primary workspace.`
      );
      return { worktreePath: null, worktreeBranch: null };
    }
  }

  /** Commit any pending changes inside a member worktree so no work is lost on merge/cleanup. */
  private commitWorktreeChanges(worktreePath: string, memberName: string): void {
    try {
      if (!fs.existsSync(worktreePath)) return;
      const status = runGit(worktreePath, ['status', '--porcelain']);
      if (!status) return;
      runGit(worktreePath, ['add', '-A']);
      runGit(
        worktreePath,
        [
          '-c',
          'user.name=RatKing Swarm',
          '-c',
          'user.email=swarm@ratking.local',
          'commit',
          '-m',
          `swarm: ${memberName} work-in-progress`,
          '--no-verify',
        ],
        30_000
      );
    } catch (err) {
      this.lifecycle.addLog(
        'warn',
        'swarm',
        `Could not auto-commit worktree for ${memberName}: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  public mergeMemberBranches(swarmId: string): {
    merged: string[];
    conflicts: string[];
    empty: string[];
    failed: string[];
    summary: string;
  } {
    const run = this.runs.get(swarmId);
    if (!run) throw new Error('Swarm run not found.');
    const merged: string[] = [];
    const conflicts: string[] = [];
    const empty: string[] = [];
    const failed: string[] = [];

    for (const member of run.members) {
      if (!member.worktreeBranch) continue;
      if (member.worktreePath) this.commitWorktreeChanges(member.worktreePath, member.name);
      try {
        const ahead = Number(
          runGit(run.workspacePath, ['rev-list', '--count', `HEAD..${member.worktreeBranch}`])
        );
        if (!ahead) {
          empty.push(member.name);
          continue;
        }
        runGit(
          run.workspacePath,
          [
            '-c',
            'user.name=RatKing Swarm',
            '-c',
            'user.email=swarm@ratking.local',
            'merge',
            '--no-ff',
            '--no-edit',
            '-m',
            `Merge swarm member @${member.name} (${member.worktreeBranch})`,
            member.worktreeBranch,
          ],
          60_000
        );
        merged.push(member.name);
      } catch (err) {
        try {
          runGit(run.workspacePath, ['merge', '--abort']);
        } catch {
          // no merge in progress
        }
        const msg = err instanceof Error ? err.message : String(err);
        if (/conflict/i.test(msg) || /CONFLICT/.test((err as { stdout?: string })?.stdout || '')) {
          conflicts.push(member.name);
        } else {
          failed.push(`${member.name} (${msg.split('\n')[0].slice(0, 160)})`);
        }
      }
    }

    const parts = [
      `merged: ${merged.length ? merged.map((n) => `@${n}`).join(', ') : 'none'}`,
      `no new commits: ${empty.length ? empty.map((n) => `@${n}`).join(', ') : 'none'}`,
    ];
    if (conflicts.length) {
      parts.push(
        `CONFLICTS (merge aborted, branch kept — resolve manually with \`git merge <branch>\`): ${conflicts
          .map((n) => {
            const m = run.members.find((x) => x.name === n);
            return `@${n} [${m?.worktreeBranch || ''}]`;
          })
          .join(', ')}`
      );
    }
    if (failed.length) parts.push(`failed: ${failed.join('; ')}`);
    const summary = parts.join(' | ');
    this.lifecycle.addLog('info', 'swarm', `Swarm ${swarmId} merge: ${summary}`);
    return { merged, conflicts, empty, failed, summary };
  }

  public cleanupWorktrees(swarmId: string): SwarmRun {
    const run = this.runs.get(swarmId);
    if (!run) throw new Error('Swarm run not found.');

    const worktreesRoot = path.join(run.workspacePath, '.swarm', 'worktrees');
    for (const member of run.members) {
      if (member.worktreePath) {
        try {
          const safeTarget = assertPathInside(member.worktreePath, worktreesRoot);
          if (fs.existsSync(safeTarget)) {
            // Preserve uncommitted work on the member branch before the directory is removed.
            this.commitWorktreeChanges(safeTarget, member.name);
            try {
              runGit(run.workspacePath, ['worktree', 'remove', '--force', safeTarget]);
            } catch {
              fs.rmSync(safeTarget, { recursive: true, force: true });
            }
          }
        } catch (err) {
          this.lifecycle.addLog(
            'warn',
            'swarm',
            `Skipped unsafe worktree cleanup path for ${member.name}: ${err instanceof Error ? err.message : String(err)}`
          );
        }
        member.worktreePath = null;
      }
      if (member.worktreeBranch) {
        try {
          // Safe delete: refuses when the branch has unmerged commits so work is never silently discarded.
          runGit(run.workspacePath, ['branch', '-d', member.worktreeBranch]);
          member.worktreeBranch = null;
        } catch {
          this.lifecycle.addLog(
            'warn',
            'swarm',
            `Kept unmerged branch ${member.worktreeBranch} for @${member.name}; merge it (swarm_merge) or delete it manually with \`git branch -D\`.`
          );
        }
      }
    }

    try {
      runGit(run.workspacePath, ['worktree', 'prune']);
    } catch {
      // ignore
    }

    try {
      const runWorktreeDir = assertPathInside(
        path.join(worktreesRoot, sanitizeSwarmSlug(run.id, 'swarmId')),
        worktreesRoot
      );
      if (fs.existsSync(runWorktreeDir) && fs.readdirSync(runWorktreeDir).length === 0) {
        fs.rmdirSync(runWorktreeDir);
      }
    } catch {
      // ignore
    }

    run.updatedAt = Date.now();
    this.saveRunToDisk(run);
    this.emitUpdate(run.workspacePath, run.modelAlias);
    return run;
  }

  public launchSwarm(req: SwarmLaunchRequest): SwarmRun {
    const goal = String(req.goal || '').trim();
    if (!goal) {
      throw new Error('Swarm goal cannot be empty.');
    }

    const topology: SwarmTopology =
      req.topology === 'coordinator_team' ? 'coordinator_team' : 'peer_swarm';

    const daemonCfg = this.lifecycle.getConfig();
    const fallbackModel =
      this.lifecycle.getStatus().activeAlias ||
      this.orchestrator.getConfig().workspacePrefs?.lastModelAlias ||
      Object.keys(daemonCfg.models)[0] ||
      '';
    const modelAlias = String(req.modelAlias || fallbackModel).trim();
    if (!modelAlias) {
      throw new Error(
        'No local GGUF model selected. Add or scan a .gguf model in Model Config first.'
      );
    }

    const workspacePath = resolveWorkspaceRoot(
      req.workspacePath || this.orchestrator.getConfig().activeWorkspace
    );
    const gitSupport = detectWorkspaceGitSupport(workspacePath);
    const useGitWorktrees = Boolean(req.useGitWorktrees) && gitSupport.gitAvailable;

    const requestedCount = Number.isFinite(req.agentCount)
      ? Math.max(2, Math.min(6, Math.floor(req.agentCount as number)))
      : 3;
    const maxTurnsPerAgent = Number.isFinite(req.maxTurnsPerAgent)
      ? Math.max(1, Math.min(20, Math.floor(req.maxTurnsPerAgent as number)))
      : 6;
    const includeVerifier =
      topology === 'coordinator_team' ? req.includeVerifier !== false : false;

    const swarmId = makeSwarmId();
    const title =
      String(req.title || '').trim().slice(0, 80) ||
      goal.replace(/\s+/g, ' ').slice(0, 64);

    const swarmRoot = path.join(workspacePath, '.swarm', 'runs');
    const boardDir = assertPathInside(path.join(swarmRoot, swarmId), swarmRoot);
    fs.mkdirSync(boardDir, { recursive: true });

    const now = Date.now();
    const specs: Array<{
      name: string;
      role: SwarmRole;
      wakeMode: 'mentions' | 'any';
      needsWorktree: boolean;
    }> = [];

    if (topology === 'peer_swarm') {
      for (let i = 1; i <= requestedCount; i += 1) {
        specs.push({
          name: `peer-${i}`,
          role: 'peer',
          wakeMode: 'any',
          needsWorktree: useGitWorktrees,
        });
      }
    } else {
      specs.push({
        name: 'coordinator',
        role: 'coordinator',
        wakeMode: 'mentions',
        needsWorktree: false,
      });
      const workerCount = Math.max(1, requestedCount - 1 - (includeVerifier ? 1 : 0));
      for (let i = 1; i <= workerCount; i += 1) {
        specs.push({
          name: `worker-${i}`,
          role: 'worker',
          wakeMode: 'mentions',
          needsWorktree: useGitWorktrees,
        });
      }
      if (includeVerifier) {
        specs.push({
          name: 'verifier',
          role: 'verifier',
          wakeMode: 'mentions',
          needsWorktree: false,
        });
      }
    }

    const members: SwarmMember[] = [];
    for (const spec of specs) {
      const wt = spec.needsWorktree
        ? this.createMemberWorktree(workspacePath, swarmId, spec.name)
        : { worktreePath: null, worktreeBranch: null };
      const memberWorkspace = wt.worktreePath || workspacePath;

      const session = this.orchestrator.createSession({
        title: `[Swarm: ${spec.name}] ${title.slice(0, 36)}`,
        workspacePath: memberWorkspace,
        mode: 'build',
        personaId: null,
        modelAlias,
        swarmContext: {
          swarmId,
          memberName: spec.name,
          role: spec.role,
          topology,
          boardDir,
          worktreePath: wt.worktreePath,
        },
      });

      const member: SwarmMember = {
        name: spec.name,
        role: spec.role,
        sessionId: session.id,
        modelAlias,
        state: 'idle',
        wakeMode: spec.wakeMode,
        worktreePath: wt.worktreePath,
        worktreeBranch: wt.worktreeBranch,
        turnCount: 0,
        tokensUsed: 0,
        lastActiveAt: now,
        lastError: null,
      };
      members.push(member);
      this.sessionToMember.set(session.id, { swarmId, memberName: member.name });
    }

    const channels: SwarmChannel[] = [
      {
        name: 'general',
        description: 'Primary swarm coordination board',
        members: members.map((m) => m.name),
      },
    ];

    const run: SwarmRun = {
      id: swarmId,
      title,
      goal,
      topology,
      workspacePath,
      boardDir,
      modelAlias,
      status: 'running',
      useGitWorktrees,
      maxTurnsPerAgent,
      createdAt: now,
      updatedAt: now,
      members,
      channels,
      messages: [],
    };

    this.runs.set(run.id, run);
    this.activeRunId = run.id;
    this.saveRunToDisk(run);

    const parallelSlots = this.orchestrator.getModelParallelSlots(modelAlias);
    this.lifecycle.addLog(
      'info',
      'swarm',
      `Launched ${topology} swarm "${run.title}" (${members.length} agents, model=${modelAlias}, parallelSlots=${parallelSlots}, worktrees=${useGitWorktrees}).`
    );

    // Post initial goal to the shared board
    const mentionLead = topology === 'peer_swarm' ? '@all' : '@coordinator';
    const initialMsg = this.appendBoardMessage(
      run,
      'user',
      `${mentionLead} Goal: ${goal}`,
      'general'
    );

    // Wake initial agents
    if (topology === 'peer_swarm') {
      for (const member of run.members) {
        this.wakeMember(
          run,
          member,
          `A new peer swarm collaboration has started.\nGoal: ${goal}\n\nFirst call read_board(), post your concise plan via post_message(), inspect/solve independently, and verify teammates' contributions.`,
          initialMsg.id
        );
      }
    } else {
      const coordinator = run.members.find((m) => m.name === 'coordinator') || run.members[0];
      if (coordinator) {
        const roster = run.members
          .filter((m) => m.name !== coordinator.name)
          .map((m) => `@${m.name} (${m.role}${m.worktreeBranch ? `, branch ${m.worktreeBranch}` : ''})`)
          .join(', ');
        this.wakeMember(
          run,
          coordinator,
          `New Coordinator Team swarm goal:\n${goal}\n\nAvailable teammates: ${roster}.\nInspect the workspace, break the task into concrete non-overlapping assignments, and delegate via post_message() mentioning @worker-1, @worker-2, etc. When workers finish, @verifier can audit before you synthesize the final result.`,
          initialMsg.id
        );
      }
    }

    this.emitUpdate(run.workspacePath, run.modelAlias);
    return run;
  }

  private wakeMember(
    run: SwarmRun,
    member: SwarmMember,
    prompt: string,
    triggerMsgId?: string
  ): boolean {
    if (run.status !== 'running') return false;
    if (member.state === 'stopped') return false;
    if (member.turnCount >= run.maxTurnsPerAgent) return false;

    const key = this.memberKey(run.id, member.name);
    if (member.state === 'working') {
      this.pendingWakes.set(key, prompt);
      return false;
    }

    member.state = 'working';
    member.turnCount += 1;
    member.lastActiveAt = Date.now();
    member.lastError = null;
    if (triggerMsgId) {
      this.lastSeenMsgId.set(key, triggerMsgId);
    }
    run.updatedAt = Date.now();
    this.saveRunToDisk(run);
    this.emitUpdate(run.workspacePath, run.modelAlias);

    void this.orchestrator.sendUserPrompt(member.sessionId, prompt).catch((err) => {
      member.state = 'error';
      member.lastError = err instanceof Error ? err.message : String(err);
      run.updatedAt = Date.now();
      this.saveRunToDisk(run);
      this.recomputeRunStatus(run);
      this.emitUpdate(run.workspacePath, run.modelAlias);
    });

    return true;
  }

  private scheduleWakesForMessage(run: SwarmRun, msg: SwarmBoardMessage): string[] {
    if (run.status !== 'running') return [];
    const { mentionsAll, directMentions, channelMentions } = parseBoardMentions(msg.text);
    const woken: string[] = [];

    const subscribedViaChannel = new Set<string>();
    for (const chName of channelMentions) {
      const ch = run.channels.find((c) => c.name === chName);
      if (ch) {
        for (const mName of ch.members) subscribedViaChannel.add(mName);
      }
    }

    for (const member of run.members) {
      if (member.name === msg.agent) continue;
      if (member.state === 'stopped') continue;
      if (member.turnCount >= run.maxTurnsPerAgent) continue;

      const explicitlyMentioned =
        mentionsAll ||
        directMentions.includes(member.name) ||
        directMentions.some((prefix) => member.name.startsWith(`${prefix}-`)) ||
        subscribedViaChannel.has(member.name);

      // For peer_swarm (`wakeMode === 'any'`), allow natural peer replies up to 3 unmentioned turns,
      // and always wake on explicit @mentions or human ('user') posts up to maxTurnsPerAgent.
      const peerAutoWake =
        member.wakeMode === 'any' &&
        (msg.agent === 'user' || member.turnCount < Math.min(run.maxTurnsPerAgent, 3));

      if (!explicitlyMentioned && !peerAutoWake) continue;

      const wakePrompt = [
        `New swarm board message in #${msg.channel} from ${msg.agent}:`,
        msg.text,
        '',
        'Call read_board() to review the latest context, perform your work or verification, and reply via post_message() if you have concrete findings, fixes, or feedback.',
      ].join('\n');

      const startedNow = this.wakeMember(run, member, wakePrompt, msg.id);
      if (startedNow || this.pendingWakes.has(this.memberKey(run.id, member.name))) {
        woken.push(member.name);
      }
    }

    return woken;
  }

  private handleSessionTurnComplete(evt: {
    sessionId: string;
    status: AgentSession['status'];
    error: string | null;
    aborted: boolean;
    usage?: AgentSession['usage'];
  }): void {
    const ref = this.sessionToMember.get(evt.sessionId);
    if (!ref) return;
    const run = this.runs.get(ref.swarmId);
    if (!run) return;
    const member = run.members.find((m) => m.name === ref.memberName);
    if (!member) return;

    if (evt.usage) {
      member.tokensUsed =
        (evt.usage.totalInputTokens || 0) + (evt.usage.totalOutputTokens || 0);
    }
    member.lastActiveAt = Date.now();

    if (evt.aborted || run.status === 'stopped') {
      member.state = 'stopped';
    } else if (evt.status === 'error') {
      member.state = 'error';
      member.lastError = evt.error || 'Agent turn failed.';
    } else {
      member.state = 'idle';
    }

    const key = this.memberKey(run.id, member.name);
    const queuedPrompt = this.pendingWakes.get(key);
    this.pendingWakes.delete(key);

    if (
      queuedPrompt &&
      run.status === 'running' &&
      member.state === 'idle' &&
      member.turnCount < run.maxTurnsPerAgent
    ) {
      this.wakeMember(run, member, queuedPrompt);
      return;
    }

    this.recomputeRunStatus(run);
    run.updatedAt = Date.now();
    this.saveRunToDisk(run);
    this.emitUpdate(run.workspacePath, run.modelAlias);
  }

  private recomputeRunStatus(run: SwarmRun): void {
    if (run.status === 'stopped') return;
    const anyActive = run.members.some(
      (m) => m.state === 'working' || m.state === 'waiting'
    );
    if (anyActive) {
      run.status = 'running';
      return;
    }
    const allErrored =
      run.members.length > 0 && run.members.every((m) => m.state === 'error');
    if (allErrored) {
      run.status = 'error';
      return;
    }
    if (run.status === 'running') {
      run.status = 'completed';
    }
  }

  public postUserMessage(swarmId: string, text: string, channel?: string): {
    run: SwarmRun;
    message: SwarmBoardMessage;
    wokenMembers: string[];
  } {
    const run = this.runs.get(swarmId);
    if (!run) throw new Error('Swarm run not found.');
    const trimmed = String(text || '').trim();
    if (!trimmed) throw new Error('Board message cannot be empty.');

    // Re-open completed or stopped runs when the human posts a follow-up instruction
    if (run.status !== 'running') {
      run.status = 'running';
      for (const m of run.members) {
        if (m.state === 'stopped' || m.state === 'done' || m.state === 'error') {
          m.state = 'idle';
        }
        // Grant one extra turn ceiling when human explicitly sends a new board message
        if (m.turnCount >= run.maxTurnsPerAgent) {
          run.maxTurnsPerAgent = m.turnCount + 2;
        }
      }
    }

    const message = this.appendBoardMessage(run, 'user', trimmed, channel);
    const wokenMembers = this.scheduleWakesForMessage(run, message);

    // If user didn't tag anyone in coordinator_team, default-wake coordinator so human posts always get handled
    if (wokenMembers.length === 0 && run.topology === 'coordinator_team') {
      const coord = run.members.find((m) => m.role === 'coordinator' && m.state !== 'stopped');
      if (coord) {
        const wakePrompt = `Human posted on #${message.channel}:\n${message.text}\n\nReview the board and coordinate the next steps.`;
        if (this.wakeMember(run, coord, wakePrompt, message.id)) {
          wokenMembers.push(coord.name);
        }
      }
    }

    this.recomputeRunStatus(run);
    this.saveRunToDisk(run);
    this.emitUpdate(run.workspacePath, run.modelAlias);
    return { run, message, wokenMembers };
  }

  public stopMember(swarmId: string, memberName: string): SwarmRun {
    const run = this.runs.get(swarmId);
    if (!run) throw new Error('Swarm run not found.');
    const safeName = sanitizeSwarmSlug(memberName, 'memberName');
    const member = run.members.find((m) => m.name === safeName);
    if (!member) throw new Error(`Swarm member "${safeName}" not found.`);

    this.pendingWakes.delete(this.memberKey(run.id, member.name));
    this.cancelBoardWaitersForSwarm(run.id, member.name);
    this.orchestrator.stopSession(member.sessionId);
    member.state = 'stopped';
    member.lastActiveAt = Date.now();
    this.recomputeRunStatus(run);
    run.updatedAt = Date.now();
    this.saveRunToDisk(run);
    this.emitUpdate(run.workspacePath, run.modelAlias);
    return run;
  }

  public addMember(
    swarmId: string,
    req: SwarmAddMemberRequest
  ): { run: SwarmRun; member: SwarmMember } {
    const run = this.runs.get(swarmId);
    if (!run) throw new Error('Swarm run not found.');
    if (run.members.length >= 20) {
      throw new Error('Swarm member limit reached (max 20 members).');
    }
    const safeName = sanitizeSwarmSlug(req.name, 'memberName');
    if (safeName === 'all' || safeName === 'user') {
      throw new Error(`Reserved member name "${safeName}".`);
    }
    if (run.members.some((m) => m.name === safeName)) {
      throw new Error(`Swarm member "@${safeName}" already exists.`);
    }
    const brief = String(req.brief || '').trim();
    if (!brief) throw new Error('Member brief is required.');

    const role: SwarmRole =
      req.role === 'coordinator' || req.role === 'verifier' || req.role === 'peer'
        ? req.role
        : run.topology === 'peer_swarm'
          ? 'peer'
          : 'worker';
    const wakeMode = req.wakeMode || (role === 'peer' ? 'any' : 'mentions');
    const modelAlias = (req.modelAlias || run.modelAlias).trim() || run.modelAlias;
    const needsWorktree = run.useGitWorktrees && role !== 'verifier' && role !== 'coordinator';
    const wt = needsWorktree
      ? this.createMemberWorktree(run.workspacePath, run.id, safeName)
      : { worktreePath: null, worktreeBranch: null };
    const memberWorkspace = wt.worktreePath || run.workspacePath;

    const session = this.orchestrator.createSession({
      title: `[Swarm: ${safeName}] ${run.title.slice(0, 36)}`,
      workspacePath: memberWorkspace,
      mode: 'build',
      personaId: null,
      modelAlias,
      swarmContext: {
        swarmId: run.id,
        memberName: safeName,
        role,
        topology: run.topology,
        boardDir: run.boardDir,
        worktreePath: wt.worktreePath,
      },
    });

    const now = Date.now();
    const member: SwarmMember = {
      name: safeName,
      role,
      sessionId: session.id,
      modelAlias,
      state: 'idle',
      wakeMode,
      worktreePath: wt.worktreePath,
      worktreeBranch: wt.worktreeBranch,
      turnCount: 0,
      tokensUsed: 0,
      lastActiveAt: now,
      lastError: null,
    };
    run.members.push(member);
    this.sessionToMember.set(session.id, { swarmId: run.id, memberName: member.name });
    for (const ch of run.channels) {
      if (ch.name === 'general' && !ch.members.includes(member.name)) {
        ch.members.push(member.name);
      }
    }
    if (run.status !== 'running') {
      run.status = 'running';
    }

    const msg = this.appendBoardMessage(
      run,
      'user',
      `@${member.name} joined as ${member.role}. Brief: ${brief}`,
      'general'
    );
    this.wakeMember(
      run,
      member,
      `You have been added to active swarm "${run.title}" as @${member.name} (${member.role}).\nBrief: ${brief}\n\nCall read_board() to catch up, execute your assignment, and report progress via post_message().`,
      msg.id
    );

    run.updatedAt = Date.now();
    this.saveRunToDisk(run);
    this.emitUpdate(run.workspacePath, run.modelAlias);
    return { run, member };
  }

  public createChannel(
    swarmId: string,
    rawName: string,
    description?: string
  ): { run: SwarmRun; channel: SwarmChannel } {
    const run = this.runs.get(swarmId);
    if (!run) throw new Error('Swarm run not found.');
    const safeName = sanitizeSwarmSlug(rawName, 'channel');
    const existing = run.channels.find((c) => c.name === safeName);
    if (existing) {
      return { run, channel: existing };
    }
    const channel: SwarmChannel = {
      name: safeName,
      description: String(description || `Channel #${safeName}`).trim().slice(0, 140),
      members: run.members.map((m) => m.name),
    };
    run.channels.push(channel);
    run.updatedAt = Date.now();
    this.saveRunToDisk(run);
    this.emitUpdate(run.workspacePath, run.modelAlias);
    return { run, channel };
  }

  public wakeOrRestartMember(
    swarmId: string,
    memberName: string,
    prompt?: string
  ): { run: SwarmRun; member: SwarmMember; woken: boolean } {
    const run = this.runs.get(swarmId);
    if (!run) throw new Error('Swarm run not found.');
    const safeName = sanitizeSwarmSlug(memberName, 'memberName');
    const member = run.members.find((m) => m.name === safeName);
    if (!member) throw new Error(`Swarm member "@${safeName}" not found.`);

    if (run.status !== 'running') {
      run.status = 'running';
    }
    if (member.state === 'stopped' || member.state === 'done' || member.state === 'error') {
      member.state = 'idle';
      member.lastError = null;
    }
    if (member.turnCount >= run.maxTurnsPerAgent) {
      run.maxTurnsPerAgent = member.turnCount + 2;
    }

    const wakeText =
      String(prompt || '').trim() ||
      `Manual wake/check-in for @${member.name}. Call read_board() to inspect recent swarm activity, continue your assigned work, and post a status update via post_message().`;
    const woken = this.wakeMember(run, member, wakeText);
    run.updatedAt = Date.now();
    this.saveRunToDisk(run);
    this.emitUpdate(run.workspacePath, run.modelAlias);
    return { run, member, woken };
  }

  public switchMemberModel(
    swarmId: string,
    memberName: string,
    modelAlias: string
  ): { run: SwarmRun; member: SwarmMember } {
    const run = this.runs.get(swarmId);
    if (!run) throw new Error('Swarm run not found.');
    const safeName = sanitizeSwarmSlug(memberName, 'memberName');
    const member = run.members.find((m) => m.name === safeName);
    if (!member) throw new Error(`Swarm member "@${safeName}" not found.`);
    const trimmedModel = String(modelAlias || '').trim();
    if (!trimmedModel) throw new Error('Target modelAlias is required.');

    member.modelAlias = trimmedModel;
    const sess = this.orchestrator.getSession(member.sessionId);
    if (sess) {
      sess.modelAlias = trimmedModel;
    }
    run.updatedAt = Date.now();
    this.saveRunToDisk(run);
    this.emitUpdate(run.workspacePath, run.modelAlias);
    return { run, member };
  }

  public stopSwarm(swarmId: string): SwarmRun {
    const run = this.runs.get(swarmId);
    if (!run) throw new Error('Swarm run not found.');

    run.status = 'stopped';
    this.cancelBoardWaitersForSwarm(run.id);
    for (const member of run.members) {
      this.pendingWakes.delete(this.memberKey(run.id, member.name));
      this.orchestrator.stopSession(member.sessionId);
      member.state = 'stopped';
      member.lastActiveAt = Date.now();
    }
    run.updatedAt = Date.now();
    this.saveRunToDisk(run);
    this.emitUpdate(run.workspacePath, run.modelAlias);
    return run;
  }

  public deleteSwarm(swarmId: string, cleanupWorktreesFlag = true): void {
    const run = this.runs.get(swarmId);
    if (!run) throw new Error('Swarm run not found.');

    this.stopSwarm(swarmId);
    if (cleanupWorktreesFlag) {
      try {
        this.cleanupWorktrees(swarmId);
      } catch {
        // best effort
      }
    }

    for (const member of run.members) {
      this.sessionToMember.delete(member.sessionId);
      this.lastSeenMsgId.delete(this.memberKey(run.id, member.name));
      this.pendingWakes.delete(this.memberKey(run.id, member.name));
    }

    this.runs.delete(swarmId);
    if (this.activeRunId === swarmId) {
      this.activeRunId = this.listRuns()[0]?.id || null;
    }

    try {
      const manifestFile = assertPathInside(
        path.join(SWARMS_STORE_DIR, `${sanitizeSwarmSlug(swarmId, 'swarmId')}.json`),
        SWARMS_STORE_DIR
      );
      if (fs.existsSync(manifestFile)) fs.unlinkSync(manifestFile);
    } catch {
      // ignore
    }

    try {
      const swarmRunsRoot = path.join(run.workspacePath, '.swarm', 'runs');
      const safeBoardDir = assertPathInside(run.boardDir, swarmRunsRoot);
      if (fs.existsSync(safeBoardDir)) {
        fs.rmSync(safeBoardDir, { recursive: true, force: true });
      }
    } catch {
      // ignore
    }

    this.emitUpdate(run.workspacePath, run.modelAlias);
  }

  // ---- SwarmToolDelegate implementation (called natively by AgentOrchestrator) ----

  public getSwarmPromptBlock(session: AgentSession): string {
    const ctx = session.swarmContext;
    if (!ctx) return '';
    const run = this.runs.get(ctx.swarmId);
    const swarmMd = readWorkspaceSwarmMd(run?.workspacePath || session.workspacePath);
    const roster = run
      ? run.members
          .map((m) => `- @${m.name} (${m.role}${m.name === ctx.memberName ? ' — YOU' : ''})`)
          .join('\n')
      : `- @${ctx.memberName} (${ctx.role} — YOU)`;

    const canManage = ctx.role === 'coordinator' || ctx.role === 'peer';
    const boardToolsLine = canManage
      ? '- Swarm Coordination Tools: `read_board`, `post_message`, `swarm_wait`, `swarm_status`, `swarm_merge`, `swarm_add_member`, `swarm_create_channel`'
      : '- Swarm Coordination Tools: `read_board`, `post_message`, `swarm_wait`, `swarm_status`';
    const utilityToolsLine =
      ctx.role === 'verifier'
        ? '- Swarm Inspection Scripts: `swarm_diff` (inspect all swarm branches & file claims), `swarm_check` (compact fail-fast lint/test check)'
        : '- Swarm Utility Scripts: `swarm_locks` (`claim`/`release`/`list` advisory file locks), `swarm_diff` (diff across swarm branches), `swarm_check` (compact fail-fast lint/test check). Use `swarm-memory` MCP (`manage_mcp` if disconnected) to persist cross-swarm facts.';

    const roleProtocol =
      ctx.topology !== 'coordinator_team'
        ? [
            '### Peer Swarm Collaboration Protocol',
            '- You are an equal peer in a RatKing multi-agent swarm sharing a live message board.',
            '- Start with `read_board()` and `swarm_locks` (`args: "list"`) to see active claims and discoveries.',
            '- Claim target files with `swarm_locks` (`args: "claim <path> <reason>"`) before editing, and post a crisp 1-line plan via `post_message()`.',
            '- Verify edits with `swarm_check` or `get_diagnostics`, inspect cross-branch changes with `swarm_diff`, and release locks when done.',
            '- Mention `@peer-name` or `@all` when you need review or action. Post your final summary without mentions so the swarm settles.',
          ].join('\n')
        : ctx.role === 'coordinator'
          ? [
              '### Coordinator Team Protocol (Coordinator Role)',
              '- Break the goal into non-overlapping file scopes and delegate to `@worker-1`, `@worker-2`, etc. via `post_message()` (spawn extra helpers with `swarm_add_member` or sub-channels with `swarm_create_channel` when needed).',
              '- Track progress with `read_board()`, `swarm_status()`, and `swarm_diff`.',
              '- Once workers report done, ask `@verifier` to audit, then call `swarm_merge()` to integrate worker branches into the primary workspace before posting the final summary.',
            ].join('\n')
          : ctx.role === 'verifier'
            ? [
                '### Coordinator Team Protocol (Read-Only Verifier Role)',
                '- You are strictly READ-ONLY on source files (`write_file`, `patch_file`, and `swarm_merge` are disabled).',
                '- Inspect diffs across all swarm branches with `swarm_diff`, verify code with `read_file`/`search_files`/`get_diagnostics`, and run fail-fast checks with `swarm_check` or `run_command`.',
                '- Report concrete PASS/FAIL findings with exact `file:line` citations to `@coordinator` (or the responsible `@worker-*`) via `post_message()`.',
              ].join('\n')
            : [
                '### Coordinator Team Protocol (Worker Role)',
                '- Execute the specific task assigned by `@coordinator` inside your workspace' +
                  (ctx.worktreePath ? ` (isolated git worktree: ${ctx.worktreePath})` : '') +
                  '.',
                '- Claim your files with `swarm_locks` before editing, verify with `swarm_check` or `get_diagnostics`, release your locks, and report back to `@coordinator` via `post_message()`.',
              ].join('\n');

    return [
      '',
      `## Active Swarm Context`,
      `- Swarm ID: ${ctx.swarmId}`,
      `- Your Identity: @${ctx.memberName} (role: ${ctx.role}, topology: ${ctx.topology})`,
      ...(ctx.worktreePath ? [`- Isolated Git Worktree: ${ctx.worktreePath}`] : []),
      boardToolsLine,
      utilityToolsLine,
      '',
      '### Swarm Roster',
      roster,
      '',
      roleProtocol,
      ...(swarmMd.exists ? ['', '### Workspace SWARM.md Instructions', swarmMd.content] : []),
    ].join('\n');
  }

  public postMessage(
    swarmId: string,
    memberName: string,
    text: string,
    channel?: string
  ): { messageId: string; totalCount: number; wokenMembers: string[] } {
    const run = this.runs.get(swarmId);
    if (!run) throw new Error(`Swarm "${swarmId}" not found.`);
    const msg = this.appendBoardMessage(run, memberName, text, channel);
    this.lastSeenMsgId.set(this.memberKey(swarmId, memberName), msg.id);
    const wokenMembers = this.scheduleWakesForMessage(run, msg);
    return {
      messageId: msg.id,
      totalCount: run.messages.length,
      wokenMembers,
    };
  }

  public readBoard(
    swarmId: string,
    memberName: string,
    options?: { last?: number; channel?: string; sinceId?: string }
  ): string {
    const run = this.runs.get(swarmId);
    if (!run) throw new Error(`Swarm "${swarmId}" not found.`);

    const channel = options?.channel ? sanitizeSwarmSlug(options.channel, 'channel') : undefined;
    let msgs = channel ? run.messages.filter((m) => m.channel === channel) : run.messages;

    if (options?.sinceId) {
      const idx = msgs.findIndex((m) => m.id === options.sinceId);
      if (idx >= 0) {
        msgs = msgs.slice(idx + 1);
      }
    }

    const last = Math.max(1, Math.min(100, options?.last ?? 25));
    const slice = msgs.slice(-last);
    if (slice.length > 0) {
      this.lastSeenMsgId.set(this.memberKey(swarmId, memberName), slice[slice.length - 1].id);
    }

    if (slice.length === 0) {
      return channel
        ? `No messages in #${channel} yet.`
        : 'The swarm board is currently empty.';
    }

    const formatted = slice.map((m) => {
      const hhmmss = new Date(m.timestamp).toISOString().slice(11, 19);
      return `[${hhmmss}] #${m.channel} @${m.agent} (${m.id}): ${m.text}`;
    });
    return `Swarm Board (${slice.length} of ${msgs.length} messages):\n${formatted.join('\n')}`;
  }

  public async waitBoard(
    swarmId: string,
    memberName: string,
    options?: { timeoutSec?: number; channel?: string; signal?: AbortSignal }
  ): Promise<string> {
    const run = this.runs.get(swarmId);
    if (!run) throw new Error(`Swarm "${swarmId}" not found.`);
    if (options?.signal?.aborted || run.status === 'stopped') {
      return 'Swarm wait cancelled (run stopped or interrupted).';
    }

    const channel = options?.channel ? sanitizeSwarmSlug(options.channel, 'channel') : undefined;
    const key = this.memberKey(swarmId, memberName);
    const seenId = this.lastSeenMsgId.get(key);

    // Return immediately if unread messages from other agents already exist
    const filtered = channel ? run.messages.filter((m) => m.channel === channel) : run.messages;
    const seenIdx = seenId ? filtered.findIndex((m) => m.id === seenId) : -1;
    const unread = (seenIdx >= 0 ? filtered.slice(seenIdx + 1) : filtered).filter(
      (m) => m.agent !== memberName
    );
    if (unread.length > 0) {
      return this.readBoard(swarmId, memberName, {
        last: Math.min(25, unread.length + 5),
        channel,
      });
    }

    const member = run.members.find((m) => m.name === memberName);
    const prevState = member?.state;
    if (member && member.state === 'working') {
      member.state = 'waiting';
      this.emitUpdate(run.workspacePath, run.modelAlias);
    }

    const timeoutMs = Math.max(1, Math.min(120, options?.timeoutSec ?? 30)) * 1000;
    const reason = await new Promise<'message' | 'timeout' | 'aborted'>((resolve) => {
      let settled = false;
      const done = (r: 'message' | 'timeout' | 'aborted') => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(r);
      };
      const onAbort = () => done('aborted');
      const timer = setTimeout(() => done('timeout'), timeoutMs);
      const cleanup = () => {
        clearTimeout(timer);
        options?.signal?.removeEventListener('abort', onAbort);
        const idx = this.boardWaiters.indexOf(waiter);
        if (idx >= 0) this.boardWaiters.splice(idx, 1);
      };
      const waiter: BoardWaiter = {
        swarmId,
        memberName,
        channel,
        resolve: done,
        cleanup,
      };
      options?.signal?.addEventListener('abort', onAbort, { once: true });
      this.boardWaiters.push(waiter);
    });

    if (member && member.state === 'waiting' && prevState === 'working' && run.status === 'running') {
      member.state = 'working';
      this.emitUpdate(run.workspacePath, run.modelAlias);
    }

    if (reason === 'aborted') {
      return 'Swarm wait cancelled (run stopped or interrupted).';
    }
    if (reason === 'timeout') {
      return `No new messages arrived after waiting ${Math.round(timeoutMs / 1000)}s.`;
    }
    return this.readBoard(swarmId, memberName, { last: 15, channel });
  }

  public mergeBranches(swarmId: string): string {
    return this.mergeMemberBranches(swarmId).summary;
  }

  public getSwarmStatusText(swarmId: string, _memberName: string): string {
    const run = this.runs.get(swarmId);
    if (!run) throw new Error(`Swarm "${swarmId}" not found.`);
    const lines = [
      `Swarm: ${run.title} (${run.id})`,
      `Status: ${run.status} | Topology: ${run.topology} | Model: ${run.modelAlias} | Messages: ${run.messages.length}`,
      'Members:',
      ...run.members.map(
        (m) =>
          `- @${m.name} [${m.role}] state=${m.state} turns=${m.turnCount}/${run.maxTurnsPerAgent} tokens=${m.tokensUsed}${
            m.worktreeBranch ? ` branch=${m.worktreeBranch}` : ''
          }${m.lastError ? ` error="${m.lastError}"` : ''}`
      ),
    ];
    return lines.join('\n');
  }
}
