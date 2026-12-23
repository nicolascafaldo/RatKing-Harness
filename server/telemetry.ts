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

function readLinuxAvailableMemoryBytes(fallbackFreeBytes: number): number {
  if (process.platform !== 'linux') return fallbackFreeBytes;
  try {
    const meminfo = fs.readFileSync('/proc/meminfo', 'utf8');
    const match = meminfo.match(/^MemAvailable:\s+(\d+)\s+kB/m);
    if (match) {
      const bytes = Number.parseInt(match[1], 10) * 1024;
      if (Number.isFinite(bytes) && bytes >= 0) return bytes;
    }
  } catch {
    // ignore and fall back to os.freemem()
  }
  return fallbackFreeBytes;
}

function clampPct(value: number): number {
  return Math.min(100, Math.max(0, Math.round(value)));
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
      const index = Number.parseInt(parts[0], 10);
      const name = parts[1] || `GPU ${Number.isFinite(index) ? index : gpus.length}`;
      const rawUsed = Number.parseFloat(parts[2]);
      const rawTotal = Number.parseFloat(parts[3]);
      // Skip GPUs where nvidia-smi reports [N/A] or 0 total VRAM (e.g., virtual/unified nodes)
      if (!Number.isFinite(rawTotal) || rawTotal <= 0) continue;
      const vramTotalMb = Math.round(rawTotal);
      const vramUsedMb = Number.isFinite(rawUsed)
        ? Math.min(vramTotalMb, Math.max(0, Math.round(rawUsed)))
        : 0;
      const utilizationPct =
        parts[4] !== undefined && parts[4] !== '[N/A]' ? Number.parseFloat(parts[4]) : null;
      const temperatureC =
        parts[5] !== undefined && parts[5] !== '[N/A]' ? Number.parseFloat(parts[5]) : null;
      gpus.push({
        index: Number.isFinite(index) ? index : gpus.length,
        name,
        vendor: 'nvidia',
        vramUsedMb,
        vramTotalMb,
        utilizationPct: Number.isFinite(utilizationPct) ? clampPct(utilizationPct!) : null,
        temperatureC: Number.isFinite(temperatureC) ? Math.round(temperatureC!) : null,
      });
    }
    return gpus;
  } catch {
    return [];
  }
}

function readSysfsInt(filePath: string): number | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const val = Number.parseInt(fs.readFileSync(filePath, 'utf8').trim(), 10);
    return Number.isFinite(val) ? val : null;
  } catch {
    return null;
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
      const vramUsedBytes = readSysfsInt(`${devDir}/mem_info_vram_used`);
      const vramTotalBytes = readSysfsInt(`${devDir}/mem_info_vram_total`);
      if (vramTotalBytes === null || vramTotalBytes <= 0) continue;

      let totalBytes = vramTotalBytes;
      let usedBytes = Math.max(0, vramUsedBytes ?? 0);
      let isUnifiedApu = false;

      // On AMD APUs (e.g. Strix Halo / Ryzen iGPU), the static BIOS VRAM carveout is often 512MB–2GB
      // while ROCm/Vulkan actually allocates from the larger GTT unified pool.
      const gttTotalBytes = readSysfsInt(`${devDir}/mem_info_gtt_total`);
      const gttUsedBytes = readSysfsInt(`${devDir}/mem_info_gtt_used`);
      const vramMb = vramTotalBytes / (1024 * 1024);
      if (
        gttTotalBytes !== null &&
        gttTotalBytes > vramTotalBytes * 2 &&
        vramMb <= 2048
      ) {
        totalBytes = vramTotalBytes + gttTotalBytes;
        usedBytes = Math.max(0, (vramUsedBytes ?? 0) + Math.max(0, gttUsedBytes ?? 0));
        isUnifiedApu = true;
      }

      const vramTotalMb = Math.round(totalBytes / (1024 * 1024));
      const vramUsedMb = Math.min(vramTotalMb, Math.max(0, Math.round(usedBytes / (1024 * 1024))));

      const utilRaw = readSysfsInt(`${devDir}/gpu_busy_percent`);
      const utilPct = utilRaw !== null ? clampPct(utilRaw) : null;

      let productName = isUnifiedApu ? `AMD Unified GPU (${card})` : `AMD GPU (${card})`;
      try {
        const productPath = `${devDir}/product_name`;
        if (fs.existsSync(productPath)) {
          const parsedName = fs.readFileSync(productPath, 'utf8').trim();
          if (parsedName) productName = parsedName;
        }
      } catch {
        // keep default label
      }

      gpus.push({
        index: gpus.length,
        name: productName,
        vendor: 'amd',
        vramUsedMb,
        vramTotalMb,
        utilizationPct: utilPct,
        temperatureC: null,
      });
    }
  } catch {
    // ignore sysfs read errors
  }
  return gpus;
}

