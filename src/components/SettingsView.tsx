import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Plus,
  Trash2,
  Terminal,
  Slash,
  Cpu,
  RefreshCw,
  RotateCcw,
  Square,
  Hammer,
  Loader2,
  Shield,
  Bot,
  UserCog,
  Bell,
  Wrench,
  ScrollText,
} from 'lucide-react';
import type {
  BackendBuildState,
  ComputeBackendId,
  DaemonConfig,
  DaemonLogEntry,
  HostEnvironmentInfo,
} from '../../shared/types';
import {
  compareAlphaNum,
  normalizeUniversalName,
  type AgentMode,
  type AgentProfile,
  type CustomSlashCommand,
  type HarnessConfig,
  type LifecycleHookConfig,
  type LifecycleHookEvent,
  type McpServerRuntime,
  type PermissionAction,
  type PermissionEffect,
  type PermissionRule,
  type PlanReviewPolicy,
  type TerminalPolicy,
} from '../../shared/harnessTypes';
import { THEMES, type ThemeId } from '../themes/theme';
import { YamlConfigView } from './YamlConfigView';
import { ToolingView } from './ToolingView';
import { LogsView } from './LogsView';
import { KineticSlashes } from './LlameroMark';
import { WebServerControlCard } from './WebServerControlCard';
import { PillSwitch } from './ui/PillSwitch';
import {
  getBrowserNotificationPermission,
  loadNotificationPrefs,
  requestBrowserNotificationPermission,
  saveNotificationPrefs,
  sendAttentionNotification,
  type NotificationPrefs,
} from '../utils/notifications';

export type SettingsTabId =
  | 'appearance'
  | 'tooling'
  | 'backend'
  | 'policies'
  | 'agents'
  | 'daemon'
  | 'logs';

interface SettingsViewProps {
  initialTab?: SettingsTabId;
  themeId: ThemeId;
  onSelectTheme: (id: ThemeId) => void;
  config: DaemonConfig;
  rawYaml: string;
  hostInfo: HostEnvironmentInfo;
  harnessConfig: HarnessConfig;
  mcpRuntimes: McpServerRuntime[];
  logs: DaemonLogEntry[];
  backendBuild?: BackendBuildState | null;
  onRefreshBackend?: () => Promise<void>;
  onRebuildBackend?: (backend: ComputeBackendId, sourceDir?: string) => Promise<void>;
  onCancelBackendBuild?: () => Promise<void>;
  onRestartApp?: () => Promise<void>;
  onSaveRawYaml: (yaml: string) => Promise<void>;
  onUpdateSettings: (patch: Partial<DaemonConfig>) => Promise<void>;
  onUpdateHarnessConfig: (patch: Partial<HarnessConfig>) => Promise<void>;
  onRescanExtensions: (silent?: boolean) => Promise<void>;
  onCreateCustomTool: (payload: {
    name: string;
    description: string;
    language: 'sh' | 'py' | 'js';
    code: string;
  }) => Promise<void>;
  onDeleteCustomTool: (filePath: string) => Promise<void>;
  onConnectMcp: (id: string) => Promise<void>;
  onDisconnectMcp: (id: string) => Promise<void>;
  onClearLogs: () => Promise<void>;
  onToast?: (text: string, kind?: 'info' | 'error') => void;
}

const PLAN_POLICIES: { id: PlanReviewPolicy; title: string; desc: string }[] = [
  {
    id: 'request_review',
    title: 'Request Review',
    desc: 'Pause after writing the Implementation Plan so you can review and approve before Build edits run.',
  },
  {
    id: 'agent_decides',
    title: 'Agent Decides',
    desc: 'Pause for review on multi-file changes; proceed automatically on small localized edits.',
  },
  {
    id: 'always_proceed',
    title: 'Always Proceed',
    desc: 'Move directly from planning into Build execution without pausing.',
  },
];

const TERMINAL_POLICIES: { id: TerminalPolicy; title: string; desc: string }[] = [
  {
    id: 'off',
    title: 'Off (Strict)',
    desc: 'Always ask before running any shell command unless explicitly allowed by a rule.',
  },
  {
    id: 'auto',
    title: 'Auto (Recommended)',
    desc: 'Allow read-only inspection and test commands automatically; ask before mutations.',
  },
  {
    id: 'turbo',
    title: 'Turbo',
    desc: 'Auto-approve non-denied shell commands and skip clarifying question popups for autonomous builds (deny rules still apply).',
  },
];

