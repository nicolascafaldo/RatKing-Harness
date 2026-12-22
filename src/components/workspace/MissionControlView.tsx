import React, { useMemo, useState } from 'react';
import {
  Play,
  Square,
  AlertTriangle,
  CheckCircle2,
  Clock,
  ShieldAlert,
  ArrowRight,
  Plus,
  MessageSquare,
  ChevronDown,
} from 'lucide-react';
import type { DaemonConfig } from '../../../shared/types';
import type {
  AgentMode,
  AgentSession,
  HarnessConfig,
  PendingApproval,
  PendingQuestion,
} from '../../../shared/harnessTypes';
import { formatTimestamp } from '../../utils/format';
import { KineticSlashes } from '../LlameroMark';

interface MissionControlViewProps {
  daemonConfig: DaemonConfig;
  harnessConfig: HarnessConfig;
  sessions: AgentSession[];
  pendingApprovals: PendingApproval[];
  pendingQuestions: PendingQuestion[];
  onOpenSession: (sessionId: string) => void;
  onSpawnMission: (opts: {
    prompt: string;
    agentId: string;
    mode: AgentMode;
    personaId?: string | null;
    modelAlias: string;
  }) => Promise<void>;
  onStopSession: (sessionId: string) => Promise<void>;
  onApprovePlan: (sessionId: string) => Promise<void>;
  onResolveApproval: (approvalId: string, decision: 'once' | 'session' | 'deny') => Promise<void>;
}

