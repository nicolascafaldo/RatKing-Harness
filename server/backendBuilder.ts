import { EventEmitter } from 'node:events';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  BackendBuildState,
  BackendToolchainInfo,
  ComputeBackendId,
} from '../shared/types.ts';

const ALLOWED_BACKENDS: readonly ComputeBackendId[] = [
  'vulkan',
  'rocm',
  'cuda',
  'sycl',
  'metal',
  'cpu',
];

const MAX_BUILD_LOGS = 400;

function commandExists(cmd: string): string | null {
  try {
    const finder = process.platform === 'win32' ? 'where' : 'which';
    const res = spawnSync(finder, [cmd], { encoding: 'utf8', timeout: 2500 });
    if (res.status === 0 && res.stdout.trim()) {
      return res.stdout.trim().split(/\r?\n/)[0].trim();
    }
  } catch {
    // ignore
  }
  return null;
}

function runQuickCmd(cmd: string, args: string[], timeout = 3000): string | null {
  try {
    const res = spawnSync(cmd, args, { encoding: 'utf8', timeout });
    const out = `${res.stdout || ''}\n${res.stderr || ''}`.trim();
    if (res.status === 0 && out) return out;
    if (out) return out;
  } catch {
    // ignore
  }
  return null;
}

function detectGpus(): string[] {
  const gpus: string[] = [];

  // NVIDIA
  const nv = runQuickCmd('nvidia-smi', ['--query-gpu=name', '--format=csv,noheader'], 2500);
  if (nv) {
    for (const line of nv.split(/\r?\n/)) {
      const cleaned = line.trim();
      if (cleaned && !cleaned.toLowerCase().includes('failed')) gpus.push(cleaned);
    }
  }

  // Vulkan / AMD / Intel via lspci or vulkaninfo
  if (process.platform === 'linux') {
    const lspci = runQuickCmd('lspci', [], 2500);
    if (lspci) {
      for (const line of lspci.split(/\r?\n/)) {
        if (/VGA compatible controller|3D controller|Display controller/i.test(line)) {
          const idx = line.indexOf(': ');
          const name = idx >= 0 ? line.slice(idx + 2).trim() : line.trim();
          if (name && !gpus.some((g) => g.toLowerCase().includes(name.toLowerCase().slice(0, 18)))) {
            gpus.push(name);
          }
        }
      }
    }
  } else if (process.platform === 'darwin') {
    gpus.push(process.arch === 'arm64' ? 'Apple Silicon GPU (Metal)' : 'macOS GPU (Metal)');
  }

  return gpus;
}

function detectCompiledBackend(llamaBin: string): {
  backend: ComputeBackendId | 'unknown';
  version: string | null;
} {
  let version: string | null = null;
  let combined = '';

  const verOut = runQuickCmd(llamaBin, ['--version'], 3000);
  if (verOut) {
    version = verOut.split(/\r?\n/)[0]?.trim() || null;
    combined += `\n${verOut}`;
  }

  const devOut = runQuickCmd(llamaBin, ['--list-devices'], 3000);
  if (devOut) {
    combined += `\n${devOut}`;
  }

  // Inspect shared library links when llama-server is an absolute path or found in PATH
  const resolvedBin = path.isAbsolute(llamaBin) ? llamaBin : commandExists(llamaBin);
  if (resolvedBin && fs.existsSync(resolvedBin)) {
    const lddOut =
      process.platform === 'darwin'
        ? runQuickCmd('otool', ['-L', resolvedBin], 2500)
        : process.platform === 'linux'
          ? runQuickCmd('ldd', [resolvedBin], 2500)
          : null;
    if (lddOut) combined += `\n${lddOut}`;
  }

  const lower = combined.toLowerCase();
  if (lower.includes('libggml-vulkan') || lower.includes('vulkan0') || lower.includes('libvulkan')) {
    return { backend: 'vulkan', version };
  }
  if (lower.includes('libggml-hip') || lower.includes('rocm') || lower.includes('libamdhip')) {
    return { backend: 'rocm', version };
  }
  if (lower.includes('libggml-cuda') || lower.includes('cuda0') || lower.includes('libcudart')) {
    return { backend: 'cuda', version };
  }
  if (lower.includes('libggml-sycl') || lower.includes('sycl0') || lower.includes('libsycl')) {
    return { backend: 'sycl', version };
  }
  if (lower.includes('metal') && process.platform === 'darwin') {
    return { backend: 'metal', version };
  }
  if (verOut) {
    return { backend: 'cpu', version };
  }
  return { backend: 'unknown', version };
}

