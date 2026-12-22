import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import type {
  GpuDeviceInfo,
  HostTelemetrySnapshot,
  SwapHistoryEvent,
  TelemetryPoint,
} from '../shared/types.ts';

const MAX_HISTORY_POINTS = 60;
const MAX_SWAP_EVENTS = 30;

interface CpuTotals {
  idle: number;
  total: number;
}

function readCpuTotals(): CpuTotals {
  const cpus = os.cpus();
  let idle = 0;
  let total = 0;
  for (const cpu of cpus) {
    idle += cpu.times.idle;
    total += cpu.times.user + cpu.times.nice + cpu.times.sys + cpu.times.idle + cpu.times.irq;
  }
  return { idle, total };
}

function readChildProcessRssMb(pid: number | null): number | null {
  if (!pid || pid <= 0) return null;
  try {
    if (process.platform === 'linux') {
      const statusText = fs.readFileSync(`/proc/${pid}/status`, 'utf8');
      const match = statusText.match(/^VmRSS:\s+(\d+)\s+kB/m);
      if (match) {
        return Number((Number.parseInt(match[1], 10) / 1024).toFixed(1));
      }
    }
  } catch {
    // process may have exited or non-linux host
  }
  return null;
}

function probeNvidiaGpus(): GpuDeviceInfo[] {
  try {
    const res = spawnSync(
      'nvidia-smi',
      [
        '--query-gpu=index,name,memory.used,memory.total,utilization.gpu,temperature.gpu',
        '--format=csv,noheader,nounits',
      ],
      {
        encoding: 'utf8',
        timeout: 1500,
        shell: false,
      }
    );
    if (res.status !== 0 || !res.stdout) return [];

    const gpus: GpuDeviceInfo[] = [];
    for (const line of res.stdout.trim().split(/\r?\n/)) {
      const parts = line.split(',').map((p) => p.trim());
      if (parts.length < 4) continue;
      const index = Number.parseInt(parts[0], 10) || gpus.length;
      const name = parts[1] || `GPU ${index}`;
      const vramUsedMb = Number.parseFloat(parts[2]) || 0;
      const vramTotalMb = Number.parseFloat(parts[3]) || 0;
      const utilizationPct = parts[4] !== undefined && parts[4] !== '[N/A]' ? Number.parseFloat(parts[4]) : null;
      const temperatureC = parts[5] !== undefined && parts[5] !== '[N/A]' ? Number.parseFloat(parts[5]) : null;
      gpus.push({
        index,
        name,
        vendor: 'nvidia',
        vramUsedMb: Math.round(vramUsedMb),
        vramTotalMb: Math.round(vramTotalMb),
        utilizationPct: Number.isFinite(utilizationPct) ? Math.round(utilizationPct!) : null,
        temperatureC: Number.isFinite(temperatureC) ? Math.round(temperatureC!) : null,
      });
    }
    return gpus;
  } catch {
    return [];
  }
}

function probeAmdSysfsGpus(): GpuDeviceInfo[] {
  if (process.platform !== 'linux') return [];
  const gpus: GpuDeviceInfo[] = [];
  try {
    const drmDir = '/sys/class/drm';
    if (!fs.existsSync(drmDir)) return [];
    const cards = fs
      .readdirSync(drmDir)
      .filter((name) => /^card\d+$/.test(name))
      .sort();

    for (const card of cards) {
      const devDir = `${drmDir}/${card}/device`;
      const usedPath = `${devDir}/mem_info_vram_used`;
      const totalPath = `${devDir}/mem_info_vram_total`;
      if (!fs.existsSync(usedPath) || !fs.existsSync(totalPath)) continue;

      const usedBytes = Number.parseInt(fs.readFileSync(usedPath, 'utf8').trim(), 10);
      const totalBytes = Number.parseInt(fs.readFileSync(totalPath, 'utf8').trim(), 10);
      if (!Number.isFinite(totalBytes) || totalBytes <= 0) continue;

      let utilPct: number | null = null;
      const busyPath = `${devDir}/gpu_busy_percent`;
      if (fs.existsSync(busyPath)) {
        const parsed = Number.parseInt(fs.readFileSync(busyPath, 'utf8').trim(), 10);
        if (Number.isFinite(parsed)) utilPct = parsed;
      }

      gpus.push({
        index: gpus.length,
        name: `AMD GPU (${card})`,
        vendor: 'amd',
        vramUsedMb: Math.round(usedBytes / (1024 * 1024)),
        vramTotalMb: Math.round(totalBytes / (1024 * 1024)),
        utilizationPct: utilPct,
        temperatureC: null,
      });
    }
  } catch {
    // ignore sysfs read errors
  }
  return gpus;
}

