export type LlamaFlagCategory =
  | 'model'
  | 'hardware'
  | 'context'
  | 'sampling'
  | 'prompting'
  | 'speculative'
  | 'server'
  | 'logging';

export type LlamaFlagValueType = 'boolean' | 'string' | 'number' | 'select' | 'repeatable';

export interface LlamaFlagSpec {
  /** Stable camelCase or flag key stored in LlamaServerArgs.flags */
  key: string;
  /** Primary CLI flag emitted when building argv */
  flag: string;
  /** All recognized short and long CLI aliases */
  aliases: string[];
  /** Optional negative CLI flag (e.g. --no-jinja, --no-repack, --no-kv-offload) */
  negativeFlag?: string;
  category: LlamaFlagCategory;
  label: string;
  description: string;
  valueType: LlamaFlagValueType;
  options?: string[];
  placeholder?: string;
  defaultValue?: string | number | boolean;
  /** True when the flag is primarily a one-shot CLI diagnostic or managed by proxy */
  cliInfoOnly?: boolean;
  /** True when the proxy manages --host/--port unless explicitly overridden */
  proxyManaged?: boolean;
}

export const LLAMA_FLAG_CATEGORIES: { id: LlamaFlagCategory; label: string; description: string }[] = [
  {
    id: 'model',
    label: 'Model',
    description: 'Weight loading, lazy loading, LoRA adapters, control vectors, and multimodal projectors.',
  },
  {
    id: 'hardware',
    label: 'Hardware & MoE',
    description: 'Auto-fit, multi-GPU splits, MoE CPU offload, tensor overrides, CPU threads, affinity, and NUMA.',
  },
  {
    id: 'context',
    label: 'Context & RoPE',
    description: 'KV cache offload, cache reuse, sliding window attention, and RoPE / YaRN scaling.',
  },
  {
    id: 'sampling',
    label: 'Sampling',
    description: 'Token limits, seeds, temperature, Top-K/P, Min-P, DRY, XTC, Mirostat, logit bias, and sampler chain.',
  },
  {
    id: 'prompting',
    label: 'Chat & Grammar',
    description: 'Chat templates, reasoning format, BNF grammars, JSON schemas, prompts, and stop strings.',
  },
  {
    id: 'speculative',
    label: 'Speculative',
    description: 'Draft model path or HF repo, speculative decoding type, draft token bounds, and draft GPU layers.',
  },
  {
    id: 'server',
    label: 'Server',
    description: 'API keys, TLS certs, CORS, timeouts, metrics, slots, reranking, and Web UI.',
  },
  {
    id: 'logging',
    label: 'Logging',
    description: 'Verbosity, log files, ANSI colors, timestamps, and performance timings.',
  },
];

export const KV_CACHE_TYPES = [
  'f32',
  'f16',
  'bf16',
  'q8_0',
  'q4_0',
  'q4_1',
  'iq4_nl',
  'q5_0',
  'q5_1',
] as const;

export const LOAD_MODES = ['auto', 'none', 'mmap', 'mlock', 'mmap+mlock', 'dio'] as const;
export const LAZY_MODES = ['on', 'auto', 'off'] as const;
export const SPLIT_MODES = ['none', 'layer', 'row', 'tensor'] as const;
export const NUMA_MODES = ['distribute', 'isolate', 'numactl'] as const;
export const SPEC_TYPES = ['none', 'draft-simple', 'draft-mtp', 'draft-eagle3'] as const;

/**
 * Complete llama.cpp / llama-server CLI flag catalog across all 8 categories.
 */