export function SettingsView({
  initialTab = 'appearance',
  themeId,
  onSelectTheme,
  config,
  rawYaml,
  hostInfo,
  harnessConfig,
  mcpRuntimes,
  logs,
  backendBuild,
  onRefreshBackend,
  onRebuildBackend,
  onCancelBackendBuild,
  onRestartApp,
  onSaveRawYaml,
  onUpdateSettings,
  onUpdateHarnessConfig,
  onRescanExtensions,
  onCreateCustomTool,
  onDeleteCustomTool,
  onConnectMcp,
  onDisconnectMcp,
  onClearLogs,
  onToast,
}: SettingsViewProps) {
  const [activeTab, setActiveTab] = useState<SettingsTabId>(initialTab);
  const [selectedBackend, setSelectedBackend] = useState<ComputeBackendId>(
    (backendBuild?.preferredBackend ||
      (backendBuild?.activeBackend && backendBuild.activeBackend !== 'unknown'
        ? backendBuild.activeBackend
        : 'vulkan')) as ComputeBackendId
  );
  const [customSourceDir, setCustomSourceDir] = useState('');
  const [restarting, setRestarting] = useState(false);
  const buildLogBottomRef = useRef<HTMLDivElement | null>(null);

  const rescanRef = useRef(onRescanExtensions);
  rescanRef.current = onRescanExtensions;

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    if (activeTab === 'backend' && onRefreshBackend) {
      void onRefreshBackend();
    }
    if (activeTab === 'tooling') {
      void rescanRef.current(true);
    }
  }, [activeTab, onRefreshBackend]);

  useEffect(() => {
    if (backendBuild?.targetBackend) {
      setSelectedBackend(backendBuild.targetBackend);
    } else if (backendBuild?.preferredBackend) {
      setSelectedBackend(backendBuild.preferredBackend);
    } else if (backendBuild?.activeBackend && backendBuild.activeBackend !== 'unknown') {
      setSelectedBackend(backendBuild.activeBackend);
    }
  }, [backendBuild?.targetBackend, backendBuild?.preferredBackend, backendBuild?.activeBackend]);

  useEffect(() => {
    buildLogBottomRef.current?.scrollIntoView({ behavior: 'auto' });
  }, [backendBuild?.logs?.length]);

  const modelAliases = useMemo(() => Object.keys(config.models), [config.models]);

  // Permission rule form state
  const [ruleAction, setRuleAction] = useState<PermissionAction>('shell');
  const [ruleResource, setRuleResource] = useState('');
  const [ruleEffect, setRuleEffect] = useState<PermissionEffect>('ask');

  // Lifecycle hook form state
  const [hookEvent, setHookEvent] = useState<LifecycleHookEvent>('PostToolUse');
  const [hookMatcher, setHookMatcher] = useState('*');
  const [hookCommand, setHookCommand] = useState('');
  const [hookDesc, setHookDesc] = useState('');

  // Desktop / browser push notification preferences
  const [notifPrefs, setNotifPrefs] = useState<NotificationPrefs>(() => loadNotificationPrefs());
  const [notifPerm, setNotifPerm] = useState(() => getBrowserNotificationPermission());

  // Custom sub-agent form state
  const [agentName, setAgentName] = useState('');
  const [agentDesc, setAgentDesc] = useState('');
  const [agentMode, setAgentMode] = useState<AgentMode>('build');
  const [agentModel, setAgentModel] = useState('');
  const [agentPrompt, setAgentPrompt] = useState('');

  // Custom slash command form state
  const [cmdName, setCmdName] = useState('');
  const [cmdDesc, setCmdDesc] = useState('');
  const [cmdTemplate, setCmdTemplate] = useState('');

  const [saving, setSaving] = useState(false);

  const handleAddRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ruleResource.trim()) return;
    const nextRule: PermissionRule = {
      id: `rule-${Date.now()}`,
      action: ruleAction,
      resource: ruleResource.trim(),
      effect: ruleEffect,
    };
    setSaving(true);
    try {
      await onUpdateHarnessConfig({
        permissions: [...harnessConfig.permissions, nextRule],
      });
      setRuleResource('');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteRule = async (id: string) => {
    await onUpdateHarnessConfig({
      permissions: harnessConfig.permissions.filter((r) => r.id !== id),
    });
  };

  const handleUpdateAgentModel = async (agentId: string, modelAlias: string) => {
    const nextAgents = harnessConfig.agents.map((a) =>
      a.id === agentId ? { ...a, modelAlias: modelAlias || null } : a
    );
    await onUpdateHarnessConfig({ agents: nextAgents });
  };

  const handleAddAgent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!agentName.trim()) return;
    const id =
      agentName
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9-_]+/g, '-')
        .replace(/^-|-$/g, '') || `agent-${Date.now()}`;
    const nextAgent: AgentProfile = {
      id,
      name: agentName.trim(),
      description: agentDesc.trim() || 'Custom local sub-agent',
      mode: agentMode,
      modelAlias: agentModel || null,
      systemPrompt:
        agentPrompt.trim() ||
        `You are ${agentName.trim()}, a focused local engineering sub-agent.`,
      builtIn: false,
      allowedActions: agentMode === 'plan' ? ['read', 'mcp'] : ['read', 'edit', 'shell', 'mcp'],
    };
    setSaving(true);
    try {
      await onUpdateHarnessConfig({
        agents: [...harnessConfig.agents, nextAgent],
      });
      setAgentName('');
      setAgentDesc('');
      setAgentPrompt('');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteAgent = async (id: string) => {
    await onUpdateHarnessConfig({
      agents: harnessConfig.agents.filter((a) => a.id !== id),
    });
  };

  const handleAddSlashCommand = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = normalizeUniversalName(cmdName, '');
    if (!clean || !cmdTemplate.trim()) return;
    const nextCmd: CustomSlashCommand = {
      id: `plugin-${clean}`,
      name: clean,
      description: cmdDesc.trim() || 'Custom slash command',
      promptTemplate: cmdTemplate.trim(),
    };
    setSaving(true);
    try {
      await onUpdateHarnessConfig({
        slashCommands: [...harnessConfig.slashCommands, nextCmd],
      });
      setCmdName('');
      setCmdDesc('');
      setCmdTemplate('');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteSlashCommand = async (id: string) => {
    await onUpdateHarnessConfig({
      slashCommands: harnessConfig.slashCommands.filter((c) => c.id !== id),
    });
  };

  const handleAddHook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hookCommand.trim()) return;
    const nextHook: LifecycleHookConfig = {
      id: `hook-${Date.now().toString(36)}`,
      event: hookEvent,
      matcher:
        hookEvent === 'PreToolUse' || hookEvent === 'PostToolUse'
          ? hookMatcher.trim() || '*'
          : undefined,
      command: hookCommand.trim(),
      description: hookDesc.trim() || undefined,
      enabled: true,
    };
    setSaving(true);
    try {
      await onUpdateHarnessConfig({
        hooks: [...(harnessConfig.hooks || []), nextHook],
      });
      setHookCommand('');
      setHookDesc('');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleHook = async (id: string, enabled: boolean) => {
    await onUpdateHarnessConfig({
      hooks: (harnessConfig.hooks || []).map((h) => (h.id === id ? { ...h, enabled } : h)),
    });
  };

  const handleDeleteHook = async (id: string) => {
    await onUpdateHarnessConfig({
      hooks: (harnessConfig.hooks || []).filter((h) => h.id !== id),
    });
  };

  const errorLogCount = useMemo(
    () => logs.filter((l) => l.level === 'error' || l.level === 'warn').length,
    [logs]
  );

  const TABS: { id: SettingsTabId; label: string }[] = [
    { id: 'appearance', label: 'Appearance' },
    { id: 'tooling', label: 'Tooling' },
    { id: 'backend', label: 'Compute Backend' },
    { id: 'policies', label: 'Policies & Rules' },
    { id: 'agents', label: 'Agents & Commands' },
    { id: 'daemon', label: 'Daemon & YAML' },
    {
      id: 'logs',
      label: errorLogCount > 0 ? `Logs (${errorLogCount} alerts)` : `Logs (${logs.length})`,
    },
  ];

  return (
    <div className="space-y-6">
      {/* Punk Zine Single-Row Tab Strip */}
      <div className="flex items-center gap-1.5 border-b-2 border-border-strong overflow-x-auto pb-0">
        {TABS.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`px-3.5 py-2 font-display text-xs uppercase tracking-[0.06em] transition-colors border-b-2 -mb-[2px] whitespace-nowrap shrink-0 cursor-pointer ${
                active
                  ? 'border-accent bg-ink text-canvas font-bold'
                  : 'border-transparent text-ink-muted hover:text-ink hover:bg-surface'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* 0a. COMPUTE BACKEND SWITCHER, REBUILDER & SELF-RESTART */}
      {activeTab === 'backend' && (
        <div className="space-y-6 max-w-4xl">
          <section className="kinetic-card rounded-sm border border-border-subtle bg-surface p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="kinetic-heading text-sm text-ink flex items-center gap-2">
                  <Cpu className="h-4 w-4 text-accent-secondary" />
                  <span>Active llama.cpp Compute Backend</span>
                  <KineticSlashes size="xs" />
                </h2>
                <p className="text-xs text-ink-muted mt-0.5">
                  Switch GPU/CPU compute backends (Vulkan, ROCm, CUDA, SYCL, Metal, CPU), rebuild llama-server locally, and restart RatKing automatically.
                </p>
              </div>
              <div className="flex items-center gap-2">
                {onRefreshBackend && (
                  <button
                    type="button"
                    onClick={() => void onRefreshBackend()}
                    className="inline-flex items-center gap-1.5 rounded-sm border border-border-strong bg-canvas px-3 py-1.5 text-xs font-medium text-ink-secondary hover:text-ink hover:border-accent transition-colors cursor-pointer"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Re-scan
                  </button>
                )}
                {onRestartApp && (
                  <button
                    type="button"
                    disabled={restarting || backendBuild?.status === 'running'}
                    onClick={async () => {
                      setRestarting(true);
                      try {
                        await onRestartApp();
                      } finally {
                        setRestarting(false);
                      }
                    }}
                    className={`kinetic-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold disabled:opacity-50 ${
                      backendBuild?.restartRequired
                        ? 'bg-accent text-accent-ink hover:bg-accent-hover'
                        : 'border border-border-strong bg-elevated text-ink hover:border-accent'
                    }`}
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    {restarting ? 'Restarting...' : 'Restart Application'}
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-border-subtle font-mono text-[11px]">
              <div>
                <div className="text-ink-muted">Detected Backend</div>
                <div className="text-ink font-semibold mt-0.5 uppercase">
                  {backendBuild?.activeBackend || 'unknown'}
                </div>
              </div>
              <div>
                <div className="text-ink-muted">llama-server Binary</div>
                <div className="text-ink mt-0.5 truncate" title={backendBuild?.llamaServerBin || config.llamaServerBin}>
                  {backendBuild?.llamaServerBin || config.llamaServerBin}
                </div>
              </div>
              <div>
                <div className="text-ink-muted">Detected Hardware</div>
                <div className="text-ink mt-0.5 truncate" title={backendBuild?.detectedGpus?.join(', ') || 'CPU'}>
                  {backendBuild?.detectedGpus && backendBuild.detectedGpus.length > 0
                    ? backendBuild.detectedGpus.join(' · ')
                    : 'CPU / No discrete GPU detected'}
                </div>
              </div>
            </div>

            {backendBuild?.restartRequired && (
              <div className="rounded-sm border border-status-ok/40 bg-status-ok/10 px-3 py-2 text-xs text-status-ok flex items-center justify-between gap-3">
                <span>
                  Rebuild succeeded for <strong>{backendBuild.activeBackend.toUpperCase()}</strong>. Restart the application to run cleanly with the new backend binary.
                </span>
              </div>
            )}
          </section>

          <section className="space-y-3">
            <h3 className="kinetic-heading text-xs text-ink flex items-center gap-1.5">
              <span>Select Target Backend</span>
              <KineticSlashes size="xs" />
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {(backendBuild?.toolchains || []).map((tc) => {
                const isSelected = selectedBackend === tc.id;
                const isActive = backendBuild?.activeBackend === tc.id;
                return (
                  <button
                    key={tc.id}
                    type="button"
                    onClick={() => setSelectedBackend(tc.id)}
                    className={`kinetic-card text-left rounded-sm border p-4 transition-colors ${
                      isSelected
                        ? 'border-accent bg-surface'
                        : 'border-border-subtle bg-surface/60 hover:bg-surface hover:border-accent'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="kinetic-heading text-xs text-ink">{tc.label}</span>
                      {isActive ? (
                        <span className="font-mono text-[10px] font-semibold text-status-ok uppercase">Active</span>
                      ) : isSelected ? (
                        <Check className="h-3.5 w-3.5 text-accent shrink-0" />
                      ) : null}
                    </div>
                    <p className="text-[11px] text-ink-muted mt-1 leading-relaxed">
                      {tc.description}
                    </p>
                    <div className="mt-2.5 pt-2 border-t border-border-subtle/70 flex items-center justify-between gap-2 font-mono text-[10px]">
                      <span className={tc.available ? 'text-status-ok' : 'text-status-warn'}>
                        {tc.available ? 'Toolchain ready' : 'Missing SDK'}
                      </span>
                      {tc.recommended && (
                        <span className="text-accent">Recommended</span>
                      )}
                    </div>
                    <div className="mt-1 font-mono text-[10px] text-ink-muted truncate" title={tc.detectedDetails}>
                      {tc.detectedDetails}
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          <section className="kinetic-card rounded-sm border border-border-subtle bg-surface p-4 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
              <div className="sm:col-span-8">
                <label className="block text-[11px] font-medium text-ink-secondary mb-1">
                  llama.cpp Source Directory (auto-cloned if missing)
                </label>
                <input
                  type="text"
                  value={customSourceDir}
                  onChange={(e) => setCustomSourceDir(e.target.value)}
                  placeholder={backendBuild?.llamaCppDir || '~/.llamero/llama.cpp'}
                  className="w-full rounded-sm border border-border-strong bg-canvas px-3 py-1.5 font-mono text-xs text-ink focus:border-accent focus:outline-none transition-colors"
                />
              </div>
              <div className="sm:col-span-4 flex items-center justify-end gap-2">
                {backendBuild?.status === 'running' ? (
                  <button
                    type="button"
                    onClick={() => void onCancelBackendBuild?.()}
                    className="w-full inline-flex items-center justify-center gap-1.5 rounded-sm border border-status-err/55 bg-status-err/10 px-3 py-1.5 text-xs font-medium text-status-err hover:bg-status-err hover:text-white transition-colors cursor-pointer"
                  >
                    <Square className="h-3.5 w-3.5" />
                    Cancel Build
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void onRebuildBackend?.(selectedBackend, customSourceDir || undefined)}
                    className="kinetic-btn w-full inline-flex items-center justify-center gap-1.5 bg-accent px-3.5 py-1.5 text-xs font-semibold text-accent-ink hover:bg-accent-hover cursor-pointer"
                  >
                    <Hammer className="h-3.5 w-3.5" />
                    Rebuild for {selectedBackend.toUpperCase()}
                  </button>
                )}
              </div>
            </div>

            {backendBuild?.error && (
              <div className="rounded-sm border border-status-err/40 bg-status-err/10 px-3 py-2 text-xs text-status-err">
                {backendBuild.error}
              </div>
            )}

            {(backendBuild?.logs?.length || 0) > 0 && (
              <div className="rounded-sm border border-border-subtle bg-code-bg p-3 font-mono text-[11px] text-ink max-h-72 overflow-y-auto space-y-0.5">
                <div className="flex items-center justify-between pb-1.5 mb-1.5 border-b border-border-subtle text-[10px] text-ink-muted">
                  <span className="flex items-center gap-1.5">
                    {backendBuild?.status === 'running' && (
                      <Loader2 className="h-3 w-3 animate-spin text-accent" />
                    )}
                    Build Output ({backendBuild?.targetBackend?.toUpperCase() || selectedBackend.toUpperCase()})
                  </span>
                  <span>{backendBuild?.status}</span>
                </div>
                {backendBuild?.logs.map((line, i) => (
                  <div key={i} className="whitespace-pre-wrap break-all leading-relaxed">
                    {line}
                  </div>
                ))}
                <div ref={buildLogBottomRef} />
              </div>
            )}
          </section>
        </div>
      )}

      {/* 1. APPEARANCE & THEMES */}
      {activeTab === 'appearance' && (
        <div className="space-y-6 max-w-3xl">
          <section className="space-y-3">
            <div>
              <h2 className="kinetic-heading text-sm text-ink flex items-center gap-2">
                <span>Color Theme</span>
                <KineticSlashes size="xs" />
              </h2>
              <p className="text-xs text-ink-muted mt-0.5">
                All themes and fonts are bundled locally for 100% offline desktop use.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-5 pt-1">
              {THEMES.map((t, idx) => {
                const active = themeId === t.id;
                const tiltClass = idx === 1 ? 'zine-tilt-pos' : 'zine-tilt-neg';
                const tapeClass =
                  idx === 0
                    ? '-top-2.5 left-6 -rotate-6'
                    : idx === 1
                      ? '-top-2.5 right-6 rotate-4'
                      : '-top-2.5 left-1/2 -translate-x-1/2 -rotate-2';
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => onSelectTheme(t.id)}
                    className={`kinetic-card ${tiltClass} text-left border-2 p-4 hover:border-accent cursor-pointer ${
                      active
                        ? 'border-accent bg-surface'
                        : 'border-border-strong bg-surface/85 hover:bg-surface'
                    }`}
                  >
                    <span aria-hidden="true" className={`zine-tape ${tapeClass}`} />
                    <div className="flex items-center justify-between gap-2">
                      <span className="kinetic-heading text-base text-ink">
                        {t.name}
                      </span>
                      <div className="flex items-center gap-1 -skew-x-12">
                        {t.swatches.map((color, sIdx) => (
                          <span
                            key={sIdx}
                            className="h-3.5 w-2.5 border border-border-strong"
                            style={{ backgroundColor: color }}
                          />
                        ))}
                      </div>
                    </div>
                    <p className="mt-2 font-mono text-[11px] text-ink-secondary leading-relaxed">
                      {t.tagline}
                    </p>
                    <div className="mt-3 pt-2.5 border-t-2 border-dashed border-border-strong/50 flex items-center justify-between text-[11px] font-mono text-ink-muted">
                      <span className="uppercase">{t.mode === 'dark' ? 'Dark Press' : 'Newsprint'}</span>
                      {active && (
                        <span className="inline-flex items-center gap-1 text-accent font-bold uppercase">
                          <Check className="h-3.5 w-3.5" />
                          Active
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          <section className="kinetic-card rounded-sm border border-border-subtle bg-surface p-4 space-y-2 text-xs">
            <div className="kinetic-heading text-xs text-ink flex items-center gap-1.5">
              <span>Runtime Environment</span>
              <KineticSlashes size="xs" />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1 font-mono text-[11px]">
              <div>
                <div className="text-ink-muted">llama-server</div>
                <div className="text-ink mt-0.5 truncate">
                  {hostInfo.llamaServerFound ? hostInfo.llamaServerPath : 'Not detected (Harness mode)'}
                </div>
              </div>
              <div>
                <div className="text-ink-muted">Models directory</div>
                <div className="text-ink mt-0.5 truncate">{config.modelsDir}</div>
              </div>
              <div>
                <div className="text-ink-muted">Active workspace</div>
                <div className="text-ink mt-0.5 truncate">{harnessConfig.activeWorkspace}</div>
              </div>
            </div>
          </section>
        </div>
      )}

      {/* 2. POLICIES & PERMISSION RULES */}
      {activeTab === 'policies' && (
        <div className="space-y-8 max-w-4xl">
          <section className="space-y-2.5">
            <h2 className="kinetic-heading text-sm text-ink flex items-center gap-2">
              <span>Plan Review Policy</span>
              <KineticSlashes size="xs" />
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {PLAN_POLICIES.map((p) => {
                const selected = harnessConfig.planReviewPolicy === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => void onUpdateHarnessConfig({ planReviewPolicy: p.id })}
                    className={`kinetic-card text-left rounded-sm border p-4 hover:border-accent ${
                      selected
                        ? 'border-border-strong bg-surface'
                        : 'border-border-subtle bg-surface/60 hover:bg-surface'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs font-semibold text-ink">
                      <span>{p.title}</span>
                      {selected && <Check className="h-3.5 w-3.5 text-accent shrink-0" />}
                    </div>
                    <p className="text-[11px] text-ink-muted mt-1 leading-relaxed">{p.desc}</p>
                  </button>
                );
              })}
            </div>
          </section>

          <section className="space-y-2.5">
            <h2 className="kinetic-heading text-sm text-ink flex items-center gap-2">
              <Terminal className="h-3.5 w-3.5 text-accent-secondary" />
              <span>Terminal Execution Policy</span>
              <KineticSlashes size="xs" />
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {TERMINAL_POLICIES.map((p) => {
                const selected = harnessConfig.terminalPolicy === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => void onUpdateHarnessConfig({ terminalPolicy: p.id })}
                    className={`kinetic-card text-left rounded-sm border p-4 hover:border-accent ${
                      selected
                        ? 'border-border-strong bg-surface'
                        : 'border-border-subtle bg-surface/60 hover:bg-surface'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs font-semibold text-ink">
                      <span>{p.title}</span>
                      {selected && <Check className="h-3.5 w-3.5 text-accent shrink-0" />}
                    </div>
                    <p className="text-[11px] text-ink-muted mt-1 leading-relaxed">{p.desc}</p>
                  </button>
                );
              })}
            </div>
          </section>

          <section className="space-y-3">
            <h2 className="kinetic-heading text-sm text-ink flex items-center gap-2">
              <span>Agent Loop &amp; Streaming</span>
              <KineticSlashes size="xs" />
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {/* Stream Model Thoughts toggle (On by default so reasoning models show live output) */}
              <div className="kinetic-card rounded-sm border border-border-subtle bg-surface p-4 flex items-start justify-between gap-4">
                <div className="space-y-1">
                  <div className="kinetic-heading text-xs text-ink">Stream Model Thoughts</div>
                  <p className="text-[11px] text-ink-muted leading-relaxed">
                    On by default so reasoning models (Qwen3, DeepSeek-R1, QwQ, gpt-oss) stream live thoughts while thinking. Turn off to hide thoughts and show only a compact progress status.
                  </p>
                </div>
                <div className="shrink-0 pt-0.5">
                  <PillSwitch
                    variant="inline"
                    checked={harnessConfig.showReasoningStream !== false}
                    ariaLabel="Stream Model Thoughts"
                    onChange={(next) =>
                      void onUpdateHarnessConfig({
                        showReasoningStream: next,
                      })
                    }
                  />
                </div>
              </div>

              {/* Unlimited Tool & Skill Execution */}
              <div className="kinetic-card rounded-sm border border-border-subtle bg-surface p-4 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="kinetic-heading text-xs text-ink">Tool &amp; Skill Call Limit</div>
                  <span className="font-mono text-[11px] font-medium text-status-ok">Unlimited</span>
                </div>
                <p className="text-[11px] text-ink-muted leading-relaxed">
                  Agents can chain as many workspace tools, skills, and MCP server calls as required without artificial step caps. Use the Stop button in Workspace whenever you want to interrupt, unload, or switch models mid-session.
                </p>
              </div>
            </div>
          </section>

          <section className="space-y-3">
            <h2 className="kinetic-heading text-sm text-ink flex items-center gap-2">
              <Bell className="h-3.5 w-3.5 text-accent" />
              <span>Desktop &amp; Push Notifications</span>
              <KineticSlashes size="xs" />
            </h2>
            <div className="kinetic-card rounded-sm border border-border-subtle bg-surface p-4 space-y-3.5">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-1 max-w-xl">
                  <div className="kinetic-heading text-xs text-ink">
                    Alert When Agent Needs Attention
                  </div>
                  <p className="text-[11px] text-ink-muted leading-relaxed">
                    Pop up native OS notifications (or browser push alerts) whenever an agent requests tool approval (Approve / Deny), asks a clarifying question, finishes a plan for review, encounters an error, or completes a turn in the background. Clicking a notification brings RatKing straight to Swarm Workspace.
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span
                    className={`font-mono text-[10px] px-2 py-0.5 rounded-sm border ${
                      notifPerm === 'desktop' || notifPerm === 'granted'
                        ? 'border-status-ok/40 bg-status-ok/10 text-status-ok'
                        : notifPerm === 'denied'
                          ? 'border-status-err/40 bg-status-err/10 text-status-err'
                          : 'border-border-strong bg-canvas text-ink-muted'
                    }`}
                  >
                    {notifPerm === 'desktop'
                      ? 'Native Desktop OS'
                      : notifPerm === 'granted'
                        ? 'Browser Push Allowed'
                        : notifPerm === 'denied'
                          ? 'Blocked in Browser'
                          : notifPerm === 'default'
                            ? 'Permission Needed'
                            : 'Unsupported'}
                  </span>
                  <PillSwitch
                    variant="inline"
                    checked={notifPrefs.enabled}
                    ariaLabel="Enable Attention Notifications"
                    onChange={(next) => setNotifPrefs(saveNotificationPrefs({ enabled: next }))}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-border-subtle">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs text-ink-secondary">Play OS notification sound</span>
                  <PillSwitch
                    variant="inline"
                    checked={notifPrefs.sound}
                    ariaLabel="Play OS notification sound"
                    onChange={(next) => setNotifPrefs(saveNotificationPrefs({ sound: next }))}
                  />
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs text-ink-secondary">Notify on background turn complete</span>
                  <PillSwitch
                    variant="inline"
                    checked={notifPrefs.notifyOnTurnComplete}
                    ariaLabel="Notify on background turn complete"
                    onChange={(next) =>
                      setNotifPrefs(saveNotificationPrefs({ notifyOnTurnComplete: next }))
                    }
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                {notifPerm === 'default' && (
                  <button
                    type="button"
                    onClick={async () => {
                      const nextPerm = await requestBrowserNotificationPermission();
                      setNotifPerm(nextPerm);
                      onToast?.(
                        nextPerm === 'granted'
                          ? 'Browser push notifications enabled'
                          : `Browser notification permission: ${nextPerm}`,
                        nextPerm === 'granted' ? 'info' : 'error'
                      );
                    }}
                    className="kinetic-btn bg-accent px-3 py-1.5 text-xs font-semibold text-accent-ink hover:bg-accent-hover cursor-pointer"
                  >
                    Enable Browser Push
                  </button>
                )}
                <button
                  type="button"
                  onClick={async () => {
                    if (notifPerm === 'default') {
                      const granted = await requestBrowserNotificationPermission();
                      setNotifPerm(granted);
                    }
                    const sent = await sendAttentionNotification({
                      title: 'RatKing · Approval Needed (Test)',
                      body: 'SHELL: npm test — Click to focus RatKing Swarm Workspace.',
                      urgency: 'critical',
                    });
                    onToast?.(
                      sent
                        ? 'Sent test desktop notification'
                        : 'Notification blocked or disabled — check toggle / browser permission',
                      sent ? 'info' : 'error'
                    );
                  }}
                  className="rounded-sm border border-border-strong bg-canvas px-3 py-1.5 font-mono text-xs text-ink hover:border-accent hover:text-accent transition-colors cursor-pointer"
                >
                  Send Test Notification
                </button>
              </div>
            </div>
          </section>

          <section className="space-y-3">
            <div>
              <h2 className="kinetic-heading text-sm text-ink flex items-center gap-2">
                <span>Permission Rules</span>
                <KineticSlashes size="xs" />
              </h2>
              <p className="text-xs text-ink-muted mt-0.5">
                Evaluated top-to-bottom (last matching rule wins). Secret files like{' '}
                <code className="font-mono">*.env*</code> are denied by default.
              </p>
            </div>

            <div className="space-y-2">
              {harnessConfig.permissions.map((rule) => (
                <div
                  key={rule.id}
                  className="kinetic-card rounded-sm border border-border-subtle bg-surface px-4 py-2.5 flex items-center justify-between gap-3 text-xs overflow-hidden"
                >
                  <div className="flex items-center gap-3 min-w-0 font-mono">
                    <Shield className="h-3.5 w-3.5 text-accent-secondary shrink-0" />
                    <span className="text-ink-muted w-12 shrink-0">{rule.action}</span>
                    <span className="text-ink truncate">{rule.resource}</span>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <span
                      className={`font-mono text-[11px] font-medium ${
                        rule.effect === 'allow'
                          ? 'text-status-ok'
                          : rule.effect === 'deny'
                            ? 'text-status-err'
                            : 'text-status-warn'
                      }`}
                    >
                      {rule.effect}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleDeleteRule(rule.id)}
                      className="p-1 rounded-sm border border-transparent text-ink-muted hover:text-status-err hover:border-status-err hover:bg-elevated transition-colors cursor-pointer"
                      title="Delete rule"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <form
              onSubmit={handleAddRule}
              className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end"
            >
              <div className="sm:col-span-3">
                <label className="block text-[11px] text-ink-muted mb-1">Action</label>
                <select
                  value={ruleAction}
                  onChange={(e) => setRuleAction(e.target.value as PermissionAction)}
                  className="w-full rounded-sm border border-border-strong bg-canvas px-2.5 py-1.5 text-xs text-ink focus:border-accent focus:outline-none transition-colors"
                >
                  <option value="read">read</option>
                  <option value="edit">edit</option>
                  <option value="shell">shell</option>
                  <option value="mcp">mcp</option>
                </select>
              </div>
              <div className="sm:col-span-5">
                <label className="block text-[11px] text-ink-muted mb-1">Pattern (glob)</label>
                <input
                  type="text"
                  value={ruleResource}
                  onChange={(e) => setRuleResource(e.target.value)}
                  placeholder="e.g. npm test* or src/**"
                  className="w-full rounded-sm border border-border-strong bg-canvas px-2.5 py-1.5 font-mono text-xs text-ink focus:border-accent focus:outline-none transition-colors"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[11px] text-ink-muted mb-1">Effect</label>
                <select
                  value={ruleEffect}
                  onChange={(e) => setRuleEffect(e.target.value as PermissionEffect)}
                  className="w-full rounded-sm border border-border-strong bg-canvas px-2.5 py-1.5 text-xs text-ink focus:border-accent focus:outline-none transition-colors"
                >
                  <option value="allow">allow</option>
                  <option value="ask">ask</option>
                  <option value="deny">deny</option>
                </select>
              </div>
              <div className="sm:col-span-2">
                <button
                  type="submit"
                  disabled={saving || !ruleResource.trim()}
                  className="kinetic-btn w-full bg-accent px-3 py-1.5 text-xs font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-45 whitespace-nowrap cursor-pointer"
                >
                  Add Rule
                </button>
              </div>
            </form>
          </section>

          <section className="space-y-3">
            <div>
              <h2 className="kinetic-heading text-sm text-ink flex items-center gap-2">
                <span>Lifecycle Hooks</span>
                <KineticSlashes size="xs" />
              </h2>
              <p className="text-xs text-ink-muted mt-0.5">
                Deterministic shell commands persisted in <code className="font-mono">llamero.jsonc</code>.{' '}
                <code className="font-mono">PreToolUse</code> hooks that exit with code{' '}
                <code className="font-mono">2</code> block the tool call and return stdout/stderr to the model.
                Receives <code className="font-mono">LLAMERO_HOOK_EVENT</code>,{' '}
                <code className="font-mono">LLAMERO_HOOK_TOOL</code>,{' '}
                <code className="font-mono">LLAMERO_HOOK_ARGS</code>, and{' '}
                <code className="font-mono">LLAMERO_HOOK_WORKSPACE</code>.
              </p>
            </div>

            <div className="space-y-2">
              {(harnessConfig.hooks || []).length === 0 ? (
                <div className="rounded-sm border border-dashed border-border-subtle bg-surface/50 px-4 py-3 text-xs text-ink-muted">
                  No lifecycle hooks configured yet. Add a hook below to run formatters, linters, or safety checks automatically.
                </div>
              ) : (
                (harnessConfig.hooks || []).map((hook) => (
                  <div
                    key={hook.id}
                    className="kinetic-card rounded-sm border border-border-subtle bg-surface px-4 py-2.5 flex items-center justify-between gap-3 text-xs overflow-hidden"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2 font-mono flex-wrap">
                        <Terminal className="h-3.5 w-3.5 text-accent shrink-0" />
                        <span className="rounded bg-elevated px-1.5 py-0.5 text-[10px] font-semibold text-accent-secondary">
                          {hook.event}
                        </span>
                        {hook.matcher && (
                          <span className="text-[11px] text-ink-muted">match: {hook.matcher}</span>
                        )}
                        {hook.description && (
                          <span className="font-sans text-[11px] text-ink-secondary truncate">
                            — {hook.description}
                          </span>
                        )}
                      </div>
                      <div className="font-mono text-[11px] text-ink truncate pl-5">
                        {hook.command}
                      </div>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <PillSwitch
                        variant="inline"
                        checked={hook.enabled}
                        ariaLabel={`Toggle hook ${hook.id}`}
                        onChange={(next) => void handleToggleHook(hook.id, next)}
                      />
                      <button
                        type="button"
                        onClick={() => void handleDeleteHook(hook.id)}
                        className="p-1 rounded-sm border border-transparent text-ink-muted hover:text-status-err hover:border-status-err hover:bg-elevated transition-colors cursor-pointer"
                        title="Delete hook"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>

            <form
              onSubmit={handleAddHook}
              className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end"
            >
              <div className="sm:col-span-3">
                <label className="block text-[11px] text-ink-muted mb-1">Event</label>
                <select
                  value={hookEvent}
                  onChange={(e) => setHookEvent(e.target.value as LifecycleHookEvent)}
                  className="w-full rounded-sm border border-border-strong bg-canvas px-2.5 py-1.5 text-xs text-ink focus:border-accent focus:outline-none transition-colors"
                >
                  <option value="PreToolUse">PreToolUse</option>
                  <option value="PostToolUse">PostToolUse</option>
                  <option value="SessionStart">SessionStart</option>
                  <option value="TurnComplete">TurnComplete</option>
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[11px] text-ink-muted mb-1">Tool Matcher</label>
                <input
                  type="text"
                  value={hookMatcher}
                  disabled={hookEvent !== 'PreToolUse' && hookEvent !== 'PostToolUse'}
                  onChange={(e) => setHookMatcher(e.target.value)}
                  placeholder="e.g. write_file"
                  className="w-full rounded-sm border border-border-strong bg-canvas px-2.5 py-1.5 font-mono text-xs text-ink focus:border-accent focus:outline-none transition-colors disabled:opacity-45"
                />
              </div>
              <div className="sm:col-span-5">
                <label className="block text-[11px] text-ink-muted mb-1">Shell Command</label>
                <input
                  type="text"
                  value={hookCommand}
                  onChange={(e) => setHookCommand(e.target.value)}
                  placeholder="e.g. npx prettier --write ."
                  className="w-full rounded-sm border border-border-strong bg-canvas px-2.5 py-1.5 font-mono text-xs text-ink focus:border-accent focus:outline-none transition-colors"
                />
              </div>
              <div className="sm:col-span-2">
                <button
                  type="submit"
                  disabled={saving || !hookCommand.trim()}
                  className="kinetic-btn w-full bg-accent px-3 py-1.5 text-xs font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-45 whitespace-nowrap cursor-pointer"
                >
                  Add Hook
                </button>
              </div>
              <div className="sm:col-span-12">
                <input
                  type="text"
                  value={hookDesc}
                  onChange={(e) => setHookDesc(e.target.value)}
                  placeholder="Optional description (e.g. Block writes to production configs)"
                  className="w-full rounded-sm border border-border-strong bg-canvas px-2.5 py-1.5 text-xs text-ink focus:border-accent focus:outline-none transition-colors"
                />
              </div>
            </form>
          </section>
        </div>
      )}

      {/* 4. AGENTS & CUSTOM SLASH COMMANDS */}
      {activeTab === 'agents' && (
        <div className="space-y-8 max-w-4xl">
          <section className="space-y-3">
            <div>
              <h2 className="kinetic-heading text-sm text-ink flex items-center gap-2">
                <span>Agents &amp; Model Routing</span>
                <KineticSlashes size="xs" />
              </h2>
              <p className="text-xs text-ink-muted mt-0.5">
                Assign a specific local model preset to any built-in or custom sub-agent.
              </p>
            </div>

            <div className="space-y-2">
              {harnessConfig.agents.map((agent) => {
                const isCore = agent.id === 'build' || agent.id === 'plan';
                return (
                  <div
                    key={agent.id}
                    className="kinetic-card rounded-sm border border-border-subtle bg-surface px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 overflow-hidden"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-xs">
                        {isCore ? (
                          <Bot className="h-3.5 w-3.5 text-accent-secondary shrink-0" />
                        ) : (
                          <UserCog className="h-3.5 w-3.5 text-accent-secondary shrink-0" />
                        )}
                        <span className="font-semibold text-ink">{agent.name}</span>
                        <span aria-hidden="true" className="text-border-strong">·</span>
                        <span className="font-mono text-ink-muted">{agent.mode}</span>
                        {agent.builtIn && (
                          <>
                            <span aria-hidden="true" className="text-border-strong">·</span>
                            <span className="text-[11px] text-ink-muted">built-in</span>
                          </>
                        )}
                      </div>
                      <p className="text-xs text-ink-muted mt-0.5 pl-5.5">{agent.description}</p>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <select
                        value={agent.modelAlias || ''}
                        onChange={(e) => void handleUpdateAgentModel(agent.id, e.target.value)}
                        className="rounded-sm border border-border-strong bg-canvas px-2.5 py-1.5 font-mono text-xs text-ink focus:border-accent focus:outline-none transition-colors"
                      >
                        <option value="">Use active model</option>
                        {modelAliases.map((m) => (
                          <option key={m} value={m}>
                            {m}
                          </option>
                        ))}
                      </select>
                      {!agent.builtIn && (
                        <button
                          type="button"
                          onClick={() => void handleDeleteAgent(agent.id)}
                          className="p-1.5 rounded-sm border border-transparent text-ink-muted hover:text-status-err hover:border-status-err hover:bg-elevated transition-colors cursor-pointer"
                          title="Delete sub-agent"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <form
              onSubmit={handleAddAgent}
              className="kinetic-card rounded-sm border border-border-subtle bg-surface p-4 space-y-3"
            >
              <h3 className="kinetic-heading text-xs text-ink flex items-center gap-1.5">
                <span>Create Custom Sub-Agent</span>
                <KineticSlashes size="xs" />
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <input
                  type="text"
                  value={agentName}
                  onChange={(e) => setAgentName(e.target.value)}
                  placeholder="Agent name (e.g. Security Auditor)"
                  className="rounded-sm border border-border-strong bg-canvas px-3 py-1.5 text-xs text-ink focus:border-accent focus:outline-none transition-colors"
                />
                <select
                  value={agentMode}
                  onChange={(e) => setAgentMode(e.target.value as AgentMode)}
                  className="rounded-sm border border-border-strong bg-canvas px-2.5 py-1.5 text-xs text-ink focus:border-accent focus:outline-none transition-colors"
                >
                  <option value="plan">Mode: plan (read-only)</option>
                  <option value="build">Mode: build (full tools)</option>
                </select>
                <select
                  value={agentModel}
                  onChange={(e) => setAgentModel(e.target.value)}
                  className="rounded-sm border border-border-strong bg-canvas px-2.5 py-1.5 font-mono text-xs text-ink focus:border-accent focus:outline-none transition-colors"
                >
                  <option value="">Default active model</option>
                  {modelAliases.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>
              <input
                type="text"
                value={agentDesc}
                onChange={(e) => setAgentDesc(e.target.value)}
                placeholder="Short description..."
                className="w-full rounded-sm border border-border-strong bg-canvas px-3 py-1.5 text-xs text-ink focus:border-accent focus:outline-none transition-colors"
              />
              <textarea
                rows={2}
                value={agentPrompt}
                onChange={(e) => setAgentPrompt(e.target.value)}
                placeholder="System prompt instructions for this sub-agent..."
                className="w-full rounded-sm border border-border-strong bg-canvas px-3 py-1.5 text-xs text-ink focus:border-accent focus:outline-none resize-none transition-colors"
              />
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={saving || !agentName.trim()}
                  className="kinetic-btn inline-flex items-center gap-1.5 bg-accent px-3.5 py-1.5 text-xs font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-45 whitespace-nowrap cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add Sub-Agent
                </button>
              </div>
            </form>
          </section>

          <section className="space-y-3">
            <h2 className="kinetic-heading text-sm text-ink flex items-center gap-2">
              <Slash className="h-3.5 w-3.5 text-accent-secondary" />
              <span>Custom Slash Commands</span>
              <KineticSlashes size="xs" />
            </h2>

            {harnessConfig.slashCommands.length > 0 && (
              <div className="space-y-2">
                {[...harnessConfig.slashCommands]
                  .sort((a, b) => compareAlphaNum(a.name, b.name))
                  .map((cmd) => (
                  <div
                    key={cmd.id}
                    className="kinetic-card rounded-sm border border-border-subtle bg-surface px-4 py-2.5 flex items-center justify-between gap-3 text-xs overflow-hidden"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <Slash className="h-3.5 w-3.5 text-accent-secondary shrink-0" />
                      <span className="font-mono font-semibold text-ink shrink-0">/{cmd.name}</span>
                      <span aria-hidden="true" className="text-border-strong">·</span>
                      <span className="text-ink-muted truncate">{cmd.description}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDeleteSlashCommand(cmd.id)}
                      className="p-1 rounded-sm border border-transparent text-ink-muted hover:text-status-err hover:border-status-err hover:bg-elevated transition-colors shrink-0 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <form
              onSubmit={handleAddSlashCommand}
              className="kinetic-card rounded-sm border border-border-subtle bg-surface p-4 space-y-2.5"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input
                  type="text"
                  value={cmdName}
                  onChange={(e) => setCmdName(e.target.value)}
                  placeholder="Command name (e.g. test-fix)"
                  className="rounded-sm border border-border-strong bg-canvas px-3 py-1.5 font-mono text-xs text-ink focus:border-accent focus:outline-none transition-colors"
                />
                <input
                  type="text"
                  value={cmdDesc}
                  onChange={(e) => setCmdDesc(e.target.value)}
                  placeholder="Short description"
                  className="rounded-sm border border-border-strong bg-canvas px-3 py-1.5 text-xs text-ink focus:border-accent focus:outline-none transition-colors"
                />
              </div>
              <textarea
                rows={2}
                value={cmdTemplate}
                onChange={(e) => setCmdTemplate(e.target.value)}
                placeholder="Prompt template sent when user runs /name..."
                className="w-full rounded-sm border border-border-strong bg-canvas px-3 py-1.5 text-xs text-ink focus:border-accent focus:outline-none resize-none transition-colors"
              />
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={saving || !cmdName.trim() || !cmdTemplate.trim()}
                  className="kinetic-btn inline-flex items-center gap-1.5 bg-accent px-3.5 py-1.5 text-xs font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-45 whitespace-nowrap cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Save Command
                </button>
              </div>
            </form>
          </section>
        </div>
      )}

      {/* 5. DAEMON & YAML */}
      {activeTab === 'daemon' && (
        <div className="space-y-5">
          <WebServerControlCard onToast={onToast} />
          <YamlConfigView
            config={config}
            rawYaml={rawYaml}
            hostInfo={hostInfo}
            onSaveRawYaml={onSaveRawYaml}
            onUpdateSettings={onUpdateSettings}
          />
        </div>
      )}

      {/* 6. TOOLING (MCP SERVERS, TOOLS, PLUGINS & PERSONAS) */}
      {activeTab === 'tooling' && (
        <div className="space-y-4">
          <div>
            <h2 className="kinetic-heading text-sm text-ink flex items-center gap-2">
              <Wrench className="h-3.5 w-3.5 text-accent" />
              <span>Tooling, MCP Servers &amp; Extensions</span>
              <KineticSlashes size="xs" />
            </h2>
            <p className="text-xs text-ink-muted mt-0.5">
              Manage local MCP servers, built-in and custom script tools, slash plugins, and agent personas.
            </p>
          </div>
          <ToolingView
            harnessConfig={harnessConfig}
            mcpRuntimes={mcpRuntimes}
            modelAliases={modelAliases}
            onUpdateHarnessConfig={onUpdateHarnessConfig}
            onRescanExtensions={() => onRescanExtensions(false)}
            onCreateCustomTool={onCreateCustomTool}
            onDeleteCustomTool={onDeleteCustomTool}
            onConnectMcp={onConnectMcp}
            onDisconnectMcp={onDisconnectMcp}
            onOpenSettingsTab={(tab) => setActiveTab(tab)}
            onToast={onToast}
          />
        </div>
      )}

      {/* 7. LIVE RUNTIME & DAEMON LOGS */}
      {activeTab === 'logs' && (
        <div className="space-y-4">
          <div>
            <h2 className="kinetic-heading text-sm text-ink flex items-center gap-2">
              <ScrollText className="h-3.5 w-3.5 text-accent" />
              <span>Runtime &amp; Daemon Logs</span>
              <KineticSlashes size="xs" />
            </h2>
            <p className="text-xs text-ink-muted mt-0.5">
              Live llama-server stdout, model swaps, slot queues, and daemon diagnostics.
            </p>
          </div>
          <LogsView logs={logs} onClearLogs={onClearLogs} />
        </div>
      )}
    </div>
  );
}
