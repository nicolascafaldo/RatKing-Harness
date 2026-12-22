import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  DaemonConfig,
  DaemonLogEntry,
  HostEnvironmentInfo,
  LogLevel,
  ModelEntry,
  ProcessState,
  RuntimeStatus,
} from '../shared/types.ts';
import { buildLlamaServerCommand, formatShellPreview, resolveLocalModelPath } from './configStore.ts';
import { readGgufBaseContextLength, scanGgufFile } from './ggufSecurityScanner.ts';
import { findBinaryInPath, getEnrichedEnv } from './hostEnvironment.ts';

const MAX_LOG_ENTRIES = 400;
const MOCK_CHILD_SCRIPT = path.resolve(process.cwd(), 'server', 'mockLlamaChild.mjs');

function findBinary(binName: string): string | null {
  const cleaned = binName.trim();
  if (!cleaned) return null;

  // Direct absolute/relative path check
  if (cleaned.includes('/') || cleaned.includes('\\')) {
    const resolved = path.resolve(cleaned);
    if (fs.existsSync(resolved)) {
      return resolved;
    }
  }

  // Enriched PATH lookup covers ~/.local/bin, Homebrew (/opt/homebrew/bin), Nix, Cargo, etc.
  const enrichedHit = findBinaryInPath(cleaned);
  if (enrichedHit) return enrichedHit;

  try {
    const cmd = process.platform === 'win32' ? 'where' : 'which';
    const result = spawnSync(cmd, [cleaned], {
      encoding: 'utf8',
      timeout: 2000,
      shell: false,
      env: getEnrichedEnv(),
    });
    if (result.status === 0 && result.stdout) {
      const firstLine = result.stdout.trim().split(/\r?\n/)[0]?.trim();
      if (firstLine) return firstLine;
    }
  } catch {
    // ignore
  }

  return null;
}

export function detectHostEnvironment(llamaBin: string): HostEnvironmentInfo {
  const llamaServerPath = findBinary(llamaBin);
  const hfCliPath = findBinary('huggingface-cli') || findBinary('hf');
  const numactlPath = findBinary('numactl');
  const tasksetPath = findBinary('taskset');

  return {
    llamaServerFound: Boolean(llamaServerPath),
    llamaServerPath,
    hfCliFound: Boolean(hfCliPath),
    hfCliPath,
    numactlFound: Boolean(numactlPath),
    tasksetFound: Boolean(tasksetPath),
    totalMemGb: Number((os.totalmem() / (1024 ** 3)).toFixed(1)),
    freeMemGb: Number((os.freemem() / (1024 ** 3)).toFixed(1)),
    cpuCount: os.cpus().length,
    platform: os.platform(),
    arch: os.arch(),
    hfTokenConfigured: Boolean(process.env.HF_TOKEN?.trim()),
  };
}

export class LlamaLifecycleManager extends EventEmitter {
  private config: DaemonConfig;
  private hostInfo: HostEnvironmentInfo;
  private child: ChildProcess | null = null;
  private state: ProcessState = 'idle';
  private activeAlias: string | null = null;
  private targetAlias: string | null = null;
  private startedAt: number | null = null;
  private readyAt: number | null = null;
  private lastRequestCompletedAt: number | null = null;
  private inFlightRequests = 0;
  private totalSwaps = 0;
  private totalRequests = 0;
  private lastSwapDurationMs: number | null = null;
  private lastCommand: string[] | null = null;
  private lastError: string | null = null;
  private activeRuntimeCtxSize: number | null = null;
  private activeBaseModelCtxSize: number | null = null;
  private detectedRuntimeCtxByAlias = new Map<string, number>();
  private detectedBaseCtxByAlias = new Map<string, number>();
  private lastGenerationProgress: {
    alias: string;
    updatedAt: number;
    phase: 'prompt' | 'generate';
    tokensGenerated?: number;
    tokPerSec?: number;
    promptProgress?: number;
    promptTokens?: number;
  } | null = null;
  private logs: DaemonLogEntry[] = [];
  private logSeq = 0;
  private transitionPromise: Promise<void> | null = null;
  private idleTimer: NodeJS.Timeout | null = null;

