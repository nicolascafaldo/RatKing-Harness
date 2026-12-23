export type ModelSourceType = 'local' | 'huggingface';
export type WrapperPrefixType = 'none' | 'numactl-interleave' | 'taskset';
export type RopeScalingMode = 'none' | 'linear' | 'yarn';
export type KvCacheType =
  | 'f32'
  | 'f16'
  | 'bf16'
  | 'q8_0'
  | 'q4_0'
  | 'q4_1'
  | 'iq4_nl'
  | 'q5_0'
  | 'q5_1';
export type LoadModeType = 'auto' | 'none' | 'mmap' | 'mlock' | 'mmap+mlock' | 'dio';
export type LazyModeType = 'on' | 'auto' | 'off';
export type FlashAttnMode = 'auto' | 'on' | 'off';
export type ComputeBackendId = 'vulkan' | 'rocm' | 'cuda' | 'sycl' | 'metal' | 'cpu';
export type ModelCapability = 'chat' | 'tools' | 'embeddings' | 'vision' | 'reasoning' | 'image';
export type ExecutionMode = 'auto' | 'live' | 'harness';
export type ProcessState = 'idle' | 'starting' | 'running' | 'stopping' | 'error';

export interface BackendToolchainInfo {
  id: ComputeBackendId;
  label: string;
  description: string;
  available: boolean;
  detectedDetails: string;
  cmakeFlags: string[];
  recommended?: boolean;
}

export interface BackendBuildState {
  status: 'idle' | 'running' | 'completed' | 'failed';
  activeBackend: ComputeBackendId | 'unknown';
  preferredBackend: ComputeBackendId | null;
  targetBackend: ComputeBackendId | null;
  llamaServerBin: string;
  llamaCppDir: string;
  detectedVersion: string | null;
  detectedGpus: string[];
  toolchains: BackendToolchainInfo[];
  startedAt: number | null;
  completedAt: number | null;
  logs: string[];
  error: string | null;
  restartRequired: boolean;
}

export interface ModelWrapperConfig {
  type: WrapperPrefixType;
  tasksetCores?: string;
}

export interface LlamaServerArgs {
  ngl: number | 'auto' | 'all';
  ctxSize: number;
  batchSize: number;
  ubatchSize: number;
  parallel: number;
  threads: number | null;
  flashAttn: boolean | FlashAttnMode;
  cacheTypeK: KvCacheType;
  cacheTypeV: KvCacheType;
  jinja: boolean;
  embeddings: boolean;
  overrideTensors: string[];
  ropeScaling: RopeScalingMode;
  ropeScale?: number | null;
  ropeFreqBase: number | null;
  ropeFreqScale: number | null;
  yarnOrigCtx: number | null;
  yarnExtFactor?: number | null;
  yarnAttnFactor?: number | null;
  yarnBetaSlow?: number | null;
  yarnBetaFast?: number | null;
  loadMode?: LoadModeType;
  lazyMode?: LazyModeType;
  fit?: 'on' | 'off';
  fitCtx?: number | null;
  fitTarget?: string;
  draftModelPath: string;
  draftMax: number | null;
  draftMin: number | null;
  draftNgl: number | null;
  /** Structured map of any additional llama.cpp flags keyed by LlamaFlagSpec.key */
  flags?: Record<string, string | number | boolean | string[]>;
  extraArgs: string[];
}

export interface ModelEntry {
  alias: string;
  description: string;
  source: ModelSourceType;
  ggufPath: string;
  hfRepo?: string;
  hfFile?: string;
  hfQuant?: string;
  sizeBytes?: number;
  architecture?: string;
  capabilities: ModelCapability[];
  keepAliveSec: number;
  wrapper: ModelWrapperConfig;
  llamaArgs: LlamaServerArgs;
}

export interface DaemonConfig {
  version: number;
  listenHost: string;
  upstreamPort: number;
  llamaServerBin: string;
  modelsDir: string;
  defaultKeepAliveSec: number;
  healthCheckTimeoutMs: number;
  healthPollIntervalMs: number;
  gracefulStopTimeoutMs: number;
  executionMode: ExecutionMode;
  ggufSecurityScan: boolean;
  models: Record<string, ModelEntry>;
}

export interface HostEnvironmentInfo {
  llamaServerFound: boolean;
  llamaServerPath: string | null;
  hfCliFound: boolean;
  hfCliPath: string | null;
  numactlFound: boolean;
  tasksetFound: boolean;
  totalMemGb: number;
  freeMemGb: number;
  cpuCount: number;
  platform: string;
  arch: string;
  hfTokenConfigured: boolean;
}

