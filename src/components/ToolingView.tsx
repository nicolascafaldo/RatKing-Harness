import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  CircleOff,
  AlertTriangle,
  Plus,
  Power,
  PowerOff,
  RefreshCw,
  Trash2,
  ChevronDown,
  ChevronRight,
  Pencil,
  Terminal,
  Wrench,
  Slash,
  ArrowUpRight,
  X,
  Search,
  FileJson,
  SlidersHorizontal,
  FolderOpen,
  Copy,
  Check,
  FileCode2,
  Square,
  CheckSquare,
  UserCog,
  Plug,
} from 'lucide-react';
import {
  BUILTIN_TOOL_CATALOG,
  compareAlphaNum,
  normalizeUniversalName,
  type AgentProfile,
  type CustomSlashCommand,
  type CustomToolDefinition,
  type HarnessConfig,
  type McpServerConfig,
  type McpServerRuntime,
} from '../../shared/harnessTypes';
import { formatTimestamp } from '../utils/format';
import { KineticSlashes } from './LlameroMark';
import { PillSwitch } from './ui/PillSwitch';

interface ToolingViewProps {
  harnessConfig: HarnessConfig;
  mcpRuntimes: McpServerRuntime[];
  modelAliases?: string[];
  onUpdateHarnessConfig: (patch: Partial<HarnessConfig>) => Promise<void>;
  onRescanExtensions: () => Promise<void>;
  onCreateCustomTool: (payload: {
    name: string;
    description: string;
    language: 'sh' | 'py' | 'js';
    code: string;
  }) => Promise<void>;
  onDeleteCustomTool: (filePath: string) => Promise<void>;
  onConnectMcp: (id: string) => Promise<void>;
  onDisconnectMcp: (id: string) => Promise<void>;
  onOpenSettingsTab: (tab: 'policies' | 'agents') => void;
  onToast?: (text: string, kind?: 'info' | 'error') => void;
}

type ToolingTab = 'mcp' | 'tools' | 'plugins' | 'personas';
type McpAddMode = 'form' | 'json';

const SAMPLE_MCP_JSON = `{
  "mcpServers": {
    "my-local-mcp": {
      "command": "node",
      "args": ["./extensions/mcps/my-local-mcp/server.mjs"]
    }
  }
}`;

function parseArgsString(raw: string): string[] {
  const args: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current.length > 0) {
        args.push(current);
        current = '';
      }
    } else {
      current += ch;
    }
  }
  if (current.length > 0) args.push(current);
  return args;
}

function formatArgsString(args?: string[]): string {
  if (!args || args.length === 0) return '';
  return args.map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(' ');
}

function parseKeyValueLines(raw: string, separator: '=' | ':'): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const idx = trimmed.indexOf(separator);
    if (idx <= 0) continue;
    const k = trimmed.slice(0, idx).trim();
    const v = trimmed.slice(idx + 1).trim();
    if (k) out[k] = v;
  }
  return out;
}

function formatKeyValueLines(rec: Record<string, string> | undefined, separator: '=' | ':'): string {
  if (!rec) return '';
  return Object.entries(rec)
    .map(([k, v]) => (separator === '=' ? `${k}=${v}` : `${k}: ${v}`))
    .join('\n');
}

function slugifyId(name: string, prefix: string): string {
  const cleaned = normalizeUniversalName(name, '');
  return cleaned || `${prefix}-${Date.now()}`;
}

function parseMcpJsonInput(raw: string): { entries: McpServerConfig[]; error?: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { entries: [] };
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (err) {
    return {
      entries: [],
      error: err instanceof Error ? `Invalid JSON: ${err.message}` : 'Invalid JSON syntax.',
    };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { entries: [], error: 'Expected a JSON object.' };
  }

  const root = parsed as Record<string, unknown>;
  const mapSource =
    root.mcp && typeof root.mcp === 'object' && !Array.isArray(root.mcp)
      ? (root.mcp as Record<string, unknown>)
      : root.mcpServers && typeof root.mcpServers === 'object' && !Array.isArray(root.mcpServers)
        ? (root.mcpServers as Record<string, unknown>)
        : typeof root.command === 'string' || typeof root.url === 'string'
          ? { [typeof root.name === 'string' && root.name.trim() ? root.name.trim() : 'imported-mcp']: root }
          : root;

  const entries: McpServerConfig[] = [];
  for (const [key, val] of Object.entries(mapSource)) {
    if (!val || typeof val !== 'object' || Array.isArray(val)) continue;
    const obj = val as Record<string, unknown>;
    const hasUrl = typeof obj.url === 'string' && obj.url.trim().length > 0;
    const hasCmd = typeof obj.command === 'string' && obj.command.trim().length > 0;
    if (!hasUrl && !hasCmd) continue;

    const id = slugifyId(key, 'mcp');
    const name = slugifyId(
      typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : id,
      'mcp'
    );
    if (hasUrl && !hasCmd) {
      const headers =
        obj.headers && typeof obj.headers === 'object' && !Array.isArray(obj.headers)
          ? Object.fromEntries(
              Object.entries(obj.headers as Record<string, unknown>).map(([k, v]) => [k, String(v)])
            )
          : undefined;
      entries.push({
        id,
        name,
        type: 'http',
        enabled: true,
        url: String(obj.url).trim(),
        ...(headers && Object.keys(headers).length > 0 ? { headers } : {}),
      });
    } else {
      const args = Array.isArray(obj.args) ? obj.args.map(String) : [];
      const env =
        obj.env && typeof obj.env === 'object' && !Array.isArray(obj.env)
          ? Object.fromEntries(
              Object.entries(obj.env as Record<string, unknown>).map(([k, v]) => [k, String(v)])
            )
          : undefined;
      entries.push({
        id,
        name,
        type: 'stdio',
        enabled: true,
        command: String(obj.command).trim(),
        args,
        ...(env && Object.keys(env).length > 0 ? { env } : {}),
      });
    }
  }

  if (entries.length === 0) {
    return { entries: [], error: 'No server entries with "command" or "url" found.' };
  }
  return { entries };
}

function PathLine({
  label,
  value,
  onCopy,
  onOpen,
  copied,
  extraAction,
}: {
  label: string;
  value?: string;
  onCopy: () => void;
  onOpen?: () => void;
  copied: boolean;
  extraAction?: React.ReactNode;
}) {
  if (!value) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
      <div className="flex items-center gap-2 min-w-0">
        <span className="text-ink-muted shrink-0">{label}</span>
        <code className="font-mono text-ink-secondary truncate" title={value}>
          {value}
        </code>
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={onCopy}
          className="inline-flex items-center gap-1 rounded-sm border border-border-strong bg-canvas px-2 py-1 text-[11px] font-medium text-ink-secondary hover:border-accent hover:text-ink transition-colors whitespace-nowrap cursor-pointer"
        >
          {copied ? <Check className="h-3 w-3 text-status-ok" /> : <Copy className="h-3 w-3" />}
          {copied ? 'Copied' : 'Copy'}
        </button>
        {onOpen && (
          <button
            type="button"
            onClick={onOpen}
            className="inline-flex items-center gap-1 rounded-sm border border-border-strong bg-canvas px-2 py-1 text-[11px] font-medium text-ink-secondary hover:border-accent hover:text-ink transition-colors whitespace-nowrap cursor-pointer"
          >
            <FolderOpen className="h-3 w-3 text-accent-secondary" />
            Open
          </button>
        )}
        {extraAction}
      </div>
    </div>
  );
}

