import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import YAML from 'yaml';
import type {
  DaemonConfig,
  ModelEntry,
  LlamaServerArgs,
  ModelCapability,
  KvCacheType,
  LoadModeType,
  LazyModeType,
  FlashAttnMode,
} from '../shared/types.ts';
import { detectModelCapabilities } from '../shared/modelCapabilities.ts';
import {
  filterProxyManagedFlags,
  formatCliArgv,
  hasExplicitFlag,
  tokenizeCliArgs,
} from '../shared/cliArgs.ts';
import { getKvCacheDir } from './kvCacheService.ts';
import {
  KV_CACHE_TYPES,
  LAZY_MODES,
  LOAD_MODES,
  migrateDeprecatedLlamaFlags,
  serializeExtraFlagMap,
} from '../shared/llamaFlags.ts';

export const CONFIG_FILE_PATH = path.resolve(process.cwd(), 'models.yaml');

const ALIAS_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,79}$/;
const SAFE_CORES_PATTERN = /^[0-9,-]{1,32}$/;

export function createDefaultLlamaArgs(overrides?: Partial<LlamaServerArgs>): LlamaServerArgs {
  return {
    ngl: 'auto',
    ctxSize: 0,
    batchSize: 2048,
    ubatchSize: 512,
    parallel: 1,
    threads: null,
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
    loadMode: 'auto',
    lazyMode: 'auto',
    fit: 'on',
    fitCtx: null,
    fitTarget: '',
    draftModelPath: '',
    draftMax: null,
    draftMin: null,
    draftNgl: null,
    flags: {},
    extraArgs: [],
    ...overrides,
  };
}

export function createDefaultConfig(): DaemonConfig {
  const llamaBin = process.env.LLAMA_SERVER_BIN?.trim() || 'llama-server';
  const modelsDir = process.env.MODELS_DIR?.trim() || './models';

  return {
    version: 1,
    listenHost: '127.0.0.1',
    upstreamPort: 8081,
    llamaServerBin: llamaBin,
    modelsDir,
    defaultKeepAliveSec: 300,
    healthCheckTimeoutMs: 120000,
    healthPollIntervalMs: 250,
    gracefulStopTimeoutMs: 5000,
    executionMode: 'auto',
    ggufSecurityScan: false,
    models: {},
  };
}

export function sanitizeAlias(raw: string): string {
  const trimmed = raw.trim();
  if (!ALIAS_PATTERN.test(trimmed)) {
    throw new Error(
      'Model alias must start with an alphanumeric character and use only letters, numbers, dots, hyphens, underscores, or colons (max 80 chars).'
    );
  }
  return trimmed;
}

export function validateExtraArg(arg: string): string {
  const cleaned = arg.trim();
  if (!cleaned) return '';
  if (cleaned.includes('\0')) {
    throw new Error('CLI arguments cannot contain null bytes.');
  }
  if (cleaned.length > 4096) {
    throw new Error('Individual CLI argument exceeds 4096 character limit.');
  }
  return cleaned;
}

