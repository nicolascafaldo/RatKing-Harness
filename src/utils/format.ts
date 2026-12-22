import type { DaemonConfig, ModelEntry } from '../../shared/types';
import {
  filterProxyManagedFlags,
  formatCliArgv,
  hasExplicitFlag,
} from '../../shared/cliArgs';
import {
  LLAMA_CPP_FLAG_CATALOG,
  migrateDeprecatedLlamaFlags,
  serializeExtraFlagMap,
} from '../../shared/llamaFlags';

export function formatBytes(bytes?: number | null): string {
  if (!bytes || bytes <= 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val.toFixed(val >= 100 ? 0 : val >= 10 ? 1 : 2)} ${units[idx]}`;
}

export function formatKeepAlive(sec: number): string {
  if (sec < 0) return 'Keep loaded';
  if (sec === 0) return 'Immediate';
  if (sec < 60) return `${sec}s`;
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  return rem === 0 ? `${mins}m` : `${mins}m ${rem}s`;
}

export function formatCountdown(sec: number | null): string {
  if (sec === null) return '—';
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function formatCtx(ctx: number): string {
  if (!ctx || ctx <= 0) return 'Base';
  if (ctx >= 1024) {
    const k = ctx / 1024;
    return Number.isInteger(k) ? `${k}K` : `${k.toFixed(1)}K`;
  }
  return String(ctx);
}

export function formatCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

export function formatTimestamp(ts: number): string {
  const d = new Date(ts);
  return d.toLocaleTimeString('en-US', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function buildClientCommandPreview(config: DaemonConfig, model: ModelEntry): string {
  const a = model.llamaArgs;
  const migrated = migrateDeprecatedLlamaFlags(a.extraArgs);
  const passthrough = filterProxyManagedFlags(migrated.cleanedArgs);
  const tokens: string[] = [];

  if (model.wrapper.type === 'numactl-interleave') {
    tokens.push('numactl', '--interleave=all');
  } else if (model.wrapper.type === 'taskset') {
    tokens.push('taskset', '-c', model.wrapper.tasksetCores || '0-15');
  }

  tokens.push(config.llamaServerBin || 'llama-server');

  if (!hasExplicitFlag(passthrough, ['-m', '--model', '-hf', '--hf-repo', '-hfr'])) {
    if (model.source === 'huggingface' && model.hfRepo) {
      tokens.push('-hf', model.hfQuant ? `${model.hfRepo}:${model.hfQuant}` : model.hfRepo);
    } else if (model.ggufPath) {
      tokens.push('-m', model.ggufPath);
    }
  }

  if (!hasExplicitFlag(passthrough, ['-a', '--alias'])) {
    tokens.push('--alias', model.alias || 'my-model');
  }

  tokens.push('--host', '127.0.0.1', '--port', String(config.upstreamPort));

  if (!hasExplicitFlag(passthrough, ['-ngl', '--n-gpu-layers', '--gpu-layers'])) {
    if (a.ngl === 'all') {
      tokens.push('-ngl', 'all');
    } else if (typeof a.ngl === 'number' && Number.isFinite(a.ngl)) {
      tokens.push('-ngl', String(a.ngl));
    }
  }
  if (!hasExplicitFlag(passthrough, ['-c', '--ctx-size'])) {
    tokens.push('-c', String(a.ctxSize));
  }
  if (!hasExplicitFlag(passthrough, ['-b', '--batch-size'])) {
    tokens.push('-b', String(a.batchSize));
  }
  if (!hasExplicitFlag(passthrough, ['-ub', '--ubatch-size'])) {
    tokens.push('-ub', String(a.ubatchSize));
  }
  if (!hasExplicitFlag(passthrough, ['-np', '--parallel'])) {
    tokens.push('-np', String(a.parallel));
  }

  if (a.threads !== null && !hasExplicitFlag(passthrough, ['-t', '--threads'])) {
    tokens.push('-t', String(a.threads));
  }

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

  if (!hasExplicitFlag(passthrough, ['-fa', '--flash-attn'])) {
    if (a.flashAttn === true || a.flashAttn === 'on') {
      tokens.push('-fa', 'on');
    } else if (a.flashAttn === false || a.flashAttn === 'off') {
      tokens.push('-fa', 'off');
    }
  }
  if (a.cacheTypeK !== 'f16' && !hasExplicitFlag(passthrough, ['-ctk', '--cache-type-k'])) {
    tokens.push('-ctk', a.cacheTypeK);
  }
  if (a.cacheTypeV !== 'f16' && !hasExplicitFlag(passthrough, ['-ctv', '--cache-type-v'])) {
    tokens.push('-ctv', a.cacheTypeV);
  }
  if (!hasExplicitFlag(passthrough, ['--jinja', '--no-jinja'])) {
    tokens.push(a.jinja ? '--jinja' : '--no-jinja');
  }
  if (a.embeddings && !hasExplicitFlag(passthrough, ['--embedding', '--embeddings'])) {
    tokens.push('--embedding');
  }

  for (const rule of a.overrideTensors) {
    if (rule.trim()) tokens.push('--override-tensor', rule.trim());
  }

  if (a.ropeScaling !== 'none' && !hasExplicitFlag(passthrough, ['--rope-scaling'])) {
    tokens.push('--rope-scaling', a.ropeScaling);
  }
  if (a.ropeScale !== null && a.ropeScale !== undefined && !hasExplicitFlag(passthrough, ['--rope-scale'])) {
    tokens.push('--rope-scale', String(a.ropeScale));
  }
  if (a.ropeFreqBase !== null && !hasExplicitFlag(passthrough, ['--rope-freq-base'])) {
    tokens.push('--rope-freq-base', String(a.ropeFreqBase));
  }
  if (a.ropeFreqScale !== null && !hasExplicitFlag(passthrough, ['--rope-freq-scale'])) {
    tokens.push('--rope-freq-scale', String(a.ropeFreqScale));
  }
  if (a.yarnOrigCtx !== null && !hasExplicitFlag(passthrough, ['--yarn-orig-ctx'])) {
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

  if (a.draftModelPath && !hasExplicitFlag(passthrough, ['-md', '--model-draft'])) {
    tokens.push('--model-draft', a.draftModelPath);
  }
  if (a.draftMax !== null && !hasExplicitFlag(passthrough, ['--draft-max'])) {
    tokens.push('--draft-max', String(a.draftMax));
  }
  if (a.draftMin !== null && !hasExplicitFlag(passthrough, ['--draft-min'])) {
    tokens.push('--draft-min', String(a.draftMin));
  }
  if (a.draftNgl !== null && !hasExplicitFlag(passthrough, ['-ngld', '--gpu-layers-draft', '--n-gpu-layers-draft'])) {
    tokens.push('-ngld', String(a.draftNgl));
  }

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
  for (const tok of serializeExtraFlagMap(a.flags, passthrough, coreKeys)) {
    tokens.push(tok);
  }

  for (const extra of passthrough) {
    tokens.push(extra);
  }

  return formatCliArgv(tokens);
}

export function summarizeAdvancedFlags(model: ModelEntry): string[] {
  const parts: string[] = [];
  if (model.wrapper.type === 'numactl-interleave') parts.push('numactl');
  if (model.wrapper.type === 'taskset') parts.push(`taskset ${model.wrapper.tasksetCores || '0-15'}`);
  if (model.llamaArgs.overrideTensors.length > 0) {
    parts.push(`override-tensor (${model.llamaArgs.overrideTensors.length})`);
  }
  if (model.llamaArgs.draftModelPath) parts.push('speculative');
  if (model.llamaArgs.ropeScaling !== 'none') parts.push(`RoPE ${model.llamaArgs.ropeScaling}`);
  if (model.llamaArgs.loadMode && model.llamaArgs.loadMode !== 'auto') {
    parts.push(`lm:${model.llamaArgs.loadMode}`);
  }
  if (model.llamaArgs.fit === 'off') parts.push('fit:off');
  if (model.llamaArgs.embeddings) parts.push('embeddings');
  if (model.llamaArgs.flashAttn === true || model.llamaArgs.flashAttn === 'on') parts.push('FA:on');
  if (model.llamaArgs.flashAttn === false || model.llamaArgs.flashAttn === 'off') parts.push('FA:off');

  if (model.llamaArgs.flags) {
    for (const spec of LLAMA_CPP_FLAG_CATALOG) {
      const val = model.llamaArgs.flags[spec.key];
      if (val === undefined || val === null || val === '' || val === false) continue;
      parts.push(val === true ? spec.flag : `${spec.flag} ${Array.isArray(val) ? val.length : String(val).slice(0, 18)}`);
    }
  }

  const extra = model.llamaArgs.extraArgs;
  for (let i = 0; i < extra.length; i++) {
    const tok = extra[i];
    if (tok.startsWith('-')) {
      const next = extra[i + 1];
      if (next && !next.startsWith('-') && next.length <= 24) {
        parts.push(`${tok} ${next}`);
        i += 1;
      } else {
        parts.push(tok);
      }
    }
  }
  return parts;
}

export function downloadTextFile(filename: string, content: string, mime = 'text/plain'): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