export interface RuntimeStatus {
  state: ProcessState;
  activeAlias: string | null;
  targetAlias: string | null;
  pid: number | null;
  upstreamPort: number;
  startedAt: number | null;
  readyAt: number | null;
  lastRequestCompletedAt: number | null;
  inFlightRequests: number;
  keepAliveSec: number | null;
  idleRemainingSec: number | null;
  totalSwaps: number;
  totalRequests: number;
  lastSwapDurationMs: number | null;
  effectiveMode: 'live' | 'harness';
  lastCommand: string[] | null;
  lastError: string | null;
  activeRuntimeCtxSize?: number | null;
  activeBaseModelCtxSize?: number | null;
  hostInfo: HostEnvironmentInfo;
}

export type LogLevel = 'info' | 'warn' | 'error' | 'stdout' | 'stderr' | 'lifecycle' | 'proxy';

export interface DaemonLogEntry {
  id: string;
  timestamp: number;
  level: LogLevel;
  source: string;
  message: string;
}

export interface HfModelSummary {
  id: string;
  author: string;
  name: string;
  downloads: number;
  likes: number;
  lastModified: string;
  tags: string[];
  gated: boolean;
  pipelineTag: string | null;
}

export interface HfGgufFile {
  filename: string;
  path: string;
  sizeBytes: number;
  quant: string;
  isSplit: boolean;
  splitPart: number | null;
  splitTotal: number | null;
  estimatedVramGb: number;
  downloadUrl: string;
}

export type GgufSecurityVerdict = 'clean' | 'warning' | 'blocked';
export type GgufFindingSeverity = 'info' | 'warning' | 'critical';
export type GgufInspectionRegion =
  | 'head'
  | 'metadata'
  | 'padding'
  | 'tensors'
  | 'tail'
  | 'structure';

export interface GgufSecurityFinding {
  id: string;
  region: GgufInspectionRegion;
  severity: GgufFindingSeverity;
  title: string;
  detail: string;
  offset?: number;
  length?: number;
  evidence?: string;
}

export interface GgufSecurityReport {
  filename: string;
  filePath: string;
  fileSizeBytes: number;
  scannedAt: number;
  scanDurationMs: number;
  verdict: GgufSecurityVerdict;
  magicHex: string;
  magicValid: boolean;
  ggufVersion: number | null;
  architecture: string | null;
  contextLength?: number | null;
  tensorCount: number | null;
  metadataKvCount: number | null;
  alignment: number;
  headerEndOffset: number | null;
  tensorDataStartOffset: number | null;
  expectedTensorEndOffset: number | null;
  trailingBytes: number | null;
  trailingNonZeroBytes: number | null;
  headInspectedBytes: number;
  tailInspectedBytes: number;
  headPreviewHex: string;
  tailPreviewHex: string;
  chatTemplatePresent: boolean;
  findings: GgufSecurityFinding[];
}

export type PullMethod = 'hf-flag' | 'direct-http' | 'huggingface-cli';
export type PullStatus = 'queued' | 'downloading' | 'completed' | 'failed' | 'cancelled';

export interface PullJob {
  id: string;
  repoId: string;
  filename: string;
  quant: string;
  alias: string;
  method: PullMethod;
  status: PullStatus;
  bytesDownloaded: number;
  totalBytes: number;
  speedBytesPerSec: number;
  targetPath: string;
  startedAt: number;
  completedAt: number | null;
  error: string | null;
  securityScan?: GgufSecurityReport | null;
}

export interface GpuDeviceInfo {
  index: number;
  name: string;
  vendor: 'nvidia' | 'amd' | 'apple' | 'unknown';
  vramUsedMb: number;
  vramTotalMb: number;
  utilizationPct: number | null;
  temperatureC: number | null;
}

export interface TelemetryPoint {
  timestamp: number;
  ramUsedPct: number;
  cpuPct: number;
  vramUsedPct: number | null;
}

export interface SwapHistoryEvent {
  id: string;
  timestamp: number;
  fromAlias: string | null;
  toAlias: string | null;
  reason: string;
  durationMs: number;
}

export interface HostTelemetrySnapshot {
  timestamp: number;
  ramTotalGb: number;
  ramUsedGb: number;
  ramFreeGb: number;
  ramUsedPct: number;
  cpuPct: number;
  loadAvg1m: number;
  cpuCount: number;
  gpus: GpuDeviceInfo[];
  childRssMb: number | null;
  lastTokensPerSec: number | null;
  lastPromptTokPerSec: number | null;
  history: TelemetryPoint[];
  swapHistory: SwapHistoryEvent[];
}

export interface LocalGgufFile {
  filename: string;
  relativePath: string;
  absolutePath: string;
  sizeBytes: number;
  quant: string;
  estimatedVramGb: number;
  suggestedAlias: string;
  registeredAliases: string[];
  modifiedAt: number;
  detectedArchitecture?: string | null;
  detectedCapabilities?: ModelCapability[];
  detectedMmprojPath?: string | null;
  securityScan?: GgufSecurityReport;
}

export interface LocalScanResult {
  modelsDir: string;
  resolvedDir: string;
  exists: boolean;
  files: LocalGgufFile[];
  scannedAt?: number;
  totalSizeBytes?: number;
  error?: string;
}