export function normalizeModelEntry(aliasKey: string, raw: Partial<ModelEntry>): ModelEntry {
  const alias = sanitizeAlias(raw.alias || aliasKey);
  const validCapabilities: ModelCapability[] = [
    'chat',
    'tools',
    'embeddings',
    'vision',
    'reasoning',
    'image',
  ];
  const parsedCaps: ModelCapability[] = Array.isArray(raw.capabilities)
    ? raw.capabilities.filter((c): c is ModelCapability => validCapabilities.includes(c as ModelCapability))
    : [];
  const capabilities: ModelCapability[] =
    parsedCaps.length > 0
      ? [...parsedCaps]
      : detectModelCapabilities({
          alias,
          ggufPath: raw.ggufPath,
          hfRepo: raw.hfRepo,
          hfFile: raw.hfFile,
          architecture: raw.architecture,
          extraArgs: raw.llamaArgs?.extraArgs,
          explicitEmbeddings: raw.llamaArgs?.embeddings,
        }).capabilities;

  const mmprojCheckArgs = raw.llamaArgs?.extraArgs || [];
  const hasMmproj =
    !mmprojCheckArgs.some((a) => a.trim() === '--no-mmproj') &&
    mmprojCheckArgs.some((a) => /^--?mmproj(?:=|$)/i.test(a.trim()));
  if (hasMmproj && !capabilities.includes('vision')) {
    capabilities.push('vision');
  }

  const source = raw.source === 'huggingface' ? 'huggingface' : 'local';
  const wrapperType =
    raw.wrapper?.type === 'numactl-interleave' || raw.wrapper?.type === 'taskset'
      ? raw.wrapper.type
      : 'none';

  const tasksetCores =
    wrapperType === 'taskset' && raw.wrapper?.tasksetCores && SAFE_CORES_PATTERN.test(raw.wrapper.tasksetCores.trim())
      ? raw.wrapper.tasksetCores.trim()
      : wrapperType === 'taskset'
        ? '0-15'
        : undefined;

  const rawArgs: Partial<LlamaServerArgs> = raw.llamaArgs || {};
  const overrideTensors = Array.isArray(rawArgs.overrideTensors)
    ? rawArgs.overrideTensors.map((t) => validateExtraArg(String(t))).filter(Boolean)
    : [];
  const rawExtraArgs = Array.isArray(rawArgs.extraArgs)
    ? rawArgs.extraArgs.map((a) => validateExtraArg(String(a))).filter(Boolean)
    : typeof (rawArgs.extraArgs as unknown) === 'string'
      ? tokenizeCliArgs(String(rawArgs.extraArgs)).map((a) => validateExtraArg(a)).filter(Boolean)
      : [];
  const migrated = migrateDeprecatedLlamaFlags(rawExtraArgs);
  const extraArgs = migrated.cleanedArgs;

  const validKvSet = new Set<string>(KV_CACHE_TYPES);
  const validLoadModes = new Set<string>(LOAD_MODES);
  const validLazyModes = new Set<string>(LAZY_MODES);

  const normalizeNgl = (val: unknown): number | 'auto' | 'all' => {
    if (val === 'auto' || val === 'all') return val;
    if (typeof val === 'number' && Number.isFinite(val)) {
      return Math.max(0, Math.min(999, Math.round(val)));
    }
    if (typeof val === 'string') {
      const trimmed = val.trim().toLowerCase();
      if (trimmed === 'auto' || trimmed === 'all') return trimmed;
      const n = Number(trimmed);
      if (Number.isFinite(n)) return Math.max(0, Math.min(999, Math.round(n)));
    }
    return 'auto';
  };

  const normalizeFlashAttn = (val: unknown): FlashAttnMode => {
    if (val === 'on' || val === true) return 'on';
    if (val === 'off' || val === false) return 'off';
    return 'auto';
  };

  const normalizeLoadMode = (val: unknown): LoadModeType => {
    if (typeof val === 'string' && validLoadModes.has(val)) return val as LoadModeType;
    if (migrated.inferredLoadMode) return migrated.inferredLoadMode;
    return 'auto';
  };

  const normalizeLazyMode = (val: unknown): LazyModeType => {
    if (typeof val === 'string' && validLazyModes.has(val)) return val as LazyModeType;
    return 'auto';
  };

  const cleanFlags: Record<string, string | number | boolean | string[]> = {};
  if (rawArgs.flags && typeof rawArgs.flags === 'object' && !Array.isArray(rawArgs.flags)) {
    for (const [k, v] of Object.entries(rawArgs.flags)) {
      if (!/^[a-zA-Z0-9_-]{1,64}$/.test(k)) continue;
      if (typeof v === 'boolean') {
        if (v) cleanFlags[k] = true;
      } else if (typeof v === 'number' && Number.isFinite(v)) {
        cleanFlags[k] = v;
      } else if (typeof v === 'string') {
        const safe = validateExtraArg(v);
        if (safe) cleanFlags[k] = safe;
      } else if (Array.isArray(v)) {
        const list = v.map((item) => validateExtraArg(String(item))).filter(Boolean);
        if (list.length > 0) cleanFlags[k] = list;
      }
    }
  }

  return {
    alias,
    description: typeof raw.description === 'string' ? raw.description.slice(0, 500) : '',
    source,
    ggufPath: typeof raw.ggufPath === 'string' ? raw.ggufPath.trim() : '',
    hfRepo: typeof raw.hfRepo === 'string' && raw.hfRepo.trim() ? raw.hfRepo.trim() : undefined,
    hfFile: typeof raw.hfFile === 'string' && raw.hfFile.trim() ? raw.hfFile.trim() : undefined,
    hfQuant: typeof raw.hfQuant === 'string' && raw.hfQuant.trim() ? raw.hfQuant.trim() : undefined,
    sizeBytes: typeof raw.sizeBytes === 'number' && Number.isFinite(raw.sizeBytes) && raw.sizeBytes >= 0
      ? Math.round(raw.sizeBytes)
      : undefined,
    architecture: typeof raw.architecture === 'string' && raw.architecture.trim()
      ? raw.architecture.trim().slice(0, 80)
      : undefined,
    capabilities: capabilities.length > 0 ? capabilities : (['chat'] as ModelCapability[]),
    keepAliveSec:
      typeof raw.keepAliveSec === 'number' && Number.isFinite(raw.keepAliveSec)
        ? Math.max(-1, Math.min(86400, Math.round(raw.keepAliveSec)))
        : 300,
    wrapper: tasksetCores ? { type: wrapperType, tasksetCores } : { type: wrapperType },
    llamaArgs: createDefaultLlamaArgs({
      ngl: normalizeNgl(rawArgs.ngl),
      ctxSize: typeof rawArgs.ctxSize === 'number' && Number.isFinite(rawArgs.ctxSize) ? Math.max(0, Math.min(2097152, Math.round(rawArgs.ctxSize))) : 0,
      batchSize: typeof rawArgs.batchSize === 'number' && Number.isFinite(rawArgs.batchSize) ? Math.max(32, Math.min(65536, Math.round(rawArgs.batchSize))) : 2048,
      ubatchSize: typeof rawArgs.ubatchSize === 'number' && Number.isFinite(rawArgs.ubatchSize) ? Math.max(32, Math.min(65536, Math.round(rawArgs.ubatchSize))) : 512,
      parallel: typeof rawArgs.parallel === 'number' && Number.isFinite(rawArgs.parallel) ? Math.max(-1, Math.min(64, Math.round(rawArgs.parallel))) : 1,
      threads: typeof rawArgs.threads === 'number' && Number.isFinite(rawArgs.threads) && rawArgs.threads !== 0 ? Math.max(-1, Math.min(512, Math.round(rawArgs.threads))) : null,
      flashAttn: normalizeFlashAttn(rawArgs.flashAttn),
      cacheTypeK: typeof rawArgs.cacheTypeK === 'string' && validKvSet.has(rawArgs.cacheTypeK) ? (rawArgs.cacheTypeK as KvCacheType) : 'q8_0',
      cacheTypeV: typeof rawArgs.cacheTypeV === 'string' && validKvSet.has(rawArgs.cacheTypeV) ? (rawArgs.cacheTypeV as KvCacheType) : 'q8_0',
      jinja: rawArgs.jinja !== undefined ? Boolean(rawArgs.jinja) : true,
      embeddings: Boolean(rawArgs.embeddings),
      overrideTensors,
      ropeScaling: rawArgs.ropeScaling === 'linear' || rawArgs.ropeScaling === 'yarn' ? rawArgs.ropeScaling : 'none',
      ropeScale: typeof rawArgs.ropeScale === 'number' && Number.isFinite(rawArgs.ropeScale) && rawArgs.ropeScale > 0 ? rawArgs.ropeScale : null,
      ropeFreqBase: typeof rawArgs.ropeFreqBase === 'number' && Number.isFinite(rawArgs.ropeFreqBase) && rawArgs.ropeFreqBase > 0 ? rawArgs.ropeFreqBase : null,
      ropeFreqScale: typeof rawArgs.ropeFreqScale === 'number' && Number.isFinite(rawArgs.ropeFreqScale) && rawArgs.ropeFreqScale > 0 ? rawArgs.ropeFreqScale : null,
      yarnOrigCtx: typeof rawArgs.yarnOrigCtx === 'number' && Number.isFinite(rawArgs.yarnOrigCtx) && rawArgs.yarnOrigCtx > 0 ? Math.round(rawArgs.yarnOrigCtx) : null,
      yarnExtFactor: typeof rawArgs.yarnExtFactor === 'number' && Number.isFinite(rawArgs.yarnExtFactor) ? rawArgs.yarnExtFactor : null,
      yarnAttnFactor: typeof rawArgs.yarnAttnFactor === 'number' && Number.isFinite(rawArgs.yarnAttnFactor) ? rawArgs.yarnAttnFactor : null,
      yarnBetaSlow: typeof rawArgs.yarnBetaSlow === 'number' && Number.isFinite(rawArgs.yarnBetaSlow) ? rawArgs.yarnBetaSlow : null,
      yarnBetaFast: typeof rawArgs.yarnBetaFast === 'number' && Number.isFinite(rawArgs.yarnBetaFast) ? rawArgs.yarnBetaFast : null,
      loadMode: normalizeLoadMode(rawArgs.loadMode),
      lazyMode: normalizeLazyMode(rawArgs.lazyMode),
      fit: rawArgs.fit === 'off' ? 'off' : 'on',
      fitCtx: typeof rawArgs.fitCtx === 'number' && Number.isFinite(rawArgs.fitCtx) && rawArgs.fitCtx > 0 ? Math.round(rawArgs.fitCtx) : null,
      fitTarget: typeof rawArgs.fitTarget === 'string' ? validateExtraArg(rawArgs.fitTarget) : '',
      draftModelPath: typeof rawArgs.draftModelPath === 'string' ? rawArgs.draftModelPath.trim() : '',
      draftMax: typeof rawArgs.draftMax === 'number' && Number.isFinite(rawArgs.draftMax) && rawArgs.draftMax > 0 ? Math.round(rawArgs.draftMax) : null,
      draftMin: typeof rawArgs.draftMin === 'number' && Number.isFinite(rawArgs.draftMin) && rawArgs.draftMin >= 0 ? Math.round(rawArgs.draftMin) : null,
      draftNgl: typeof rawArgs.draftNgl === 'number' && Number.isFinite(rawArgs.draftNgl) && rawArgs.draftNgl >= 0 ? Math.round(rawArgs.draftNgl) : null,
      flags: cleanFlags,
      extraArgs,
    }),
  };
}