function buildToolchainCatalog(gpus: string[]): BackendToolchainInfo[] {
  const cmakeBin = commandExists('cmake');
  const gitBin = commandExists('git');
  const baseMissing = !cmakeBin
    ? 'cmake not found'
    : !gitBin
      ? 'git not found'
      : null;

  const hasVulkan = Boolean(
    commandExists('glslc') ||
      commandExists('vulkaninfo') ||
      fs.existsSync('/usr/include/vulkan/vulkan.h') ||
      fs.existsSync('/usr/lib64/libvulkan.so') ||
      fs.existsSync('/usr/lib/x86_64-linux-gnu/libvulkan.so')
  );
  const hasRocm = Boolean(
    commandExists('hipcc') ||
      commandExists('rocminfo') ||
      fs.existsSync('/opt/rocm/bin/hipcc')
  );
  const hasCuda = Boolean(
    commandExists('nvcc') ||
      fs.existsSync('/usr/local/cuda/bin/nvcc')
  );
  const hasSycl = Boolean(
    commandExists('icpx') ||
      commandExists('sycl-ls') ||
      fs.existsSync('/opt/intel/oneapi/compiler/latest/bin/icpx')
  );
  const hasMetal = process.platform === 'darwin';

  const gpuJoined = gpus.join(' ').toLowerCase();
  const hasAmdGpu = gpuJoined.includes('amd') || gpuJoined.includes('radeon') || gpuJoined.includes('strix');
  const hasNvidiaGpu = gpuJoined.includes('nvidia') || gpuJoined.includes('geforce') || gpuJoined.includes('rtx');
  const hasIntelGpu = gpuJoined.includes('intel') || gpuJoined.includes('arc');

  return [
    {
      id: 'vulkan',
      label: 'Vulkan (Universal GPU)',
      description: 'Cross-vendor GPU compute backend for AMD Radeon, Intel Arc, and NVIDIA with minimal driver friction.',
      available: !baseMissing && hasVulkan,
      detectedDetails: baseMissing
        ? `Requires ${baseMissing}`
        : hasVulkan
          ? 'Vulkan headers / shader compiler detected'
          : 'Install vulkan-headers, vulkan-loader-devel, and glslc (shaderc)',
      cmakeFlags: ['-DGGML_VULKAN=ON'],
      recommended: hasAmdGpu || hasIntelGpu,
    },
    {
      id: 'rocm',
      label: 'ROCm / HIP (AMD)',
      description: 'Native AMD ROCm HIP kernels with rocBLAS/hipBLAS for Radeon GPUs and Ryzen AI APUs.',
      available: !baseMissing && hasRocm,
      detectedDetails: baseMissing
        ? `Requires ${baseMissing}`
        : hasRocm
          ? 'ROCm / hipcc toolchain detected'
          : 'Install ROCm (hipcc, rocm-hip-devel, rocblas-devel)',
      cmakeFlags: ['-DGGML_HIP=ON'],
      recommended: hasAmdGpu && hasRocm,
    },
    {
      id: 'cuda',
      label: 'CUDA (NVIDIA)',
      description: 'Native NVIDIA CUDA + cuBLAS kernels for GeForce RTX and datacenter GPUs.',
      available: !baseMissing && hasCuda,
      detectedDetails: baseMissing
        ? `Requires ${baseMissing}`
        : hasCuda
          ? 'NVIDIA nvcc toolkit detected'
          : 'Install NVIDIA CUDA Toolkit (nvcc)',
      cmakeFlags: ['-DGGML_CUDA=ON'],
      recommended: hasNvidiaGpu,
    },
    {
      id: 'sycl',
      label: 'SYCL / oneAPI (Intel)',
      description: 'Intel oneAPI SYCL backend for Intel Arc discrete GPUs and integrated Xe/Core Ultra graphics.',
      available: !baseMissing && hasSycl,
      detectedDetails: baseMissing
        ? `Requires ${baseMissing}`
        : hasSycl
          ? 'Intel oneAPI icpx / SYCL detected'
          : 'Install Intel oneAPI Base Toolkit (icpx, MKL, SYCL)',
      cmakeFlags: ['-DGGML_SYCL=ON', '-DCMAKE_C_COMPILER=icx', '-DCMAKE_CXX_COMPILER=icpx'],
      recommended: hasIntelGpu && hasSycl,
    },
    {
      id: 'metal',
      label: 'Metal (Apple Silicon)',
      description: 'Native macOS Apple Silicon unified memory Metal acceleration.',
      available: !baseMissing && hasMetal,
      detectedDetails: baseMissing
        ? `Requires ${baseMissing}`
        : hasMetal
          ? 'macOS Metal framework available'
          : 'macOS only',
      cmakeFlags: ['-DGGML_METAL=ON'],
      recommended: hasMetal,
    },
    {
      id: 'cpu',
      label: 'CPU Only (AVX / NEON)',
      description: 'Portable CPU-only build with native SIMD instructions and zero GPU driver dependencies.',
      available: !baseMissing,
      detectedDetails: baseMissing
        ? `Requires ${baseMissing}`
        : `Ready (${os.cpus().length} logical threads)`,
      cmakeFlags: ['-DGGML_VULKAN=OFF', '-DGGML_CUDA=OFF', '-DGGML_HIP=OFF', '-DGGML_SYCL=OFF'],
    },
  ];
}

