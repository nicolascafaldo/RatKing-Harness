import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import type {
  DaemonConfig,
  HfGgufFile,
  HfModelSummary,
  ModelEntry,
  PullJob,
  PullMethod,
} from '../shared/types.ts';
import { detectModelCapabilities } from '../shared/modelCapabilities.ts';
import { createDefaultLlamaArgs, sanitizeAlias } from './configStore.ts';
import { readGgufCapabilityHints, scanGgufFile } from './ggufSecurityScanner.ts';

const REPO_ID_PATTERN = /^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/;
const ALLOWED_HF_HOSTS = new Set([
  'huggingface.co',
  'cdn-lfs.huggingface.co',
  'cdn-lfs-us-1.huggingface.co',
  'cdn-lfs.hf.co',
  'cas-bridge.xethub.hf.co',
]);

function getHfHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'User-Agent': 'Llamad/1.0 (llama.cpp wrapper)',
  };
  const token = process.env.HF_TOKEN?.trim();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

export function validateRepoId(repoId: string): string {
  const trimmed = repoId.trim();
  if (!REPO_ID_PATTERN.test(trimmed) || trimmed.includes('..')) {
    throw new Error('Invalid Hugging Face repository ID. Expected format: owner/repo-name.');
  }
  return trimmed;
}

export function extractQuantization(filename: string): string {
  const upper = filename.toUpperCase();
  const patterns = [
    /(UD-IQ[1-4]_[A-Z0-9_]+)/,
    /(UD-Q[2-8]_K_[A-Z0-9]+)/,
    /(IQ[1-4]_(?:XXS|XS|S|M|NL))/,
    /(Q[2-8]_K_(?:XL|L|M|S|XS))/,
    /(Q[2-8]_K)/,
    /(Q[4-8]_[01])/,
    /(BF16|F16|F32|FP16)/,
    /(MXFP4_MOE|MXFP4)/,
  ];
  for (const rx of patterns) {
    const match = upper.match(rx);
    if (match) return match[1];
  }
  return 'GGUF';
}

export function estimateVramGb(
  sizeBytes: number,
  options?: { isMmproj?: boolean }
): number {
  if (!sizeBytes || sizeBytes <= 0) return 0;
  const gib = sizeBytes / (1024 ** 3);
  if (options?.isMmproj) {
    // Vision projectors do not allocate an LLM KV cache
    return Number((gib * 1.05).toFixed(2));
  }
  // Base weight size in GiB + ~15% KV/activation headroom + 0.6 GiB CUDA/Vulkan compute context
  return Number((gib * 1.15 + 0.6).toFixed(1));
}