export function normalizeConfig(parsed: Partial<DaemonConfig>): DaemonConfig {
  const defaults = createDefaultConfig();
  const models: Record<string, ModelEntry> = {};

  if (parsed.models && typeof parsed.models === 'object') {
    for (const [key, value] of Object.entries(parsed.models)) {
      if (value && typeof value === 'object') {
        const entry = normalizeModelEntry(key, value);
        models[entry.alias] = entry;
      }
    }
  }

  const upstreamPort =
    typeof parsed.upstreamPort === 'number' && parsed.upstreamPort >= 1024 && parsed.upstreamPort <= 65535
      ? Math.round(parsed.upstreamPort)
      : defaults.upstreamPort;

  const executionMode =
    parsed.executionMode === 'live' || parsed.executionMode === 'harness' || parsed.executionMode === 'auto'
      ? parsed.executionMode
      : defaults.executionMode;

  return {
    version: 1,
    listenHost: '127.0.0.1',
    upstreamPort,
    llamaServerBin:
      typeof parsed.llamaServerBin === 'string' && parsed.llamaServerBin.trim()
        ? validateLlamaBinaryName(parsed.llamaServerBin.trim())
        : defaults.llamaServerBin,
    modelsDir:
      typeof parsed.modelsDir === 'string' && parsed.modelsDir.trim()
        ? parsed.modelsDir.trim()
        : defaults.modelsDir,
    defaultKeepAliveSec:
      typeof parsed.defaultKeepAliveSec === 'number' && Number.isFinite(parsed.defaultKeepAliveSec)
        ? Math.max(-1, Math.min(86400, Math.round(parsed.defaultKeepAliveSec)))
        : defaults.defaultKeepAliveSec,
    healthCheckTimeoutMs:
      typeof parsed.healthCheckTimeoutMs === 'number' && Number.isFinite(parsed.healthCheckTimeoutMs)
        ? Math.max(5000, Math.min(600000, Math.round(parsed.healthCheckTimeoutMs)))
        : defaults.healthCheckTimeoutMs,
    healthPollIntervalMs:
      typeof parsed.healthPollIntervalMs === 'number' && Number.isFinite(parsed.healthPollIntervalMs)
        ? Math.max(100, Math.min(5000, Math.round(parsed.healthPollIntervalMs)))
        : defaults.healthPollIntervalMs,
    gracefulStopTimeoutMs:
      typeof parsed.gracefulStopTimeoutMs === 'number' && Number.isFinite(parsed.gracefulStopTimeoutMs)
        ? Math.max(1000, Math.min(60000, Math.round(parsed.gracefulStopTimeoutMs)))
        : defaults.gracefulStopTimeoutMs,
    executionMode,
    ggufSecurityScan: Boolean(parsed.ggufSecurityScan),
    models,
  };
}

