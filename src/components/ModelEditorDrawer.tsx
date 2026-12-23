import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, Plus, Search, X } from 'lucide-react';
import type {
  DaemonConfig,
  FlashAttnMode,
  KvCacheType,
  LlamaServerArgs,
  LocalGgufFile,
  ModelCapability,
  ModelEntry,
  WrapperPrefixType,
} from '../../shared/types';
import {
  KV_CACHE_TYPES,
  LLAMA_CPP_FLAG_CATALOG,
  migrateDeprecatedLlamaFlags,
  serializeExtraFlagMap,
} from '../../shared/llamaFlags';
import { buildClientCommandPreview, formatBytes } from '../utils/format';
import {
  filterProxyManagedFlags,
  formatCliArgv,
  hasExplicitFlag,
  tokenizeCliArgs,
} from '../../shared/cliArgs';
import { getSupportedCapabilities } from '../../shared/modelCapabilities';
import { KineticSlashes } from './LlameroMark';
import { PillSwitch } from './ui/PillSwitch';

type EditorTab = 'model' | 'flags';

interface ModelEditorDrawerProps {
  config: DaemonConfig;
  initialModel: ModelEntry | null;
  localFiles: LocalGgufFile[];
  isCurrentlyRunning?: boolean;
  mode?: 'create' | 'edit' | 'duplicate' | 'register-local';
  initialTab?: EditorTab;
  onClose: () => void;
  onSave: (originalAlias: string | null, entry: ModelEntry, restartAfterSave?: boolean) => Promise<void>;
}

interface SearchableFlagItem {
  id: string;
  flag: string;
  aliases: string[];
  description: string;
  takesValue: boolean;
  defaultText: string | null;
}

const KEEP_ALIVE_PRESETS = [
  { sec: 0, label: '0s' },
  { sec: 60, label: '1m' },
  { sec: 300, label: '5m' },
  { sec: 900, label: '15m' },
  { sec: 1800, label: '30m' },
  { sec: -1, label: 'Never (-1)' },
];

const CAPABILITIES: { key: ModelCapability; label: string }[] = [
  { key: 'chat', label: 'Chat' },
  { key: 'tools', label: 'Tool Calling' },
  { key: 'reasoning', label: 'Reasoning' },
  { key: 'vision', label: 'Vision' },
  { key: 'embeddings', label: 'Embeddings' },
  { key: 'image', label: 'Text-to-Image' },
];

/**
 * Flags owned exclusively by the Model tab or Core Flags grid.
 */
const DEDICATED_FLAG_KEYS = new Set([
  // Model tab
  'model',
  'hfRepo',
  'alias',
  // Core flags
  'ngl',
  'ctxSize',
  'batchSize',
  'ubatchSize',
  'flashAttn',
  'cacheTypeK',
  'cacheTypeV',
  'threads',
  'parallel',
  'jinja',
  'embeddings',
]);

/**
 * Core keys skipped when serializing legacy `llamaArgs.flags` maps into the unified Arguments box.
 */
const LEGACY_STRUCTURED_CORE_KEYS = new Set([
  'model',
  'hfRepo',
  'alias',
  'host',
  'port',
  'ngl',
  'ctxSize',
  'batchSize',
  'ubatchSize',
  'parallel',
  'threads',
  'loadMode',
  'lazyMode',
  'fit',
  'fitCtx',
  'fitTarget',
  'flashAttn',
  'cacheTypeK',
  'cacheTypeV',
  'jinja',
  'embeddings',
  'overrideTensor',
  'ropeScaling',
  'ropeScale',
  'ropeFreqBase',
  'ropeFreqScale',
  'yarnOrigCtx',
  'yarnExtFactor',
  'yarnAttnFactor',
  'yarnBetaSlow',
  'yarnBetaFast',
  'draftModelPath',
  'draftMax',
  'draftMin',
  'draftNgl',
]);

/**
 * Flat, deduplicated list of all searchable llama-server flags for the unified Arguments section.
 */
const SEARCHABLE_FLAGS: SearchableFlagItem[] = LLAMA_CPP_FLAG_CATALOG.flatMap((spec) => {
  if (spec.proxyManaged || spec.cliInfoOnly || DEDICATED_FLAG_KEYS.has(spec.key)) {
    return [];
  }

  // Expand boolean on/off flag pairs (e.g. --kv-offload / --no-kv-offload) into two direct CLI flags
  if (spec.negativeFlag) {
    const posAliases = spec.aliases.filter(
      (a) => a !== spec.flag && a !== spec.negativeFlag && !a.startsWith('-n') && !a.startsWith('--no-')
    );
    const negAliases = spec.aliases.filter(
      (a) => a !== spec.flag && a !== spec.negativeFlag && (a.startsWith('-n') || a.startsWith('--no-'))
    );
    return [
      {
        id: spec.key,
        flag: spec.flag,
        aliases: posAliases,
        description: spec.description,
        takesValue: false,
        defaultText: null,
      },
      {
        id: `${spec.key}:off`,
        flag: spec.negativeFlag,
        aliases: negAliases,
        description: spec.description,
        takesValue: false,
        defaultText: null,
      },
    ];
  }

  const takesValue = spec.valueType !== 'boolean';
  const defaultText =
    takesValue && spec.defaultValue !== undefined ? String(spec.defaultValue) : null;

  return [
    {
      id: spec.key,
      flag: spec.flag,
      aliases: spec.aliases.filter((a) => a !== spec.flag),
      description: spec.description,
      takesValue,
      defaultText,
    },
  ];
});

function normalizeFlashAttnUi(val: boolean | FlashAttnMode | undefined): FlashAttnMode {
  if (val === true || val === 'on') return 'on';
  if (val === false || val === 'off') return 'off';
  return 'auto';
}

function createBlankModel(defaultKeepAliveSec: number): ModelEntry {
  return {
    alias: '',
    description: '',
    source: 'local',
    ggufPath: './models/model-Q4_K_M.gguf',
    hfRepo: '',
    hfQuant: 'Q4_K_M',
    architecture: '',
    capabilities: ['chat', 'tools'],
    keepAliveSec: defaultKeepAliveSec,
    wrapper: { type: 'none' },
    llamaArgs: {
      ngl: 'auto',
      ctxSize: 0,
      batchSize: 2048,
      ubatchSize: 512,
      parallel: 1,
      threads: null,
      loadMode: 'auto',
      lazyMode: 'auto',
      fit: 'on',
      fitCtx: null,
      fitTarget: '',
      flashAttn: 'auto',
      cacheTypeK: 'q8_0',
      cacheTypeV: 'q8_0',
      jinja: true,
      embeddings: false,
      overrideTensors: [],
      ropeScaling: 'none',
      ropeScale: null,
      ropeFreqBase: null,
      ropeFreqScale: null,
      yarnOrigCtx: null,
      yarnExtFactor: null,
      yarnAttnFactor: null,
      yarnBetaSlow: null,
      yarnBetaFast: null,
      draftModelPath: '',
      draftMax: null,
      draftMin: null,
      draftNgl: null,
      flags: {},
      extraArgs: [],
    },
  };
}