  constructor(initialConfig: DaemonConfig) {
    super();
    this.config = initialConfig;
    this.hostInfo = detectHostEnvironment(initialConfig.llamaServerBin);

    this.addLog(
      'lifecycle',
      'daemon',
      `Initialized Llamad registry (${Object.keys(initialConfig.models).length} models). ` +
        `Host llama-server: ${this.hostInfo.llamaServerFound ? this.hostInfo.llamaServerPath : 'not on PATH (using local subprocess harness)'}.`
    );

    this.idleTimer = setInterval(() => this.checkIdleTimeout(), 1000);
    this.idleTimer.unref();
  }

  public getConfig(): DaemonConfig {
    return this.config;
  }

  public getLiveGenerationProgress(alias?: string) {
    const p = this.lastGenerationProgress;
    if (!p) return null;
    if (alias && p.alias !== alias) return null;
    return p;
  }

  public updateConfig(next: DaemonConfig): void {
    const binChanged = next.llamaServerBin !== this.config.llamaServerBin;
    for (const [alias, prevModel] of Object.entries(this.config.models)) {
      const nextModel = next.models[alias];
      if (
        !nextModel ||
        JSON.stringify(prevModel.llamaArgs) !== JSON.stringify(nextModel.llamaArgs) ||
        prevModel.ggufPath !== nextModel.ggufPath ||
        prevModel.hfRepo !== nextModel.hfRepo
      ) {
        this.detectedRuntimeCtxByAlias.delete(alias);
      }
    }
    this.config = next;
    if (binChanged) {
      this.hostInfo = detectHostEnvironment(next.llamaServerBin);
    }
    this.emitStatus();
    this.emit('config', next);
  }

  public getEffectiveMode(): 'live' | 'harness' {
    if (this.config.executionMode === 'live') return 'live';
    if (this.config.executionMode === 'harness') return 'harness';
    return this.hostInfo.llamaServerFound ? 'live' : 'harness';
  }

  public getLogs(): DaemonLogEntry[] {
    return this.logs;
  }

  public clearLogs(): void {
    this.logs = [];
    this.emit('logs-cleared');
  }

  public addLog(level: LogLevel, source: string, message: string): void {
    const entry: DaemonLogEntry = {
      id: `${Date.now()}-${++this.logSeq}`,
      timestamp: Date.now(),
      level,
      source,
      message,
    };
    this.logs.push(entry);
    if (this.logs.length > MAX_LOG_ENTRIES) {
      this.logs.splice(0, this.logs.length - MAX_LOG_ENTRIES);
    }
    this.emit('log', entry);
  }

  private getActiveKeepAliveSec(): number | null {
    if (!this.activeAlias) return null;
    const model = this.config.models[this.activeAlias];
    if (!model) return this.config.defaultKeepAliveSec;
    return model.keepAliveSec;
  }

  public getStatus(): RuntimeStatus {
    const keepAliveSec = this.getActiveKeepAliveSec();
    let idleRemainingSec: number | null = null;

    if (
      this.state === 'running' &&
      keepAliveSec !== null &&
      keepAliveSec >= 0 &&
      this.inFlightRequests === 0 &&
      this.lastRequestCompletedAt !== null
    ) {
      const elapsedSec = (Date.now() - this.lastRequestCompletedAt) / 1000;
      idleRemainingSec = Math.max(0, Math.ceil(keepAliveSec - elapsedSec));
    }

    return {
      state: this.state,
      activeAlias: this.activeAlias,
      targetAlias: this.targetAlias,
      pid: this.child?.pid ?? null,
      upstreamPort: this.config.upstreamPort,
      startedAt: this.startedAt,
      readyAt: this.readyAt,
      lastRequestCompletedAt: this.lastRequestCompletedAt,
      inFlightRequests: this.inFlightRequests,
      keepAliveSec,
      idleRemainingSec,
      totalSwaps: this.totalSwaps,
      totalRequests: this.totalRequests,
      lastSwapDurationMs: this.lastSwapDurationMs,
      effectiveMode: this.getEffectiveMode(),
      lastCommand: this.lastCommand,
      lastError: this.lastError,
      activeRuntimeCtxSize: this.activeRuntimeCtxSize,
      activeBaseModelCtxSize: this.activeBaseModelCtxSize,
      hostInfo: this.hostInfo,
    };
  }

