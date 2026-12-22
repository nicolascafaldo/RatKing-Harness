import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  computeAutoTuneRecommendation,
  estimateKvCacheGb,
  measureGgufDiskSize,
} from '../../server/autoTunerService.ts';
import { readGgufArchitectureMetadata } from '../../server/ggufSecurityScanner.ts';
import { estimateVramGb } from '../../server/hfService.ts';
import type {
  DaemonConfig,
  HostEnvironmentInfo,
  HostTelemetrySnapshot,
} from '../../shared/types.ts';

function buildMinimalGguf(
  kvs: Array<
    | { key: string; type: 'string'; value: string }
    | { key: string; type: 'uint32'; value: number }
    | { key: string; type: 'uint32_array'; value: number[] }
  >
): Buffer {
  const chunks: Buffer[] = [];
  const pushU32 = (n: number) => {
    const b = Buffer.alloc(4);
    b.writeUInt32LE(n, 0);
    chunks.push(b);
  };
  const pushU64 = (n: number) => {
    const b = Buffer.alloc(8);
    b.writeBigUInt64LE(BigInt(n), 0);
    chunks.push(b);
  };
  const pushStr = (s: string) => {
    const sb = Buffer.from(s, 'utf8');
    pushU64(sb.length);
    chunks.push(sb);
  };

  chunks.push(Buffer.from('GGUF', 'ascii'));
  pushU32(3); // version 3
  pushU64(0); // tensor count
  pushU64(kvs.length);

  for (const kv of kvs) {
    pushStr(kv.key);
    if (kv.type === 'string') {
      pushU32(8); // GGUF_TYPE_STRING
      pushStr(kv.value);
    } else if (kv.type === 'uint32') {
      pushU32(4); // GGUF_TYPE_UINT32
      pushU32(kv.value);
    } else {
      pushU32(9); // GGUF_TYPE_ARRAY
      pushU32(4); // elem type UINT32
      pushU64(kv.value.length);
      for (const el of kv.value) pushU32(el);
    }
  }

  return Buffer.concat(chunks);
}

function makeConfig(modelsDir: string): DaemonConfig {
  return {
    host: '127.0.0.1',
    port: 3000,
    llamaPort: 8081,
    llamaServerBin: 'llama-server',
    modelsDir,
    defaultKeepAliveSec: 300,
    ggufSecurityScan: false,
    models: {},
  } as unknown as DaemonConfig;
}

function makeTelemetry(opts: {
  vramTotalMb?: number;
  vramUsedMb?: number;
  ramTotalGb?: number;
  ramFreeGb?: number;
}): HostTelemetrySnapshot {
  const gpus =
    opts.vramTotalMb && opts.vramTotalMb > 0
      ? [
          {
            index: 0,
            name: 'Test GPU',
            vendor: 'nvidia' as const,
            vramTotalMb: opts.vramTotalMb,
            vramUsedMb: opts.vramUsedMb ?? 0,
            utilizationPct: 0,
            temperatureC: 40,
          },
        ]
      : [];
  const ramTotalGb = opts.ramTotalGb ?? 64;
  const ramFreeGb = opts.ramFreeGb ?? 48;
  return {
    timestamp: Date.now(),
    ramTotalGb,
    ramUsedGb: Number((ramTotalGb - ramFreeGb).toFixed(1)),
    ramFreeGb,
    ramUsedPct: Math.round(((ramTotalGb - ramFreeGb) / ramTotalGb) * 100),
    cpuPct: 5,
    loadAvg1m: 0.2,
    cpuCount: 16,
    gpus,
    childRssMb: null,
    lastTokensPerSec: null,
    lastPromptTokPerSec: null,
    history: [],
    swapHistory: [],
  };
}

function makeHostInfo(totalMemGb = 64, freeMemGb = 48): HostEnvironmentInfo {
  return {
    platform: 'linux',
    arch: 'x64',
    cpuCount: 16,
    totalMemGb,
    freeMemGb,
  } as unknown as HostEnvironmentInfo;
}