export function isValidComputeBackend(value: unknown): value is ComputeBackendId {
  return typeof value === 'string' && (ALLOWED_BACKENDS as readonly string[]).includes(value);
}

export class BackendBuilder extends EventEmitter {
  private state: BackendBuildState;
  private activeChild: ReturnType<typeof spawn> | null = null;

  constructor(initialLlamaBin: string, preferredBackend?: ComputeBackendId) {
    super();
    const llamaCppDir = this.resolveLlamaCppDir(initialLlamaBin);
    const gpus = detectGpus();
    const detected = detectCompiledBackend(initialLlamaBin);
    this.state = {
      status: 'idle',
      activeBackend: detected.backend,
      preferredBackend: preferredBackend || null,
      targetBackend: null,
      llamaServerBin: initialLlamaBin,
      llamaCppDir,
      detectedVersion: detected.version,
      detectedGpus: gpus,
      toolchains: buildToolchainCatalog(gpus),
      startedAt: null,
      completedAt: null,
      logs: [],
      error: null,
      restartRequired: false,
    };
  }

  private resolveLlamaCppDir(llamaBin: string): string {
    const envDir = process.env.LLAMA_CPP_DIR?.trim();
    if (envDir) {
      return envDir.startsWith('~/') ? path.join(os.homedir(), envDir.slice(2)) : path.resolve(envDir);
    }
    // Check if llamaBin lives inside <repo>/build/bin/llama-server
    if (path.isAbsolute(llamaBin)) {
      const candidate = path.resolve(path.dirname(llamaBin), '..', '..');
      if (fs.existsSync(path.join(candidate, 'CMakeLists.txt'))) {
        return candidate;
      }
    }
    const homeCandidate = path.join(os.homedir(), '.llamero', 'llama.cpp');
    return homeCandidate;
  }

  public getState(): BackendBuildState {
    return {
      ...this.state,
      logs: [...this.state.logs],
      detectedGpus: [...this.state.detectedGpus],
      toolchains: this.state.toolchains.map((t) => ({ ...t, cmakeFlags: [...t.cmakeFlags] })),
    };
  }

