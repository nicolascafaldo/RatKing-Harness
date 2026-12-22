import fs from 'node:fs';
import path from 'node:path';
import type {
  DaemonConfig,
  HostEnvironmentInfo,
  HostTelemetrySnapshot,
  KvCacheType,
  LlamaServerArgs,
  ModelEntry,
} from '../shared/types.ts';
import { resolveLocalModelPath } from './configStore.ts';
import {
  readGgufArchitectureMetadata,
  type GgufArchitectureMetadata,
} from './ggufSecurityScanner.ts';

export interface DraftModelCandidate {
  alias: string;
  ggufPath: string;
  sizeGb: number;
  familyMatch: boolean;
  estimatedSpeedup: string;
  reason: string;
  recommendedDraftMax: number;
  recommendedDraftNgl: number;
}

export interface AutoTuneRecommendation {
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
  draftCandidates: DraftModelCandidate[];
  reasoning: string[];
}

export interface AutoTuneOptions {
  /** True when llama-server currently has a loaded model whose VRAM will be freed on swap. */
  hasActiveLoadedModel?: boolean;
  /** Optional explicit GGUF architecture metadata override (primarily for unit tests). */
  ggufMetaOverride?: GgufArchitectureMetadata | null;
}

const KNOWN_FAMILIES = [
  'qwen3',
  'qwen2.5',
  'qwen2',
  'qwen',
  'llama-3.3',
  'llama-3.2',
  'llama-3.1',
  'llama-3',
  'llama3',
  'deepseek-r1',
  'deepseek-coder',
  'deepseek',
  'gemma-3',
  'gemma-2',
  'gemma',
  'mistral',
  'mixtral',
  'codestral',
  'phi-4',
  'phi-3',
  'phi',
  'granite',
  'gpt-oss',
  'starcoder',
];

const SPLIT_SHARD_RX = /^(.*)-(\d{5})-of-(\d{5})\.gguf$/i;

function detectModelFamily(text: string): string | null {
  const lower = text.toLowerCase();
  for (const fam of KNOWN_FAMILIES) {
    if (lower.includes(fam)) return fam;
  }
  return null;
}

/**
 * Exact ggml KV-cache element size in bytes (matching llama.cpp ggml_type_size / ggml_blck_size).
 */
export function kvCacheBytesPerElement(cacheType: KvCacheType): number {
  switch (cacheType) {
    case 'f32':
      return 4;
    case 'f16':
    case 'bf16':
      return 2;
    case 'q8_0':
      return 34 / 32; // 1.0625 bytes/elem
    case 'q5_1':
      return 24 / 32; // 0.75 bytes/elem
    case 'q5_0':
      return 22 / 32; // 0.6875 bytes/elem
    case 'q4_1':
      return 20 / 32; // 0.625 bytes/elem
    case 'q4_0':
    case 'iq4_nl':
      return 18 / 32; // 0.5625 bytes/elem
    default:
      return 2;
  }
}

function estimateBytesPerParamFromName(text: string): number {
  const lower = text.toLowerCase();
  if (/\b(f32|fp32)\b/.test(lower)) return 4.05;
  if (/\b(f16|fp16|bf16)\b/.test(lower)) return 2.05;
  if (/\bq8_0\b/.test(lower)) return 1.08;
  if (/\bq6_k\b/.test(lower)) return 0.84;
  if (/\bq5_k/.test(lower) || /\bq5_[01]\b/.test(lower)) return 0.72;
  if (/\b(q4_k|iq4|q4_[01]|mxfp4)\b/.test(lower)) return 0.58;
  if (/\b(q3_k|iq3)\b/.test(lower)) return 0.46;
  if (/\b(q2_k|iq2)\b/.test(lower)) return 0.35;
  if (/\b(iq1)\b/.test(lower)) return 0.24;
  return 0.6; // Q4_K_M default
}

function inferParamCountBillions(
  text: string,
  sizeGb: number,
  sizeLabel?: string | null
): number {
  const sources = [sizeLabel || '', text];
  for (const src of sources) {
    const match = src.toLowerCase().match(/(?:^|[^a-z0-9])(\d+(?:\.\d+)?)\s*b(?:\b|[-_])/);
    if (match) {
      const parsed = Number.parseFloat(match[1]);
      if (Number.isFinite(parsed) && parsed > 0.1 && parsed <= 1000) {
        return parsed;
      }
    }
  }
  // Fall back to dividing weight size by estimated quant bytes/param (never treat compressed GB as params)
  const bpp = estimateBytesPerParamFromName(text);
  return Math.max(0.5, Number((sizeGb / Math.max(0.24, bpp)).toFixed(1)));
}