export function suggestAlias(repoId: string, quant: string): string {
  const repoName = repoId.split('/')[1] || repoId;
  const cleaned = repoName
    .replace(/-GGUF$/i, '')
    .replace(/_GGUF$/i, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase();
  const q = quant && quant !== 'GGUF' ? `-${quant.toLowerCase().replace(/_/g, '')}` : '';
  const candidate = `${cleaned}${q}`.slice(0, 64);
  return /^[a-zA-Z0-9]/.test(candidate) ? candidate : `hf-${candidate}`;
}

export async function searchHfGgufModels(
  query: string,
  sort: 'downloads' | 'likes' | 'lastModified' = 'downloads',
  limit = 16
): Promise<HfModelSummary[]> {
  const safeLimit = Math.max(1, Math.min(30, limit));
  const safeSort = sort === 'likes' || sort === 'lastModified' ? sort : 'downloads';
  const params = new URLSearchParams({
    filter: 'gguf',
    sort: safeSort,
    direction: '-1',
    limit: String(safeLimit),
  });
  if (query.trim()) {
    params.set('search', query.trim().slice(0, 120));
  }

  const url = `https://huggingface.co/api/models?${params.toString()}`;
  const res = await fetch(url, {
    headers: getHfHeaders(),
    signal: AbortSignal.timeout(12000),
  });

  if (!res.ok) {
    throw new Error(`Hugging Face API returned HTTP ${res.status}`);
  }

  const raw = (await res.json()) as Array<{
    id?: string;
    modelId?: string;
    downloads?: number;
    likes?: number;
    lastModified?: string;
    tags?: string[];
    gated?: boolean | string;
    pipeline_tag?: string;
  }>;

  return raw
    .filter((item) => typeof (item.id || item.modelId) === 'string')
    .map((item) => {
      const id = item.id || item.modelId || '';
      const [author, ...rest] = id.split('/');
      return {
        id,
        author: author || 'community',
        name: rest.join('/') || id,
        downloads: typeof item.downloads === 'number' ? item.downloads : 0,
        likes: typeof item.likes === 'number' ? item.likes : 0,
        lastModified: item.lastModified || '',
        tags: Array.isArray(item.tags) ? item.tags.slice(0, 8) : [],
        gated: Boolean(item.gated),
        pipelineTag: item.pipeline_tag || null,
      };
    });
}

export async function listHfRepoGgufFiles(repoId: string): Promise<HfGgufFile[]> {
  const safeRepo = validateRepoId(repoId);
  const url = `https://huggingface.co/api/models/${safeRepo}/tree/main?recursive=true`;
  const res = await fetch(url, {
    headers: getHfHeaders(),
    signal: AbortSignal.timeout(12000),
  });

  if (!res.ok) {
    throw new Error(`Could not list repository files (HTTP ${res.status}).`);
  }

  const entries = (await res.json()) as Array<{
    type?: string;
    path?: string;
    size?: number;
    lfs?: { size?: number };
  }>;

  const ggufFiles: HfGgufFile[] = [];
  const splitGroupTotals = new Map<string, number>();

  for (const entry of entries) {
    if (entry.type !== 'file' || typeof entry.path !== 'string') continue;
    if (!entry.path.toLowerCase().endsWith('.gguf')) continue;
    const filename = path.posix.basename(entry.path);
    const dir = path.posix.dirname(entry.path);
    const sizeBytes = entry.lfs?.size ?? entry.size ?? 0;
    const splitMatch = filename.match(/^(.*)-(\d{5})-of-(\d{5})\.gguf$/i);
    if (splitMatch) {
      const groupKey = `${dir}/${splitMatch[1].toLowerCase()}-of-${splitMatch[3]}`;
      splitGroupTotals.set(groupKey, (splitGroupTotals.get(groupKey) || 0) + sizeBytes);
    }
  }

  for (const entry of entries) {
    if (entry.type !== 'file' || typeof entry.path !== 'string') continue;
    if (!entry.path.toLowerCase().endsWith('.gguf')) continue;
    // Skip mmproj files in primary list unless user wants them—keep them labeled clearly
    const filename = path.posix.basename(entry.path);
    const dir = path.posix.dirname(entry.path);
    const sizeBytes = entry.lfs?.size ?? entry.size ?? 0;
    const isMmproj = filename.toLowerCase().includes('mmproj');
    const quant = isMmproj ? 'MMPROJ' : extractQuantization(filename);
    const splitMatch = filename.match(/^(.*)-(\d{5})-of-(\d{5})\.gguf$/i);
    const combinedBytes = splitMatch
      ? splitGroupTotals.get(`${dir}/${splitMatch[1].toLowerCase()}-of-${splitMatch[3]}`) || sizeBytes
      : sizeBytes;

    ggufFiles.push({
      filename,
      path: entry.path,
      sizeBytes,
      quant,
      isSplit: Boolean(splitMatch),
      splitPart: splitMatch ? Number.parseInt(splitMatch[2], 10) : null,
      splitTotal: splitMatch ? Number.parseInt(splitMatch[3], 10) : null,
      estimatedVramGb: estimateVramGb(combinedBytes, { isMmproj }),
      downloadUrl: `https://huggingface.co/${safeRepo}/resolve/main/${entry.path}`,
    });
  }

  ggufFiles.sort((a, b) => a.sizeBytes - b.sizeBytes);
  return ggufFiles;
}

function resolveConfinedModelPath(modelsDir: string, filename: string): string {
  const baseDir = path.resolve(process.cwd(), modelsDir || './models');
  fs.mkdirSync(baseDir, { recursive: true });
  const safeBaseName = path.basename(filename).replace(/[^a-zA-Z0-9._-]/g, '_');
  if (!safeBaseName || safeBaseName === '.' || safeBaseName === '..' || !safeBaseName.toLowerCase().endsWith('.gguf')) {
    throw new Error('Target filename must be a valid .gguf file.');
  }
  const resolved = path.resolve(baseDir, safeBaseName);
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new Error('Resolved model path escapes configured models directory.');
  }
  return resolved;
}

function assertSafeHfUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:') {
    throw new Error('Only HTTPS downloads are permitted.');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    !ALLOWED_HF_HOSTS.has(host) &&
    !host.endsWith('.hf.co') &&
    !host.endsWith('.huggingface.co')
  ) {
    throw new Error(`Disallowed download host: ${host}`);
  }
  return parsed;
}

export class HfPullManager {
  private jobs = new Map<string, PullJob>();
  private controllers = new Map<string, AbortController>();
  private onUpdate: (job: PullJob) => void;
  private onLog: (level: 'info' | 'warn' | 'error' | 'stdout', source: string, message: string) => void;
  private onRegisterModel: (entry: ModelEntry) => void;

  constructor(callbacks: {
    onUpdate: (job: PullJob) => void;
    onLog: (level: 'info' | 'warn' | 'error' | 'stdout', source: string, message: string) => void;
    onRegisterModel: (entry: ModelEntry) => void;
  }) {
    this.onUpdate = callbacks.onUpdate;
    this.onLog = callbacks.onLog;
    this.onRegisterModel = callbacks.onRegisterModel;
  }

  public listJobs(): PullJob[] {
    return Array.from(this.jobs.values()).sort((a, b) => b.startedAt - a.startedAt);
  }

  public cancelJob(id: string): boolean {
    const controller = this.controllers.get(id);
    const job = this.jobs.get(id);
    if (!controller || !job || job.status !== 'downloading') {
      return false;
    }
    controller.abort();
    job.status = 'cancelled';
    job.completedAt = Date.now();
    this.controllers.delete(id);
    this.onUpdate({ ...job });
    this.onLog('warn', 'hf-pull', `Cancelled pull job for ${job.repoId}/${job.filename}`);
    return true;
  }