  public getDetectedModelContext(alias: string): {
    runtimeCtxSize: number | null;
    baseModelCtxSize: number | null;
  } {
    const runtimeCtxSize =
      (this.activeAlias === alias ? this.activeRuntimeCtxSize : null) ??
      this.detectedRuntimeCtxByAlias.get(alias) ??
      null;
    let baseModelCtxSize =
      (this.activeAlias === alias ? this.activeBaseModelCtxSize : null) ??
      this.detectedBaseCtxByAlias.get(alias) ??
      null;

    if (baseModelCtxSize === null) {
      const model = this.config.models[alias];
      if (model && model.source === 'local' && model.ggufPath) {
        const resolved = resolveLocalModelPath(model.ggufPath, this.config.modelsDir);
        const abs = path.isAbsolute(resolved) ? resolved : path.resolve(process.cwd(), resolved);
        const parsed = readGgufBaseContextLength(abs);
        if (parsed?.contextLength) {
          baseModelCtxSize = parsed.contextLength;
          this.detectedBaseCtxByAlias.set(alias, baseModelCtxSize);
        }
      }
    }

    return { runtimeCtxSize, baseModelCtxSize };
  }

  public recordObservedRuntimeContext(alias: string, perSlotCtxTokens: number): void {
    const clean = Math.round(perSlotCtxTokens);
    if (!alias || !Number.isFinite(clean) || clean < 256) return;
    const prev = this.detectedRuntimeCtxByAlias.get(alias);
    this.detectedRuntimeCtxByAlias.set(alias, clean);
    if (this.activeAlias === alias) {
      this.activeRuntimeCtxSize = clean;
    }
    if (prev !== clean) {
      this.addLog(
        'info',
        'context',
        `Updated observed per-slot context for "${alias}" to n_ctx=${clean.toLocaleString()} tokens.`
      );
      this.emitStatus();
    }
  }

