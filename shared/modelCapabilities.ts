import type { ModelCapability } from './types.js';

export interface CapabilityDetectionInput {
  alias?: string | null;
  filename?: string | null;
  ggufPath?: string | null;
  hfRepo?: string | null;
  hfFile?: string | null;
  pipelineTag?: string | null;
  architecture?: string | null;
  modelName?: string | null;
  mmproj?: string | null;
  extraArgs?: string[] | null;
  chatTemplate?: string | null;
  hasVisionEncoder?: boolean | null;
  hasSiblingMmproj?: boolean | null;
  explicitEmbeddings?: boolean | null;
}

export interface DetectedModelCapabilities {
  capabilities: ModelCapability[];
  supportedCapabilities: ModelCapability[];
  isEmbedding: boolean;
  isTextToImage: boolean;
  isVision: boolean;
  isReasoning: boolean;
  supportsTools: boolean;
}

const EMBEDDING_ARCH_RE =
  /\b(bert|nomic-bert|roberta|xlm-roberta|bge|gte|e5|jina-bert|qwen\d*-?emb)\b/i;

const EMBEDDING_NAME_RE =
  /(?:^|[-_./\s])(embed|embedding|embeddings|bge|e5|gte|nomic-embed|mxbai-embed|snowflake-arctic-embed|rerank|reranker)(?:$|[-_./\s])/i;

const IMAGE_GEN_ARCH_RE =
  /\b(flux|sd|sdxl|sd3|sd1|sd2|wan|chroma|lumina|aura-?flow|hidream|sana|omnigen|kolors|kandinsky|pixart|hunyuan-?dit|qwen-?image|z-?image|z_image|cosmos)\b/i;

const IMAGE_GEN_NAME_RE =
  /(?:^|[-_./\s])(flux(?:\.\d+)?|stable-?diffusion|sdxl|sd-?xl|sd3(?:\.5)?|z-?image|qwen-?image|hidream|chroma|sana|omnigen|lumina|auraflow|kolors|kandinsky|pixart|hunyuan-?image|text-?to-?image|txt2img|t2i)(?:$|[-_./\s\d])/i;

const VISION_ARCH_RE =
  /\b(qwen\d*(?:_?\d+)?vl|qwen35|qwen3_5|llava|minicpmv|internvl|pixtral|paligemma|idefics|smolvlm|moondream|clip|mllama|gemma3|gemma4|llama4|mistral3|phi3v|phi4mm|glm4v|aimv2|siglip)\b/i;

const VISION_NAME_RE =
  /(?:^|[-_./\s])(vl|vlm|vision|mmproj|multimodal|llava|minicpm-?v|internvl|pixtral|paligemma|idefics|smolvlm|moondream|mllama|gemma-?3|gemma-?4|llama-?4|mistral-?3|phi-?3\.?5-?vision|phi-?4-?multimodal|kimi-?vl|glm-?4\.?\d*v|aya-?vision|granite-?vision|ovis|molmo|cogvlm|janus|qwen\d*(?:\.\d+)?-?vl|qwen3\.?5)(?:$|[-_./\s\d])/i;

const REASONING_NAME_RE =
  /(?:^|[-_./\s])(r1|qwq|qwen3|qwen4|thinking|reasoner|reasoning|deepseek-r1|glm-z1|marco-o1|sky-t1|openthoughts|gpt-oss)(?:$|[-_./\s-])/i;

const BASE_ONLY_NAME_RE = /(?:^|[-_./\s])(base|pt|pretrained)(?:$|[-_./\s])/i;

const MODERN_TOOLS_NAME_RE =
  /(?:^|[-_./\s])(qwen2\.5|qwen3|qwen4|llama-?3|llama-?4|mistral|mixtral|ministral|devstral|codestral|deepseek|glm-?4|command-r|hermes|gemma-?3|gemma-?4|gpt-oss|phi-?4)(?:$|[-_./\s-])/i;