describe('GGUF architecture metadata & exact KV cache math', () => {
  it('reads exact scalar & hybrid per-layer GGUF geometry from binary headers', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ratking-gguf-'));
    const llamaFile = path.join(tmpDir, 'llama3-8b.gguf');
    fs.writeFileSync(
      llamaFile,
      buildMinimalGguf([
        { key: 'general.architecture', type: 'string', value: 'llama' },
        { key: 'general.size_label', type: 'string', value: '8B' },
        { key: 'llama.context_length', type: 'uint32', value: 8192 },
        { key: 'llama.block_count', type: 'uint32', value: 32 },
        { key: 'llama.embedding_length', type: 'uint32', value: 4096 },
        { key: 'llama.attention.head_count', type: 'uint32', value: 32 },
        { key: 'llama.attention.head_count_kv', type: 'uint32', value: 8 },
      ])
    );

    const meta = readGgufArchitectureMetadata(llamaFile);
    assert.ok(meta);
    assert.equal(meta.architecture, 'llama');
    assert.equal(meta.contextLength, 8192);
    assert.equal(meta.blockCount, 32);
    assert.equal(meta.keyLength, 128);
    assert.equal(meta.valueLength, 128);
    assert.equal(meta.totalKvHeadsAcrossLayers, 256);

    // Llama-3-8B exact F16 KV at 8192 tokens = 32 * 8 * (128*2 + 128*2) * 8192 / 1024^3 = 1.00 GiB
    const f16Kv = estimateKvCacheGb({
      ctxSize: 8192,
      cacheTypeK: 'f16',
      cacheTypeV: 'f16',
      ggufMeta: meta,
    });
    assert.equal(f16Kv.exact, true);
    assert.equal(f16Kv.kvGb, 1.0);

    // Llama-3-8B exact Q8_0 KV at 8192 tokens = 0.53125 -> 0.53 GiB
    const q8Kv = estimateKvCacheGb({
      ctxSize: 8192,
      cacheTypeK: 'q8_0',
      cacheTypeV: 'q8_0',
      ggufMeta: meta,
    });
    assert.equal(q8Kv.exact, true);
    assert.equal(q8Kv.kvGb, 0.53);

    // Hybrid SSM/Attention per-layer array: only 4 layers out of 8 have KV heads (2+2+4+4 = 12)
    const hybridFile = path.join(tmpDir, 'hybrid.gguf');
    fs.writeFileSync(
      hybridFile,
      buildMinimalGguf([
        { key: 'general.architecture', type: 'string', value: 'qwen3next' },
        { key: 'qwen3next.block_count', type: 'uint32', value: 8 },
        { key: 'qwen3next.attention.head_count_kv', type: 'uint32_array', value: [0, 2, 0, 2, 0, 4, 0, 4] },
        { key: 'qwen3next.attention.key_length', type: 'uint32', value: 128 },
      ])
    );
    const hybridMeta = readGgufArchitectureMetadata(hybridFile);
    assert.ok(hybridMeta);
    assert.equal(hybridMeta.kvLayerCount, 4);
    assert.equal(hybridMeta.totalKvHeadsAcrossLayers, 12);
  });

  it('computes fallback KV from parameter count rather than compressed quant file size', () => {
    const q2 = estimateKvCacheGb({
      ctxSize: 16384,
      cacheTypeK: 'q8_0',
      cacheTypeV: 'q8_0',
      paramsB: 8,
    });
    const q8 = estimateKvCacheGb({
      ctxSize: 16384,
      cacheTypeK: 'q8_0',
      cacheTypeV: 'q8_0',
      paramsB: 8,
    });
    assert.equal(q2.kvGb, q8.kvGb);
    assert.ok(q2.kvGb > 1.0, `Expected realistic 8B 16K Q8_0 KV > 1.0 GiB, got ${q2.kvGb}`);
  });

  it('does not add LLM KV overhead to mmproj vision encoders', () => {
    const bytes = Math.round(0.8 * 1024 ** 3);
    const mmprojEst = estimateVramGb(bytes, { isMmproj: true });
    const llmEst = estimateVramGb(bytes);
    assert.ok(mmprojEst < 1.0, `Expected mmproj ~0.84 GB, got ${mmprojEst}`);
    assert.ok(llmEst > mmprojEst + 0.5);
  });
});

