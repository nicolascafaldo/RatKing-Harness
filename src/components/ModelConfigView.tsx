import React, { useMemo, useState } from 'react';
import {
  Play,
  Square,
  SlidersHorizontal,
  Trash2,
  Copy,
  Check,
  Search,
  ChevronDown,
  ChevronUp,
  CopyPlus,
  RefreshCw,
  CloudDownload,
  Plus,
  ShieldCheck,
  ShieldAlert,
  AlertTriangle,
} from 'lucide-react';
import type {
  DaemonConfig,
  GgufSecurityReport,
  HostTelemetrySnapshot,
  LocalGgufFile,
  LocalScanResult,
  ModelEntry,
  PullJob,
  PullMethod,
  RuntimeStatus,
} from '../../shared/types';
import {
  buildClientCommandPreview,
  formatBytes,
  formatCountdown,
  formatCtx,
  formatKeepAlive,
  formatTimestamp,
  summarizeAdvancedFlags,
} from '../utils/format';
import { formatCliArgv } from '../../shared/cliArgs';
import { KineticSlashes } from './LlameroMark';
import { GgufSecurityPanel } from './GgufSecurityPanel';
import { GgufScanToggle } from './GgufScanToggle';
import { HuggingFaceView } from './HuggingFaceView';

interface ModelConfigViewProps {
  config: DaemonConfig;
  status: RuntimeStatus;
  telemetry: HostTelemetrySnapshot | null;
  localScan: LocalScanResult | null;
  pulls: PullJob[];
  onStartPull: (payload: {
    repoId: string;
    filePath: string;
    quant: string;
    alias: string;
    method: PullMethod;
    sizeBytes: number;
    scanAfterPull?: boolean;
    pipelineTag?: string | null;
  }) => Promise<void>;
  onCancelPull: (id: string) => Promise<void>;
  onRescanLocal: () => Promise<void>;
  onUpdateModelsDir: (dir: string) => Promise<void>;
  onToggleGgufScan: (enabled: boolean) => Promise<void>;
  onRegisterLocalFile: (file: LocalGgufFile) => void;
  onEditModel: (model: ModelEntry) => void;
  onDuplicateModel: (model: ModelEntry) => void;
  onCreateModel: () => void;
  onDeleteModel: (alias: string) => Promise<void>;
  onLoadModel: (alias: string) => Promise<void>;
  onUnloadActive: () => Promise<void>;
}

function MiniSparkline({ values }: { values: number[] }) {
  const width = 180;
  const height = 28;
  const padded = values.length >= 2 ? values : [values[0] ?? 0, values[0] ?? 0];
  const stepX = width / Math.max(1, padded.length - 1);

  const coords = padded.map((v, i) => {
    const clamped = Math.max(0, Math.min(100, v));
    const x = Number((i * stepX).toFixed(1));
    const y = Number((height - (clamped / 100) * (height - 4) - 2).toFixed(1));
    return { x, y };
  });

  const linePath = coords.map((c, i) => `${i === 0 ? 'M' : 'L'}${c.x},${c.y}`).join(' ');

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="w-full h-7 overflow-visible text-accent"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <path
        d={linePath}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
        opacity="0.75"
      />
    </svg>
  );
}