export class TelemetryCollector {
  private prevCpu: CpuTotals = readCpuTotals();
  private history: TelemetryPoint[] = [];
  private swapHistory: SwapHistoryEvent[] = [];
  private lastTokensPerSec: number | null = null;
  private lastPromptTokPerSec: number | null = null;
  private nvidiaAvailable: boolean | null = null;
  private swapSeq = 0;

  public recordThroughput(predictedPerSec: number | null, promptPerSec: number | null): void {
    if (predictedPerSec !== null && Number.isFinite(predictedPerSec) && predictedPerSec > 0) {
      this.lastTokensPerSec = Number(predictedPerSec.toFixed(1));
    }
    if (promptPerSec !== null && Number.isFinite(promptPerSec) && promptPerSec > 0) {
      this.lastPromptTokPerSec = Number(promptPerSec.toFixed(1));
    }
  }

  public recordSwapEvent(params: {
    fromAlias: string | null;
    toAlias: string | null;
    reason: string;
    durationMs: number;
  }): void {
    const evt: SwapHistoryEvent = {
      id: `swap-${Date.now()}-${++this.swapSeq}`,
      timestamp: Date.now(),
      fromAlias: params.fromAlias,
      toAlias: params.toAlias,
      reason: params.reason,
      durationMs: Math.max(0, Math.round(params.durationMs)),
    };
    this.swapHistory.unshift(evt);
    if (this.swapHistory.length > MAX_SWAP_EVENTS) {
      this.swapHistory.length = MAX_SWAP_EVENTS;
    }
  }

  private probeGpus(): GpuDeviceInfo[] {
    if (this.nvidiaAvailable !== false) {
      const nv = probeNvidiaGpus();
      if (nv.length > 0) {
        this.nvidiaAvailable = true;
        return nv;
      }
      if (this.nvidiaAvailable === null) {
        this.nvidiaAvailable = false;
      }
    }
    return probeAmdSysfsGpus();
  }

  public sample(activePid: number | null): HostTelemetrySnapshot {
    const now = Date.now();
    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    const usedMem = Math.max(0, totalMem - freeMem);

    const ramTotalGb = Number((totalMem / 1024 ** 3).toFixed(1));
    const ramUsedGb = Number((usedMem / 1024 ** 3).toFixed(1));
    const ramFreeGb = Number((freeMem / 1024 ** 3).toFixed(1));
    const ramUsedPct = totalMem > 0 ? Math.round((usedMem / totalMem) * 100) : 0;

    const currentCpu = readCpuTotals();
    const deltaIdle = Math.max(0, currentCpu.idle - this.prevCpu.idle);
    const deltaTotal = Math.max(1, currentCpu.total - this.prevCpu.total);
    this.prevCpu = currentCpu;
    const cpuPct = Math.min(100, Math.max(0, Math.round(((deltaTotal - deltaIdle) / deltaTotal) * 100)));

    const gpus = this.probeGpus();
    let vramUsedPct: number | null = null;
    if (gpus.length > 0) {
      const sumUsed = gpus.reduce((acc, g) => acc + g.vramUsedMb, 0);
      const sumTotal = gpus.reduce((acc, g) => acc + g.vramTotalMb, 0);
      if (sumTotal > 0) {
        vramUsedPct = Math.round((sumUsed / sumTotal) * 100);
      }
    }

    const point: TelemetryPoint = {
      timestamp: now,
      ramUsedPct,
      cpuPct,
      vramUsedPct,
    };
    this.history.push(point);
    if (this.history.length > MAX_HISTORY_POINTS) {
      this.history.splice(0, this.history.length - MAX_HISTORY_POINTS);
    }

    const loadAvg1m = Number((os.loadavg()[0] || 0).toFixed(2));
    const childRssMb = readChildProcessRssMb(activePid);

    return {
      timestamp: now,
      ramTotalGb,
      ramUsedGb,
      ramFreeGb,
      ramUsedPct,
      cpuPct,
      loadAvg1m,
      cpuCount: os.cpus().length,
      gpus,
      childRssMb,
      lastTokensPerSec: this.lastTokensPerSec,
      lastPromptTokPerSec: this.lastPromptTokPerSec,
      history: [...this.history],
      swapHistory: [...this.swapHistory],
    };
  }
}