/**
 * Merges all non-core additional flags (legacy typed fields, `flags` map, and `extraArgs`)
 * into a single CLI arguments string so the Arguments box is the sole source of truth.
 */
function extractUnifiedArguments(model: ModelEntry | null): string {
  if (!model) return '';
  const a = model.llamaArgs;
  const migrated = migrateDeprecatedLlamaFlags(a.extraArgs || []);
  const passthrough = filterProxyManagedFlags(migrated.cleanedArgs);
  const tokens: string[] = [];

  const effectiveLoadMode = a.loadMode && a.loadMode !== 'auto' ? a.loadMode : migrated.inferredLoadMode;
  if (effectiveLoadMode && !hasExplicitFlag(passthrough, ['-lm', '--load-mode'])) {
    tokens.push('--load-mode', effectiveLoadMode);
  }
  if (a.lazyMode && a.lazyMode !== 'auto' && !hasExplicitFlag(passthrough, ['-lzm', '--lazy-mode'])) {
    tokens.push('--lazy-mode', a.lazyMode);
  }
  if (a.fit === 'off' && !hasExplicitFlag(passthrough, ['-fit', '--fit'])) {
    tokens.push('--fit', 'off');
  }
  if (a.fitCtx !== null && a.fitCtx !== undefined && !hasExplicitFlag(passthrough, ['-fitc', '--fit-ctx'])) {
    tokens.push('--fit-ctx', String(a.fitCtx));
  }
  if (a.fitTarget && a.fitTarget.trim() && !hasExplicitFlag(passthrough, ['-fitt', '--fit-target'])) {
    tokens.push('--fit-target', a.fitTarget.trim());
  }
  for (const rule of a.overrideTensors || []) {
    if (rule.trim()) tokens.push('--override-tensor', rule.trim());
  }
  if (a.ropeScaling && a.ropeScaling !== 'none' && !hasExplicitFlag(passthrough, ['--rope-scaling'])) {
    tokens.push('--rope-scaling', a.ropeScaling);
  }
  if (a.ropeScale !== null && a.ropeScale !== undefined && !hasExplicitFlag(passthrough, ['--rope-scale'])) {
    tokens.push('--rope-scale', String(a.ropeScale));
  }
  if (a.ropeFreqBase !== null && a.ropeFreqBase !== undefined && !hasExplicitFlag(passthrough, ['--rope-freq-base'])) {
    tokens.push('--rope-freq-base', String(a.ropeFreqBase));
  }
  if (a.ropeFreqScale !== null && a.ropeFreqScale !== undefined && !hasExplicitFlag(passthrough, ['--rope-freq-scale'])) {
    tokens.push('--rope-freq-scale', String(a.ropeFreqScale));
  }
  if (a.yarnOrigCtx !== null && a.yarnOrigCtx !== undefined && !hasExplicitFlag(passthrough, ['--yarn-orig-ctx'])) {
    tokens.push('--yarn-orig-ctx', String(a.yarnOrigCtx));
  }
  if (a.yarnExtFactor !== null && a.yarnExtFactor !== undefined && !hasExplicitFlag(passthrough, ['--yarn-ext-factor'])) {
    tokens.push('--yarn-ext-factor', String(a.yarnExtFactor));
  }
  if (a.yarnAttnFactor !== null && a.yarnAttnFactor !== undefined && !hasExplicitFlag(passthrough, ['--yarn-attn-factor'])) {
    tokens.push('--yarn-attn-factor', String(a.yarnAttnFactor));
  }
  if (a.yarnBetaSlow !== null && a.yarnBetaSlow !== undefined && !hasExplicitFlag(passthrough, ['--yarn-beta-slow'])) {
    tokens.push('--yarn-beta-slow', String(a.yarnBetaSlow));
  }
  if (a.yarnBetaFast !== null && a.yarnBetaFast !== undefined && !hasExplicitFlag(passthrough, ['--yarn-beta-fast'])) {
    tokens.push('--yarn-beta-fast', String(a.yarnBetaFast));
  }
  if (a.draftModelPath && a.draftModelPath.trim() && !hasExplicitFlag(passthrough, ['-md', '--model-draft'])) {
    tokens.push('--model-draft', a.draftModelPath.trim());
  }
  if (a.draftMax !== null && a.draftMax !== undefined && !hasExplicitFlag(passthrough, ['--draft-max'])) {
    tokens.push('--draft-max', String(a.draftMax));
  }
  if (a.draftMin !== null && a.draftMin !== undefined && !hasExplicitFlag(passthrough, ['--draft-min'])) {
    tokens.push('--draft-min', String(a.draftMin));
  }
  if (a.draftNgl !== null && a.draftNgl !== undefined && !hasExplicitFlag(passthrough, ['-ngld', '--gpu-layers-draft', '--n-gpu-layers-draft'])) {
    tokens.push('-ngld', String(a.draftNgl));
  }

  for (const tok of serializeExtraFlagMap(a.flags, passthrough, LEGACY_STRUCTURED_CORE_KEYS)) {
    tokens.push(tok);
  }
  for (const extra of passthrough) {
    tokens.push(extra);
  }

  return formatCliArgv(tokens);
}

/**
 * Resets non-core structured fields on the draft once they have been merged into `argsInput`
 * so removing a flag from Arguments cleanly removes it from the saved model.
 */
function stripNonCoreFields(model: ModelEntry): ModelEntry {
  return {
    ...model,
    llamaArgs: {
      ...model.llamaArgs,
      loadMode: 'auto',
      lazyMode: 'auto',
      fit: 'on',
      fitCtx: null,
      fitTarget: '',
      overrideTensors: [],
      ropeScaling: 'none',
      ropeScale: null,
      ropeFreqBase: null,
      ropeFreqScale: null,
      yarnOrigCtx: null,
      yarnExtFactor: null,
      yarnAttnFactor: null,
      yarnBetaSlow: null,
      yarnBetaFast: null,
      draftModelPath: '',
      draftMax: null,
      draftMin: null,
      draftNgl: null,
      flags: {},
      extraArgs: [],
    },
  };
}

