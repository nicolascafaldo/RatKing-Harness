import React from 'react';
import {
  Users,
  Layers,
  Settings,
  ArrowUpRight,
} from 'lucide-react';
import type {
  DaemonConfig,
  DaemonLogEntry,
  PullJob,
  RuntimeStatus,
} from '../../shared/types';
import {
  type AgentSession,
  type HarnessConfig,
  type McpServerRuntime,
  type PendingApproval,
} from '../../shared/harnessTypes';
import type { SwarmStateSnapshot } from '../../shared/swarmTypes';
import { THEMES, type ThemeId } from '../themes/theme';
import { RatKingBrandMark, ZineTornDivider } from './LlameroMark';

export type HomeDestination = 'workspace' | 'models' | 'settings';

interface HomeViewProps {
  config: DaemonConfig;
  status: RuntimeStatus;
  harnessConfig: HarnessConfig;
  sessions: AgentSession[];
  swarmState?: SwarmStateSnapshot | null;
  mcpRuntimes: McpServerRuntime[];
  pendingApprovals: PendingApproval[];
  pulls: PullJob[];
  logs: DaemonLogEntry[];
  themeId: ThemeId;
  onSelectTheme?: (theme: ThemeId) => void;
  onNavigate: (dest: HomeDestination) => void;
}

function workspaceBasename(fullPath: string): string {
  const trimmed = fullPath.replace(/\/+$/, '');
  const parts = trimmed.split('/');
  return parts[parts.length - 1] || trimmed || 'workspace';
}

