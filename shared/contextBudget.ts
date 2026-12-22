import {
  AUTO_COMPACT_CONTEXT_RATIO,
  type ContextSourceKind,
  type SessionContextBudget,
} from './harnessTypes.js';
import type { ModelEntry } from './types.js';

export const DEFAULT_BASE_CONTEXT_FALLBACK = 32768;

export function extractExplicitCtxFromExtraArgs(extraArgs?: string[]): number | null {
  if (!Array.isArray(extraArgs) || extraArgs.length === 0) return null;
  for (let i = extraArgs.length - 1; i >= 0; i -= 1) {
    const tok = extraArgs[i]?.trim() || '';
    if (tok === '-c' || tok === '--ctx-size') {
      const next = Number.parseInt(extraArgs[i + 1] || '', 10);
      if (Number.isFinite(next) && next >= 0) return next;
    } else if (tok.startsWith('--ctx-size=')) {
      const val = Number.parseInt(tok.slice('--ctx-size='.length), 10);
      if (Number.isFinite(val) && val >= 0) return val;
    } else if (tok.startsWith('-c=')) {
      const val = Number.parseInt(tok.slice(3), 10);
      if (Number.isFinite(val) && val >= 0) return val;
    }
  }
  return null;
}

export function extractExplicitParallelFromExtraArgs(extraArgs?: string[]): number | null {
  if (!Array.isArray(extraArgs) || extraArgs.length === 0) return null;
  for (let i = extraArgs.length - 1; i >= 0; i -= 1) {
    const tok = extraArgs[i]?.trim() || '';
    if (tok === '-np' || tok === '--parallel') {
      const next = Number.parseInt(extraArgs[i + 1] || '', 10);
      if (Number.isFinite(next)) return next;
    } else if (tok.startsWith('--parallel=')) {
      const val = Number.parseInt(tok.slice('--parallel='.length), 10);
      if (Number.isFinite(val)) return val;
    } else if (tok.startsWith('-np=')) {
      const val = Number.parseInt(tok.slice(4), 10);
      if (Number.isFinite(val)) return val;
    }
  }
  return null;
}

export function resolveModelParallelSlots(params: {
  isRemote?: boolean;
  model?: ModelEntry | null;
}): number {
  if (params.isRemote) return 8;
  const model = params.model;
  if (!model) return 1;
  const extraNp = extractExplicitParallelFromExtraArgs(model.llamaArgs.extraArgs);
  const raw = extraNp !== null ? extraNp : model.llamaArgs.parallel;
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw === 0) return 1;
  // llama-server `-np -1` means auto; cap orchestrator concurrency to 4 safe slots
  if (raw < 0) return 4;
  return Math.max(1, Math.min(32, Math.floor(raw)));
}