  public startPull(params: {
    config: DaemonConfig;
    repoId: string;
    filePath: string;
    quant: string;
    alias: string;
    method: PullMethod;
    sizeBytes: number;
    hfCliPath: string | null;
    scanAfterPull?: boolean;
    pipelineTag?: string | null;
  }): PullJob {
    const safeRepo = validateRepoId(params.repoId);
    const safeAlias = sanitizeAlias(params.alias || suggestAlias(safeRepo, params.quant));
    const filename = path.posix.basename(params.filePath);
    if (!filename.toLowerCase().endsWith('.gguf') || params.filePath.includes('..')) {
      throw new Error('Selected file must be a valid .gguf file inside the repository.');
    }

    const id = `pull-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const isEmbed =
      params.pipelineTag === 'feature-extraction' ||
      params.pipelineTag === 'sentence-similarity' ||
      /embed|bge|nomic|e5/i.test(safeRepo);

    // Method 1: Instant registration via `llama-server -hf owner/repo:quant`
    if (params.method === 'hf-flag') {
      const job: PullJob = {
        id,
        repoId: safeRepo,
        filename,
        quant: params.quant,
        alias: safeAlias,
        method: 'hf-flag',
        status: 'completed',
        bytesDownloaded: params.sizeBytes,
        totalBytes: params.sizeBytes,
        speedBytesPerSec: 0,
        targetPath: `-hf ${safeRepo}:${params.quant}`,
        startedAt: Date.now(),
        completedAt: Date.now(),
        error: null,
      };
      this.jobs.set(id, job);

      const detected = detectModelCapabilities({
        alias: safeAlias,
        hfRepo: safeRepo,
        hfFile: filename,
        pipelineTag: params.pipelineTag ?? null,
        explicitEmbeddings: isEmbed,
      });

      const entry: ModelEntry = {
        alias: safeAlias,
        description: `Pulled from Hugging Face (${safeRepo}) via native llama-server -hf caching.`,
        source: 'huggingface',
        ggufPath: '',
        hfRepo: safeRepo,
        hfFile: filename,
        hfQuant: params.quant,
        sizeBytes: params.sizeBytes || undefined,
        architecture: `${params.quant} · Hugging Face`,
        capabilities: detected.capabilities,
        keepAliveSec: params.config.defaultKeepAliveSec,
        wrapper: { type: 'none' },
        llamaArgs: createDefaultLlamaArgs({
          embeddings: detected.isEmbedding,
          jinja: !detected.isEmbedding,
          flashAttn: !detected.isEmbedding,
        }),
      };

      this.onRegisterModel(entry);
      this.onUpdate({ ...job });
      this.onLog('info', 'hf-pull', `Registered "${safeAlias}" using native llama-server -hf ${safeRepo}:${params.quant}`);
      return job;
    }

    const targetPath = resolveConfinedModelPath(params.config.modelsDir, filename);
    const relativeDisplayPath = path.relative(process.cwd(), targetPath);

    const job: PullJob = {
      id,
      repoId: safeRepo,
      filename,
      quant: params.quant,
      alias: safeAlias,
      method: params.method,
      status: 'downloading',
      bytesDownloaded: 0,
      totalBytes: params.sizeBytes,
      speedBytesPerSec: 0,
      targetPath: relativeDisplayPath.startsWith('.') ? relativeDisplayPath : `./${relativeDisplayPath}`,
      startedAt: Date.now(),
      completedAt: null,
      error: null,
    };

    const controller = new AbortController();
    this.jobs.set(id, job);
    this.controllers.set(id, controller);
    this.onUpdate({ ...job });

    const shouldScan =
      typeof params.scanAfterPull === 'boolean'
        ? params.scanAfterPull
        : Boolean(params.config.ggufSecurityScan);

    if (params.method === 'huggingface-cli' && params.hfCliPath) {
      void this.runHfCliPull(
        job,
        params.hfCliPath,
        params.filePath,
        targetPath,
        controller,
        params.config,
        isEmbed,
        shouldScan
      );
    } else {
      void this.runDirectHttpPull(
        job,
        params.filePath,
        targetPath,
        controller,
        params.config,
        isEmbed,
        shouldScan
      );
    }

    return job;
  }

  private registerLocalPulledModel(job: PullJob, config: DaemonConfig, isEmbed: boolean): void {
    const absPath = path.resolve(process.cwd(), job.targetPath);
    const hints = readGgufCapabilityHints(absPath);
    const detected = detectModelCapabilities({
      alias: job.alias,
      filename: job.filename,
      ggufPath: job.targetPath,
      hfRepo: job.repoId,
      hfFile: job.filename,
      architecture: hints?.architecture ?? null,
      modelName: hints?.modelName ?? null,
      chatTemplate: hints?.chatTemplate ?? null,
      hasVisionEncoder: hints?.hasVisionEncoder ?? false,
      explicitEmbeddings: isEmbed,
    });
    const entry: ModelEntry = {
      alias: job.alias,
      description: `Downloaded from Hugging Face (${job.repoId} · ${job.filename}).`,
      source: 'local',
      ggufPath: job.targetPath,
      hfRepo: job.repoId,
      hfFile: job.filename,
      hfQuant: job.quant,
      sizeBytes: job.totalBytes || job.bytesDownloaded || undefined,
      architecture: hints?.architecture
        ? `${job.quant} · ${hints.architecture}`
        : `${job.quant} · Local GGUF`,
      capabilities: detected.capabilities,
      keepAliveSec: config.defaultKeepAliveSec,
      wrapper: { type: 'none' },
      llamaArgs: createDefaultLlamaArgs({
        embeddings: detected.isEmbedding,
        jinja: !detected.isEmbedding,
        flashAttn: !detected.isEmbedding,
      }),
    };
    this.onRegisterModel(entry);
  }

  private verifyPulledGguf(job: PullJob, diskPath: string): boolean {
    if (!fs.existsSync(diskPath)) return true;
    try {
      const report = scanGgufFile(diskPath, { force: true, displayPath: job.targetPath });
      job.securityScan = report;

      if (report.verdict === 'blocked') {
        const primary = report.findings.find((f) => f.severity === 'critical') || report.findings[0];
        const reason = primary
          ? `${primary.title} (${primary.region}${primary.offset !== undefined ? ` @ 0x${primary.offset.toString(16)}` : ''})`
          : 'suspicious binary structure';
        job.status = 'failed';
        job.completedAt = Date.now();
        job.speedBytesPerSec = 0;
        job.error = `Blocked by GGUF security scanner: ${reason}. Model was not registered in models.yaml.`;
        this.onLog('error', 'gguf-security', `Post-pull scan BLOCKED "${job.filename}": ${reason}`);
        return false;
      }

      if (report.verdict === 'warning') {
        this.onLog(
          'warn',
          'gguf-security',
          `Post-pull scan WARNING for "${job.filename}": ${report.findings.length} finding(s) in ${report.scanDurationMs}ms.`
        );
        return true;
      }

      this.onLog(
        'info',
        'gguf-security',
        `Post-pull scan CLEAN for "${job.filename}": head/metadata/tail verified in ${report.scanDurationMs}ms.`
      );
      return true;
    } catch (err) {
      this.onLog(
        'warn',
        'gguf-security',
        `Could not run post-pull GGUF scan on "${job.filename}": ${err instanceof Error ? err.message : 'unknown error'}`
      );
      return true;
    }
  }

  private async runHfCliPull(
    job: PullJob,
    hfCliPath: string,
    filePath: string,
    targetPath: string,
    controller: AbortController,
    config: DaemonConfig,
    isEmbed: boolean,
    shouldScan: boolean
  ): Promise<void> {
    const localDir = path.dirname(targetPath);
    const args = ['download', job.repoId, filePath, '--local-dir', localDir];
    this.onLog('info', 'hf-pull', `Running: ${path.basename(hfCliPath)} ${args.join(' ')}`);

    await new Promise<void>((resolve) => {
      const proc = spawn(hfCliPath, args, {
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      const onAbort = () => {
        try {
          proc.kill('SIGTERM');
        } catch {
          // ignore
        }
      };
      controller.signal.addEventListener('abort', onAbort, { once: true });

      proc.stdout?.on('data', (chunk: Buffer) => {
        const line = chunk.toString('utf8').trim();
        if (line) this.onLog('stdout', 'hf-cli', line);
      });

      proc.stderr?.on('data', (chunk: Buffer) => {
        const line = chunk.toString('utf8').trim();
        if (line) this.onLog('stdout', 'hf-cli', line);
      });

      proc.on('error', (err) => {
        job.status = 'failed';
        job.error = err.message;
        job.completedAt = Date.now();
        this.controllers.delete(job.id);
        this.onUpdate({ ...job });
        resolve();
      });

      proc.on('exit', (code) => {
        this.controllers.delete(job.id);
        if (job.status === 'cancelled') {
          resolve();
          return;
        }
        if (code === 0) {
          const nestedPath = path.resolve(localDir, filePath);
          const scannedPath = fs.existsSync(targetPath)
            ? targetPath
            : nestedPath.startsWith(localDir + path.sep) && fs.existsSync(nestedPath)
              ? nestedPath
              : targetPath;
          const safeToRegister = shouldScan ? this.verifyPulledGguf(job, scannedPath) : true;
          if (safeToRegister) {
            job.status = 'completed';
            job.bytesDownloaded = job.totalBytes;
            job.completedAt = Date.now();
            this.registerLocalPulledModel(job, config, isEmbed);
            this.onLog('info', 'hf-pull', `Pull completed for "${job.alias}" -> ${job.targetPath}`);
          }
        } else {
          job.status = 'failed';
          job.error = `huggingface-cli exited with code ${code}`;
          job.completedAt = Date.now();
          this.onLog('error', 'hf-pull', job.error);
        }
        this.onUpdate({ ...job });
        resolve();
      });
    });
  }

  private async runDirectHttpPull(
    job: PullJob,
    filePath: string,
    targetPath: string,
    controller: AbortController,
    config: DaemonConfig,
    isEmbed: boolean,
    shouldScan: boolean
  ): Promise<void> {
    const encodedPath = filePath.split('/').map(encodeURIComponent).join('/');
    const downloadUrl = `https://huggingface.co/${job.repoId}/resolve/main/${encodedPath}`;

    try {
      let currentUrl = downloadUrl;
      let res: Response | null = null;
      for (let hop = 0; hop < 6; hop++) {
        assertSafeHfUrl(currentUrl);
        res = await fetch(currentUrl, {
          headers: getHfHeaders(),
          redirect: 'manual',
          signal: controller.signal,
        });
        if (res.status >= 300 && res.status < 400) {
          const location = res.headers.get('location');
          if (!location) {
            throw new Error(`Redirect (HTTP ${res.status}) missing Location header.`);
          }
          currentUrl = new URL(location, currentUrl).toString();
          continue;
        }
        break;
      }

      if (!res || !res.ok || !res.body) {
        throw new Error(`Hugging Face download failed with HTTP ${res?.status ?? 'unknown'}`);
      }

      const contentLength = Number.parseInt(res.headers.get('content-length') || '0', 10);
      if (contentLength > 0) {
        job.totalBytes = contentLength;
      }

      const tempPath = `${targetPath}.part`;
      const writer = fs.createWriteStream(tempPath);
      const nodeStream = Readable.fromWeb(res.body as unknown as import('node:stream/web').ReadableStream);

      let lastTick = Date.now();
      let bytesSinceTick = 0;

      for await (const chunk of nodeStream) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        if (!writer.write(buf)) {
          await new Promise<void>((r) => writer.once('drain', r));
        }
        job.bytesDownloaded += buf.length;
        bytesSinceTick += buf.length;

        const now = Date.now();
        if (now - lastTick >= 350) {
          job.speedBytesPerSec = Math.round((bytesSinceTick * 1000) / Math.max(1, now - lastTick));
          lastTick = now;
          bytesSinceTick = 0;
          this.onUpdate({ ...job });
        }
      }

      await new Promise<void>((resolve, reject) => {
        writer.end(() => resolve());
        writer.on('error', reject);
      });

      fs.renameSync(tempPath, targetPath);

      this.controllers.delete(job.id);
      const safeToRegister = shouldScan ? this.verifyPulledGguf(job, targetPath) : true;
      if (safeToRegister) {
        job.status = 'completed';
        job.completedAt = Date.now();
        job.speedBytesPerSec = 0;
        this.registerLocalPulledModel(job, config, isEmbed);
        this.onLog('info', 'hf-pull', `Saved GGUF to ${job.targetPath} and registered alias "${job.alias}".`);
      }
      this.onUpdate({ ...job });
    } catch (err) {
      const tempPath = `${targetPath}.part`;
      try {
        if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
      } catch {
        // ignore cleanup error
      }
      this.controllers.delete(job.id);
      if (job.status === 'cancelled' || controller.signal.aborted) {
        return;
      }
      job.status = 'failed';
      job.error = err instanceof Error ? err.message : 'Download failed';
      job.completedAt = Date.now();
      this.onUpdate({ ...job });
      this.onLog('error', 'hf-pull', `Pull failed for "${job.alias}": ${job.error}`);
    }
  }
}