export const LLAMA_CPP_FLAG_CATALOG: LlamaFlagSpec[] = [
  // =========================================================================
  // 1. Model Loading & Selection
  // =========================================================================
  {
    key: 'model',
    flag: '-m',
    aliases: ['-m', '--model'],
    category: 'model',
    label: 'Local GGUF Model (-m)',
    description: 'Path to a local GGUF model file.',
    valueType: 'string',
    placeholder: './models/model-Q4_K_M.gguf',
  },
  {
    key: 'hfRepo',
    flag: '-hf',
    aliases: ['-hf', '--hf-repo', '-hfr'],
    category: 'model',
    label: 'Hugging Face Repo (-hf)',
    description: 'Download and load a GGUF model from Hugging Face (USER/REPO[:QUANT]).',
    valueType: 'string',
    placeholder: 'unsloth/Qwen3-30B-A3B-GGUF:Q4_K_M',
  },
  {
    key: 'hfFile',
    flag: '--hf-file',
    aliases: ['-hff', '--hf-file'],
    category: 'model',
    label: 'Hugging Face File (-hff)',
    description: 'Specific file to download from the Hugging Face repo.',
    valueType: 'string',
    placeholder: 'model-Q4_K_M.gguf',
  },
  {
    key: 'hfToken',
    flag: '--hf-token',
    aliases: ['-hft', '--hf-token'],
    category: 'model',
    label: 'Hugging Face Token (-hft)',
    description: 'Hugging Face access token for gated repositories.',
    valueType: 'string',
    placeholder: 'hf_...',
  },
  {
    key: 'modelUrl',
    flag: '--model-url',
    aliases: ['-mu', '--model-url'],
    category: 'model',
    label: 'Model Direct URL (-mu)',
    description: 'Direct URL to download a GGUF model file.',
    valueType: 'string',
    placeholder: 'https://example.com/model.gguf',
  },
  {
    key: 'loadMode',
    flag: '--load-mode',
    aliases: ['-lm', '--load-mode'],
    category: 'model',
    label: 'Weight Load Mode (-lm)',
    description: 'How weights are loaded: auto, none, mmap, mlock, mmap+mlock, dio.',
    valueType: 'select',
    options: [...LOAD_MODES],
    defaultValue: 'auto',
  },
  {
    key: 'lazyMode',
    flag: '--lazy-mode',
    aliases: ['-lzm', '--lazy-mode'],
    category: 'model',
    label: 'Lazy Tensor Loading (-lzm)',
    description: 'Read large tensors from disk on demand: on, auto, off (requires mmap).',
    valueType: 'select',
    options: [...LAZY_MODES],
    defaultValue: 'auto',
  },
  {
    key: 'lora',
    flag: '--lora',
    aliases: ['--lora'],
    category: 'model',
    label: 'LoRA Adapter (--lora)',
    description: 'Apply a LoRA adapter GGUF file to the model.',
    valueType: 'repeatable',
    placeholder: './loras/adapter.gguf',
  },
  {
    key: 'loraScaled',
    flag: '--lora-scaled',
    aliases: ['--lora-scaled'],
    category: 'model',
    label: 'Scaled LoRA (--lora-scaled)',
    description: 'Apply a LoRA adapter with a custom scaling factor (FNAME SCALE).',
    valueType: 'string',
    placeholder: './loras/adapter.gguf 0.8',
  },
  {
    key: 'controlVector',
    flag: '--control-vector',
    aliases: ['--control-vector'],
    category: 'model',
    label: 'Control Vector (--control-vector)',
    description: 'Add a control vector file to steer generation.',
    valueType: 'repeatable',
    placeholder: './vectors/style.gguf',
  },
  {
    key: 'mmproj',
    flag: '--mmproj',
    aliases: ['--mmproj'],
    category: 'model',
    label: 'Multimodal Projector (--mmproj)',
    description: 'Path to a multimodal projector file (for vision/audio models).',
    valueType: 'string',
    placeholder: './models/mmproj-model-f16.gguf',
  },
  {
    key: 'noMmproj',
    flag: '--no-mmproj',
    aliases: ['--no-mmproj'],
    category: 'model',
    label: 'Disable Multimodal Projector (--no-mmproj)',
    description: 'Explicitly disable multimodal projector auto-loading (recommended for text-only GGUFs and multi-agent swarms).',
    valueType: 'boolean',
  },
  {
    key: 'offline',
    flag: '--offline',
    aliases: ['--offline'],
    category: 'model',
    label: 'Offline Mode (--offline)',
    description: 'Disable network access and use cached models only.',
    valueType: 'boolean',
  },

  // =========================================================================
  // 2. Hardware, GPU Offload & Memory
  // =========================================================================
  {
    key: 'ngl',
    flag: '-ngl',
    aliases: ['-ngl', '--gpu-layers', '--n-gpu-layers'],
    category: 'hardware',
    label: 'GPU Layers (-ngl)',
    description: 'Layers to offload to GPU (auto, all, or integer).',
    valueType: 'string',
    placeholder: 'auto, all, or 99',
  },
  {
    key: 'fit',
    flag: '--fit',
    aliases: ['-fit', '--fit'],
    category: 'hardware',
    label: 'Auto VRAM Fit (-fit)',
    description: 'Automatically adjust unset arguments so the model fits in device memory (default: on).',
    valueType: 'select',
    options: ['on', 'off'],
    defaultValue: 'on',
  },
  {
    key: 'fitCtx',
    flag: '--fit-ctx',
    aliases: ['-fitc', '--fit-ctx'],
    category: 'hardware',
    label: 'Min Fit Context (-fitc)',
    description: 'Minimum context size --fit is allowed to select (default: 4096).',
    valueType: 'number',
    placeholder: '4096',
    defaultValue: 4096,
  },
  {
    key: 'fitTarget',
    flag: '--fit-target',
    aliases: ['-fitt', '--fit-target'],
    category: 'hardware',
    label: 'Fit Free VRAM Margin (-fitt)',
    description: 'Free VRAM margin in MiB per device reserved by --fit (default: 1024).',
    valueType: 'string',
    placeholder: '1024',
    defaultValue: '1024',
  },
  {
    key: 'splitMode',
    flag: '--split-mode',
    aliases: ['-sm', '--split-mode'],
    category: 'hardware',
    label: 'Multi-GPU Split Mode (-sm)',
    description: 'Multi-GPU split strategy: none, layer, row, tensor (default: layer).',
    valueType: 'select',
    options: [...SPLIT_MODES],
    defaultValue: 'layer',
  },
  {
    key: 'tensorSplit',
    flag: '--tensor-split',
    aliases: ['-ts', '--tensor-split'],
    category: 'hardware',
    label: 'Tensor Split (-ts)',
    description: 'Fraction of the model assigned to each GPU (comma-separated, e.g. 24,24).',
    valueType: 'string',
    placeholder: '24,24',
  },
  {
    key: 'device',
    flag: '--device',
    aliases: ['-dev', '--device'],
    category: 'hardware',
    label: 'Target Devices (-dev)',
    description: 'Specific compute devices to use for offloading (e.g. Vulkan0,Vulkan1 or CUDA0).',
    valueType: 'string',
    placeholder: 'Vulkan0',
  },
  {
    key: 'overrideTensor',
    flag: '--override-tensor',
    aliases: ['-ot', '--override-tensor'],
    category: 'hardware',
    label: 'Override Tensor (-ot)',
    description: 'Override buffer placement for specific tensors (PATTERN=BUF).',
    valueType: 'repeatable',
    placeholder: '.ffn_.*_exps.=CPU',
  },
  {
    key: 'cpuMoe',
    flag: '--cpu-moe',
    aliases: ['-cmoe', '--cpu-moe'],
    category: 'hardware',
    label: 'All MoE Experts on CPU (-cmoe)',
    description: 'Keep all Mixture-of-Experts (MoE) weights in CPU RAM.',
    valueType: 'boolean',
  },
  {
    key: 'nCpuMoe',
    flag: '--n-cpu-moe',
    aliases: ['-ncmoe', '--n-cpu-moe'],
    category: 'hardware',
    label: 'First N MoE Layers on CPU (-ncmoe)',
    description: 'Keep MoE weights of the first N layers in CPU RAM.',
    valueType: 'number',
    placeholder: '24',
  },
  {
    key: 'nCpuFfn',
    flag: '--n-cpu-ffn',
    aliases: ['-ncffn', '--n-cpu-ffn'],
    category: 'hardware',
    label: 'First N FFN Layers on CPU (-ncffn)',
    description: 'Keep dense FFN weights of the first N layers in CPU RAM.',
    valueType: 'number',
    placeholder: '12',
  },
  {
    key: 'moeCacheMib',
    flag: '--moe-cache-mib',
    aliases: ['--moe-cache-mib'],
    category: 'hardware',
    label: 'MoE Expert GPU Cache (--moe-cache-mib)',
    description: 'GPU cache size in MiB for CPU-offloaded MoE experts.',
    valueType: 'number',
    placeholder: '2048',
  },
  {
    key: 'threads',
    flag: '-t',
    aliases: ['-t', '--threads'],
    category: 'hardware',
    label: 'Generation Threads (-t)',
    description: 'CPU threads used during generation (-1 = auto).',
    valueType: 'number',
    placeholder: '-1',
  },
  {
    key: 'threadsBatch',
    flag: '-tb',
    aliases: ['-tb', '--threads-batch'],
    category: 'hardware',
    label: 'Batch Threads (-tb)',
    description: 'CPU threads used during prompt/batch processing.',
    valueType: 'number',
    placeholder: '16',
  },
  {
    key: 'cpuMask',
    flag: '--cpu-mask',
    aliases: ['-C', '--cpu-mask'],
    category: 'hardware',
    label: 'CPU Mask (-C)',
    description: 'CPU affinity hex mask for generation.',
    valueType: 'string',
    placeholder: '0xFFFF',
  },
  {
    key: 'cpuRange',
    flag: '--cpu-range',
    aliases: ['-Cr', '--cpu-range'],
    category: 'hardware',
    label: 'CPU Core Range (-Cr)',
    description: 'CPU core range (LO-HI) for generation.',
    valueType: 'string',
    placeholder: '0-15',
  },
  {
    key: 'cpuMaskBatch',
    flag: '--cpu-mask-batch',
    aliases: ['-Cb', '--cpu-mask-batch'],
    category: 'hardware',
    label: 'Batch CPU Mask (-Cb)',
    description: 'CPU affinity hex mask for batch processing.',
    valueType: 'string',
    placeholder: '0xFFFF',
  },
  {
    key: 'cpuRangeBatch',
    flag: '--cpu-range-batch',
    aliases: ['-Crb', '--cpu-range-batch'],
    category: 'hardware',
    label: 'Batch CPU Core Range (-Crb)',
    description: 'CPU core range (LO-HI) for batch processing.',
    valueType: 'string',
    placeholder: '0-15',
  },
  {
    key: 'cpuStrict',
    flag: '--cpu-strict',
    aliases: ['--cpu-strict'],
    category: 'hardware',
    label: 'CPU Strict Placement (--cpu-strict)',
    description: 'Enforce strict CPU core placement for generation: 0 or 1 (default: 0).',
    valueType: 'select',
    options: ['0', '1'],
    defaultValue: '0',
  },
  {
    key: 'cpuStrictBatch',
    flag: '--cpu-strict-batch',
    aliases: ['--cpu-strict-batch'],
    category: 'hardware',
    label: 'Batch CPU Strict (--cpu-strict-batch)',
    description: 'Enforce strict CPU core placement for batch processing: 0 or 1 (default: 0).',
    valueType: 'select',
    options: ['0', '1'],
    defaultValue: '0',
  },
  {
    key: 'prio',
    flag: '--prio',
    aliases: ['--prio'],
    category: 'hardware',
    label: 'Thread Priority (--prio)',
    description: 'Thread priority: -1 (low), 0 (normal), 1 (medium), 2 (high), 3 (realtime) (default: 0).',
    valueType: 'select',
    options: ['-1', '0', '1', '2', '3'],
    defaultValue: '0',
  },
  {
    key: 'prioBatch',
    flag: '--prio-batch',
    aliases: ['--prio-batch'],
    category: 'hardware',
    label: 'Batch Thread Priority (--prio-batch)',
    description: 'Batch thread priority: -1 (low), 0 (normal), 1 (medium), 2 (high), 3 (realtime) (default: 0).',
    valueType: 'select',
    options: ['-1', '0', '1', '2', '3'],
    defaultValue: '0',
  },
  {
    key: 'poll',
    flag: '--poll',
    aliases: ['--poll'],
    category: 'hardware',
    label: 'Polling Level (--poll)',
    description: 'Polling level (0..100) for waiting on work (0 = no polling, default: 50).',
    valueType: 'number',
    placeholder: '50',
    defaultValue: 50,
  },
  {
    key: 'pollBatch',
    flag: '--poll-batch',
    aliases: ['--poll-batch'],
    category: 'hardware',
    label: 'Batch Polling Level (--poll-batch)',
    description: 'Batch polling level (0..100) for waiting on work (default: 50).',
    valueType: 'number',
    placeholder: '50',
    defaultValue: 50,
  },
  {
    key: 'numa',
    flag: '--numa',
    aliases: ['--numa'],
    category: 'hardware',
    label: 'NUMA Optimization (--numa)',
    description: 'NUMA optimization strategy: distribute, isolate, numactl.',
    valueType: 'select',
    options: [...NUMA_MODES],
  },
  {
    key: 'repack',
    flag: '--repack',
    aliases: ['--repack', '-nr', '--no-repack'],
    negativeFlag: '--no-repack',
    category: 'hardware',
    label: 'Weight Repacking (--repack)',
    description: 'Enable or disable CPU weight repacking.',
    valueType: 'select',
    options: ['on', 'off'],
  },
  {
    key: 'noHost',
    flag: '--no-host',
    aliases: ['--no-host'],
    category: 'hardware',
    label: 'Bypass Host Buffer (--no-host)',
    description: 'Bypass host memory buffer for tensor transfers.',
    valueType: 'boolean',
  },

  // =========================================================================
  // 3. Context, Batching, KV Cache & RoPE
  // =========================================================================
  {
    key: 'ctxSize',
    flag: '-c',
    aliases: ['-c', '--ctx-size'],
    category: 'context',
    label: 'Context Size (-c)',
    description: 'Context window size in tokens (0 = load from model).',
    valueType: 'number',
    placeholder: '32768',
  },
  {
    key: 'batchSize',
    flag: '-b',
    aliases: ['-b', '--batch-size'],
    category: 'context',
    label: 'Logical Batch Size (-b)',
    description: 'Logical maximum batch size (default: 2048).',
    valueType: 'number',
    placeholder: '2048',
  },
  {
    key: 'ubatchSize',
    flag: '-ub',
    aliases: ['-ub', '--ubatch-size'],
    category: 'context',
    label: 'Physical Micro-Batch (-ub)',
    description: 'Physical maximum micro-batch size (default: 512).',
    valueType: 'number',
    placeholder: '512',
  },
  {
    key: 'flashAttn',
    flag: '-fa',
    aliases: ['-fa', '--flash-attn'],
    category: 'context',
    label: 'Flash Attention (-fa)',
    description: 'Enable or disable Flash Attention: on, off, auto (default: auto).',
    valueType: 'select',
    options: ['auto', 'on', 'off'],
    defaultValue: 'auto',
  },
  {
    key: 'cacheTypeK',
    flag: '-ctk',
    aliases: ['-ctk', '--cache-type-k'],
    category: 'context',
    label: 'KV Cache Key Type (-ctk)',
    description: 'KV cache data type for Keys.',
    valueType: 'select',
    options: [...KV_CACHE_TYPES],
  },
  {
    key: 'cacheTypeV',
    flag: '-ctv',
    aliases: ['-ctv', '--cache-type-v'],
    category: 'context',
    label: 'KV Cache Value Type (-ctv)',
    description: 'KV cache data type for Values.',
    valueType: 'select',
    options: [...KV_CACHE_TYPES],
  },
  {
    key: 'kvOffload',
    flag: '--kv-offload',
    aliases: ['-kvo', '--kv-offload', '-nkvo', '--no-kv-offload'],
    negativeFlag: '--no-kv-offload',
    category: 'context',
    label: 'KV Cache GPU Offload (-kvo / -nkvo)',
    description: 'Enable or disable KV cache offloading to GPU.',
    valueType: 'select',
    options: ['on', 'off'],
  },
  {
    key: 'swaFull',
    flag: '--swa-full',
    aliases: ['--swa-full'],
    category: 'context',
    label: 'Full SWA Cache (--swa-full)',
    description: 'Use full-size sliding-window-attention cache.',
    valueType: 'boolean',
  },
  {
    key: 'cacheReuse',
    flag: '--cache-reuse',
    aliases: ['--cache-reuse'],
    category: 'context',
    label: 'KV Cache Reuse (--cache-reuse)',
    description: 'Minimum chunk size to attempt reusing from the KV cache via shifting (default: 0).',
    valueType: 'number',
    placeholder: '256',
    defaultValue: 0,
  },
  {
    key: 'keep',
    flag: '--keep',
    aliases: ['--keep'],
    category: 'context',
    label: 'Prompt Tokens to Keep (--keep)',
    description: 'Number of initial prompt tokens to keep during context shifting (-1 = all, default: 0).',
    valueType: 'number',
    placeholder: '-1',
    defaultValue: 0,
  },
  {
    key: 'ctxCheckpoints',
    flag: '--ctx-checkpoints',
    aliases: ['--ctx-checkpoints'],
    category: 'context',
    label: 'Context Checkpoints (--ctx-checkpoints)',
    description: 'Max KV cache checkpoints per slot for fast multi-turn / swarm prefix reuse (recommended: match -np, e.g. 4).',
    valueType: 'number',
    placeholder: '4',
  },
  {
    key: 'ropeScaling',
    flag: '--rope-scaling',
    aliases: ['--rope-scaling'],
    category: 'context',
    label: 'RoPE Scaling (--rope-scaling)',
    description: 'RoPE frequency scaling method: none, linear, yarn.',
    valueType: 'select',
    options: ['none', 'linear', 'yarn'],
    defaultValue: 'none',
  },
  {
    key: 'ropeScale',
    flag: '--rope-scale',
    aliases: ['--rope-scale'],
    category: 'context',
    label: 'RoPE Context Scale (--rope-scale)',
    description: 'RoPE context scaling factor.',
    valueType: 'number',
    placeholder: '2.0',
  },
  {
    key: 'ropeFreqBase',
    flag: '--rope-freq-base',
    aliases: ['--rope-freq-base'],
    category: 'context',
    label: 'RoPE Freq Base (--rope-freq-base)',
    description: 'RoPE base frequency (NTK-aware scaling).',
    valueType: 'number',
    placeholder: '1000000',
  },
  {
    key: 'ropeFreqScale',
    flag: '--rope-freq-scale',
    aliases: ['--rope-freq-scale'],
    category: 'context',
    label: 'RoPE Freq Scale (--rope-freq-scale)',
    description: 'RoPE frequency scaling factor.',
    valueType: 'number',
    placeholder: '0.5',
  },
  {
    key: 'yarnOrigCtx',
    flag: '--yarn-orig-ctx',
    aliases: ['--yarn-orig-ctx'],
    category: 'context',
    label: 'YaRN Original Context (--yarn-orig-ctx)',
    description: 'YaRN original training context size (default: 0).',
    valueType: 'number',
    placeholder: '32768',
    defaultValue: 0,
  },
  {
    key: 'yarnExtFactor',
    flag: '--yarn-ext-factor',
    aliases: ['--yarn-ext-factor'],
    category: 'context',
    label: 'YaRN Extrapolation Factor (--yarn-ext-factor)',
    description: 'YaRN extrapolation mix factor (default: -1.0).',
    valueType: 'number',
    placeholder: '-1.0',
    defaultValue: -1.0,
  },
  {
    key: 'yarnAttnFactor',
    flag: '--yarn-attn-factor',
    aliases: ['--yarn-attn-factor'],
    category: 'context',
    label: 'YaRN Attention Factor (--yarn-attn-factor)',
    description: 'YaRN attention magnitude scaling factor (default: 1.0).',
    valueType: 'number',
    placeholder: '1.0',
    defaultValue: 1.0,
  },
  {
    key: 'yarnBetaSlow',
    flag: '--yarn-beta-slow',
    aliases: ['--yarn-beta-slow'],
    category: 'context',
    label: 'YaRN Beta Slow (--yarn-beta-slow)',
    description: 'YaRN low correction dimension (default: 1.0).',
    valueType: 'number',
    placeholder: '1.0',
    defaultValue: 1.0,
  },
  {
    key: 'yarnBetaFast',
    flag: '--yarn-beta-fast',
    aliases: ['--yarn-beta-fast'],
    category: 'context',
    label: 'YaRN Beta Fast (--yarn-beta-fast)',
    description: 'YaRN high correction dimension (default: 32.0).',
    valueType: 'number',
    placeholder: '32.0',
    defaultValue: 32.0,
  },

  // =========================================================================
  // 4. Sampling & Generation
  // =========================================================================
  {
    key: 'nPredict',
    flag: '-n',
    aliases: ['-n', '--predict', '--n-predict'],
    category: 'sampling',
    label: 'Max Predict Tokens (-n)',
    description: 'Maximum tokens to generate (-1 = unlimited, default: -1).',
    valueType: 'number',
    placeholder: '-1',
    defaultValue: -1,
  },
  {
    key: 'seed',
    flag: '-s',
    aliases: ['-s', '--seed'],
    category: 'sampling',
    label: 'RNG Seed (-s)',
    description: 'Random number generator seed (-1 = random, default: -1).',
    valueType: 'number',
    placeholder: '-1',
    defaultValue: -1,
  },
  {
    key: 'temp',
    flag: '--temp',
    aliases: ['--temp'],
    category: 'sampling',
    label: 'Temperature (--temp)',
    description: 'Sampling temperature (default: 0.8).',
    valueType: 'number',
    placeholder: '0.8',
    defaultValue: 0.8,
  },
  {
    key: 'topK',
    flag: '--top-k',
    aliases: ['--top-k'],
    category: 'sampling',
    label: 'Top-K (--top-k)',
    description: 'Top-K sampling (default: 40).',
    valueType: 'number',
    placeholder: '40',
    defaultValue: 40,
  },
  {
    key: 'topP',
    flag: '--top-p',
    aliases: ['--top-p'],
    category: 'sampling',
    label: 'Top-P (--top-p)',
    description: 'Nucleus Top-P sampling (default: 0.95).',
    valueType: 'number',
    placeholder: '0.95',
    defaultValue: 0.95,
  },
  {
    key: 'minP',
    flag: '--min-p',
    aliases: ['--min-p'],
    category: 'sampling',
    label: 'Min-P (--min-p)',
    description: 'Min-P sampling threshold (default: 0.05).',
    valueType: 'number',
    placeholder: '0.05',
    defaultValue: 0.05,
  },
  {
    key: 'typical',
    flag: '--typical',
    aliases: ['--typical'],
    category: 'sampling',
    label: 'Typical P (--typical)',
    description: 'Locally typical sampling (1.0 = disabled, default: 1.0).',
    valueType: 'number',
    placeholder: '1.0',
    defaultValue: 1.0,
  },
  {
    key: 'repeatLastN',
    flag: '--repeat-last-n',
    aliases: ['--repeat-last-n'],
    category: 'sampling',
    label: 'Repeat Last N (--repeat-last-n)',
    description: 'Last N tokens to consider for repetition penalty (default: 64).',
    valueType: 'number',
    placeholder: '64',
    defaultValue: 64,
  },
  {
    key: 'repeatPenalty',
    flag: '--repeat-penalty',
    aliases: ['--repeat-penalty'],
    category: 'sampling',
    label: 'Repeat Penalty (--repeat-penalty)',
    description: 'Penalize repeated token sequences (1.0 = disabled, default: 1.0).',
    valueType: 'number',
    placeholder: '1.0',
    defaultValue: 1.0,
  },
  {
    key: 'presencePenalty',
    flag: '--presence-penalty',
    aliases: ['--presence-penalty'],
    category: 'sampling',
    label: 'Presence Penalty (--presence-penalty)',
    description: 'OpenAI-style presence penalty (default: 0.0).',
    valueType: 'number',
    placeholder: '0.0',
    defaultValue: 0.0,
  },
  {
    key: 'frequencyPenalty',
    flag: '--frequency-penalty',
    aliases: ['--frequency-penalty'],
    category: 'sampling',
    label: 'Frequency Penalty (--frequency-penalty)',
    description: 'OpenAI-style frequency penalty (default: 0.0).',
    valueType: 'number',
    placeholder: '0.0',
    defaultValue: 0.0,
  },
  {
    key: 'dryMultiplier',
    flag: '--dry-multiplier',
    aliases: ['--dry-multiplier'],
    category: 'sampling',
    label: 'DRY Multiplier (--dry-multiplier)',
    description: "DRY (Don't Repeat Yourself) sampling multiplier (default: 0.0).",
    valueType: 'number',
    placeholder: '0.8',
    defaultValue: 0.0,
  },
  {
    key: 'xtcProbability',
    flag: '--xtc-probability',
    aliases: ['--xtc-probability'],
    category: 'sampling',
    label: 'XTC Probability (--xtc-probability)',
    description: 'XTC (Exclude Top Choices) probability (default: 0.0).',
    valueType: 'number',
    placeholder: '0.0',
    defaultValue: 0.0,
  },
  {
    key: 'xtcThreshold',
    flag: '--xtc-threshold',
    aliases: ['--xtc-threshold'],
    category: 'sampling',
    label: 'XTC Threshold (--xtc-threshold)',
    description: 'XTC (Exclude Top Choices) threshold (default: 0.1).',
    valueType: 'number',
    placeholder: '0.1',
    defaultValue: 0.1,
  },
  {
    key: 'mirostat',
    flag: '--mirostat',
    aliases: ['--mirostat'],
    category: 'sampling',
    label: 'Mirostat (--mirostat)',
    description: 'Mirostat sampling: 0 = disabled, 1 = v1, 2 = v2 (default: 0).',
    valueType: 'select',
    options: ['0', '1', '2'],
    defaultValue: '0',
  },
  {
    key: 'mirostatLr',
    flag: '--mirostat-lr',
    aliases: ['--mirostat-lr'],
    category: 'sampling',
    label: 'Mirostat Learning Rate (--mirostat-lr)',
    description: 'Mirostat learning rate (default: 0.1).',
    valueType: 'number',
    placeholder: '0.1',
    defaultValue: 0.1,
  },
  {
    key: 'mirostatEnt',
    flag: '--mirostat-ent',
    aliases: ['--mirostat-ent'],
    category: 'sampling',
    label: 'Mirostat Entropy (--mirostat-ent)',
    description: 'Mirostat target entropy (default: 5.0).',
    valueType: 'number',
    placeholder: '5.0',
    defaultValue: 5.0,
  },
  {
    key: 'logitBias',
    flag: '--logit-bias',
    aliases: ['-l', '--logit-bias'],
    category: 'sampling',
    label: 'Logit Bias (-l)',
    description: 'Modify likelihood of specific tokens (TOKEN_ID(+/-)BIAS).',
    valueType: 'repeatable',
    placeholder: '15043+1.0',
  },
  {
    key: 'samplers',
    flag: '--samplers',
    aliases: ['--samplers'],
    category: 'sampling',
    label: 'Sampler Chain (--samplers)',
    description: 'Semicolon-separated order of samplers to apply.',
    valueType: 'string',
    placeholder: 'penalties;dry;top_n_sigma;top_k;typ_p;top_p;min_p;xtc;temperature',
    defaultValue: 'penalties;dry;top_n_sigma;top_k;typ_p;top_p;min_p;xtc;temperature',
  },

  // =========================================================================
  // 5. Prompting, Chat & Constrained Output
  // =========================================================================
  {
    key: 'prompt',
    flag: '--prompt',
    aliases: ['-p', '--prompt'],
    category: 'prompting',
    label: 'Initial Prompt (-p)',
    description: 'Initial prompt text.',
    valueType: 'string',
    placeholder: 'You are a helpful assistant.',
  },
  {
    key: 'systemPrompt',
    flag: '--system-prompt',
    aliases: ['-sys', '--system-prompt'],
    category: 'prompting',
    label: 'System Prompt (-sys)',
    description: 'System message for chat mode.',
    valueType: 'string',
    placeholder: 'System instructions...',
  },
  {
    key: 'promptFile',
    flag: '--file',
    aliases: ['-f', '--file'],
    category: 'prompting',
    label: 'Prompt Text File (-f)',
    description: 'Read prompt from a text file.',
    valueType: 'string',
    placeholder: './prompts/system.txt',
  },
  {
    key: 'binaryFile',
    flag: '--binary-file',
    aliases: ['-bf', '--binary-file'],
    category: 'prompting',
    label: 'Prompt Binary File (-bf)',
    description: 'Read prompt from a binary file.',
    valueType: 'string',
    placeholder: './prompts/input.bin',
  },
  {
    key: 'escape',
    flag: '--escape',
    aliases: ['-e', '--escape', '--no-escape'],
    negativeFlag: '--no-escape',
    category: 'prompting',
    label: 'Escape Sequences (-e / --no-escape)',
    description: 'Process escape sequences (\\n, \\t, etc.).',
    valueType: 'select',
    options: ['on', 'off'],
  },
  {
    key: 'jinja',
    flag: '--jinja',
    aliases: ['--jinja', '--no-jinja'],
    negativeFlag: '--no-jinja',
    category: 'prompting',
    label: 'Jinja Chat Template (--jinja)',
    description: 'Enable or disable the Jinja chat template engine (required for tool calling).',
    valueType: 'select',
    options: ['on', 'off'],
    defaultValue: 'on',
  },
  {
    key: 'chatTemplate',
    flag: '--chat-template',
    aliases: ['--chat-template'],
    category: 'prompting',
    label: 'Chat Template Override (--chat-template)',
    description: 'Override the built-in chat template name (e.g. chatml, llama3, deepseek).',
    valueType: 'string',
    placeholder: 'chatml',
  },
  {
    key: 'chatTemplateFile',
    flag: '--chat-template-file',
    aliases: ['--chat-template-file'],
    category: 'prompting',
    label: 'Chat Template File (--chat-template-file)',
    description: 'Load a custom Jinja chat template from a file.',
    valueType: 'string',
    placeholder: './templates/custom.jinja',
  },
  {
    key: 'chatTemplateKwargs',
    flag: '--chat-template-kwargs',
    aliases: ['--chat-template-kwargs'],
    category: 'prompting',
    label: 'Chat Template Kwargs (--chat-template-kwargs)',
    description: 'JSON object of extra parameters passed to the chat template.',
    valueType: 'string',
    placeholder: '{"enable_thinking":false}',
  },
  {
    key: 'reasoningFormat',
    flag: '--reasoning-format',
    aliases: ['--reasoning-format'],
    category: 'prompting',
    label: 'Reasoning Format (--reasoning-format)',
    description: 'Format for extracting thinking/reasoning blocks: auto, none, deepseek, deepseek-legacy (default: auto).',
    valueType: 'select',
    options: ['auto', 'none', 'deepseek', 'deepseek-legacy'],
    defaultValue: 'auto',
  },
  {
    key: 'grammar',
    flag: '--grammar',
    aliases: ['--grammar'],
    category: 'prompting',
    label: 'BNF Grammar (--grammar)',
    description: 'Constrain output using an inline BNF-like grammar.',
    valueType: 'string',
    placeholder: 'root ::= "yes" | "no"',
  },
  {
    key: 'grammarFile',
    flag: '--grammar-file',
    aliases: ['--grammar-file'],
    category: 'prompting',
    label: 'BNF Grammar File (--grammar-file)',
    description: 'Constrain output using a BNF grammar file.',
    valueType: 'string',
    placeholder: './grammars/json.gbnf',
  },
  {
    key: 'jsonSchema',
    flag: '--json-schema',
    aliases: ['-j', '--json-schema'],
    category: 'prompting',
    label: 'JSON Schema (-j)',
    description: 'Constrain output to an inline JSON schema.',
    valueType: 'string',
    placeholder: '{"type":"object"}',
  },
  {
    key: 'jsonSchemaFile',
    flag: '--json-schema-file',
    aliases: ['-jf', '--json-schema-file'],
    category: 'prompting',
    label: 'JSON Schema File (-jf)',
    description: 'Constrain output to a JSON schema file.',
    valueType: 'string',
    placeholder: './schemas/output.json',
  },
  {
    key: 'reversePrompt',
    flag: '--reverse-prompt',
    aliases: ['-r', '--reverse-prompt'],
    category: 'prompting',
    label: 'Reverse Stop Prompt (-r)',
    description: 'Stop generation when this string is encountered.',
    valueType: 'repeatable',
    placeholder: 'User:',
  },

  // =========================================================================
  // 6. Speculative Decoding
  // =========================================================================
  {
    key: 'draftModelPath',
    flag: '--model-draft',
    aliases: ['-md', '--model-draft'],
    category: 'speculative',
    label: 'Draft Model GGUF (-md)',
    description: 'Path to a smaller draft GGUF model.',
    valueType: 'string',
    placeholder: './models/Qwen3-0.6B-Q8_0.gguf',
  },
  {
    key: 'hfRepoDraft',
    flag: '--hf-repo-draft',
    aliases: ['--hf-repo-draft'],
    category: 'speculative',
    label: 'Draft HF Repo (--hf-repo-draft)',
    description: 'Hugging Face repo (USER/REPO[:QUANT]) for the draft model.',
    valueType: 'string',
    placeholder: 'unsloth/Qwen3-0.6B-GGUF:Q8_0',
  },
  {
    key: 'specType',
    flag: '--spec-type',
    aliases: ['--spec-type'],
    category: 'speculative',
    label: 'Speculative Type (--spec-type)',
    description: 'Speculative decoding method: none, draft-simple, draft-mtp, draft-eagle3 (default: none).',
    valueType: 'select',
    options: [...SPEC_TYPES],
    defaultValue: 'none',
  },
  {
    key: 'draftMax',
    flag: '--draft-max',
    aliases: ['--draft-max'],
    category: 'speculative',
    label: 'Max Draft Tokens (--draft-max)',
    description: 'Maximum tokens to draft per step (default: 16).',
    valueType: 'number',
    placeholder: '16',
    defaultValue: 16,
  },
  {
    key: 'draftMin',
    flag: '--draft-min',
    aliases: ['--draft-min'],
    category: 'speculative',
    label: 'Min Draft Tokens (--draft-min)',
    description: 'Minimum tokens to draft per step (default: 0).',
    valueType: 'number',
    placeholder: '0',
    defaultValue: 0,
  },
  {
    key: 'draftNgl',
    flag: '-ngld',
    aliases: ['-ngld', '--gpu-layers-draft', '--n-gpu-layers-draft'],
    category: 'speculative',
    label: 'Draft GPU Layers (-ngld)',
    description: 'GPU layers to offload for the draft model.',
    valueType: 'number',
    placeholder: '99',
  },

  // =========================================================================
  // 7. Server (llama-server) Flags
  // =========================================================================
  {
    key: 'host',
    flag: '--host',
    aliases: ['--host'],
    category: 'server',
    label: 'Bind Host (--host)',
    description: 'Bind IP address or UNIX socket path (set automatically to 127.0.0.1).',
    valueType: 'string',
    placeholder: '127.0.0.1',
    proxyManaged: true,
  },
  {
    key: 'port',
    flag: '--port',
    aliases: ['--port'],
    category: 'server',
    label: 'Listen Port (--port)',
    description: 'TCP port to listen on (set automatically).',
    valueType: 'number',
    placeholder: '8081',
    proxyManaged: true,
  },
  {
    key: 'parallel',
    flag: '-np',
    aliases: ['-np', '--parallel'],
    category: 'server',
    label: 'Parallel Slots (-np)',
    description: 'Number of concurrent decoding slots (-1 = auto).',
    valueType: 'number',
    placeholder: '1',
  },
  {
    key: 'alias',
    flag: '--alias',
    aliases: ['-a', '--alias'],
    category: 'server',
    label: 'Model Alias (-a)',
    description: 'Model name(s) exposed to API clients.',
    valueType: 'string',
    placeholder: 'my-model',
  },
  {
    key: 'apiKey',
    flag: '--api-key',
    aliases: ['--api-key'],
    category: 'server',
    label: 'Bearer API Key (--api-key)',
    description: 'Require bearer token authentication on upstream llama-server.',
    valueType: 'string',
    placeholder: 'sk-local-...',
  },
  {
    key: 'apiKeyFile',
    flag: '--api-key-file',
    aliases: ['--api-key-file'],
    category: 'server',
    label: 'API Key File (--api-key-file)',
    description: 'File containing accepted bearer API keys.',
    valueType: 'string',
    placeholder: './keys.txt',
  },
  {
    key: 'sslKeyFile',
    flag: '--ssl-key-file',
    aliases: ['--ssl-key-file'],
    category: 'server',
    label: 'TLS Private Key (--ssl-key-file)',
    description: 'TLS private key path (requires OpenSSL build).',
    valueType: 'string',
    placeholder: './certs/key.pem',
  },
  {
    key: 'sslCertFile',
    flag: '--ssl-cert-file',
    aliases: ['--ssl-cert-file'],
    category: 'server',
    label: 'TLS Certificate (--ssl-cert-file)',
    description: 'TLS certificate path (requires OpenSSL build).',
    valueType: 'string',
    placeholder: './certs/cert.pem',
  },
  {
    key: 'corsOrigins',
    flag: '--cors-origins',
    aliases: ['--cors-origins'],
    category: 'server',
    label: 'CORS Origins (--cors-origins)',
    description: 'Allowed CORS origins.',
    valueType: 'string',
    placeholder: 'http://localhost:3000',
  },
  {
    key: 'timeout',
    flag: '--timeout',
    aliases: ['-to', '--timeout'],
    category: 'server',
    label: 'I/O Timeout (-to)',
    description: 'Read/write timeout in seconds (default: 600).',
    valueType: 'number',
    placeholder: '600',
    defaultValue: 600,
  },
  {
    key: 'metrics',
    flag: '--metrics',
    aliases: ['--metrics'],
    category: 'server',
    label: 'Prometheus Metrics (--metrics)',
    description: 'Expose Prometheus-compatible /metrics endpoint.',
    valueType: 'boolean',
  },
  {
    key: 'slots',
    flag: '--slots',
    aliases: ['--slots', '--no-slots'],
    negativeFlag: '--no-slots',
    category: 'server',
    label: 'Slots Endpoint (--slots)',
    description: 'Enable or disable /slots monitoring endpoint.',
    valueType: 'select',
    options: ['on', 'off'],
  },
  {
    key: 'slotSavePath',
    flag: '--slot-save-path',
    aliases: ['--slot-save-path'],
    category: 'server',
    label: 'Slot KV Cache Save Dir (--slot-save-path)',
    description: 'Directory to save and restore persistent per-slot KV cache snapshots.',
    valueType: 'string',
    placeholder: '.llamad/kv-cache',
  },
  {
    key: 'sleepIdleSeconds',
    flag: '--sleep-idle-seconds',
    aliases: ['--sleep-idle-seconds'],
    category: 'server',
    label: 'Sleep Idle Seconds (--sleep-idle-seconds)',
    description: 'Unload model inside llama-server after N seconds of inactivity (-1 = disabled, default: -1).',
    valueType: 'number',
    placeholder: '-1',
    defaultValue: -1,
  },
  {
    key: 'embeddings',
    flag: '--embedding',
    aliases: ['--embedding', '--embeddings'],
    category: 'server',
    label: 'Embedding Mode (--embedding)',
    description: 'Run in embedding mode (/v1/embeddings).',
    valueType: 'boolean',
  },
  {
    key: 'rerank',
    flag: '--rerank',
    aliases: ['--rerank', '--reranking'],
    category: 'server',
    label: 'Reranking Mode (--rerank)',
    description: 'Enable document reranking endpoint (/reranking).',
    valueType: 'boolean',
  },
  {
    key: 'webPath',
    flag: '--path',
    aliases: ['--path'],
    category: 'server',
    label: 'Static Web UI Dir (--path)',
    description: 'Directory for serving custom static Web UI files.',
    valueType: 'string',
    placeholder: './public',
  },
  {
    key: 'noWebui',
    flag: '--no-webui',
    aliases: ['--no-webui'],
    category: 'server',
    label: 'Disable Built-In Web UI (--no-webui)',
    description: 'Disable the built-in llama-server browser Web UI.',
    valueType: 'boolean',
  },

  // =========================================================================
  // 8. Logging, Diagnostics & Misc
  // =========================================================================
  {
    key: 'logVerbose',
    flag: '--verbose',
    aliases: ['-v', '--verbose', '--log-verbose'],
    category: 'logging',
    label: 'Verbose Logging (-v)',
    description: 'Enable verbose llama-server logging.',
    valueType: 'boolean',
  },
  {
    key: 'logVerbosity',
    flag: '--log-verbosity',
    aliases: ['-lv', '--verbosity', '--log-verbosity'],
    category: 'logging',
    label: 'Log Verbosity Level (-lv)',
    description: 'Set numeric log verbosity level 0..4 (default: 0).',
    valueType: 'number',
    placeholder: '0',
    defaultValue: 0,
  },
  {
    key: 'logDisable',
    flag: '--log-disable',
    aliases: ['--log-disable'],
    category: 'logging',
    label: 'Disable Logging (--log-disable)',
    description: 'Disable all llama-server log output.',
    valueType: 'boolean',
  },
  {
    key: 'logFile',
    flag: '--log-file',
    aliases: ['--log-file'],
    category: 'logging',
    label: 'Log Output File (--log-file)',
    description: 'Write llama-server logs to a file.',
    valueType: 'string',
    placeholder: './.llamad/llama-server.log',
  },
  {
    key: 'logColors',
    flag: '--log-colors',
    aliases: ['--log-colors'],
    category: 'logging',
    label: 'Log ANSI Colors (--log-colors)',
    description: 'Enable colored log output: on, off, auto (default: auto).',
    valueType: 'select',
    options: ['auto', 'on', 'off'],
    defaultValue: 'auto',
  },
  {
    key: 'logPrefix',
    flag: '--log-prefix',
    aliases: ['--log-prefix'],
    category: 'logging',
    label: 'Log Prefix (--log-prefix)',
    description: 'Enable prefix in log messages.',
    valueType: 'boolean',
  },
  {
    key: 'logTimestamps',
    flag: '--log-timestamps',
    aliases: ['--log-timestamps'],
    category: 'logging',
    label: 'Log Timestamps (--log-timestamps)',
    description: 'Enable timestamps in log messages.',
    valueType: 'boolean',
  },
  {
    key: 'perf',
    flag: '--perf',
    aliases: ['--perf', '--no-perf'],
    negativeFlag: '--no-perf',
    category: 'logging',
    label: 'Performance Timings (--perf)',
    description: 'Enable or disable internal performance timings.',
    valueType: 'select',
    options: ['on', 'off'],
  },
  {
    key: 'help',
    flag: '--help',
    aliases: ['-h', '--help', '--usage'],
    category: 'logging',
    label: 'Print Help (-h)',
    description: 'Print all flags for the current llama.cpp binary and exit (diagnostic CLI flag).',
    valueType: 'boolean',
    cliInfoOnly: true,
  },
  {
    key: 'version',
    flag: '--version',
    aliases: ['--version'],
    category: 'logging',
    label: 'Version & Build Info (--version)',
    description: 'Show llama.cpp version and compiled backend info (diagnostic CLI flag).',
    valueType: 'boolean',
    cliInfoOnly: true,
  },
  {
    key: 'cacheList',
    flag: '--cache-list',
    aliases: ['-cl', '--cache-list'],
    category: 'logging',
    label: 'List Cached Models (-cl)',
    description: 'List cached Hugging Face models in llama.cpp cache (diagnostic CLI flag).',
    valueType: 'boolean',
    cliInfoOnly: true,
  },
  {
    key: 'completionBash',
    flag: '--completion-bash',
    aliases: ['--completion-bash'],
    category: 'logging',
    label: 'Bash Completion (--completion-bash)',
    description: 'Output a bash completion script for llama.cpp (diagnostic CLI flag).',
    valueType: 'boolean',
    cliInfoOnly: true,
  },
];