  public refresh(llamaBin: string, preferredBackend?: ComputeBackendId): BackendBuildState {
    const gpus = detectGpus();
    const detected = detectCompiledBackend(llamaBin);
    this.state.llamaServerBin = llamaBin;
    this.state.llamaCppDir = this.resolveLlamaCppDir(llamaBin);
    this.state.preferredBackend = preferredBackend || this.state.preferredBackend;
    this.state.activeBackend = detected.backend;
    this.state.detectedVersion = detected.version;
    this.state.detectedGpus = gpus;
    this.state.toolchains = buildToolchainCatalog(gpus);
    this.emit('update', this.getState());
    return this.getState();
  }

  private appendLog(line: string): void {
    const cleaned = line.replace(/\r/g, '').trimEnd();
    if (!cleaned) return;
    this.state.logs = [...this.state.logs, cleaned].slice(-MAX_BUILD_LOGS);
    this.emit('update', this.getState());
  }

  private runStep(
    cmd: string,
    args: string[],
    cwd: string,
    envOverride?: NodeJS.ProcessEnv
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      this.appendLog(`$ ${cmd} ${args.join(' ')}`);
      const child = spawn(cmd, args, {
        cwd,
        env: { ...process.env, ...envOverride },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      this.activeChild = child;

      const handleChunk = (chunk: Buffer) => {
        const lines = chunk.toString('utf8').split(/\r?\n/);
        for (const line of lines) {
          if (line.trim()) this.appendLog(line);
        }
      };

      child.stdout?.on('data', handleChunk);
      child.stderr?.on('data', handleChunk);
      child.on('error', (err) => {
        this.activeChild = null;
        reject(new Error(`Failed to execute ${cmd}: ${err.message}`));
      });
      child.on('close', (code) => {
        this.activeChild = null;
        if (code === 0) {
          resolve();
        } else {
          reject(new Error(`${cmd} exited with status ${code ?? 'unknown'}.`));
        }
      });
    });
  }