function estimateLayerCountFromParams(paramsB: number): number {
  if (paramsB <= 1.5) return 24;
  if (paramsB <= 4.5) return 32;
  if (paramsB <= 10) return 32;
  if (paramsB <= 18) return 40;
  if (paramsB <= 36) return 64;
  if (paramsB <= 75) return 80;
  return 96;
}

/**
 * Measures the total on-disk weight size of a GGUF model, automatically summing
 * all sibling shards (`-00001-of-0000N.gguf`) when the model is split.
 */
export function measureGgufDiskSize(
  resolvedPath: string
): { totalBytes: number; shardCount: number; expectedShards: number; primaryShardPath: string } | null {
  try {
    if (!fs.existsSync(resolvedPath)) return null;
    const stat = fs.statSync(resolvedPath);
    if (!stat.isFile() || stat.size <= 0) return null;

    const dir = path.dirname(resolvedPath);
    const filename = path.basename(resolvedPath);
    const splitMatch = filename.match(SPLIT_SHARD_RX);
    if (!splitMatch) {
      return {
        totalBytes: stat.size,
        shardCount: 1,
        expectedShards: 1,
        primaryShardPath: resolvedPath,
      };
    }

    const prefix = splitMatch[1];
    const totalStr = splitMatch[3];
    const expectedShards = Math.max(1, Number.parseInt(totalStr, 10));
    let totalBytes = 0;
    let shardCount = 0;
    let primaryShardPath = resolvedPath;

    for (let i = 1; i <= expectedShards; i++) {
      const partStr = String(i).padStart(5, '0');
      const shardPath = path.join(dir, `${prefix}-${partStr}-of-${totalStr}.gguf`);
      if (fs.existsSync(shardPath)) {
        const s = fs.statSync(shardPath);
        if (s.isFile() && s.size > 0) {
          totalBytes += s.size;
          shardCount += 1;
          if (i === 1) primaryShardPath = shardPath;
        }
      }
    }

    if (shardCount === 0) {
      return {
        totalBytes: stat.size,
        shardCount: 1,
        expectedShards,
        primaryShardPath: resolvedPath,
      };
    }

    // If some shards are missing on disk (e.g. partial download), extrapolate total size conservatively
    if (shardCount < expectedShards && shardCount > 0) {
      const avgShard = totalBytes / shardCount;
      totalBytes = Math.round(avgShard * expectedShards);
    }

    return { totalBytes, shardCount, expectedShards, primaryShardPath };
  } catch {
    return null;
  }
}

function estimateModelSizeGb(
  model: Pick<ModelEntry, 'alias' | 'ggufPath' | 'hfRepo' | 'hfQuant'> & {
    sizeBytes?: number;
    mmprojPath?: string;
    noMmproj?: boolean;
  },
  modelsDir: string
): {
  sizeGb: number;
  mmprojGb: number;
  exact: boolean;
  shardCount: number;
  expectedShards: number;
  resolvedPrimaryPath: string | null;
} {
  let mmprojGb = 0;
  if (model.mmprojPath && !model.noMmproj) {
    try {
      const resolvedMmproj = resolveLocalModelPath(model.mmprojPath, modelsDir);
      if (fs.existsSync(resolvedMmproj)) {
        const st = fs.statSync(resolvedMmproj);
        if (st.isFile() && st.size > 0) {
          mmprojGb = Number((st.size / 1024 ** 3).toFixed(2));
        }
      }
    } catch {
      // ignore missing mmproj
    }
  }

  if (model.ggufPath) {
    try {
      const resolved = resolveLocalModelPath(model.ggufPath, modelsDir);
      const measured = measureGgufDiskSize(resolved);
      if (measured && measured.totalBytes > 0) {
        return {
          sizeGb: Number((measured.totalBytes / 1024 ** 3 + mmprojGb).toFixed(2)),
          mmprojGb,
          exact: true,
          shardCount: measured.shardCount,
          expectedShards: measured.expectedShards,
          resolvedPrimaryPath: measured.primaryShardPath,
        };
      }
    } catch {
      // fall through
    }
  }

  if (typeof model.sizeBytes === 'number' && Number.isFinite(model.sizeBytes) && model.sizeBytes > 0) {
    return {
      sizeGb: Number((model.sizeBytes / 1024 ** 3 + mmprojGb).toFixed(2)),
      mmprojGb,
      exact: true,
      shardCount: 1,
      expectedShards: 1,
      resolvedPrimaryPath: null,
    };
  }

  const combined = `${model.alias || ''} ${model.ggufPath || ''} ${model.hfRepo || ''} ${model.hfQuant || ''}`.toLowerCase();
  const paramsB = inferParamCountBillions(combined, 4.8);
  const bytesPerParam = estimateBytesPerParamFromName(combined);

  return {
    sizeGb: Number((Math.max(0.4, paramsB * bytesPerParam) + mmprojGb).toFixed(2)),
    mmprojGb,
    exact: false,
    shardCount: 1,
    expectedShards: 1,
    resolvedPrimaryPath: null,
  };
}