export function resolveContextBudget(params: {
  autoCompactEnabled: boolean;
  isRemote: boolean;
  remoteCtxSize?: number | null;
  model?: ModelEntry | null;
  detected?: {
    runtimeCtxSize: number | null;
    baseModelCtxSize: number | null;
  };
}): SessionContextBudget {
  const { autoCompactEnabled, isRemote } = params;

  // 1. Remote signed-in provider models
  if (isRemote) {
    const maxContextTokens =
      params.remoteCtxSize && params.remoteCtxSize > 0 ? params.remoteCtxSize : 128000;
    const outputReserve = Math.min(16384, Math.max(2048, Math.floor(maxContextTokens * 0.15)));
    const autoCompactThresholdTokens = Math.max(
      1024,
      Math.min(
        Math.floor(maxContextTokens * AUTO_COMPACT_CONTEXT_RATIO),
        maxContextTokens - outputReserve
      )
    );
    return {
      maxContextTokens,
      baseModelContextTokens: maxContextTokens,
      configuredContextTokens: maxContextTokens,
      source: 'remote_provider',
      autoCompactThresholdTokens,
      autoCompactRatio: Number((autoCompactThresholdTokens / maxContextTokens).toFixed(3)),
      autoCompactEnabled,
    };
  }

  // 2. Local GGUF / llama-server models
  const model = params.model ?? undefined;
  const detected = params.detected ?? { runtimeCtxSize: null, baseModelCtxSize: null };
  const extraCtx = model ? extractExplicitCtxFromExtraArgs(model.llamaArgs.extraArgs) : null;
  const rawConfiguredCtx = extraCtx !== null ? extraCtx : model ? model.llamaArgs.ctxSize : 0;
  const explicitCtx =
    typeof rawConfiguredCtx === 'number' &&
    Number.isFinite(rawConfiguredCtx) &&
    rawConfiguredCtx > 0
      ? Math.round(rawConfiguredCtx)
      : null;
  const parallelSlots = resolveModelParallelSlots({ isRemote: false, model });

  // 2a. Explicit context size configured -> honor per-slot context (-c / -np)
  if (explicitCtx !== null) {
    const configuredPerSlot =
      parallelSlots > 1
        ? Math.max(1024, Math.floor(explicitCtx / parallelSlots))
        : explicitCtx;
    const effectiveMax =
      detected.runtimeCtxSize &&
      detected.runtimeCtxSize >= 256 &&
      detected.runtimeCtxSize < configuredPerSlot
        ? detected.runtimeCtxSize
        : configuredPerSlot;
    const outputReserve = Math.min(8192, Math.max(1024, Math.floor(effectiveMax * 0.15)));
    const autoCompactThresholdTokens = Math.max(
      1024,
      Math.min(
        Math.floor(effectiveMax * AUTO_COMPACT_CONTEXT_RATIO),
        effectiveMax - outputReserve
      )
    );
    return {
      maxContextTokens: effectiveMax,
      baseModelContextTokens: detected.baseModelCtxSize,
      configuredContextTokens: explicitCtx,
      parallelSlots,
      source: 'configured',
      autoCompactThresholdTokens,
      autoCompactRatio: Number((autoCompactThresholdTokens / effectiveMax).toFixed(3)),
      autoCompactEnabled,
    };
  }

  // 2b. No explicit context set (ctxSize === 0 / unset)
  const hasProbedRuntime = Boolean(detected.runtimeCtxSize && detected.runtimeCtxSize >= 256);
  const rawBasePerSlot =
    detected.baseModelCtxSize && detected.baseModelCtxSize >= 256
      ? parallelSlots > 1
        ? Math.max(1024, Math.floor(detected.baseModelCtxSize / parallelSlots))
        : detected.baseModelCtxSize
      : null;
  const detectedBase = detected.baseModelCtxSize || detected.runtimeCtxSize || null;

  const maxContextTokens = hasProbedRuntime
    ? detected.runtimeCtxSize!
    : rawBasePerSlot !== null
      ? Math.min(rawBasePerSlot, DEFAULT_BASE_CONTEXT_FALLBACK)
      : DEFAULT_BASE_CONTEXT_FALLBACK;
  const source: ContextSourceKind =
    hasProbedRuntime || rawBasePerSlot !== null ? 'base_model' : 'fallback';
  const outputReserve = Math.min(8192, Math.max(1024, Math.floor(maxContextTokens * 0.15)));
  const rawThreshold = Math.min(
    Math.floor(maxContextTokens * AUTO_COMPACT_CONTEXT_RATIO),
    maxContextTokens - outputReserve
  );
  const autoCompactThresholdTokens = Math.max(1024, rawThreshold);

  return {
    maxContextTokens,
    baseModelContextTokens: detectedBase,
    configuredContextTokens: null,
    parallelSlots,
    source,
    autoCompactThresholdTokens,
    autoCompactRatio: Number((autoCompactThresholdTokens / maxContextTokens).toFixed(3)),
    autoCompactEnabled,
  };
}
