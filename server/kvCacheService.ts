import fs from 'node:fs';
import path from 'node:path';

export interface KvCacheSnapshotMeta {
  sessionId: string;
  modelAlias: string;
  filename: string;
  sizeBytes: number;
  nSavedTokens: number;
  savedAt: number;
  timingMs: number;
}

export interface KvCacheStatus {
  available: boolean;
  matchesModel: boolean;
  meta: KvCacheSnapshotMeta | null;
}

const KV_CACHE_DIR = path.resolve(process.cwd(), '.llamad', 'kv-cache');

export function getKvCacheDir(): string {
  fs.mkdirSync(KV_CACHE_DIR, { recursive: true });
  return KV_CACHE_DIR;
}

function safeFileBase(sessionId: string): string {
  return sessionId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) || 'session';
}

function getMetaPath(sessionId: string): string {
  return path.join(getKvCacheDir(), `${safeFileBase(sessionId)}.meta.json`);
}

function getBinFilename(sessionId: string): string {
  return `${safeFileBase(sessionId)}.slot.bin`;
}

export function getSessionKvCacheStatus(
  sessionId: string,
  currentModelAlias?: string
): KvCacheStatus {
  const metaPath = getMetaPath(sessionId);
  if (!fs.existsSync(metaPath)) {
    return { available: false, matchesModel: false, meta: null };
  }
  try {
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as KvCacheSnapshotMeta;
    const binPath = path.join(getKvCacheDir(), meta.filename);
    if (!fs.existsSync(binPath)) {
      return { available: false, matchesModel: false, meta: null };
    }
    const stat = fs.statSync(binPath);
    meta.sizeBytes = stat.size;
    const matchesModel = !currentModelAlias || meta.modelAlias === currentModelAlias;
    return { available: true, matchesModel, meta };
  } catch {
    return { available: false, matchesModel: false, meta: null };
  }
}

export function listKvCacheSnapshots(): KvCacheSnapshotMeta[] {
  const dir = getKvCacheDir();
  const out: KvCacheSnapshotMeta[] = [];
  try {
    for (const file of fs.readdirSync(dir)) {
      if (!file.endsWith('.meta.json')) continue;
      try {
        const meta = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')) as KvCacheSnapshotMeta;
        const binPath = path.join(dir, meta.filename);
        if (fs.existsSync(binPath)) {
          meta.sizeBytes = fs.statSync(binPath).size;
          out.push(meta);
        }
      } catch {
        // skip corrupted meta
      }
    }
  } catch {
    // ignore
  }
  return out.sort((a, b) => b.savedAt - a.savedAt);
}

export function deleteSessionKvCache(sessionId: string): boolean {
  const dir = getKvCacheDir();
  const metaPath = getMetaPath(sessionId);
  const binPath = path.join(dir, getBinFilename(sessionId));
  let removed = false;
  for (const p of [metaPath, binPath]) {
    if (fs.existsSync(p)) {
      try {
        fs.unlinkSync(p);
        removed = true;
      } catch {
        // ignore
      }
    }
  }
  return removed;
}

/**
 * Calls llama-server's native POST /slots/0?action=save to persist the warm
 * KV-cache prompt state to .llamad/kv-cache/<sessionId>.slot.bin.
 */
export async function saveSessionKvCache(
  upstreamPort: number,
  sessionId: string,
  modelAlias: string,
  slotId = 0
): Promise<{ ok: boolean; meta?: KvCacheSnapshotMeta; error?: string }> {
  const dir = getKvCacheDir();
  const filename = getBinFilename(sessionId);
  const started = Date.now();
  try {
    const res = await fetch(`http://127.0.0.1:${upstreamPort}/slots/${slotId}?action=save`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename }),
      signal: AbortSignal.timeout(15_000),
    });
    const text = await res.text();
    if (!res.ok) {
      return { ok: false, error: text || `llama-server returned HTTP ${res.status}` };
    }
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      // ignore non-json
    }
    const binPath = path.join(dir, filename);
    const sizeBytes = fs.existsSync(binPath) ? fs.statSync(binPath).size : 0;
    const nSavedTokens =
      typeof parsed.n_saved === 'number'
        ? parsed.n_saved
        : typeof parsed.n_written === 'number'
          ? parsed.n_written
          : 0;
    const timingMs =
      typeof parsed.timings === 'object' &&
      parsed.timings &&
      typeof (parsed.timings as Record<string, unknown>).save_ms === 'number'
        ? Math.round((parsed.timings as Record<string, number>).save_ms)
        : Date.now() - started;

    const meta: KvCacheSnapshotMeta = {
      sessionId,
      modelAlias,
      filename,
      sizeBytes,
      nSavedTokens,
      savedAt: Date.now(),
      timingMs,
    };
    fs.writeFileSync(getMetaPath(sessionId), `${JSON.stringify(meta, null, 2)}\n`, 'utf8');
    return { ok: true, meta };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'KV-cache save failed.' };
  }
}

/**
 * Calls llama-server's native POST /slots/0?action=restore to reload a saved
 * session KV-cache snapshot into VRAM in ~1-2 seconds.
 */
export async function restoreSessionKvCache(
  upstreamPort: number,
  sessionId: string,
  modelAlias: string,
  slotId = 0,
  signal?: AbortSignal
): Promise<{
  ok: boolean;
  restored: boolean;
  nRestoredTokens?: number;
  timingMs?: number;
  error?: string;
}> {
  const status = getSessionKvCacheStatus(sessionId, modelAlias);
  if (!status.available || !status.meta) {
    return { ok: false, restored: false, error: 'No saved KV-cache snapshot for this session.' };
  }
  if (!status.matchesModel) {
    return {
      ok: false,
      restored: false,
      error: `Saved KV cache belongs to "${status.meta.modelAlias}", not "${modelAlias}".`,
    };
  }
  const started = Date.now();
  try {
    const timeoutSig = AbortSignal.timeout(8_000);
    const combinedSignal = signal ? AbortSignal.any([signal, timeoutSig]) : timeoutSig;
    const res = await fetch(`http://127.0.0.1:${upstreamPort}/slots/${slotId}?action=restore`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename: status.meta.filename }),
      signal: combinedSignal,
    });
    const text = await res.text();
    if (!res.ok) {
      return { ok: false, restored: false, error: text || `llama-server returned HTTP ${res.status}` };
    }
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      // ignore
    }
    const nRestoredTokens =
      typeof parsed.n_restored === 'number'
        ? parsed.n_restored
        : typeof parsed.n_read === 'number'
          ? parsed.n_read
          : status.meta.nSavedTokens;
    const timingMs =
      typeof parsed.timings === 'object' &&
      parsed.timings &&
      typeof (parsed.timings as Record<string, unknown>).restore_ms === 'number'
        ? Math.round((parsed.timings as Record<string, number>).restore_ms)
        : Date.now() - started;

    return { ok: true, restored: true, nRestoredTokens, timingMs };
  } catch (err) {
    return {
      ok: false,
      restored: false,
      error: err instanceof Error ? err.message : 'KV-cache restore failed.',
    };
  }
}
