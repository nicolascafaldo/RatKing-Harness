import React, { useEffect, useState } from 'react';
import {
  Search,
  Download,
  X,
  ArrowRight,
  RefreshCw,
  SlidersHorizontal,
  Play,
  ShieldCheck,
  ShieldAlert,
  AlertTriangle,
  Zap,
  Check,
  Database,
  Box,
  Layers,
  HardDrive,
  Package,
} from 'lucide-react';
import type {
  DaemonConfig,
  HfGgufFile,
  HfModelSummary,
  HostEnvironmentInfo,
  ModelEntry,
  PullJob,
  PullMethod,
} from '../../shared/types';
import { formatBytes, formatCount } from '../utils/format';
import { KineticSlashes } from './LlameroMark';
import { GgufScanToggle } from './GgufScanToggle';
import { PillSwitch } from './ui/PillSwitch';

interface HfFileWithAlias extends HfGgufFile {
  suggestedAlias: string;
}

interface HuggingFaceViewProps {
  config: DaemonConfig;
  pulls: PullJob[];
  hostInfo: HostEnvironmentInfo;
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
  onToggleGgufScan: (enabled: boolean) => Promise<void>;
  onEditModel: (model: ModelEntry) => void;
  onLoadModel: (alias: string) => Promise<void>;
  onOpenRegistry: () => void;
}

type PullChoice = 'download' | 'hf-flag';