export function ModelEditorDrawer({
  config,
  initialModel,
  localFiles,
  isCurrentlyRunning = false,
  mode = 'create',
  initialTab = 'model',
  onClose,
  onSave,
}: ModelEditorDrawerProps) {
  const isEditing = Boolean(initialModel && mode === 'edit');
  const [activeTab, setActiveTab] = useState<EditorTab>(initialTab);
  const [draft, setDraft] = useState<ModelEntry>(() => {
    if (!initialModel) return createBlankModel(config.defaultKeepAliveSec);
    const cloned = JSON.parse(JSON.stringify(initialModel)) as ModelEntry;
    if (mode === 'duplicate') {
      cloned.alias = `${cloned.alias}-copy`;
    }
    return stripNonCoreFields(cloned);
  });
  const [argsInput, setArgsInput] = useState(() => extractUnifiedArguments(initialModel));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [autoTuning, setAutoTuning] = useState(false);
  const [autoTuneResult, setAutoTuneResult] = useState<{
    detectedGpuName: string | null;
    gpuCount: number;
    totalVramGb: number;
    freeVramGb: number;
    usableVramGb: number;
    totalRamGb: number;
    freeRamGb: number;
    estimatedModelGb: number;
    estimatedGpuWeightsGb: number;
    estimatedKvGb: number;
    estimatedOverheadGb: number;
    estimatedVramGb: number;
    estimatedRamGb: number;
    estimatedTotalGb: number;
    kvExact: boolean;
    weightExact: boolean;
    shardCount: number;
    totalLayers: number | null;
    nativeContextLength: number | null;
    effectiveParallel: number;
    fitStatus: 'full-gpu' | 'partial-gpu' | 'cpu-only';
    llamaArgsPatch: Partial<LlamaServerArgs>;
    draftCandidates: Array<{
      alias: string;
      ggufPath: string;
      sizeGb: number;
      familyMatch: boolean;
      estimatedSpeedup: string;
      reason: string;
      recommendedDraftMax: number;
      recommendedDraftNgl: number;
    }>;
    reasoning: string[];
  } | null>(null);

  // Flag search combobox state
  const [flagSearch, setFlagSearch] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [highlightedIdx, setHighlightedIdx] = useState(0);
  const searchBoxRef = useRef<HTMLDivElement | null>(null);
  const argsTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  const parsedArgs = useMemo(() => tokenizeCliArgs(argsInput), [argsInput]);
  const addedFlagCount = useMemo(
    () => parsedArgs.filter((tok) => tok.startsWith('-')).length,
    [parsedArgs]
  );

  const matchingFlags = useMemo(() => {
    const q = flagSearch.trim().toLowerCase();
    if (!q) return SEARCHABLE_FLAGS;
    return SEARCHABLE_FLAGS.filter(
      (item) =>
        item.flag.toLowerCase().includes(q) ||
        item.aliases.some((a) => a.toLowerCase().includes(q)) ||
        item.description.toLowerCase().includes(q)
    );
  }, [flagSearch]);

  useEffect(() => {
    setHighlightedIdx(0);
  }, [flagSearch]);

  useEffect(() => {
    if (!searchOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setSearchOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [searchOpen]);

  const insertFlagIntoArguments = (item: SearchableFlagItem) => {
    const base = argsInput;
    const trimmedEnd = base.replace(/\s+$/, '');
    const prefix = trimmedEnd ? `${trimmedEnd} ` : '';

    let nextValue: string;
    let selStart: number;
    let selEnd: number;

    if (!item.takesValue) {
      nextValue = `${prefix}${item.flag}`;
      selStart = nextValue.length;
      selEnd = nextValue.length;
    } else if (item.defaultText !== null) {
      const beforeVal = `${prefix}${item.flag} `;
      nextValue = `${beforeVal}${item.defaultText}`;
      // Select the default value so the user can keep it or type immediately to replace it
      selStart = beforeVal.length;
      selEnd = nextValue.length;
    } else {
      // No default preset in llama.cpp: leave a trailing space ready for immediate value entry
      nextValue = `${prefix}${item.flag} `;
      selStart = nextValue.length;
      selEnd = nextValue.length;
    }

    setArgsInput(nextValue);
    setFlagSearch('');
    setSearchOpen(false);

    requestAnimationFrame(() => {
      const el = argsTextareaRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(selStart, selEnd);
    });
  };

  const previewModel = useMemo<ModelEntry>(
    () => ({
      ...draft,
      llamaArgs: {
        ...draft.llamaArgs,
        extraArgs: parsedArgs,
      },
    }),
    [draft, parsedArgs]
  );

  const commandPreview = useMemo(
    () => buildClientCommandPreview(config, previewModel),
    [config, previewModel]
  );

  const updateArgs = <K extends keyof ModelEntry['llamaArgs']>(
    key: K,
    value: ModelEntry['llamaArgs'][K]
  ) => {
    setDraft((prev) => ({
      ...prev,
      llamaArgs: {
        ...prev.llamaArgs,
        [key]: value,
      },
    }));
  };

  const toggleCapability = (cap: ModelCapability) => {
    setDraft((prev) => {
      const exists = prev.capabilities.includes(cap);
      const next = exists
        ? prev.capabilities.filter((c) => c !== cap)
        : [...prev.capabilities, cap];
      return {
        ...prev,
        capabilities: next.length > 0 ? next : ['chat'],
      };
    });
  };

  const handleCopyCommand = async () => {
    try {
      await navigator.clipboard.writeText(commandPreview);
      setCopiedCmd(true);
      setTimeout(() => setCopiedCmd(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const submitWithRestart = async (restartAfterSave: boolean) => {
    setError(null);
    if (!draft.alias.trim()) {
      setError('Model alias (--alias) is required.');
      setActiveTab('model');
      return;
    }
    if (draft.source === 'local' && !draft.ggufPath.trim()) {
      setError('Model path (-m) is required.');
      setActiveTab('model');
      return;
    }
    if (draft.source === 'huggingface' && !draft.hfRepo?.trim()) {
      setError('Hugging Face repository (-hf) is required.');
      setActiveTab('model');
      return;
    }

    setSaving(true);
    try {
      await onSave(isEditing ? initialModel?.alias ?? null : null, previewModel, restartAfterSave);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save model configuration.');
    } finally {
      setSaving(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitWithRestart(false);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/50"
      role="dialog"
      aria-modal="true"
      aria-label={isEditing ? `Edit ${initialModel?.alias}` : 'Register model'}
    >
      <div className="flex h-full w-full max-w-3xl flex-col bg-surface border-l border-border-subtle">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border-subtle px-6 py-4">
          <h2 className="kinetic-heading text-base text-ink flex items-center gap-2">
            <span>
              {mode === 'duplicate'
                ? `Duplicate ${initialModel?.alias}`
                : isEditing
                  ? `Edit ${initialModel?.alias}`
                  : 'Register Model'}
            </span>
            <KineticSlashes size="xs" />
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-sm border border-transparent text-ink-muted hover:bg-elevated hover:text-ink hover:border-accent transition-colors cursor-pointer"
            aria-label="Close editor"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Live llama-server Command Preview */}
        <div className="bg-canvas px-6 py-3 border-b border-border-subtle">
          <div className="flex items-center justify-between mb-1">
            <span className="text-[11px] font-medium text-ink-muted">llama-server command</span>
            <button
              type="button"
              onClick={() => void handleCopyCommand()}
              className="inline-flex items-center gap-1.5 text-[11px] font-medium text-ink-muted hover:text-ink transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {copiedCmd ? <Check className="h-3 w-3 text-status-ok" /> : <Copy className="h-3 w-3" />}
              {copiedCmd ? 'Copied' : 'Copy'}
            </button>
          </div>
          <pre className="font-mono text-xs text-ink whitespace-pre-wrap break-all leading-relaxed max-h-20 overflow-y-auto">
            {commandPreview}
          </pre>
        </div>

        {/* Tabs */}
        <div className="border-b border-border-subtle bg-surface px-6 flex items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('model')}
            className={`px-3 py-2.5 text-xs border-b-2 -mb-px transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'model'
                ? 'border-accent text-ink font-semibold'
                : 'border-transparent text-ink-muted hover:text-ink hover:border-accent/60'
            }`}
          >
            Model
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('flags')}
            className={`px-3 py-2.5 text-xs border-b-2 -mb-px transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'flags'
                ? 'border-accent text-ink font-semibold'
                : 'border-transparent text-ink-muted hover:text-ink hover:border-accent/60'
            }`}
          >
            {addedFlagCount > 0 ? `llama-server Flags (${addedFlagCount})` : 'llama-server Flags'}
          </button>
        </div>

        {/* Scrollable Form Body */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {error && (
            <div className="rounded-sm border border-status-err/45 bg-status-err/10 px-3.5 py-2.5 text-xs text-status-err">
              {error}
            </div>
          )}

          {/* TAB 1: MODEL */}
          {activeTab === 'model' && (
            <div className="space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-ink-secondary mb-1.5">
                    Model alias <span className="font-mono text-ink-muted">(--alias)</span>
                  </label>
                  <input
                    type="text"
                    value={draft.alias}
                    onChange={(e) => setDraft((p) => ({ ...p, alias: e.target.value }))}
                    placeholder="qwen3-30b-a3b"
                    className="w-full rounded-sm border border-border-strong bg-canvas px-3 py-1.5 font-mono text-xs text-ink focus:border-accent focus:outline-none transition-colors"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-ink-secondary mb-1.5">
                    Architecture <span className="text-ink-muted">(optional)</span>
                  </label>
                  <input
                    type="text"
                    value={draft.architecture || ''}
                    onChange={(e) => setDraft((p) => ({ ...p, architecture: e.target.value }))}
                    placeholder="MoE · 30B (3B active)"
                    className="w-full rounded-sm border border-border-strong bg-canvas px-3 py-1.5 text-xs text-ink focus:border-accent focus:outline-none transition-colors"
                  />
                </div>
              </div>

              {/* Model Source */}
              <div className="space-y-3">
                <div className="inline-flex rounded-sm border border-border-subtle hover:border-accent/70 bg-canvas p-0.5 transition-colors">
                  <button
                    type="button"
                    onClick={() => setDraft((p) => ({ ...p, source: 'local' }))}
                    className={`px-3 py-1 text-xs rounded-sm border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      draft.source === 'local'
                        ? 'border-accent bg-accent text-accent-ink font-semibold'
                        : 'border-transparent text-ink-muted hover:text-ink hover:border-accent/60'
                    }`}
                  >
                    Local GGUF (-m)
                  </button>
                  <button
                    type="button"
                    onClick={() => setDraft((p) => ({ ...p, source: 'huggingface' }))}
                    className={`px-3 py-1 text-xs rounded-sm border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      draft.source === 'huggingface'
                        ? 'border-accent bg-accent text-accent-ink font-semibold'
                        : 'border-transparent text-ink-muted hover:text-ink hover:border-accent/60'
                    }`}
                  >
                    Hugging Face (-hf)
                  </button>
                </div>

                {draft.source === 'local' ? (
                  <div className="space-y-3">
                    {localFiles.length > 0 && (
                      <div>
                        <label className="block text-xs font-medium text-ink-secondary mb-1">
                          Select local file in <span className="font-mono">{config.modelsDir}</span>
                        </label>
                        <select
                          value={
                            localFiles.some(
                              (f) => f.relativePath === draft.ggufPath || f.absolutePath === draft.ggufPath
                            )
                              ? draft.ggufPath
                              : ''
                          }
                          onChange={(e) => {
                            const chosen = localFiles.find(
                              (f) => f.relativePath === e.target.value || f.absolutePath === e.target.value
                            );
                            if (!chosen) return;
                            setDraft((p) => ({
                              ...p,
                              ggufPath: chosen.relativePath,
                              alias: p.alias.trim() ? p.alias : chosen.suggestedAlias,
                              sizeBytes: chosen.sizeBytes,
                              architecture: p.architecture || `${chosen.quant} · GGUF`,
                            }));
                          }}
                          className="w-full rounded-sm border border-border-strong bg-canvas px-3 py-1.5 font-mono text-xs text-ink focus:border-accent focus:outline-none transition-colors"
                        >
                          <option value="">Choose a .gguf file...</option>
                          {localFiles.map((f) => (
                            <option key={f.absolutePath} value={f.relativePath}>
                              {f.filename} ({f.quant} · {formatBytes(f.sizeBytes)})
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                    <div>
                      <label className="block text-xs font-medium text-ink-secondary mb-1.5">
                        Model path <span className="font-mono text-ink-muted">(-m, --model)</span>
                      </label>
                      <input
                        type="text"
                        value={draft.ggufPath}
                        onChange={(e) => setDraft((p) => ({ ...p, ggufPath: e.target.value }))}
                        placeholder="./models/model-Q4_K_M.gguf"
                        className="w-full rounded-sm border border-border-strong bg-canvas px-3 py-1.5 font-mono text-xs text-ink focus:border-accent focus:outline-none transition-colors"
                      />
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-medium text-ink-secondary mb-1.5">
                        Hugging Face repo <span className="font-mono text-ink-muted">(-hf, --hf-repo)</span>
                      </label>
                      <input
                        type="text"
                        value={draft.hfRepo || ''}
                        onChange={(e) => setDraft((p) => ({ ...p, hfRepo: e.target.value }))}
                        placeholder="unsloth/Qwen3-30B-A3B-GGUF"
                        className="w-full rounded-sm border border-border-strong bg-canvas px-3 py-1.5 font-mono text-xs text-ink focus:border-accent focus:outline-none transition-colors"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-ink-secondary mb-1.5">
                        Quant tag
                      </label>
                      <input
                        type="text"
                        value={draft.hfQuant || ''}
                        onChange={(e) => setDraft((p) => ({ ...p, hfQuant: e.target.value }))}
                        placeholder="Q4_K_M"
                        className="w-full rounded-sm border border-border-strong bg-canvas px-3 py-1.5 font-mono text-xs text-ink focus:border-accent focus:outline-none transition-colors"
                      />
                    </div>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-ink-secondary mb-1.5">
                  Description <span className="text-ink-muted">(optional)</span>
                </label>
                <textarea
                  rows={2}
                  value={draft.description}
                  onChange={(e) => setDraft((p) => ({ ...p, description: e.target.value }))}
                  placeholder="Optional notes..."
                  className="w-full rounded-sm border border-border-strong bg-canvas px-3 py-1.5 text-xs text-ink focus:border-accent focus:outline-none transition-colors"
                />
              </div>

              <div>
                <span className="block text-xs font-medium text-ink-secondary mb-1.5">Capabilities</span>
                <div className="flex flex-wrap gap-1.5">
                  {(() => {
                    const supported = new Set(
                      getSupportedCapabilities({
                        alias: draft.alias,
                        ggufPath: draft.ggufPath,
                        hfRepo: draft.hfRepo,
                        hfFile: draft.hfFile,
                        architecture: draft.architecture,
                        extraArgs: draft.llamaArgs.extraArgs,
                        explicitEmbeddings: draft.llamaArgs.embeddings,
                        existingCapabilities: draft.capabilities,
                      })
                    );
                    return CAPABILITIES.filter((cap) => supported.has(cap.key)).map((cap) => {
                      const active = draft.capabilities.includes(cap.key);
                      return (
                        <button
                          key={cap.key}
                          type="button"
                          onClick={() => toggleCapability(cap.key)}
                          className={`px-3 py-1 text-xs font-medium rounded-sm border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                            active
                              ? 'border-accent bg-accent-soft text-accent'
                              : 'border-border-strong bg-canvas text-ink-secondary hover:border-accent hover:text-ink'
                          }`}
                        >
                          {cap.label}
                        </button>
                      );
                    });
                  })()}
                </div>
              </div>

              {/* Runtime Lifecycle & OS Process Wrapper */}
              <div className="pt-4 border-t border-border-subtle space-y-4">
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-3">
                    <label className="text-xs font-medium text-ink-secondary">
                      Idle unload timeout (seconds)
                    </label>
                    <input
                      type="number"
                      min={-1}
                      value={draft.keepAliveSec}
                      onChange={(e) => setDraft((p) => ({ ...p, keepAliveSec: Number(e.target.value) }))}
                      className="w-28 rounded-sm border border-border-strong bg-canvas px-2.5 py-1.5 font-mono text-xs text-right tabular-nums text-ink focus:border-accent focus:outline-none transition-colors"
                    />
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {KEEP_ALIVE_PRESETS.map((p) => (
                      <button
                        key={p.sec}
                        type="button"
                        onClick={() => setDraft((prev) => ({ ...prev, keepAliveSec: p.sec }))}
                        className={`px-2.5 py-1 text-xs font-mono rounded-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          draft.keepAliveSec === p.sec
                            ? 'bg-accent text-accent-ink font-semibold'
                            : 'border border-border-subtle bg-canvas text-ink-secondary hover:border-accent hover:text-ink'
                        }`}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-ink-secondary mb-1.5">
                      Process wrapper
                    </label>
                    <select
                      value={draft.wrapper.type}
                      onChange={(e) => {
                        const type = e.target.value as WrapperPrefixType;
                        setDraft((p) => ({
                          ...p,
                          wrapper:
                            type === 'taskset'
                              ? { type, tasksetCores: p.wrapper.tasksetCores || '0-15' }
                              : { type },
                        }));
                      }}
                      className="w-full rounded-sm border border-border-strong bg-canvas px-3 py-1.5 font-mono text-xs text-ink focus:border-accent focus:outline-none transition-colors"
                    >
                      <option value="none">None</option>
                      <option value="numactl-interleave">numactl --interleave=all</option>
                      <option value="taskset">taskset -c</option>
                    </select>
                  </div>
                  {draft.wrapper.type === 'taskset' && (
                    <div>
                      <label className="block text-xs font-medium text-ink-secondary mb-1.5">
                        CPU cores <span className="font-mono text-ink-muted">(taskset -c)</span>
                      </label>
                      <input
                        type="text"
                        value={draft.wrapper.tasksetCores || '0-15'}
                        onChange={(e) =>
                          setDraft((p) => ({
                            ...p,
                            wrapper: { type: 'taskset', tasksetCores: e.target.value },
                          }))
                        }
                        placeholder="0-15"
                        className="w-full rounded-sm border border-border-strong bg-canvas px-3 py-1.5 font-mono text-xs text-ink focus:border-accent focus:outline-none transition-colors"
                      />
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: LLAMA-SERVER FLAGS */}
          {activeTab === 'flags' && (
            <div className="space-y-7">
              {/* 1. Core llama-server Flags */}
              <section className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle pb-2">
                  <h3 className="text-xs font-semibold text-ink">Core flags</h3>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={autoTuning}
                      onClick={async () => {
                        const targetParallel = Math.max(
                          4,
                          draft.llamaArgs.parallel > 0 ? draft.llamaArgs.parallel : 4
                        );
                        // Persist --no-mmproj and --ctx-checkpoints 4 into argsInput (source of truth for extraArgs)
                        const nextTokens = [...parsedArgs];
                        if (!nextTokens.includes('--no-mmproj')) {
                          nextTokens.push('--no-mmproj');
                        }
                        const hasCp = nextTokens.some(
                          (t) => t === '--ctx-checkpoints' || t.startsWith('--ctx-checkpoints=')
                        );
                        if (!hasCp) {
                          nextTokens.push('--ctx-checkpoints', '4');
                        }
                        setArgsInput(formatCliArgv(nextTokens));

                        setDraft((prev) => ({
                          ...prev,
                          llamaArgs: {
                            ...prev.llamaArgs,
                            parallel: targetParallel,
                            flashAttn: 'on',
                            cacheTypeK: 'q8_0',
                            cacheTypeV: 'q8_0',
                            jinja: true,
                          },
                        }));

                        // Auto-tune context & layer offload against real VRAM for the swarm slot count
                        setAutoTuning(true);
                        setError(null);
                        try {
                          const matchedLocal = localFiles.find(
                            (f) =>
                              f.relativePath === draft.ggufPath ||
                              f.absolutePath === draft.ggufPath
                          );
                          const res = await fetch('/api/models/auto-tune', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                              alias: draft.alias,
                              ggufPath: draft.ggufPath,
                              hfRepo: draft.hfRepo,
                              hfQuant: draft.hfQuant,
                              parallel: targetParallel,
                              sizeBytes: matchedLocal?.sizeBytes,
                              mmprojPath: '',
                              noMmproj: true,
                            }),
                          });
                          const data = await res.json();
                          if (!res.ok) throw new Error(data.error || 'Auto-tune failed');
                          setAutoTuneResult(data);
                          setDraft((prev) => ({
                            ...prev,
                            llamaArgs: {
                              ...prev.llamaArgs,
                              ...data.llamaArgsPatch,
                              parallel: targetParallel,
                              jinja: true,
                            },
                          }));
                        } catch (err) {
                          setError(err instanceof Error ? err.message : 'Swarm auto-tune failed');
                        } finally {
                          setAutoTuning(false);
                        }
                      }}
                      className="px-2.5 py-1 text-[11px] font-mono rounded-sm border border-accent/60 bg-accent-soft/40 text-accent hover:bg-accent hover:text-accent-ink transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
                    >
                      Apply Swarm Preset (-np 4)
                    </button>
                    <button
                      type="button"
                      disabled={autoTuning}
                      onClick={async () => {
                        setAutoTuning(true);
                        setError(null);
                        try {
                          const matchedLocal = localFiles.find(
                            (f) =>
                              f.relativePath === draft.ggufPath ||
                              f.absolutePath === draft.ggufPath
                          );
                          const mmprojIdx = parsedArgs.findIndex(
                            (t) => t === '--mmproj' || t === '-mm'
                          );
                          const mmprojEq = parsedArgs.find((t) => t.startsWith('--mmproj='));
                          const detectedMmproj =
                            mmprojIdx !== -1 && parsedArgs[mmprojIdx + 1]
                              ? parsedArgs[mmprojIdx + 1]
                              : mmprojEq
                                ? mmprojEq.slice('--mmproj='.length)
                                : '';
                          const noMmprojFlag = parsedArgs.includes('--no-mmproj');
                          const res = await fetch('/api/models/auto-tune', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                              alias: draft.alias,
                              ggufPath: draft.ggufPath,
                              hfRepo: draft.hfRepo,
                              hfQuant: draft.hfQuant,
                              parallel: draft.llamaArgs.parallel,
                              sizeBytes: matchedLocal?.sizeBytes,
                              mmprojPath: detectedMmproj,
                              noMmproj: noMmprojFlag,
                            }),
                          });
                          const data = await res.json();
                          if (!res.ok) throw new Error(data.error || 'Auto-tune failed');
                          setAutoTuneResult(data);
                        } catch (err) {
                          setError(err instanceof Error ? err.message : 'Auto-tune failed');
                        } finally {
                          setAutoTuning(false);
                        }
                      }}
                      className="px-2.5 py-1 text-[11px] font-mono rounded-sm border border-border-strong bg-elevated text-ink hover:border-accent hover:text-accent transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
                    >
                      {autoTuning ? 'Probing GPU/VRAM…' : 'Auto-Tune for Hardware'}
                    </button>
                  </div>
                </div>

                {autoTuneResult && (
                  <div className="rounded-sm border border-accent/45 bg-canvas/80 p-3.5 space-y-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 font-mono">
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                            autoTuneResult.fitStatus === 'full-gpu'
                              ? 'bg-status-ok/15 text-status-ok'
                              : autoTuneResult.fitStatus === 'partial-gpu'
                                ? 'bg-status-warn/15 text-status-warn'
                                : 'bg-elevated text-ink-muted'
                          }`}
                        >
                          {autoTuneResult.fitStatus.toUpperCase()}
                        </span>
                        {autoTuneResult.kvExact && (
                          <span className="rounded px-1.5 py-0.5 text-[10px] font-semibold bg-elevated text-ink-secondary">
                            EXACT GGUF
                          </span>
                        )}
                        <span className="text-ink">
                          {autoTuneResult.detectedGpuName
                            ? `${autoTuneResult.detectedGpuName} (${autoTuneResult.freeVramGb} free / ${autoTuneResult.totalVramGb} GB VRAM · ${autoTuneResult.usableVramGb} GB usable)`
                            : `CPU (${autoTuneResult.freeRamGb} free / ${autoTuneResult.totalRamGb} GB RAM)`}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setDraft((prev) => ({
                            ...prev,
                            llamaArgs: {
                              ...prev.llamaArgs,
                              ...autoTuneResult.llamaArgsPatch,
                            },
                          }));
                        }}
                        className="px-2.5 py-1 rounded-sm bg-accent text-accent-ink text-[11px] font-semibold hover:bg-accent-hover cursor-pointer"
                      >
                        Apply Recommended
                      </button>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] text-ink-secondary bg-surface/80 border border-border-subtle rounded-sm px-2.5 py-1.5">
                      {autoTuneResult.fitStatus === 'partial-gpu' ? (
                        <>
                          <span>
                            VRAM: <strong className="text-ink">{autoTuneResult.estimatedVramGb} GB</strong> / {autoTuneResult.usableVramGb} GB
                          </span>
                          <span>
                            RAM spill: <strong className="text-ink">{autoTuneResult.estimatedRamGb} GB</strong>
                          </span>
                          <span className="text-ink-muted">
                            ({autoTuneResult.estimatedModelGb} GB weights + {autoTuneResult.estimatedKvGb} GB KV + {autoTuneResult.estimatedOverheadGb} GB runtime = {autoTuneResult.estimatedTotalGb} GB total)
                          </span>
                        </>
                      ) : autoTuneResult.fitStatus === 'cpu-only' ? (
                        <>
                          <span>
                            RAM: <strong className="text-ink">{autoTuneResult.estimatedRamGb} GB</strong>
                          </span>
                          <span className="text-ink-muted">
                            ({autoTuneResult.estimatedModelGb} GB weights + {autoTuneResult.estimatedKvGb} GB KV + {autoTuneResult.estimatedOverheadGb} GB runtime)
                          </span>
                        </>
                      ) : (
                        <>
                          <span>
                            VRAM: <strong className="text-ink">{autoTuneResult.estimatedVramGb} GB</strong> / {autoTuneResult.usableVramGb} GB
                          </span>
                          <span className="text-ink-muted">
                            ({autoTuneResult.estimatedModelGb} GB weights + {autoTuneResult.estimatedKvGb} GB KV + {autoTuneResult.estimatedOverheadGb} GB runtime)
                          </span>
                        </>
                      )}
                    </div>
                    <ul className="space-y-1 text-[11px] text-ink-muted list-disc pl-4">
                      {autoTuneResult.reasoning.map((line, i) => (
                        <li key={i}>{line}</li>
                      ))}
                    </ul>
                    {autoTuneResult.draftCandidates.length > 0 && (
                      <div className="pt-2 border-t border-border-subtle space-y-1.5">
                        <div className="text-[11px] font-semibold text-ink">
                          Speculative Decoding Draft Models (<code className="font-mono">--model-draft</code>)
                        </div>
                        <div className="space-y-1.5">
                          {autoTuneResult.draftCandidates.slice(0, 3).map((cand) => (
                            <div
                              key={cand.alias}
                              className="flex items-center justify-between gap-2 rounded-sm border border-border-subtle bg-surface px-2.5 py-1.5 text-[11px]"
                            >
                              <div className="min-w-0">
                                <span className="font-mono font-semibold text-ink">{cand.alias}</span>
                                <span className="ml-2 font-mono text-status-ok">{cand.estimatedSpeedup}</span>
                                <span className="ml-2 text-ink-muted">{cand.reason}</span>
                              </div>
                              <button
                                type="button"
                                onClick={() => {
                                  setDraft((prev) => ({
                                    ...prev,
                                    llamaArgs: {
                                      ...prev.llamaArgs,
                                      draftModelPath: cand.ggufPath,
                                      draftMax: cand.recommendedDraftMax,
                                      draftNgl: cand.recommendedDraftNgl,
                                    },
                                  }));
                                }}
                                className="shrink-0 rounded-sm border border-accent/60 bg-accent-soft/30 px-2 py-0.5 font-mono text-[10px] text-accent hover:bg-accent hover:text-accent-ink cursor-pointer"
                              >
                                Pair Draft
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-3.5">
                  <div>
                    <label className="block text-xs text-ink mb-1">
                      <span className="font-mono font-semibold">-ngl</span>{' '}
                      <span className="text-ink-muted">(--n-gpu-layers)</span>
                    </label>
                    <input
                      type="text"
                      value={String(draft.llamaArgs.ngl)}
                      onChange={(e) => {
                        const raw = e.target.value.trim().toLowerCase();
                        if (raw === 'auto' || raw === 'all') {
                          updateArgs('ngl', raw);
                        } else if (raw === '') {
                          updateArgs('ngl', 'auto');
                        } else {
                          const num = Number(raw);
                          updateArgs('ngl', Number.isFinite(num) ? Math.max(0, Math.round(num)) : 'auto');
                        }
                      }}
                      placeholder="auto, all, or 99"
                      className="w-full rounded-sm border border-border-strong bg-canvas px-2.5 py-1.5 font-mono text-xs tabular-nums text-ink focus:border-accent focus:outline-none transition-colors"
                    />
                  </div>

                  <div>
                    <label className="block text-xs text-ink mb-1">
                      <span className="font-mono font-semibold">-c</span>{' '}
                      <span className="text-ink-muted">(--ctx-size)</span>
                    </label>
                    <input
                      type="number"
                      min={0}
                      step={1024}
                      value={draft.llamaArgs.ctxSize}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        updateArgs('ctxSize', Number.isFinite(val) ? Math.max(0, val) : 0);
                      }}
                      placeholder="0 = base model ctx (auto-compact at 1/3)"
                      className="w-full rounded-sm border border-border-strong bg-canvas px-2.5 py-1.5 font-mono text-xs tabular-nums text-ink focus:border-accent focus:outline-none transition-colors"
                    />
                    <p className="mt-1 text-[10px] text-ink-muted">
                      0 uses the base model&apos;s native context and auto-compacts at 1/3 max ctx.
                    </p>
                  </div>

                  <div>
                    <label className="block text-xs text-ink mb-1">
                      <span className="font-mono font-semibold">-t</span>{' '}
                      <span className="text-ink-muted">(--threads)</span>
                    </label>
                    <input
                      type="number"
                      min={-1}
                      placeholder="-1 (auto)"
                      value={draft.llamaArgs.threads ?? ''}
                      onChange={(e) =>
                        updateArgs('threads', e.target.value !== '' ? Number(e.target.value) : null)
                      }
                      className="w-full rounded-sm border border-border-strong bg-canvas px-2.5 py-1.5 font-mono text-xs tabular-nums text-ink focus:border-accent focus:outline-none transition-colors"
                    />
                  </div>

                  <div>
                    <label className="block text-xs text-ink mb-1">
                      <span className="font-mono font-semibold">-b</span>{' '}
                      <span className="text-ink-muted">(--batch-size)</span>
                    </label>
                    <input
                      type="number"
                      min={32}
                      step={256}
                      value={draft.llamaArgs.batchSize}
                      onChange={(e) => updateArgs('batchSize', Number(e.target.value) || 2048)}
                      className="w-full rounded-sm border border-border-strong bg-canvas px-2.5 py-1.5 font-mono text-xs tabular-nums text-ink focus:border-accent focus:outline-none transition-colors"
                    />
                  </div>

                  <div>
                    <label className="block text-xs text-ink mb-1">
                      <span className="font-mono font-semibold">-ub</span>{' '}
                      <span className="text-ink-muted">(--ubatch-size)</span>
                    </label>
                    <input
                      type="number"
                      min={32}
                      step={128}
                      value={draft.llamaArgs.ubatchSize}
                      onChange={(e) => updateArgs('ubatchSize', Number(e.target.value) || 512)}
                      className="w-full rounded-sm border border-border-strong bg-canvas px-2.5 py-1.5 font-mono text-xs tabular-nums text-ink focus:border-accent focus:outline-none transition-colors"
                    />
                  </div>

                  <div>
                    <label className="block text-xs text-ink mb-1">
                      <span className="font-mono font-semibold">-np</span>{' '}
                      <span className="text-ink-muted">(--parallel)</span>
                    </label>
                    <input
                      type="number"
                      min={-1}
                      max={64}
                      value={draft.llamaArgs.parallel}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        updateArgs('parallel', Number.isFinite(v) ? (v === 0 ? 1 : v) : 1);
                      }}
                      className="w-full rounded-sm border border-border-strong bg-canvas px-2.5 py-1.5 font-mono text-xs tabular-nums text-ink focus:border-accent focus:outline-none transition-colors"
                    />
                    {(draft.llamaArgs.parallel > 1 || draft.llamaArgs.parallel === -1) && (
                      <p className="mt-1 text-[10px] font-mono text-accent tabular-nums">
                        {draft.llamaArgs.ctxSize > 0
                          ? `Per-slot: ${Math.floor(
                              draft.llamaArgs.ctxSize /
                                (draft.llamaArgs.parallel === -1 ? 4 : draft.llamaArgs.parallel)
                            ).toLocaleString()} tok (${draft.llamaArgs.ctxSize.toLocaleString()} ÷ ${
                              draft.llamaArgs.parallel === -1 ? 'auto' : draft.llamaArgs.parallel
                            })`
                          : `Shared base ctx ÷ ${
                              draft.llamaArgs.parallel === -1 ? 'auto' : draft.llamaArgs.parallel
                            } slots`}
                      </p>
                    )}
                  </div>

                  <div>
                    <label className="block text-xs text-ink mb-1">
                      <span className="font-mono font-semibold">-fa</span>{' '}
                      <span className="text-ink-muted">(--flash-attn)</span>
                    </label>
                    <select
                      value={normalizeFlashAttnUi(draft.llamaArgs.flashAttn)}
                      onChange={(e) => updateArgs('flashAttn', e.target.value as FlashAttnMode)}
                      className="w-full rounded-sm border border-border-strong bg-canvas px-2.5 py-1.5 font-mono text-xs text-ink focus:border-accent focus:outline-none transition-colors"
                    >
                      <option value="auto">auto</option>
                      <option value="on">on</option>
                      <option value="off">off</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs text-ink mb-1">
                      <span className="font-mono font-semibold">-ctk</span>{' '}
                      <span className="text-ink-muted">(--cache-type-k)</span>
                    </label>
                    <select
                      value={draft.llamaArgs.cacheTypeK}
                      onChange={(e) => updateArgs('cacheTypeK', e.target.value as KvCacheType)}
                      className="w-full rounded-sm border border-border-strong bg-canvas px-2.5 py-1.5 font-mono text-xs text-ink focus:border-accent focus:outline-none transition-colors"
                    >
                      {KV_CACHE_TYPES.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs text-ink mb-1">
                      <span className="font-mono font-semibold">-ctv</span>{' '}
                      <span className="text-ink-muted">(--cache-type-v)</span>
                    </label>
                    <select
                      value={draft.llamaArgs.cacheTypeV}
                      onChange={(e) => updateArgs('cacheTypeV', e.target.value as KvCacheType)}
                      className="w-full rounded-sm border border-border-strong bg-canvas px-2.5 py-1.5 font-mono text-xs text-ink focus:border-accent focus:outline-none transition-colors"
                    >
                      {KV_CACHE_TYPES.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-x-6 gap-y-2 pt-1">
                  <PillSwitch
                    variant="inline"
                    compact
                    checked={draft.llamaArgs.jinja}
                    onChange={(next) => updateArgs('jinja', next)}
                    label="--jinja"
                  />
                  <PillSwitch
                    variant="inline"
                    compact
                    checked={draft.llamaArgs.embeddings}
                    onChange={(next) => updateArgs('embeddings', next)}
                    label="--embedding"
                  />
                </div>
              </section>

              {/* 2. Unified Arguments Section (Search-to-Insert + Arguments Box) */}
              <section className="space-y-3">
                <div className="flex items-center justify-between border-b border-border-subtle pb-2">
                  <h3 className="text-xs font-semibold text-ink">Arguments</h3>
                  {argsInput.trim().length > 0 && (
                    <button
                      type="button"
                      onClick={() => setArgsInput('')}
                      className="text-[11px] font-medium text-ink-muted hover:text-ink transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                </div>

                {/* Search all llama-server flags & insert into Arguments */}
                <div ref={searchBoxRef} className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-ink-muted" />
                  <input
                    type="text"
                    value={flagSearch}
                    onFocus={() => setSearchOpen(true)}
                    onChange={(e) => {
                      setFlagSearch(e.target.value);
                      setSearchOpen(true);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        setSearchOpen(false);
                        return;
                      }
                      if (!searchOpen && (e.key === 'ArrowDown' || e.key === 'Enter')) {
                        setSearchOpen(true);
                        return;
                      }
                      if (e.key === 'ArrowDown') {
                        e.preventDefault();
                        setHighlightedIdx((prev) =>
                          matchingFlags.length > 0 ? (prev + 1) % matchingFlags.length : 0
                        );
                      } else if (e.key === 'ArrowUp') {
                        e.preventDefault();
                        setHighlightedIdx((prev) =>
                          matchingFlags.length > 0
                            ? (prev - 1 + matchingFlags.length) % matchingFlags.length
                            : 0
                        );
                      } else if (e.key === 'Enter' && searchOpen && matchingFlags.length > 0) {
                        e.preventDefault();
                        const chosen = matchingFlags[highlightedIdx] || matchingFlags[0];
                        if (chosen) insertFlagIntoArguments(chosen);
                      }
                    }}
                    placeholder="Search llama-server flags to add (--n-cpu-moe, --override-tensor, --temp, --rope-scaling...)"
                    className="w-full rounded-sm border border-border-strong bg-canvas pl-8 pr-8 py-1.5 font-mono text-xs text-ink focus:border-accent focus:outline-none transition-colors"
                  />
                  {flagSearch && (
                    <button
                      type="button"
                      onClick={() => setFlagSearch('')}
                      aria-label="Clear flag search"
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-muted hover:text-ink cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}

                  {searchOpen && (
                    <div
                      role="listbox"
                      aria-label="llama-server flags"
                      className="absolute left-0 right-0 top-full z-20 mt-1 max-h-64 overflow-y-auto divide-y divide-border-subtle rounded-sm border border-border-strong bg-surface shadow-lg"
                    >
                      {matchingFlags.length === 0 ? (
                        <div className="px-3.5 py-3 text-xs text-ink-muted">
                          No matching flag in catalog — type any llama-server flag directly in the arguments box below.
                        </div>
                      ) : (
                        matchingFlags.map((item, idx) => {
                          const isHighlighted = idx === highlightedIdx;
                          return (
                            <button
                              key={item.id}
                              type="button"
                              role="option"
                              aria-selected={isHighlighted}
                              onMouseEnter={() => setHighlightedIdx(idx)}
                              onClick={() => insertFlagIntoArguments(item)}
                              className={`w-full px-3.5 py-2 text-left flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                                isHighlighted ? 'bg-elevated' : 'hover:bg-elevated/60'
                              }`}
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="font-mono text-xs font-semibold text-ink">
                                    {item.flag}
                                  </span>
                                  {item.aliases.length > 0 && (
                                    <span className="font-mono text-[11px] text-ink-muted">
                                      ({item.aliases.join(', ')})
                                    </span>
                                  )}
                                </div>
                                <p className="text-[11px] text-ink-secondary truncate mt-0.5">
                                  {item.description}
                                </p>
                              </div>
                              <div className="shrink-0 flex items-center gap-2 font-mono text-[11px] text-ink-muted">
                                {item.takesValue ? (
                                  <span>
                                    {item.defaultText !== null ? item.defaultText : '<value>'}
                                  </span>
                                ) : (
                                  <span>flag</span>
                                )}
                                <Plus className="h-3.5 w-3.5 text-ink-muted" />
                              </div>
                            </button>
                          );
                        })
                      )}
                    </div>
                  )}
                </div>

                {/* Single Arguments Box */}
                <textarea
                  ref={argsTextareaRef}
                  rows={5}
                  value={argsInput}
                  onChange={(e) => setArgsInput(e.target.value)}
                  spellCheck={false}
                  placeholder="Type or search flags above, e.g. --n-cpu-moe 24 --temp 0.7 --reasoning-format deepseek"
                  className="w-full rounded-sm border border-border-strong bg-canvas px-3.5 py-2.5 font-mono text-xs text-ink leading-relaxed focus:border-accent focus:outline-none transition-colors"
                />
              </section>
            </div>
          )}
        </form>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 border-t border-border-subtle bg-canvas/60 px-6 py-4">
          <span className="text-xs text-ink-muted hidden sm:inline">
            {isCurrentlyRunning
              ? 'Model is running — restart to apply flag changes now.'
              : 'Applied next time this model starts.'}
          </span>
          <div className="flex items-center gap-2 ml-auto">
            <button
              type="button"
              onClick={onClose}
              className="rounded-sm border border-border-strong bg-canvas px-3 py-1.5 text-xs font-medium text-ink-secondary hover:text-ink hover:border-accent transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Cancel
            </button>
            {isCurrentlyRunning ? (
              <>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void submitWithRestart(false)}
                  className="rounded-sm border border-border-strong bg-canvas px-3 py-1.5 text-xs font-medium text-ink-secondary hover:text-ink hover:border-accent disabled:opacity-45 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Save Only
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void submitWithRestart(true)}
                  className="kinetic-btn bg-accent px-4 py-1.5 text-xs font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {saving ? 'Restarting...' : 'Save & Restart'}
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={saving}
                onClick={() => void submitWithRestart(false)}
                className="kinetic-btn bg-accent px-4 py-1.5 text-xs font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {saving ? 'Saving...' : isEditing ? 'Save' : 'Register Model'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
