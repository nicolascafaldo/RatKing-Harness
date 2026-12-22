import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FolderOpen,
  Plus,
  Send,
  Square,
  PanelRightClose,
  PanelRightOpen,
  SlidersHorizontal,
  Trash2,
  ChevronDown,
  ChevronRight,
  CheckCircle2,
  XCircle,
  Clock,
  ShieldAlert,
  FileCode2,
  AtSign,
  Play,
  Minimize2,
  X,
  MessageSquare,
  LayoutGrid,
  ArrowLeft,
  Plug,
  Sparkles,
  Wrench,
  Terminal,
  PowerOff,
  Power,
  RotateCcw,
  Globe,
  Users,
  Copy,
  Check,
} from 'lucide-react';
import { MarkdownContent } from '../ui/MarkdownContent';
import { CompactionHandoffCard } from './CompactionHandoffCard';
import type { DaemonConfig, HostTelemetrySnapshot, RuntimeStatus } from '../../../shared/types';
import { resolveContextBudget as resolveSharedContextBudget } from '../../../shared/contextBudget';
import type {
  AgentMode,
  AgentSession,
  ArtifactType,
  GitChangeFile,
  HarnessConfig,
  McpServerRuntime,
  PendingApproval,
  PendingQuestion,
  QuestionAnswerPayload,
  ToolCallRecord,
  WorkspaceEntry,
} from '../../../shared/harnessTypes';
import {
  isSwarmCapableModel,
  type SwarmLaunchRequest,
  type SwarmRun,
  type SwarmStateSnapshot,
} from '../../../shared/swarmTypes';
import type { ThemeId } from '../../themes/theme';
import { ArtifactsWorkbench, type RightTab } from './ArtifactsWorkbench';
import { SwarmBoardPanel } from './SwarmBoardPanel';
import { MissionControlView } from './MissionControlView';
import { HarnessDrawers, type HarnessDrawerTab } from './HarnessDrawers';
import { AgentQuestionModal } from './AgentQuestionModal';
import { KineticSlashes, LlameroIcon } from '../LlameroMark';
import { formatTimestamp } from '../../utils/format';
import {
  buildSlashCatalog,
  rankSlashItems,
  resolveClosestSlashItem,
  type SlashCommandItem,
} from '../../utils/slashCommands';

interface WorkspaceViewProps {
  daemonConfig: DaemonConfig;
  daemonStatus: RuntimeStatus;
  harnessConfig: HarnessConfig;
  sessions: AgentSession[];
  mcpRuntimes: McpServerRuntime[];
  pendingApprovals: PendingApproval[];
  pendingQuestions: PendingQuestion[];
  themeId: ThemeId;
  onSelectTheme: (id: ThemeId) => void;
  onExitWorkspace: () => void;
  onUpdateHarnessConfig: (patch: Partial<HarnessConfig>) => Promise<void>;
  onCreateSession: (opts?: {
    title?: string;
    workspacePath?: string;
    agentId?: string;
    mode?: AgentMode;
    personaId?: string | null;
    modelAlias?: string;
  }) => Promise<AgentSession>;
  onUpdateSessionMeta: (
    sessionId: string,
    patch: {
      title?: string;
      agentId?: string;
      mode?: AgentMode;
      personaId?: string | null;
      modelAlias?: string;
    }
  ) => Promise<void>;
  onDeleteSession: (sessionId: string) => Promise<void>;
  onSendPrompt: (sessionId: string, content: string, attachments: string[]) => Promise<void>;
  onStopSession: (sessionId: string) => Promise<void>;
  onCompactSession: (sessionId: string, instructions?: string) => Promise<void>;
  onInitAgentsMd: (sessionId: string) => Promise<void>;
  onAddComment: (
    sessionId: string,
    payload: { artifactType: ArtifactType | 'diff'; sectionRef: string; selectedText?: string; body: string }
  ) => Promise<void>;
  onToggleComment: (sessionId: string, commentId: string) => Promise<void>;
  onApprovePlan: (sessionId: string) => Promise<void>;
  onRevisePlan: (sessionId: string) => Promise<void>;
  onResolveApproval: (approvalId: string, decision: 'once' | 'session' | 'deny') => Promise<void>;
  onResolveQuestion: (questionId: string, payload: QuestionAnswerPayload) => Promise<void>;
  onConnectMcp: (id: string) => Promise<void>;
  onDisconnectMcp: (id: string) => Promise<void>;
  onLoadModel?: (alias: string) => Promise<void>;
  onUnloadActive?: () => Promise<void>;
  swarmState: SwarmStateSnapshot | null;
  onLaunchSwarm: (req: SwarmLaunchRequest) => Promise<SwarmRun | null>;
  onPostSwarmBoard: (swarmId: string, text: string, channel?: string) => Promise<void>;
  onStopSwarm: (swarmId: string) => Promise<void>;
  onStopSwarmMember: (swarmId: string, memberName: string) => Promise<void>;
  onWakeSwarmMember?: (swarmId: string, memberName: string) => Promise<void>;
  onAddSwarmMember?: (
    swarmId: string,
    payload: { name: string; brief: string; role?: 'coordinator' | 'worker' | 'peer' | 'verifier'; modelAlias?: string }
  ) => Promise<void>;
  onCreateSwarmChannel?: (swarmId: string, name: string, description?: string) => Promise<void>;
  onMergeSwarmBranches?: (swarmId: string) => Promise<void>;
  onCleanupSwarmWorktrees: (swarmId: string) => Promise<void>;
  onDeleteSwarm: (swarmId: string) => Promise<void>;
  onEnableSwarmModelSlots?: (modelAlias: string, slots: number) => Promise<void>;
  telemetry?: HostTelemetrySnapshot | null;
  onToast: (text: string, kind?: 'info' | 'error') => void;
}