export function HomeView({
  config,
  status,
  harnessConfig,
  sessions,
  swarmState,
  mcpRuntimes,
  pendingApprovals,
  pulls,
  logs,
  themeId,
  onSelectTheme,
  onNavigate,
}: HomeViewProps) {
  const modelCount = Object.keys(config.models).length;
  const activePullCount = pulls.filter((p) => p.status === 'downloading').length;
  const runningSwarms = (swarmState?.runs || []).filter((r) => r.status === 'running').length;
  const totalSwarms = swarmState?.runs?.length || 0;
  const attentionCount =
    sessions.filter(
      (s) => s.status === 'awaiting_approval' || s.status === 'awaiting_plan_review'
    ).length + pendingApprovals.length;

  const totalMcp = Object.keys(harnessConfig.mcpServers || {}).length;
  const connectedMcp = mcpRuntimes.filter((r) => r.status === 'connected').length;
  const errorLogCount = logs.filter((l) => l.level === 'error' || l.level === 'warn').length;
  const themeName = THEMES.find((t) => t.id === themeId)?.name || 'Anarchy Zine';

  const cards: {
    id: HomeDestination;
    index: string;
    title: string;
    kicker: string;
    description: string;
    icon: React.ComponentType<{ className?: string }>;
    meta: React.ReactNode;
    primary?: boolean;
    tiltClass: string;
    tapeClass: string;
  }[] = [
    {
      id: 'workspace',
      index: '01',
      kicker: 'MAIN STAGE',
      title: 'Swarm Workspace',
      description:
        'Prompt, steer, and monitor local GGUF peer swarms and coordinator teams with git worktrees and live diffs.',
      icon: Users,
      primary: true,
      tiltClass: 'zine-tilt-neg',
      tapeClass: '-top-2.5 left-8 -rotate-6',
      meta: (
        <span className="flex items-center gap-2 font-mono text-[11px] tabular-nums">
          <span className="text-ink-muted truncate max-w-[135px]">
            {workspaceBasename(harnessConfig.activeWorkspace)}
          </span>
          <span aria-hidden="true" className="text-accent font-bold">·</span>
          {runningSwarms > 0 ? (
            <span className="text-status-ok font-bold">
              {runningSwarms} swarm {runningSwarms === 1 ? 'run' : 'runs'} live
            </span>
          ) : attentionCount > 0 ? (
            <span className="text-status-warn font-bold">{attentionCount} awaiting review</span>
          ) : (
            <span className="text-ink-muted">
              {totalSwarms} {totalSwarms === 1 ? 'swarm' : 'swarms'}
            </span>
          )}
        </span>
      ),
    },
    {
      id: 'models',
      index: '02',
      kicker: 'WEIGHTS & HUB',
      title: 'Models & Hub',
      description:
        'Configure local GGUF presets, parallel slots (-np), GPU offload, security scans, and pull weights from Hugging Face.',
      icon: Layers,
      tiltClass: 'zine-tilt-pos',
      tapeClass: '-top-2.5 right-10 rotate-4',
      meta: (
        <span className="flex items-center gap-2 font-mono text-[11px] tabular-nums">
          <span className="text-ink-muted">{modelCount} configured</span>
          <span aria-hidden="true" className="text-accent font-bold">·</span>
          {activePullCount > 0 ? (
            <span className="text-status-warn font-bold">{activePullCount} pulling</span>
          ) : (
            <span
              className={
                status.state === 'running'
                  ? 'text-status-ok font-bold truncate max-w-[140px]'
                  : status.state === 'starting'
                    ? 'text-status-warn font-bold'
                    : 'text-ink-muted'
              }
            >
              {status.state === 'running'
                ? status.activeAlias
                : status.state === 'starting'
                  ? 'starting'
                  : 'idle'}
            </span>
          )}
        </span>
      ),
    },
    {
      id: 'settings',
      index: '03',
      kicker: 'GEAR & LOGS',
      title: 'Settings',
      description:
        'Zine themes, Tooling & MCP servers, llama.cpp compute backend rebuilds, policies, daemon YAML, and live logs.',
      icon: Settings,
      tiltClass: 'zine-tilt-neg',
      tapeClass: '-top-2.5 left-1/2 -translate-x-1/2 -rotate-2',
      meta: (
        <span className="flex items-center gap-2 font-mono text-[11px] tabular-nums">
          <span className="text-ink-muted truncate max-w-[105px]">{themeName}</span>
          <span aria-hidden="true" className="text-accent font-bold">·</span>
          <span className={connectedMcp > 0 ? 'text-status-ok font-bold' : 'text-ink-muted'}>
            {connectedMcp}/{totalMcp} MCP
          </span>
          <span aria-hidden="true" className="text-accent font-bold">·</span>
          <span className={errorLogCount > 0 ? 'text-status-warn font-bold' : 'text-ink-muted'}>
            {logs.length} logs
          </span>
        </span>
      ),
    },
  ];

  return (
    <div className="relative z-10 h-screen w-full overflow-y-auto kinetic-canvas-bg zine-grain text-ink flex flex-col">
      <main className="flex-1 flex flex-col justify-center max-w-5xl w-full mx-auto px-4 sm:px-6 py-8 sm:py-12">
        {/* Folded Saddle-Stitched Punk Zine Cover Spread */}
        <div className="zine-spread relative px-5 sm:px-9 py-7 sm:py-9">
          {/* Left Spine Fold Line + 3 Metallic Saddle-Stitch Staples */}
          <div
            aria-hidden="true"
            className="hidden sm:flex flex-col justify-between py-14 absolute left-2.5 top-0 bottom-0 pointer-events-none"
          >
            <span className="w-1.5 h-6 bg-border-strong border border-canvas shadow-[1px_1px_0_var(--punk-shadow)]" />
            <span className="w-1.5 h-6 bg-border-strong border border-canvas shadow-[1px_1px_0_var(--punk-shadow)]" />
            <span className="w-1.5 h-6 bg-border-strong border border-canvas shadow-[1px_1px_0_var(--punk-shadow)]" />
          </div>

          <div className="sm:pl-4 space-y-7">
            {/* Zine Masthead + Rubber Stamp */}
            <header className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-5">
                <h1>
                  <RatKingBrandMark size="lg" />
                </h1>

                <div className="flex flex-col items-start sm:items-end gap-2">
                  <div className="zine-stamp text-xs">
                    {status.state === 'running' && status.activeAlias
                      ? `LIVE · ${status.activeAlias}`
                      : `ISSUE #01 · ${modelCount} GGUF${modelCount === 1 ? '' : 'S'}`}
                  </div>
                  <div className="font-mono text-[11px] uppercase tracking-wider text-ink-muted tabular-nums">
                    {status.state === 'running'
                      ? 'LOCAL LLAMA-SERVER ACTIVE'
                      : 'DAEMON STANDBY · ZERO CLOUD'}
                  </div>
                </div>
              </div>

              <ZineTornDivider />
            </header>

            {/* 3 Taped Cut-and-Paste Zine Clippings */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6 pt-1">
              {cards.map((card) => {
                const Icon = card.icon;
                return (
                  <button
                    key={card.id}
                    type="button"
                    onClick={() => onNavigate(card.id)}
                    className={`kinetic-card ${card.tiltClass} group text-left border-2 p-5 sm:p-6 flex flex-col justify-between gap-7 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent cursor-pointer ${
                      card.primary
                        ? 'border-accent bg-surface'
                        : 'border-border-strong bg-surface hover:bg-elevated/70'
                    }`}
                  >
                    {/* Translucent Scotch / Masking Tape Strip */}
                    <span
                      aria-hidden="true"
                      className={`zine-tape ${card.tapeClass}`}
                    />

                    <div className="space-y-4">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span
                            className={`zine-label-strip text-[11px] tabular-nums ${
                              card.primary ? '!bg-accent !text-accent-ink' : ''
                            }`}
                          >
                            {card.index} · {card.kicker}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 text-ink-muted group-hover:text-accent transition-colors">
                          <Icon className="h-4 w-4" />
                          <ArrowUpRight className="h-4 w-4 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform" />
                        </div>
                      </div>

                      <div>
                        <div className="kinetic-heading text-2xl text-ink group-hover:text-accent transition-colors leading-tight">
                          {card.title}
                        </div>
                        <p className="mt-2 font-mono text-xs text-ink-secondary leading-relaxed">
                          {card.description}
                        </p>
                      </div>
                    </div>

                    <div className="pt-3 border-t-2 border-dashed border-border-strong/50">
                      {card.meta}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Zine Colophon Bar: Active Workspace + Paper / Ink Switcher */}
            <footer className="pt-4 border-t-2 border-dashed border-border-strong/60 flex flex-wrap items-center justify-between gap-3 font-mono text-[11px]">
              <div className="flex items-center gap-2 text-ink-muted min-w-0">
                <span className="bg-ink text-canvas px-1.5 py-0.5 font-bold uppercase text-[10px] shrink-0">
                  DIR
                </span>
                <span className="truncate max-w-[260px] sm:max-w-md text-ink-secondary">
                  {harnessConfig.activeWorkspace}
                </span>
              </div>

              {onSelectTheme && (
                <div className="flex items-center gap-1.5" role="group" aria-label="Zine paper and ink theme">
                  <span className="text-[10px] uppercase tracking-wider text-ink-muted mr-1">
                    PRESS:
                  </span>
                  {THEMES.map((t) => {
                    const active = t.id === themeId;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => onSelectTheme(t.id)}
                        className={`px-2 py-0.5 border text-[10px] font-bold uppercase tracking-wider transition-colors cursor-pointer ${
                          active
                            ? 'border-accent bg-accent text-accent-ink'
                            : 'border-border-strong bg-canvas text-ink-secondary hover:border-accent hover:text-ink'
                        }`}
                      >
                        {t.name}
                      </button>
                    );
                  })}
                </div>
              )}
            </footer>
          </div>
        </div>
      </main>
    </div>
  );
}