/**
 * Migrate deprecated/removed llama.cpp flags inside raw extraArgs to modern equivalents.
 * - --mmap / --no-mmap / --mlock / --direct-io -> --load-mode <mode>
 * - --defrag-thold <val> -> stripped (removed in modern llama.cpp)
 */
export function migrateDeprecatedLlamaFlags(extraArgs: string[]): {
  cleanedArgs: string[];
  inferredLoadMode?: 'none' | 'mmap' | 'mlock' | 'mmap+mlock' | 'dio';
} {
  let hasMmap = false;
  let hasNoMmap = false;
  let hasMlock = false;
  let hasDio = false;
  const cleanedArgs: string[] = [];

  for (let i = 0; i < extraArgs.length; i++) {
    const tok = extraArgs[i];
    if (tok === '--mmap') {
      hasMmap = true;
      continue;
    }
    if (tok === '--no-mmap') {
      hasNoMmap = true;
      continue;
    }
    if (tok === '--mlock') {
      hasMlock = true;
      continue;
    }
    if (tok === '--direct-io' || tok === '-dio') {
      hasDio = true;
      continue;
    }
    if (tok === '--defrag-thold' || tok === '-dt') {
      if (extraArgs[i + 1] && !extraArgs[i + 1].startsWith('-')) {
        i += 1;
      }
      continue;
    }
    if (tok.startsWith('--defrag-thold=')) {
      continue;
    }
    cleanedArgs.push(tok);
  }

  let inferredLoadMode: 'none' | 'mmap' | 'mlock' | 'mmap+mlock' | 'dio' | undefined;
  if (hasDio) inferredLoadMode = 'dio';
  else if (hasNoMmap && !hasMlock) inferredLoadMode = 'none';
  else if (hasMmap && hasMlock) inferredLoadMode = 'mmap+mlock';
  else if (hasMlock) inferredLoadMode = 'mlock';
  else if (hasMmap) inferredLoadMode = 'mmap';

  return { cleanedArgs, inferredLoadMode };
}