export function ToolingView({
  harnessConfig,
  mcpRuntimes,
  modelAliases = [],
  onUpdateHarnessConfig,
  onRescanExtensions,
  onCreateCustomTool,
  onDeleteCustomTool,
  onConnectMcp,
  onDisconnectMcp,
  onOpenSettingsTab,
  onToast,
}: ToolingViewProps) {
  const [activeTab, setActiveTab] = useState<ToolingTab>('mcp');
  const [mcpSearch, setMcpSearch] = useState('');
  const [toolSearch, setToolSearch] = useState('');
  const [pluginSearch, setPluginSearch] = useState('');
  const [personaSearch, setPersonaSearch] = useState('');
  const [expandedServerIds, setExpandedServerIds] = useState<Record<string, boolean>>({});
  const [mcpBusyId, setMcpBusyId] = useState<string | null>(null);
  const [rescanning, setRescanning] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [localErrorBanner, setLocalErrorBanner] = useState<string | null>(null);
  const [deleteMode, setDeleteMode] = useState(false);
  const [selectedDeleteKeys, setSelectedDeleteKeys] = useState<Set<string>>(new Set());
  const [deletingBatch, setDeletingBatch] = useState(false);

  // Add / Edit MCP server form
  const [mcpFormOpen, setMcpFormOpen] = useState(false);
  const [mcpAddMode, setMcpAddMode] = useState<McpAddMode>('form');
  const [editingMcpId, setEditingMcpId] = useState<string | null>(null);
  const [mcpName, setMcpName] = useState('');
  const [mcpType, setMcpType] = useState<'stdio' | 'http'>('stdio');
  const [mcpCommand, setMcpCommand] = useState('npx');
  const [mcpArgs, setMcpArgs] = useState('');
  const [mcpEnvText, setMcpEnvText] = useState('');
  const [mcpUrl, setMcpUrl] = useState('http://127.0.0.1:8787/mcp');
  const [mcpHeadersText, setMcpHeadersText] = useState('');
  const [mcpJsonDraft, setMcpJsonDraft] = useState(SAMPLE_MCP_JSON);
  const [savingMcp, setSavingMcp] = useState(false);

  // New Custom Tool form
  const [toolFormOpen, setToolFormOpen] = useState(false);
  const [toolName, setToolName] = useState('');
  const [toolDesc, setToolDesc] = useState('');
  const [toolLang, setToolLang] = useState<'sh' | 'py' | 'js'>('sh');
  const [toolCode, setToolCode] = useState('');
  const [savingTool, setSavingTool] = useState(false);

  // Add / Edit Slash Plugin form
  const [pluginFormOpen, setPluginFormOpen] = useState(false);
  const [editingPluginId, setEditingPluginId] = useState<string | null>(null);
  const [pluginName, setPluginName] = useState('');
  const [pluginDesc, setPluginDesc] = useState('');
  const [pluginTemplate, setPluginTemplate] = useState('');
  const [savingPlugin, setSavingPlugin] = useState(false);

  // Add / Edit Persona form
  const [personaFormOpen, setPersonaFormOpen] = useState(false);
  const [editingPersonaId, setEditingPersonaId] = useState<string | null>(null);
  const [personaName, setPersonaName] = useState('');
  const [personaDesc, setPersonaDesc] = useState('');
  const [personaModel, setPersonaModel] = useState('');
  const [personaPrompt, setPersonaPrompt] = useState('');
  const [savingPersona, setSavingPersona] = useState(false);

  const extPaths = harnessConfig.extensionsPaths;

  const runtimeMap = useMemo(
    () => new Map(mcpRuntimes.map((r) => [r.id, r])),
    [mcpRuntimes]
  );
  const mcpList = useMemo(
    () =>
      Object.values(harnessConfig.mcpServers || {}).sort((a, b) =>
        compareAlphaNum(a.name || a.id, b.name || b.id)
      ),
    [harnessConfig.mcpServers]
  );
  const customTools = useMemo(
    () => [...(harnessConfig.customTools || [])].sort((a, b) => compareAlphaNum(a.name, b.name)),
    [harnessConfig.customTools]
  );
  const slashPlugins = useMemo(
    () => [...(harnessConfig.slashCommands || [])].sort((a, b) => compareAlphaNum(a.name, b.name)),
    [harnessConfig.slashCommands]
  );
  const personas = useMemo(
    () =>
      (harnessConfig.agents || [])
        .filter((a) => a.id !== 'build' && a.id !== 'plan')
        .sort((a, b) => compareAlphaNum(a.name, b.name)),
    [harnessConfig.agents]
  );
  const disabledSet = useMemo(
    () => new Set((harnessConfig.disabledTools || []).map((t) => normalizeUniversalName(t, t))),
    [harnessConfig.disabledTools]
  );

  const activeBuiltinCount = BUILTIN_TOOL_CATALOG.filter((t) => !disabledSet.has(t.name)).length;
  const activeCustomToolCount = customTools.filter((t) => !disabledSet.has(t.name)).length;
  const totalToolsCount = BUILTIN_TOOL_CATALOG.length + customTools.length;
  const activeToolsCount = activeBuiltinCount + activeCustomToolCount;
  const connectedMcpCount = mcpList.filter(
    (s) => runtimeMap.get(s.id)?.status === 'connected'
  ).length;

  const filteredMcpList = useMemo(() => {
    const q = mcpSearch.trim().toLowerCase();
    if (!q) return mcpList;
    return mcpList.filter((srv) => {
      const rt = runtimeMap.get(srv.id);
      const cmdText =
        srv.type === 'stdio'
          ? `${srv.command || ''} ${(srv.args || []).join(' ')}`
          : srv.url || '';
      const toolHit = rt?.tools.some(
        (t) => t.name.toLowerCase().includes(q) || t.description.toLowerCase().includes(q)
      );
      return (
        srv.name.toLowerCase().includes(q) ||
        srv.id.toLowerCase().includes(q) ||
        srv.type.toLowerCase().includes(q) ||
        cmdText.toLowerCase().includes(q) ||
        Boolean(toolHit)
      );
    });
  }, [mcpList, mcpSearch, runtimeMap]);

  const filteredSlashPlugins = useMemo(() => {
    const q = pluginSearch.trim().toLowerCase();
    if (!q) return slashPlugins;
    return slashPlugins.filter(
      (cmd) =>
        cmd.name.toLowerCase().includes(q) ||
        cmd.description.toLowerCase().includes(q) ||
        cmd.promptTemplate.toLowerCase().includes(q)
    );
  }, [slashPlugins, pluginSearch]);

  const filteredPersonas = useMemo(() => {
    const q = personaSearch.trim().toLowerCase();
    if (!q) return personas;
    return personas.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        p.systemPrompt.toLowerCase().includes(q) ||
        (p.modelAlias || '').toLowerCase().includes(q)
    );
  }, [personas, personaSearch]);

  const jsonPreview = useMemo(() => parseMcpJsonInput(mcpJsonDraft), [mcpJsonDraft]);

  const unifiedTools = useMemo(() => {
    type UnifiedToolEntry =
      | {
          kind: 'builtin';
          key: string;
          name: string;
          category: string;
          description: string;
          modes: ('plan' | 'build')[];
          permissionAction: string;
        }
      | {
          kind: 'custom';
          key: string;
          name: string;
          description: string;
          tool: CustomToolDefinition;
        };

    const all: UnifiedToolEntry[] = [
      ...BUILTIN_TOOL_CATALOG.map(
        (t): UnifiedToolEntry => ({
          kind: 'builtin',
          key: `builtin:${t.name}`,
          name: t.name,
          category: t.category,
          description: t.description,
          modes: t.modes,
          permissionAction: t.permissionAction,
        })
      ),
      ...customTools.map(
        (t): UnifiedToolEntry => ({
          kind: 'custom',
          key: `custom:${t.id}`,
          name: t.name,
          description: t.description,
          tool: t,
        })
      ),
    ];

    const q = toolSearch.trim().toLowerCase();
    return all
      .filter(
        (item) =>
          !q ||
          item.name.toLowerCase().includes(q) ||
          item.description.toLowerCase().includes(q) ||
          (item.kind === 'custom' && item.tool.filePath.toLowerCase().includes(q)) ||
          item.kind.includes(q)
      )
      .sort((a, b) => compareAlphaNum(a.name, b.name));
  }, [customTools, toolSearch]);

  const actionBlockNote = (action: string): string | null => {
    if (action === 'none') return null;
    const matching = harnessConfig.permissions.filter(
      (r) => r.action === action && (r.resource === '*' || r.resource === '**')
    );
    const last = matching[matching.length - 1];
    if (last && last.effect === 'deny') {
      return `Blocked by rule (${last.action}:${last.resource} → deny)`;
    }
    if (action === 'shell' && harnessConfig.terminalPolicy === 'off') {
      return 'Requires approval (Terminal policy: Off)';
    }
    return null;
  };

  const handleRescan = async () => {
    setRescanning(true);
    try {
      await onRescanExtensions();
    } finally {
      setRescanning(false);
    }
  };

  const handleCopy = async (key: string, value?: string) => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1400);
    } catch {
      // ignore
    }
  };

  const handleOpenPath = async (targetPath?: string) => {
    if (!targetPath || !window.llamadDesktop?.openPath) return;
    await window.llamadDesktop.openPath(targetPath);
  };

  // --- MCP handlers ---
  const openNewMcpForm = (mode: McpAddMode = 'form') => {
    setEditingMcpId(null);
    setMcpName('');
    setMcpType('stdio');
    setMcpCommand('npx');
    setMcpArgs('');
    setMcpEnvText('');
    setMcpUrl('http://127.0.0.1:8787/mcp');
    setMcpHeadersText('');
    setMcpAddMode(mode);
    setMcpFormOpen(true);
  };

  const openEditMcpForm = (srv: McpServerConfig) => {
    setEditingMcpId(srv.id);
    setMcpName(srv.name);
    setMcpType(srv.type);
    setMcpCommand(srv.command || 'npx');
    setMcpArgs(formatArgsString(srv.args));
    setMcpEnvText(formatKeyValueLines(srv.env, '='));
    setMcpUrl(srv.url || 'http://127.0.0.1:8787/mcp');
    setMcpHeadersText(formatKeyValueLines(srv.headers, ':'));
    setMcpAddMode('form');
    setMcpFormOpen(true);
  };

  const closeMcpForm = () => {
    setMcpFormOpen(false);
    setEditingMcpId(null);
  };

  const handleSaveMcp = async (e: React.FormEvent, connectImmediately: boolean) => {
    e.preventDefault();
    setLocalErrorBanner(null);
    const cleanName = normalizeUniversalName(mcpName, '');
    if (!cleanName) return;

    const id = editingMcpId || cleanName;
    const envObj = parseKeyValueLines(mcpEnvText, '=');
    const headersObj = parseKeyValueLines(mcpHeadersText, ':');

    const entry: McpServerConfig =
      mcpType === 'stdio'
        ? {
            id,
            name: cleanName,
            type: 'stdio',
            enabled: true,
            command: mcpCommand.trim(),
            args: parseArgsString(mcpArgs.trim()),
            ...(Object.keys(envObj).length > 0 ? { env: envObj } : {}),
          }
        : {
            id,
            name: cleanName,
            type: 'http',
            enabled: true,
            url: mcpUrl.trim(),
            ...(Object.keys(headersObj).length > 0 ? { headers: headersObj } : {}),
          };

    setSavingMcp(true);
    try {
      await onUpdateHarnessConfig({
        mcpServers: {
          ...harnessConfig.mcpServers,
          [id]: entry,
        },
      });
      closeMcpForm();
      if (connectImmediately) {
        setMcpBusyId(id);
        try {
          await onConnectMcp(id);
        } finally {
          setMcpBusyId(null);
        }
      } else {
        onToast?.(`Saved "${cleanName}"`);
      }
    } catch (err) {
      setLocalErrorBanner(err instanceof Error ? err.message : 'Failed to save MCP server.');
    } finally {
      setSavingMcp(false);
    }
  };

  const handleImportMcpJson = async (connectImmediately: boolean) => {
    setLocalErrorBanner(null);
    if (jsonPreview.error || jsonPreview.entries.length === 0) return;
    setSavingMcp(true);
    try {
      const merged: Record<string, McpServerConfig> = { ...harnessConfig.mcpServers };
      for (const entry of jsonPreview.entries) {
        merged[entry.id] = entry;
      }
      await onUpdateHarnessConfig({ mcpServers: merged });
      closeMcpForm();

      if (connectImmediately) {
        for (const entry of jsonPreview.entries) {
          setMcpBusyId(entry.id);
          try {
            await onConnectMcp(entry.id);
          } finally {
            setMcpBusyId(null);
          }
        }
      } else {
        onToast?.(`Imported ${jsonPreview.entries.length} MCP server(s)`);
      }
    } catch (err) {
      setLocalErrorBanner(err instanceof Error ? err.message : 'Failed to import JSON.');
    } finally {
      setSavingMcp(false);
    }
  };

  const handleToggleMcpConnect = async (srv: McpServerConfig, isConnected: boolean) => {
    setLocalErrorBanner(null);
    setMcpBusyId(srv.id);
    try {
      if (isConnected) {
        await onDisconnectMcp(srv.id);
      } else {
        if (!srv.enabled) {
          await onUpdateHarnessConfig({
            mcpServers: {
              ...harnessConfig.mcpServers,
              [srv.id]: { ...srv, enabled: true },
            },
          });
        }
        await onConnectMcp(srv.id);
      }
    } finally {
      setMcpBusyId(null);
    }
  };

  // --- Custom Tool handlers ---
  const handleSaveCustomTool = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalErrorBanner(null);
    if (!toolName.trim() || !toolCode.trim()) return;
    setSavingTool(true);
    try {
      await onCreateCustomTool({
        name: toolName.trim(),
        description: toolDesc.trim(),
        language: toolLang,
        code: toolCode,
      });
      setToolFormOpen(false);
      setToolName('');
      setToolDesc('');
      setToolCode('');
      onToast?.('Saved tool script');
    } catch (err) {
      setLocalErrorBanner(err instanceof Error ? err.message : 'Failed to create tool.');
    } finally {
      setSavingTool(false);
    }
  };

  // --- Slash Plugin handlers ---
  const openNewPluginForm = () => {
    setEditingPluginId(null);
    setPluginName('');
    setPluginDesc('');
    setPluginTemplate('');
    setPluginFormOpen(true);
  };

  const openEditPluginForm = (cmd: CustomSlashCommand) => {
    setEditingPluginId(cmd.id);
    setPluginName(cmd.name);
    setPluginDesc(cmd.description);
    setPluginTemplate(cmd.promptTemplate);
    setPluginFormOpen(true);
  };

  const handleSavePlugin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalErrorBanner(null);
    const cleanName = normalizeUniversalName(pluginName, '');
    const cleanTemplate = pluginTemplate.trim();
    if (!cleanName || !cleanTemplate) return;

    setSavingPlugin(true);
    try {
      const nextItem: CustomSlashCommand = {
        id: editingPluginId || `plugin-${cleanName}`,
        name: cleanName,
        description: pluginDesc.trim() || `Run /${cleanName}`,
        promptTemplate: cleanTemplate,
      };
      const nextList = editingPluginId
        ? harnessConfig.slashCommands.map((c) => (c.id === editingPluginId ? nextItem : c))
        : [...harnessConfig.slashCommands, nextItem];
      await onUpdateHarnessConfig({ slashCommands: nextList });
      setPluginFormOpen(false);
      setEditingPluginId(null);
      setPluginName('');
      setPluginDesc('');
      setPluginTemplate('');
      onToast?.(`Saved /${cleanName}`);
    } catch (err) {
      setLocalErrorBanner(err instanceof Error ? err.message : 'Failed to save plugin.');
    } finally {
      setSavingPlugin(false);
    }
  };

  // --- Persona handlers ---
  const openNewPersonaForm = () => {
    setEditingPersonaId(null);
    setPersonaName('');
    setPersonaDesc('');
    setPersonaModel('');
    setPersonaPrompt('');
    setPersonaFormOpen(true);
  };

  const openEditPersonaForm = (persona: AgentProfile) => {
    setEditingPersonaId(persona.id);
    setPersonaName(persona.name);
    setPersonaDesc(persona.description);
    setPersonaModel(persona.modelAlias || '');
    setPersonaPrompt(persona.systemPrompt);
    setPersonaFormOpen(true);
  };

  const handleSavePersona = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalErrorBanner(null);
    const cleanName = personaName.trim();
    const cleanPrompt = personaPrompt.trim();
    if (!cleanName || !cleanPrompt) return;

    setSavingPersona(true);
    try {
      if (editingPersonaId) {
        const nextAgents = harnessConfig.agents.map((a) =>
          a.id === editingPersonaId
            ? {
                ...a,
                name: cleanName,
                description: personaDesc.trim() || a.description,
                modelAlias: personaModel || null,
                systemPrompt: cleanPrompt,
              }
            : a
        );
        await onUpdateHarnessConfig({ agents: nextAgents });
      } else {
        const baseId = slugifyId(cleanName, 'persona');
        const id =
          baseId === 'build' ||
          baseId === 'plan' ||
          harnessConfig.agents.some((a) => a.id === baseId)
            ? `${baseId}-${Date.now().toString(36).slice(-4)}`
            : baseId;
        const nextPersona: AgentProfile = {
          id,
          name: cleanName,
          description: personaDesc.trim() || 'Custom system prompt persona',
          mode: 'build',
          modelAlias: personaModel || null,
          systemPrompt: cleanPrompt,
          builtIn: false,
          allowedActions: ['read', 'edit', 'shell', 'mcp'],
        };
        await onUpdateHarnessConfig({
          agents: [...harnessConfig.agents, nextPersona],
        });
      }
      setPersonaFormOpen(false);
      setEditingPersonaId(null);
      setPersonaName('');
      setPersonaDesc('');
      setPersonaModel('');
      setPersonaPrompt('');
      onToast?.(`Saved persona "${cleanName}"`);
    } catch (err) {
      setLocalErrorBanner(err instanceof Error ? err.message : 'Failed to save persona.');
    } finally {
      setSavingPersona(false);
    }
  };

  useEffect(() => {
    if (!deleteMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !deletingBatch) {
        setDeleteMode(false);
        setSelectedDeleteKeys(new Set());
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [deleteMode, deletingBatch]);

  const handleToggleToolEnabled = async (name: string) => {
    setLocalErrorBanner(null);
    const next = new Set(harnessConfig.disabledTools || []);
    if (next.has(name)) next.delete(name);
    else next.add(name);
    try {
      await onUpdateHarnessConfig({ disabledTools: Array.from(next) });
    } catch (err) {
      setLocalErrorBanner(err instanceof Error ? err.message : 'Failed to update tool.');
    }
  };

  // --- Top-bar Delete Mode helpers ---
  const visibleDeletableKeys = useMemo(() => {
    if (activeTab === 'mcp') return filteredMcpList.map((srv) => srv.id);
    if (activeTab === 'tools') {
      return unifiedTools
        .filter((entry): entry is Extract<typeof entry, { kind: 'custom' }> => entry.kind === 'custom')
        .map((entry) => entry.tool.filePath);
    }
    if (activeTab === 'personas') {
      return filteredPersonas.filter((p) => !p.builtIn).map((p) => p.id);
    }
    return filteredSlashPlugins.map((cmd) => cmd.id);
  }, [activeTab, filteredMcpList, unifiedTools, filteredPersonas, filteredSlashPlugins]);

  const totalDeletableInTab =
    activeTab === 'mcp'
      ? mcpList.length
      : activeTab === 'tools'
        ? customTools.length
        : activeTab === 'personas'
          ? personas.filter((p) => !p.builtIn).length
          : slashPlugins.length;

  const selectedInTabCount = useMemo(
    () => visibleDeletableKeys.filter((k) => selectedDeleteKeys.has(k)).length,
    [visibleDeletableKeys, selectedDeleteKeys]
  );

  const allVisibleSelected =
    visibleDeletableKeys.length > 0 && selectedInTabCount === visibleDeletableKeys.length;

  const switchTab = (tab: ToolingTab) => {
    setActiveTab(tab);
    setDeleteMode(false);
    setSelectedDeleteKeys(new Set());
  };

  const toggleDeleteMode = () => {
    if (deleteMode) {
      setDeleteMode(false);
      setSelectedDeleteKeys(new Set());
      return;
    }
    setMcpFormOpen(false);
    setEditingMcpId(null);
    setToolFormOpen(false);
    setPluginFormOpen(false);
    setEditingPluginId(null);
    setPersonaFormOpen(false);
    setEditingPersonaId(null);
    setSelectedDeleteKeys(new Set());
    setDeleteMode(true);
  };

  const toggleDeleteSelection = (key: string) => {
    setSelectedDeleteKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleSelectAllVisible = () => {
    if (allVisibleSelected) {
      setSelectedDeleteKeys(new Set());
    } else {
      setSelectedDeleteKeys(new Set(visibleDeletableKeys));
    }
  };

  const handleConfirmBatchDelete = async () => {
    const keys = visibleDeletableKeys.filter((k) => selectedDeleteKeys.has(k));
    if (keys.length === 0) return;

    setLocalErrorBanner(null);
    setDeletingBatch(true);
    try {
      if (activeTab === 'mcp') {
        const keySet = new Set(keys);
        const targets = mcpList.filter((srv) => keySet.has(srv.id));
        for (const srv of targets) {
          await onDisconnectMcp(srv.id);
        }
        const next = { ...harnessConfig.mcpServers };
        for (const srv of targets) {
          delete next[srv.id];
        }
        await onUpdateHarnessConfig({ mcpServers: next });
        onToast?.(
          targets.length === 1
            ? `Removed "${targets[0].name}"`
            : `Removed ${targets.length} MCP servers`
        );
      } else if (activeTab === 'tools') {
        const keySet = new Set(keys);
        const targets = customTools.filter((t) => keySet.has(t.filePath));
        for (const tool of targets) {
          await onDeleteCustomTool(tool.filePath);
        }
        onToast?.(
          targets.length === 1
            ? `Removed ${targets[0].filePath}`
            : `Removed ${targets.length} custom tools`
        );
      } else if (activeTab === 'personas') {
        const keySet = new Set(keys);
        const targets = personas.filter((p) => !p.builtIn && keySet.has(p.id));
        await onUpdateHarnessConfig({
          agents: harnessConfig.agents.filter((a) => a.builtIn || !keySet.has(a.id)),
        });
        onToast?.(
          targets.length === 1
            ? `Removed persona "${targets[0].name}"`
            : `Removed ${targets.length} personas`
        );
      } else {
        const keySet = new Set(keys);
        const targets = slashPlugins.filter((c) => keySet.has(c.id));
        await onUpdateHarnessConfig({
          slashCommands: harnessConfig.slashCommands.filter((c) => !keySet.has(c.id)),
        });
        onToast?.(
          targets.length === 1
            ? `Removed /${targets[0].name}`
            : `Removed ${targets.length} skills / plugins`
        );
      }
      setSelectedDeleteKeys(new Set());
      setDeleteMode(false);
    } catch (err) {
      setLocalErrorBanner(err instanceof Error ? err.message : 'Failed to delete selected items.');
    } finally {
      setDeletingBatch(false);
    }
  };

  const TABS: { id: ToolingTab; label: string; count: string }[] = [
    { id: 'mcp', label: 'MCP Servers', count: `${connectedMcpCount}/${mcpList.length}` },
    { id: 'tools', label: 'Tools', count: `${activeToolsCount}/${totalToolsCount}` },
    { id: 'plugins', label: 'Skills + Plugins', count: String(harnessConfig.slashCommands.length) },
    { id: 'personas', label: 'Personas', count: String(personas.length) },
  ];

  const desktopCanOpen = Boolean(window.llamadDesktop?.openPath);

  return (
    <div className="space-y-5">
      {/* Main Config Pointer (llamero.jsonc) */}
      {extPaths?.configFile && (
        <div className="kinetic-card rounded-sm border border-border-subtle bg-surface px-4 py-2.5 overflow-hidden">
          <PathLine
            label="Main config:"
            value={extPaths.configFile}
            copied={copiedKey === 'config'}
            onCopy={() => void handleCopy('config', extPaths.configFile)}
            onOpen={desktopCanOpen ? () => void handleOpenPath(extPaths.configFile) : undefined}
            extraAction={
              <button
                type="button"
                disabled={rescanning}
                onClick={() => void handleRescan()}
                className="inline-flex items-center gap-1 rounded-sm border border-border-strong bg-canvas px-2 py-1 text-[11px] font-medium text-ink-secondary hover:border-accent hover:text-ink transition-colors whitespace-nowrap disabled:opacity-45 cursor-pointer"
              >
                <RefreshCw className={`h-3 w-3 ${rescanning ? 'animate-spin' : ''}`} />
                Reload
              </button>
            }
          />
        </div>
      )}

      {/* Tab Strip + Single Contextual Action */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-border-subtle">
        <div className="flex items-center gap-1 overflow-x-auto">
          {TABS.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => switchTab(tab.id)}
                className={`px-3.5 py-2 text-xs transition-colors border-b-2 -mb-px whitespace-nowrap shrink-0 flex items-center gap-2 cursor-pointer ${
                  active
                    ? 'border-accent text-ink font-semibold'
                    : 'border-transparent text-ink-muted hover:text-ink hover:border-accent/60'
                }`}
              >
                <span>{tab.label}</span>
                <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 pb-2 sm:pb-1.5 shrink-0">
          {deleteMode ? (
            <>
              <button
                type="button"
                disabled={visibleDeletableKeys.length === 0 || deletingBatch}
                onClick={toggleSelectAllVisible}
                className="inline-flex items-center gap-1.5 rounded-sm border border-border-strong bg-canvas px-2.5 py-1 text-xs font-medium text-ink-secondary hover:border-accent hover:text-ink transition-colors whitespace-nowrap disabled:opacity-45 cursor-pointer"
              >
                {allVisibleSelected ? 'Clear' : 'Select All'}
              </button>
              <button
                type="button"
                disabled={selectedInTabCount === 0 || deletingBatch}
                onClick={() => void handleConfirmBatchDelete()}
                className="inline-flex items-center gap-1.5 rounded-sm bg-status-err px-3 py-1 text-xs font-semibold text-white hover:opacity-90 transition-opacity whitespace-nowrap disabled:opacity-45 tabular-nums cursor-pointer"
              >
                {deletingBatch ? (
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Trash2 className="h-3.5 w-3.5" />
                )}
                {selectedInTabCount > 0 ? `Delete (${selectedInTabCount})` : 'Delete'}
              </button>
              <button
                type="button"
                disabled={deletingBatch}
                onClick={toggleDeleteMode}
                className="inline-flex items-center gap-1 rounded-sm border border-border-strong bg-canvas px-2.5 py-1 text-xs font-medium text-ink-secondary hover:border-accent hover:text-ink transition-colors whitespace-nowrap disabled:opacity-45 cursor-pointer"
              >
                Cancel
              </button>
            </>
          ) : (
            <>
              {activeTab === 'mcp' && !mcpFormOpen && (
                <>
                  <button
                    type="button"
                    onClick={() => openNewMcpForm('json')}
                    className="inline-flex items-center gap-1.5 rounded-sm border border-border-strong bg-canvas px-2.5 py-1 text-xs font-medium text-ink-secondary hover:border-accent hover:text-ink transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <FileJson className="h-3.5 w-3.5" />
                    Paste JSON
                  </button>
                  <button
                    type="button"
                    onClick={() => openNewMcpForm('form')}
                    className="kinetic-btn inline-flex items-center gap-1.5 bg-accent px-3 py-1 text-xs font-semibold text-accent-ink hover:bg-accent-hover whitespace-nowrap cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add MCP
                  </button>
                </>
              )}

              {activeTab === 'tools' && (
                <>
                  <button
                    type="button"
                    onClick={() => onOpenSettingsTab('policies')}
                    className="inline-flex items-center gap-1 rounded-sm border border-border-strong bg-canvas px-2.5 py-1 text-xs font-medium text-ink-secondary hover:border-accent hover:text-ink transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5" />
                    Permissions
                    <ArrowUpRight className="h-3 w-3" />
                  </button>
                  {!toolFormOpen && (
                    <button
                      type="button"
                      onClick={() => setToolFormOpen(true)}
                      className="kinetic-btn inline-flex items-center gap-1.5 bg-accent px-3 py-1 text-xs font-semibold text-accent-ink hover:bg-accent-hover whitespace-nowrap cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      New Tool
                    </button>
                  )}
                </>
              )}

              {activeTab === 'plugins' && !pluginFormOpen && (
                <button
                  type="button"
                  onClick={openNewPluginForm}
                  className="kinetic-btn inline-flex items-center gap-1.5 bg-accent px-3 py-1 text-xs font-semibold text-accent-ink hover:bg-accent-hover whitespace-nowrap cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  New Skill / Plugin
                </button>
              )}

              {activeTab === 'personas' && !personaFormOpen && (
                <button
                  type="button"
                  onClick={openNewPersonaForm}
                  className="kinetic-btn inline-flex items-center gap-1.5 bg-accent px-3 py-1 text-xs font-semibold text-accent-ink hover:bg-accent-hover whitespace-nowrap cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  New Persona
                </button>
              )}
            </>
          )}

          <button
            type="button"
            disabled={totalDeletableInTab === 0 || deletingBatch}
            aria-pressed={deleteMode}
            aria-label={deleteMode ? 'Exit delete mode' : 'Delete items'}
            title={
              totalDeletableInTab === 0
                ? 'No deletable items in this tab'
                : deleteMode
                  ? 'Exit delete mode'
                  : 'Select items to delete'
            }
            onClick={toggleDeleteMode}
            className={`inline-flex items-center justify-center rounded-sm border p-1.5 transition-colors shrink-0 disabled:opacity-35 cursor-pointer ${
              deleteMode
                ? 'border-status-err bg-status-err/15 text-status-err'
                : 'border-border-strong bg-canvas text-ink-muted hover:border-status-err hover:text-status-err'
            }`}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Inline Error Banner */}
      {localErrorBanner && (
        <div className="rounded-sm border border-status-err/50 bg-status-err/10 px-4 py-2.5 flex items-center justify-between gap-3 text-xs text-status-err">
          <span className="flex items-center gap-2">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            {localErrorBanner}
          </span>
          <button type="button" onClick={() => setLocalErrorBanner(null)} aria-label="Dismiss error">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 1: MCP SERVERS                                                  */}
      {/* =================================================================== */}
      {activeTab === 'mcp' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-ink-muted" />
              <input
                type="text"
                value={mcpSearch}
                onChange={(e) => setMcpSearch(e.target.value)}
                placeholder="Filter MCP servers..."
                className="w-full rounded-sm border border-border-strong bg-canvas pl-8 pr-7 py-1.5 text-xs text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none transition-colors"
              />
              {mcpSearch && (
                <button
                  type="button"
                  onClick={() => setMcpSearch('')}
                  aria-label="Clear filter"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-ink-muted hover:text-ink cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <div className="min-w-0">
              <PathLine
                label="MCP directory:"
                value={extPaths?.mcpsDir}
                copied={copiedKey === 'mcps'}
                onCopy={() => void handleCopy('mcps', extPaths?.mcpsDir)}
                onOpen={desktopCanOpen ? () => void handleOpenPath(extPaths?.mcpsDir) : undefined}
              />
            </div>
          </div>

          {mcpFormOpen && (
            <section className="kinetic-card rounded-sm border border-border-subtle bg-surface p-4 space-y-3 overflow-hidden">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <h3 className="kinetic-heading text-xs text-ink flex items-center gap-1.5">
                    <KineticSlashes size="xs" />
                    {editingMcpId ? `Edit ${mcpName}` : 'Add MCP Server'}
                  </h3>
                  {!editingMcpId && (
                    <div className="inline-flex rounded-sm border border-border-subtle hover:border-accent/70 bg-canvas p-0.5 text-[11px] transition-colors">
                      <button
                        type="button"
                        onClick={() => setMcpAddMode('form')}
                        className={`px-2 py-0.5 rounded-sm border transition-colors cursor-pointer ${
                          mcpAddMode === 'form'
                            ? 'border-accent bg-accent text-accent-ink font-semibold'
                            : 'border-transparent text-ink-muted hover:text-ink hover:border-accent/60'
                        }`}
                      >
                        Form
                      </button>
                      <button
                        type="button"
                        onClick={() => setMcpAddMode('json')}
                        className={`px-2 py-0.5 rounded-sm border transition-colors cursor-pointer ${
                          mcpAddMode === 'json'
                            ? 'border-accent bg-accent text-accent-ink font-semibold'
                            : 'border-transparent text-ink-muted hover:text-ink hover:border-accent/60'
                        }`}
                      >
                        JSON
                      </button>
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={closeMcpForm}
                  className="p-1 rounded-sm border border-transparent text-ink-muted hover:text-ink hover:border-accent hover:bg-elevated transition-colors cursor-pointer"
                  aria-label="Close"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {mcpAddMode === 'json' && !editingMcpId ? (
                <div className="space-y-2.5">
                  <textarea
                    rows={8}
                    value={mcpJsonDraft}
                    onChange={(e) => setMcpJsonDraft(e.target.value)}
                    spellCheck={false}
                    className="w-full rounded-sm border border-border-strong bg-canvas px-3 py-2 font-mono text-xs text-ink focus:border-accent focus:outline-none resize-y"
                  />
                  <div className="flex items-center justify-between gap-3">
                    <span className="font-mono text-[11px]">
                      {jsonPreview.error ? (
                        <span className="text-status-err">{jsonPreview.error}</span>
                      ) : (
                        <span className="text-ink-muted">
                          {jsonPreview.entries.length} server(s) detected
                        </span>
                      )}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={savingMcp || Boolean(jsonPreview.error) || jsonPreview.entries.length === 0}
                        onClick={() => void handleImportMcpJson(false)}
                        className="rounded-sm border border-border-strong bg-canvas px-3 py-1 text-xs font-medium text-ink-secondary hover:border-accent hover:text-ink transition-colors disabled:opacity-45 cursor-pointer"
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        disabled={savingMcp || Boolean(jsonPreview.error) || jsonPreview.entries.length === 0}
                        onClick={() => void handleImportMcpJson(true)}
                        className="kinetic-btn bg-accent px-3.5 py-1 text-xs font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-45 cursor-pointer"
                      >
                        Save &amp; Connect
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <form onSubmit={(e) => void handleSaveMcp(e, true)} className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                    <div className="sm:col-span-4">
                      <label className="block text-[11px] text-ink-muted mb-1">Name</label>
                      <input
                        type="text"
                        value={mcpName}
                        onChange={(e) => setMcpName(e.target.value)}
                        placeholder="filesystem"
                        className="w-full rounded-sm border border-border-strong bg-canvas px-2.5 py-1.5 text-xs text-ink focus:border-accent focus:outline-none"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] text-ink-muted mb-1">Type</label>
                      <select
                        value={mcpType}
                        onChange={(e) => setMcpType(e.target.value as 'stdio' | 'http')}
                        className="w-full rounded-sm border border-border-strong bg-canvas px-2 py-1.5 font-mono text-xs text-ink focus:border-accent focus:outline-none"
                      >
                        <option value="stdio">stdio</option>
                        <option value="http">http</option>
                      </select>
                    </div>
                    {mcpType === 'stdio' ? (
                      <div className="sm:col-span-6">
                        <label className="block text-[11px] text-ink-muted mb-1">Command</label>
                        <input
                          type="text"
                          value={mcpCommand}
                          onChange={(e) => setMcpCommand(e.target.value)}
                          placeholder="npx / uvx / python3 / node"
                          className="w-full rounded-sm border border-border-strong bg-canvas px-2.5 py-1.5 font-mono text-xs text-ink focus:border-accent focus:outline-none"
                        />
                      </div>
                    ) : (
                      <div className="sm:col-span-6">
                        <label className="block text-[11px] text-ink-muted mb-1">URL</label>
                        <input
                          type="url"
                          value={mcpUrl}
                          onChange={(e) => setMcpUrl(e.target.value)}
                          placeholder="http://127.0.0.1:8787/mcp"
                          className="w-full rounded-sm border border-border-strong bg-canvas px-2.5 py-1.5 font-mono text-xs text-ink focus:border-accent focus:outline-none"
                        />
                      </div>
                    )}
                  </div>

                  {mcpType === 'stdio' ? (
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                      <div className="sm:col-span-7">
                        <label className="block text-[11px] text-ink-muted mb-1">Arguments</label>
                        <input
                          type="text"
                          value={mcpArgs}
                          onChange={(e) => setMcpArgs(e.target.value)}
                          placeholder="-y @modelcontextprotocol/server-filesystem ."
                          className="w-full rounded-sm border border-border-strong bg-canvas px-2.5 py-1.5 font-mono text-xs text-ink focus:border-accent focus:outline-none"
                        />
                      </div>
                      <div className="sm:col-span-5">
                        <label className="block text-[11px] text-ink-muted mb-1">Env (KEY=VALUE)</label>
                        <textarea
                          rows={1}
                          value={mcpEnvText}
                          onChange={(e) => setMcpEnvText(e.target.value)}
                          placeholder="TOKEN=..."
                          className="w-full rounded-sm border border-border-strong bg-canvas px-2.5 py-1.5 font-mono text-xs text-ink focus:border-accent focus:outline-none resize-y"
                        />
                      </div>
                    </div>
                  ) : (
                    <div>
                      <label className="block text-[11px] text-ink-muted mb-1">Headers (Key: Value)</label>
                      <textarea
                        rows={1}
                        value={mcpHeadersText}
                        onChange={(e) => setMcpHeadersText(e.target.value)}
                        placeholder="Authorization: Bearer ..."
                        className="w-full rounded-sm border border-border-strong bg-canvas px-2.5 py-1.5 font-mono text-xs text-ink focus:border-accent focus:outline-none resize-y"
                      />
                    </div>
                  )}

                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      disabled={savingMcp || !mcpName.trim()}
                      onClick={(e) => void handleSaveMcp(e, false)}
                      className="rounded-sm border border-border-strong bg-canvas px-3 py-1 text-xs font-medium text-ink-secondary hover:border-accent hover:text-ink transition-colors disabled:opacity-45 cursor-pointer"
                    >
                      Save
                    </button>
                    <button
                      type="submit"
                      disabled={savingMcp || !mcpName.trim()}
                      className="kinetic-btn bg-accent px-3.5 py-1 text-xs font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-45 cursor-pointer"
                    >
                      Save &amp; Connect
                    </button>
                  </div>
                </form>
              )}
            </section>
          )}

          {filteredMcpList.length === 0 ? (
            <div className="kinetic-card rounded-sm border border-border-subtle bg-surface px-4 py-8 text-center text-xs text-ink-muted overflow-hidden">
              {mcpList.length === 0 ? 'No MCP servers configured.' : 'No MCP servers match your filter.'}
            </div>
          ) : (
            <div className="space-y-2">
              {filteredMcpList.map((srv) => {
                const rt = runtimeMap.get(srv.id);
                const isConnected = rt?.status === 'connected';
                const isError = rt?.status === 'error';
                const isBusy = mcpBusyId === srv.id;
                const expanded = !deleteMode && (Boolean(expandedServerIds[srv.id]) || isError);
                const isSelected = deleteMode && selectedDeleteKeys.has(srv.id);

                return (
                  <div
                    key={srv.id}
                    onClick={deleteMode ? () => toggleDeleteSelection(srv.id) : undefined}
                    className={`kinetic-card rounded-sm border overflow-hidden transition-colors ${
                      deleteMode
                        ? isSelected
                          ? 'border-status-err/75 bg-status-err/8 cursor-pointer'
                          : 'border-border-subtle bg-surface hover:border-status-err/50 cursor-pointer'
                        : isError
                          ? 'border-status-err/55 bg-surface hover:border-accent'
                          : 'border-border-subtle bg-surface hover:border-accent'
                    }`}
                  >
                    <div className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex items-start gap-2.5 min-w-0">
                        {deleteMode ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleDeleteSelection(srv.id);
                            }}
                            aria-label={`Select ${srv.name} for deletion`}
                            className={`mt-0.5 shrink-0 transition-colors ${
                              isSelected ? 'text-status-err' : 'text-ink-muted hover:text-status-err'
                            }`}
                          >
                            {isSelected ? (
                              <CheckSquare className="h-4 w-4" />
                            ) : (
                              <Square className="h-4 w-4" />
                            )}
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedServerIds((prev) => ({ ...prev, [srv.id]: !expanded }))
                            }
                            className="mt-0.5 text-ink-muted hover:text-ink shrink-0"
                            aria-label="Toggle server details"
                          >
                            {expanded ? (
                              <ChevronDown className="h-3.5 w-3.5" />
                            ) : (
                              <ChevronRight className="h-3.5 w-3.5" />
                            )}
                          </button>
                        )}
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                            <Plug className="h-3.5 w-3.5 text-accent-secondary shrink-0" />
                            <span className="font-semibold text-ink">{srv.name}</span>
                            <span aria-hidden="true" className="text-border-strong">·</span>
                            {isConnected ? (
                              <span className="inline-flex items-center gap-1 font-medium text-status-ok">
                                <CheckCircle2 className="h-3 w-3" />
                                Connected ({rt?.tools.length || 0})
                              </span>
                            ) : isError ? (
                              <span className="inline-flex items-center gap-1 font-medium text-status-err">
                                <AlertTriangle className="h-3 w-3" />
                                Error
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-ink-muted">
                                <CircleOff className="h-3 w-3" />
                                Inactive
                              </span>
                            )}
                            <span aria-hidden="true" className="text-border-strong">·</span>
                            <span className="font-mono text-[11px] text-ink-muted">{srv.type}</span>
                            {rt?.lastCheckedAt && (
                              <>
                                <span aria-hidden="true" className="text-border-strong">·</span>
                                <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                                  {formatTimestamp(rt.lastCheckedAt)}
                                </span>
                              </>
                            )}
                          </div>
                          <div className="mt-0.5 font-mono text-[11px] text-ink-muted truncate">
                            {srv.type === 'stdio'
                              ? `${srv.command || ''} ${formatArgsString(srv.args)}`
                              : srv.url || ''}
                          </div>
                        </div>
                      </div>

                      {!deleteMode && (
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleToggleMcpConnect(srv, isConnected)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs transition-colors whitespace-nowrap disabled:opacity-45 cursor-pointer ${
                              isConnected
                                ? 'rounded-sm border border-border-strong bg-canvas font-medium text-ink-secondary hover:border-status-warn hover:text-status-warn'
                                : isError
                                  ? 'rounded-sm bg-status-err font-semibold text-white hover:opacity-90'
                                  : 'kinetic-btn bg-accent font-semibold text-accent-ink hover:bg-accent-hover'
                            }`}
                          >
                            {isBusy ? (
                              <RefreshCw className="h-3 w-3 animate-spin" />
                            ) : isConnected ? (
                              <PowerOff className="h-3 w-3" />
                            ) : (
                              <Power className="h-3 w-3" />
                            )}
                            {isBusy ? 'Connecting' : isConnected ? 'Disconnect' : isError ? 'Retry' : 'Connect'}
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditMcpForm(srv)}
                            className="p-1.5 rounded-sm border border-transparent text-ink-muted hover:text-ink hover:border-accent hover:bg-elevated transition-colors cursor-pointer"
                            title="Edit"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                    </div>

                    {isError && rt && (
                      <div className="border-t border-status-err/30 bg-status-err/5 px-4 py-3 space-y-2 text-xs">
                        <pre className="font-mono text-[11px] text-status-err bg-code-bg rounded-sm px-3 py-2 whitespace-pre-wrap break-words">
                          {rt.error || 'Connection error'}
                          {rt.exitCode !== undefined && rt.exitCode !== null ? ` (exit ${rt.exitCode})` : ''}
                        </pre>
                        {rt.hint && <p className="text-ink-secondary">{rt.hint}</p>}
                        {rt.stderr && rt.stderr.length > 0 && (
                          <div className="space-y-1">
                            <div className="flex items-center gap-1 text-[11px] text-ink-muted">
                              <Terminal className="h-3 w-3" />
                              stderr
                            </div>
                            <pre className="font-mono text-[11px] text-ink-muted bg-code-bg rounded-sm px-3 py-2 max-h-32 overflow-y-auto whitespace-pre-wrap break-words">
                              {rt.stderr.join('\n')}
                            </pre>
                          </div>
                        )}
                      </div>
                    )}

                    {isConnected && expanded && rt && (
                      <div className="border-t border-border-subtle bg-canvas/50 px-4 py-2.5">
                        {rt.tools.length === 0 ? (
                          <span className="text-xs text-ink-muted">0 tools exposed.</span>
                        ) : (
                          <div className="divide-y divide-border-subtle/70">
                            {rt.tools.map((tool) => (
                              <div
                                key={tool.namespacedName}
                                className="py-1.5 first:pt-0 last:pb-0 flex items-baseline justify-between gap-3 text-xs"
                              >
                                <span className="font-mono font-medium text-ink shrink-0">
                                  /{srv.id}:{tool.name}
                                </span>
                                <span className="text-ink-muted truncate">{tool.description}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 2: TOOLS (UNIFIED BUILT-IN + CUSTOM)                            */}
      {/* =================================================================== */}
      {activeTab === 'tools' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-ink-muted" />
              <input
                type="text"
                value={toolSearch}
                onChange={(e) => setToolSearch(e.target.value)}
                placeholder="Filter tools..."
                className="w-full rounded-sm border border-border-strong bg-canvas pl-8 pr-7 py-1.5 text-xs text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none transition-colors"
              />
              {toolSearch && (
                <button
                  type="button"
                  onClick={() => setToolSearch('')}
                  aria-label="Clear filter"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-ink-muted hover:text-ink cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <div className="min-w-0">
              <PathLine
                label="Tools directory:"
                value={extPaths?.toolsDir}
                copied={copiedKey === 'tools'}
                onCopy={() => void handleCopy('tools', extPaths?.toolsDir)}
                onOpen={desktopCanOpen ? () => void handleOpenPath(extPaths?.toolsDir) : undefined}
              />
            </div>
          </div>

          {toolFormOpen && (
            <section className="kinetic-card rounded-sm border border-border-subtle bg-surface p-4 space-y-3 overflow-hidden">
              <div className="flex items-center justify-between">
                <h3 className="kinetic-heading text-xs text-ink flex items-center gap-1.5">
                  <KineticSlashes size="xs" />
                  New Tool Script
                </h3>
                <button
                  type="button"
                  onClick={() => setToolFormOpen(false)}
                  className="p-1 rounded-sm border border-transparent text-ink-muted hover:text-ink hover:border-accent hover:bg-elevated transition-colors cursor-pointer"
                  aria-label="Close"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <form onSubmit={(e) => void handleSaveCustomTool(e)} className="space-y-2.5">
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                  <div className="sm:col-span-4">
                    <label className="block text-[11px] text-ink-muted mb-1">Name</label>
                    <input
                      type="text"
                      value={toolName}
                      onChange={(e) => setToolName(e.target.value)}
                      placeholder="my-tool"
                      className="w-full rounded-sm border border-border-strong bg-canvas px-2.5 py-1.5 font-mono text-xs text-ink focus:border-accent focus:outline-none"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] text-ink-muted mb-1">Type</label>
                    <select
                      value={toolLang}
                      onChange={(e) => setToolLang(e.target.value as 'sh' | 'py' | 'js')}
                      className="w-full rounded-sm border border-border-strong bg-canvas px-2 py-1.5 font-mono text-xs text-ink focus:border-accent focus:outline-none"
                    >
                      <option value="sh">.sh</option>
                      <option value="py">.py</option>
                      <option value="js">.js</option>
                    </select>
                  </div>
                  <div className="sm:col-span-6">
                    <label className="block text-[11px] text-ink-muted mb-1">Description</label>
                    <input
                      type="text"
                      value={toolDesc}
                      onChange={(e) => setToolDesc(e.target.value)}
                      placeholder="Short description"
                      className="w-full rounded-sm border border-border-strong bg-canvas px-2.5 py-1.5 text-xs text-ink focus:border-accent focus:outline-none"
                    />
                  </div>
                </div>

                <textarea
                  rows={6}
                  value={toolCode}
                  onChange={(e) => setToolCode(e.target.value)}
                  spellCheck={false}
                  placeholder="Script body..."
                  className="w-full rounded-sm border border-border-strong bg-canvas px-3 py-2 font-mono text-xs text-ink focus:border-accent focus:outline-none resize-y"
                />

                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setToolFormOpen(false)}
                    className="rounded-sm border border-border-strong bg-canvas px-3 py-1 text-xs font-medium text-ink-secondary hover:border-accent hover:text-ink transition-colors cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingTool || !toolName.trim() || !toolCode.trim()}
                    className="kinetic-btn bg-accent px-3.5 py-1 text-xs font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-45 cursor-pointer"
                  >
                    Save
                  </button>
                </div>
              </form>
            </section>
          )}

          {unifiedTools.length === 0 ? (
            <div className="kinetic-card rounded-sm border border-border-subtle bg-surface px-4 py-8 text-center text-xs text-ink-muted overflow-hidden">
              No tools match your filter.
            </div>
          ) : (
            <div className="space-y-2">
              {unifiedTools.map((entry) => {
                const isActive = !disabledSet.has(entry.name);
                const blockNote =
                  entry.kind === 'builtin' ? actionBlockNote(entry.permissionAction) : null;
                const isDeletable = entry.kind === 'custom';
                const deleteKey = entry.kind === 'custom' ? entry.tool.filePath : '';
                const isSelected = deleteMode && isDeletable && selectedDeleteKeys.has(deleteKey);

                return (
                  <div
                    key={entry.key}
                    onClick={
                      deleteMode && isDeletable ? () => toggleDeleteSelection(deleteKey) : undefined
                    }
                    className={`kinetic-card rounded-sm border overflow-hidden transition-colors ${
                      deleteMode
                        ? isDeletable
                          ? isSelected
                            ? 'border-status-err/75 bg-status-err/8 cursor-pointer'
                            : 'border-border-subtle bg-surface hover:border-status-err/50 cursor-pointer'
                          : 'border-border-subtle bg-surface opacity-45'
                        : isActive
                          ? 'border-border-subtle bg-surface hover:border-accent'
                          : 'border-border-subtle bg-surface/65 opacity-65 hover:border-accent'
                    }`}
                  >
                    <div className="px-4 py-3 flex items-center justify-between gap-4">
                      <div className="flex items-start gap-2.5 min-w-0">
                        {deleteMode && (
                          <div className="mt-0.5 w-4 shrink-0 flex items-center justify-center">
                            {isDeletable ? (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  toggleDeleteSelection(deleteKey);
                                }}
                                aria-label={`Select ${entry.name} for deletion`}
                                className={`transition-colors ${
                                  isSelected
                                    ? 'text-status-err'
                                    : 'text-ink-muted hover:text-status-err'
                                }`}
                              >
                                {isSelected ? (
                                  <CheckSquare className="h-4 w-4" />
                                ) : (
                                  <Square className="h-4 w-4" />
                                )}
                              </button>
                            ) : null}
                          </div>
                        )}
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-x-2 text-xs">
                            {entry.kind === 'custom' ? (
                              <FileCode2
                                className={`h-3.5 w-3.5 shrink-0 ${isActive ? 'text-accent-secondary' : 'text-ink-muted'}`}
                              />
                            ) : (
                              <Wrench
                                className={`h-3.5 w-3.5 shrink-0 ${isActive ? 'text-accent-secondary' : 'text-ink-muted'}`}
                              />
                            )}
                            <span
                              className={`font-mono font-semibold ${isActive ? 'text-ink' : 'text-ink-muted line-through'}`}
                            >
                              /{entry.name}
                            </span>
                            <span aria-hidden="true" className="text-border-strong">·</span>
                            {entry.kind === 'custom' ? (
                              <>
                                <span className="font-mono text-[11px] text-ink-muted">custom</span>
                                <span aria-hidden="true" className="text-border-strong">·</span>
                                <span className="font-mono text-[11px] text-ink-muted">
                                  {entry.tool.filePath}
                                </span>
                                <span aria-hidden="true" className="text-border-strong">·</span>
                                <span className="font-mono text-[11px] text-ink-muted">
                                  {entry.tool.runtime}
                                </span>
                              </>
                            ) : (
                              <>
                                <span
                                  className={`font-mono text-[11px] ${
                                    entry.category === 'Swarm Coordination'
                                      ? 'text-accent font-semibold uppercase tracking-wider'
                                      : 'text-ink-muted'
                                  }`}
                                >
                                  {entry.category === 'Swarm Coordination' ? 'swarm' : 'built-in'}
                                </span>
                                <span aria-hidden="true" className="text-border-strong">·</span>
                                <span className="font-mono text-[11px] text-ink-muted">
                                  {entry.modes.join(' + ')}
                                </span>
                              </>
                            )}
                          </div>
                          <p className="text-xs text-ink-muted pl-5.5">{entry.description}</p>
                          {isActive && blockNote && (
                            <div className="text-[11px] text-status-warn flex items-center gap-1 pl-5.5">
                              <AlertTriangle className="h-3 w-3 shrink-0" />
                              <span>{blockNote}</span>
                            </div>
                          )}
                        </div>
                      </div>

                      {!deleteMode && (
                        <div className="flex items-center gap-2.5 shrink-0">
                          <PillSwitch
                            variant="inline"
                            compact
                            checked={isActive}
                            ariaLabel={`Toggle ${entry.name}`}
                            onChange={() => void handleToggleToolEnabled(entry.name)}
                          />
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 3: SKILLS + PLUGINS                                             */}
      {/* =================================================================== */}
      {activeTab === 'plugins' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-ink-muted" />
              <input
                type="text"
                value={pluginSearch}
                onChange={(e) => setPluginSearch(e.target.value)}
                placeholder="Filter skills & plugins..."
                className="w-full rounded-sm border border-border-strong bg-canvas pl-8 pr-7 py-1.5 text-xs text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none transition-colors"
              />
              {pluginSearch && (
                <button
                  type="button"
                  onClick={() => setPluginSearch('')}
                  aria-label="Clear filter"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-ink-muted hover:text-ink cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <div className="min-w-0">
              <PathLine
                label="Skills + Plugins directory:"
                value={extPaths?.pluginsDir}
                copied={copiedKey === 'plugins'}
                onCopy={() => void handleCopy('plugins', extPaths?.pluginsDir)}
                onOpen={desktopCanOpen ? () => void handleOpenPath(extPaths?.pluginsDir) : undefined}
              />
            </div>
          </div>

          {pluginFormOpen && (
            <section className="kinetic-card rounded-sm border border-border-subtle bg-surface p-4 space-y-3 overflow-hidden">
              <div className="flex items-center justify-between">
                <h3 className="kinetic-heading text-xs text-ink flex items-center gap-1.5">
                  <KineticSlashes size="xs" />
                  {editingPluginId ? `Edit /${pluginName}` : 'New Skill / Plugin'}
                </h3>
                <button
                  type="button"
                  onClick={() => {
                    setPluginFormOpen(false);
                    setEditingPluginId(null);
                  }}
                  className="p-1 rounded-sm border border-transparent text-ink-muted hover:text-ink hover:border-accent hover:bg-elevated transition-colors cursor-pointer"
                  aria-label="Close"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <form onSubmit={(e) => void handleSavePlugin(e)} className="space-y-2.5">
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                  <div className="sm:col-span-4">
                    <label className="block text-[11px] text-ink-muted mb-1">Command</label>
                    <div className="relative">
                      <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 font-mono text-xs text-accent">
                        /
                      </span>
                      <input
                        type="text"
                        value={pluginName}
                        onChange={(e) => setPluginName(e.target.value)}
                        placeholder="review"
                        className="w-full rounded-sm border border-border-strong bg-canvas pl-6 pr-2.5 py-1.5 font-mono text-xs text-ink focus:border-accent focus:outline-none"
                      />
                    </div>
                  </div>
                  <div className="sm:col-span-8">
                    <label className="block text-[11px] text-ink-muted mb-1">Description</label>
                    <input
                      type="text"
                      value={pluginDesc}
                      onChange={(e) => setPluginDesc(e.target.value)}
                      placeholder="Short description"
                      className="w-full rounded-sm border border-border-strong bg-canvas px-2.5 py-1.5 text-xs text-ink focus:border-accent focus:outline-none"
                    />
                  </div>
                </div>

                <textarea
                  rows={4}
                  value={pluginTemplate}
                  onChange={(e) => setPluginTemplate(e.target.value)}
                  placeholder="Prompt template..."
                  className="w-full rounded-sm border border-border-strong bg-canvas px-3 py-2 text-xs text-ink focus:border-accent focus:outline-none resize-y"
                />

                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setPluginFormOpen(false);
                      setEditingPluginId(null);
                    }}
                    className="rounded-sm border border-border-strong bg-canvas px-3 py-1 text-xs font-medium text-ink-secondary hover:border-accent hover:text-ink transition-colors cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingPlugin || !pluginName.trim() || !pluginTemplate.trim()}
                    className="kinetic-btn bg-accent px-3.5 py-1 text-xs font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-45 cursor-pointer"
                  >
                    Save
                  </button>
                </div>
              </form>
            </section>
          )}

          {filteredSlashPlugins.length === 0 ? (
            <div className="kinetic-card rounded-sm border border-border-subtle bg-surface px-4 py-8 text-center text-xs text-ink-muted overflow-hidden">
              {slashPlugins.length === 0
                ? 'No skills or plugins configured.'
                : 'No skills or plugins match your filter.'}
            </div>
          ) : (
            <div className="space-y-2">
              {filteredSlashPlugins.map((cmd) => {
                const isSelected = deleteMode && selectedDeleteKeys.has(cmd.id);
                return (
                  <div
                    key={cmd.id}
                    onClick={deleteMode ? () => toggleDeleteSelection(cmd.id) : undefined}
                    className={`kinetic-card rounded-sm border overflow-hidden transition-colors ${
                      deleteMode
                        ? isSelected
                          ? 'border-status-err/75 bg-status-err/8 cursor-pointer'
                          : 'border-border-subtle bg-surface hover:border-status-err/50 cursor-pointer'
                        : 'border-border-subtle bg-surface hover:border-accent'
                    }`}
                  >
                    <div className="px-4 py-3 flex items-start justify-between gap-4">
                      <div className="flex items-start gap-2.5 min-w-0">
                        {deleteMode && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleDeleteSelection(cmd.id);
                            }}
                            aria-label={`Select /${cmd.name} for deletion`}
                            className={`mt-0.5 shrink-0 transition-colors ${
                              isSelected ? 'text-status-err' : 'text-ink-muted hover:text-status-err'
                            }`}
                          >
                            {isSelected ? (
                              <CheckSquare className="h-4 w-4" />
                            ) : (
                              <Square className="h-4 w-4" />
                            )}
                          </button>
                        )}
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-x-2 text-xs">
                            <Slash className="h-3.5 w-3.5 text-accent-secondary shrink-0" />
                            <span className="font-mono font-semibold text-ink">/{cmd.name}</span>
                            <span aria-hidden="true" className="text-border-strong">·</span>
                            <span className="text-ink-secondary">{cmd.description}</span>
                          </div>
                          <p className="text-xs text-ink-muted font-mono line-clamp-1 pl-5.5">
                            {cmd.promptTemplate}
                          </p>
                        </div>
                      </div>

                      {!deleteMode && (
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => openEditPluginForm(cmd)}
                            className="p-1.5 rounded-sm border border-transparent text-ink-muted hover:text-ink hover:border-accent hover:bg-elevated transition-colors cursor-pointer"
                            title="Edit"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 4: PERSONAS (SYSTEM PROMPT REFINEMENTS)                         */}
      {/* =================================================================== */}
      {activeTab === 'personas' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-ink-muted" />
              <input
                type="text"
                value={personaSearch}
                onChange={(e) => setPersonaSearch(e.target.value)}
                placeholder="Filter personas..."
                className="w-full rounded-sm border border-border-strong bg-canvas pl-8 pr-7 py-1.5 text-xs text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none transition-colors"
              />
              {personaSearch && (
                <button
                  type="button"
                  onClick={() => setPersonaSearch('')}
                  aria-label="Clear filter"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-ink-muted hover:text-ink cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <div className="text-xs text-ink-muted font-mono">
              Shift+Tab in Workspace <span aria-hidden="true">·</span> Refines Build &amp; Plan system prompt
            </div>
          </div>

          {personaFormOpen && (
            <section className="kinetic-card rounded-sm border border-border-subtle bg-surface p-4 space-y-3 overflow-hidden">
              <div className="flex items-center justify-between">
                <h3 className="kinetic-heading text-xs text-ink flex items-center gap-1.5">
                  <KineticSlashes size="xs" />
                  {editingPersonaId ? `Edit ${personaName}` : 'New Persona'}
                </h3>
                <button
                  type="button"
                  onClick={() => {
                    setPersonaFormOpen(false);
                    setEditingPersonaId(null);
                  }}
                  className="p-1 rounded-sm border border-transparent text-ink-muted hover:text-ink hover:border-accent hover:bg-elevated transition-colors cursor-pointer"
                  aria-label="Close"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <form onSubmit={(e) => void handleSavePersona(e)} className="space-y-2.5">
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                  <div className="sm:col-span-4">
                    <label className="block text-[11px] text-ink-muted mb-1">Persona Name</label>
                    <input
                      type="text"
                      value={personaName}
                      onChange={(e) => setPersonaName(e.target.value)}
                      placeholder="e.g. NetAdmin"
                      className="w-full rounded-sm border border-border-strong bg-canvas px-2.5 py-1.5 text-xs text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
                    />
                  </div>
                  <div className="sm:col-span-5">
                    <label className="block text-[11px] text-ink-muted mb-1">Description</label>
                    <input
                      type="text"
                      value={personaDesc}
                      onChange={(e) => setPersonaDesc(e.target.value)}
                      placeholder="Short domain focus"
                      className="w-full rounded-sm border border-border-strong bg-canvas px-2.5 py-1.5 text-xs text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] text-ink-muted mb-1">Preferred Model</label>
                    <select
                      value={personaModel}
                      onChange={(e) => setPersonaModel(e.target.value)}
                      className="w-full rounded-sm border border-border-strong bg-canvas px-2 py-1.5 font-mono text-xs text-ink focus:border-accent focus:outline-none"
                    >
                      <option value="">Keep active model</option>
                      {modelAliases.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] text-ink-muted mb-1">
                    System Prompt Refinement (layered onto Build or Plan without changing mode)
                  </label>
                  <textarea
                    rows={4}
                    value={personaPrompt}
                    onChange={(e) => setPersonaPrompt(e.target.value)}
                    placeholder='e.g. "You are a systems engineer focused on profiling local llama.cpp KV-cache memory, parallel slots, and concurrency bugs..."'
                    className="w-full rounded-sm border border-border-strong bg-canvas px-3 py-2 text-xs text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none resize-y"
                  />
                </div>

                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setPersonaFormOpen(false);
                      setEditingPersonaId(null);
                    }}
                    className="rounded-sm border border-border-strong bg-canvas px-3 py-1 text-xs font-medium text-ink-secondary hover:border-accent hover:text-ink transition-colors cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingPersona || !personaName.trim() || !personaPrompt.trim()}
                    className="kinetic-btn bg-accent px-3.5 py-1 text-xs font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-45 cursor-pointer"
                  >
                    Save
                  </button>
                </div>
              </form>
            </section>
          )}

          {filteredPersonas.length === 0 ? (
            <div className="kinetic-card rounded-sm border border-border-subtle bg-surface px-4 py-8 text-center text-xs text-ink-muted overflow-hidden">
              {personas.length === 0
                ? 'No personas configured.'
                : 'No personas match your filter.'}
            </div>
          ) : (
            <div className="space-y-2">
              {filteredPersonas.map((persona) => {
                const isCustom = !persona.builtIn;
                const isSelected = deleteMode && isCustom && selectedDeleteKeys.has(persona.id);
                return (
                  <div
                    key={persona.id}
                    onClick={
                      deleteMode && isCustom
                        ? () => toggleDeleteSelection(persona.id)
                        : undefined
                    }
                    className={`kinetic-card rounded-sm border overflow-hidden transition-colors ${
                      deleteMode
                        ? isCustom
                          ? isSelected
                            ? 'border-status-err/75 bg-status-err/8 cursor-pointer'
                            : 'border-border-subtle bg-surface hover:border-status-err/50 cursor-pointer'
                          : 'border-border-subtle bg-surface opacity-45'
                        : 'border-border-subtle bg-surface hover:border-accent'
                    }`}
                  >
                    <div className="px-4 py-3 flex items-start justify-between gap-4">
                      <div className="flex items-start gap-2.5 min-w-0">
                        {deleteMode && (
                          isCustom ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleDeleteSelection(persona.id);
                              }}
                              aria-label={`Select ${persona.name} for deletion`}
                              className={`mt-0.5 shrink-0 transition-colors ${
                                isSelected ? 'text-status-err' : 'text-ink-muted hover:text-status-err'
                              }`}
                            >
                              {isSelected ? (
                                <CheckSquare className="h-4 w-4" />
                              ) : (
                                <Square className="h-4 w-4" />
                              )}
                            </button>
                          ) : (
                            <span className="mt-0.5 w-4 h-4 shrink-0" aria-hidden="true" />
                          )
                        )}
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-x-2 text-xs">
                            <UserCog className="h-3.5 w-3.5 text-accent-secondary shrink-0" />
                            <span className="font-semibold text-ink">{persona.name}</span>
                            <span aria-hidden="true" className="text-border-strong">·</span>
                            <span className="font-mono text-[11px] text-ink-muted">
                              {persona.builtIn ? 'built-in' : 'custom'}
                            </span>
                            {persona.modelAlias && (
                              <>
                                <span aria-hidden="true" className="text-border-strong">·</span>
                                <span className="font-mono text-[11px] text-ink-muted">
                                  {persona.modelAlias}
                                </span>
                              </>
                            )}
                            <span aria-hidden="true" className="text-border-strong">·</span>
                            <span className="text-ink-secondary">{persona.description}</span>
                          </div>
                          <p className="text-xs text-ink-muted font-mono line-clamp-2 pl-5.5">
                            {persona.systemPrompt}
                          </p>
                        </div>
                      </div>

                      {!deleteMode && (
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => openEditPersonaForm(persona)}
                            className="p-1.5 rounded-sm border border-transparent text-ink-muted hover:text-ink hover:border-accent hover:bg-elevated transition-colors cursor-pointer"
                            title={`Edit ${persona.name}`}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

    </div>
  );
}