/**
 * Estimates KV cache memory in GiB for `ctxSize` total context tokens (`perSlot * parallel`).
 * Uses exact GGUF transformer geometry when available (including GQA, per-layer hybrid arrays,
 * and DeepSeek MLA), falling back to parameter-count-based GQA geometry (never compressed weight GB).
 */
export function estimateKvCacheGb(params: {
  ctxSize: number;
  cacheTypeK: KvCacheType;
  cacheTypeV: KvCacheType;
  ggufMeta?: GgufArchitectureMetadata | null;
  paramsB?: number;
  flashAttn?: 'on' | 'off' | 'auto';
}): { kvGb: number; exact: boolean } {
  const { ctxSize, cacheTypeK, cacheTypeV, ggufMeta, flashAttn = 'on' } = params;
  if (!Number.isFinite(ctxSize) || ctxSize <= 0) {
    return { kvGb: 0, exact: Boolean(ggufMeta?.totalKvHeadsAcrossLayers) };
  }

  const kBpe = kvCacheBytesPerElement(cacheTypeK);
  const vBpe = kvCacheBytesPerElement(cacheTypeV);

  // 1) DeepSeek MLA exact compressed KV cache formula
  if (
    ggufMeta &&
    ggufMeta.kvLoraRank &&
    ggufMeta.kvLoraRank > 0 &&
    ggufMeta.kvLayerCount &&
    ggufMeta.kvLayerCount > 0
  ) {
    const ropeDim =
      ggufMeta.ropeDimensionCount && ggufMeta.ropeDimensionCount > 0
        ? ggufMeta.ropeDimensionCount
        : ggufMeta.keyLength && ggufMeta.keyLength > ggufMeta.kvLoraRank
          ? ggufMeta.keyLength - ggufMeta.kvLoraRank
          : 64;
    let bytesPerToken = ggufMeta.kvLayerCount * (ggufMeta.kvLoraRank + ropeDim) * kBpe;
    // Without Flash Attention, llama.cpp materializes V cache separately for MLA
    if (flashAttn === 'off' && ggufMeta.totalKvHeadsAcrossLayers && ggufMeta.valueLength) {
      bytesPerToken += ggufMeta.totalKvHeadsAcrossLayers * ggufMeta.valueLength * vBpe;
    }
    const gib = (bytesPerToken * ctxSize) / 1024 ** 3;
    return { kvGb: Number(gib.toFixed(2)), exact: true };
  }

  // 2) Standard / GQA / Hybrid per-layer exact GGUF KV cache formula
  if (
    ggufMeta &&
    ggufMeta.totalKvHeadsAcrossLayers !== null &&
    ggufMeta.totalKvHeadsAcrossLayers > 0 &&
    ggufMeta.keyLength &&
    ggufMeta.keyLength > 0
  ) {
    const kDim = ggufMeta.keyLength;
    const vDim = ggufMeta.valueLength && ggufMeta.valueLength > 0 ? ggufMeta.valueLength : kDim;
    const bytesPerToken = ggufMeta.totalKvHeadsAcrossLayers * (kDim * kBpe + vDim * vBpe);
    const gib = (bytesPerToken * ctxSize) / 1024 ** 3;
    return { kvGb: Number(gib.toFixed(2)), exact: true };
  }

  // 3) Fallback heuristic based on parameter count (NOT compressed weight size!)
  const paramsB = Math.max(0.5, paramsBFromFallback(params.paramsB));
  let estLayers = 32;
  let estKvHeads = 8;
  let estHeadDim = 128;
  if (paramsB <= 1.5) {
    estLayers = 24;
    estKvHeads = 2;
    estHeadDim = 64;
  } else if (paramsB <= 4.5) {
    estLayers = 32;
    estKvHeads = 4;
    estHeadDim = 128;
  } else if (paramsB <= 10) {
    estLayers = 32;
    estKvHeads = 8;
    estHeadDim = 128;
  } else if (paramsB <= 18) {
    estLayers = 40;
    estKvHeads = 8;
    estHeadDim = 128;
  } else if (paramsB <= 40) {
    estLayers = 64;
    estKvHeads = 8;
    estHeadDim = 128;
  } else {
    estLayers = 80;
    estKvHeads = 8;
    estHeadDim = 128;
  }

  const bytesPerToken = estLayers * estKvHeads * estHeadDim * (kBpe + vBpe);
  const gib = (bytesPerToken * ctxSize) / 1024 ** 3;
  return { kvGb: Number(gib.toFixed(2)), exact: false };
}