export function detectModelCapabilities(
  input: CapabilityDetectionInput
): DetectedModelCapabilities {
  const combinedText = [
    input.alias,
    input.filename,
    input.ggufPath,
    input.hfRepo,
    input.hfFile,
    input.modelName,
  ]
    .filter(Boolean)
    .join(' ');
  const arch = (input.architecture || '').trim();
  const tpl = input.chatTemplate || '';
  const pipeline = (input.pipelineTag || '').trim().toLowerCase();
  const noMmprojFlag = Boolean(
    Array.isArray(input.extraArgs) && input.extraArgs.some((a) => a.trim() === '--no-mmproj')
  );
  const hasMmproj =
    !noMmprojFlag &&
    (Boolean(input.mmproj && input.mmproj.trim().length > 0) ||
      Boolean(
        Array.isArray(input.extraArgs) &&
          input.extraArgs.some((a) => /^--?mmproj(?:=|$)/i.test(a.trim()))
      ));

  const isEmbedding =
    Boolean(input.explicitEmbeddings) ||
    pipeline === 'feature-extraction' ||
    pipeline === 'sentence-similarity' ||
    EMBEDDING_ARCH_RE.test(arch) ||
    EMBEDDING_NAME_RE.test(combinedText);

  if (isEmbedding) {
    return {
      capabilities: ['embeddings'],
      supportedCapabilities: ['embeddings'],
      isEmbedding: true,
      isTextToImage: false,
      isVision: false,
      isReasoning: false,
      supportsTools: false,
    };
  }

  const isTextToImage =
    pipeline === 'text-to-image' ||
    pipeline === 'image-to-image' ||
    IMAGE_GEN_ARCH_RE.test(arch) ||
    IMAGE_GEN_NAME_RE.test(combinedText);

  if (isTextToImage) {
    return {
      capabilities: ['image'],
      supportedCapabilities: ['image'],
      isEmbedding: false,
      isTextToImage: true,
      isVision: false,
      isReasoning: false,
      supportsTools: false,
    };
  }

  const isVision =
    hasMmproj ||
    (!noMmprojFlag &&
      (Boolean(input.hasVisionEncoder) ||
        Boolean(input.hasSiblingMmproj) ||
        pipeline === 'image-text-to-text' ||
        pipeline === 'image-to-text' ||
        pipeline === 'visual-question-answering' ||
        VISION_ARCH_RE.test(arch) ||
        VISION_NAME_RE.test(combinedText)));

  const tplHasThink =
    /<think\b|<thought\b|enable_thinking|thinking_budget/i.test(tpl);
  const isReasoning = tplHasThink || REASONING_NAME_RE.test(combinedText);

  const tplHasTools =
    /<tool_call\b|<\|tool_call\|>|tool_calls|function_call|\btools\b/i.test(tpl);
  const isBaseOnly = !tpl && BASE_ONLY_NAME_RE.test(combinedText);
  const supportsTools =
    !isBaseOnly && (tplHasTools || MODERN_TOOLS_NAME_RE.test(combinedText) || !tpl);

  const supportedCapabilities: ModelCapability[] = ['chat', 'tools', 'reasoning'];
  if (isVision) {
    supportedCapabilities.push('vision');
  }

  const capabilities: ModelCapability[] = ['chat'];
  if (supportsTools) capabilities.push('tools');
  if (isReasoning) capabilities.push('reasoning');
  if (isVision) capabilities.push('vision');

  return {
    capabilities,
    supportedCapabilities,
    isEmbedding: false,
    isTextToImage: false,
    isVision,
    isReasoning,
    supportsTools,
  };
}

/**
 * Returns which capability toggles should be shown in the model editor for a given model,
 * hiding options the model cannot perform (e.g. `embeddings` on chat models, `vision` on text-only models).
 * Always preserves any capability that is already enabled on the draft so users aren't locked out.
 */
export function getSupportedCapabilities(
  input: CapabilityDetectionInput & { existingCapabilities?: ModelCapability[] }
): ModelCapability[] {
  const detected = detectModelCapabilities(input);
  const set = new Set<ModelCapability>(detected.supportedCapabilities);
  for (const c of input.existingCapabilities || []) {
    if (c === 'embeddings' && !detected.isEmbedding) {
      set.add(c);
    } else if (c === 'image' && !detected.isTextToImage) {
      set.add(c);
    } else if (c === 'vision') {
      set.add(c);
    } else if (!detected.isEmbedding && !detected.isTextToImage) {
      set.add(c);
    }
  }
  return Array.from(set);
}
