import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Eye,
  GitBranch,
  GitMerge,
  Play,
  Plus,
  Send,
  ShieldAlert,
  ShieldCheck,
  Square,
  Trash2,
  Users,
  Zap,
} from 'lucide-react';
import type { DaemonConfig, RuntimeStatus } from '../../../shared/types';
import type { PendingApproval, PendingQuestion } from '../../../shared/harnessTypes';
import type {
  SwarmLaunchRequest,
  SwarmMember,
  SwarmRun,
  SwarmStateSnapshot,
  SwarmTopology,
} from '../../../shared/swarmTypes';
import { KineticSlashes, ZineTornDivider } from '../LlameroMark';

interface SwarmBoardPanelProps {
  swarmState: SwarmStateSnapshot | null;
  daemonConfig: DaemonConfig;
  daemonStatus?: RuntimeStatus;
  defaultModelAlias: string;
  workspacePath: string;
  pendingFileMention?: { path: string; seq: number } | null;
  pendingApprovals?: PendingApproval[];
  pendingQuestions?: PendingQuestion[];
  onResolveApproval?: (approvalId: string, decision: 'once' | 'session' | 'deny') => Promise<void>;
  onLaunchSwarm: (req: SwarmLaunchRequest) => Promise<SwarmRun | null>;
  onPostBoardMessage: (swarmId: string, text: string, channel?: string) => Promise<void>;
  onStopSwarm: (swarmId: string) => Promise<void>;
  onStopMember: (swarmId: string, memberName: string) => Promise<void>;
  onWakeMember?: (swarmId: string, memberName: string) => Promise<void>;
  onAddMember?: (
    swarmId: string,
    payload: {
      name: string;
      brief: string;
      role?: 'coordinator' | 'worker' | 'peer' | 'verifier';
      modelAlias?: string;
    }
  ) => Promise<void>;
  onCreateChannel?: (swarmId: string, name: string, description?: string) => Promise<void>;
  onMergeBranches?: (swarmId: string) => Promise<void>;
  onCleanupWorktrees: (swarmId: string) => Promise<void>;
  onDeleteSwarm: (swarmId: string) => Promise<void>;
  onInspectSession: (sessionId: string) => void;
  onEnableSwarmModelSlots?: (modelAlias: string, slots: number) => Promise<void>;
}

function formatCompactTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${Math.round(n / 1000)}k`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

function formatClock(ts: number): string {
  const d = new Date(ts);
  return d.toTimeString().slice(0, 8);
}

function stateTextClass(state: SwarmMember['state'] | SwarmRun['status']): string {
  switch (state) {
    case 'working':
    case 'running':
      return 'text-accent font-medium';
    case 'waiting':
      return 'text-status-warn';
    case 'completed':
    case 'done':
      return 'text-status-ok';
    case 'error':
      return 'text-status-err';
    default:
      return 'text-ink-muted';
  }
}

function workspaceBasename(p: string): string {
  const cleaned = p.replace(/\/+$/, '');
  const idx = cleaned.lastIndexOf('/');
  return idx >= 0 ? cleaned.slice(idx + 1) || '/' : cleaned;
}

/**
 * Safely renders board text with highlighted @mentions using React elements only (never raw HTML).
 */
function renderHighlightedText(text: string): React.ReactNode {
  const parts = text.split(/(@#?[a-zA-Z0-9][a-zA-Z0-9_-]{0,39})/g);
  return parts.map((part, idx) =>
    part.startsWith('@') ? (
      <span key={idx} className="font-mono text-accent font-medium">
        {part}
      </span>
    ) : (
      <React.Fragment key={idx}>{part}</React.Fragment>
    )
  );
}

export function SwarmBoardPanel({
  swarmState,
  daemonConfig,
  daemonStatus,
  defaultModelAlias,
  workspacePath,
  pendingFileMention = null,
  pendingApprovals = [],
  pendingQuestions = [],
  onResolveApproval,
  onLaunchSwarm,
  onPostBoardMessage,
  onStopSwarm,
  onStopMember,
  onWakeMember,
  onAddMember,
  onCreateChannel,
  onMergeBranches,
  onCleanupWorktrees,
  onDeleteSwarm,
  onInspectSession,
  onEnableSwarmModelSlots,
}: SwarmBoardPanelProps) {
  const runs = swarmState?.runs || [];
  const [selectedRunId, setSelectedRunId] = useState<string | null>(swarmState?.activeRunId || null);
  const [showLauncher, setShowLauncher] = useState<boolean>(runs.length === 0);

  // Launcher form state
  const [topology, setTopology] = useState<SwarmTopology>('peer_swarm');
  const [agentCount, setAgentCount] = useState<number>(3);
  const [maxTurns, setMaxTurns] = useState<number>(6);
  const [includeVerifier, setIncludeVerifier] = useState<boolean>(true);
  const [useGitWorktrees, setUseGitWorktrees] = useState<boolean>(false);
  const [modelAlias, setModelAlias] = useState<string>(defaultModelAlias);
  const [goal, setGoal] = useState<string>('');
  const [launching, setLaunching] = useState<boolean>(false);
  const [enablingSlots, setEnablingSlots] = useState<boolean>(false);

  // Live board state
  const [channelFilter, setChannelFilter] = useState<string>('all');
  const [boardDraft, setBoardDraft] = useState<string>('');
  const [posting, setPosting] = useState<boolean>(false);
  const [showAddWorker, setShowAddWorker] = useState<boolean>(false);
  const [newWorkerName, setNewWorkerName] = useState<string>('');
  const [newWorkerRole, setNewWorkerRole] = useState<'worker' | 'peer' | 'verifier'>('worker');
  const [newWorkerBrief, setNewWorkerBrief] = useState<string>('');
  const [addingWorker, setAddingWorker] = useState<boolean>(false);
  const [showAddChannel, setShowAddChannel] = useState<boolean>(false);
  const [newChannelName, setNewChannelName] = useState<string>('');
  const [mergingBranches, setMergingBranches] = useState<boolean>(false);

  const feedEndRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const goalInputRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (!pendingFileMention?.path) return;
    const token = `@${pendingFileMention.path} `;
    if (showLauncher || !runs.length) {
      setGoal((prev) => (prev.length === 0 ? token : `${prev.trimEnd()} ${token}`));
      goalInputRef.current?.focus();
    } else {
      setBoardDraft((prev) => (prev.length === 0 ? token : `${prev.trimEnd()} ${token}`));
      composerRef.current?.focus();
    }
  }, [pendingFileMention?.seq]);

  const localAliases = useMemo(() => Object.keys(daemonConfig.models), [daemonConfig.models]);

  useEffect(() => {
    if (defaultModelAlias && daemonConfig.models[defaultModelAlias]) {
      setModelAlias(defaultModelAlias);
    } else if (!modelAlias || !daemonConfig.models[modelAlias]) {
      const first = localAliases[0] || '';
      if (first) setModelAlias(first);
    }
  }, [defaultModelAlias, localAliases, daemonConfig.models, modelAlias]);

  useEffect(() => {
    if (!selectedRunId && swarmState?.activeRunId) {
      setSelectedRunId(swarmState.activeRunId);
      setShowLauncher(false);
    } else if (selectedRunId && !runs.some((r) => r.id === selectedRunId)) {
      setSelectedRunId(runs[0]?.id || null);
      if (runs.length === 0) setShowLauncher(true);
    }
  }, [runs, selectedRunId, swarmState?.activeRunId]);

  const activeRun: SwarmRun | null = useMemo(() => {
    if (!selectedRunId) return runs[0] || null;
    return runs.find((r) => r.id === selectedRunId) || runs[0] || null;
  }, [runs, selectedRunId]);

  const filteredMessages = useMemo(() => {
    if (!activeRun) return [];
    if (channelFilter === 'all') return activeRun.messages;
    return activeRun.messages.filter((m) => m.channel === channelFilter);
  }, [activeRun, channelFilter]);

  useEffect(() => {
    feedEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [filteredMessages.length, activeRun?.id]);

  const selectedLocalModel = daemonConfig.models[modelAlias];
  const selectedModelParallel = useMemo(() => {
    if (!selectedLocalModel) return 1;
    const np = selectedLocalModel.llamaArgs.parallel;
    if (np === -1) return 4;
    return Math.max(1, np || 1);
  }, [selectedLocalModel]);

  const gitAvailable = swarmState?.gitAvailable ?? false;
  const hasActiveWorktrees = Boolean(
    activeRun?.members.some((m) => Boolean(m.worktreePath))
  );

  // Approvals and questions belonging to members of the active swarm (or any swarm worker)
  const memberSessionIdSet = useMemo(() => {
    const ids = new Set<string>();
    if (activeRun) {
      for (const m of activeRun.members) ids.add(m.sessionId);
    }
    return ids;
  }, [activeRun]);

  const memberNameBySessionId = useMemo(() => {
    const map = new Map<string, string>();
    if (activeRun) {
      for (const m of activeRun.members) map.set(m.sessionId, m.name);
    }
    return map;
  }, [activeRun]);

  const swarmApprovals = useMemo(
    () => pendingApprovals.filter((a) => memberSessionIdSet.has(a.sessionId)),
    [pendingApprovals, memberSessionIdSet]
  );

  const swarmQuestions = useMemo(
    () => pendingQuestions.filter((q) => memberSessionIdSet.has(q.sessionId)),
    [pendingQuestions, memberSessionIdSet]
  );

  const insertMention = (handle: string) => {
    const token = `@${handle} `;
    setBoardDraft((prev) => {
      const trimmed = prev.trimStart();
      if (trimmed.startsWith(token)) return prev;
      return prev.length === 0 ? token : `${prev.trimEnd()} ${token}`;
    });
    composerRef.current?.focus();
  };

  const handleLaunch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!goal.trim() || !modelAlias) return;
    setLaunching(true);
    try {
      const created = await onLaunchSwarm({
        goal: goal.trim(),
        topology,
        modelAlias,
        agentCount,
        includeVerifier: topology === 'coordinator_team' ? includeVerifier : false,
        useGitWorktrees: gitAvailable && useGitWorktrees,
        maxTurnsPerAgent: maxTurns,
        workspacePath,
      });
      if (created) {
        setSelectedRunId(created.id);
        setShowLauncher(false);
        setGoal('');
        setChannelFilter('all');
      }
    } finally {
      setLaunching(false);
    }
  };

  const handlePost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeRun || !boardDraft.trim()) return;
    setPosting(true);
    try {
      const ch = channelFilter !== 'all' ? channelFilter : 'general';
      await onPostBoardMessage(activeRun.id, boardDraft.trim(), ch);
      setBoardDraft('');
    } finally {
      setPosting(false);
    }
  };

  const handleEnableParallel = async () => {
    if (!onEnableSwarmModelSlots || !selectedLocalModel) return;
    setEnablingSlots(true);
    try {
      await onEnableSwarmModelSlots(selectedLocalModel.alias, Math.max(4, agentCount));
    } finally {
      setEnablingSlots(false);
    }
  };

  // MAIN LAUNCHER VIEW (Punk Zine Call-to-Arms Swarm Flyer)
  if (showLauncher || !activeRun) {
    return (
      <div className="flex-1 overflow-y-auto bg-canvas kinetic-canvas-bg zine-grain">
        <div className="max-w-3xl mx-auto w-full px-4 sm:px-8 py-7 sm:py-10">
          <div className="zine-spread relative px-5 sm:px-8 py-6 sm:py-7 space-y-6">
            {/* Corner Masking Tape Holding the Flyer */}
            <span
              aria-hidden="true"
              className="zine-tape -top-2.5 left-6 -rotate-4"
            />
            <span
              aria-hidden="true"
              className="zine-tape -top-2.5 right-6 rotate-5"
            />

            <div className="space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h1 className="kinetic-heading text-2xl sm:text-3xl text-ink leading-none">
                      Launch Local GGUF Swarm
                    </h1>
                    <KineticSlashes size="sm" />
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2 text-xs font-mono text-ink-muted">
                    <span className="text-ink-secondary font-bold">
                      {workspaceBasename(workspacePath)}
                    </span>
                    <span aria-hidden="true" className="text-accent font-bold">·</span>
                    <span>
                      {daemonStatus?.state === 'running' && daemonStatus.activeAlias
                        ? `Loaded: ${daemonStatus.activeAlias}`
                        : 'Model loads on launch'}
                    </span>
                    {swarmState?.swarmMdDetected && (
                      <>
                        <span aria-hidden="true" className="text-accent font-bold">·</span>
                        <span className="text-status-ok font-bold">SWARM.md active</span>
                      </>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  {runs.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => setShowLauncher(false)}
                      className="kinetic-btn bg-canvas px-3 py-1.5 text-xs text-ink hover:bg-surface whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Back to Board
                    </button>
                  ) : (
                    <span className="zine-stamp text-[11px] hidden sm:inline-flex">
                      DIY SWARM
                    </span>
                  )}
                </div>
              </div>

              <ZineTornDivider />
            </div>

            <form onSubmit={handleLaunch} className="space-y-5">
              {/* Primary Swarm Prompt Box */}
              <div className="space-y-2">
                <label
                  htmlFor="swarm-goal-input"
                  className="zine-label-strip text-[11px]"
                >
                  01 · Swarm Goal &amp; Prompt
                </label>
                <textarea
                  ref={goalInputRef}
                  id="swarm-goal-input"
                  spellCheck={true}
                  rows={5}
                  value={goal}
                  onChange={(e) => setGoal(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && goal.trim() && modelAlias) {
                      e.preventDefault();
                      void handleLaunch(e);
                    }
                  }}
                  placeholder={
                    topology === 'peer_swarm'
                      ? 'Describe the feature, refactor, or investigation for peers to plan, debate, edit, and verify on the shared board...'
                      : 'Describe the objective for @coordinator to break down across parallel workers and @verifier...'
                  }
                  className="w-full border-2 border-border-strong bg-canvas px-4 py-3 text-sm text-ink leading-relaxed placeholder:text-ink-muted focus:border-accent focus:outline-none resize-y"
                />
              </div>

              {/* Topology Selector */}
              <div className="space-y-2.5">
                <label className="zine-label-strip text-[11px]">
                  02 · Swarm Topology
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <button
                    type="button"
                    onClick={() => setTopology('peer_swarm')}
                    className={`kinetic-card px-4 py-3.5 text-left border-2 transition-colors cursor-pointer ${
                      topology === 'peer_swarm'
                        ? 'border-accent bg-accent-soft/75 text-ink'
                        : 'border-border-strong bg-canvas text-ink-secondary hover:bg-surface'
                    }`}
                  >
                    <div className="kinetic-heading text-sm text-ink">Peer Swarm</div>
                    <div className="font-mono text-[11px] text-ink-muted mt-1.5 leading-relaxed">
                      Equal peers debating, dividing work, and cross-checking on a shared board.
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setTopology('coordinator_team')}
                    className={`kinetic-card px-4 py-3.5 text-left border-2 transition-colors cursor-pointer ${
                      topology === 'coordinator_team'
                        ? 'border-accent bg-accent-soft/75 text-ink'
                        : 'border-border-strong bg-canvas text-ink-secondary hover:bg-surface'
                    }`}
                  >
                    <div className="kinetic-heading text-sm text-ink">Coordinator Team</div>
                    <div className="font-mono text-[11px] text-ink-muted mt-1.5 leading-relaxed">
                      Dedicated @coordinator dispatching tasks to workers plus a read-only @verifier.
                    </div>
                  </button>
                </div>
              </div>

              {/* Model + Concurrency Row */}
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 pt-1">
                <div className="sm:col-span-6 space-y-1.5">
                  <label className="block font-mono text-[11px] font-bold uppercase tracking-wider text-ink-secondary">
                    Local GGUF Model
                  </label>
                <select
                  value={modelAlias}
                  onChange={(e) => setModelAlias(e.target.value)}
                  className="w-full rounded-sm border border-border-strong bg-surface px-3 py-2 font-mono text-xs text-ink focus:border-accent focus:outline-none"
                >
                  {localAliases.length === 0 ? (
                    <option value="">No local GGUF models configured</option>
                  ) : (
                    localAliases.map((alias) => {
                      const m = daemonConfig.models[alias];
                      const np = m.llamaArgs.parallel === -1 ? 'auto' : m.llamaArgs.parallel || 1;
                      const loadedTag =
                        daemonStatus?.state === 'running' && daemonStatus.activeAlias === alias
                          ? ' · loaded'
                          : '';
                      return (
                        <option key={alias} value={alias}>
                          {alias} (-np {np}
                          {loadedTag})
                        </option>
                      );
                    })
                  )}
                </select>
              </div>

              <div className="sm:col-span-3 space-y-1.5">
                <label className="block text-xs font-medium text-ink-secondary">
                  Agents <span className="font-mono text-ink-muted">(2–6)</span>
                </label>
                <input
                  type="number"
                  min={2}
                  max={6}
                  value={agentCount}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v)) {
                      setAgentCount(Math.max(2, Math.min(6, Math.round(v))));
                    }
                  }}
                  className="w-full rounded-sm border border-border-strong bg-surface px-3 py-2 font-mono text-xs tabular-nums text-ink focus:border-accent focus:outline-none"
                />
              </div>

              <div className="sm:col-span-3 space-y-1.5">
                <label className="block text-xs font-medium text-ink-secondary">
                  Max Turns / Agent
                </label>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={maxTurns}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v)) {
                      setMaxTurns(Math.max(1, Math.min(20, Math.round(v))));
                    }
                  }}
                  className="w-full rounded-sm border border-border-strong bg-surface px-3 py-2 font-mono text-xs tabular-nums text-ink focus:border-accent focus:outline-none"
                />
              </div>
            </div>

            {selectedLocalModel && selectedModelParallel < 2 && (
              <div className="rounded-sm border border-status-warn/50 bg-status-warn/5 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="text-ink-secondary leading-relaxed">
                  <span className="font-mono font-semibold text-status-warn">-np 1</span> is set on{' '}
                  <span className="font-mono text-ink">{selectedLocalModel.alias}</span>. Enable
                  parallel slots so swarm agents can infer concurrently on one llama-server.
                </div>
                {onEnableSwarmModelSlots && (
                  <button
                    type="button"
                    disabled={enablingSlots}
                    onClick={() => void handleEnableParallel()}
                    className="inline-flex items-center gap-1.5 rounded-sm border border-accent bg-canvas px-3 py-1.5 text-xs font-medium text-accent hover:bg-accent hover:text-accent-ink transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Zap className="h-3.5 w-3.5" />
                    {enablingSlots
                      ? 'Updating model...'
                      : `Enable -np ${Math.max(4, agentCount)} Preset`}
                  </button>
                )}
              </div>
            )}

            {/* Execution Options */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 border-t border-border-subtle pt-4">
              <label
                className={`flex items-start gap-2.5 text-xs ${
                  gitAvailable ? 'text-ink-secondary cursor-pointer' : 'text-ink-muted opacity-65'
                }`}
              >
                <input
                  type="checkbox"
                  disabled={!gitAvailable}
                  checked={gitAvailable && useGitWorktrees}
                  onChange={(e) => setUseGitWorktrees(e.target.checked)}
                  className="mt-0.5 accent-accent"
                />
                <span>
                  <span className="font-medium text-ink">Isolate workers in Git worktrees</span>
                  <span className="block text-[11px] text-ink-muted mt-0.5">
                    {gitAvailable
                      ? 'Each agent edits its own branch under .swarm/worktrees/ for safe merging.'
                      : swarmState?.gitUnavailableReason ||
                        'Git repository with a HEAD commit is required.'}
                  </span>
                </span>
              </label>

              {topology === 'coordinator_team' && (
                <label className="flex items-start gap-2.5 text-xs text-ink-secondary cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeVerifier}
                    onChange={(e) => setIncludeVerifier(e.target.checked)}
                    className="mt-0.5 accent-accent"
                  />
                  <span>
                    <span className="font-medium text-ink">
                      Include read-only <span className="font-mono">@verifier</span>
                    </span>
                    <span className="block text-[11px] text-ink-muted mt-0.5">
                      Audits edits and runs tests without file-write permissions.
                    </span>
                  </span>
                </label>
              )}
            </div>

            {swarmState?.swarmMdDetected && (
              <div className="flex items-center gap-2 text-xs font-mono text-status-ok">
                <ShieldCheck className="h-4 w-4 shrink-0" />
                <span>Workspace SWARM.md detected and automatically injected into every agent.</span>
              </div>
            )}

              <div className="flex items-center justify-between gap-4 pt-3 border-t-2 border-dashed border-border-strong/50">
                <span className="font-mono text-[11px] text-ink-muted">
                  Ctrl/Cmd + Enter to launch
                </span>
                <button
                  type="submit"
                  disabled={launching || !goal.trim() || !modelAlias}
                  className="kinetic-btn inline-flex items-center justify-center gap-2 bg-accent px-5 py-2.5 text-xs font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-45 whitespace-nowrap cursor-pointer"
                >
                  <Play className="h-3.5 w-3.5" />
                  {launching ? 'Launching Swarm...' : 'Launch Swarm'}
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>
    );
  }

  // LIVE FULL-VIEWPORT SWARM BOARD (Primary Prompting & Viewing Window)
  const workingCount = activeRun.members.filter((m) => m.state === 'working').length;
  const activeChannelName = channelFilter !== 'all' ? channelFilter : 'general';

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-transparent">
      {/* Top Swarm Run Command Bar */}
      <div className="px-4 sm:px-5 py-2.5 border-b border-border-subtle bg-surface/92 backdrop-blur-xs flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex flex-wrap items-center gap-3 min-w-0 flex-1">
          <select
            value={activeRun.id}
            onChange={(e) => {
              setSelectedRunId(e.target.value);
              setChannelFilter('all');
            }}
            aria-label="Select swarm run"
            className="min-w-[180px] max-w-sm rounded-sm border border-border-strong bg-canvas px-2.5 py-1.5 text-xs font-semibold text-ink focus:border-accent focus:outline-none truncate"
          >
            {runs.map((r) => (
              <option key={r.id} value={r.id}>
                {r.title} ({r.status})
              </option>
            ))}
          </select>

          <div className="flex flex-wrap items-center gap-x-2 font-mono text-[11px] text-ink-muted tabular-nums">
            <span className={stateTextClass(activeRun.status)}>{activeRun.status}</span>
            <span aria-hidden="true">·</span>
            <span>{activeRun.topology === 'peer_swarm' ? 'peer swarm' : 'coordinator team'}</span>
            <span aria-hidden="true">·</span>
            <span className="text-ink-secondary">{activeRun.modelAlias}</span>
            <span aria-hidden="true">·</span>
            <span>{activeRun.messages.length} msgs</span>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {hasActiveWorktrees && (
            <>
              {onMergeBranches && (
                <button
                  type="button"
                  disabled={mergingBranches}
                  onClick={async () => {
                    setMergingBranches(true);
                    try {
                      await onMergeBranches(activeRun.id);
                    } finally {
                      setMergingBranches(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-sm border border-accent/60 bg-accent/10 px-2.5 py-1 text-xs font-medium text-accent hover:bg-accent hover:text-accent-ink transition-colors disabled:opacity-50 whitespace-nowrap cursor-pointer"
                >
                  <GitMerge className="h-3.5 w-3.5" />
                  {mergingBranches ? 'Merging...' : 'Merge branches'}
                </button>
              )}
              <button
                type="button"
                onClick={() => void onCleanupWorktrees(activeRun.id)}
                className="inline-flex items-center gap-1.5 rounded-sm border border-border-strong bg-canvas px-2.5 py-1 text-xs text-ink-secondary hover:border-accent hover:text-ink transition-colors whitespace-nowrap cursor-pointer"
              >
                <GitBranch className="h-3.5 w-3.5" />
                Clean worktrees
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => setShowLauncher(true)}
            className="inline-flex items-center gap-1.5 rounded-sm border border-border-strong bg-canvas px-2.5 py-1 text-xs font-medium text-ink hover:border-accent transition-colors whitespace-nowrap cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            New Swarm
          </button>

          {activeRun.status === 'running' && (
            <button
              type="button"
              onClick={() => void onStopSwarm(activeRun.id)}
              title="Stop all swarm agents"
              className="inline-flex items-center gap-1 rounded-sm border border-status-err/50 px-2.5 py-1 text-xs font-medium text-status-err hover:bg-status-err hover:text-white transition-colors whitespace-nowrap cursor-pointer"
            >
              <Square className="h-3 w-3" />
              Stop
            </button>
          )}

          <button
            type="button"
            onClick={() => void onDeleteSwarm(activeRun.id)}
            title="Delete swarm run"
            className="p-1.5 rounded-sm border border-transparent text-ink-muted hover:text-status-err hover:border-status-err/60 transition-colors cursor-pointer"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Main Split: Left Roster Rail + Center Board & Prompting Window */}
      <div className="flex-1 flex flex-col md:flex-row min-h-0">
        {/* Left Swarm Roster Rail */}
        <aside className="w-full md:w-64 lg:w-72 border-b md:border-b-0 md:border-r border-border-subtle bg-surface/40 flex flex-col max-h-56 md:max-h-none shrink-0">
          <div className="px-3.5 py-2.5 border-b border-border-subtle flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 font-mono text-[11px] text-ink-secondary tabular-nums">
              <Users className="h-3.5 w-3.5 text-accent shrink-0" />
              <span className="font-semibold text-ink">Roster</span>
              <span className="text-ink-muted">
                {workingCount}/{activeRun.members.length} active
              </span>
            </div>
            {onAddMember && (
              <button
                type="button"
                onClick={() => setShowAddWorker((v) => !v)}
                className="inline-flex items-center gap-1 font-mono text-[11px] text-accent hover:underline whitespace-nowrap cursor-pointer"
              >
                <Plus className="h-3 w-3" />
                {showAddWorker ? 'Cancel' : 'Add'}
              </button>
            )}
          </div>

          <div className="flex-1 overflow-y-auto px-3 py-2 space-y-1.5">
            {showAddWorker && onAddMember && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!newWorkerName.trim() || !newWorkerBrief.trim()) return;
                  setAddingWorker(true);
                  try {
                    await onAddMember(activeRun.id, {
                      name: newWorkerName.trim(),
                      brief: newWorkerBrief.trim(),
                      role: newWorkerRole,
                    });
                    setNewWorkerName('');
                    setNewWorkerBrief('');
                    setShowAddWorker(false);
                  } finally {
                    setAddingWorker(false);
                  }
                }}
                className="rounded-sm border border-border-strong bg-canvas p-2.5 space-y-2 mb-2"
              >
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={newWorkerName}
                    onChange={(e) => setNewWorkerName(e.target.value)}
                    placeholder="name (e.g. tests)"
                    className="flex-1 min-w-0 rounded-sm border border-border-subtle bg-surface px-2 py-1 text-[11px] font-mono text-ink focus:border-accent focus:outline-none"
                  />
                  <select
                    value={newWorkerRole}
                    onChange={(e) =>
                      setNewWorkerRole(e.target.value as 'worker' | 'peer' | 'verifier')
                    }
                    className="rounded-sm border border-border-subtle bg-surface px-1.5 py-1 text-[11px] font-mono text-ink focus:border-accent focus:outline-none"
                  >
                    <option value="worker">worker</option>
                    <option value="peer">peer</option>
                    <option value="verifier">verifier</option>
                  </select>
                </div>
                <input
                  type="text"
                  value={newWorkerBrief}
                  onChange={(e) => setNewWorkerBrief(e.target.value)}
                  placeholder="Assignment / brief..."
                  className="w-full rounded-sm border border-border-subtle bg-surface px-2 py-1 text-[11px] text-ink focus:border-accent focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={addingWorker || !newWorkerName.trim() || !newWorkerBrief.trim()}
                  className="w-full rounded-sm bg-accent px-2.5 py-1 text-[11px] font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-40 cursor-pointer"
                >
                  {addingWorker ? 'Spawning...' : 'Spawn Worker'}
                </button>
              </form>
            )}

            {activeRun.members.map((member) => (
              <div
                key={member.name}
                className="py-2 border-b border-border-subtle/60 last:border-0 space-y-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => insertMention(member.name)}
                    title={`Mention @${member.name} in prompt`}
                    className="flex items-center gap-1.5 font-mono text-xs truncate text-left hover:text-accent transition-colors cursor-pointer min-w-0"
                  >
                    {member.state === 'working' && (
                      <span
                        className="inline-block h-1.5 w-1.5 rounded-full bg-status-ok animate-pulse shrink-0"
                        aria-hidden="true"
                      />
                    )}
                    <span className="font-semibold text-ink truncate">@{member.name}</span>
                  </button>

                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => onInspectSession(member.sessionId)}
                      title={`Inspect @${member.name} transcript & tool calls`}
                      className="p-1 rounded-sm text-ink-muted hover:text-accent hover:bg-elevated transition-colors cursor-pointer"
                    >
                      <Eye className="h-3.5 w-3.5" />
                    </button>
                    {onWakeMember &&
                      (member.state === 'idle' ||
                        member.state === 'stopped' ||
                        member.state === 'done' ||
                        member.state === 'error') && (
                        <button
                          type="button"
                          onClick={() => void onWakeMember(activeRun.id, member.name)}
                          title={`Wake @${member.name}`}
                          className="p-1 rounded-sm text-ink-muted hover:text-status-ok hover:bg-elevated transition-colors cursor-pointer"
                        >
                          <Play className="h-3 w-3" />
                        </button>
                      )}
                    {(member.state === 'working' || member.state === 'waiting') && (
                      <button
                        type="button"
                        onClick={() => void onStopMember(activeRun.id, member.name)}
                        title={`Stop @${member.name}`}
                        className="p-1 rounded-sm text-ink-muted hover:text-status-err hover:bg-elevated transition-colors cursor-pointer"
                      >
                        <Square className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="font-mono text-[10px] text-ink-muted tabular-nums flex flex-wrap items-center gap-x-1.5">
                  <span className="text-ink-secondary">{member.role}</span>
                  <span aria-hidden="true">·</span>
                  <span className={stateTextClass(member.state)}>{member.state}</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {member.turnCount}/{activeRun.maxTurnsPerAgent} turns
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{formatCompactTokens(member.tokensUsed)} tok</span>
                </div>

                {member.worktreeBranch && (
                  <div
                    className="font-mono text-[10px] text-ink-muted truncate"
                    title={member.worktreeBranch}
                  >
                    {member.worktreeBranch}
                  </div>
                )}

                {member.lastError && (
                  <div className="font-mono text-[10px] text-status-err line-clamp-2">
                    {member.lastError}
                  </div>
                )}
              </div>
            ))}
          </div>
        </aside>

        {/* Center Board Stream + Prompting Window */}
        <div className="flex-1 flex flex-col min-w-0 min-h-0">
          {/* Channel Filter Bar */}
          <div className="px-4 sm:px-6 py-2 border-b border-border-subtle flex items-center justify-between gap-3 font-mono text-xs shrink-0">
            <div className="flex items-center gap-3 overflow-x-auto min-w-0">
              <button
                type="button"
                onClick={() => setChannelFilter('all')}
                className={`whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  channelFilter === 'all'
                    ? 'text-accent font-semibold'
                    : 'text-ink-muted hover:text-ink'
                }`}
              >
                all
              </button>
              {activeRun.channels.map((ch) => (
                <button
                  key={ch.name}
                  type="button"
                  onClick={() => setChannelFilter(ch.name)}
                  className={`whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    channelFilter === ch.name
                      ? 'text-accent font-semibold'
                      : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  #{ch.name}
                </button>
              ))}
            </div>

            {onCreateChannel &&
              (showAddChannel ? (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!newChannelName.trim()) return;
                    await onCreateChannel(activeRun.id, newChannelName.trim());
                    setNewChannelName('');
                    setShowAddChannel(false);
                  }}
                  className="flex items-center gap-1.5 shrink-0"
                >
                  <input
                    type="text"
                    value={newChannelName}
                    onChange={(e) => setNewChannelName(e.target.value)}
                    placeholder="channel"
                    className="w-24 rounded-sm border border-border-strong bg-surface px-2 py-0.5 text-xs text-ink focus:border-accent focus:outline-none"
                    autoFocus
                  />
                  <button
                    type="submit"
                    className="text-accent hover:underline whitespace-nowrap cursor-pointer"
                  >
                    Add
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowAddChannel(false)}
                    className="text-ink-muted hover:text-ink cursor-pointer"
                  >
                    ×
                  </button>
                </form>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowAddChannel(true)}
                  title="Create new channel"
                  className="text-ink-muted hover:text-accent whitespace-nowrap shrink-0 cursor-pointer"
                >
                  + Channel
                </button>
              ))}
          </div>

          {/* Pending Swarm Worker Tool Approvals / Questions */}
          {(swarmApprovals.length > 0 || swarmQuestions.length > 0) && (
            <div className="px-4 sm:px-6 py-2.5 border-b border-status-warn/40 bg-status-warn/8 space-y-2 shrink-0">
              {swarmApprovals.map((approval) => {
                const who = memberNameBySessionId.get(approval.sessionId);
                return (
                  <div
                    key={approval.id}
                    className="flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <ShieldAlert className="h-3.5 w-3.5 text-status-warn shrink-0" />
                      <span className="font-mono text-ink truncate">
                        {who ? `@${who}` : approval.toolName} · {approval.action}:{' '}
                        {approval.resource || approval.reason}
                      </span>
                    </div>
                    {onResolveApproval && (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => void onResolveApproval(approval.id, 'once')}
                          className="rounded-sm bg-accent px-2.5 py-1 text-[11px] font-semibold text-accent-ink hover:bg-accent-hover cursor-pointer"
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          onClick={() => void onResolveApproval(approval.id, 'session')}
                          className="rounded-sm border border-border-strong bg-canvas px-2.5 py-1 text-[11px] text-ink hover:border-accent cursor-pointer"
                        >
                          Allow Session
                        </button>
                        <button
                          type="button"
                          onClick={() => void onResolveApproval(approval.id, 'deny')}
                          className="rounded-sm border border-status-err/50 px-2.5 py-1 text-[11px] text-status-err hover:bg-status-err hover:text-white cursor-pointer"
                        >
                          Deny
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}

              {swarmQuestions.map((q) => {
                const who = memberNameBySessionId.get(q.sessionId);
                return (
                  <div
                    key={q.id}
                    className="flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <span className="font-mono text-ink truncate">
                      {who ? `@${who}` : 'Agent'} needs input:{' '}
                      {q.questions[0]?.question || q.title}
                    </span>
                    <button
                      type="button"
                      onClick={() => onInspectSession(q.sessionId)}
                      className="rounded-sm bg-accent px-2.5 py-1 text-[11px] font-semibold text-accent-ink hover:bg-accent-hover whitespace-nowrap cursor-pointer"
                    >
                      Answer
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {/* Live Shared Board Feed */}
          <div className="flex-1 overflow-y-auto px-5 sm:px-8 py-5 min-h-0">
            <div className="max-w-3xl mx-auto space-y-4">
              {/* Goal Summary Header */}
              <div className="pb-3 border-b border-border-subtle space-y-1">
                <div className="font-mono text-[11px] text-ink-muted">Swarm Objective</div>
                <p className="text-sm text-ink leading-relaxed whitespace-pre-wrap">
                  {activeRun.goal}
                </p>
              </div>

              {filteredMessages.length === 0 ? (
                <div className="py-16 text-center text-xs font-mono text-ink-muted">
                  Waiting for swarm agents to post to #{activeChannelName}...
                </div>
              ) : (
                filteredMessages.map((msg) => {
                  const memberForMsg = activeRun.members.find((m) => m.name === msg.agent);
                  const isUser = msg.agent === 'user';
                  return (
                    <div
                      key={msg.id}
                      className={`pb-4 border-b border-border-subtle/60 last:border-0 space-y-1.5 ${
                        isUser ? 'bg-surface/50 rounded-sm px-4 py-3 border border-border-subtle' : ''
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 font-mono text-[11px] tabular-nums">
                        <div className="flex items-center gap-2 min-w-0">
                          {memberForMsg ? (
                            <button
                              type="button"
                              onClick={() => onInspectSession(memberForMsg.sessionId)}
                              title={`Inspect @${msg.agent} transcript`}
                              className="font-semibold text-ink hover:text-accent transition-colors cursor-pointer truncate"
                            >
                              @{msg.agent}
                            </button>
                          ) : (
                            <span
                              className={
                                isUser
                                  ? 'text-accent font-semibold'
                                  : 'text-ink font-semibold'
                              }
                            >
                              @{msg.agent}
                            </span>
                          )}
                          <span aria-hidden="true" className="text-ink-muted">
                            ·
                          </span>
                          <span className="text-ink-muted">#{msg.channel}</span>
                        </div>
                        <span className="text-ink-muted shrink-0">
                          {formatClock(msg.timestamp)}
                        </span>
                      </div>
                      <div className="text-[13.5px] text-ink-secondary whitespace-pre-wrap break-words leading-relaxed">
                        {renderHighlightedText(msg.text)}
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={feedEndRef} />
            </div>
          </div>

          {/* Primary Swarm Prompt & Steering Composer */}
          <div className="border-t border-border-subtle bg-canvas/95 backdrop-blur-xs px-5 sm:px-8 py-3.5 shrink-0">
            <form onSubmit={handlePost} className="max-w-3xl mx-auto space-y-2">
              <div className="flex items-center gap-2 overflow-x-auto font-mono text-[11px] text-ink-muted">
                <span className="shrink-0">Direct to:</span>
                <button
                  type="button"
                  onClick={() => insertMention('all')}
                  className="text-ink-secondary hover:text-accent whitespace-nowrap shrink-0 cursor-pointer"
                >
                  @all
                </button>
                {activeRun.members.map((m) => (
                  <button
                    key={m.name}
                    type="button"
                    onClick={() => insertMention(m.name)}
                    className="text-ink-secondary hover:text-accent whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    @{m.name}
                  </button>
                ))}
              </div>

              <div className="rounded-sm border border-border-strong bg-surface focus-within:border-accent transition-colors flex items-end gap-2 p-2">
                <textarea
                  ref={composerRef}
                  spellCheck={true}
                  rows={2}
                  value={boardDraft}
                  onChange={(e) => setBoardDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      void handlePost(e);
                    }
                  }}
                  placeholder={`Prompt the swarm in #${activeChannelName}... (@all, @coordinator, @worker-1)`}
                  className="flex-1 bg-transparent px-2 py-1 text-sm text-ink placeholder:text-ink-muted focus:outline-none resize-none leading-relaxed"
                />
                <button
                  type="submit"
                  disabled={posting || !boardDraft.trim()}
                  title="Send to swarm board (Enter)"
                  className="kinetic-btn inline-flex items-center justify-center gap-1.5 bg-accent px-3.5 py-2 text-xs font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-40 shrink-0 whitespace-nowrap cursor-pointer"
                >
                  <Send className="h-3.5 w-3.5" />
                  <span>Send</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