function paramsBFromFallback(paramsB?: number): number {
  return typeof paramsB === 'number' && Number.isFinite(paramsB) && paramsB > 0 ? paramsB : 8;
}

/**
 * Estimates llama.cpp compute buffer + CUDA/Vulkan/Metal runtime context overhead in GiB.
 */
export function estimateComputeOverheadGb(
  modelSizeGb: number,
  batchSize: number,
  ubatchSize: number,
  usesGpu: boolean
): number {
  const baseContextGb = usesGpu ? 0.35 : 0.2;
  const ubatchGb = (Math.max(64, ubatchSize) / 512) * (usesGpu ? 0.22 : 0.12);
  const batchGb = (Math.max(256, batchSize) / 2048) * (usesGpu ? 0.15 : 0.08);
  const graphScaleGb = Math.min(0.45, Math.max(0.04, modelSizeGb * 0.015));
  return Number((baseContextGb + ubatchGb + batchGb + graphScaleGb).toFixed(2));
}

function buildPerSlotCandidates(nativeContextLength: number | null, maxCandidate = 131072): number[] {
  const cap = nativeContextLength && nativeContextLength >= 2048
    ? Math.min(maxCandidate, nativeContextLength)
    : maxCandidate;
  const standard = [131072, 65536, 32768, 16384, 8192, 4096, 2048];
  const filtered = standard.filter((c) => c <= cap);
  if (nativeContextLength && nativeContextLength >= 2048 && nativeContextLength <= maxCandidate) {
    if (!filtered.includes(nativeContextLength)) {
      filtered.unshift(nativeContextLength);
      filtered.sort((a, b) => b - a);
    }
  }
  return filtered.length > 0 ? filtered : [Math.max(1024, cap)];
}