function probeAppleSiliconGpu(totalMemBytes: number, usedMemBytes: number): GpuDeviceInfo[] {
  if (process.platform !== 'darwin' || process.arch !== 'arm64') return [];
  try {
    // Metal defaults to allowing ~75% of unified memory as wired GPU memory unless overridden via sysctl iogpu.wired_limit_mb
    let maxGpuMb = Math.round((totalMemBytes * 0.75) / (1024 * 1024));
    const sysctl = spawnSync('sysctl', ['-n', 'iogpu.wired_limit_mb'], {
      encoding: 'utf8',
      timeout: 800,
      shell: false,
    });
    if (sysctl.status === 0 && sysctl.stdout) {
      const wiredLimit = Number.parseInt(sysctl.stdout.trim(), 10);
      if (Number.isFinite(wiredLimit) && wiredLimit >= 1024) {
        maxGpuMb = wiredLimit;
      }
    }
    if (maxGpuMb <= 0) return [];
    const usedMb = Math.min(
      maxGpuMb,
      Math.max(0, Math.round((usedMemBytes / (1024 * 1024)) * 0.75))
    );
    return [
      {
        index: 0,
        name: 'Apple Silicon Metal (Unified Memory)',
        vendor: 'apple',
        vramUsedMb: usedMb,
        vramTotalMb: maxGpuMb,
        utilizationPct: null,
        temperatureC: null,
      },
    ];
  } catch {
    return [];
  }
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

  private probeGpus(totalMemBytes: number, usedMemBytes: number): GpuDeviceInfo[] {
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
    const amd = probeAmdSysfsGpus();
    if (amd.length > 0) return amd;
    return probeAppleSiliconGpu(totalMemBytes, usedMemBytes);
  }

  public sample(activePid: number | null): HostTelemetrySnapshot {
    const now = Date.now();
    const totalMem = os.totalmem();
    const freeMem = Math.min(totalMem, readLinuxAvailableMemoryBytes(os.freemem()));
    const usedMem = Math.max(0, totalMem - freeMem);

    const ramTotalGb = Number((totalMem / 1024 ** 3).toFixed(1));
    const ramUsedGb = Number((usedMem / 1024 ** 3).toFixed(1));
    const ramFreeGb = Number((freeMem / 1024 ** 3).toFixed(1));
    const ramUsedPct = totalMem > 0 ? clampPct((usedMem / totalMem) * 100) : 0;

    const currentCpu = readCpuTotals();
    const deltaIdle = Math.max(0, currentCpu.idle - this.prevCpu.idle);
    const deltaTotal = Math.max(1, currentCpu.total - this.prevCpu.total);
    this.prevCpu = currentCpu;
    const cpuPct = clampPct(((deltaTotal - deltaIdle) / deltaTotal) * 100);

    const gpus = this.probeGpus(totalMem, usedMem);
    let vramUsedPct: number | null = null;
    if (gpus.length > 0) {
      const sumUsed = gpus.reduce((acc, g) => acc + Math.max(0, g.vramUsedMb), 0);
      const sumTotal = gpus.reduce((acc, g) => acc + Math.max(0, g.vramTotalMb), 0);
      if (sumTotal > 0) {
        vramUsedPct = clampPct((sumUsed / sumTotal) * 100);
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