export function serializeConfigYaml(config: DaemonConfig): string {
  const header = [
    '# Llamad — Config-driven llama.cpp model registry',
    '# Maps model aliases to exact llama-server flags, wrappers, and idle keep_alive timeouts.',
    '',
  ].join('\n');
  return header + YAML.stringify(config, { lineWidth: 110 });
}

export function loadConfigFromDisk(): DaemonConfig {
  if (!fs.existsSync(CONFIG_FILE_PATH)) {
    const initial = createDefaultConfig();
    saveConfigToDisk(initial);
    return initial;
  }
  const raw = fs.readFileSync(CONFIG_FILE_PATH, 'utf8');
  const parsed = YAML.parse(raw) as Partial<DaemonConfig>;
  return normalizeConfig(parsed || {});
}

export function saveConfigToDisk(config: DaemonConfig): string {
  const normalized = normalizeConfig(config);
  const yamlText = serializeConfigYaml(normalized);
  fs.writeFileSync(CONFIG_FILE_PATH, yamlText, 'utf8');
  return yamlText;
}

export function loadRawYamlFromDisk(): string {
  if (!fs.existsSync(CONFIG_FILE_PATH)) {
    const initial = createDefaultConfig();
    return saveConfigToDisk(initial);
  }
  return fs.readFileSync(CONFIG_FILE_PATH, 'utf8');
}