export function computeAutoTuneRecommendation(
  target: Pick<ModelEntry, 'alias' | 'ggufPath' | 'hfRepo' | 'hfQuant'> & {
    parallel?: number;
    sizeBytes?: number;
    mmprojPath?: string;
    noMmproj?: boolean;
  },
  config: DaemonConfig,
  telemetry: HostTelemetrySnapshot,
  hostInfo: HostEnvironmentInfo,
  options: AutoTuneOptions = {}
): AutoTuneRecommendation {
  const reasoning: string[] = [];

  // llama-server `-np -1` auto-allocates slots (typically 4); never under-count it as 1!
  const rawParallel = target.parallel;
  const isAutoParallel = rawParallel === -1;
  const effectiveParallel = isAutoParallel
    ? 4
    : Math.max(1, Math.round(typeof rawParallel === 'number' && rawParallel > 0 ? rawParallel : 1));

  const {
    sizeGb: estimatedModelGb,
    mmprojGb,
    exact: weightExact,
    shardCount,
    expectedShards,
    resolvedPrimaryPath,
  } = estimateModelSizeGb(target, config.modelsDir);

  const ggufMeta =
    options.ggufMetaOverride !== undefined
      ? options.ggufMetaOverride
      : resolvedPrimaryPath
        ? readGgufArchitectureMetadata(resolvedPrimaryPath)
        : null;

  const combinedText = `${target.alias || ''} ${target.ggufPath || ''} ${target.hfRepo || ''} ${target.hfQuant || ''}`;
  const paramsB = inferParamCountBillions(
    combinedText,
    Math.max(0.4, estimatedModelGb - mmprojGb),
    ggufMeta?.sizeLabel
  );

  if (weightExact) {
    const shardNote =
      expectedShards > 1
        ? ` across ${shardCount}/${expectedShards} split shards`
        : '';
    const mmprojNote = mmprojGb > 0 ? ` (includes ${mmprojGb} GB mmproj)` : '';
    reasoning.push(
      `Measured GGUF weight size on disk: ${estimatedModelGb} GB${shardNote}${mmprojNote}.`
    );
  } else {
    reasoning.push(
      `Estimated weight size from model name/quant (~${paramsB}B): ~${estimatedModelGb} GB.`
    );
  }

  if (ggufMeta?.blockCount && ggufMeta.totalKvHeadsAcrossLayers && ggufMeta.keyLength) {
    const kvNote = ggufMeta.kvLoraRank
      ? `MLA rank=${ggufMeta.kvLoraRank}`
      : `${ggufMeta.headCountKv ?? '?'} KV heads × ${ggufMeta.keyLength}d`;
    reasoning.push(
      `Read exact GGUF geometry (${ggufMeta.architecture || 'llm'}): ${ggufMeta.blockCount} layers, ${kvNote}${ggufMeta.contextLength ? `, native max ctx=${ggufMeta.contextLength.toLocaleString()}` : ''}.`
    );
  }

  if (isAutoParallel) {
    reasoning.push(
      `Parallel slots set to auto (-1); budgeting KV cache for ${effectiveParallel} concurrent slots.`
    );
  }

  const gpus = (telemetry.gpus || []).filter((g) => (g.vramTotalMb || 0) > 0);
  const gpuCount = gpus.length;
  const totalVramGb = Number(
    (gpus.reduce((sum, g) => sum + (g.vramTotalMb || 0), 0) / 1024).toFixed(1)
  );
  const freeVramGb = Number(
    (
      gpus.reduce(
        (sum, g) => sum + Math.max(0, (g.vramTotalMb || 0) - Math.max(0, g.vramUsedMb || 0)),
        0
      ) / 1024
    ).toFixed(1)
  );
  const detectedGpuName = gpuCount > 0 ? gpus.map((g) => g.name).join(' + ') : null;

  // Only count reclaimed VRAM if llama-server actually has a model loaded right now;
  // otherwise respect real free VRAM minus a 0.35 GB driver/compositor safety buffer.
  const hasActiveLoadedModel = Boolean(options.hasActiveLoadedModel);
  const maxSafeVramGb = Number((totalVramGb * 0.92).toFixed(2));
  const rawFreeUsableGb = Number(Math.max(0, freeVramGb - 0.35).toFixed(2));
  const usableVramGb =
    gpuCount > 0
      ? hasActiveLoadedModel
        ? Math.min(maxSafeVramGb, Math.max(rawFreeUsableGb, Number((totalVramGb * 0.88).toFixed(2))))
        : Math.min(maxSafeVramGb, rawFreeUsableGb)
      : 0;

  const totalRamGb = telemetry.ramTotalGb > 0 ? telemetry.ramTotalGb : hostInfo.totalMemGb;
  const freeRamGb = telemetry.ramFreeGb > 0 ? telemetry.ramFreeGb : hostInfo.freeMemGb;
  const usableRamGb = hasActiveLoadedModel
    ? Math.max(freeRamGb, Number((totalRamGb * 0.78).toFixed(1)))
    : Math.max(0.5, Number((freeRamGb - 1.0).toFixed(1)));

  const nativeContextLength = ggufMeta?.contextLength ?? null;
  const totalLayers = ggufMeta?.blockCount ?? estimateLayerCountFromParams(paramsB);

  let fitStatus: AutoTuneRecommendation['fitStatus'] = 'cpu-only';
  let ngl = 0;
  let cacheTypeK: KvCacheType = 'q8_0';
  let cacheTypeV: KvCacheType = 'q8_0';
  let ctxSize = 8192 * effectiveParallel;
  let flashAttn: 'on' | 'off' | 'auto' = 'auto';
  let batchSize = 512;
  let ubatchSize = 128;
  let estimatedOverheadGb = 0.6;
  let estimatedGpuWeightsGb = 0;
  let estimatedVramGb = 0;
  let estimatedRamGb = 0;

  const fullCandidates = buildPerSlotCandidates(nativeContextLength, 131072);
  const minPerSlot = Math.min(4096, fullCandidates[fullCandidates.length - 1] || 4096);

  if (gpuCount > 0 && usableVramGb >= 1.5) {
    flashAttn = 'on';
    // Always use q8_0 (paired with Flash Attention) rather than q4_0, since q4_0 KV cache
    // crashes models whose attention head_dim is not a multiple of 32 and breaks MLA when mismatched.
    cacheTypeK = 'q8_0';
    cacheTypeV = 'q8_0';

    const candidateBatch = usableVramGb >= 12 ? 2048 : 1024;
    const candidateUbatch = usableVramGb >= 12 ? 512 : 256;
    const fullOverhead = estimateComputeOverheadGb(
      estimatedModelGb,
      candidateBatch,
      candidateUbatch,
      true
    );
    const vramAfterWeights = usableVramGb - estimatedModelGb - fullOverhead;
    const minKvCheck = estimateKvCacheGb({
      ctxSize: minPerSlot * effectiveParallel,
      cacheTypeK,
      cacheTypeV,
      ggufMeta,
      paramsB,
      flashAttn,
    });

    if (vramAfterWeights >= minKvCheck.kvGb && vramAfterWeights >= 0.25) {
      // Full GPU offload fits BOTH weights AND at least minimum viable KV cache for all parallel slots
      fitStatus = 'full-gpu';
      ngl = 999;
      batchSize = candidateBatch;
      ubatchSize = candidateUbatch;
      estimatedOverheadGb = fullOverhead;

      let chosenPerSlot = minPerSlot;
      for (const perSlot of fullCandidates) {
        const { kvGb } = estimateKvCacheGb({
          ctxSize: perSlot * effectiveParallel,
          cacheTypeK,
          cacheTypeV,
          ggufMeta,
          paramsB,
          flashAttn,
        });
        if (kvGb <= vramAfterWeights * 0.92) {
          chosenPerSlot = perSlot;
          break;
        }
      }
      ctxSize = chosenPerSlot * effectiveParallel;
      const finalKv = estimateKvCacheGb({
        ctxSize,
        cacheTypeK,
        cacheTypeV,
        ggufMeta,
        paramsB,
        flashAttn,
      });
      estimatedGpuWeightsGb = estimatedModelGb;
      estimatedVramGb = Number((estimatedModelGb + finalKv.kvGb + estimatedOverheadGb).toFixed(2));
      estimatedRamGb = 0;

      reasoning.push(
        `Detected ${detectedGpuName} (${freeVramGb} GB free / ${totalVramGb} GB total; ${usableVramGb} GB usable${hasActiveLoadedModel ? ' after unloading active model' : ''}). Full GPU offload (-ngl 999) fits with ${vramAfterWeights.toFixed(2)} GB headroom for KV cache.`
      );
      reasoning.push(
        `Selected ctx-size=${ctxSize.toLocaleString()}${effectiveParallel > 1 ? ` (${chosenPerSlot.toLocaleString()} per slot × ${effectiveParallel})` : ''} with Flash Attention + ${cacheTypeK}/${cacheTypeV} KV cache (~${finalKv.kvGb} GB KV).`
      );
    } else {
      // Partial GPU offload: compute exact layer count using real layer count and shared weight+KV footprint per layer
      batchSize = 1024;
      ubatchSize = 256;
      const partialOverhead = estimateComputeOverheadGb(
        estimatedModelGb,
        batchSize,
        ubatchSize,
        true
      );
      const partialCandidates = buildPerSlotCandidates(nativeContextLength, 32768);
      const combinedBudgetGb = usableVramGb + usableRamGb;
      let chosenPerSlot = partialCandidates[partialCandidates.length - 1] || 4096;
      for (const perSlot of partialCandidates) {
        const { kvGb } = estimateKvCacheGb({
          ctxSize: perSlot * effectiveParallel,
          cacheTypeK,
          cacheTypeV,
          ggufMeta,
          paramsB,
          flashAttn,
        });
        if (estimatedModelGb + kvGb + partialOverhead <= combinedBudgetGb * 0.88) {
          chosenPerSlot = perSlot;
          break;
        }
      }
      ctxSize = chosenPerSlot * effectiveParallel;
      const partialKv = estimateKvCacheGb({
        ctxSize,
        cacheTypeK,
        cacheTypeV,
        ggufMeta,
        paramsB,
        flashAttn,
      });

      const vramForLayers = usableVramGb - partialOverhead;
      const perLayerTotalGb = (estimatedModelGb + partialKv.kvGb) / Math.max(1, totalLayers);
      const maxFittingLayers =
        vramForLayers > 0 && perLayerTotalGb > 0
          ? Math.floor(vramForLayers / perLayerTotalGb)
          : 0;

      if (maxFittingLayers >= 1) {
        fitStatus = 'partial-gpu';
        ngl = Math.max(1, Math.min(totalLayers - 1, maxFittingLayers));
        estimatedOverheadGb = partialOverhead;
        const gpuRatio = ngl / Math.max(1, totalLayers);
        estimatedGpuWeightsGb = Number((estimatedModelGb * gpuRatio).toFixed(2));
        const estimatedGpuKvGb = Number((partialKv.kvGb * gpuRatio).toFixed(2));
        estimatedVramGb = Number(
          (estimatedGpuWeightsGb + estimatedGpuKvGb + estimatedOverheadGb).toFixed(2)
        );
        estimatedRamGb = Number(
          Math.max(
            0,
            estimatedModelGb - estimatedGpuWeightsGb + (partialKv.kvGb - estimatedGpuKvGb)
          ).toFixed(2)
        );

        reasoning.push(
          `Model + KV (${(estimatedModelGb + partialKv.kvGb + partialOverhead).toFixed(2)} GB) exceeds ${usableVramGb} GB usable VRAM (${freeVramGb} GB free / ${totalVramGb} GB total). Offloading ${ngl}/${totalLayers} layers (-ngl ${ngl}) to GPU (~${estimatedVramGb} GB VRAM) and spilling ${totalLayers - ngl} layers to RAM (~${estimatedRamGb} GB RAM).`
        );
      } else {
        // Not even 1 layer fits in remaining free VRAM -> fall back cleanly to CPU
        fitStatus = 'cpu-only';
        ngl = 0;
        flashAttn = 'auto';
        batchSize = 512;
        ubatchSize = 128;
        estimatedOverheadGb = estimateComputeOverheadGb(
          estimatedModelGb,
          batchSize,
          ubatchSize,
          false
        );
        estimatedGpuWeightsGb = 0;
        estimatedVramGb = 0;
        estimatedRamGb = Number(
          (estimatedModelGb + partialKv.kvGb + estimatedOverheadGb).toFixed(2)
        );
        reasoning.push(
          `Available free VRAM (${freeVramGb} GB / ${totalVramGb} GB total) is too low to safely offload layers; tuned for CPU execution (${hostInfo.cpuCount} threads, ${freeRamGb} GB free / ${totalRamGb} GB RAM).`
        );
      }
    }
  } else {
    fitStatus = 'cpu-only';
    ngl = 0;
    flashAttn = 'auto';
    cacheTypeK = 'q8_0';
    cacheTypeV = 'q8_0';
    batchSize = 512;
    ubatchSize = 128;
    estimatedOverheadGb = estimateComputeOverheadGb(estimatedModelGb, batchSize, ubatchSize, false);

    const cpuCandidates = buildPerSlotCandidates(nativeContextLength, 32768);
    const ramForKv = Math.max(0.5, usableRamGb - estimatedModelGb - estimatedOverheadGb);
    let chosenPerSlot = cpuCandidates[cpuCandidates.length - 1] || 4096;
    for (const perSlot of cpuCandidates) {
      const { kvGb } = estimateKvCacheGb({
        ctxSize: perSlot * effectiveParallel,
        cacheTypeK,
        cacheTypeV,
        ggufMeta,
        paramsB,
        flashAttn,
      });
      if (kvGb <= ramForKv * 0.85) {
        chosenPerSlot = perSlot;
        break;
      }
    }
    ctxSize = chosenPerSlot * effectiveParallel;
    const cpuKv = estimateKvCacheGb({
      ctxSize,
      cacheTypeK,
      cacheTypeV,
      ggufMeta,
      paramsB,
      flashAttn,
    });
    estimatedGpuWeightsGb = 0;
    estimatedVramGb = 0;
    estimatedRamGb = Number((estimatedModelGb + cpuKv.kvGb + estimatedOverheadGb).toFixed(2));
    reasoning.push(
      gpuCount > 0
        ? `Only ${freeVramGb} GB free VRAM available on ${detectedGpuName}; falling back to CPU execution (${hostInfo.cpuCount} threads, ${freeRamGb} GB free / ${totalRamGb} GB RAM).`
        : `No dedicated GPU VRAM detected; tuned for CPU execution (${hostInfo.cpuCount} threads, ${freeRamGb} GB free / ${totalRamGb} GB RAM).`
    );
  }

  const finalKvResult = estimateKvCacheGb({
    ctxSize,
    cacheTypeK,
    cacheTypeV,
    ggufMeta,
    paramsB,
    flashAttn,
  });
  const estimatedKvGb = finalKvResult.kvGb;
  const estimatedTotalGb = Number(
    (estimatedModelGb + estimatedKvGb + estimatedOverheadGb).toFixed(2)
  );

  // Scan configured models for compatible speculative decoding draft models
  const targetFamily = detectModelFamily(
    `${target.alias || ''} ${target.ggufPath || ''} ${target.hfRepo || ''}`
  );
  const draftCandidates: DraftModelCandidate[] = [];
  for (const [otherAlias, entry] of Object.entries(config.models)) {
    if (otherAlias === target.alias) continue;
    if (!entry.ggufPath) continue;
    const { sizeGb: otherSizeGb } = estimateModelSizeGb(entry, config.modelsDir);
    // Draft model must be meaningfully smaller (<= 35% of target size and <= 4.5 GB)
    if (otherSizeGb >= estimatedModelGb * 0.35 || otherSizeGb > 4.5) continue;
    const otherFamily = detectModelFamily(
      `${otherAlias} ${entry.ggufPath} ${entry.hfRepo || ''}`
    );
    const familyMatch = Boolean(
      targetFamily &&
        otherFamily &&
        (targetFamily === otherFamily ||
          targetFamily.startsWith(otherFamily) ||
          otherFamily.startsWith(targetFamily))
    );
    if (!familyMatch && targetFamily) continue;
    draftCandidates.push({
      alias: otherAlias,
      ggufPath: entry.ggufPath,
      sizeGb: otherSizeGb,
      familyMatch,
      estimatedSpeedup: familyMatch ? '1.8x–2.4x' : '1.4x–1.8x',
      reason: familyMatch
        ? `Same tokenizer family (${targetFamily}) and ${otherSizeGb} GB (${Math.round((otherSizeGb / estimatedModelGb) * 100)}% of main model size).`
        : `Compact ${otherSizeGb} GB local GGUF candidate.`,
      recommendedDraftMax: 8,
      recommendedDraftNgl: gpuCount > 0 ? 999 : 0,
    });
  }
  draftCandidates.sort(
    (a, b) => Number(b.familyMatch) - Number(a.familyMatch) || a.sizeGb - b.sizeGb
  );

  if (draftCandidates.length > 0) {
    reasoning.push(
      `Found ${draftCandidates.length} speculative decoding draft candidate(s) (best: "${draftCandidates[0].alias}", ${draftCandidates[0].estimatedSpeedup} est. speedup).`
    );
  }

  return {
    detectedGpuName,
    gpuCount,
    totalVramGb,
    freeVramGb,
    usableVramGb,
    totalRamGb,
    freeRamGb,
    estimatedModelGb,
    estimatedGpuWeightsGb,
    estimatedKvGb,
    estimatedOverheadGb,
    estimatedVramGb,
    estimatedRamGb,
    estimatedTotalGb,
    kvExact: finalKvResult.exact,
    weightExact,
    shardCount,
    totalLayers,
    nativeContextLength,
    effectiveParallel,
    fitStatus,
    llamaArgsPatch: {
      ngl,
      ctxSize,
      batchSize,
      ubatchSize,
      flashAttn,
      cacheTypeK,
      cacheTypeV,
    },
    draftCandidates,
    reasoning,
  };
}