  private async probeActiveServerContext(alias: string): Promise<void> {
    const baseUrl = `http://127.0.0.1:${this.config.upstreamPort}`;
    let runtimeCtx: number | null = null;
    let baseCtx: number | null = null;
    let totalSlotsFromServer: number | null = null;
    let serverReportsVision = false;

    // 1. Probe GET /slots first — gives the exact per-slot n_ctx allocated in VRAM
    try {
      const slotsRes = await fetch(`${baseUrl}/slots`, { signal: AbortSignal.timeout(1500) });
      if (slotsRes.ok) {
        const slots = (await slotsRes.json()) as Array<{ n_ctx?: number }>;
        if (Array.isArray(slots) && slots.length > 0) {
          totalSlotsFromServer = slots.length;
          const slotCtx = slots[0]?.n_ctx;
          if (typeof slotCtx === 'number' && Number.isFinite(slotCtx) && slotCtx >= 256) {
            runtimeCtx = Math.round(slotCtx);
          }
        }
      }
    } catch {
      // /slots may be disabled if --no-slots was passed
    }

    // 2. Probe GET /props for default_generation_settings.n_ctx (per-slot), model_meta.n_ctx_train, and modalities
    try {
      const propsRes = await fetch(`${baseUrl}/props`, { signal: AbortSignal.timeout(1500) });
      if (propsRes.ok) {
        const props = (await propsRes.json()) as {
          n_ctx?: number;
          total_slots?: number;
          modalities?: { vision?: boolean; audio?: boolean };
          default_generation_settings?: { n_ctx?: number; params?: { n_ctx?: number } };
          model_meta?: { n_ctx_train?: number };
        };
        if (props.modalities?.vision === true) {
          serverReportsVision = true;
        }
        if (typeof props.total_slots === 'number' && props.total_slots > 0) {
          totalSlotsFromServer = props.total_slots;
        }
        if (runtimeCtx === null) {
          const perSlotCandidate =
            props.default_generation_settings?.n_ctx ??
            props.default_generation_settings?.params?.n_ctx;
          if (
            typeof perSlotCandidate === 'number' &&
            Number.isFinite(perSlotCandidate) &&
            perSlotCandidate >= 256
          ) {
            runtimeCtx = Math.round(perSlotCandidate);
          } else if (
            typeof props.n_ctx === 'number' &&
            Number.isFinite(props.n_ctx) &&
            props.n_ctx >= 256
          ) {
            const divisor = Math.max(1, totalSlotsFromServer || 1);
            runtimeCtx = Math.max(256, Math.floor(props.n_ctx / divisor));
          }
        }
        const candidateTrain = props.model_meta?.n_ctx_train;
        if (typeof candidateTrain === 'number' && Number.isFinite(candidateTrain) && candidateTrain >= 256) {
          baseCtx = Math.round(candidateTrain);
        }
      }
    } catch {
      // /props is optional depending on llama-server build
    }

    // 3. Probe GET /v1/models
    try {
      const modelsRes = await fetch(`${baseUrl}/v1/models`, { signal: AbortSignal.timeout(1500) });
      if (modelsRes.ok) {
        const payload = (await modelsRes.json()) as {
          data?: Array<{
            id?: string;
            meta?: { n_ctx_train?: number; n_ctx?: number };
          }>;
        };
        const first = payload.data?.[0];
        const trainVal = first?.meta?.n_ctx_train;
        if (typeof trainVal === 'number' && Number.isFinite(trainVal) && trainVal >= 256) {
          baseCtx = Math.round(trainVal);
        }
        if (runtimeCtx === null && typeof first?.meta?.n_ctx === 'number' && first.meta.n_ctx >= 256) {
          const divisor = Math.max(1, totalSlotsFromServer || 1);
          runtimeCtx = Math.max(256, Math.floor(first.meta.n_ctx / divisor));
        }
      }
    } catch {
      // ignore
    }

    // 4. Passive GGUF header read if server didn't expose n_ctx_train
    if (baseCtx === null) {
      const model = this.config.models[alias];
      if (model && model.source === 'local' && model.ggufPath) {
        const resolved = resolveLocalModelPath(model.ggufPath, this.config.modelsDir);
        const abs = path.isAbsolute(resolved) ? resolved : path.resolve(process.cwd(), resolved);
        const parsed = readGgufBaseContextLength(abs);
        if (parsed?.contextLength) {
          baseCtx = parsed.contextLength;
        }
      }
    }

    this.activeRuntimeCtxSize = runtimeCtx;
    this.activeBaseModelCtxSize = baseCtx ?? runtimeCtx;
    if (runtimeCtx !== null) {
      this.detectedRuntimeCtxByAlias.set(alias, runtimeCtx);
    }
    if (this.activeBaseModelCtxSize !== null) {
      this.detectedBaseCtxByAlias.set(alias, this.activeBaseModelCtxSize);
    }
    if (runtimeCtx !== null || baseCtx !== null) {
      this.addLog(
        'info',
        'context',
        `Detected context for "${alias}": per-slot n_ctx=${runtimeCtx ?? 'n/a'}${
          totalSlotsFromServer ? ` (${totalSlotsFromServer} slot${totalSlotsFromServer === 1 ? '' : 's'})` : ''
        }, base n_ctx_train=${baseCtx ?? 'n/a'}${serverReportsVision ? ', vision=enabled' : ''}.`
      );
    }
    if (serverReportsVision) {
      const entry = this.config.models[alias];
      if (entry && !entry.capabilities.includes('vision')) {
        entry.capabilities = [...entry.capabilities, 'vision'];
        this.emit('config', this.config);
      }
    }
  }

  private emitStatus(): void {
    this.emit('status', this.getStatus());
  }

  public beginRequest(): void {
    this.inFlightRequests += 1;
    this.totalRequests += 1;
    this.emitStatus();
  }

  public endRequest(): void {
    this.inFlightRequests = Math.max(0, this.inFlightRequests - 1);
    this.lastRequestCompletedAt = Date.now();
    this.emitStatus();
  }

  private checkIdleTimeout(): void {
    if (this.state !== 'running' || !this.activeAlias || this.transitionPromise) {
      return;
    }
    if (this.inFlightRequests > 0) {
      return;
    }

    const keepAliveSec = this.getActiveKeepAliveSec();
    if (keepAliveSec === null || keepAliveSec < 0) {
      return;
    }

    const anchor = this.lastRequestCompletedAt ?? this.readyAt ?? this.startedAt;
    if (!anchor) return;

    const idleMs = Date.now() - anchor;
    if (idleMs >= keepAliveSec * 1000) {
      this.addLog(
        'lifecycle',
        'watchdog',
        `Idle timeout (${keepAliveSec}s) reached for "${this.activeAlias}" — sending SIGTERM to free VRAM/RAM.`
      );
      void this.unloadActive('idle_timeout');
    } else {
      // Emit periodic countdown ticks while running
      this.emitStatus();
    }
  }