export function parseAndSaveRawYaml(rawYaml: string): { config: DaemonConfig; yaml: string } {
  const parsed = YAML.parse(rawYaml);
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('YAML document must parse to an object.');
  }
  const normalized = normalizeConfig(parsed as Partial<DaemonConfig>);
  const canonicalYaml = saveConfigToDisk(normalized);
  return { config: normalized, yaml: canonicalYaml };
}

/**
 * Resolves a local GGUF path cleanly: supports ~/ expansion, paths relative to cwd,
 * paths relative to $HOME (e.g. `.llm/Base_Models/model.gguf`), and paths relative to modelsDir.
 */
export function resolveLocalModelPath(rawPath: string, modelsDir?: string): string {
  const trimmed = rawPath.trim();
  if (!trimmed) return '';

  const expanded =
    trimmed === '~'
      ? os.homedir()
      : trimmed.startsWith('~/')
        ? path.join(os.homedir(), trimmed.slice(2))
        : trimmed;

  if (path.isAbsolute(expanded)) {
    return expanded;
  }

  const candidates = [
    path.resolve(process.cwd(), expanded),
    path.resolve(os.homedir(), expanded),
  ];
  if (modelsDir) {
    const resolvedModelsDir = modelsDir.startsWith('~/')
      ? path.join(os.homedir(), modelsDir.slice(2))
      : path.resolve(process.cwd(), modelsDir);
    candidates.push(path.resolve(resolvedModelsDir, expanded));
  }

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  return expanded;
}

