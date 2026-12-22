import React, { useMemo, useState } from 'react';
import {
  X,
  Plug,
  Shield,
  Bot,
  Palette,
  Plus,
  Trash2,
  Power,
  PowerOff,
  Check,
  Terminal,
  Slash,
  UserCog,
} from 'lucide-react';
import type { DaemonConfig } from '../../../shared/types';
import {
  compareAlphaNum,
  normalizeUniversalName,
  type AgentProfile,
  type CustomSlashCommand,
  type HarnessConfig,
  type McpServerConfig,
  type McpServerRuntime,
  type PermissionAction,
  type PermissionEffect,
  type PermissionRule,
  type PlanReviewPolicy,
  type TerminalPolicy,
} from '../../../shared/harnessTypes';
import { THEMES, type ThemeId } from '../../themes/theme';
import { KineticSlashes } from '../LlameroMark';

export type HarnessDrawerTab = 'mcp' | 'policies' | 'agents' | 'themes';

interface HarnessDrawersProps {
  openTab: HarnessDrawerTab | null;
  onSelectTab: (tab: HarnessDrawerTab) => void;
  onClose: () => void;
  daemonConfig: DaemonConfig;
  harnessConfig: HarnessConfig;
  mcpRuntimes: McpServerRuntime[];
  themeId: ThemeId;
  onSelectTheme: (id: ThemeId) => void;
  onUpdateHarnessConfig: (patch: Partial<HarnessConfig>) => Promise<void>;
  onConnectMcp: (id: string) => Promise<void>;
  onDisconnectMcp: (id: string) => Promise<void>;
}

const PLAN_POLICIES: { id: PlanReviewPolicy; title: string; desc: string }[] = [
  {
    id: 'request_review',
    title: 'Request Review',
    desc: 'Pause after writing the Implementation Plan so you can add inline comments and click Approve & Build.',
  },
  {
    id: 'agent_decides',
    title: 'Agent Decides',
    desc: 'Pause for plan review on multi-file changes; proceed automatically on small, localized tasks.',
  },
  {
    id: 'always_proceed',
    title: 'Always Proceed',
    desc: 'Stream straight from planning into Build execution without pausing for manual plan approval.',
  },
];

const TERMINAL_POLICIES: { id: TerminalPolicy; title: string; desc: string }[] = [
  {
    id: 'off',
    title: 'Off (Strict)',
    desc: 'Always prompt for approval before running any shell command except explicitly allowed rules.',
  },
  {
    id: 'auto',
    title: 'Auto (Recommended)',
    desc: 'Allow read-only inspection commands (git status/diff, ls, rg) automatically; ask before mutations.',
  },
  {
    id: 'turbo',
    title: 'Turbo',
    desc: 'Auto-approve non-denied shell commands and skip clarifying question popups for autonomous builds (deny rules still enforced).',
  },
];