  /**
   * Ensures the requested model alias is spawned and passing /health.
   * Tears down any different running model first with SIGTERM.
   */
  public async ensureModelReady(
    alias: string,
    reason = 'on_demand_proxy'
  ): Promise<{ upstreamBaseUrl: string; swapped: boolean }> {
    const model = this.config.models[alias];
    if (!model) {
      throw new Error(`Model alias "${alias}" is not registered in models.yaml.`);
    }

    // Serialize transitions safely: loop so concurrent waiters re-check after waking,
    // and swallow a prior transition's error so loading a different valid model isn't blocked.
    while (this.transitionPromise) {
      await this.transitionPromise.catch(() => {});
    }

    if (this.state === 'running' && this.activeAlias === alias && this.child && !this.child.killed) {
      this.lastRequestCompletedAt = Date.now();
      return {
        upstreamBaseUrl: `http://127.0.0.1:${this.config.upstreamPort}`,
        swapped: false,
      };
    }

    const previousAlias = this.activeAlias;
    const swapStart = Date.now();
    const runTransition = async () => {
      if (this.child) {
        await this.stopChildProcess('model_swap');
      }
      await this.spawnAndAwaitHealth(model);
      this.totalSwaps += 1;
      this.lastSwapDurationMs = Date.now() - swapStart;
      this.lastRequestCompletedAt = Date.now();
      this.emit('swap-event', {
        fromAlias: previousAlias,
        toAlias: model.alias,
        reason,
        durationMs: this.lastSwapDurationMs,
      });
      this.emitStatus();
    };

    this.transitionPromise = runTransition();
    try {
      await this.transitionPromise;
    } finally {
      this.transitionPromise = null;
    }

    return {
      upstreamBaseUrl: `http://127.0.0.1:${this.config.upstreamPort}`,
      swapped: true,
    };
  }

  public async unloadActive(reason = 'manual'): Promise<void> {
    while (this.transitionPromise) {
      await this.transitionPromise.catch(() => {});
    }
    if (!this.child) {
      this.state = 'idle';
      this.activeAlias = null;
      this.targetAlias = null;
      this.emitStatus();
      return;
    }

    const previousAlias = this.activeAlias;
    const stopStart = Date.now();
    this.transitionPromise = this.stopChildProcess(reason);
    try {
      await this.transitionPromise;
      this.emit('swap-event', {
        fromAlias: previousAlias,
        toAlias: null,
        reason,
        durationMs: Date.now() - stopStart,
      });
    } finally {
      this.transitionPromise = null;
    }
  }

  private async stopChildProcess(reason: string): Promise<void> {
    const proc = this.child;
    if (!proc) return;

    const stoppingAlias = this.activeAlias || this.targetAlias || 'unknown';
    this.state = 'stopping';
    this.emitStatus();

    this.addLog(
      'lifecycle',
      'lifecycle',
      `Sending SIGTERM to "${stoppingAlias}" (pid=${proc.pid ?? 'n/a'}, reason=${reason}).`
    );

    if (proc.exitCode === null && proc.signalCode === null) {
      await new Promise<void>((resolve) => {
        let settled = false;
        let forceResolveTimer: NodeJS.Timeout | null = null;
        const finish = () => {
          if (settled) return;
          settled = true;
          clearTimeout(killTimer);
          if (forceResolveTimer) clearTimeout(forceResolveTimer);
          resolve();
        };

        proc.once('exit', (code, signal) => {
          this.addLog(
            'lifecycle',
            'lifecycle',
            `Process "${stoppingAlias}" exited (code=${code ?? 'null'}, signal=${signal ?? 'null'}). VRAM/RAM released.`
          );
          finish();
        });

        const killTimer = setTimeout(() => {
          if (!settled && proc.pid) {
            this.addLog(
              'warn',
              'lifecycle',
              `Graceful stop exceeded ${this.config.gracefulStopTimeoutMs}ms for "${stoppingAlias}" — escalating to SIGKILL.`
            );
            try {
              proc.kill('SIGKILL');
            } catch {
              finish();
              return;
            }
            // Hard fallback so a zombie process can never permanently lock transitionPromise
            forceResolveTimer = setTimeout(() => finish(), 1500);
            forceResolveTimer.unref();
          } else {
            finish();
          }
        }, this.config.gracefulStopTimeoutMs);

        try {
          proc.kill('SIGTERM');
        } catch {
          finish();
        }
      });
    }

    this.child = null;
    this.activeAlias = null;
    this.targetAlias = null;
    this.activeRuntimeCtxSize = null;
    this.activeBaseModelCtxSize = null;
    this.startedAt = null;
    this.readyAt = null;
    this.lastRequestCompletedAt = null;
    this.state = 'idle';
    this.emitStatus();
  }