/**
 * Builds an exact, shell-free argv array for spawning llama-server (with optional numactl/taskset wrapper).
 */
export function buildLlamaServerCommand(
  config: DaemonConfig,
  model: ModelEntry,
  portOverride?: number
): { bin: string; args: string[]; fullArgv: string[] } {
  const port = portOverride ?? config.upstreamPort;
  const a = model.llamaArgs;
  const migrated = migrateDeprecatedLlamaFlags(a.extraArgs);
  const passthrough = filterProxyManagedFlags(migrated.cleanedArgs);
  const llamaArgs: string[] = [];

  if (!hasExplicitFlag(passthrough, ['-m', '--model', '-hf', '--hf-repo', '-hfr'])) {
    if (model.source === 'huggingface' && model.hfRepo) {
      const hfSpec = model.hfQuant ? `${model.hfRepo}:${model.hfQuant}` : model.hfRepo;
      llamaArgs.push('-hf', hfSpec);
    } else if (model.ggufPath) {
      llamaArgs.push('-m', resolveLocalModelPath(model.ggufPath, config.modelsDir));
    }
  }

  if (!hasExplicitFlag(passthrough, ['-a', '--alias'])) {
    llamaArgs.push('--alias', model.alias);
  }

  // Always controlled by proxy so /health and forwarding target the right loopback socket
  llamaArgs.push('--host', '127.0.0.1', '--port', String(port));

  if (!hasExplicitFlag(passthrough, ['-ngl', '--n-gpu-layers', '--gpu-layers'])) {
    if (a.ngl === 'all') {
      llamaArgs.push('-ngl', 'all');
    } else if (typeof a.ngl === 'number' && Number.isFinite(a.ngl)) {
      llamaArgs.push('-ngl', String(a.ngl));
    }
  }
  if (!hasExplicitFlag(passthrough, ['-c', '--ctx-size'])) {
    llamaArgs.push('-c', String(a.ctxSize));
  }
  if (!hasExplicitFlag(passthrough, ['-b', '--batch-size'])) {
    llamaArgs.push('-b', String(a.batchSize));
  }
  if (!hasExplicitFlag(passthrough, ['-ub', '--ubatch-size'])) {
    llamaArgs.push('-ub', String(a.ubatchSize));
  }
  if (!hasExplicitFlag(passthrough, ['-np', '--parallel'])) {
    llamaArgs.push('-np', String(a.parallel));
  }

  if (a.threads !== null && !hasExplicitFlag(passthrough, ['-t', '--threads'])) {
    llamaArgs.push('-t', String(a.threads));
  }

  const effectiveLoadMode = a.loadMode && a.loadMode !== 'auto' ? a.loadMode : migrated.inferredLoadMode;
  if (effectiveLoadMode && !hasExplicitFlag(passthrough, ['-lm', '--load-mode'])) {
    llamaArgs.push('--load-mode', effectiveLoadMode);
  }
  if (a.lazyMode && a.lazyMode !== 'auto' && !hasExplicitFlag(passthrough, ['-lzm', '--lazy-mode'])) {
    llamaArgs.push('--lazy-mode', a.lazyMode);
  }

  if (a.fit === 'off' && !hasExplicitFlag(passthrough, ['-fit', '--fit'])) {
    llamaArgs.push('--fit', 'off');
  }
  if (a.fitCtx !== null && a.fitCtx !== undefined && !hasExplicitFlag(passthrough, ['-fitc', '--fit-ctx'])) {
    llamaArgs.push('--fit-ctx', String(a.fitCtx));
  }
  if (a.fitTarget && a.fitTarget.trim() && !hasExplicitFlag(passthrough, ['-fitt', '--fit-target'])) {
    llamaArgs.push('--fit-target', a.fitTarget.trim());
  }

  if (!hasExplicitFlag(passthrough, ['-fa', '--flash-attn'])) {
    if (a.flashAttn === true || a.flashAttn === 'on') {
      llamaArgs.push('-fa', 'on');
    } else if (a.flashAttn === false || a.flashAttn === 'off') {
      llamaArgs.push('-fa', 'off');
    }
  }

  if (a.cacheTypeK !== 'f16' && !hasExplicitFlag(passthrough, ['-ctk', '--cache-type-k'])) {
    llamaArgs.push('-ctk', a.cacheTypeK);
  }
  if (a.cacheTypeV !== 'f16' && !hasExplicitFlag(passthrough, ['-ctv', '--cache-type-v'])) {
    llamaArgs.push('-ctv', a.cacheTypeV);
  }

  if (!hasExplicitFlag(passthrough, ['--jinja', '--no-jinja'])) {
    if (a.jinja) {
      llamaArgs.push('--jinja');
    } else {
      llamaArgs.push('--no-jinja');
    }
  }

  if (a.embeddings && !hasExplicitFlag(passthrough, ['--embedding', '--embeddings'])) {
    llamaArgs.push('--embedding');
  }

  for (const rule of a.overrideTensors) {
    if (rule.trim()) {
      llamaArgs.push('--override-tensor', rule.trim());
    }
  }

  if (a.ropeScaling !== 'none' && !hasExplicitFlag(passthrough, ['--rope-scaling'])) {
    llamaArgs.push('--rope-scaling', a.ropeScaling);
  }
  if (a.ropeScale !== null && a.ropeScale !== undefined && !hasExplicitFlag(passthrough, ['--rope-scale'])) {
    llamaArgs.push('--rope-scale', String(a.ropeScale));
  }
  if (a.ropeFreqBase !== null && !hasExplicitFlag(passthrough, ['--rope-freq-base'])) {
    llamaArgs.push('--rope-freq-base', String(a.ropeFreqBase));
  }
  if (a.ropeFreqScale !== null && !hasExplicitFlag(passthrough, ['--rope-freq-scale'])) {
    llamaArgs.push('--rope-freq-scale', String(a.ropeFreqScale));
  }
  if (a.yarnOrigCtx !== null && !hasExplicitFlag(passthrough, ['--yarn-orig-ctx'])) {
    llamaArgs.push('--yarn-orig-ctx', String(a.yarnOrigCtx));
  }
  if (a.yarnExtFactor !== null && a.yarnExtFactor !== undefined && !hasExplicitFlag(passthrough, ['--yarn-ext-factor'])) {
    llamaArgs.push('--yarn-ext-factor', String(a.yarnExtFactor));
  }
  if (a.yarnAttnFactor !== null && a.yarnAttnFactor !== undefined && !hasExplicitFlag(passthrough, ['--yarn-attn-factor'])) {
    llamaArgs.push('--yarn-attn-factor', String(a.yarnAttnFactor));
  }
  if (a.yarnBetaSlow !== null && a.yarnBetaSlow !== undefined && !hasExplicitFlag(passthrough, ['--yarn-beta-slow'])) {
    llamaArgs.push('--yarn-beta-slow', String(a.yarnBetaSlow));
  }
  if (a.yarnBetaFast !== null && a.yarnBetaFast !== undefined && !hasExplicitFlag(passthrough, ['--yarn-beta-fast'])) {
    llamaArgs.push('--yarn-beta-fast', String(a.yarnBetaFast));
  }

  if (a.draftModelPath && !hasExplicitFlag(passthrough, ['-md', '--model-draft'])) {
    llamaArgs.push('--model-draft', resolveLocalModelPath(a.draftModelPath, config.modelsDir));
  }
  if (a.draftMax !== null && !hasExplicitFlag(passthrough, ['--draft-max'])) {
    llamaArgs.push('--draft-max', String(a.draftMax));
  }
  if (a.draftMin !== null && !hasExplicitFlag(passthrough, ['--draft-min'])) {
    llamaArgs.push('--draft-min', String(a.draftMin));
  }
  if (a.draftNgl !== null && !hasExplicitFlag(passthrough, ['-ngld', '--gpu-layers-draft', '--n-gpu-layers-draft'])) {
    llamaArgs.push('-ngld', String(a.draftNgl));
  }
  if (!hasExplicitFlag(passthrough, ['--slot-save-path'])) {
    try {
      llamaArgs.push('--slot-save-path', getKvCacheDir());
    } catch {
      // ignore if directory cannot be created
    }
  }

  // Serialize all additional structured catalog flags (sampling, prompting, hardware, server, logging, etc.)
  const coreKeys = new Set([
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
  const structuredExtraTokens = serializeExtraFlagMap(a.flags, passthrough, coreKeys);
  for (const tok of structuredExtraTokens) {
    llamaArgs.push(tok);
  }

  // Pass through every arbitrary llama.cpp flag verbatim
  for (const extra of passthrough) {
    llamaArgs.push(extra);
  }

  // Always enforce allowlisted executable name (no arbitrary shell execution)
  const llamaBin = validateLlamaBinaryName(config.llamaServerBin);

  if (model.wrapper.type === 'numactl-interleave') {
    const args = ['--interleave=all', llamaBin, ...llamaArgs];
    return { bin: 'numactl', args, fullArgv: ['numactl', ...args] };
  }

  if (model.wrapper.type === 'taskset') {
    const cores =
      model.wrapper.tasksetCores && SAFE_CORES_PATTERN.test(model.wrapper.tasksetCores)
        ? model.wrapper.tasksetCores
        : '0-15';
    const args = ['-c', cores, llamaBin, ...llamaArgs];
    return { bin: 'taskset', args, fullArgv: ['taskset', ...args] };
  }

  return { bin: llamaBin, args: llamaArgs, fullArgv: [llamaBin, ...llamaArgs] };
}

export function validateLlamaBinaryName(bin: string): string {
  const cleaned = bin.trim();
  const base = path.basename(cleaned);
  if (base !== 'llama-server' && base !== 'llama-server.exe') {
    throw new Error('Configured binary must point to llama-server or llama-server.exe.');
  }
  return cleaned;
}

export function formatShellPreview(argv: string[]): string {
  return formatCliArgv(argv);
}

/**
 * Exports the registry in llama-swap compatible YAML format for drop-in Go proxy usage.
 */
export function exportLlamaSwapYaml(config: DaemonConfig): string {
  const modelsSection: Record<string, { cmd: string; ttl: number; proxy?: string }> = {};

  for (const model of Object.values(config.models)) {
    const built = buildLlamaServerCommand(config, model, config.upstreamPort);
    const cmdTokens = built.fullArgv.map((tok, i) =>
      i > 0 && built.fullArgv[i - 1] === '--port' ? '${PORT}' : tok
    );
    modelsSection[model.alias] = {
      cmd: formatShellPreview(cmdTokens),
      ttl: model.keepAliveSec > 0 ? model.keepAliveSec : 0,
    };
  }

  const doc = {
    healthCheckTimeout: Math.round(config.healthCheckTimeoutMs / 1000),
    logLevel: 'info',
    models: modelsSection,
  };

  return (
    '# Exported from Llamad — drop-in llama-swap configuration\n' +
    '# Run with: llama-swap -config llama-swap.yaml -listen 127.0.0.1:8080\n\n' +
    YAML.stringify(doc, { lineWidth: 120 })
  );
}

export function exportSystemdUnit(config: DaemonConfig): string {
  return `[Unit]
Description=Llamad llama.cpp Model Wrapper & OpenAI Proxy
After=network.target

[Service]
Type=simple
WorkingDirectory=/opt/llamad
Environment=PORT=3000
Environment=LLAMA_SERVER_BIN=${config.llamaServerBin}
Environment=MODELS_DIR=${config.modelsDir}
ExecStart=/usr/bin/env node /opt/llamad/server.ts
Restart=on-failure
RestartSec=3

[Install]
WantedBy=multi-user.target
`;
}