export function HarnessDrawers({
  openTab,
  onSelectTab,
  onClose,
  daemonConfig,
  harnessConfig,
  mcpRuntimes,
  themeId,
  onSelectTheme,
  onUpdateHarnessConfig,
  onConnectMcp,
  onDisconnectMcp,
}: HarnessDrawersProps) {
  const modelAliases = useMemo(() => Object.keys(daemonConfig.models), [daemonConfig.models]);

  // MCP Form state
  const [mcpName, setMcpName] = useState('');
  const [mcpType, setMcpType] = useState<'stdio' | 'http'>('stdio');
  const [mcpCommand, setMcpCommand] = useState('npx');
  const [mcpArgs, setMcpArgs] = useState('-y @modelcontextprotocol/server-filesystem .');
  const [mcpUrl, setMcpUrl] = useState('http://127.0.0.1:8787/mcp');
  const [mcpBusyId, setMcpBusyId] = useState<string | null>(null);

  // Permission rule form state
  const [ruleAction, setRuleAction] = useState<PermissionAction>('shell');
  const [ruleResource, setRuleResource] = useState('');
  const [ruleEffect, setRuleEffect] = useState<PermissionEffect>('ask');

  // Custom persona form & inline prompt editor state
  const [personaName, setPersonaName] = useState('');
  const [personaDesc, setPersonaDesc] = useState('');
  const [personaModel, setPersonaModel] = useState('');
  const [personaPrompt, setPersonaPrompt] = useState('');
  const [editingPromptId, setEditingPromptId] = useState<string | null>(null);
  const [promptDraft, setPromptDraft] = useState('');

  // Custom slash command form state
  const [cmdName, setCmdName] = useState('');
  const [cmdDesc, setCmdDesc] = useState('');
  const [cmdTemplate, setCmdTemplate] = useState('');

  const [saving, setSaving] = useState(false);

  if (!openTab) return null;

  const runtimeMap = new Map(mcpRuntimes.map((r) => [r.id, r]));
  const mcpList = Object.values(harnessConfig.mcpServers || {}).sort((a, b) =>
    compareAlphaNum(a.name || a.id, b.name || b.id)
  );

  const handleAddMcp = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = normalizeUniversalName(mcpName, '');
    if (!cleanName) return;
    const id = cleanName;

    const entry: McpServerConfig =
      mcpType === 'stdio'
        ? {
            id,
            name: cleanName,
            type: 'stdio',
            enabled: true,
            command: mcpCommand.trim(),
            args: mcpArgs
              .trim()
              .split(/\s+/)
              .filter(Boolean),
          }
        : {
            id,
            name: cleanName,
            type: 'http',
            enabled: true,
            url: mcpUrl.trim(),
          };

    setSaving(true);
    try {
      await onUpdateHarnessConfig({
        mcpServers: {
          ...harnessConfig.mcpServers,
          [id]: entry,
        },
      });
      setMcpName('');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteMcp = async (id: string) => {
    setMcpBusyId(id);
    try {
      await onDisconnectMcp(id);
      const next = { ...harnessConfig.mcpServers };
      delete next[id];
      await onUpdateHarnessConfig({ mcpServers: next });
    } finally {
      setMcpBusyId(null);
    }
  };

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

  const handleSaveSystemPrompt = async (agentId: string) => {
    const trimmed = promptDraft.trim();
    if (!trimmed) return;
    setSaving(true);
    try {
      const nextAgents = harnessConfig.agents.map((a) =>
        a.id === agentId ? { ...a, systemPrompt: trimmed } : a
      );
      await onUpdateHarnessConfig({ agents: nextAgents });
      setEditingPromptId(null);
      setPromptDraft('');
    } finally {
      setSaving(false);
    }
  };

  const handleAddPersona = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!personaName.trim()) return;
    const baseId =
      personaName
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9-_]+/g, '-')
        .replace(/^-|-$/g, '') || `persona-${Date.now()}`;
    const id =
      baseId === 'build' || baseId === 'plan' || harnessConfig.agents.some((a) => a.id === baseId)
        ? `${baseId}-${Date.now().toString(36).slice(-4)}`
        : baseId;
    const nextPersona: AgentProfile = {
      id,
      name: personaName.trim(),
      description: personaDesc.trim() || 'Custom system prompt persona',
      mode: 'build',
      modelAlias: personaModel || null,
      systemPrompt:
        personaPrompt.trim() ||
        `You are ${personaName.trim()}, a domain specialist refining the active Build/Plan session.`,
      builtIn: false,
      allowedActions: ['read', 'edit', 'shell', 'mcp'],
    };
    setSaving(true);
    try {
      await onUpdateHarnessConfig({
        agents: [...harnessConfig.agents, nextPersona],
      });
      setPersonaName('');
      setPersonaDesc('');
      setPersonaModel('');
      setPersonaPrompt('');
    } finally {
      setSaving(false);
    }
  };

  const handleDeletePersona = async (id: string) => {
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

  const TABS: { id: HarnessDrawerTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: 'mcp', label: 'MCP Plugins', icon: Plug },
    { id: 'policies', label: 'Policies & Rules', icon: Shield },
    { id: 'agents', label: 'Modes, Personas & Commands', icon: Bot },
    { id: 'themes', label: 'Themes', icon: Palette },
  ];

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="fixed inset-0 bg-black/50 backdrop-blur-[1px]" onClick={onClose} />
      <div className="relative z-10 w-full max-w-2xl bg-surface border-l border-border-subtle flex flex-col h-full shadow-2xl">
        {/* Drawer Header */}
        <div className="px-6 py-4 border-b border-border-subtle flex items-center justify-between gap-4">
          <div>
            <h2 className="kinetic-heading text-sm text-ink flex items-center gap-2">
              <KineticSlashes size="xs" />
              Harness Configuration
            </h2>
            <p className="text-xs text-ink-muted mt-0.5">
              Local MCP tools, RatKing permission rules, execution policies, sub-agents, and themes.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-sm border border-transparent text-ink-muted hover:text-ink hover:bg-elevated hover:border-accent transition-colors cursor-pointer"
            aria-label="Close drawer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Drawer Tab Navigation */}
        <div className="px-6 border-b border-border-subtle flex items-center gap-1 overflow-x-auto">
          {TABS.map((t) => {
            const Icon = t.icon;
            const active = openTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => onSelectTab(t.id)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs border-b-2 -mb-px transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'border-accent text-ink font-semibold'
                    : 'border-transparent text-ink-muted hover:text-ink hover:border-accent/60'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>

        {/* Drawer Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* 1. MCP PLUGINS TAB */}
          {openTab === 'mcp' && (
            <>
              <section className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="kinetic-heading text-sm text-ink flex items-center gap-2">
                    <KineticSlashes size="xs" />
                    Configured MCP Servers ({mcpList.length})
                  </h3>
                  <span className="text-xs text-ink-muted">Local stdio or HTTP JSON-RPC 2.0</span>
                </div>

                {mcpList.length === 0 ? (
                  <div className="kinetic-card rounded-sm border border-border-subtle bg-canvas/50 p-6 text-center text-xs text-ink-muted overflow-hidden">
                    No MCP servers configured yet. Add a local stdio binary or local HTTP endpoint below.
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {mcpList.map((srv) => {
                      const rt = runtimeMap.get(srv.id);
                      const connected = rt?.status === 'connected';
                      const busy = mcpBusyId === srv.id;
                      return (
                        <div
                          key={srv.id}
                          className="kinetic-card rounded-sm border border-border-subtle bg-canvas/50 p-4 space-y-2.5 overflow-hidden"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 text-xs">
                                <Plug className="h-3.5 w-3.5 text-accent-secondary shrink-0" />
                                <span className="font-semibold text-ink">{srv.name}</span>
                                <span className="font-mono text-ink-muted">{srv.type}</span>
                                <span aria-hidden="true" className="text-ink-muted">·</span>
                                <span
                                  className={`font-medium ${
                                    connected
                                      ? 'text-status-ok'
                                      : rt?.status === 'error'
                                        ? 'text-status-err'
                                        : 'text-ink-muted'
                                  }`}
                                >
                                  {connected
                                    ? `Connected (${rt?.tools.length || 0} tools)`
                                    : rt?.status === 'error'
                                      ? 'Error'
                                      : 'Disconnected'}
                                </span>
                              </div>
                              <div className="font-mono text-[11px] text-ink-muted mt-1 truncate">
                                {srv.type === 'stdio'
                                  ? `${srv.command || ''} ${(srv.args || []).join(' ')}`
                                  : srv.url}
                              </div>
                              {rt?.error && (
                                <div className="text-xs text-status-err mt-1">{rt.error}</div>
                              )}
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                disabled={busy}
                                onClick={async () => {
                                  setMcpBusyId(srv.id);
                                  try {
                                    if (connected) {
                                      await onDisconnectMcp(srv.id);
                                    } else {
                                      await onConnectMcp(srv.id);
                                    }
                                  } finally {
                                    setMcpBusyId(null);
                                  }
                                }}
                                className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs transition-colors whitespace-nowrap disabled:opacity-45 cursor-pointer ${
                                  connected
                                    ? 'rounded-sm border border-border-strong bg-canvas font-medium text-ink-secondary hover:border-status-warn hover:text-status-warn'
                                    : 'kinetic-btn bg-accent font-semibold text-accent-ink hover:bg-accent-hover'
                                }`}
                              >
                                {connected ? (
                                  <>
                                    <PowerOff className="h-3 w-3" />
                                    Disconnect
                                  </>
                                ) : (
                                  <>
                                    <Power className="h-3 w-3" />
                                    {busy ? 'Connecting...' : 'Connect'}
                                  </>
                                )}
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleDeleteMcp(srv.id)}
                                className="p-1.5 rounded-sm border border-transparent text-ink-muted hover:text-status-err hover:border-status-err hover:bg-elevated transition-colors cursor-pointer"
                                title="Remove MCP server"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>

                          {connected && rt && rt.tools.length > 0 && (
                            <div className="pt-2 border-t border-border-subtle space-y-1">
                              <div className="text-[11px] text-ink-muted">Discovered tools</div>
                              <div className="flex flex-wrap gap-x-3 gap-y-1 font-mono text-[11px] text-ink-secondary">
                                {rt.tools.map((tool) => (
                                  <span key={tool.namespacedName} title={tool.description}>
                                    {tool.namespacedName}
                                  </span>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Add MCP Server Form */}
              <form
                onSubmit={handleAddMcp}
                className="kinetic-card rounded-sm border border-border-subtle bg-canvas/40 p-4 space-y-3 overflow-hidden"
              >
                <div className="flex items-center justify-between">
                  <h4 className="kinetic-heading text-xs text-ink flex items-center gap-1.5">
                    <KineticSlashes size="xs" />
                    Add MCP Server
                  </h4>
                  <div className="inline-flex rounded-sm border border-border-subtle hover:border-accent/70 bg-canvas p-0.5 text-xs transition-colors">
                    {(['stdio', 'http'] as const).map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => setMcpType(t)}
                        className={`px-2.5 py-0.5 rounded-sm border font-mono transition-colors cursor-pointer ${
                          mcpType === t
                            ? 'border-accent bg-accent text-accent-ink font-semibold'
                            : 'border-transparent text-ink-muted hover:text-ink hover:border-accent/60'
                        }`}
                      >
                        {t}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] text-ink-muted mb-1">Server Name</label>
                    <input
                      type="text"
                      value={mcpName}
                      onChange={(e) => setMcpName(e.target.value)}
                      placeholder="e.g. git-tools, postgres-local"
                      className="w-full rounded-sm border border-border-strong bg-canvas px-3 py-1.5 text-xs text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none transition-colors"
                    />
                  </div>
                  {mcpType === 'stdio' ? (
                    <div>
                      <label className="block text-[11px] text-ink-muted mb-1">Executable Command</label>
                      <input
                        type="text"
                        value={mcpCommand}
                        onChange={(e) => setMcpCommand(e.target.value)}
                        placeholder="npx / uvx / python3 / node"
                        className="w-full rounded-sm border border-border-strong bg-canvas px-3 py-1.5 font-mono text-xs text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none transition-colors"
                      />
                    </div>
                  ) : (
                    <div>
                      <label className="block text-[11px] text-ink-muted mb-1">Local HTTP Endpoint URL</label>
                      <input
                        type="url"
                        value={mcpUrl}
                        onChange={(e) => setMcpUrl(e.target.value)}
                        placeholder="http://127.0.0.1:8787/mcp"
                        className="w-full rounded-sm border border-border-strong bg-canvas px-3 py-1.5 font-mono text-xs text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none transition-colors"
                      />
                    </div>
                  )}
                </div>

                {mcpType === 'stdio' && (
                  <div>
                    <label className="block text-[11px] text-ink-muted mb-1">Arguments (space-separated)</label>
                    <input
                      type="text"
                      value={mcpArgs}
                      onChange={(e) => setMcpArgs(e.target.value)}
                      placeholder="-y @modelcontextprotocol/server-filesystem ."
                      className="w-full rounded-sm border border-border-strong bg-canvas px-3 py-1.5 font-mono text-xs text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none transition-colors"
                    />
                  </div>
                )}

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={saving || !mcpName.trim()}
                    className="kinetic-btn inline-flex items-center gap-1.5 bg-accent px-3.5 py-1.5 text-xs font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-45 cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Register MCP Server
                  </button>
                </div>
              </form>
            </>
          )}

          {/* 2. POLICIES & PERMISSION RULES TAB */}
          {openTab === 'policies' && (
            <>
              {/* Llamero Plan Review Policy */}
              <section className="space-y-2.5">
                <h3 className="kinetic-heading text-sm text-ink flex items-center gap-2">
                  <KineticSlashes size="xs" />
                  Plan Review Policy
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {PLAN_POLICIES.map((p) => {
                    const selected = harnessConfig.planReviewPolicy === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => void onUpdateHarnessConfig({ planReviewPolicy: p.id })}
                        className={`kinetic-card text-left rounded-sm border p-3.5 transition-colors cursor-pointer ${
                          selected
                            ? 'border-accent bg-accent-soft/60'
                            : 'border-border-subtle bg-canvas/40 hover:border-accent'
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

              {/* Llamero Terminal Execution Policy */}
              <section className="space-y-2.5">
                <h3 className="kinetic-heading text-sm text-ink flex items-center gap-2">
                  <KineticSlashes size="xs" />
                  <Terminal className="h-3.5 w-3.5 text-accent-secondary" />
                  Terminal Execution Policy
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {TERMINAL_POLICIES.map((p) => {
                    const selected = harnessConfig.terminalPolicy === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => void onUpdateHarnessConfig({ terminalPolicy: p.id })}
                        className={`kinetic-card text-left rounded-sm border p-3.5 transition-colors cursor-pointer ${
                          selected
                            ? 'border-accent bg-accent-soft/60'
                            : 'border-border-subtle bg-canvas/40 hover:border-accent'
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

              {/* RatKing Granular Permission Rules (Last-Rule-Wins) */}
              <section className="space-y-3">
                <div>
                  <h3 className="kinetic-heading text-sm text-ink flex items-center gap-2">
                    <KineticSlashes size="xs" />
                    RatKing Permission Rules
                  </h3>
                  <p className="text-xs text-ink-muted mt-0.5">
                    Evaluated top-to-bottom (last matching rule wins). Secret files like <code className="font-mono">*.env*</code> are denied by default.
                  </p>
                </div>

                <div className="space-y-2">
                  {harnessConfig.permissions.map((rule) => (
                    <div
                      key={rule.id}
                      className="kinetic-card rounded-sm border border-border-subtle bg-canvas/40 px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs overflow-hidden"
                    >
                      <div className="flex items-center gap-3 min-w-0 font-mono">
                        <Shield className="h-3.5 w-3.5 text-accent-secondary shrink-0" />
                        <span className="text-ink-muted w-12 shrink-0">{rule.action}</span>
                        <span className="text-ink truncate">{rule.resource}</span>
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        <span
                          className={`font-mono text-[11px] font-semibold uppercase ${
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
                      className="w-full rounded-sm border border-border-strong bg-canvas px-2.5 py-1.5 font-mono text-xs text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none transition-colors"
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
                      className="kinetic-btn w-full bg-accent px-3 py-1.5 text-xs font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-45 cursor-pointer"
                    >
                      Add
                    </button>
                  </div>
                </form>
              </section>
            </>
          )}

          {/* 3. CORE MODES, PERSONAS & CUSTOM SLASH COMMANDS TAB */}
          {openTab === 'agents' && (() => {
            const coreModes = harnessConfig.agents.filter((a) => a.id === 'build' || a.id === 'plan');
            const personas = harnessConfig.agents.filter((a) => a.id !== 'build' && a.id !== 'plan');

            const renderProfileCard = (profile: AgentProfile, isPersona: boolean) => {
              const isEditing = editingPromptId === profile.id;
              return (
                <div
                  key={profile.id}
                  className="kinetic-card rounded-sm border border-border-subtle bg-canvas/40 p-3.5 space-y-2.5 overflow-hidden"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-xs">
                        {isPersona ? (
                          <UserCog className="h-3.5 w-3.5 text-accent-secondary shrink-0" />
                        ) : (
                          <Bot className="h-3.5 w-3.5 text-accent-secondary shrink-0" />
                        )}
                        <span className="font-semibold text-ink">{profile.name}</span>
                        <span className="font-mono text-[11px] text-ink-muted">
                          {isPersona ? 'persona' : profile.mode}
                        </span>
                        {profile.builtIn && (
                          <span className="text-[11px] text-ink-muted">· built-in</span>
                        )}
                      </div>
                      <p className="text-xs text-ink-muted mt-0.5 pl-5.5">{profile.description}</p>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <select
                        value={profile.modelAlias || ''}
                        onChange={(e) => void handleUpdateAgentModel(profile.id, e.target.value)}
                        className="rounded-sm border border-border-strong bg-canvas px-2.5 py-1.5 font-mono text-xs text-ink focus:border-accent focus:outline-none transition-colors"
                      >
                        <option value="">Use active model</option>
                        {modelAliases.map((m) => (
                          <option key={m} value={m}>
                            {m}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => {
                          if (isEditing) {
                            setEditingPromptId(null);
                            setPromptDraft('');
                          } else {
                            setEditingPromptId(profile.id);
                            setPromptDraft(profile.systemPrompt);
                          }
                        }}
                        className="rounded-sm border border-border-strong bg-canvas px-2.5 py-1.5 text-[11px] text-ink-secondary hover:text-ink hover:border-accent transition-colors whitespace-nowrap cursor-pointer"
                      >
                        {isEditing ? 'Close' : 'Prompt'}
                      </button>
                      {!profile.builtIn && (
                        <button
                          type="button"
                          onClick={() => void handleDeletePersona(profile.id)}
                          className="p-1.5 rounded-sm border border-transparent text-ink-muted hover:text-status-err hover:border-status-err hover:bg-elevated transition-colors cursor-pointer"
                          title="Delete persona"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {isEditing && (
                    <div className="pt-2 border-t border-border-subtle space-y-2">
                      <label className="block text-[11px] text-ink-muted">
                        System Prompt {isPersona ? '(layered on top of active Build / Plan mode)' : '(base mode instructions)'}
                      </label>
                      <textarea
                        rows={3}
                        value={promptDraft}
                        onChange={(e) => setPromptDraft(e.target.value)}
                        className="w-full rounded-sm border border-border-strong bg-canvas px-3 py-2 text-xs text-ink focus:border-accent focus:outline-none transition-colors resize-y"
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingPromptId(null);
                            setPromptDraft('');
                          }}
                          className="rounded-sm border border-border-strong bg-canvas px-3 py-1 text-xs text-ink-muted hover:text-ink hover:border-accent transition-colors cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={saving || !promptDraft.trim()}
                          onClick={() => void handleSaveSystemPrompt(profile.id)}
                          className="kinetic-btn bg-accent px-3 py-1 text-xs font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-45 cursor-pointer"
                        >
                          Save Prompt
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            };

            return (
              <>
                <section className="space-y-3">
                  <div>
                    <h3 className="kinetic-heading text-sm text-ink flex items-center gap-2">
                      <KineticSlashes size="xs" />
                      Core Execution Modes (Tab)
                    </h3>
                    <p className="text-xs text-ink-muted mt-0.5">
                      Build and Plan govern tool permissions and workflow. Personas refine their system prompt without changing mode.
                    </p>
                  </div>

                  <div className="space-y-2">
                    {coreModes.map((agent) => renderProfileCard(agent, false))}
                  </div>
                </section>

                <section className="space-y-3 pt-2 border-t border-border-subtle">
                  <div>
                    <h3 className="kinetic-heading text-sm text-ink flex items-center gap-2">
                      <KineticSlashes size="xs" />
                      Personas — System Prompt Refinements (Shift+Tab)
                    </h3>
                    <p className="text-xs text-ink-muted mt-0.5">
                      Layer domain expertise (e.g. NetAdmin, Reviewer, Explore) onto Build or Plan by refining the model&apos;s system prompt.
                    </p>
                  </div>

                  <div className="space-y-2">
                    {personas.map((persona) => renderProfileCard(persona, true))}
                  </div>

                  <form
                    onSubmit={handleAddPersona}
                    className="kinetic-card rounded-sm border border-border-subtle bg-canvas/40 p-4 space-y-3 overflow-hidden"
                  >
                    <h4 className="kinetic-heading text-xs text-ink flex items-center gap-1.5">
                      <KineticSlashes size="xs" />
                      Create Custom Persona
                    </h4>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <input
                        type="text"
                        value={personaName}
                        onChange={(e) => setPersonaName(e.target.value)}
                        placeholder="Persona name (e.g. Security Auditor, Kernel Dev)"
                        className="rounded-sm border border-border-strong bg-canvas px-3 py-1.5 text-xs text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none transition-colors"
                      />
                      <select
                        value={personaModel}
                        onChange={(e) => setPersonaModel(e.target.value)}
                        className="rounded-sm border border-border-strong bg-canvas px-2.5 py-1.5 font-mono text-xs text-ink focus:border-accent focus:outline-none transition-colors"
                      >
                        <option value="">Keep active model</option>
                        {modelAliases.map((m) => (
                          <option key={m} value={m}>
                            {m}
                          </option>
                        ))}
                      </select>
                    </div>
                    <input
                      type="text"
                      value={personaDesc}
                      onChange={(e) => setPersonaDesc(e.target.value)}
                      placeholder="Short description of domain focus..."
                      className="w-full rounded-sm border border-border-strong bg-canvas px-3 py-1.5 text-xs text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none transition-colors"
                    />
                    <textarea
                      rows={3}
                      value={personaPrompt}
                      onChange={(e) => setPersonaPrompt(e.target.value)}
                      placeholder='System prompt refinement (e.g. "You are a senior network administrator specializing in...")'
                      className="w-full rounded-sm border border-border-strong bg-canvas px-3 py-1.5 text-xs text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none transition-colors resize-none"
                    />
                    <div className="flex justify-end">
                      <button
                        type="submit"
                        disabled={saving || !personaName.trim()}
                        className="kinetic-btn inline-flex items-center gap-1.5 bg-accent px-3.5 py-1.5 text-xs font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-45 cursor-pointer"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Add Persona
                      </button>
                    </div>
                  </form>
                </section>

              {/* Custom Slash Commands */}
              <section className="space-y-3 pt-2 border-t border-border-subtle">
                <h3 className="kinetic-heading text-sm text-ink flex items-center gap-2">
                  <KineticSlashes size="xs" />
                  <Slash className="h-3.5 w-3.5 text-accent-secondary" />
                  Custom Slash Commands
                </h3>

                {harnessConfig.slashCommands.length > 0 && (
                  <div className="space-y-2">
                    {[...harnessConfig.slashCommands]
                      .sort((a, b) => compareAlphaNum(a.name, b.name))
                      .map((cmd) => (
                      <div
                        key={cmd.id}
                        className="kinetic-card rounded-sm border border-border-subtle bg-canvas/40 px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs overflow-hidden"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <Slash className="h-3.5 w-3.5 text-accent-secondary shrink-0" />
                            <span className="font-mono font-semibold text-ink">/{cmd.name}</span>
                          </div>
                          <div className="text-ink-muted truncate pl-5.5">{cmd.description}</div>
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
                  className="kinetic-card rounded-sm border border-border-subtle bg-canvas/40 p-4 space-y-2.5 overflow-hidden"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <input
                      type="text"
                      value={cmdName}
                      onChange={(e) => setCmdName(e.target.value)}
                      placeholder="Command name (e.g. test-fix)"
                      className="rounded-sm border border-border-strong bg-canvas px-3 py-1.5 font-mono text-xs text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none transition-colors"
                    />
                    <input
                      type="text"
                      value={cmdDesc}
                      onChange={(e) => setCmdDesc(e.target.value)}
                      placeholder="Short description"
                      className="rounded-sm border border-border-strong bg-canvas px-3 py-1.5 text-xs text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none transition-colors"
                    />
                  </div>
                  <textarea
                    rows={2}
                    value={cmdTemplate}
                    onChange={(e) => setCmdTemplate(e.target.value)}
                    placeholder="Prompt template sent when user types /name..."
                    className="w-full rounded-sm border border-border-strong bg-canvas px-3 py-1.5 text-xs text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none transition-colors resize-none"
                  />
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={saving || !cmdName.trim() || !cmdTemplate.trim()}
                      className="kinetic-btn inline-flex items-center gap-1.5 bg-accent px-3.5 py-1.5 text-xs font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-45 cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Save Command
                    </button>
                  </div>
                </form>
              </section>
              </>
            );
          })()}

          {/* 4. OFFLINE MULTI-THEME PICKER TAB */}
          {openTab === 'themes' && (
            <section className="space-y-4">
              <div>
                <h3 className="kinetic-heading text-sm text-ink flex items-center gap-2">
                  <KineticSlashes size="xs" />
                  Color Themes (100% Local Offline Palettes)
                </h3>
                <p className="text-xs text-ink-muted mt-0.5">
                  Switch instantly across curated RatKing themes with bundled local fonts.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-3">
                {THEMES.map((t) => {
                  const active = themeId === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => onSelectTheme(t.id)}
                      className={`kinetic-card text-left rounded-sm border p-4 hover:border-accent cursor-pointer ${
                        active
                          ? 'border-accent bg-surface'
                          : 'border-border-subtle bg-canvas/40 hover:bg-surface'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="kinetic-heading text-sm text-ink">
                          {t.name}
                        </div>
                        <div className="flex items-center gap-1 -skew-x-12">
                          {t.swatches.map((color, idx) => (
                            <span
                              key={idx}
                              className="h-3.5 w-2.5 border border-border-strong/80"
                              style={{ backgroundColor: color }}
                            />
                          ))}
                        </div>
                      </div>
                      <p className="mt-1.5 text-[11px] text-ink-muted leading-relaxed">
                        {t.tagline}
                      </p>
                      <div className="mt-2.5 pt-2 border-t border-border-subtle flex items-center justify-between text-[11px] font-mono text-ink-muted">
                        <span>{t.mode === 'dark' ? 'Dark' : 'Light'}</span>
                        {active && (
                          <span className="inline-flex items-center gap-1 text-accent font-semibold">
                            <Check className="h-3.5 w-3.5 shrink-0" />
                            Active
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