function formatTokenCount(n: number): string {
  if (n >= 1000000) return `${(n / 1000000).toFixed(1)}M`;
  if (n >= 10000) return `${Math.round(n / 1000)}k`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

function workspaceBasename(fullPath: string): string {
  const trimmed = fullPath.replace(/\/+$/, '');
  const parts = trimmed.split('/');
  return parts[parts.length - 1] || trimmed || 'workspace';
}

function ToolCallRow({
  tc,
  onResolveApproval,
  onOpenQuestion,
}: {
  tc: ToolCallRecord;
  onResolveApproval: (approvalId: string, decision: 'once' | 'session' | 'deny') => Promise<void>;
  onOpenQuestion?: (questionId: string) => void;
}) {
  const [expanded, setExpanded] = useState(
    tc.status === 'pending_approval' || tc.status === 'pending_question'
  );

  useEffect(() => {
    if (tc.status === 'pending_approval' || tc.status === 'pending_question') {
      setExpanded(true);
    }
  }, [tc.status]);

  const statusIcon =
    tc.status === 'completed' ? (
      <CheckCircle2 className="h-3 w-3 text-status-ok shrink-0" />
    ) : tc.status === 'denied' || tc.status === 'error' ? (
      <XCircle className="h-3 w-3 text-status-err shrink-0" />
    ) : tc.status === 'pending_approval' ? (
      <ShieldAlert className="h-3 w-3 text-status-warn shrink-0" />
    ) : tc.status === 'pending_question' ? (
      <MessageSquare className="h-3 w-3 text-accent shrink-0" />
    ) : (
      <Clock className="h-3 w-3 text-accent shrink-0" />
    );

  const argPreview =
    typeof tc.args.name === 'string'
      ? tc.args.name
      : typeof tc.args.path === 'string'
        ? tc.args.path
        : typeof tc.args.command === 'string'
          ? tc.args.command
          : typeof tc.args.query === 'string'
            ? tc.args.query
            : typeof tc.args.pattern === 'string'
              ? tc.args.pattern
              : (() => {
                  const firstStr = Object.values(tc.args || {}).find(
                    (v): v is string => typeof v === 'string' && v.trim().length > 0
                  );
                  return firstStr ? firstStr.slice(0, 72) : '';
                })();

  const sourceKind =
    tc.sourceKind ||
    (tc.name === 'use-skill' || tc.name === 'use_skill'
      ? 'skill'
      : tc.name.startsWith('mcp__') || tc.name.startsWith('mcp-')
        ? 'mcp'
        : 'builtin');

  const sourceLabel =
    tc.sourceLabel ||
    (sourceKind === 'mcp'
      ? 'MCP'
      : sourceKind === 'skill'
        ? 'Skill'
        : sourceKind === 'custom'
          ? 'Custom Tool'
          : 'Tool');

  const sourceIcon =
    sourceKind === 'mcp' ? (
      <Plug className="h-2.5 w-2.5 shrink-0" />
    ) : sourceKind === 'skill' ? (
      <Sparkles className="h-2.5 w-2.5 shrink-0" />
    ) : sourceKind === 'custom' ? (
      <Terminal className="h-2.5 w-2.5 shrink-0" />
    ) : (
      <Wrench className="h-2.5 w-2.5 shrink-0" />
    );

  const sourceStyle =
    sourceKind === 'mcp'
      ? 'border-accent/45 text-accent bg-accent-soft/45'
      : sourceKind === 'skill'
        ? 'border-status-warn/45 text-status-warn bg-status-warn/10'
        : sourceKind === 'custom'
          ? 'border-status-ok/45 text-status-ok bg-status-ok/10'
          : 'border-border-subtle text-ink-muted bg-elevated/60';

  const pickedName = tc.displayName || tc.name;

  return (
    <div className="text-xs">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full py-1 px-2 -mx-2 rounded-md flex items-center justify-between gap-2 hover:bg-surface/80 transition-colors text-left"
      >
        <span className="flex items-center gap-2 min-w-0">
          {expanded ? (
            <ChevronDown className="h-3 w-3 text-ink-muted shrink-0" />
          ) : (
            <ChevronRight className="h-3 w-3 text-ink-muted shrink-0" />
          )}
          {statusIcon}
          <span
            className={`inline-flex items-center gap-1 rounded-xs border px-1.5 py-0.5 font-mono text-[10px] leading-none shrink-0 ${sourceStyle}`}
          >
            {sourceIcon}
            <span>{sourceLabel}</span>
          </span>
          <span className="font-mono text-ink font-medium shrink-0">{pickedName}</span>
          {argPreview && (
            <span className="font-mono text-ink-muted truncate">{argPreview}</span>
          )}
        </span>

        <span className="font-mono text-[11px] text-ink-muted tabular-nums shrink-0">
          {tc.status === 'pending_approval'
            ? 'approval required'
            : tc.status === 'pending_question'
              ? 'awaiting answer'
              : tc.durationMs !== undefined
                ? `${tc.durationMs}ms`
                : tc.status}
        </span>
      </button>

      {expanded && (
        <div className="mt-1.5 mb-2 pl-5 space-y-2">
          {tc.status === 'pending_question' && tc.questionId && (
            <div className="rounded-sm border border-accent/45 bg-accent-soft/35 p-3 flex items-center justify-between gap-3">
              <div className="text-xs text-ink font-medium">
                Waiting for your response to the agent&apos;s clarifying questions.
              </div>
              {onOpenQuestion && (
                <button
                  type="button"
                  onClick={() => onOpenQuestion(tc.questionId!)}
                  className="kinetic-btn bg-accent px-3 py-1 text-xs font-semibold text-accent-ink hover:bg-accent-hover whitespace-nowrap cursor-pointer"
                >
                  Open Questions
                </button>
              )}
            </div>
          )}

          {tc.status === 'pending_approval' && tc.approvalId && (
            <div className="rounded-sm border border-status-warn/45 bg-status-warn/10 p-3 space-y-2.5">
              <div className="text-xs text-ink font-medium">
                {tc.approvalReason || 'Confirmation required before running this tool.'}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void onResolveApproval(tc.approvalId!, 'once')}
                  className="kinetic-btn bg-accent px-3 py-1 text-xs font-semibold text-accent-ink hover:bg-accent-hover"
                >
                  Approve Once
                </button>
                <button
                  type="button"
                  onClick={() => void onResolveApproval(tc.approvalId!, 'session')}
                  className="rounded-sm border border-border-strong bg-surface px-3 py-1 text-xs font-medium text-ink hover:bg-elevated"
                >
                  Allow Session
                </button>
                <button
                  type="button"
                  onClick={() => void onResolveApproval(tc.approvalId!, 'deny')}
                  className="rounded-sm border border-border-strong bg-surface px-3 py-1 text-xs font-medium text-status-err hover:bg-elevated"
                >
                  Deny
                </button>
              </div>
            </div>
          )}

          {tc.diffPreview && (
            <pre className="font-mono text-[11px] leading-relaxed bg-code-bg rounded-sm p-2.5 overflow-x-auto max-h-52 overflow-y-auto">
              {tc.diffPreview.split('\n').map((line, idx) => (
                <div
                  key={idx}
                  className={
                    line.startsWith('+') && !line.startsWith('+++')
                      ? 'text-status-ok'
                      : line.startsWith('-') && !line.startsWith('---')
                        ? 'text-status-err'
                        : 'text-ink-secondary'
                  }
                >
                  {line}
                </div>
              ))}
            </pre>
          )}

          {tc.output && (
            <pre className="font-mono text-[11px] text-ink-muted whitespace-pre-wrap break-words bg-code-bg rounded-sm p-2.5 max-h-48 overflow-y-auto">
              {tc.output}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}

export function WorkspaceView({
  daemonConfig,
  daemonStatus,
  harnessConfig,
  sessions,
  mcpRuntimes,
  pendingApprovals,
  pendingQuestions,
  themeId,
  onSelectTheme,
  onExitWorkspace,
  onUpdateHarnessConfig,
  onCreateSession,
  onUpdateSessionMeta,
  onDeleteSession,
  onSendPrompt,
  onStopSession,
  onCompactSession,
  onInitAgentsMd,
  onAddComment,
  onToggleComment,
  onApprovePlan,
  onRevisePlan,
  onResolveApproval,
  onResolveQuestion,
  onConnectMcp,
  onDisconnectMcp,
  onLoadModel,
  onUnloadActive,
  swarmState,
  onLaunchSwarm,
  onPostSwarmBoard,
  onStopSwarm,
  onStopSwarmMember,
  onWakeSwarmMember,
  onAddSwarmMember,
  onCreateSwarmChannel,
  onMergeSwarmBranches,
  onCleanupSwarmWorktrees,
  onDeleteSwarm,
  onEnableSwarmModelSlots,
  telemetry = null,
  onToast,
}: WorkspaceViewProps) {
  const [subView, setSubView] = useState<'swarm' | 'session' | 'mission'>('swarm');
  const [swarmFileMention, setSwarmFileMention] = useState<{ path: string; seq: number } | null>(null);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(() => {
    const preferred = harnessConfig.workspacePrefs?.lastSessionId;
    if (preferred && sessions.some((s) => s.id === preferred)) return preferred;
    return sessions[0]?.id || null;
  });
  const [workbenchOpen, setWorkbenchOpen] = useState<boolean>(
    () => harnessConfig.workspacePrefs?.workbenchOpen ?? true
  );
  const [workbenchTab, setWorkbenchTab] = useState<RightTab>('files');
  const [customWorkbenchWidth, setCustomWorkbenchWidth] = useState<number | null>(() => {
    try {
      const saved = window.localStorage.getItem('llamero-workbench-width');
      if (saved) {
        const parsed = Number.parseInt(saved, 10);
        if (Number.isFinite(parsed) && parsed >= 320 && parsed <= 1600) return parsed;
      }
    } catch {
      // ignore storage errors
    }
    return null;
  });
  const [resizingWorkbench, setResizingWorkbench] = useState(false);
  const workbenchWidthRef = useRef<number>(430);
  const resizeCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      resizeCleanupRef.current?.();
    };
  }, []);

  const clampWorkbenchWidth = (raw: number): number => {
    const viewport = typeof window !== 'undefined' ? window.innerWidth : 1440;
    const maxW = Math.max(520, Math.min(1400, Math.round(viewport * 0.78)));
    return Math.max(320, Math.min(maxW, Math.round(raw)));
  };

  const effectiveWorkbenchWidth = clampWorkbenchWidth(
    customWorkbenchWidth ??
      (workbenchTab === 'browser'
        ? Math.min(720, Math.round((typeof window !== 'undefined' ? window.innerWidth : 1440) * 0.48))
        : 430)
  );
  workbenchWidthRef.current = effectiveWorkbenchWidth;

  const startWorkbenchResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    resizeCleanupRef.current?.();
    const startX = e.clientX;
    const startWidth = workbenchWidthRef.current;
    setResizingWorkbench(true);
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';

    const onMove = (ev: PointerEvent) => {
      const delta = startX - ev.clientX;
      const next = clampWorkbenchWidth(startWidth + delta);
      workbenchWidthRef.current = next;
      setCustomWorkbenchWidth(next);
    };

    const cleanup = (persist: boolean) => {
      setResizingWorkbench(false);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      if (persist) {
        try {
          window.localStorage.setItem('llamero-workbench-width', String(workbenchWidthRef.current));
        } catch {
          // ignore
        }
      }
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      resizeCleanupRef.current = null;
    };

    const onUp = () => cleanup(true);

    resizeCleanupRef.current = () => cleanup(false);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const resetWorkbenchWidth = () => {
    setCustomWorkbenchWidth(null);
    try {
      window.localStorage.removeItem('llamero-workbench-width');
    } catch {
      // ignore
    }
  };
  const [sessionsDrawerOpen, setSessionsDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<HarnessDrawerTab | null>(null);
  const [modelActionBusy, setModelActionBusy] = useState(false);
  const [minimizedQuestionIds, setMinimizedQuestionIds] = useState<Record<string, boolean>>({});

  // Workspace folder & git state
  const [editingPath, setEditingPath] = useState(false);
  const [pathDraft, setPathDraft] = useState(harnessConfig.activeWorkspace);
  const [tree, setTree] = useState<WorkspaceEntry[]>([]);
  const [flatFiles, setFlatFiles] = useState<string[]>([]);
  const [gitBranch, setGitBranch] = useState<string | null>(null);
  const [gitChanges, setGitChanges] = useState<GitChangeFile[]>([]);

  // Composer state
  const [input, setInput] = useState('');
  const [attachments, setAttachments] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  const [compactingManual, setCompactingManual] = useState(false);
  const [rewindingCheckpointId, setRewindingCheckpointId] = useState<string | null>(null);
  const [confirmRewindMsgId, setConfirmRewindMsgId] = useState<string | null>(null);
  const [showCompactedHistory, setShowCompactedHistory] = useState(false);
  const [usagePopoverOpen, setUsagePopoverOpen] = useState(false);
  const [verifyPopoverOpen, setVerifyPopoverOpen] = useState(false);
  const [verifyCmdDraft, setVerifyCmdDraft] = useState('');
  const [verifyMaxAttempts, setVerifyMaxAttempts] = useState(3);
  const [verifyAutoRewind, setVerifyAutoRewind] = useState(false);
  const [verifyRunning, setVerifyRunning] = useState(false);
  const [kvBusy, setKvBusy] = useState(false);
  const [kvInfo, setKvInfo] = useState<{
    available: boolean;
    matchesModel: boolean;
    meta: { nSavedTokens: number; sizeBytes: number; modelAlias: string; savedAt: number } | null;
  } | null>(null);
  const [slashSelectedIdx, setSlashSelectedIdx] = useState(0);
  const [slashNavigated, setSlashNavigated] = useState(false);
  const [slashDismissed, setSlashDismissed] = useState(false);
  const [atSelectedIdx, setAtSelectedIdx] = useState(0);
  const [atDismissed, setAtDismissed] = useState(false);
  const streamEndRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    setPathDraft(harnessConfig.activeWorkspace);
  }, [harnessConfig.activeWorkspace]);

  useEffect(() => {
    if (sessions.length === 0) {
      setActiveSessionId(null);
      return;
    }
    if (!activeSessionId || !sessions.some((s) => s.id === activeSessionId)) {
      const preferred = harnessConfig.workspacePrefs?.lastSessionId;
      const fallback =
        preferred && sessions.some((s) => s.id === preferred) ? preferred : sessions[0].id;
      setActiveSessionId(fallback);
    }
  }, [sessions, activeSessionId, harnessConfig.workspacePrefs?.lastSessionId]);

  const selectSession = useCallback(
    (sessionId: string) => {
      setActiveSessionId(sessionId);
      if (harnessConfig.workspacePrefs?.lastSessionId !== sessionId) {
        void onUpdateHarnessConfig({
          workspacePrefs: {
            ...(harnessConfig.workspacePrefs || {}),
            lastSessionId: sessionId,
          },
        });
      }
    },
    [harnessConfig.workspacePrefs, onUpdateHarnessConfig]
  );

  const toggleWorkbench = useCallback(() => {
    setWorkbenchOpen((prev) => {
      const next = !prev;
      void onUpdateHarnessConfig({
        workspacePrefs: {
          ...(harnessConfig.workspacePrefs || {}),
          workbenchOpen: next,
        },
      });
      return next;
    });
  }, [harnessConfig.workspacePrefs, onUpdateHarnessConfig]);

  // Independent optimistic tracking so rapid Tab (Build/Plan) and Shift+Tab (Persona)
  // switches respond instantly and never overwrite each other
  const [optimisticMode, setOptimisticMode] = useState<AgentMode | null>(null);
  const [optimisticPersonaId, setOptimisticPersonaId] = useState<string | null | undefined>(
    undefined
  );
  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) || null,
    [sessions, activeSessionId]
  );

  const coreAgents = useMemo(
    () => harnessConfig.agents.filter((a) => a.id === 'build' || a.id === 'plan'),
    [harnessConfig.agents]
  );
  const personaAgents = useMemo(
    () => harnessConfig.agents.filter((a) => a.id !== 'build' && a.id !== 'plan'),
    [harnessConfig.agents]
  );
  const personaNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of personaAgents) map.set(p.id, p.name);
    return map;
  }, [personaAgents]);

  const sessionMode: AgentMode = activeSession
    ? activeSession.mode === 'plan'
      ? 'plan'
      : 'build'
    : harnessConfig.workspacePrefs?.lastMode === 'plan'
      ? 'plan'
      : 'build';
  const effectiveMode: AgentMode = optimisticMode ?? sessionMode;
  const effectiveModeRef = useRef<AgentMode>(effectiveMode);
  effectiveModeRef.current = effectiveMode;

  const sessionPersonaId: string | null = activeSession
    ? activeSession.personaId !== undefined
      ? activeSession.personaId
      : activeSession.agentId !== 'build' && activeSession.agentId !== 'plan'
        ? activeSession.agentId
        : null
    : harnessConfig.workspacePrefs?.lastPersonaId ?? null;
  const effectivePersonaId: string | null =
    optimisticPersonaId !== undefined ? optimisticPersonaId : sessionPersonaId;
  const effectivePersonaRef = useRef<string | null>(effectivePersonaId);
  effectivePersonaRef.current = effectivePersonaId;

  useEffect(() => {
    if (optimisticMode && sessionMode === optimisticMode) {
      setOptimisticMode(null);
    }
  }, [sessionMode, optimisticMode]);

  useEffect(() => {
    if (optimisticPersonaId !== undefined && sessionPersonaId === optimisticPersonaId) {
      setOptimisticPersonaId(undefined);
    }
  }, [sessionPersonaId, optimisticPersonaId]);

  useEffect(() => {
    setOptimisticMode(null);
    setOptimisticPersonaId(undefined);
  }, [activeSessionId]);

  const activePersonaProfile = useMemo(
    () => (effectivePersonaId ? personaAgents.find((a) => a.id === effectivePersonaId) || null : null),
    [personaAgents, effectivePersonaId]
  );

  const modelAliases = useMemo(() => Object.keys(daemonConfig.models), [daemonConfig.models]);

  const refreshWorkspace = useCallback(async () => {
    try {
      const res = await fetch(
        `/api/workspace/tree?path=${encodeURIComponent(harnessConfig.activeWorkspace)}`
      );
      if (!res.ok) return;
      const data = await res.json();
      setTree(data.tree || []);
      setFlatFiles(data.files || []);
      setGitBranch(data.git?.branch || null);
      setGitChanges(data.git?.changes || []);
    } catch {
      // ignore
    }
  }, [harnessConfig.activeWorkspace]);

  useEffect(() => {
    void refreshWorkspace();
  }, [refreshWorkspace]);

  const checkpointByMessageId = useMemo(() => {
    const map = new Map<string, NonNullable<AgentSession['checkpoints']>[number]>();
    for (const cp of activeSession?.checkpoints || []) {
      map.set(cp.messageId, cp);
    }
    return map;
  }, [activeSession?.checkpoints]);

  const handleRewindCheckpoint = useCallback(
    async (checkpointId: string, restoreFiles: boolean) => {
      if (!activeSession) return;
      setRewindingCheckpointId(checkpointId);
      try {
        const res = await fetch(`/api/sessions/${activeSession.id}/rewind`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ checkpointId, restoreFiles }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || 'Rewind failed');
        }
        if (typeof data.restoredPrompt === 'string' && data.restoredPrompt.trim()) {
          setInput(data.restoredPrompt);
        }
        setConfirmRewindMsgId(null);
        await refreshWorkspace();
        onToast(
          data.filesRestored
            ? `Rewound chat & workspace (${data.removedFiles || 0} new file${data.removedFiles === 1 ? '' : 's'} removed)`
            : 'Rewound chat to checkpoint'
        );
      } catch (err) {
        onToast(err instanceof Error ? err.message : 'Rewind failed', 'error');
      } finally {
        setRewindingCheckpointId(null);
      }
    },
    [activeSession, onToast, refreshWorkspace]
  );

  useEffect(() => {
    const v = activeSession?.verification;
    setVerifyCmdDraft(v?.command || '');
    setVerifyMaxAttempts(v?.maxAttempts || 3);
    setVerifyAutoRewind(Boolean(v?.autoRewindOnExhausted));
  }, [activeSession?.id, activeSession?.verification?.command, activeSession?.verification?.maxAttempts, activeSession?.verification?.autoRewindOnExhausted]);

  const refreshKvCacheStatus = useCallback(async () => {
    if (!activeSession) {
      setKvInfo(null);
      return;
    }
    try {
      const res = await fetch(`/api/sessions/${activeSession.id}/kv-cache`);
      if (res.ok) setKvInfo(await res.json());
    } catch {
      // ignore
    }
  }, [activeSession]);

  useEffect(() => {
    if (usagePopoverOpen) {
      void refreshKvCacheStatus();
    }
  }, [usagePopoverOpen, refreshKvCacheStatus]);

  const handleKvAction = useCallback(
    async (action: 'save' | 'restore' | 'delete') => {
      if (!activeSession) return;
      setKvBusy(true);
      try {
        const res = await fetch(
          action === 'delete'
            ? `/api/sessions/${activeSession.id}/kv-cache`
            : `/api/sessions/${activeSession.id}/kv-cache/${action}`,
          { method: action === 'delete' ? 'DELETE' : 'POST' }
        );
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || `KV cache ${action} failed`);
        await refreshKvCacheStatus();
        onToast(
          action === 'save'
            ? `Saved warm KV cache (${(data.meta?.nSavedTokens || 0).toLocaleString()} tok)`
            : action === 'restore'
              ? `Restored KV cache (${(data.nRestoredTokens || 0).toLocaleString()} tok in ${data.timingMs || 0}ms)`
              : 'Cleared saved KV cache'
        );
      } catch (err) {
        onToast(err instanceof Error ? err.message : `KV cache ${action} failed`, 'error');
      } finally {
        setKvBusy(false);
      }
    },
    [activeSession, onToast, refreshKvCacheStatus]
  );

  const handleSaveVerification = useCallback(
    async (enabled: boolean) => {
      if (!activeSession) return;
      try {
        const res = await fetch(`/api/sessions/${activeSession.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            verification: {
              enabled,
              command: verifyCmdDraft.trim(),
              maxAttempts: verifyMaxAttempts,
              autoRewindOnExhausted: verifyAutoRewind,
            },
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Could not update verification loop');
        onToast(enabled ? 'Fix-Until-Green verification loop enabled' : 'Verification loop disabled');
      } catch (err) {
        onToast(err instanceof Error ? err.message : 'Could not update verification loop', 'error');
      }
    },
    [activeSession, verifyCmdDraft, verifyMaxAttempts, verifyAutoRewind, onToast]
  );

  const handleRunVerifyNow = useCallback(async () => {
    if (!activeSession || !verifyCmdDraft.trim()) return;
    setVerifyRunning(true);
    try {
      const res = await fetch(`/api/sessions/${activeSession.id}/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ command: verifyCmdDraft.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Verification failed');
      onToast(
        data.passed
          ? `Verification passed (${data.durationMs}ms)`
          : `Verification failed (exit ${data.exitCode})`,
        data.passed ? 'info' : 'error'
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Verification failed', 'error');
    } finally {
      setVerifyRunning(false);
    }
  }, [activeSession, verifyCmdDraft, onToast]);

  const prevStatusRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (
      prevStatusRef.current === 'running' &&
      activeSession &&
      activeSession.status !== 'running'
    ) {
      void refreshWorkspace();
    }
    prevStatusRef.current = activeSession?.status;
  }, [activeSession, refreshWorkspace]);

  const [elapsedSec, setElapsedSec] = useState(0);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const isActiveBusy =
    activeSession?.status === 'running' ||
    activeSession?.status === 'queued' ||
    activeSession?.status === 'compacting';
  useEffect(() => {
    if (!isActiveBusy) {
      setElapsedSec(0);
      return;
    }
    const startedAt = Date.now();
    setElapsedSec(0);
    const timer = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isActiveBusy, activeSession?.id]);

  useEffect(() => {
    streamEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeSession?.messages.length, activeSession?.status]);

  const activeSessionQuestion = useMemo(
    () =>
      activeSession
        ? pendingQuestions.find((q) => q.sessionId === activeSession.id) || null
        : null,
    [pendingQuestions, activeSession]
  );

  const showQuestionModal =
    subView === 'session' &&
    Boolean(activeSessionQuestion) &&
    !minimizedQuestionIds[activeSessionQuestion!.id];

  const attentionCount = useMemo(
    () =>
      sessions.filter(
        (s) =>
          s.status === 'awaiting_approval' ||
          s.status === 'awaiting_question' ||
          s.status === 'awaiting_plan_review'
      ).length +
      pendingApprovals.length +
      pendingQuestions.length,
    [sessions, pendingApprovals, pendingQuestions]
  );

  const atQuery = useMemo(() => {
    const match = input.match(/(?:^|\s)@([^\s]*)$/);
    return match ? match[1] : null;
  }, [input]);

  const atMatches = useMemo(() => {
    if (atQuery === null || atDismissed) return [];
    const q = atQuery.toLowerCase();
    return flatFiles.filter((f) => f.toLowerCase().includes(q)).slice(0, 8);
  }, [atQuery, atDismissed, flatFiles]);

  const slashCatalog = useMemo(
    () =>
      buildSlashCatalog(
        harnessConfig.slashCommands,
        mcpRuntimes,
        harnessConfig.disabledTools,
        harnessConfig.customTools || []
      ),
    [
      harnessConfig.slashCommands,
      mcpRuntimes,
      harnessConfig.disabledTools,
      harnessConfig.customTools,
    ]
  );

  const slashQuery = useMemo(() => {
    if (!input.startsWith('/') || /\s/.test(input)) return null;
    return input.slice(1).toLowerCase();
  }, [input]);

  const slashMatches = useMemo(() => {
    if (slashQuery === null || slashDismissed) return [];
    return rankSlashItems(slashQuery, slashCatalog, 10);
  }, [slashQuery, slashDismissed, slashCatalog]);

  useEffect(() => {
    setSlashSelectedIdx(0);
    setSlashNavigated(false);
    setSlashDismissed(false);
  }, [slashQuery]);

  useEffect(() => {
    setAtSelectedIdx(0);
    setAtDismissed(false);
  }, [atQuery]);

  const activeModelAlias =
    activeSession?.modelAlias || daemonStatus.activeAlias || modelAliases[0] || '';
  const activeLocalModelCfg = daemonConfig.models[activeModelAlias] || null;
  const activeLocalParallelSlots = activeLocalModelCfg
    ? activeLocalModelCfg.llamaArgs.parallel === -1
      ? 4
      : Math.max(1, activeLocalModelCfg.llamaArgs.parallel || 1)
    : null;
  const isActiveModelSwarm = useMemo(
    () =>
      Boolean(activeSession?.swarmContext) ||
      isSwarmCapableModel(activeModelAlias, activeLocalModelCfg?.llamaArgs.parallel),
    [activeSession?.swarmContext, activeModelAlias, activeLocalModelCfg?.llamaArgs.parallel]
  );
  const activeWorkspaceSwarmRun = useMemo(() => {
    const runs = swarmState?.runs || [];
    if (activeSession?.swarmContext?.swarmId) {
      return runs.find((r) => r.id === activeSession.swarmContext?.swarmId) || null;
    }
    if (swarmState?.activeRunId) {
      const hit = runs.find((r) => r.id === swarmState.activeRunId);
      if (hit) return hit;
    }
    return runs.find((r) => r.status === 'running') || runs[0] || null;
  }, [swarmState, activeSession?.swarmContext?.swarmId]);

  const resolvedContextBudget = useMemo(() => {
    if (activeSession?.contextBudget) {
      return activeSession.contextBudget;
    }
    const autoCompactEnabled = harnessConfig.autoCompact !== false;
    const localModel = daemonConfig.models[activeModelAlias];
    const runtimeCtx =
      daemonStatus.activeAlias === activeModelAlias &&
      daemonStatus.activeRuntimeCtxSize &&
      daemonStatus.activeRuntimeCtxSize >= 256
        ? daemonStatus.activeRuntimeCtxSize
        : null;
    const baseCtx =
      daemonStatus.activeAlias === activeModelAlias &&
      daemonStatus.activeBaseModelCtxSize &&
      daemonStatus.activeBaseModelCtxSize >= 256
        ? daemonStatus.activeBaseModelCtxSize
        : null;
    return resolveSharedContextBudget({
      autoCompactEnabled,
      isRemote: false,
      model: localModel,
      detected: { runtimeCtxSize: runtimeCtx, baseModelCtxSize: baseCtx },
    });
  }, [
    activeSession?.contextBudget,
    harnessConfig.autoCompact,
    daemonConfig.models,
    activeModelAlias,
    daemonStatus.activeAlias,
    daemonStatus.activeBaseModelCtxSize,
    daemonStatus.activeRuntimeCtxSize,
  ]);
  const activeModelCtx = resolvedContextBudget.maxContextTokens;
  const autoCompactThreshold = resolvedContextBudget.autoCompactThresholdTokens;
  const autoCompactEnabled = resolvedContextBudget.autoCompactEnabled;
  const thresholdPercent = Math.min(
    100,
    Math.round((autoCompactThreshold / Math.max(1, activeModelCtx)) * 100)
  );
  const contextSourceLabel =
    resolvedContextBudget.source === 'configured'
      ? 'set ctx'
      : resolvedContextBudget.source === 'remote_provider'
        ? 'provider ctx'
        : resolvedContextBudget.source === 'base_model'
          ? 'base model · auto'
          : 'base fallback · auto';
  const sessionUsage = activeSession?.usage || {
    totalInputTokens: 0,
    totalOutputTokens: 0,
    contextTokens: activeSession?.tokenEstimate || 0,
    lastTurnInputTokens: 0,
    lastTurnOutputTokens: 0,
    exact: false,
  };
  const usedTokens = sessionUsage.contextTokens;
  const ctxPercent = Math.min(100, Math.round((usedTokens / Math.max(1, activeModelCtx)) * 100));
  const ctxRemaining = Math.max(0, activeModelCtx - usedTokens);
  const nearAutoCompact =
    autoCompactEnabled && usedTokens >= Math.floor(autoCompactThreshold * 0.85);
  const atAutoCompact = autoCompactEnabled && usedTokens >= autoCompactThreshold;

  useEffect(() => {
    setShowCompactedHistory(false);
  }, [activeSession?.id]);

  const handlePickFolder = async () => {
    if (window.llamadDesktop?.isDesktop) {
      const picked = await window.llamadDesktop.pickDirectory(harnessConfig.activeWorkspace);
      if (picked) {
        await onUpdateHarnessConfig({ activeWorkspace: picked });
        onToast(`Workspace: ${picked}`);
      }
    } else {
      setEditingPath(true);
    }
  };

  const handleCommitWorkspacePath = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pathDraft.trim()) return;
    try {
      await onUpdateHarnessConfig({ activeWorkspace: pathDraft.trim() });
      setEditingPath(false);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Invalid workspace folder', 'error');
    }
  };

  const handleAttachFile = (relativePath: string) => {
    if (subView === 'swarm') {
      setSwarmFileMention({ path: relativePath, seq: Date.now() });
      return;
    }
    setAttachments((prev) => (prev.includes(relativePath) ? prev : [...prev, relativePath]));
    composerRef.current?.focus();
  };

  const insertAtMention = (relativePath: string) => {
    setInput((prev) => prev.replace(/(?:^|\s)@([^\s]*)$/, (m) => (m.startsWith(' ') ? ' ' : '')));
    handleAttachFile(relativePath);
  };

  const ensureActiveSession = useCallback(async (): Promise<AgentSession> => {
    if (activeSession) return activeSession;
    const modeToUse: AgentMode = effectiveModeRef.current || 'build';
    const personaToUse: string | null = effectivePersonaRef.current ?? null;
    const created = await onCreateSession({
      workspacePath: harnessConfig.activeWorkspace,
      agentId: modeToUse,
      mode: modeToUse,
      personaId: personaToUse,
      modelAlias:
        daemonStatus.activeAlias ||
        harnessConfig.workspacePrefs?.lastModelAlias ||
        modelAliases[0] ||
        '',
    });
    selectSession(created.id);
    return created;
  }, [
    activeSession,
    onCreateSession,
    harnessConfig.activeWorkspace,
    harnessConfig.workspacePrefs?.lastModelAlias,
    daemonStatus.activeAlias,
    modelAliases,
    selectSession,
  ]);

  const handleSwitchMode = useCallback(
    async (nextMode: AgentMode) => {
      effectiveModeRef.current = nextMode;
      setOptimisticMode(nextMode);
      const sess = await ensureActiveSession();
      const modeProf = harnessConfig.agents.find((a) => a.id === nextMode);
      const wasRunning = sess.status === 'running' || sess.status === 'queued';
      if (wasRunning) {
        await onStopSession(sess.id);
      }
      await onUpdateSessionMeta(sess.id, {
        agentId: nextMode,
        mode: nextMode,
        ...(modeProf?.modelAlias ? { modelAlias: modeProf.modelAlias } : {}),
      });
      if (wasRunning) {
        onToast(`Paused & switched to ${modeProf?.name || nextMode} mode — click Continue to resume.`);
      }
    },
    [ensureActiveSession, harnessConfig.agents, onStopSession, onUpdateSessionMeta, onToast]
  );

  const handleSwitchPersona = useCallback(
    async (nextPersonaId: string | null) => {
      effectivePersonaRef.current = nextPersonaId;
      setOptimisticPersonaId(nextPersonaId);
      const sess = await ensureActiveSession();
      const personaProf = nextPersonaId
        ? harnessConfig.agents.find((a) => a.id === nextPersonaId) || null
        : null;
      const wasRunning = sess.status === 'running' || sess.status === 'queued';
      if (wasRunning) {
        await onStopSession(sess.id);
      }
      await onUpdateSessionMeta(sess.id, {
        personaId: personaProf?.id ?? null,
        ...(personaProf?.modelAlias ? { modelAlias: personaProf.modelAlias } : {}),
      });
      if (wasRunning) {
        onToast(
          `Paused & switched persona to ${personaProf?.name || 'Default'} — click Continue to resume.`
        );
      }
    },
    [ensureActiveSession, harnessConfig.agents, onStopSession, onUpdateSessionMeta, onToast]
  );

  const handleToggleBuildPlan = useCallback(async () => {
    const nextMode: AgentMode = effectiveModeRef.current === 'build' ? 'plan' : 'build';
    await handleSwitchMode(nextMode);
  }, [handleSwitchMode]);

  const handleCyclePersona = useCallback(async () => {
    if (personaAgents.length === 0) return;
    // Cycle: Default (null) -> Persona 1 -> Persona 2 -> ... -> Default (null)
    const cycle: Array<string | null> = [null, ...personaAgents.map((p) => p.id)];
    const currentId = effectivePersonaRef.current ?? null;
    const currentIdx = cycle.indexOf(currentId);
    const nextPersonaId = cycle[(currentIdx + 1) % cycle.length];
    await handleSwitchPersona(nextPersonaId);
  }, [personaAgents, handleSwitchPersona]);

  const toggleBuildPlanRef = useRef(handleToggleBuildPlan);
  toggleBuildPlanRef.current = handleToggleBuildPlan;
  const cyclePersonaRef = useRef(handleCyclePersona);
  cyclePersonaRef.current = handleCyclePersona;

  // Allow Tab (Build/Plan) and Shift+Tab (Persona cycle) when canvas body has focus
  useEffect(() => {
    if (subView !== 'session' || drawerTab || sessionsDrawerOpen || showQuestionModal || editingPath) {
      return;
    }
    const onWindowKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || e.ctrlKey || e.metaKey || e.altKey) return;
      const activeEl = document.activeElement;
      if (activeEl && activeEl !== document.body && activeEl !== document.documentElement) {
        return;
      }
      e.preventDefault();
      if (e.shiftKey) {
        void cyclePersonaRef.current();
      } else {
        void toggleBuildPlanRef.current();
      }
      composerRef.current?.focus();
    };
    window.addEventListener('keydown', onWindowKeyDown);
    return () => window.removeEventListener('keydown', onWindowKeyDown);
  }, [subView, drawerTab, sessionsDrawerOpen, showQuestionModal, editingPath]);

  const handleSwitchModel = async (nextModelAlias: string) => {
    const sess = await ensureActiveSession();
    const wasRunning = sess.status === 'running' || sess.status === 'queued';
    if (wasRunning) {
      await onStopSession(sess.id);
    }
    await onUpdateSessionMeta(sess.id, { modelAlias: nextModelAlias });
    if (wasRunning) {
      onToast(`Paused & switched to ${nextModelAlias} — click Continue to resume.`);
    }
  };

  const handleContinueSession = async () => {
    if (!activeSession || sending) return;
    setSending(true);
    try {
      await onSendPrompt(activeSession.id, 'Continue from where we left off.', []);
    } finally {
      setSending(false);
    }
  };

  const invokeResolvedSlashItem = async (item: SlashCommandItem, rest: string[]) => {
    const trailing = rest.join(' ').trim();

    if (item.kind === 'command') {
      const cmd = item.name.toLowerCase();
      if (cmd === 'mcps') {
        setDrawerTab('mcp');
        setInput('');
        return;
      }
      if (cmd === 'agents') {
        setDrawerTab('agents');
        setInput('');
        return;
      }
      if (cmd === 'policies') {
        setDrawerTab('policies');
        setInput('');
        return;
      }
      if (cmd === 'themes') {
        setDrawerTab('themes');
        setInput('');
        return;
      }
      if (cmd === 'mission') {
        setSubView('mission');
        setInput('');
        return;
      }

      if (cmd === 'plan' || cmd === 'build') {
        await handleSwitchMode(cmd);
        setInput('');
        if (!trailing) {
          onToast(`Switched to ${cmd === 'plan' ? 'Plan' : 'Build'} mode`);
          return;
        }
        const sess = await ensureActiveSession();
        setSending(true);
        const filesToSend = [...attachments];
        setAttachments([]);
        try {
          await onSendPrompt(sess.id, trailing, filesToSend);
        } finally {
          setSending(false);
        }
        return;
      }
      const sess = await ensureActiveSession();
      if (cmd === 'compact') {
        if (compactingManual || sess.status === 'compacting') return;
        setInput('');
        setCompactingManual(true);
        try {
          await onCompactSession(sess.id, trailing || undefined);
          onToast('Session context compacted');
        } finally {
          setCompactingManual(false);
        }
        return;
      }
      if (cmd === 'init') {
        await onInitAgentsMd(sess.id);
        await refreshWorkspace();
        onToast('Created AGENTS.md');
        setInput('');
        return;
      }
    }

    const sess = await ensureActiveSession();

    if (item.kind === 'custom' && item.promptTemplate) {
      const expanded = trailing
        ? `${item.promptTemplate}\n\n${trailing}`
        : item.promptTemplate;
      setSending(true);
      setInput('');
      const filesToSend = [...attachments];
      setAttachments([]);
      try {
        await onSendPrompt(sess.id, expanded, filesToSend);
      } finally {
        setSending(false);
      }
      return;
    }

    if (item.kind === 'tool' || item.kind === 'mcp') {
      const targetTool = item.toolName || item.name;
      const toolPrompt = trailing
        ? `Invoke the \`${targetTool}\` tool with: ${trailing}`
        : `Invoke the \`${targetTool}\` tool now.`;
      setSending(true);
      setInput('');
      const filesToSend = [...attachments];
      setAttachments([]);
      try {
        await onSendPrompt(sess.id, toolPrompt, filesToSend);
      } finally {
        setSending(false);
      }
    }
  };

  const executeSlashOrPrompt = async (rawText: string, explicitItem?: SlashCommandItem) => {
    const trimmed = rawText.trim();
    if (!trimmed && !explicitItem) return;

    if (explicitItem) {
      const parts = trimmed.startsWith('/') ? trimmed.slice(1).split(/\s+/).slice(1) : [];
      await invokeResolvedSlashItem(explicitItem, parts);
      return;
    }

    if (trimmed.startsWith('/')) {
      const [cmdToken, ...rest] = trimmed.slice(1).split(/\s+/);
      if (cmdToken) {
        const resolved = resolveClosestSlashItem(cmdToken, slashCatalog);
        if (resolved) {
          await invokeResolvedSlashItem(resolved, rest);
          return;
        }
      }
    }

    const sess = await ensureActiveSession();
    setSending(true);
    setInput('');
    const filesToSend = [...attachments];
    setAttachments([]);
    try {
      await onSendPrompt(sess.id, trimmed, filesToSend);
    } finally {
      setSending(false);
    }
  };

  const autocompleteSlashItem = (item: SlashCommandItem) => {
    setInput(`/${item.name} `);
    setSlashDismissed(true);
    composerRef.current?.focus();
  };

  const handleComposerKeyDown = async (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // 1. Slash command & tool popup keyboard navigation
    if (slashMatches.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSlashNavigated(true);
        setSlashSelectedIdx((prev) => (prev + 1) % slashMatches.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSlashNavigated(true);
        setSlashSelectedIdx((prev) => (prev - 1 + slashMatches.length) % slashMatches.length);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setSlashDismissed(true);
        return;
      }
      if (e.key === 'Tab' && !e.shiftKey) {
        e.preventDefault();
        const chosen = slashMatches[slashSelectedIdx] || slashMatches[0];
        if (chosen) {
          autocompleteSlashItem(chosen);
        }
        return;
      }
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        const chosen = slashMatches[slashSelectedIdx] || slashMatches[0];
        if (chosen && ((slashQuery && slashQuery.length > 0) || slashNavigated)) {
          await executeSlashOrPrompt(input, chosen);
        }
        return;
      }
    }

    // 2. @file mention popup keyboard navigation
    if (atMatches.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setAtSelectedIdx((prev) => (prev + 1) % atMatches.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setAtSelectedIdx((prev) => (prev - 1 + atMatches.length) % atMatches.length);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setAtDismissed(true);
        return;
      }
      if ((e.key === 'Tab' && !e.shiftKey) || (e.key === 'Enter' && !e.shiftKey)) {
        e.preventDefault();
        const chosen = atMatches[atSelectedIdx] || atMatches[0];
        if (chosen) {
          insertAtMention(chosen);
        }
        return;
      }
    }

    // 3. Default composer shortcuts
    // Shift+Tab cycles specialist personas (Explore, Reviewer, and any added personas)
    if (e.key === 'Tab' && e.shiftKey) {
      e.preventDefault();
      await handleCyclePersona();
      return;
    }
    // Tab toggles between Build and Plan
    if (e.key === 'Tab' && !e.shiftKey) {
      e.preventDefault();
      await handleToggleBuildPlan();
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      await executeSlashOrPrompt(input);
    }
  };

  const handleRevertFile = async (relativePath: string) => {
    const res = await fetch('/api/workspace/git/revert', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspace: harnessConfig.activeWorkspace, path: relativePath }),
    });
    const data = await res.json();
    if (!res.ok) {
      onToast(data.error || 'Revert failed', 'error');
      return;
    }
    setGitChanges(data.git?.changes || []);
    onToast(`Reverted ${relativePath}`);
  };

  return (
    <div className="flex h-screen w-full bg-canvas/84 backdrop-blur-[1.5px] overflow-hidden">
      {/* Main Left Column: Minimal 44px Top Bar + Clean Conversation (or Mission Control) */}
      <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
        {/* Punk Zine 44px Workspace Header */}
        <header className="h-11 px-4 border-b-2 border-border-strong bg-canvas/95 backdrop-blur-xs flex items-center justify-between gap-3 shrink-0">
          {/* Left: Back to Home + Swarm Switcher + Workspace Folder */}
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={onExitWorkspace}
              title="Back to Home"
              className="inline-flex items-center gap-1.5 border border-transparent px-1.5 py-1 text-xs text-ink-muted hover:text-ink hover:bg-surface hover:border-border-strong transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <LlameroIcon className="h-5 w-5 text-accent" />
              <span className="hidden sm:inline font-display text-sm font-bold tracking-[0.06em] uppercase leading-none bg-ink text-canvas px-1.5 py-0.5">
                RATKING
              </span>
            </button>

            <span aria-hidden="true" className="text-accent font-mono text-xs font-bold">/</span>

            <button
              type="button"
              onClick={() => {
                if (subView === 'swarm') {
                  setSessionsDrawerOpen(true);
                } else {
                  setSubView('swarm');
                }
              }}
              title={subView === 'swarm' ? 'Open agent sessions drawer' : 'Return to Swarm Board'}
              className="inline-flex items-center gap-1.5 rounded-sm border border-transparent px-2 py-1 text-xs font-medium text-ink hover:bg-surface hover:border-accent transition-colors max-w-[220px] sm:max-w-xs cursor-pointer"
            >
              {subView === 'swarm' ? (
                <Users className="h-3.5 w-3.5 text-accent shrink-0" />
              ) : (
                <MessageSquare className="h-3.5 w-3.5 text-accent shrink-0" />
              )}
              <span className="truncate">
                {subView === 'swarm'
                  ? 'Swarm Board'
                  : subView === 'mission'
                    ? 'Mission Control'
                    : activeSession?.title || 'Agent Session'}
              </span>
            </button>

            {editingPath ? (
              <form onSubmit={handleCommitWorkspacePath} className="flex items-center gap-1">
                <input
                  type="text"
                  value={pathDraft}
                  onChange={(e) => setPathDraft(e.target.value)}
                  autoFocus
                  onBlur={() => setEditingPath(false)}
                  className="w-52 rounded border border-accent bg-surface px-2 py-0.5 font-mono text-xs text-ink focus:outline-none"
                />
              </form>
            ) : (
              <button
                type="button"
                onClick={() => void handlePickFolder()}
                title={harnessConfig.activeWorkspace}
                className="hidden md:inline-flex items-center gap-1 rounded-sm border border-transparent px-1.5 py-0.5 text-xs font-mono text-ink-muted hover:text-ink hover:bg-surface hover:border-accent transition-colors truncate max-w-[180px] cursor-pointer"
              >
                <FolderOpen className="h-3 w-3 shrink-0" />
                <span className="truncate">{workspaceBasename(harnessConfig.activeWorkspace)}</span>
              </button>
            )}
          </div>

          {/* Right: Quiet Workspace Controls */}
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setSubView('swarm')}
              title="Swarm Board (main prompting & viewing window)"
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-sm border text-xs transition-colors whitespace-nowrap cursor-pointer ${
                subView === 'swarm'
                  ? 'border-accent/60 bg-surface text-accent font-medium hover:border-accent'
                  : 'border-transparent text-ink-muted hover:text-ink hover:bg-surface hover:border-accent'
              }`}
            >
              <Users className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Swarm</span>
              {swarmState &&
                swarmState.runs.some((r) => r.status === 'running') && (
                  <span className="font-mono text-[10px] text-accent tabular-nums">
                    {swarmState.runs
                      .filter((r) => r.status === 'running')
                      .reduce(
                        (sum, r) =>
                          sum +
                          r.members.filter(
                            (m) => m.state === 'working' || m.state === 'waiting'
                          ).length,
                        0
                      )}
                  </span>
                )}
            </button>

            <button
              type="button"
              onClick={() => setSessionsDrawerOpen(true)}
              title="Inspect individual agent transcripts & sessions"
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-sm border text-xs transition-colors whitespace-nowrap cursor-pointer ${
                subView === 'session'
                  ? 'border-accent/60 bg-surface text-ink font-medium hover:border-accent'
                  : 'border-transparent text-ink-muted hover:text-ink hover:bg-surface hover:border-accent'
              }`}
            >
              <MessageSquare className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Sessions</span>
            </button>

            <button
              type="button"
              onClick={() => setSubView((v) => (v === 'mission' ? 'swarm' : 'mission'))}
              title="Mission Control (all sessions & approvals)"
              className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-sm border text-xs transition-colors cursor-pointer ${
                subView === 'mission'
                  ? 'border-accent/60 bg-surface text-ink font-medium hover:border-accent'
                  : 'border-transparent text-ink-muted hover:text-ink hover:bg-surface hover:border-accent'
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
              {attentionCount > 0 && (
                <span className="font-mono text-[11px] text-status-warn tabular-nums">
                  {attentionCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                if (subView === 'mission') setSubView('swarm');
                setWorkbenchTab('browser');
                if (!workbenchOpen) {
                  setWorkbenchOpen(true);
                  void onUpdateHarnessConfig({
                    workspacePrefs: {
                      ...harnessConfig.workspacePrefs,
                      workbenchOpen: true,
                    },
                  });
                }
              }}
              title="Browser preview"
              className={`p-1.5 rounded-sm border transition-colors cursor-pointer ${
                subView !== 'mission' && workbenchOpen && workbenchTab === 'browser'
                  ? 'border-accent/60 bg-surface text-accent hover:border-accent'
                  : 'border-transparent text-ink-muted hover:text-ink hover:bg-surface hover:border-accent'
              }`}
            >
              <Globe className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={() => setDrawerTab('mcp')}
              title="MCP, Policies, Agents & Themes"
              className="p-1.5 rounded-sm border border-transparent text-ink-muted hover:text-ink hover:bg-surface hover:border-accent transition-colors cursor-pointer"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
            </button>

            {subView !== 'mission' && (
              <button
                type="button"
                onClick={toggleWorkbench}
                title={workbenchOpen ? 'Hide right panel' : 'Show right panel'}
                className="p-1.5 rounded-sm border border-transparent text-ink-muted hover:text-ink hover:bg-surface hover:border-accent transition-colors cursor-pointer"
              >
                {workbenchOpen ? (
                  <PanelRightClose className="h-4 w-4" />
                ) : (
                  <PanelRightOpen className="h-4 w-4" />
                )}
              </button>
            )}
          </div>
        </header>

        {/* Body: Main Swarm Board OR Mission Control OR Individual Worker/Session Inspector */}
        {subView === 'swarm' ? (
          <SwarmBoardPanel
            swarmState={swarmState}
            daemonConfig={daemonConfig}
            daemonStatus={daemonStatus}
            defaultModelAlias={activeModelAlias || daemonStatus.activeAlias || modelAliases[0] || ''}
            workspacePath={harnessConfig.activeWorkspace}
            pendingFileMention={swarmFileMention}
            pendingApprovals={pendingApprovals}
            pendingQuestions={pendingQuestions}
            onResolveApproval={onResolveApproval}
            onLaunchSwarm={onLaunchSwarm}
            onPostBoardMessage={onPostSwarmBoard}
            onStopSwarm={onStopSwarm}
            onStopMember={onStopSwarmMember}
            onWakeMember={onWakeSwarmMember}
            onAddMember={onAddSwarmMember}
            onCreateChannel={onCreateSwarmChannel}
            onMergeBranches={onMergeSwarmBranches}
            onCleanupWorktrees={onCleanupSwarmWorktrees}
            onDeleteSwarm={onDeleteSwarm}
            onInspectSession={(sid) => {
              selectSession(sid);
              setSubView('session');
              const q = pendingQuestions.find((pq) => pq.sessionId === sid);
              if (q) {
                setMinimizedQuestionIds((prev) => {
                  const copy = { ...prev };
                  delete copy[q.id];
                  return copy;
                });
              }
            }}
            onEnableSwarmModelSlots={onEnableSwarmModelSlots}
          />
        ) : subView === 'mission' ? (
          <MissionControlView
            daemonConfig={daemonConfig}
            harnessConfig={harnessConfig}
            sessions={sessions}
            pendingApprovals={pendingApprovals}
            pendingQuestions={pendingQuestions}
            onOpenSession={(id) => {
              setActiveSessionId(id);
              setSubView('session');
              // Ensure any pending question modal for that session opens immediately
              const q = pendingQuestions.find((pq) => pq.sessionId === id);
              if (q) {
                setMinimizedQuestionIds((prev) => {
                  const copy = { ...prev };
                  delete copy[q.id];
                  return copy;
                });
              }
            }}
            onSpawnMission={async ({ prompt, agentId, mode, personaId, modelAlias }) => {
              const created = await onCreateSession({
                title: prompt.slice(0, 56),
                workspacePath: harnessConfig.activeWorkspace,
                agentId,
                mode,
                personaId,
                modelAlias,
              });
              setActiveSessionId(created.id);
              void onSendPrompt(created.id, prompt, []);
            }}
            onStopSession={onStopSession}
            onApprovePlan={onApprovePlan}
            onResolveApproval={onResolveApproval}
          />
        ) : (
          <div className="flex-1 flex flex-col min-h-0 relative overflow-hidden">
            {/* Subtle Faded Kinetic Slash Logo Watermark */}
            <div
              className="pointer-events-none select-none absolute inset-0 flex items-center justify-center z-0"
              aria-hidden="true"
            >
              <LlameroIcon className="h-72 w-72 sm:h-96 sm:w-96 text-accent opacity-[0.05]" />
            </div>

            {/* Full-Height Flush-Right Scrollable Workspace Container (Conversation + Sticky Composer) */}
            <div className="relative z-10 flex-1 overflow-y-auto w-full flex flex-col">
              {/* Live Swarm Model & Worker Health Strip */}
              {(isActiveModelSwarm || activeWorkspaceSwarmRun?.status === 'running') && (
                <div className="sticky top-0 z-20 border-b border-accent/30 bg-surface/90 backdrop-blur-xs px-4 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span className="inline-flex items-center gap-1.5 rounded-xs border border-accent/50 bg-accent/15 px-1.5 py-0.5 text-[10px] font-semibold text-accent shrink-0">
                      <Users className="h-3 w-3 shrink-0" />
                      <span>SWARM</span>
                    </span>
                    <span className="text-ink font-medium truncate max-w-[180px]" title={activeModelAlias}>
                      {activeModelAlias}
                    </span>
                    {activeLocalModelCfg && activeLocalParallelSlots !== null && (
                      activeLocalParallelSlots > 1 ? (
                        <span className="text-status-ok text-[10px] shrink-0">
                          {activeLocalParallelSlots}x parallel slots
                        </span>
                      ) : onEnableSwarmModelSlots ? (
                        <button
                          type="button"
                          onClick={() => void onEnableSwarmModelSlots(activeModelAlias, 4)}
                          className="rounded-xs border border-status-warn/60 bg-status-warn/15 px-1.5 py-0.5 text-[10px] text-status-warn hover:bg-status-warn/25 transition-colors cursor-pointer shrink-0"
                        >
                          1 slot — Enable 4x parallel
                        </button>
                      ) : null
                    )}

                    {activeWorkspaceSwarmRun && (
                      <div className="flex flex-wrap items-center gap-1.5 pl-1 border-l border-border-subtle">
                        {activeWorkspaceSwarmRun.members.map((m) => {
                          const dot =
                            m.state === 'working'
                              ? 'bg-status-ok animate-pulse'
                              : m.state === 'waiting'
                                ? 'bg-status-warn'
                                : m.state === 'error'
                                  ? 'bg-status-err'
                                  : 'bg-ink-muted/60';
                          const isCurrent = activeSession?.id === m.sessionId;
                          return (
                            <button
                              key={m.name}
                              type="button"
                              onClick={() => setActiveSessionId(m.sessionId)}
                              title={`Inspect @${m.name} (${m.role} · ${m.state} · turns ${m.turnCount}/${activeWorkspaceSwarmRun.maxTurnsPerAgent}${m.lastError ? ` · ${m.lastError}` : ''})`}
                              className={`inline-flex items-center gap-1 rounded-xs border px-1.5 py-0.5 text-[10px] transition-colors cursor-pointer ${
                                isCurrent
                                  ? 'border-accent bg-accent/15 text-ink'
                                  : 'border-border-subtle bg-canvas/70 text-ink-secondary hover:border-accent/60 hover:text-ink'
                              }`}
                            >
                              <span className={`inline-block h-1.5 w-1.5 rounded-full ${dot}`} />
                              <span>@{m.name}</span>
                              <span className="text-ink-muted">{m.state}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {activeWorkspaceSwarmRun && (
                      <span className="text-[10px] text-ink-muted tabular-nums">
                        {activeWorkspaceSwarmRun.messages.length} board msgs
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => setSubView('swarm')}
                      className="inline-flex items-center gap-1 rounded-xs border border-accent/60 bg-accent/10 px-2 py-0.5 text-[10px] font-semibold text-accent hover:bg-accent hover:text-accent-ink transition-colors cursor-pointer"
                    >
                      <ArrowLeft className="h-3 w-3" />
                      <span>Back to Swarm Board</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Airy Llamero Conversation Stream */}
              <div className="flex-1 px-5 sm:px-8 py-6">
                {!activeSession || activeSession.messages.length === 0 ? (
                  <div className="h-full min-h-[45vh] flex flex-col items-center justify-center text-center max-w-md mx-auto space-y-2.5">
                    <div className="kinetic-heading text-xl text-ink flex items-center gap-2">
                      <span>{workspaceBasename(harnessConfig.activeWorkspace)}</span>
                      <KineticSlashes size="xs" />
                    </div>
                    <p className="text-xs text-ink-muted font-mono">
                      Tab build/plan <span className="text-accent/60">/</span> Shift+Tab persona{' '}
                      <span className="text-accent/60">/</span> @ attach file{' '}
                      <span className="text-accent/60">/</span> / commands
                    </p>
                  </div>
                ) : (
                  <div className="max-w-3xl mx-auto space-y-6">
                    {(() => {
                      const archivedMsgs = activeSession.messages.filter((m) => Boolean(m.compactedIntoId));
                      const visibleMsgs = showCompactedHistory
                        ? activeSession.messages
                        : activeSession.messages.filter((m) => !m.compactedIntoId);
                      return (
                        <>
                          {archivedMsgs.length > 0 && (
                            <div className="flex items-center justify-center">
                              <button
                                type="button"
                                onClick={() => setShowCompactedHistory((v) => !v)}
                                className="inline-flex items-center gap-2 rounded-sm border border-border-subtle bg-surface/70 px-3 py-1 font-mono text-[11px] text-ink-muted hover:text-ink hover:border-accent transition-colors cursor-pointer"
                              >
                                <Minimize2 className="h-3 w-3 text-accent" />
                                <span>
                                  {showCompactedHistory
                                    ? `Hide ${archivedMsgs.length} compacted earlier message${archivedMsgs.length === 1 ? '' : 's'}`
                                    : `${archivedMsgs.length} earlier message${archivedMsgs.length === 1 ? '' : 's'} compacted out of model context — view history`}
                                </span>
                              </button>
                            </div>
                          )}
                          {visibleMsgs.map((msg) => {
                            if (msg.compacted) {
                              return (
                                <CompactionHandoffCard
                                  key={msg.id}
                                  msg={msg}
                                  formatTokenCount={formatTokenCount}
                                  formatTimestamp={formatTimestamp}
                                />
                              );
                            }

                            return (
                              <div
                                key={msg.id}
                                className={
                                  msg.role === 'user'
                                    ? `rounded-sm border border-border-subtle bg-surface/85 px-4 py-3 space-y-2 ${
                                        msg.compactedIntoId ? 'opacity-55' : ''
                                      }`
                                    : `space-y-2 ${msg.compactedIntoId ? 'opacity-55' : ''}`
                                }
                              >
                                <div className="flex items-center justify-between gap-3 text-[11px] text-ink-muted font-mono">
                                  <span className="text-ink-secondary flex items-center gap-1.5 min-w-0 truncate">
                                    {msg.role === 'user' ? (
                                      'you'
                                    ) : msg.role === 'system' ? (
                                      'system'
                                    ) : (
                                      <>
                                        <span>{msg.agentId || activeSession.mode}</span>
                                        {msg.personaId && (
                                          <>
                                            <span aria-hidden="true">·</span>
                                            <span className="text-accent-secondary">
                                              {personaNameMap.get(msg.personaId) || msg.personaId}
                                            </span>
                                          </>
                                        )}
                                        <span aria-hidden="true">·</span>
                                        <span className="truncate">{msg.modelAlias || activeSession.modelAlias}</span>
                                      </>
                                    )}
                                  </span>
                                  <span className="flex items-center gap-2 tabular-nums shrink-0">
                                    {msg.role === 'user' &&
                                      !isActiveBusy &&
                                      !msg.compactedIntoId &&
                                      (() => {
                                        const cp = checkpointByMessageId.get(msg.id);
                                        if (!cp) return null;
                                        const isRewinding = rewindingCheckpointId === cp.id;
                                        if (confirmRewindMsgId === msg.id) {
                                          return (
                                            <span className="inline-flex items-center gap-1 rounded border border-border-default bg-canvas px-1.5 py-0.5 text-[10px]">
                                              {cp.treeSha && (
                                                <button
                                                  type="button"
                                                  disabled={isRewinding}
                                                  onClick={() => void handleRewindCheckpoint(cp.id, true)}
                                                  className="rounded px-1.5 py-0.5 font-medium text-accent hover:bg-accent/15 disabled:opacity-50"
                                                  title="Revert conversation AND restore workspace files to before this prompt"
                                                >
                                                  {isRewinding ? 'Rewinding…' : 'Chat + Files'}
                                                </button>
                                              )}
                                              <button
                                                type="button"
                                                disabled={isRewinding}
                                                onClick={() => void handleRewindCheckpoint(cp.id, false)}
                                                className="rounded px-1.5 py-0.5 text-ink-secondary hover:bg-surface-hover hover:text-ink-primary disabled:opacity-50"
                                                title="Revert conversation only and keep current files on disk"
                                              >
                                                Chat Only
                                              </button>
                                              <button
                                                type="button"
                                                disabled={isRewinding}
                                                onClick={() => setConfirmRewindMsgId(null)}
                                                className="rounded px-1 py-0.5 text-ink-muted hover:text-ink-primary"
                                              >
                                                Cancel
                                              </button>
                                            </span>
                                          );
                                        }
                                        return (
                                          <button
                                            type="button"
                                            onClick={() => setConfirmRewindMsgId(msg.id)}
                                            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-ink-muted hover:bg-surface-hover hover:text-accent transition-colors"
                                            title={
                                              cp.treeSha
                                                ? 'Rewind conversation and workspace files to before this prompt'
                                                : 'Rewind conversation to before this prompt'
                                            }
                                          >
                                            <RotateCcw className="h-3 w-3" />
                                            <span>Rewind</span>
                                          </button>
                                        );
                                      })()}
                                    {msg.usage && msg.usage.totalTokens > 0 && (
                                      <span
                                        title={
                                          msg.role === 'user'
                                            ? `Input: ${msg.usage.inputTokens.toLocaleString()} tokens (${msg.usage.source})`
                                            : `Input: ${msg.usage.inputTokens.toLocaleString()} · Output: ${msg.usage.outputTokens.toLocaleString()} (${msg.usage.source})`
                                        }
                                      >
                                        {msg.usage.source === 'estimated' ? '~' : ''}
                                        {msg.role === 'user'
                                          ? `${formatTokenCount(msg.usage.inputTokens)} in`
                                          : `${formatTokenCount(msg.usage.inputTokens)} in · ${formatTokenCount(msg.usage.outputTokens)} out`}
                                      </span>
                                    )}
                                    {msg.role === 'assistant' && msg.content && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          void navigator.clipboard?.writeText(msg.content).then(() => {
                                            setCopiedMsgId(msg.id);
                                            window.setTimeout(() => {
                                              setCopiedMsgId((cur) => (cur === msg.id ? null : cur));
                                            }, 1600);
                                          });
                                        }}
                                        title="Copy response"
                                        className="inline-flex items-center gap-1 rounded-xs px-1 py-0.5 text-[10px] text-ink-muted hover:text-ink hover:bg-surface transition-colors cursor-pointer"
                                      >
                                        {copiedMsgId === msg.id ? (
                                          <Check className="h-3 w-3 text-status-ok" />
                                        ) : (
                                          <Copy className="h-3 w-3" />
                                        )}
                                      </button>
                                    )}
                                    <span>{formatTimestamp(msg.timestamp)}</span>
                                  </span>
                                </div>

                                {msg.attachments && msg.attachments.length > 0 && (
                                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] text-accent">
                                    {msg.attachments.map((f) => (
                                      <span key={f} className="inline-flex items-center gap-1">
                                        <FileCode2 className="h-3 w-3" />@{f}
                                      </span>
                                    ))}
                                  </div>
                                )}

                                {msg.toolCalls && msg.toolCalls.length > 0 && (
                                  <div className="space-y-0.5">
                                    {msg.toolCalls.map((tc) => (
                                      <ToolCallRow
                                        key={tc.id}
                                        tc={tc}
                                        onResolveApproval={onResolveApproval}
                                        onOpenQuestion={(qid) =>
                                          setMinimizedQuestionIds((prev) => {
                                            const copy = { ...prev };
                                            delete copy[qid];
                                            return copy;
                                          })
                                        }
                                      />
                                    ))}
                                  </div>
                                )}

                                {msg.reasoning && (() => {
                                  const isLastMsg =
                                    msg.id === activeSession.messages[activeSession.messages.length - 1]?.id;
                                  const isStreamingThoughts =
                                    activeSession.status === 'running' && isLastMsg && !msg.content;
                                  return (
                                    <details
                                      key={`${msg.id}-${isStreamingThoughts ? 'thinking' : 'done'}`}
                                      open={isStreamingThoughts}
                                      className="rounded-sm border border-border-subtle bg-surface/60 px-3 py-2 text-xs text-ink-muted"
                                    >
                                      <summary className="cursor-pointer select-none font-mono text-[11px] text-ink-secondary hover:text-ink">
                                        {isStreamingThoughts ? 'Thinking...' : 'Thoughts'}
                                      </summary>
                                      <div className="mt-2 font-mono text-[11px] whitespace-pre-wrap leading-relaxed text-ink-muted max-h-64 overflow-y-auto">
                                        {msg.reasoning}
                                      </div>
                                    </details>
                                  );
                                })()}

                                {msg.content &&
                                  (msg.role === 'user' ? (
                                    <div className="text-sm text-ink whitespace-pre-wrap leading-relaxed">
                                      {msg.content}
                                    </div>
                                  ) : (() => {
                                    // Split out inline <think>/<thought>/<reasoning> blocks, echoed [Used ...] tool dumps,
                                    // and long numbered code-line dumps (10+ consecutive `123: ...` lines) into a collapsible bubble.
                                    const dumpParts: Array<{ label: string; text: string }> = [];
                                    let prose = msg.content.replace(
                                      /<(think|thought|reasoning)>([\s\S]*?)(?:<\/\1>|$)/gi,
                                      (_m, tag, inner) => {
                                        const cleaned = String(inner || '').trim();
                                        if (cleaned) {
                                          dumpParts.push({
                                            label: String(tag).toLowerCase() === 'think' ? 'Thoughts' : 'Reasoning',
                                            text: cleaned,
                                          });
                                        }
                                        return '\n';
                                      }
                                    );
                                    const lines = prose.split('\n');
                                    const kept: string[] = [];
                                    let i = 0;
                                    while (i < lines.length) {
                                      const line = lines[i];
                                      if (/^\s*\[Used\s+[^\]]+\]/.test(line)) {
                                        const start = i;
                                        i += 1;
                                        while (
                                          i < lines.length &&
                                          (/^\s*\d{1,6}:\s/.test(lines[i]) ||
                                            /^\s*\[Used\s+[^\]]+\]/.test(lines[i]) ||
                                            /^\s*$/.test(lines[i]))
                                        ) {
                                          i += 1;
                                        }
                                        const chunk = lines.slice(start, i).join('\n').trim();
                                        if (chunk) {
                                          dumpParts.push({
                                            label: `Tool trace (${i - start} lines)`,
                                            text: chunk,
                                          });
                                        }
                                        continue;
                                      }
                                      if (/^\s*\d{1,6}:\s/.test(line)) {
                                        let j = i + 1;
                                        while (j < lines.length && /^\s*\d{1,6}:\s/.test(lines[j])) {
                                          j += 1;
                                        }
                                        if (j - i >= 10) {
                                          const chunk = lines.slice(i, j).join('\n').trim();
                                          dumpParts.push({
                                            label: `Code trace (${j - i} lines)`,
                                            text: chunk,
                                          });
                                          i = j;
                                          continue;
                                        }
                                      }
                                      kept.push(line);
                                      i += 1;
                                    }
                                    prose = kept.join('\n').replace(/\n{3,}/g, '\n\n').trim();
                                    const isLastMsg =
                                      msg.id === activeSession.messages[activeSession.messages.length - 1]?.id;
                                    const isStreamingDump =
                                      activeSession.status === 'running' && isLastMsg && !prose;
                                    return (
                                      <>
                                        {dumpParts.map((part, idx) => (
                                          <details
                                            key={`${msg.id}-dump-${idx}`}
                                            open={isStreamingDump && idx === dumpParts.length - 1}
                                            className="rounded-sm border border-border-subtle bg-surface/60 px-3 py-2 text-xs text-ink-muted"
                                          >
                                            <summary className="cursor-pointer select-none font-mono text-[11px] text-ink-secondary hover:text-ink">
                                              {part.label}
                                            </summary>
                                            <div className="mt-2 font-mono text-[11px] whitespace-pre-wrap leading-relaxed text-ink-muted max-h-64 overflow-y-auto">
                                              {part.text}
                                            </div>
                                          </details>
                                        ))}
                                        {prose && <MarkdownContent content={prose} />}
                                      </>
                                    );
                                  })())}
                              </div>
                            );
                          })}
                        </>
                      );
                    })()}

                    {/* Minimized Pending Question Banner */}
                    {activeSessionQuestion && !showQuestionModal && (
                      <div className="kinetic-card rounded-sm border border-accent/60 bg-surface p-3.5 flex items-center justify-between gap-3">
                        <span className="text-xs text-ink flex items-center gap-2 min-w-0">
                          <KineticSlashes size="xs" />
                          <span className="truncate">
                            Agent asked {activeSessionQuestion.questions.length}{' '}
                            {activeSessionQuestion.questions.length === 1
                              ? 'question'
                              : 'questions'}{' '}
                            — waiting for your answer.
                          </span>
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setMinimizedQuestionIds((prev) => {
                              const copy = { ...prev };
                              delete copy[activeSessionQuestion.id];
                              return copy;
                            })
                          }
                          className="kinetic-btn inline-flex items-center gap-1.5 bg-accent px-3.5 py-1 text-xs font-semibold text-accent-ink hover:bg-accent-hover whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <MessageSquare className="h-3 w-3" />
                          Answer Questions
                        </button>
                      </div>
                    )}

                    {/* Quiet Plan Review Bar */}
                    {activeSession.status === 'awaiting_plan_review' && (
                      <div className="rounded-sm border border-border-strong hover:border-accent bg-surface p-3.5 flex items-center justify-between gap-3 transition-colors">
                        <span className="text-xs text-ink-secondary flex items-center gap-2">
                          <KineticSlashes size="xs" />
                          <span>Plan ready in the right panel.</span>
                        </span>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => setWorkbenchOpen(true)}
                            className="rounded-sm border border-border-strong bg-canvas px-2.5 py-1 text-xs text-ink hover:bg-elevated hover:border-accent transition-colors whitespace-nowrap cursor-pointer"
                          >
                            Review
                          </button>
                          <button
                            type="button"
                            onClick={() => void onApprovePlan(activeSession.id)}
                            className="kinetic-btn inline-flex items-center gap-1 bg-accent px-3.5 py-1 text-xs font-semibold text-accent-ink hover:bg-accent-hover whitespace-nowrap"
                          >
                            <Play className="h-3 w-3" />
                            Approve &amp; Build
                          </button>
                        </div>
                      </div>
                    )}

                    {activeSession.status === 'awaiting_approval' && (
                      <div className="rounded-sm border border-status-warn/50 bg-status-warn/10 px-3.5 py-2.5 text-xs font-mono text-status-warn flex items-center gap-2">
                        <span>///</span>
                        <span>Paused — approve or deny the pending tool action above to continue.</span>
                      </div>
                    )}

                    {activeSession.status === 'running' && (() => {
                      const lastMsg = activeSession.messages[activeSession.messages.length - 1];
                      const activeTool = lastMsg?.toolCalls?.find((tc) => tc.status === 'running');
                      const activeLabel = activeTool
                        ? `[${activeTool.sourceLabel || 'Tool'}] ${activeTool.displayName || activeTool.name}`
                        : null;
                      const statusMessage =
                        daemonStatus.state === 'starting'
                          ? `Loading ${daemonStatus.targetAlias || activeSession.modelAlias} into llama-server...`
                          : activeLabel
                            ? `Running ${activeLabel}...`
                            : activeSession.activity
                              ? activeSession.activity
                              : `Generating with ${activeSession.mode}${
                                  activeSession.personaId
                                    ? ` / ${personaNameMap.get(activeSession.personaId) || activeSession.personaId}`
                                    : ''
                                } · ${activeSession.modelAlias}...`;
                      return (
                        <div className="text-xs font-mono text-ink-muted flex items-center gap-2">
                          <span className="text-accent animate-pulse">///</span>
                          <span>{statusMessage}</span>
                          {elapsedSec >= 1 && (
                            <span className="text-ink-muted/70 tabular-nums">({elapsedSec}s)</span>
                          )}
                        </div>
                      );
                    })()}
                    {activeSession.status === 'compacting' && (
                      <div className="text-xs font-mono text-accent flex items-center gap-2">
                        <span className="animate-pulse">///</span>
                        <span>Compacting session context with {activeSession.modelAlias}...</span>
                        {elapsedSec >= 1 && (
                          <span className="text-ink-muted/70 tabular-nums">({elapsedSec}s)</span>
                        )}
                      </div>
                    )}
                    {activeSession.status === 'queued' && (
                      <div className="text-xs font-mono text-status-warn flex items-center gap-2">
                        <span>///</span>
                        <span>Queued for GPU...</span>
                        {elapsedSec >= 1 && (
                          <span className="text-ink-muted/70 tabular-nums">({elapsedSec}s)</span>
                        )}
                      </div>
                    )}
                    {activeSession.error && (
                      <div className="text-xs text-status-err">{activeSession.error}</div>
                    )}

                    <div ref={streamEndRef} />
                  </div>
                )}
              </div>

              {/* Sticky Sleek Llamero Composer (stays pinned inside full-height scroll view) */}
              <div className="sticky bottom-0 z-20 px-5 sm:px-8 pb-5 pt-2 bg-canvas/95 backdrop-blur-xs">
                <div className="max-w-3xl mx-auto relative space-y-2">
                {atMatches.length > 0 && (
                  <div className="absolute bottom-full left-0 mb-2 w-full max-w-md rounded-sm border border-border-strong hover:border-accent bg-surface shadow-xl overflow-hidden z-20 transition-colors">
                    <div className="max-h-48 overflow-y-auto py-1">
                      {atMatches.map((f, idx) => {
                        const selected = idx === atSelectedIdx;
                        return (
                          <button
                            key={f}
                            type="button"
                            onMouseEnter={() => setAtSelectedIdx(idx)}
                            onClick={() => insertAtMention(f)}
                            className={`w-full px-3 py-1.5 text-left font-mono text-xs flex items-center gap-2 border-l-2 transition-colors ${
                              selected
                                ? 'bg-elevated border-accent text-ink'
                                : 'border-transparent text-ink-secondary hover:bg-elevated hover:text-ink'
                            }`}
                          >
                            <AtSign className="h-3 w-3 text-accent shrink-0" />
                            <span className="truncate">{f}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {slashMatches.length > 0 && (
                  <div className="absolute bottom-full left-0 mb-2 w-full max-w-lg rounded-sm border border-border-strong hover:border-accent bg-surface shadow-xl overflow-hidden z-20 transition-colors">
                    <div className="max-h-64 overflow-y-auto py-1">
                      {slashMatches.map((c, idx) => {
                        const selected = idx === slashSelectedIdx;
                        return (
                          <button
                            key={`${c.kind}-${c.name}`}
                            type="button"
                            onMouseEnter={() => {
                              setSlashSelectedIdx(idx);
                              setSlashNavigated(true);
                            }}
                            onClick={() => void executeSlashOrPrompt(`/${c.name}`, c)}
                            className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-3 border-l-2 transition-colors ${
                              selected
                                ? 'bg-elevated border-accent'
                                : 'border-transparent hover:bg-elevated/70'
                            }`}
                          >
                            <span className="flex items-center gap-2 min-w-0">
                              <span className="font-mono font-semibold text-accent shrink-0">
                                /{c.name}
                              </span>
                              <span className="font-mono text-[10px] uppercase tracking-wider text-ink-muted shrink-0">
                                {c.kind === 'command' ? 'cmd' : c.kind}
                              </span>
                            </span>
                            <span className="text-ink-muted truncate flex-1 text-right">
                              {c.description}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                    <div className="px-3 py-1 border-t border-border-subtle bg-canvas/70 flex items-center justify-between font-mono text-[10px] text-ink-muted">
                      <span>↑↓ select · Tab complete · Enter run closest</span>
                      <span>Esc dismiss</span>
                    </div>
                  </div>
                )}

                {attachments.length > 0 && (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono px-1">
                    {attachments.map((file) => (
                      <span key={file} className="inline-flex items-center gap-1 text-accent">
                        @{file}
                        <button
                          type="button"
                          onClick={() =>
                            setAttachments((prev) => prev.filter((f) => f !== file))
                          }
                          className="text-ink-muted hover:text-status-err"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}

                <div className="rounded-sm border border-border-subtle bg-surface hover:border-accent focus-within:border-border-strong transition-colors">
                  <textarea
                    ref={composerRef}
                    rows={2}
                    spellCheck={true}
                    autoCapitalize="sentences"
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    onKeyDown={(e) => void handleComposerKeyDown(e)}
                    placeholder="Ask anything... (Tab: Build/Plan · Shift+Tab: Persona · @file · /command)"
                    className="w-full bg-transparent px-4 pt-3 pb-2 text-sm text-ink placeholder:text-ink-muted focus:outline-none resize-none"
                  />

                  <div className="px-3 pb-2.5 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      {/* Build / Plan Mode Tab (Tab) — Primary Theme Accent (Independent of Persona) */}
                      <div
                        title="Switch Build / Plan mode (Tab) — independent of persona"
                        className="relative inline-flex items-center gap-1 rounded-sm border border-accent bg-accent-soft px-2 py-1 text-[11px] font-semibold text-ink whitespace-nowrap shrink-0 focus-within:ring-1 focus-within:ring-accent transition-colors"
                      >
                        <span>{effectiveMode === 'plan' ? 'Plan' : 'Build'}</span>
                        <ChevronDown className="h-3 w-3 opacity-70 shrink-0" />
                        <select
                          value={effectiveMode}
                          onChange={(e) => {
                            const next = e.target.value;
                            if (next === 'build' || next === 'plan') {
                              void handleSwitchMode(next);
                            }
                          }}
                          aria-label="Build or Plan mode"
                          className="absolute inset-0 h-full w-full opacity-0 cursor-pointer"
                        >
                          {coreAgents.map((a) => (
                            <option key={a.id} value={a.id} className="bg-surface text-ink">
                              {a.name}
                            </option>
                          ))}
                        </select>
                      </div>

                      {/* Persona Refinement Tab (Shift+Tab) — Secondary Theme Accent (Refines System Prompt) */}
                      <div
                        title={
                          activePersonaProfile
                            ? `${activePersonaProfile.name} — ${activePersonaProfile.description} (Shift+Tab to cycle)`
                            : 'Select a persona to refine the Build/Plan system prompt (Shift+Tab to cycle)'
                        }
                        className={`relative inline-flex items-center gap-1 rounded-sm border px-2 py-1 text-[11px] whitespace-nowrap shrink-0 focus-within:ring-1 focus-within:ring-accent-secondary transition-colors ${
                          effectivePersonaId
                            ? 'border-accent-secondary bg-accent-secondary-soft text-ink font-semibold'
                            : 'border-accent-secondary/50 bg-accent-secondary-soft/45 text-ink-secondary font-medium hover:border-accent-secondary hover:text-ink'
                        }`}
                      >
                        <span>{activePersonaProfile ? activePersonaProfile.name : 'Default'}</span>
                        <ChevronDown className="h-3 w-3 opacity-70 shrink-0" />
                        <select
                          value={effectivePersonaId || ''}
                          onChange={(e) => {
                            const next = e.target.value;
                            void handleSwitchPersona(next || null);
                          }}
                          aria-label="Persona system prompt refinement"
                          className="absolute inset-0 h-full w-full opacity-0 cursor-pointer"
                        >
                          <option value="" className="bg-surface text-ink">
                            Default
                          </option>
                          {personaAgents.map((a) => (
                            <option key={a.id} value={a.id} className="bg-surface text-ink">
                              {a.name}
                            </option>
                          ))}
                        </select>
                      </div>

                      <select
                        value={activeModelAlias}
                        onChange={(e) => void handleSwitchModel(e.target.value)}
                        className="rounded-sm border border-transparent hover:border-accent bg-transparent px-2 py-1 font-mono text-[11px] text-ink-muted hover:text-ink focus:border-accent focus:outline-none max-w-[200px] truncate transition-colors cursor-pointer"
                      >
                        {modelAliases.length === 0 ? (
                          <option value="">No local GGUF models configured</option>
                        ) : (
                          modelAliases.map((m) => (
                            <option key={m} value={m}>
                              {m}
                              {daemonStatus.state === 'running' && daemonStatus.activeAlias === m
                                ? ' (loaded)'
                                : ''}
                            </option>
                          ))
                        )}
                      </select>

                      {/* Quick Load / Unload Local Model Controls */}
                      {activeModelAlias &&
                        daemonStatus.activeAlias !== activeModelAlias &&
                        onLoadModel && (
                          <button
                            type="button"
                            disabled={modelActionBusy}
                            onClick={async () => {
                              setModelActionBusy(true);
                              try {
                                await onLoadModel(activeModelAlias);
                              } finally {
                                setModelActionBusy(false);
                              }
                            }}
                            title={`Load ${activeModelAlias} into llama-server`}
                            className="inline-flex items-center gap-1 rounded-sm border border-border-subtle bg-elevated/70 px-1.5 py-0.5 font-mono text-[10px] text-ink-secondary hover:text-ink hover:border-accent disabled:opacity-40 whitespace-nowrap shrink-0"
                          >
                            <Power className="h-2.5 w-2.5 text-accent" />
                            Load
                          </button>
                        )}
                      {daemonStatus.state === 'running' &&
                        daemonStatus.activeAlias &&
                        onUnloadActive && (
                          <button
                            type="button"
                            disabled={modelActionBusy}
                            onClick={async () => {
                              setModelActionBusy(true);
                              try {
                                if (
                                  activeSession &&
                                  (activeSession.status === 'running' ||
                                    activeSession.status === 'queued')
                                ) {
                                  await onStopSession(activeSession.id);
                                }
                                await onUnloadActive();
                              } finally {
                                setModelActionBusy(false);
                              }
                            }}
                            title={`Unload ${daemonStatus.activeAlias} to free VRAM`}
                            className="inline-flex items-center gap-1 rounded-sm border border-border-subtle bg-elevated/50 px-1.5 py-0.5 font-mono text-[10px] text-ink-muted hover:text-status-err hover:border-status-err/50 disabled:opacity-40 whitespace-nowrap shrink-0"
                          >
                            <PowerOff className="h-2.5 w-2.5" />
                            Unload
                          </button>
                        )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0 relative">
                      {activeSession && (
                        <div className="relative">
                          <button
                            type="button"
                            onClick={() => setUsagePopoverOpen((v) => !v)}
                            title="Input, output, and total context tokens"
                            className="inline-flex items-center gap-1.5 px-2 py-1 rounded-sm border border-transparent hover:border-accent font-mono text-[11px] text-ink-muted hover:text-ink hover:bg-elevated/60 tabular-nums transition-colors whitespace-nowrap cursor-pointer"
                          >
                            <span>{formatTokenCount(sessionUsage.totalInputTokens)} in</span>
                            <span aria-hidden="true" className="text-accent/55">/</span>
                            <span>{formatTokenCount(sessionUsage.totalOutputTokens)} out</span>
                            <span aria-hidden="true" className="text-accent/55">/</span>
                            <span
                              className={
                                atAutoCompact || ctxPercent >= 90
                                  ? 'text-status-err'
                                  : nearAutoCompact || ctxPercent >= 75
                                    ? 'text-status-warn'
                                    : ''
                              }
                            >
                              {ctxPercent}% ctx
                            </span>
                          </button>

                          {usagePopoverOpen && (
                            <div className="absolute bottom-full right-0 mb-2 w-80 rounded-sm border border-border-strong hover:border-accent bg-surface shadow-xl p-3.5 space-y-3 z-30 text-xs transition-colors">
                              <div className="flex items-center justify-between">
                                <span className="kinetic-heading text-xs text-ink flex items-center gap-1.5">
                                  <span>Token Usage</span>
                                  <KineticSlashes size="xs" />
                                </span>
                                <span className="font-mono text-[10px] text-ink-muted">
                                  {sessionUsage.exact ? 'exact' : 'estimated'}
                                </span>
                              </div>

                              <div className="space-y-1.5 font-mono text-[11px] tabular-nums">
                                <div className="flex items-center justify-between text-ink-secondary">
                                  <span>Last turn in / out</span>
                                  <span className="text-ink">
                                    {sessionUsage.lastTurnInputTokens.toLocaleString()} / {sessionUsage.lastTurnOutputTokens.toLocaleString()}
                                  </span>
                                </div>
                                <div className="flex items-center justify-between text-ink-secondary">
                                  <span>Session input</span>
                                  <span className="text-ink">{sessionUsage.totalInputTokens.toLocaleString()}</span>
                                </div>
                                <div className="flex items-center justify-between text-ink-secondary">
                                  <span>Session output</span>
                                  <span className="text-ink">{sessionUsage.totalOutputTokens.toLocaleString()}</span>
                                </div>
                                <div className="border-t border-border-subtle my-1.5" />
                                <div className="flex items-center justify-between text-ink-secondary">
                                  <span>Context window</span>
                                  <span className="text-ink">
                                    {usedTokens.toLocaleString()} / {activeModelCtx.toLocaleString()}
                                  </span>
                                </div>
                                <div className="flex items-center justify-between text-ink-muted text-[10px]">
                                  <span>Model limit source</span>
                                  <span>
                                    {contextSourceLabel}
                                    {activeSession.contextBudget?.parallelSlots &&
                                    activeSession.contextBudget.parallelSlots > 1
                                      ? ` · per-slot (-np ${activeSession.contextBudget.parallelSlots})`
                                      : ''}
                                  </span>
                                </div>
                                <div className="flex items-center justify-between text-ink-muted">
                                  <span>Auto-compact at</span>
                                  <span className={atAutoCompact ? 'text-status-warn' : ''}>
                                    {autoCompactEnabled
                                      ? `${autoCompactThreshold.toLocaleString()} tok (${thresholdPercent}%)`
                                      : 'Off'}
                                  </span>
                                </div>
                                <div className="flex items-center justify-between text-ink-muted">
                                  <span>Remaining</span>
                                  <span>{ctxRemaining.toLocaleString()} tok</span>
                                </div>
                              </div>

                              <div className="relative h-1.5 w-full bg-elevated overflow-hidden">
                                <div
                                  className={`h-full ${
                                    atAutoCompact || ctxPercent >= 90
                                      ? 'bg-status-err'
                                      : nearAutoCompact || ctxPercent >= 75
                                        ? 'bg-status-warn'
                                        : 'kinetic-meter-fill'
                                  }`}
                                  style={{ width: `${ctxPercent}%` }}
                                />
                                {autoCompactEnabled && (
                                  <div
                                    title={`Auto-compact threshold (${autoCompactThreshold.toLocaleString()} tok)`}
                                    className="absolute top-0 bottom-0 w-0.5 bg-ink/80"
                                    style={{ left: `${thresholdPercent}%` }}
                                  />
                                )}
                              </div>

                              <div className="rounded-sm border border-border-subtle bg-canvas/70 px-2.5 py-2 space-y-1.5">
                                <div className="flex items-center justify-between text-[10px] font-mono">
                                  <span className="text-ink-secondary font-semibold">KV-Cache Slot</span>
                                  <span className={kvInfo?.available && kvInfo.matchesModel ? 'text-status-ok' : 'text-ink-muted'}>
                                    {kvInfo?.available && kvInfo.meta
                                      ? `${kvInfo.meta.nSavedTokens.toLocaleString()} tok · ${(kvInfo.meta.sizeBytes / (1024 * 1024)).toFixed(1)} MB`
                                      : 'Not saved'}
                                  </span>
                                </div>
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    disabled={kvBusy}
                                    onClick={() => void handleKvAction('save')}
                                    className="flex-1 rounded-sm border border-border-strong bg-surface px-2 py-1 font-mono text-[10px] text-ink hover:border-accent hover:text-accent disabled:opacity-45 cursor-pointer"
                                  >
                                    Save Slot
                                  </button>
                                  <button
                                    type="button"
                                    disabled={kvBusy || !kvInfo?.available || !kvInfo.matchesModel}
                                    onClick={() => void handleKvAction('restore')}
                                    className="flex-1 rounded-sm border border-border-strong bg-surface px-2 py-1 font-mono text-[10px] text-ink hover:border-accent hover:text-accent disabled:opacity-45 cursor-pointer"
                                  >
                                    Restore
                                  </button>
                                  {kvInfo?.available && (
                                    <button
                                      type="button"
                                      disabled={kvBusy}
                                      onClick={() => void handleKvAction('delete')}
                                      className="rounded-sm border border-border-strong bg-surface px-2 py-1 font-mono text-[10px] text-ink-muted hover:border-status-err hover:text-status-err disabled:opacity-45 cursor-pointer"
                                    >
                                      Clear
                                    </button>
                                  )}
                                </div>
                              </div>

                              <div className="flex items-center justify-between pt-0.5 gap-2">
                                <button
                                  type="button"
                                  onClick={() =>
                                    void onUpdateHarnessConfig({ autoCompact: !autoCompactEnabled })
                                  }
                                  className="font-mono text-[10px] text-ink-muted hover:text-ink transition-colors cursor-pointer"
                                >
                                  Auto-compact: <span className={autoCompactEnabled ? 'text-accent' : 'text-ink-muted'}>{autoCompactEnabled ? 'ON' : 'OFF'}</span>
                                </button>
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => setUsagePopoverOpen(false)}
                                    className="text-[11px] text-ink-muted hover:text-ink cursor-pointer"
                                  >
                                    Close
                                  </button>
                                  <button
                                    type="button"
                                    disabled={compactingManual || activeSession.status === 'compacting'}
                                    onClick={() => {
                                      setUsagePopoverOpen(false);
                                      void executeSlashOrPrompt('/compact');
                                    }}
                                    className="inline-flex items-center gap-1 rounded-sm border border-border-strong bg-canvas px-2.5 py-1 text-[11px] font-medium text-ink hover:bg-elevated hover:border-accent transition-colors disabled:opacity-40 cursor-pointer"
                                  >
                                    <Minimize2 className="h-3 w-3" />
                                    {compactingManual || activeSession.status === 'compacting'
                                      ? 'Compacting...'
                                      : 'Compact'}
                                  </button>
                                </div>
                              </div>
                            </div>
                          )}
                        </div>
                      )}

                      {activeSession && (
                        <div className="relative">
                          <button
                            type="button"
                            onClick={() => {
                              setVerifyPopoverOpen((v) => !v);
                              setUsagePopoverOpen(false);
                            }}
                            title="Fix-Until-Green verification loop (runs command after Build edits and auto-fixes failures)"
                            className={`inline-flex items-center gap-1 rounded-sm border px-2 py-1 font-mono text-[10px] transition-colors cursor-pointer ${
                              activeSession.verification?.enabled
                                ? activeSession.verification.lastStatus === 'passed'
                                  ? 'border-status-ok/50 bg-status-ok/10 text-status-ok'
                                  : activeSession.verification.lastStatus === 'failed'
                                    ? 'border-status-err/50 bg-status-err/10 text-status-err'
                                    : 'border-accent/50 bg-accent-soft/30 text-accent'
                                : 'border-border-subtle bg-canvas text-ink-muted hover:border-accent hover:text-ink'
                            }`}
                          >
                            <span>
                              {activeSession.verification?.lastStatus === 'running' || verifyRunning
                                ? 'Verify…'
                                : activeSession.verification?.enabled
                                  ? activeSession.verification.lastStatus === 'passed'
                                    ? 'Verify ✓'
                                    : activeSession.verification.lastStatus === 'failed'
                                      ? 'Verify ✕'
                                      : 'Verify ON'
                                  : 'Verify'}
                            </span>
                          </button>

                          {verifyPopoverOpen && (
                            <div className="absolute bottom-full right-0 mb-2 w-80 rounded-sm border border-border-strong bg-surface shadow-xl p-3.5 space-y-3 z-30 text-xs">
                              <div className="flex items-center justify-between">
                                <span className="kinetic-heading text-xs text-ink flex items-center gap-1.5">
                                  <span>Fix-Until-Green Loop</span>
                                  <KineticSlashes size="xs" />
                                </span>
                                <button
                                  type="button"
                                  onClick={() => setVerifyPopoverOpen(false)}
                                  className="text-[11px] text-ink-muted hover:text-ink cursor-pointer"
                                >
                                  Close
                                </button>
                              </div>
                              <p className="text-[11px] text-ink-muted leading-relaxed">
                                Runs automatically after file edits in Build mode and feeds failures back to the agent up to the retry limit.
                              </p>
                              <div className="space-y-2">
                                <div>
                                  <label className="block text-[10px] font-mono text-ink-muted mb-1">
                                    Verification command
                                  </label>
                                  <input
                                    type="text"
                                    value={verifyCmdDraft}
                                    onChange={(e) => setVerifyCmdDraft(e.target.value)}
                                    placeholder="e.g. npm test, npm run lint, pytest, cargo test"
                                    className="w-full rounded-sm border border-border-strong bg-canvas px-2 py-1.5 font-mono text-[11px] text-ink focus:border-accent focus:outline-none"
                                  />
                                </div>
                                <div className="flex items-center justify-between gap-3">
                                  <label className="text-[11px] text-ink-secondary">Max auto-fix retries</label>
                                  <input
                                    type="number"
                                    min={1}
                                    max={8}
                                    value={verifyMaxAttempts}
                                    onChange={(e) =>
                                      setVerifyMaxAttempts(Math.max(1, Math.min(8, Number(e.target.value) || 3)))
                                    }
                                    className="w-16 rounded-sm border border-border-strong bg-canvas px-2 py-1 font-mono text-[11px] text-ink text-right focus:border-accent focus:outline-none"
                                  />
                                </div>
                                <label className="flex items-center gap-2 text-[11px] text-ink-secondary cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={verifyAutoRewind}
                                    onChange={(e) => setVerifyAutoRewind(e.target.checked)}
                                    className="accent-accent"
                                  />
                                  <span>Auto-rewind files if retries are exhausted</span>
                                </label>
                              </div>
                              {activeSession.verification?.lastOutput && (
                                <pre className="max-h-24 overflow-y-auto rounded-sm border border-border-subtle bg-canvas p-2 font-mono text-[10px] text-ink-muted whitespace-pre-wrap">
                                  {activeSession.verification.lastOutput.slice(-600)}
                                </pre>
                              )}
                              <div className="flex items-center justify-between gap-2 pt-1">
                                <button
                                  type="button"
                                  disabled={verifyRunning || !verifyCmdDraft.trim()}
                                  onClick={() => void handleRunVerifyNow()}
                                  className="rounded-sm border border-border-strong bg-canvas px-2.5 py-1 font-mono text-[11px] text-ink hover:border-accent hover:text-accent disabled:opacity-45 cursor-pointer"
                                >
                                  {verifyRunning ? 'Running…' : 'Run Now'}
                                </button>
                                <div className="flex items-center gap-1.5">
                                  {activeSession.verification?.enabled && (
                                    <button
                                      type="button"
                                      onClick={() => void handleSaveVerification(false)}
                                      className="rounded-sm border border-border-subtle px-2.5 py-1 text-[11px] text-ink-muted hover:text-status-err cursor-pointer"
                                    >
                                      Disable
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    disabled={!verifyCmdDraft.trim()}
                                    onClick={() => void handleSaveVerification(true)}
                                    className="rounded-sm bg-accent px-2.5 py-1 text-[11px] font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-45 cursor-pointer"
                                  >
                                    {activeSession.verification?.enabled ? 'Save' : 'Enable Loop'}
                                  </button>
                                </div>
                              </div>
                            </div>
                          )}
                        </div>
                      )}

                      {activeSession &&
                      (activeSession.status === 'running' ||
                        activeSession.status === 'queued' ||
                        activeSession.status === 'compacting' ||
                        activeSession.status === 'awaiting_question') ? (
                        <button
                          type="button"
                          onClick={() => void onStopSession(activeSession.id)}
                          title="Stop / Interrupt"
                          className="kinetic-btn inline-flex items-center justify-center h-7 w-8 bg-status-err text-white hover:opacity-90"
                        >
                          <Square className="h-3 w-3" />
                        </button>
                      ) : (
                        <div className="flex items-center gap-1.5">
                          {activeSession &&
                            activeSession.messages.length > 0 &&
                            activeSession.status === 'idle' &&
                            !input.trim() && (
                              <button
                                type="button"
                                disabled={sending}
                                onClick={() => void handleContinueSession()}
                                title={`Continue session with ${effectiveMode}${
                                  activePersonaProfile ? ` / ${activePersonaProfile.name}` : ''
                                } · ${activeModelAlias}`}
                                className="inline-flex items-center gap-1 h-7 px-2.5 rounded-sm border border-accent/60 bg-accent-soft/50 text-accent hover:bg-accent hover:text-accent-ink text-[11px] font-medium transition-colors disabled:opacity-40 whitespace-nowrap"
                              >
                                <RotateCcw className="h-3 w-3" />
                                Continue
                              </button>
                            )}
                          <button
                            type="button"
                            disabled={sending || !input.trim()}
                            onClick={() => void executeSlashOrPrompt(input)}
                            title="Send (Enter)"
                            className="kinetic-btn inline-flex items-center justify-center h-7 w-8 bg-accent text-accent-ink hover:bg-accent-hover disabled:opacity-35"
                          >
                            <Send className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Right-Hand Workbench (Files, Changes, Stats, Plan, Tasks, Browser) */}
      {subView !== 'mission' && workbenchOpen && (
        <div
          style={{ width: `${effectiveWorkbenchWidth}px` }}
          className={`hidden lg:flex relative shrink-0 h-full ${
            resizingWorkbench ? '' : 'transition-[width] duration-150'
          }`}
        >
          {/* Left-edge drag-to-resize handle */}
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize right workbench panel"
            aria-valuenow={effectiveWorkbenchWidth}
            tabIndex={0}
            title="Drag to resize · Double-click to reset width"
            onPointerDown={startWorkbenchResize}
            onDoubleClick={resetWorkbenchWidth}
            onKeyDown={(e) => {
              if (e.key === 'ArrowLeft') {
                e.preventDefault();
                const next = clampWorkbenchWidth(effectiveWorkbenchWidth + 32);
                setCustomWorkbenchWidth(next);
                try {
                  window.localStorage.setItem('llamero-workbench-width', String(next));
                } catch {}
              } else if (e.key === 'ArrowRight') {
                e.preventDefault();
                const next = clampWorkbenchWidth(effectiveWorkbenchWidth - 32);
                setCustomWorkbenchWidth(next);
                try {
                  window.localStorage.setItem('llamero-workbench-width', String(next));
                } catch {}
              } else if (e.key === 'Home') {
                e.preventDefault();
                resetWorkbenchWidth();
              }
            }}
            className="group absolute -left-1 top-0 bottom-0 z-30 w-2.5 cursor-col-resize flex items-center justify-center focus:outline-none"
          >
            <div
              className={`h-full w-[2px] transition-colors ${
                resizingWorkbench
                  ? 'bg-accent'
                  : 'bg-transparent group-hover:bg-accent/75 group-focus-visible:bg-accent'
              }`}
            />
          </div>
          <div className={`w-full h-full min-w-0 ${resizingWorkbench ? 'pointer-events-none select-none' : ''}`}>
          <ArtifactsWorkbench
            session={activeSession}
            defaultModelAlias={activeModelAlias || daemonStatus.activeAlias || modelAliases[0] || ''}
            workspacePath={harnessConfig.activeWorkspace}
            tree={tree}
            gitBranch={gitBranch}
            gitChanges={gitChanges}
            activeTab={workbenchTab}
            onTabChange={setWorkbenchTab}
            telemetry={telemetry}
            daemonStatus={daemonStatus}
            contextBudget={resolvedContextBudget}
            onCompactSession={
              activeSession ? () => void onCompactSession(activeSession.id) : undefined
            }
            compacting={activeSession?.status === 'compacting'}
            onRefreshWorkspace={refreshWorkspace}
            onAttachFile={handleAttachFile}
            onAddComment={onAddComment}
            onToggleComment={onToggleComment}
            onApprovePlan={onApprovePlan}
            onRevisePlan={onRevisePlan}
            onRevertFile={handleRevertFile}
            onToast={onToast}
          />
          </div>
        </div>
      )}

      {/* Slide-Over Sessions Drawer (Hidden unless requested) */}
      {sessionsDrawerOpen && (
        <div className="fixed inset-0 z-50 flex">
          <div
            className="fixed inset-0 bg-black/45"
            onClick={() => setSessionsDrawerOpen(false)}
          />
          <aside className="relative z-10 w-72 bg-surface border-r border-border-subtle flex flex-col h-full shadow-2xl">
            <div className="h-11 px-4 border-b border-border-subtle flex items-center justify-between">
              <span className="kinetic-heading text-xs text-ink flex items-center gap-1.5">
                <span>Sessions</span>
                <KineticSlashes size="xs" />
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={async () => {
                    const created = await onCreateSession({
                      workspacePath: harnessConfig.activeWorkspace,
                      agentId: 'build',
                      mode: 'build',
                      modelAlias: daemonStatus.activeAlias || modelAliases[0] || '',
                    });
                    setActiveSessionId(created.id);
                    setSubView('session');
                    setSessionsDrawerOpen(false);
                  }}
                  title="New session"
                  className="p-1.5 rounded-sm border border-transparent text-ink-muted hover:text-ink hover:bg-elevated hover:border-accent transition-colors cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setSessionsDrawerOpen(false)}
                  className="p-1.5 rounded-sm border border-transparent text-ink-muted hover:text-ink hover:bg-elevated hover:border-accent transition-colors cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-2 space-y-1">
              {sessions.length === 0 ? (
                <div className="px-3 py-8 text-center text-xs text-ink-muted">
                  No sessions yet.
                </div>
              ) : (
                sessions.map((s) => {
                  const active = s.id === activeSession?.id && subView === 'session';
                  return (
                    <div
                      key={s.id}
                      onClick={() => {
                        selectSession(s.id);
                        setSubView('session');
                        setSessionsDrawerOpen(false);
                      }}
                      className={`group rounded-sm border px-3 py-2 cursor-pointer transition-colors ${
                        active
                          ? 'border-accent/60 bg-elevated text-ink hover:border-accent'
                          : 'border-transparent text-ink-secondary hover:bg-elevated/50 hover:text-ink hover:border-accent'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium truncate">{s.title}</span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void onDeleteSession(s.id);
                          }}
                          className="opacity-0 group-hover:opacity-100 text-ink-muted hover:text-status-err transition-opacity shrink-0"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                      <div className="mt-0.5 font-mono text-[10px] text-ink-muted truncate">
                        {s.mode}
                        {s.personaId ? ` · ${personaNameMap.get(s.personaId) || s.personaId}` : ''} · {s.modelAlias}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </aside>
        </div>
      )}

      {/* Multi-Question Interactive Agent Popup */}
      {showQuestionModal && activeSessionQuestion && (
        <AgentQuestionModal
          pendingQuestion={activeSessionQuestion}
          onSubmit={onResolveQuestion}
          onMinimize={() =>
            setMinimizedQuestionIds((prev) => ({
              ...prev,
              [activeSessionQuestion.id]: true,
            }))
          }
        />
      )}

      {/* MCP, Policies, Agents & Themes Slide-Over Drawer */}
      <HarnessDrawers
        openTab={drawerTab}
        onSelectTab={(t) => setDrawerTab(t)}
        onClose={() => setDrawerTab(null)}
        daemonConfig={daemonConfig}
        harnessConfig={harnessConfig}
        mcpRuntimes={mcpRuntimes}
        themeId={themeId}
        onSelectTheme={onSelectTheme}
        onUpdateHarnessConfig={onUpdateHarnessConfig}
        onConnectMcp={onConnectMcp}
        onDisconnectMcp={onDisconnectMcp}
      />
    </div>
  );
}