  private async spawnAndAwaitHealth(model: ModelEntry): Promise<void> {
    const mode = this.getEffectiveMode();
    const effectiveConfig: DaemonConfig =
      mode === 'live' && this.hostInfo.llamaServerPath && !this.config.llamaServerBin.includes('/')
        ? { ...this.config, llamaServerBin: this.hostInfo.llamaServerPath }
        : this.config;
    const built = buildLlamaServerCommand(effectiveConfig, model, this.config.upstreamPort);

    this.state = 'starting';
    this.targetAlias = model.alias;
    this.activeAlias = null;
    this.activeRuntimeCtxSize = null;
    this.activeBaseModelCtxSize = null;
    this.startedAt = Date.now();
    this.readyAt = null;
    this.lastError = null;
    this.lastCommand = built.fullArgv;
    this.emitStatus();

    // Pre-validate local GGUF paths; run head/metadata/tail security scan only when user has enabled ggufSecurityScan
    const verifyLocalGguf = (label: string, rawPath: string, missingError: (absPath: string) => string) => {
      const resolved = resolveLocalModelPath(rawPath, this.config.modelsDir);
      const absCheck = path.isAbsolute(resolved) ? resolved : path.resolve(process.cwd(), resolved);
      if (!fs.existsSync(absCheck)) {
        if (mode === 'live') {
          this.state = 'error';
          this.lastError = missingError(absCheck);
          this.addLog('error', 'spawn', this.lastError);
          this.emitStatus();
          throw new Error(this.lastError);
        }
        return;
      }

      if (!this.config.ggufSecurityScan) {
        return;
      }

      const report = scanGgufFile(absCheck, { displayPath: rawPath });
      if (report.verdict === 'blocked') {
        const primary = report.findings.find((f) => f.severity === 'critical') || report.findings[0];
        const loc =
          primary && primary.offset !== undefined
            ? ` @ 0x${primary.offset.toString(16)}`
            : '';
        this.state = 'error';
        this.lastError = `GGUF security gate blocked "${model.alias}" (${label} "${report.filename}"): ${
          primary ? `${primary.title} [${primary.region}${loc}]` : 'malicious binary structure detected'
        }. Inspect in Models -> GGUF Security before loading.`;
        this.addLog('error', 'gguf-security', this.lastError);
        this.emitStatus();
        throw new Error(this.lastError);
      }
      if (report.verdict === 'warning') {
        const warnCount = report.findings.filter((f) => f.severity === 'warning').length;
        this.addLog(
          'warn',
          'gguf-security',
          `Pre-load scan WARNING for "${model.alias}" (${report.filename}): ${warnCount} warning(s) detected in ${report.scanDurationMs}ms.`
        );
      } else {
        this.addLog(
          'info',
          'gguf-security',
          `Pre-load scan CLEAN for "${model.alias}" (${report.filename}): head, metadata, padding, and tail verified in ${report.scanDurationMs}ms (trailing=${report.trailingBytes ?? 0}B).`
        );
      }
    };

    if (model.source === 'local' && model.ggufPath) {
      verifyLocalGguf(
        'model weight',
        model.ggufPath,
        (absCheck) =>
          `Local GGUF file not found: ${absCheck}. Place the .gguf file in ${this.config.modelsDir}, use an absolute/~/ path, scan local GGUFs, or pull a model from Hugging Face.`
      );
    }
    if (model.llamaArgs.draftModelPath) {
      verifyLocalGguf(
        'speculative draft',
        model.llamaArgs.draftModelPath,
        (absDraft) =>
          `Speculative draft GGUF file not found: ${absDraft}. Clear the draft model path in Model Config or download the draft GGUF.`
      );
    }

    const commandPreview = formatShellPreview(built.fullArgv);
    this.addLog(
      'lifecycle',
      'spawn',
      `Spawning "${model.alias}" (${mode === 'live' ? 'live binary' : 'local subprocess harness'}): ${commandPreview}`
    );

    let child: ChildProcess;
    if (mode === 'live') {
      child = spawn(built.bin, built.args, {
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: getEnrichedEnv(),
      });
    } else {
      // Spawn the real local HTTP harness process with the exact llama-server flags
      const llamaOnlyArgs = built.fullArgv.slice(
        built.fullArgv.findIndex((tok) => tok.endsWith('llama-server') || tok.endsWith('llama-server.exe')) + 1
      );
      child = spawn(process.execPath, [MOCK_CHILD_SCRIPT, ...llamaOnlyArgs], {
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    }

    this.child = child;
    this.emitStatus();

    const startupStderr: string[] = [];
    const startupStdout: string[] = [];
    const childStatus: { spawnError: Error | null; exitedEarly: boolean; closed: boolean; exitInfo: string } = {
      spawnError: null,
      exitedEarly: false,
      closed: false,
      exitInfo: '',
    };

    child.on('error', (err) => {
      childStatus.spawnError = err;
      this.addLog('error', 'spawn', `Failed to spawn process for "${model.alias}": ${err.message}`);
    });

    child.stdout?.on('data', (chunk: Buffer) => {
      const lines = chunk.toString('utf8').split(/\r?\n/).filter((l) => l.trim().length > 0);
      for (const line of lines) {
        if (startupStdout.length < 40) startupStdout.push(line);
        else {
          startupStdout.shift();
          startupStdout.push(line);
        }
        this.addLog('stdout', model.alias, line);
      }
    });

    let loggedNonPegHint = false;
    child.stderr?.on('data', (chunk: Buffer) => {
      const lines = chunk.toString('utf8').split(/\r?\n/).filter((l) => l.trim().length > 0);
      for (const line of lines) {
        if (startupStderr.length < 40) startupStderr.push(line);
        else {
          startupStderr.shift();
          startupStderr.push(line);
        }
        if (!loggedNonPegHint && /not\s+peg[-_ ]?native|falling back to generic/i.test(line)) {
          loggedNonPegHint = true;
          this.addLog(
            'warn',
            'lifecycle',
            `Model "${model.alias}" chat template is not PEG-native in llama-server. Llamero's automatic tool-call & <think> fallback parser will handle its output; for native PEG parsing, set --chat-template in Model Config.`
          );
        }
        // Track live llama-server generation & prompt-eval heartbeats so buffered --jinja tool calls never look stalled
        const genMatch = line.match(/\bn_gen\s*=\s*(\d+)(?:.*?tg(?:_3s)?\s*=\s*([0-9.]+)\s*t\/s)?/i);
        if (genMatch) {
          const tokensGenerated = Number.parseInt(genMatch[1], 10);
          const tokPerSec = genMatch[2] ? Number.parseFloat(genMatch[2]) : undefined;
          this.lastGenerationProgress = {
            alias: model.alias,
            updatedAt: Date.now(),
            phase: 'generate',
            tokensGenerated: Number.isFinite(tokensGenerated) ? tokensGenerated : undefined,
            tokPerSec: tokPerSec && Number.isFinite(tokPerSec) ? tokPerSec : undefined,
          };
          this.emit('generation-progress', this.lastGenerationProgress);
        } else if (/prompt processing\b.*progress\s*=\s*[0-9.]+/i.test(line)) {
          const progMatch = line.match(/progress\s*=\s*([0-9.]+)/i);
          const tokMatch = line.match(/n_tokens\s*=\s*(\d+)/i);
          const promptProgress = progMatch ? Number.parseFloat(progMatch[1]) : undefined;
          const promptTokens = tokMatch ? Number.parseInt(tokMatch[1], 10) : undefined;
          this.lastGenerationProgress = {
            alias: model.alias,
            updatedAt: Date.now(),
            phase: 'prompt',
            promptProgress: promptProgress !== undefined && Number.isFinite(promptProgress) ? promptProgress : undefined,
            promptTokens: promptTokens !== undefined && Number.isFinite(promptTokens) ? promptTokens : undefined,
          };
          this.emit('generation-progress', this.lastGenerationProgress);
        }
        this.addLog('stderr', model.alias, line);
      }
    });

    child.on('exit', (code, signal) => {
      if (this.child === child) {
        childStatus.exitedEarly = true;
        childStatus.exitInfo = `code=${code ?? 'null'}, signal=${signal ?? 'null'}`;
        if (this.state === 'running') {
          this.addLog('warn', 'lifecycle', `Active model "${model.alias}" exited unexpectedly (${childStatus.exitInfo}).`);
          this.child = null;
          this.activeAlias = null;
          this.activeRuntimeCtxSize = null;
          this.activeBaseModelCtxSize = null;
          this.inFlightRequests = 0;
          if (code !== 0 || signal) {
            this.lastError = `Active model "${model.alias}" crashed (${childStatus.exitInfo}).`;
          }
          this.state = 'idle';
          this.emitStatus();
        }
      }
    });

    child.on('close', () => {
      childStatus.closed = true;
    });

    // Poll /health until HTTP 200 {"status":"ok"}
    const healthUrl = `http://127.0.0.1:${this.config.upstreamPort}/health`;
    const deadline = Date.now() + this.config.healthCheckTimeoutMs;
    let pollAttempts = 0;

    while (Date.now() < deadline) {
      if (childStatus.spawnError) {
        this.child = null;
        this.state = 'error';
        this.lastError = `Process spawn error: ${childStatus.spawnError.message}`;
        this.emitStatus();
        throw childStatus.spawnError;
      }
      if (childStatus.exitedEarly) {
        // Allow stderr/stdout pipes a brief moment to flush final diagnostic lines
        if (!childStatus.closed) {
          await new Promise((r) => setTimeout(r, 120));
        }
        const diagLines = startupStderr.length > 0 ? startupStderr : startupStdout;
        const errorLine =
          [...diagLines]
            .reverse()
            .find((l) => /error|invalid|failed|cannot|no such file|out of memory|oom|unknown|unrecognized/i.test(l)) ||
          diagLines.slice(-3).join(' | ');
        this.child = null;
        this.state = 'error';
        this.lastError = errorLine
          ? `Process exited before /health became ready (${childStatus.exitInfo}): ${errorLine}`
          : `Process exited before /health became ready (${childStatus.exitInfo}). Check Settings -> Logs for full llama-server output.`;
        this.emitStatus();
        throw new Error(this.lastError);
      }

      pollAttempts += 1;
      try {
        const res = await fetch(healthUrl, { signal: AbortSignal.timeout(1500) });
        if (res.ok) {
          this.state = 'running';
          this.activeAlias = model.alias;
          this.targetAlias = null;
          this.readyAt = Date.now();
          this.lastRequestCompletedAt = Date.now();
          this.addLog(
            'lifecycle',
            'health',
            `GET /health -> 200 OK after ${pollAttempts} poll(s) (${this.readyAt - (this.startedAt ?? this.readyAt)}ms). Model "${model.alias}" ready.`
          );
          await this.probeActiveServerContext(model.alias);
          this.emitStatus();
          return;
        }
        if (pollAttempts === 1 || pollAttempts % 4 === 0) {
          this.addLog('lifecycle', 'health', `GET /health -> HTTP ${res.status} (loading weights, poll #${pollAttempts})`);
        }
      } catch {
        // Socket still binding
      }

      await new Promise((r) => setTimeout(r, this.config.healthPollIntervalMs));
    }

    // Timeout reached
    await this.stopChildProcess('health_timeout');
    this.state = 'error';
    this.lastError = `Timed out waiting for /health on port ${this.config.upstreamPort} after ${this.config.healthCheckTimeoutMs}ms.`;
    this.emitStatus();
    throw new Error(this.lastError);
  }

  public async shutdown(): Promise<void> {
    if (this.idleTimer) {
      clearInterval(this.idleTimer);
      this.idleTimer = null;
    }
    await this.unloadActive('daemon_shutdown');
  }
}