export function ModelConfigView({
  config,
  status,
  telemetry,
  localScan,
  pulls,
  onStartPull,
  onCancelPull,
  onRescanLocal,
  onUpdateModelsDir,
  onToggleGgufScan,
  onRegisterLocalFile,
  onEditModel,
  onDuplicateModel,
  onCreateModel,
  onDeleteModel,
  onLoadModel,
  onUnloadActive,
}: ModelConfigViewProps) {
  const [activeTab, setActiveTab] = useState<'models' | 'huggingface' | 'local' | 'security' | 'swaps'>('models');
  const activePullCount = useMemo(
    () => pulls.filter((p) => p.status === 'downloading').length,
    [pulls]
  );
  const [focusedSecurityPath, setFocusedSecurityPath] = useState<string | null>(null);
  const [scanningSinglePath, setScanningSinglePath] = useState<string | null>(null);
  const [togglingScan, setTogglingScan] = useState(false);
  const [search, setSearch] = useState('');
  const [copiedAlias, setCopiedAlias] = useState<string | null>(null);
  const [expandedAlias, setExpandedAlias] = useState<string | null>(null);
  const [pendingAlias, setPendingAlias] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  const [showActiveCmd, setShowActiveCmd] = useState(false);
  const [copiedActiveCmd, setCopiedActiveCmd] = useState(false);

  const [dirInput, setDirInput] = useState(config.modelsDir);
  const [scanning, setScanning] = useState(false);

  const models = useMemo(() => Object.values(config.models), [config.models]);
  const aliases = useMemo(() => Object.keys(config.models), [config.models]);
  const localFiles = localScan?.files || [];
  const localSecurityReports = useMemo(
    () =>
      localFiles
        .map((f) => f.securityScan)
        .filter((r): r is GgufSecurityReport => Boolean(r)),
    [localFiles]
  );
  const securityByAlias = useMemo(() => {
    const map = new Map<string, GgufSecurityReport>();
    for (const file of localFiles) {
      if (!file.securityScan) continue;
      for (const alias of file.registeredAliases) {
        map.set(alias, file.securityScan);
      }
    }
    return map;
  }, [localFiles]);
  const flaggedSecurityCount = useMemo(
    () => localSecurityReports.filter((r) => r.verdict !== 'clean').length,
    [localSecurityReports]
  );
  const activeModel = status.activeAlias ? config.models[status.activeAlias] : null;
  const activeCmdText = status.lastCommand ? formatCliArgv(status.lastCommand) : null;

  const openSecurityForFile = (filePath: string) => {
    setFocusedSecurityPath(filePath);
    setActiveTab('security');
  };

  const [quickSwapAlias, setQuickSwapAlias] = useState(aliases[0] || '');
  const resolvedSwapAlias = aliases.includes(quickSwapAlias) ? quickSwapAlias : aliases[0] || '';

  const filteredModels = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return models;
    return models.filter(
      (m) =>
        m.alias.toLowerCase().includes(q) ||
        m.description.toLowerCase().includes(q) ||
        (m.hfRepo && m.hfRepo.toLowerCase().includes(q)) ||
        m.ggufPath.toLowerCase().includes(q)
    );
  }, [models, search]);

  const ramHistory = useMemo(
    () => (telemetry?.history || []).map((p) => p.ramUsedPct),
    [telemetry?.history]
  );
  const cpuHistory = useMemo(
    () => (telemetry?.history || []).map((p) => p.cpuPct),
    [telemetry?.history]
  );

  const keepAlivePct = useMemo(() => {
    if (status.state !== 'running') return 0;
    if (status.keepAliveSec === null || status.keepAliveSec < 0) return 100;
    if (status.keepAliveSec === 0) return 0;
    if (status.inFlightRequests > 0) return 100;
    if (status.idleRemainingSec === null) return 100;
    return Math.max(
      0,
      Math.min(100, Math.round((status.idleRemainingSec / status.keepAliveSec) * 100))
    );
  }, [status]);

  const handleLoad = async (alias: string) => {
    setPendingAlias(alias);
    try {
      await onLoadModel(alias);
    } finally {
      setPendingAlias(null);
    }
  };

  const handleCopyCmd = async (model: ModelEntry) => {
    const cmd = buildClientCommandPreview(config, model);
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedAlias(model.alias);
      setTimeout(() => setCopiedAlias(null), 1600);
    } catch {
      // ignore
    }
  };

  const handleCopyActiveCmd = async () => {
    if (!activeCmdText) return;
    try {
      await navigator.clipboard.writeText(activeCmdText);
      setCopiedActiveCmd(true);
      setTimeout(() => setCopiedActiveCmd(false), 1600);
    } catch {
      // ignore
    }
  };

  const handleSaveAndScanDir = async (e: React.FormEvent) => {
    e.preventDefault();
    setScanning(true);
    try {
      if (dirInput.trim() && dirInput.trim() !== config.modelsDir) {
        await onUpdateModelsDir(dirInput.trim());
      }
      await onRescanLocal();
    } finally {
      setScanning(false);
    }
  };

  const handleToggleScanSetting = async (next: boolean) => {
    setTogglingScan(true);
    try {
      await onToggleGgufScan(next);
    } finally {
      setTogglingScan(false);
    }
  };

  const handleScanSingleLocalFile = async (file: LocalGgufFile) => {
    setScanningSinglePath(file.relativePath);
    try {
      const res = await fetch('/api/security/gguf-scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filePath: file.relativePath, force: true }),
      });
      if (res.ok) {
        await onRescanLocal();
      }
    } finally {
      setScanningSinglePath(null);
    }
  };

  const stateLabel =
    status.state === 'running'
      ? 'Running'
      : status.state === 'starting'
        ? 'Starting'
        : status.state === 'stopping'
          ? 'Stopping'
          : status.state === 'error'
            ? 'Error'
            : 'Idle';

  const stateColor =
    status.state === 'running'
      ? 'text-status-ok'
      : status.state === 'starting' || status.state === 'stopping'
        ? 'text-status-warn'
        : status.state === 'error'
          ? 'text-status-err'
          : 'text-ink-muted';

  return (
    <div className="space-y-8">
      {/* 1. Active Runtime & Hardware Resources */}
      <section className="space-y-2.5">
        <div className="flex items-baseline justify-between gap-4">
          <h2 className="kinetic-heading text-sm text-ink flex items-center gap-2">
            <span>Active Runtime &amp; System Resources</span>
            <KineticSlashes size="xs" />
          </h2>
          <span className="font-mono text-[11px] text-ink-muted tabular-nums">
            127.0.0.1:{status.upstreamPort}
            {status.pid ? ` / PID ${status.pid}` : ''}
          </span>
        </div>

        <div className="kinetic-card rounded-sm border border-border-subtle bg-surface overflow-hidden">
          {/* Active Model Row */}
          <div className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="min-w-0 space-y-1">
              <div className="flex items-center gap-2 text-xs">
                <span className={`font-medium ${stateColor}`}>{stateLabel}</span>
                {activeModel && (
                  <>
                    <span aria-hidden="true" className="text-accent/55">/</span>
                    <span className="font-mono text-ink-muted tabular-nums">
                      -ngl {activeModel.llamaArgs.ngl} / {formatCtx(activeModel.llamaArgs.ctxSize)} ctx / KV {activeModel.llamaArgs.cacheTypeK}
                    </span>
                  </>
                )}
              </div>

              <div className="kinetic-heading text-xl text-ink truncate">
                {status.activeAlias || status.targetAlias || 'No model loaded'}
              </div>

              {status.state === 'running' && (
                <div className="flex items-center gap-3 pt-1 max-w-sm">
                  <span className="text-[11px] text-ink-muted whitespace-nowrap">Idle unload</span>
                  <div className="h-1.5 flex-1 bg-elevated overflow-hidden">
                    <div
                      className={`h-full transition-all ${
                        keepAlivePct < 20 ? 'bg-status-warn' : 'kinetic-meter-fill'
                      }`}
                      style={{ width: `${keepAlivePct}%` }}
                    />
                  </div>
                  <span className="font-mono text-[11px] text-ink-muted tabular-nums whitespace-nowrap">
                    {status.keepAliveSec !== null && status.keepAliveSec < 0
                      ? 'Pinned'
                      : status.inFlightRequests > 0
                        ? `${status.inFlightRequests} active`
                        : formatCountdown(status.idleRemainingSec)}
                  </span>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <GgufScanToggle
                enabled={Boolean(config.ggufSecurityScan)}
                disabled={togglingScan}
                onChange={handleToggleScanSetting}
                compact
                label="Scan on Load"
                title="When enabled, verifies local .gguf head, metadata, and tail before starting llama-server"
              />

              {aliases.length > 0 && (
                <>
                  <select
                    value={resolvedSwapAlias}
                    onChange={(e) => setQuickSwapAlias(e.target.value)}
                    aria-label="Select model to load"
                    className="rounded-sm border border-border-strong bg-canvas px-2.5 py-1.5 font-mono text-xs text-ink focus:border-accent focus:outline-none min-w-[170px]"
                  >
                    {aliases.map((a) => (
                      <option key={a} value={a}>
                        {a} {status.activeAlias === a ? '(active)' : ''}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={
                      !resolvedSwapAlias ||
                      status.activeAlias === resolvedSwapAlias ||
                      pendingAlias !== null
                    }
                    onClick={() => void handleLoad(resolvedSwapAlias)}
                    className="kinetic-btn inline-flex items-center gap-1.5 bg-accent px-3.5 py-1.5 text-xs font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-40 whitespace-nowrap"
                  >
                    <Play className="h-3 w-3" />
                    {status.activeAlias && status.activeAlias !== resolvedSwapAlias
                      ? 'Switch'
                      : 'Load'}
                  </button>
                </>
              )}

              {activeModel && (
                <button
                  type="button"
                  onClick={() => onEditModel(activeModel)}
                  className="inline-flex items-center gap-1.5 rounded-sm border border-border-strong bg-canvas px-3 py-1.5 text-xs font-medium text-ink-secondary hover:text-ink hover:border-accent transition-colors whitespace-nowrap cursor-pointer"
                >
                  <SlidersHorizontal className="h-3 w-3" />
                  Configure
                </button>
              )}

              {status.state !== 'idle' && (
                <button
                  type="button"
                  onClick={() => void onUnloadActive()}
                  className="inline-flex items-center gap-1.5 rounded-sm border border-border-strong bg-canvas px-3 py-1.5 text-xs font-medium text-ink-secondary hover:border-status-err hover:text-status-err transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Square className="h-3 w-3" />
                  Unload
                </button>
              )}

              {activeCmdText && (
                <button
                  type="button"
                  onClick={() => setShowActiveCmd((v) => !v)}
                  className="text-xs text-ink-muted hover:text-ink px-1.5 py-1 whitespace-nowrap"
                >
                  {showActiveCmd ? 'Hide argv' : 'argv'}
                </button>
              )}
            </div>
          </div>

          {showActiveCmd && activeCmdText && (
            <div className="border-t border-border-subtle bg-code-bg px-5 py-3">
              <div className="flex items-center justify-between gap-3 mb-1">
                <span className="font-mono text-[11px] text-ink-muted">llama-server command</span>
                <button
                  type="button"
                  onClick={() => void handleCopyActiveCmd()}
                  className="inline-flex items-center gap-1 text-[11px] text-ink-muted hover:text-ink"
                >
                  {copiedActiveCmd ? (
                    <Check className="h-3 w-3 text-status-ok" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                  {copiedActiveCmd ? 'Copied' : 'Copy'}
                </button>
              </div>
              <pre className="font-mono text-xs text-ink whitespace-pre-wrap break-all">
                {activeCmdText}
              </pre>
            </div>
          )}

          {/* Hairline-Divided Hardware Resource Strip */}
          <div className="border-t border-border-subtle grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-border-subtle">
            <div className="p-4 flex flex-col justify-between gap-2">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-xs text-ink-muted">System RAM</span>
                <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                  {telemetry ? `${telemetry.ramFreeGb} GB free` : '—'}
                </span>
              </div>
              <div className="font-mono text-base font-semibold text-ink tabular-nums">
                {telemetry ? `${telemetry.ramUsedGb} / ${telemetry.ramTotalGb} GB` : '—'}
              </div>
              <MiniSparkline values={ramHistory} />
            </div>

            <div className="p-4 flex flex-col justify-between gap-2">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-xs text-ink-muted">CPU & Throughput</span>
                <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                  {telemetry ? `${telemetry.cpuCount} cores · load ${telemetry.loadAvg1m}` : '—'}
                </span>
              </div>
              <div className="font-mono text-base font-semibold text-ink tabular-nums">
                {telemetry ? `${telemetry.cpuPct}%` : '—'}
                {telemetry?.lastTokensPerSec ? (
                  <span className="ml-2 text-xs font-medium text-accent">
                    {telemetry.lastTokensPerSec} tok/s
                  </span>
                ) : null}
              </div>
              <MiniSparkline values={cpuHistory} />
            </div>

            <div className="p-4 flex flex-col justify-between gap-2">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-xs text-ink-muted">GPU & VRAM</span>
                <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                  {telemetry && telemetry.gpus.length > 0
                    ? `${telemetry.gpus.length} detected`
                    : 'Host memory'}
                </span>
              </div>

              {telemetry && telemetry.gpus.length > 0 ? (
                <div className="space-y-2 pt-0.5">
                  {telemetry.gpus.map((gpu) => {
                    const pct =
                      gpu.vramTotalMb > 0
                        ? Math.min(100, Math.max(0, Math.round((gpu.vramUsedMb / gpu.vramTotalMb) * 100)))
                        : 0;
                    const freeGb = Math.max(0, (gpu.vramTotalMb - gpu.vramUsedMb) / 1024);
                    return (
                      <div key={gpu.index} className="space-y-1">
                        <div className="flex items-center justify-between text-xs gap-2">
                          <span className="text-ink truncate">{gpu.name}</span>
                          <span className="font-mono text-[11px] text-ink-muted tabular-nums shrink-0">
                            {(gpu.vramUsedMb / 1024).toFixed(1)} /{' '}
                            {(gpu.vramTotalMb / 1024).toFixed(1)} GB ({freeGb.toFixed(1)} free)
                          </span>
                        </div>
                        <div className="h-1.5 w-full bg-elevated overflow-hidden">
                          <div className="h-full kinetic-meter-fill" style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="space-y-0.5">
                  <div className="font-mono text-sm text-ink-secondary">No discrete GPU</div>
                  <p className="text-[11px] text-ink-muted">
                    NVIDIA, AMD, and Apple Silicon VRAM appear here automatically on GPU hosts.
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* 2. Model Presets & Local Weights */}
      <section className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-border-subtle">
          <div className="flex items-center gap-1 overflow-x-auto">
            {(
              [
                { id: 'models', label: `Configured Models (${models.length})` },
                {
                  id: 'huggingface',
                  label:
                    activePullCount > 0
                      ? `Hugging Face Hub (${activePullCount} pulling)`
                      : 'Hugging Face Hub',
                },
                { id: 'local', label: `Local .gguf Folder (${localFiles.length})` },
                {
                  id: 'security',
                  label:
                    flaggedSecurityCount > 0
                      ? `GGUF Security (${flaggedSecurityCount} flagged)`
                      : `GGUF Security (${localSecurityReports.length})`,
                },
                { id: 'swaps', label: `Swap History (${telemetry?.swapHistory.length || 0})` },
              ] as const
            ).map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`px-3.5 py-2 text-xs border-b-2 -mb-px transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'border-accent text-ink font-semibold'
                      : tab.id === 'security' && flaggedSecurityCount > 0
                        ? 'border-transparent text-status-err hover:text-status-err hover:border-accent/60'
                        : tab.id === 'huggingface' && activePullCount > 0
                          ? 'border-transparent text-status-warn hover:text-ink hover:border-accent/60'
                          : 'border-transparent text-ink-muted hover:text-ink hover:border-accent/60'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {activeTab === 'models' && (
            <div className="relative w-full sm:w-64 pb-1.5 sm:pb-1">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-ink-muted" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter models..."
                className="w-full rounded-sm border border-border-strong bg-canvas pl-8 pr-3 py-1 text-xs text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none transition-colors"
              />
            </div>
          )}

          {activeTab === 'local' && (
            <div className="flex flex-wrap items-center gap-2 pb-1.5 sm:pb-1">
              <GgufScanToggle
                enabled={Boolean(config.ggufSecurityScan)}
                disabled={togglingScan}
                onChange={handleToggleScanSetting}
                compact
                label="Auto-scan GGUFs"
                title="Automatically scan discovered .gguf files when browsing the local folder"
              />
              <form onSubmit={handleSaveAndScanDir} className="flex items-center gap-2">
                <input
                  type="text"
                  value={dirInput}
                  onChange={(e) => setDirInput(e.target.value)}
                  placeholder="./models"
                  className="w-44 sm:w-52 rounded-sm border border-border-strong bg-canvas px-2.5 py-1 font-mono text-xs text-ink focus:border-accent focus:outline-none transition-colors"
                />
                {window.llamadDesktop?.isDesktop && (
                  <button
                    type="button"
                    onClick={async () => {
                      const picked = await window.llamadDesktop?.pickDirectory(dirInput);
                      if (picked) {
                        setDirInput(picked);
                        setScanning(true);
                        try {
                          await onUpdateModelsDir(picked);
                          await onRescanLocal();
                        } finally {
                          setScanning(false);
                        }
                      }
                    }}
                    className="rounded-sm border border-border-strong bg-canvas px-2.5 py-1 text-xs font-medium text-ink-secondary hover:text-ink hover:border-accent transition-colors whitespace-nowrap cursor-pointer"
                  >
                    Browse
                  </button>
                )}
                <button
                  type="submit"
                  disabled={scanning}
                  className="inline-flex items-center gap-1 rounded-sm border border-border-strong bg-canvas px-2.5 py-1 text-xs font-medium text-ink-secondary hover:text-ink hover:border-accent transition-colors whitespace-nowrap cursor-pointer"
                >
                  <RefreshCw className={`h-3 w-3 ${scanning ? 'animate-spin' : ''}`} />
                  {dirInput.trim() !== config.modelsDir ? 'Set & Refresh' : 'Refresh'}
                </button>
              </form>
            </div>
          )}
        </div>

        {/* Tab 1: Configured Models */}
        {activeTab === 'models' && (
          <div className="kinetic-card rounded-sm border border-border-subtle bg-surface overflow-hidden">
            {filteredModels.length === 0 ? (
              <div className="px-6 py-12 text-center space-y-2">
                <p className="kinetic-heading text-sm text-ink">No models configured</p>
                <p className="text-xs text-ink-muted">
                  Add a model configuration or pull a GGUF from Hugging Face.
                </p>
                <div className="pt-2 flex items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={onCreateModel}
                    className="kinetic-btn bg-accent px-3.5 py-1.5 text-xs font-semibold text-accent-ink hover:bg-accent-hover whitespace-nowrap cursor-pointer"
                  >
                    Add Model
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('huggingface')}
                    className="rounded-sm border border-border-strong bg-canvas px-3 py-1.5 text-xs font-medium text-ink-secondary hover:text-ink hover:border-accent transition-colors whitespace-nowrap cursor-pointer"
                  >
                    Pull from Hugging Face
                  </button>
                </div>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-border-subtle text-[11px] font-medium text-ink-muted">
                      <th className="py-2.5 pl-4 pr-3">Model & Weight Source</th>
                      <th className="py-2.5 px-3">GPU & Context</th>
                      <th className="py-2.5 px-3">Runtime Flags</th>
                      <th className="py-2.5 px-3 text-right">Keep-Alive</th>
                      <th className="py-2.5 pl-3 pr-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-subtle text-xs">
                    {filteredModels.map((model) => {
                      const isRunning =
                        status.activeAlias === model.alias && status.state === 'running';
                      const isStarting =
                        (status.targetAlias === model.alias && status.state === 'starting') ||
                        pendingAlias === model.alias;
                      const advFlags = summarizeAdvancedFlags(model);
                      const isExpanded = expandedAlias === model.alias;

                      return (
                        <React.Fragment key={model.alias}>
                          <tr
                            className={`transition-colors ${
                              isRunning ? 'bg-accent-soft/30' : 'hover:bg-elevated/40'
                            }`}
                          >
                            <td className="py-3 pl-4 pr-3 align-middle">
                              <div className="flex items-start gap-2">
                                <button
                                  type="button"
                                  onClick={() => setExpandedAlias(isExpanded ? null : model.alias)}
                                  className="mt-0.5 text-ink-muted hover:text-ink"
                                  title="Inspect full llama-server command"
                                >
                                  {isExpanded ? (
                                    <ChevronUp className="h-3.5 w-3.5" />
                                  ) : (
                                    <ChevronDown className="h-3.5 w-3.5" />
                                  )}
                                </button>
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <span className="font-mono text-xs font-semibold text-ink">
                                      {model.alias}
                                    </span>
                                    {isRunning && (
                                      <span className="text-[11px] font-medium text-status-ok">
                                        Active
                                      </span>
                                    )}
                                    {isStarting && (
                                      <span className="text-[11px] font-medium text-status-warn">
                                        Starting...
                                      </span>
                                    )}
                                    {(() => {
                                      const sec = securityByAlias.get(model.alias);
                                      if (!sec) return null;
                                      return (
                                        <button
                                          type="button"
                                          onClick={() => openSecurityForFile(sec.filePath)}
                                          className={`inline-flex items-center gap-1 text-[11px] font-medium hover:underline ${
                                            sec.verdict === 'blocked'
                                              ? 'text-status-err'
                                              : sec.verdict === 'warning'
                                                ? 'text-status-warn'
                                                : 'text-status-ok'
                                          }`}
                                          title="Open GGUF head/metadata/tail security report"
                                        >
                                          {sec.verdict === 'blocked' ? (
                                            <ShieldAlert className="h-3 w-3" />
                                          ) : sec.verdict === 'warning' ? (
                                            <AlertTriangle className="h-3 w-3" />
                                          ) : (
                                            <ShieldCheck className="h-3 w-3" />
                                          )}
                                          {sec.verdict === 'blocked'
                                            ? 'Blocked'
                                            : sec.verdict === 'warning'
                                              ? 'Warning'
                                              : 'Verified'}
                                        </button>
                                      );
                                    })()}
                                  </div>
                                  <div className="mt-0.5 font-mono text-[11px] text-ink-muted truncate max-w-[260px]">
                                    {model.source === 'huggingface'
                                      ? `${model.hfRepo}${model.hfQuant ? `:${model.hfQuant}` : ''}`
                                      : model.ggufPath}
                                  </div>
                                </div>
                              </div>
                            </td>

                            <td className="py-3 px-3 align-middle font-mono text-[11px] text-ink-secondary tabular-nums whitespace-nowrap">
                              <div>
                                -ngl {model.llamaArgs.ngl} · {formatCtx(model.llamaArgs.ctxSize)} ctx
                              </div>
                              <div className="mt-0.5 text-ink-muted">
                                {formatBytes(model.sizeBytes)} · KV {model.llamaArgs.cacheTypeK}
                              </div>
                            </td>

                            <td className="py-3 px-3 align-middle text-[11px] max-w-xs">
                              {advFlags.length > 0 ? (
                                <span className="font-mono text-ink-secondary">
                                  {advFlags.join(' · ')}
                                </span>
                              ) : (
                                <span className="text-ink-muted">Standard</span>
                              )}
                            </td>

                            <td className="py-3 px-3 align-middle text-right font-mono text-[11px] text-ink-muted tabular-nums whitespace-nowrap">
                              {formatKeepAlive(model.keepAliveSec)}
                            </td>

                            <td className="py-3 pl-3 pr-4 align-middle text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                {isRunning ? (
                                  <button
                                    type="button"
                                    onClick={() => void onUnloadActive()}
                                    className="inline-flex items-center gap-1 rounded-sm border border-border-strong bg-canvas px-2.5 py-1 text-[11px] font-medium text-ink-secondary hover:border-status-err hover:text-status-err transition-colors cursor-pointer"
                                  >
                                    <Square className="h-3 w-3" />
                                    Unload
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={isStarting}
                                    onClick={() => void handleLoad(model.alias)}
                                    className="kinetic-btn inline-flex items-center gap-1 bg-accent px-2.5 py-1 text-[11px] font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-45 cursor-pointer"
                                  >
                                    <Play className="h-3 w-3" />
                                    {status.activeAlias && status.activeAlias !== model.alias
                                      ? 'Switch'
                                      : 'Load'}
                                  </button>
                                )}

                                <button
                                  type="button"
                                  onClick={() => onEditModel(model)}
                                  className="inline-flex items-center gap-1 rounded-sm border border-border-strong bg-canvas px-2.5 py-1 text-[11px] font-medium text-ink-secondary hover:text-ink hover:border-accent transition-colors cursor-pointer"
                                >
                                  <SlidersHorizontal className="h-3 w-3" />
                                  Configure
                                </button>

                                {confirmDelete === model.alias ? (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setConfirmDelete(null);
                                      void onDeleteModel(model.alias);
                                    }}
                                    className="rounded-sm bg-status-err px-2.5 py-1 text-[11px] font-semibold text-white hover:opacity-90 transition-opacity cursor-pointer"
                                  >
                                    Remove
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDelete(model.alias)}
                                    className="p-1.5 rounded-sm text-ink-muted hover:text-status-err hover:bg-elevated transition-colors cursor-pointer"
                                    title="Delete model preset"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>

                          {isExpanded && (
                            <tr className="bg-canvas/60">
                              <td colSpan={5} className="px-4 py-3 border-t border-border-subtle">
                                <div className="flex items-center justify-between gap-4 mb-2">
                                  <span className="text-xs text-ink-muted">
                                    {model.description || 'Resolved llama-server launch arguments'}
                                  </span>
                                  <div className="flex items-center gap-3 shrink-0">
                                    <button
                                      type="button"
                                      onClick={() => onDuplicateModel(model)}
                                      className="inline-flex items-center gap-1 text-xs text-ink-secondary hover:text-ink"
                                    >
                                      <CopyPlus className="h-3.5 w-3.5" />
                                      Duplicate
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => void handleCopyCmd(model)}
                                      className="inline-flex items-center gap-1 text-xs text-ink-secondary hover:text-ink"
                                    >
                                      {copiedAlias === model.alias ? (
                                        <Check className="h-3.5 w-3.5 text-status-ok" />
                                      ) : (
                                        <Copy className="h-3.5 w-3.5" />
                                      )}
                                      {copiedAlias === model.alias ? 'Copied' : 'Copy argv'}
                                    </button>
                                  </div>
                                </div>
                                <div className="font-mono text-[11px] text-ink bg-code-bg rounded-sm border border-border-subtle px-3 py-2 overflow-x-auto whitespace-pre-wrap break-all">
                                  {buildClientCommandPreview(config, model)}
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* Tab 2: Local GGUF Weights */}
        {activeTab === 'local' && (
          <div className="kinetic-card rounded-sm border border-border-subtle bg-surface overflow-hidden">
            {localFiles.length === 0 ? (
              <div className="px-6 py-12 text-center space-y-2.5">
                <div className="kinetic-heading text-sm text-ink">
                  No <code className="font-mono">.gguf</code> files in{' '}
                  <code className="font-mono text-ink-secondary">
                    {localScan?.resolvedDir || config.modelsDir}
                  </code>
                </div>
                <p className="text-xs text-ink-muted max-w-md mx-auto">
                  Point the folder path above to your local GGUF directory and scan, or pull weights from Hugging Face.
                </p>
                <button
                  type="button"
                  onClick={() => setActiveTab('huggingface')}
                  className="kinetic-btn inline-flex items-center gap-1.5 bg-accent px-3.5 py-1.5 text-xs font-semibold text-accent-ink hover:bg-accent-hover cursor-pointer"
                >
                  <CloudDownload className="h-3.5 w-3.5" />
                  Browse Hugging Face
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-border-subtle text-[11px] text-ink-muted">
                      <th className="py-2.5 pl-4 pr-3 font-medium">File</th>
                      <th className="py-2.5 px-3 font-medium">Quant</th>
                      <th className="py-2.5 px-3 text-right font-medium">Weight Size</th>
                      <th className="py-2.5 px-3 text-right font-medium">Est. VRAM</th>
                      <th className="py-2.5 px-3 font-medium">Security Scan</th>
                      <th className="py-2.5 px-3 font-medium">Preset</th>
                      <th className="py-2.5 pl-3 pr-4 text-right font-medium">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-subtle">
                    {localFiles.map((file) => {
                      const firstRegistered = file.registeredAliases[0]
                        ? config.models[file.registeredAliases[0]]
                        : null;
                      const scan = file.securityScan;
                      const isBlocked = scan?.verdict === 'blocked';
                      return (
                        <tr
                          key={file.absolutePath}
                          className={isBlocked ? 'bg-status-err/5 hover:bg-status-err/10' : 'hover:bg-elevated/40'}
                        >
                          <td className="py-3 pl-4 pr-3">
                            <div className="font-mono font-medium text-ink">{file.filename}</div>
                            <div className="font-mono text-[11px] text-ink-muted">
                              {file.relativePath}
                            </div>
                          </td>
                          <td className="py-3 px-3 font-mono text-ink-secondary whitespace-nowrap">
                            {file.quant}
                          </td>
                          <td className="py-3 px-3 text-right font-mono text-ink-secondary tabular-nums whitespace-nowrap">
                            {formatBytes(file.sizeBytes)}
                          </td>
                          <td className="py-3 px-3 text-right font-mono text-ink-secondary tabular-nums whitespace-nowrap">
                            ~{file.estimatedVramGb} GB
                          </td>
                          <td className="py-3 px-3 whitespace-nowrap">
                            {scan ? (
                              <button
                                type="button"
                                onClick={() => openSecurityForFile(scan.filePath)}
                                className={`inline-flex items-center gap-1.5 text-xs font-medium hover:underline ${
                                  scan.verdict === 'blocked'
                                    ? 'text-status-err'
                                    : scan.verdict === 'warning'
                                      ? 'text-status-warn'
                                      : 'text-status-ok'
                                }`}
                                title="View head, metadata, and tail scan details"
                              >
                                {scan.verdict === 'blocked' ? (
                                  <ShieldAlert className="h-3.5 w-3.5" />
                                ) : scan.verdict === 'warning' ? (
                                  <AlertTriangle className="h-3.5 w-3.5" />
                                ) : (
                                  <ShieldCheck className="h-3.5 w-3.5" />
                                )}
                                {scan.verdict === 'blocked'
                                  ? 'Blocked'
                                  : scan.verdict === 'warning'
                                    ? 'Warning'
                                    : 'Clean'}
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={scanningSinglePath === file.relativePath}
                                onClick={() => void handleScanSingleLocalFile(file)}
                                className="inline-flex items-center gap-1 text-[11px] font-medium text-ink-secondary hover:text-accent disabled:opacity-50"
                                title="Scan this .gguf file's head, metadata, and tail on demand"
                              >
                                <RefreshCw
                                  className={`h-3 w-3 ${
                                    scanningSinglePath === file.relativePath ? 'animate-spin' : ''
                                  }`}
                                />
                                {scanningSinglePath === file.relativePath ? 'Scanning...' : 'Scan file'}
                              </button>
                            )}
                          </td>
                          <td className="py-3 px-3 whitespace-nowrap">
                            {file.registeredAliases.length > 0 ? (
                              <span className="text-status-ok font-mono">
                                {file.registeredAliases.join(', ')}
                              </span>
                            ) : (
                              <span className="text-ink-muted">Unregistered</span>
                            )}
                          </td>
                          <td className="py-3 pl-3 pr-4 text-right whitespace-nowrap">
                            {isBlocked && scan ? (
                              <button
                                type="button"
                                onClick={() => openSecurityForFile(scan.filePath)}
                                className="inline-flex items-center gap-1 rounded-sm border border-status-err/55 bg-status-err/10 px-2.5 py-1 text-[11px] font-medium text-status-err hover:bg-status-err hover:text-white transition-colors cursor-pointer"
                              >
                                <ShieldAlert className="h-3 w-3" />
                                Inspect
                              </button>
                            ) : firstRegistered ? (
                              <button
                                type="button"
                                onClick={() => onEditModel(firstRegistered)}
                                className="inline-flex items-center gap-1 rounded-sm border border-border-strong bg-canvas px-2.5 py-1 text-[11px] font-medium text-ink-secondary hover:text-ink hover:border-accent transition-colors cursor-pointer"
                              >
                                <SlidersHorizontal className="h-3 w-3" />
                                Configure
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => onRegisterLocalFile(file)}
                                className="kinetic-btn inline-flex items-center gap-1 bg-accent px-2.5 py-1 text-[11px] font-semibold text-accent-ink hover:bg-accent-hover cursor-pointer"
                              >
                                <Plus className="h-3 w-3" />
                                Register
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* Tab 3: GGUF Binary Security Scanner */}
        {activeTab === 'security' && (
          <GgufSecurityPanel
            modelsDir={config.modelsDir}
            scanEnabled={Boolean(config.ggufSecurityScan)}
            onToggleScan={handleToggleScanSetting}
            initialReports={localSecurityReports}
            focusedFilePath={focusedSecurityPath}
            onRescanLocal={onRescanLocal}
          />
        )}

        {/* Tab 4: Swap History */}
        {activeTab === 'swaps' && (
          <div className="kinetic-card rounded-sm border border-border-subtle bg-surface overflow-hidden">
            {!telemetry || telemetry.swapHistory.length === 0 ? (
              <div className="px-6 py-12 text-center text-xs text-ink-muted">
                No model switches recorded yet. Load a model above to inspect swap timings.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-border-subtle text-[11px] text-ink-muted">
                      <th className="py-2.5 pl-4 pr-3 font-medium">Time</th>
                      <th className="py-2.5 px-3 font-medium">Transition</th>
                      <th className="py-2.5 px-3 font-medium">Trigger</th>
                      <th className="py-2.5 pl-3 pr-4 text-right font-medium">Duration</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-subtle font-mono">
                    {telemetry.swapHistory.slice(0, 15).map((evt) => (
                      <tr key={evt.id} className="hover:bg-elevated/40">
                        <td className="py-2.5 pl-4 pr-3 text-ink-muted tabular-nums whitespace-nowrap">
                          {formatTimestamp(evt.timestamp)}
                        </td>
                        <td className="py-2.5 px-3 text-ink whitespace-nowrap">
                          <span className="text-ink-muted">{evt.fromAlias || 'idle'}</span>
                          <span className="mx-2 text-ink-muted">{'->'}</span>
                          <span className={evt.toAlias ? 'text-ink font-medium' : 'text-ink-muted'}>
                            {evt.toAlias || 'idle'}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 font-sans text-ink-secondary whitespace-nowrap">
                          {evt.reason.replace(/_/g, ' ')}
                        </td>
                        <td className="py-2.5 pl-3 pr-4 text-right text-ink-secondary tabular-nums whitespace-nowrap">
                          {evt.durationMs} ms
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
        {/* Tab: Hugging Face GGUF Pull Section */}
        {activeTab === 'huggingface' && (
          <div className="space-y-4">
            <div className="kinetic-card rounded-sm border border-border-subtle bg-surface px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-0.5 min-w-0">
                <h3 className="kinetic-heading text-sm text-ink flex items-center gap-2">
                  <CloudDownload className="h-4 w-4 text-accent shrink-0" />
                  <span>Pull GGUF Weights from Hugging Face</span>
                  <KineticSlashes size="xs" />
                </h3>
                <p className="text-xs text-ink-muted">
                  Search quantizations or inspect any <code className="font-mono">owner/repo</code> directly, download to disk, or register instant <code className="font-mono">-hf</code> weights.
                </p>
              </div>
              <div className="flex items-center gap-2 font-mono text-[11px] text-ink-muted shrink-0">
                <span>Target dir:</span>
                <span className="text-ink truncate max-w-[200px]" title={config.modelsDir}>
                  {config.modelsDir}
                </span>
              </div>
            </div>

            <HuggingFaceView
              config={config}
              pulls={pulls}
              hostInfo={status.hostInfo}
              onStartPull={onStartPull}
              onCancelPull={onCancelPull}
              onToggleGgufScan={onToggleGgufScan}
              onEditModel={onEditModel}
              onLoadModel={onLoadModel}
              onOpenRegistry={() => setActiveTab('models')}
            />
          </div>
        )}
      </section>
    </div>
  );
}