export function MissionControlView({
  daemonConfig,
  harnessConfig,
  sessions,
  pendingApprovals,
  pendingQuestions,
  onOpenSession,
  onSpawnMission,
  onStopSession,
  onApprovePlan,
  onResolveApproval,
}: MissionControlViewProps) {
  const modelAliases = useMemo(() => Object.keys(daemonConfig.models), [daemonConfig.models]);
  const coreModes = useMemo(
    () => harnessConfig.agents.filter((a) => a.id === 'build' || a.id === 'plan'),
    [harnessConfig.agents]
  );
  const personas = useMemo(
    () => harnessConfig.agents.filter((a) => a.id !== 'build' && a.id !== 'plan'),
    [harnessConfig.agents]
  );
  const personaNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of personas) map.set(p.id, p.name);
    return map;
  }, [personas]);

  const [prompt, setPrompt] = useState('');
  const [mode, setMode] = useState<AgentMode>('build');
  const [personaId, setPersonaId] = useState<string>('');
  const [modelAlias, setModelAlias] = useState(modelAliases[0] || '');
  const [launching, setLaunching] = useState(false);
  const [filter, setFilter] = useState<'all' | 'attention' | 'active'>('all');

  const selectedModeProfile = useMemo(
    () => coreModes.find((a) => a.id === mode) || coreModes[0],
    [coreModes, mode]
  );
  const selectedPersona = useMemo(
    () => (personaId ? personas.find((p) => p.id === personaId) || null : null),
    [personas, personaId]
  );

  // Detect file-write overlap across sessions (Llamero conflict guardrail)
  const overlappingFiles = useMemo(() => {
    const fileToSessions = new Map<string, string[]>();
    for (const s of sessions) {
      for (const f of s.touchedFiles) {
        const list = fileToSessions.get(f) || [];
        list.push(s.title);
        fileToSessions.set(f, list);
      }
    }
    return Array.from(fileToSessions.entries()).filter(([, list]) => list.length > 1);
  }, [sessions]);

  const filteredSessions = useMemo(() => {
    return sessions.filter((s) => {
      if (filter === 'attention') {
        return (
          s.status === 'awaiting_approval' ||
          s.status === 'awaiting_question' ||
          s.status === 'awaiting_plan_review'
        );
      }
      if (filter === 'active') {
        return s.status === 'running' || s.status === 'queued';
      }
      return true;
    });
  }, [sessions, filter]);

  const handleLaunch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prompt.trim()) return;
    setLaunching(true);
    try {
      await onSpawnMission({
        prompt: prompt.trim(),
        agentId: mode,
        mode,
        personaId: selectedPersona?.id ?? null,
        modelAlias:
          modelAlias ||
          selectedPersona?.modelAlias ||
          selectedModeProfile?.modelAlias ||
          modelAliases[0] ||
          '',
      });
      setPrompt('');
    } finally {
      setLaunching(false);
    }
  };

  const statusMeta = (status: AgentSession['status']) => {
    switch (status) {
      case 'running':
        return { label: 'Running on GPU', cls: 'text-accent' };
      case 'queued':
        return { label: 'Queued for GPU', cls: 'text-status-warn' };
      case 'awaiting_approval':
        return { label: 'Needs Approval', cls: 'text-status-warn' };
      case 'awaiting_question':
        return { label: 'Awaiting Answer', cls: 'text-accent' };
      case 'awaiting_plan_review':
        return { label: 'Plan Ready for Review', cls: 'text-accent' };
      case 'error':
        return { label: 'Error', cls: 'text-status-err' };
      default:
        return { label: 'Idle', cls: 'text-ink-muted' };
    }
  };

  return (
    <div className="flex-1 overflow-y-auto p-6 space-y-6">
      {/* Launch New Parallel Agent Mission */}
      <form
        onSubmit={handleLaunch}
        className="kinetic-card rounded-sm border border-border-subtle bg-surface p-5 space-y-4 overflow-hidden"
      >
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 className="kinetic-heading text-sm text-ink flex items-center gap-2">
              <KineticSlashes size="xs" />
              Launch Parallel Agent Task
            </h2>
            <p className="text-xs text-ink-muted mt-0.5">
              Tool calls run concurrently across sessions while local GPU generation turns queue safely.
            </p>
          </div>
          <span className="font-mono text-xs text-ink-muted truncate max-w-xs">
            {harnessConfig.activeWorkspace}
          </span>
        </div>

        <textarea spellCheck={true}
          rows={2}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="Assign a background coding, planning, or review task to a local model..."
          className="w-full rounded-sm border border-border-strong bg-canvas px-3.5 py-2.5 text-sm text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none transition-colors resize-none"
        />

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative inline-flex items-center gap-1 rounded-sm border border-accent bg-accent-soft px-2.5 py-1.5 text-xs font-semibold text-ink whitespace-nowrap shrink-0 focus-within:ring-1 focus-within:ring-accent transition-colors">
              <span>{mode === 'plan' ? 'Plan' : 'Build'}</span>
              <ChevronDown className="h-3 w-3 opacity-70 shrink-0" />
              <select
                value={mode}
                onChange={(e) => {
                  const next = e.target.value === 'plan' ? 'plan' : 'build';
                  setMode(next);
                  const prof = coreModes.find((a) => a.id === next);
                  if (prof?.modelAlias) setModelAlias(prof.modelAlias);
                }}
                aria-label="Execution mode"
                className="absolute inset-0 h-full w-full opacity-0 cursor-pointer"
              >
                {coreModes.map((a) => (
                  <option key={a.id} value={a.id} className="bg-surface text-ink">
                    {a.name}
                  </option>
                ))}
              </select>
            </div>

            <div
              className={`relative inline-flex items-center gap-1 rounded-sm border px-2.5 py-1.5 text-xs whitespace-nowrap shrink-0 focus-within:ring-1 focus-within:ring-accent-secondary transition-colors ${
                personaId
                  ? 'border-accent-secondary bg-accent-secondary-soft font-semibold text-ink'
                  : 'border-accent-secondary/50 bg-accent-secondary-soft/45 font-medium text-ink-secondary hover:border-accent-secondary hover:text-ink'
              }`}
            >
              <span>{selectedPersona ? selectedPersona.name : 'Default'}</span>
              <ChevronDown className="h-3 w-3 opacity-70 shrink-0" />
              <select
                value={personaId}
                onChange={(e) => {
                  const next = e.target.value;
                  setPersonaId(next);
                  const prof = personas.find((p) => p.id === next);
                  if (prof?.modelAlias) setModelAlias(prof.modelAlias);
                }}
                aria-label="Persona refinement"
                className="absolute inset-0 h-full w-full opacity-0 cursor-pointer"
              >
                <option value="" className="bg-surface text-ink">
                  Default
                </option>
                {personas.map((p) => (
                  <option key={p.id} value={p.id} className="bg-surface text-ink">
                    {p.name}
                  </option>
                ))}
              </select>
            </div>

            <select
              value={modelAlias || modelAliases[0] || ''}
              onChange={(e) => setModelAlias(e.target.value)}
              className="rounded-sm border border-border-strong bg-canvas px-2.5 py-1.5 font-mono text-xs text-ink focus:border-accent focus:outline-none transition-colors"
            >
              {modelAliases.length === 0 ? (
                <option value="">No models configured</option>
              ) : (
                modelAliases.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))
              )}
            </select>
          </div>

          <button
            type="submit"
            disabled={launching || !prompt.trim()}
            className="kinetic-btn inline-flex items-center gap-1.5 bg-accent px-4 py-2 text-xs font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-45 whitespace-nowrap cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            {launching ? 'Spawning...' : 'Spawn Agent'}
          </button>
        </div>
      </form>

      {/* File Overlap Warning */}
      {overlappingFiles.length > 0 && (
        <div className="rounded-sm border border-status-warn/45 bg-status-warn/10 px-4 py-3 flex items-start gap-3 text-xs">
          <AlertTriangle className="h-4 w-4 text-status-warn shrink-0 mt-0.5" />
          <div>
            <div className="font-semibold text-ink">Concurrent file touch overlap detected</div>
            <div className="text-ink-secondary mt-0.5 space-y-0.5">
              {overlappingFiles.map(([file, titles]) => (
                <div key={file} className="font-mono">
                  {file} — touched by {titles.join(', ')}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Pending Agent Questions Queue */}
      {pendingQuestions.length > 0 && (
        <section className="kinetic-card rounded-sm border border-accent/50 bg-surface overflow-hidden">
          <div className="px-5 py-3 border-b border-border-subtle flex items-center gap-2">
            <MessageSquare className="h-4 w-4 text-accent" />
            <h3 className="kinetic-heading text-xs text-ink">
              Pending Agent Questions ({pendingQuestions.length})
            </h3>
          </div>
          <div className="divide-y divide-border-subtle">
            {pendingQuestions.map((pq) => (
              <div
                key={pq.id}
                className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-mono font-semibold text-ink truncate">
                    {pq.title || pq.questions[0]?.question || 'Clarifying questions'}
                  </div>
                  <div className="text-ink-muted mt-0.5 font-mono text-[11px]">
                    {pq.agentId} · {pq.questions.length}{' '}
                    {pq.questions.length === 1 ? 'question' : 'questions'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenSession(pq.sessionId)}
                  className="kinetic-btn inline-flex items-center gap-1.5 bg-accent px-3.5 py-1.5 text-xs font-semibold text-accent-ink hover:bg-accent-hover whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Answer
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Pending Approvals Queue */}
      {pendingApprovals.length > 0 && (
        <section className="kinetic-card rounded-sm border border-border-subtle bg-surface overflow-hidden">
          <div className="px-5 py-3 border-b border-border-subtle flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-status-warn" />
            <h3 className="kinetic-heading text-xs text-ink">
              Pending Tool Approvals ({pendingApprovals.length})
            </h3>
          </div>
          <div className="divide-y divide-border-subtle">
            {pendingApprovals.map((apr) => (
              <div
                key={apr.id}
                className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-mono font-semibold text-ink">
                    {apr.toolName} · {apr.resource}
                  </div>
                  <div className="text-ink-muted mt-0.5">{apr.reason}</div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void onResolveApproval(apr.id, 'once')}
                    className="kinetic-btn bg-accent px-3 py-1.5 text-xs font-semibold text-accent-ink hover:bg-accent-hover whitespace-nowrap cursor-pointer"
                  >
                    Approve Once
                  </button>
                  <button
                    type="button"
                    onClick={() => void onResolveApproval(apr.id, 'session')}
                    className="rounded-sm border border-border-strong bg-canvas px-3 py-1.5 text-xs font-medium text-ink-secondary hover:border-accent hover:text-ink transition-colors whitespace-nowrap cursor-pointer"
                  >
                    Allow Session
                  </button>
                  <button
                    type="button"
                    onClick={() => void onResolveApproval(apr.id, 'deny')}
                    className="rounded-sm border border-status-err/55 bg-status-err/10 px-3 py-1.5 text-xs font-medium text-status-err hover:bg-status-err hover:text-white transition-colors whitespace-nowrap cursor-pointer"
                  >
                    Deny
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Multi-Agent Sessions Inbox */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-4">
          <h3 className="kinetic-heading text-sm text-ink flex items-center gap-2">
            <KineticSlashes size="xs" />
            Agent Sessions Inbox ({sessions.length})
          </h3>
          <div className="inline-flex rounded-sm border border-border-subtle hover:border-accent/70 bg-canvas p-0.5 transition-colors">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'attention', label: 'Needs Review' },
                { id: 'active', label: 'Active' },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilter(f.id)}
                className={`px-3 py-1 rounded-sm border text-xs transition-colors whitespace-nowrap cursor-pointer ${
                  filter === f.id
                    ? 'border-accent bg-accent text-accent-ink font-semibold'
                    : 'border-transparent text-ink-muted hover:text-ink hover:border-accent/60'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {filteredSessions.length === 0 ? (
          <div className="kinetic-card rounded-sm border border-border-subtle bg-surface p-10 text-center text-xs text-ink-muted overflow-hidden">
            No agent sessions match this filter. Launch a task above to start orchestrating local agents.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {filteredSessions.map((s) => {
              const meta = statusMeta(s.status);
              const doneTasks = s.artifacts.taskItems.filter((t) => t.status === 'done').length;
              const totalTasks = s.artifacts.taskItems.length;
              return (
                <div
                  key={s.id}
                  className="kinetic-card rounded-sm border border-border-subtle bg-surface p-4 flex flex-col justify-between gap-4 overflow-hidden"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className={`font-semibold ${meta.cls}`}>{meta.label}</span>
                      <span className="font-mono text-ink-muted tabular-nums">
                        {formatTimestamp(s.updatedAt)}
                      </span>
                    </div>
                    <div className="kinetic-heading text-xs text-ink truncate">
                      {s.title}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] text-ink-muted tabular-nums">
                      <span>{s.mode}</span>
                      {s.personaId && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-accent-secondary">
                            {personaNameMap.get(s.personaId) || s.personaId}
                          </span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span>{s.modelAlias}</span>
                      <span aria-hidden="true">·</span>
                      <span>{s.messages.length} msgs</span>
                      {s.usage && (s.usage.totalInputTokens > 0 || s.usage.totalOutputTokens > 0) && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>
                            in {s.usage.totalInputTokens.toLocaleString()} / out {s.usage.totalOutputTokens.toLocaleString()}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>
                            ctx{' '}
                            {Math.min(
                              100,
                              Math.round(
                                (s.usage.contextTokens /
                                  Math.max(
                                    1,
                                    s.contextBudget?.maxContextTokens ||
                                      daemonConfig.models[s.modelAlias]?.llamaArgs.ctxSize ||
                                      32768
                                  )) *
                                  100
                              )
                            )}
                            %
                          </span>
                        </>
                      )}
                      {totalTasks > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1">
                            {doneTasks === totalTasks ? (
                              <CheckCircle2 className="h-3 w-3 text-status-ok" />
                            ) : (
                              <Clock className="h-3 w-3 text-status-warn" />
                            )}
                            {doneTasks}/{totalTasks} tasks
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-border-subtle">
                    <div className="flex items-center gap-2">
                      {s.status === 'awaiting_plan_review' && (
                        <button
                          type="button"
                          onClick={() => void onApprovePlan(s.id)}
                          className="kinetic-btn inline-flex items-center gap-1 bg-accent px-2.5 py-1 text-xs font-semibold text-accent-ink hover:bg-accent-hover whitespace-nowrap cursor-pointer"
                        >
                          <Play className="h-3 w-3" />
                          Approve &amp; Build
                        </button>
                      )}
                      {(s.status === 'running' || s.status === 'queued') && (
                        <button
                          type="button"
                          onClick={() => void onStopSession(s.id)}
                          className="inline-flex items-center gap-1 rounded-sm border border-status-err/55 bg-status-err/10 px-2.5 py-1 text-xs font-medium text-status-err hover:bg-status-err hover:text-white transition-colors whitespace-nowrap cursor-pointer"
                        >
                          <Square className="h-3 w-3" />
                          Stop
                        </button>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => onOpenSession(s.id)}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-accent hover:underline whitespace-nowrap cursor-pointer"
                    >
                      Open Session
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