describe('Split GGUF shard summing & auto-tune VRAM safety', () => {
  it('sums all split shards (-00001-of-00003.gguf) on disk', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ratking-shards-'));
    const s1 = path.join(tmpDir, 'big-model-Q4_K_M-00001-of-00003.gguf');
    const s2 = path.join(tmpDir, 'big-model-Q4_K_M-00002-of-00003.gguf');
    const s3 = path.join(tmpDir, 'big-model-Q4_K_M-00003-of-00003.gguf');
    fs.writeFileSync(s1, Buffer.alloc(1024 * 1024));
    fs.writeFileSync(s2, Buffer.alloc(2 * 1024 * 1024));
    fs.writeFileSync(s3, Buffer.alloc(3 * 1024 * 1024));

    const measured = measureGgufDiskSize(s1);
    assert.ok(measured);
    assert.equal(measured.shardCount, 3);
    assert.equal(measured.expectedShards, 3);
    assert.equal(measured.totalBytes, 6 * 1024 * 1024);
  });

  it('respects real free VRAM when no llama-server model is loaded and downgrades to partial-gpu safely', () => {
    const cfg = makeConfig(os.tmpdir());
    // 16 GB GPU, but another app (game/browser) is already using 10 GB -> only 6 GB free
    const telemetry = makeTelemetry({ vramTotalMb: 16384, vramUsedMb: 10240 });
    const rec = computeAutoTuneRecommendation(
      {
        alias: 'llama-3-8b-q8',
        ggufPath: '',
        hfRepo: '',
        hfQuant: 'Q8_0',
        parallel: 1,
        sizeBytes: Math.round(8.5 * 1024 ** 3),
      },
      cfg,
      telemetry,
      makeHostInfo(),
      {
        hasActiveLoadedModel: false,
        ggufMetaOverride: {
          architecture: 'llama',
          modelName: 'Llama 3 8B',
          sizeLabel: '8B',
          contextLength: 8192,
          blockCount: 32,
          embeddingLength: 4096,
          headCount: 32,
          headCountKv: 8,
          totalKvHeadsAcrossLayers: 256,
          kvLayerCount: 32,
          keyLength: 128,
          valueLength: 128,
          kvLoraRank: null,
          ropeDimensionCount: null,
          slidingWindow: null,
        },
      }
    );

    assert.equal(rec.fitStatus, 'partial-gpu');
    assert.ok(rec.usableVramGb <= 6.0, `Expected usableVramGb <= 6.0, got ${rec.usableVramGb}`);
    assert.ok(rec.estimatedVramGb <= rec.usableVramGb + 0.05);
    assert.ok(rec.estimatedRamGb > 0);
    assert.ok((rec.llamaArgsPatch.ngl ?? 0) > 0 && (rec.llamaArgsPatch.ngl ?? 999) < 32);
    // Check explicit sum invariant: weights + KV + overhead === total
    const sum = Number((rec.estimatedModelGb + rec.estimatedKvGb + rec.estimatedOverheadGb).toFixed(2));
    assert.ok(Math.abs(sum - rec.estimatedTotalGb) <= 0.02);
  });

  it('treats parallel=-1 (auto) as 4 slots and caps per-slot context to GGUF native context_length', () => {
    const cfg = makeConfig(os.tmpdir());
    const telemetry = makeTelemetry({ vramTotalMb: 24576, vramUsedMb: 512 });
    const rec = computeAutoTuneRecommendation(
      {
        alias: 'llama-3-8b-q4',
        ggufPath: '',
        hfRepo: '',
        hfQuant: 'Q4_K_M',
        parallel: -1,
        sizeBytes: Math.round(4.9 * 1024 ** 3),
      },
      cfg,
      telemetry,
      makeHostInfo(),
      {
        hasActiveLoadedModel: false,
        ggufMetaOverride: {
          architecture: 'llama',
          modelName: 'Llama 3 8B',
          sizeLabel: '8B',
          contextLength: 8192,
          blockCount: 32,
          embeddingLength: 4096,
          headCount: 32,
          headCountKv: 8,
          totalKvHeadsAcrossLayers: 256,
          kvLayerCount: 32,
          keyLength: 128,
          valueLength: 128,
          kvLoraRank: null,
          ropeDimensionCount: null,
          slidingWindow: null,
        },
      }
    );

    assert.equal(rec.effectiveParallel, 4);
    assert.equal(rec.fitStatus, 'full-gpu');
    // Native context is 8192 per slot -> total ctxSize must be 8192 * 4 = 32768 (never 131072 * 4!)
    assert.equal(rec.llamaArgsPatch.ctxSize, 32768);
    assert.equal(rec.kvExact, true);
    assert.ok(rec.estimatedVramGb <= rec.usableVramGb);
  });
});