/**
 * Convert structured `flags` dictionary into CLI argv tokens, skipping any flag
 * already present in `explicitPassthrough` or managed by core structured fields.
 */
export function serializeExtraFlagMap(
  flagMap: Record<string, string | number | boolean | string[]> | undefined,
  explicitPassthrough: string[],
  skipKeys: Set<string>
): string[] {
  if (!flagMap) return [];
  const tokens: string[] = [];
  const explicitLower = new Set(
    explicitPassthrough.map((t) => (t.includes('=') ? t.slice(0, t.indexOf('=')) : t))
  );

  for (const spec of LLAMA_CPP_FLAG_CATALOG) {
    if (spec.cliInfoOnly || spec.proxyManaged || skipKeys.has(spec.key)) continue;
    const val = flagMap[spec.key];
    if (val === undefined || val === null || val === '' || val === false) continue;
    if (spec.aliases.some((alias) => explicitLower.has(alias))) continue;

    if (spec.valueType === 'boolean') {
      if (val === true) {
        tokens.push(spec.flag);
      }
    } else if (spec.valueType === 'select' && spec.negativeFlag) {
      if (val === 'on' || val === true) {
        tokens.push(spec.flag);
      } else if (val === 'off') {
        tokens.push(spec.negativeFlag);
      }
    } else if (spec.valueType === 'repeatable') {
      const list = Array.isArray(val)
        ? val
        : String(val)
            .split(/\r?\n/)
            .map((s) => s.trim())
            .filter(Boolean);
      for (const item of list) {
        if (item.trim()) tokens.push(spec.flag, item.trim());
      }
    } else if (spec.key === 'loraScaled') {
      const parts = String(val).trim().split(/\s+/);
      if (parts.length >= 2) {
        tokens.push(spec.flag, parts[0], parts[1]);
      } else if (parts[0]) {
        tokens.push('--lora', parts[0]);
      }
    } else {
      const strVal = String(val).trim();
      if (strVal) {
        tokens.push(spec.flag, strVal);
      }
    }
  }
  return tokens;
}