export function HuggingFaceView({
  config,
  pulls,
  hostInfo,
  onStartPull,
  onCancelPull,
  onToggleGgufScan,
  onEditModel,
  onLoadModel,
  onOpenRegistry,
}: HuggingFaceViewProps) {
  const [query, setQuery] = useState('Qwen3');
  const [sort, setSort] = useState<'downloads' | 'likes' | 'lastModified'>('downloads');
  const [results, setResults] = useState<HfModelSummary[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  const [selectedRepo, setSelectedRepo] = useState<string | null>(null);
  const [directRepoInput, setDirectRepoInput] = useState('');
  const [files, setFiles] = useState<HfFileWithAlias[]>([]);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [filesError, setFilesError] = useState<string | null>(null);

  // Pull modal state
  const [pullModalFile, setPullModalFile] = useState<HfFileWithAlias | null>(null);
  const [pullAlias, setPullAlias] = useState('');
  const [pullChoice, setPullChoice] = useState<PullChoice>('download');
  const [useHfCli, setUseHfCli] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const runSearch = async (q: string, s: 'downloads' | 'likes' | 'lastModified') => {
    setSearching(true);
    setSearchError(null);
    try {
      const params = new URLSearchParams({ q, sort: s });
      const res = await fetch(`/api/hf/search?${params.toString()}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Search failed');
      setResults(data.models || []);
      if (data.models?.length > 0 && !selectedRepo) {
        void inspectRepo(data.models[0].id);
      }
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'Failed to query Hugging Face Hub.');
    } finally {
      setSearching(false);
    }
  };

  const inspectRepo = async (repoId: string) => {
    const cleaned = repoId.trim();
    if (!cleaned) return;
    setSelectedRepo(cleaned);
    setLoadingFiles(true);
    setFilesError(null);
    setFiles([]);
    try {
      const res = await fetch(`/api/hf/files?repo=${encodeURIComponent(cleaned)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not inspect repo files');
      const nextFiles = (data.files || []) as HfFileWithAlias[];
      setFiles(nextFiles);
    } catch (err) {
      setFilesError(err instanceof Error ? err.message : 'Could not load GGUF files.');
    } finally {
      setLoadingFiles(false);
    }
  };

  useEffect(() => {
    void runSearch('Qwen3', 'downloads');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!pullModalFile) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        setPullModalFile(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pullModalFile, submitting]);

  const openPullModal = (file: HfFileWithAlias) => {
    setPullModalFile(file);
    setPullAlias(file.suggestedAlias);
  };

  const handleConfirmPull = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRepo || !pullModalFile) return;
    const method: PullMethod =
      pullChoice === 'hf-flag'
        ? 'hf-flag'
        : useHfCli && hostInfo.hfCliFound
          ? 'huggingface-cli'
          : 'direct-http';
    setSubmitting(true);
    try {
      await onStartPull({
        repoId: selectedRepo,
        filePath: pullModalFile.path,
        quant: pullModalFile.quant,
        alias: pullAlias.trim() || pullModalFile.suggestedAlias,
        method,
        sizeBytes: pullModalFile.sizeBytes,
        scanAfterPull: method === 'hf-flag' ? false : Boolean(config.ggufSecurityScan),
        pipelineTag: results.find((m) => m.id === selectedRepo)?.pipelineTag ?? null,
      });
      setPullModalFile(null);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Search & Direct Repo Inspect Bar */}
      <section className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runSearch(query, sort);
          }}
          className="flex flex-1 gap-2 max-w-2xl"
        >
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-ink-muted" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search GGUF models on Hugging Face..."
              className="w-full rounded-sm border border-border-strong bg-canvas pl-9 pr-3 py-1.5 text-xs text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none transition-colors"
            />
          </div>

          <select
            value={sort}
            onChange={(e) => {
              const next = e.target.value as 'downloads' | 'likes' | 'lastModified';
              setSort(next);
              void runSearch(query, next);
            }}
            className="rounded-sm border border-border-strong bg-canvas px-2.5 py-1.5 text-xs text-ink focus:border-accent focus:outline-none transition-colors"
          >
            <option value="downloads">Downloads</option>
            <option value="likes">Likes</option>
            <option value="lastModified">Updated</option>
          </select>

          <button
            type="submit"
            disabled={searching}
            className="kinetic-btn bg-accent px-4 py-1.5 text-xs font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {searching ? 'Searching...' : 'Search'}
          </button>
        </form>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (directRepoInput.trim()) void inspectRepo(directRepoInput);
          }}
          className="flex items-center gap-2"
        >
          <input
            type="text"
            value={directRepoInput}
            onChange={(e) => setDirectRepoInput(e.target.value)}
            placeholder="owner/repo"
            className="w-44 rounded-sm border border-border-strong bg-canvas px-3 py-1.5 font-mono text-xs text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none transition-colors"
          />
          <button
            type="submit"
            className="rounded-sm border border-border-strong bg-canvas px-3 py-1.5 text-xs font-medium text-ink-secondary hover:text-ink hover:border-accent transition-colors whitespace-nowrap cursor-pointer"
          >
            Inspect
          </button>
        </form>
      </section>

      {/* Active & Recent Pulls (Hidden when empty) */}
      {pulls.length > 0 && (
        <section className="space-y-2.5">
          <div className="h-8 pb-2 border-b border-border-subtle flex items-center justify-between gap-3">
            <span className="kinetic-heading text-xs text-ink flex items-center gap-2">
              <Download className="h-3.5 w-3.5 text-accent-secondary shrink-0" />
              <span>Downloads &amp; Pulls</span>
              <KineticSlashes size="xs" />
              <span className="font-mono text-[11px] font-normal text-ink-muted tabular-nums">
                {pulls.length}
              </span>
            </span>
            <button
              type="button"
              onClick={onOpenRegistry}
              className="inline-flex items-center gap-1 rounded-sm border border-border-strong bg-canvas px-2.5 py-0.5 text-[11px] font-medium text-ink-secondary hover:border-accent hover:text-ink transition-colors whitespace-nowrap cursor-pointer"
            >
              Configured Models
              <ArrowRight className="h-3 w-3" />
            </button>
          </div>
          <div className="space-y-2">
            {pulls.slice(0, 6).map((job) => {
              const pct =
                job.totalBytes > 0
                  ? Math.min(100, Math.round((job.bytesDownloaded / job.totalBytes) * 100))
                  : job.status === 'completed'
                    ? 100
                    : 0;
              return (
                <div
                  key={job.id}
                  className="kinetic-card rounded-sm border border-border-subtle bg-surface overflow-hidden transition-colors px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <Package className="h-3.5 w-3.5 text-accent-secondary shrink-0" />
                      <span className="font-mono font-semibold text-ink">{job.alias}</span>
                      <span aria-hidden="true" className="text-border-strong">·</span>
                      <span
                        className={`font-medium ${
                          job.status === 'completed'
                            ? 'text-status-ok'
                            : job.status === 'downloading'
                              ? 'text-status-warn'
                              : job.status === 'failed'
                                ? 'text-status-err'
                                : 'text-ink-muted'
                        }`}
                      >
                        {job.status === 'completed'
                          ? 'Ready'
                          : job.status === 'downloading'
                            ? `Downloading ${pct}%`
                            : job.status === 'cancelled'
                              ? 'Cancelled'
                              : 'Failed'}
                      </span>
                      <span aria-hidden="true" className="text-border-strong">·</span>
                      <span className="font-mono text-[11px] text-ink-muted">
                        {job.method === 'hf-flag' ? '-hf instant' : job.method}
                      </span>
                      {job.securityScan && (
                        <>
                          <span aria-hidden="true" className="text-border-strong">·</span>
                          <span
                            className={`inline-flex items-center gap-1 text-[11px] font-medium ${
                              job.securityScan.verdict === 'blocked'
                                ? 'text-status-err'
                                : job.securityScan.verdict === 'warning'
                                  ? 'text-status-warn'
                                  : 'text-status-ok'
                            }`}
                          >
                            {job.securityScan.verdict === 'blocked' ? (
                              <ShieldAlert className="h-3 w-3" />
                            ) : job.securityScan.verdict === 'warning' ? (
                              <AlertTriangle className="h-3 w-3" />
                            ) : (
                              <ShieldCheck className="h-3 w-3" />
                            )}
                            {job.securityScan.verdict === 'blocked'
                              ? 'GGUF Blocked'
                              : job.securityScan.verdict === 'warning'
                                ? 'GGUF Warning'
                                : 'GGUF Verified'}
                          </span>
                        </>
                      )}
                    </div>

                    <div className="mt-1 pl-5.5 font-mono text-[11px] text-ink-muted truncate">
                      {job.repoId} / {job.filename}
                    </div>

                    {job.status === 'downloading' && (
                      <div className="mt-2 pl-5.5 flex items-center gap-3">
                        <div className="h-1.5 flex-1 max-w-md bg-elevated overflow-hidden">
                          <div className="h-full kinetic-meter-fill transition-all" style={{ width: `${pct}%` }} />
                        </div>
                        <span className="font-mono text-[11px] text-ink-secondary tabular-nums">
                          {formatBytes(job.bytesDownloaded)} / {formatBytes(job.totalBytes)}
                          {job.speedBytesPerSec > 0 ? ` / ${formatBytes(job.speedBytesPerSec)}/s` : ''}
                        </span>
                      </div>
                    )}

                    {job.error && (
                      <div className="mt-1 text-xs text-status-err">{job.error}</div>
                    )}
                  </div>

                  {job.status === 'downloading' && (
                    <button
                      type="button"
                      onClick={() => void onCancelPull(job.id)}
                      className="inline-flex items-center gap-1 rounded-sm border border-border-strong bg-canvas px-2.5 py-1 text-xs font-medium text-ink-secondary hover:border-status-err hover:text-status-err transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <X className="h-3 w-3" />
                      Cancel
                    </button>
                  )}

                  {job.status === 'completed' && config.models[job.alias] && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => onEditModel(config.models[job.alias])}
                        className="inline-flex items-center gap-1 rounded-sm border border-border-strong bg-canvas px-2.5 py-1 text-[11px] font-medium text-ink-secondary hover:text-ink hover:border-accent transition-colors whitespace-nowrap cursor-pointer"
                      >
                        <SlidersHorizontal className="h-3 w-3" />
                        Configure
                      </button>
                      <button
                        type="button"
                        onClick={() => void onLoadModel(job.alias)}
                        className="kinetic-btn inline-flex items-center gap-1 bg-accent px-2.5 py-1 text-[11px] font-semibold text-accent-ink hover:bg-accent-hover whitespace-nowrap cursor-pointer"
                      >
                        <Play className="h-3 w-3" />
                        Load
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Spaced 2-Pane Card Stacks: Repositories + Quantizations */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left: Repositories */}
        <div className="lg:col-span-5 flex flex-col min-w-0 space-y-2.5">
          <div className="h-8 pb-2 border-b border-border-subtle flex items-center justify-between gap-3 text-xs shrink-0">
            <span className="kinetic-heading text-xs leading-none text-ink flex items-center gap-2">
              <Database className="h-3.5 w-3.5 text-accent-secondary shrink-0" />
              <span>Repositories</span>
              <KineticSlashes size="xs" />
            </span>
            <span className="font-mono text-[11px] leading-none text-ink-muted tabular-nums">
              {results.length}
            </span>
          </div>

          {searchError ? (
            <div className="kinetic-card rounded-sm border border-status-err/45 bg-surface px-4 py-5 text-xs text-status-err">
              {searchError}
            </div>
          ) : searching && results.length === 0 ? (
            <div className="max-h-[600px] overflow-y-auto pr-1 space-y-2">
              {[1, 2, 3, 4, 5].map((i) => (
                <div
                  key={i}
                  className="rounded-sm border border-border-subtle bg-surface px-4 py-3 flex flex-col justify-center gap-1.5 animate-pulse"
                >
                  <div className="h-3.5 w-3/4 rounded bg-elevated" />
                  <div className="h-3 w-1/2 rounded bg-elevated" />
                </div>
              ))}
            </div>
          ) : results.length === 0 ? (
            <div className="kinetic-card rounded-sm border border-border-subtle bg-surface px-4 py-8 text-center text-xs text-ink-muted">
              No matching GGUF repositories found.
            </div>
          ) : (
            <div className="max-h-[600px] overflow-y-auto pr-1 space-y-2">
              {results.map((repo) => {
                const active = selectedRepo === repo.id;
                return (
                  <button
                    key={repo.id}
                    type="button"
                    onClick={() => void inspectRepo(repo.id)}
                    className={`kinetic-card w-full rounded-sm border px-4 py-3 flex flex-col justify-center gap-1 text-left overflow-hidden transition-colors cursor-pointer ${
                      active
                        ? 'border-accent bg-accent-soft/35'
                        : 'border-border-subtle bg-surface hover:border-accent'
                    }`}
                  >
                    <div className="w-full flex items-center justify-between gap-2 min-w-0">
                      <span className="inline-flex items-center gap-2 min-w-0">
                        <Box className="h-3.5 w-3.5 text-accent-secondary shrink-0" />
                        <span
                          className={`font-mono text-xs leading-4 font-medium truncate ${
                            active ? 'text-accent' : 'text-ink'
                          }`}
                        >
                          {repo.id}
                        </span>
                      </span>
                      {repo.gated && (
                        <span className="text-[11px] leading-4 text-status-warn shrink-0">
                          Gated
                        </span>
                      )}
                    </div>
                    <div className="w-full flex items-center gap-2 pl-5.5 text-[11px] leading-4 text-ink-muted font-mono tabular-nums truncate">
                      <span>{formatCount(repo.downloads)} pulls</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatCount(repo.likes)} likes</span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Right: Quantizations */}
        <div className="lg:col-span-7 flex flex-col min-w-0 space-y-2.5">
          <div className="h-8 pb-2 border-b border-border-subtle flex items-center justify-between gap-3 text-xs shrink-0">
            <span className="inline-flex items-center gap-2 min-w-0">
              <Layers className="h-3.5 w-3.5 text-accent-secondary shrink-0" />
              <span className="font-mono text-xs leading-none font-semibold text-ink truncate">
                {selectedRepo || 'Select a repository'}
              </span>
              {selectedRepo && !loadingFiles && !filesError && (
                <span className="font-mono text-[11px] leading-none text-ink-muted tabular-nums shrink-0">
                  {files.length}
                </span>
              )}
            </span>
            {selectedRepo && (
              <button
                type="button"
                onClick={() => void inspectRepo(selectedRepo)}
                className="inline-flex items-center gap-1 rounded-sm border border-border-strong bg-canvas px-2 py-0.5 text-[11px] font-medium text-ink-secondary hover:border-accent hover:text-ink transition-colors shrink-0 cursor-pointer"
              >
                <RefreshCw className={`h-3 w-3 ${loadingFiles ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            )}
          </div>

          {!selectedRepo ? (
            <div className="kinetic-card rounded-sm border border-border-subtle bg-surface px-5 py-10 text-center text-xs text-ink-muted">
              Select a repository to inspect GGUF quantizations and estimated VRAM.
            </div>
          ) : loadingFiles ? (
            <div className="max-h-[600px] overflow-y-auto pr-1 space-y-2">
              {[1, 2, 3, 4, 5].map((i) => (
                <div
                  key={i}
                  className="rounded-sm border border-border-subtle bg-surface px-4 py-3 flex items-center justify-between gap-4 animate-pulse"
                >
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="h-3.5 w-1/2 rounded bg-elevated" />
                    <div className="h-3 w-2/3 rounded bg-elevated" />
                  </div>
                  <div className="h-7 w-16 rounded-sm bg-elevated shrink-0" />
                </div>
              ))}
            </div>
          ) : filesError ? (
            <div className="kinetic-card rounded-sm border border-status-err/45 bg-surface px-4 py-5 text-xs text-status-err">
              {filesError}
            </div>
          ) : files.length === 0 ? (
            <div className="kinetic-card rounded-sm border border-border-subtle bg-surface px-5 py-10 text-center text-xs text-ink-muted">
              No <code className="font-mono">.gguf</code> files found in this repository.
            </div>
          ) : (
            <div className="max-h-[600px] overflow-y-auto pr-1 space-y-2">
              {files.map((file) => (
                <div
                  key={file.path}
                  className="kinetic-card rounded-sm border border-border-subtle bg-surface overflow-hidden px-4 py-3 flex items-center justify-between gap-4 hover:border-accent transition-colors"
                >
                  <div className="min-w-0 flex-1 flex flex-col justify-center gap-1">
                    <div className="flex items-center gap-2 text-xs leading-4 whitespace-nowrap overflow-hidden">
                      <HardDrive className="h-3.5 w-3.5 text-accent-secondary shrink-0" />
                      <span className="font-mono font-semibold text-ink shrink-0">
                        {file.quant}
                        {file.isSplit && file.splitPart && file.splitTotal ? (
                          <span className="ml-1.5 font-normal text-ink-muted">
                            {file.splitPart}/{file.splitTotal}
                          </span>
                        ) : null}
                      </span>
                      <span aria-hidden="true" className="text-border-strong shrink-0">·</span>
                      <span className="font-mono text-[11px] leading-4 text-ink-secondary tabular-nums shrink-0">
                        {formatBytes(file.sizeBytes)}
                      </span>
                      {file.estimatedVramGb > 0 && (
                        <>
                          <span aria-hidden="true" className="text-border-strong shrink-0">·</span>
                          <span className="font-mono text-[11px] leading-4 text-ink-muted tabular-nums truncate">
                            ~{file.estimatedVramGb} GB VRAM
                          </span>
                        </>
                      )}
                    </div>
                    <div
                      className="pl-5.5 font-mono text-[11px] leading-4 text-ink-muted truncate"
                      title={file.path}
                    >
                      {file.filename}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => openPullModal(file)}
                    className="kinetic-btn inline-flex items-center gap-1.5 bg-accent px-3 py-1.5 text-xs font-semibold text-accent-ink hover:bg-accent-hover whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Pull
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Pull Options Modal */}
      {pullModalFile && selectedRepo && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pull-modal-title"
        >
          <div
            className="fixed inset-0 bg-black/55 backdrop-blur-[1px]"
            onClick={() => {
              if (!submitting) setPullModalFile(null);
            }}
          />
          <form
            onSubmit={handleConfirmPull}
            className="relative z-10 w-full max-w-lg kinetic-card rounded-sm border border-border-strong bg-surface overflow-hidden shadow-2xl"
          >
            {/* Header */}
            <div className="px-5 py-4 border-b border-border-subtle flex items-start justify-between gap-4">
              <div className="min-w-0">
                <h2
                  id="pull-modal-title"
                  className="kinetic-heading text-sm text-ink flex items-center gap-2"
                >
                  <KineticSlashes size="xs" />
                  Pull Model
                </h2>
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] text-ink-muted tabular-nums">
                  <span className="truncate max-w-[260px]" title={selectedRepo}>
                    {selectedRepo}
                  </span>
                  <span aria-hidden="true" className="text-border-strong">·</span>
                  <span className="text-ink-secondary">{pullModalFile.quant}</span>
                  <span aria-hidden="true" className="text-border-strong">·</span>
                  <span>{formatBytes(pullModalFile.sizeBytes)}</span>
                </div>
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={() => setPullModalFile(null)}
                aria-label="Close pull dialog"
                className="p-1 rounded-sm border border-transparent text-ink-muted hover:text-ink hover:border-accent hover:bg-elevated transition-colors cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Body */}
            <div className="p-5 space-y-4">
              <div>
                <label className="block text-[11px] font-medium text-ink-muted mb-1">
                  Model Alias
                </label>
                <input
                  type="text"
                  value={pullAlias}
                  onChange={(e) => setPullAlias(e.target.value)}
                  placeholder={pullModalFile.suggestedAlias}
                  className="w-full rounded-sm border border-border-strong bg-canvas px-3 py-1.5 font-mono text-xs text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none transition-colors"
                />
              </div>

              <div className="space-y-2">
                <span className="block text-[11px] font-medium text-ink-muted">
                  How would you like to obtain this model?
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setPullChoice('download')}
                    className={`kinetic-card text-left rounded-sm border p-3.5 space-y-1.5 transition-colors cursor-pointer ${
                      pullChoice === 'download'
                        ? 'border-accent bg-accent-soft/50'
                        : 'border-border-subtle bg-canvas/50 hover:border-accent'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink">
                        <Download className="h-3.5 w-3.5 text-accent-secondary" />
                        Download GGUF
                      </span>
                      {pullChoice === 'download' && (
                        <Check className="h-3.5 w-3.5 text-accent shrink-0" />
                      )}
                    </div>
                    <p className="text-[11px] text-ink-muted leading-relaxed">
                      Saves the <code className="font-mono">.gguf</code> directly into{' '}
                      <code className="font-mono">{config.modelsDir}</code> for offline launches and GGUF security scanning.
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setPullChoice('hf-flag')}
                    className={`kinetic-card text-left rounded-sm border p-3.5 space-y-1.5 transition-colors cursor-pointer ${
                      pullChoice === 'hf-flag'
                        ? 'border-accent bg-accent-soft/50'
                        : 'border-border-subtle bg-canvas/50 hover:border-accent'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink">
                        <Zap className="h-3.5 w-3.5 text-accent-secondary" />
                        -hf Instant
                      </span>
                      {pullChoice === 'hf-flag' && (
                        <Check className="h-3.5 w-3.5 text-accent shrink-0" />
                      )}
                    </div>
                    <p className="text-[11px] text-ink-muted leading-relaxed">
                      Registers <code className="font-mono">llama-server -hf</code> immediately; weights download on first load into llama.cpp&apos;s cache.
                    </p>
                  </button>
                </div>
              </div>

              {pullChoice === 'download' ? (
                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                  <GgufScanToggle
                    enabled={Boolean(config.ggufSecurityScan)}
                    onChange={(next) => void onToggleGgufScan(next)}
                    compact
                    label="Scan GGUF"
                    title="Verify head, metadata, Jinja template, and tail before registering into models.yaml"
                  />
                  {hostInfo.hfCliFound && (
                    <PillSwitch
                      variant="pill"
                      compact
                      checked={useHfCli}
                      onChange={setUseHfCli}
                      label="Use hf-cli"
                      title={`Download via ${hostInfo.hfCliPath} instead of direct HTTP`}
                    />
                  )}
                </div>
              ) : (
                <p className="text-[11px] text-ink-muted leading-relaxed">
                  Note: Pre-load GGUF security scanning is skipped for <code className="font-mono">-hf</code> entries because <code className="font-mono">llama-server</code> fetches and opens the weights directly at launch.
                </p>
              )}
            </div>

            {/* Footer */}
            <div className="px-5 py-3.5 border-t border-border-subtle bg-canvas/50 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setPullModalFile(null)}
                className="rounded-sm border border-border-strong bg-canvas px-3.5 py-1.5 text-xs font-medium text-ink-secondary hover:border-accent hover:text-ink transition-colors disabled:opacity-45 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="kinetic-btn inline-flex items-center gap-1.5 bg-accent px-4 py-1.5 text-xs font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-45 whitespace-nowrap cursor-pointer"
              >
                {pullChoice === 'download' ? (
                  <Download className="h-3.5 w-3.5" />
                ) : (
                  <Zap className="h-3.5 w-3.5" />
                )}
                {submitting
                  ? 'Starting...'
                  : pullChoice === 'download'
                    ? 'Download GGUF'
                    : 'Register -hf'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