  public async rebuildBackend(params: {
    targetBackend: ComputeBackendId;
    currentLlamaBin: string;
    customSourceDir?: string;
    onBeforeBuildUnload?: () => Promise<void>;
    onBuildSucceeded?: (newBinaryPath: string, backend: ComputeBackendId) => Promise<void> | void;
  }): Promise<BackendBuildState> {
    if (!isValidComputeBackend(params.targetBackend)) {
      throw new Error(`Unsupported compute backend "${String(params.targetBackend)}".`);
    }
    if (this.state.status === 'running') {
      throw new Error('A backend build is already in progress.');
    }

    const gpus = detectGpus();
    const toolchains = buildToolchainCatalog(gpus);
    const chosen = toolchains.find((t) => t.id === params.targetBackend);
    if (!chosen) {
      throw new Error(`Toolchain descriptor missing for ${params.targetBackend}.`);
    }

    const sourceDir = params.customSourceDir?.trim()
      ? params.customSourceDir.trim().startsWith('~/')
        ? path.join(os.homedir(), params.customSourceDir.trim().slice(2))
        : path.resolve(params.customSourceDir.trim())
      : this.resolveLlamaCppDir(params.currentLlamaBin);

    const buildDir = path.join(sourceDir, `build-${params.targetBackend}`);
    const binName = process.platform === 'win32' ? 'llama-server.exe' : 'llama-server';

    this.state = {
      ...this.state,
      status: 'running',
      targetBackend: params.targetBackend,
      llamaCppDir: sourceDir,
      detectedGpus: gpus,
      toolchains,
      startedAt: Date.now(),
      completedAt: null,
      logs: [`[llamero] Preparing ${chosen.label} rebuild...`],
      error: null,
      restartRequired: false,
    };
    this.emit('update', this.getState());

    try {
      const cmakeBin = commandExists('cmake');
      if (!cmakeBin) {
        throw new Error('cmake is not installed in PATH. Install cmake and a C++ compiler first.');
      }

      if (params.onBeforeBuildUnload) {
        this.appendLog('[llamero] Unloading any active model before rebuilding backend...');
        await params.onBeforeBuildUnload();
      }

      // Ensure llama.cpp source tree exists
      if (!fs.existsSync(path.join(sourceDir, 'CMakeLists.txt'))) {
        const gitBin = commandExists('git');
        if (!gitBin) {
          throw new Error(
            `llama.cpp source not found at ${sourceDir} and git is not installed to clone it.`
          );
        }
        fs.mkdirSync(path.dirname(sourceDir), { recursive: true });
        this.appendLog(`[llamero] Cloning ggml-org/llama.cpp into ${sourceDir}...`);
        await this.runStep(
          gitBin,
          ['clone', '--depth', '1', 'https://github.com/ggml-org/llama.cpp.git', sourceDir],
          path.dirname(sourceDir)
        );
      } else {
        this.appendLog(`[llamero] Using existing llama.cpp source at ${sourceDir}`);
      }

      const useNinja = Boolean(commandExists('ninja'));
      const configureArgs = [
        '-S',
        sourceDir,
        '-B',
        buildDir,
        '-DCMAKE_BUILD_TYPE=Release',
        '-DLLAMA_BUILD_TESTS=OFF',
        '-DLLAMA_BUILD_EXAMPLES=OFF',
        '-DLLAMA_BUILD_SERVER=ON',
        ...chosen.cmakeFlags,
      ];
      if (useNinja) {
        configureArgs.push('-G', 'Ninja');
      }

      const envOverride: NodeJS.ProcessEnv = {};
      if (params.targetBackend === 'rocm') {
        const hipcc = commandExists('hipcc') || '/opt/rocm/bin/hipcc';
        if (fs.existsSync(hipcc)) {
          envOverride.HIPCXX = hipcc;
        }
      }

      this.appendLog(`[llamero] Configuring CMake for ${params.targetBackend.toUpperCase()}...`);
      await this.runStep(cmakeBin, configureArgs, sourceDir, envOverride);

      const parallelJobs = String(Math.max(1, Math.min(os.cpus().length, 32)));
      this.appendLog(`[llamero] Building llama-server with ${parallelJobs} parallel jobs...`);
      await this.runStep(
        cmakeBin,
        ['--build', buildDir, '--config', 'Release', '--target', 'llama-server', '-j', parallelJobs],
        sourceDir,
        envOverride
      );

      // Locate built llama-server executable
      const candidates = [
        path.join(buildDir, 'bin', binName),
        path.join(buildDir, 'bin', 'Release', binName),
        path.join(buildDir, binName),
      ];
      const builtBin = candidates.find((p) => fs.existsSync(p));
      if (!builtBin) {
        throw new Error(`Build finished, but ${binName} was not found inside ${buildDir}.`);
      }

      this.appendLog(`[llamero] Built llama-server at: ${builtBin}`);
      if (params.onBuildSucceeded) {
        await params.onBuildSucceeded(builtBin, params.targetBackend);
      }

      const detected = detectCompiledBackend(builtBin);
      this.state = {
        ...this.state,
        status: 'completed',
        activeBackend: detected.backend !== 'unknown' ? detected.backend : params.targetBackend,
        preferredBackend: params.targetBackend,
        llamaServerBin: builtBin,
        detectedVersion: detected.version,
        completedAt: Date.now(),
        error: null,
        restartRequired: true,
      };
      this.appendLog(
        `[llamero] Backend switched to ${params.targetBackend.toUpperCase()}. Click "Restart Application" to restart cleanly on the new backend.`
      );
      this.emit('update', this.getState());
      return this.getState();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Backend build failed.';
      this.state = {
        ...this.state,
        status: 'failed',
        completedAt: Date.now(),
        error: msg,
      };
      this.appendLog(`[llamero:error] ${msg}`);
      this.emit('update', this.getState());
      return this.getState();
    }
  }

  public cancelBuild(): void {
    if (this.activeChild && !this.activeChild.killed) {
      this.activeChild.kill('SIGTERM');
      this.activeChild = null;
      this.state.status = 'failed';
      this.state.error = 'Backend build cancelled by user.';
      this.state.completedAt = Date.now();
      this.appendLog('[llamero] Backend build cancelled by user.');
      this.emit('update', this.getState());
    }
  }
}
