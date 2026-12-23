# Models, Exact GGUF Math & VRAM Auto-Tuning

RatKing includes a hardware-aware VRAM estimator and auto-tuner designed to prevent out-of-memory (OOM) crashes when running single-slot chats or multi-agent parallel swarms (`-np 4`).

---

## 1. Exact GGUF Header Inspection

Whenever a local `.gguf` file is present on disk, `readGgufArchitectureMetadata()` parses the GGUF v1–v3 binary header (cached by file `mtimeMs` + `size`) to extract the model's exact transformer geometry:

- `general.architecture`, `general.size_label`
- `<arch>.context_length` (native trained context ceiling)
- `<arch>.block_count` (exact transformer layer count for `-ngl`)
- `<arch>.embedding_length`
- `<arch>.attention.head_count` & `<arch>.attention.head_count_kv` (supports both scalar values and **per-layer arrays** for hybrid SSM/attention architectures like Qwen3-Next, Nemotron-H, and Gemma 3)
- `<arch>.attention.key_length` & `<arch>.attention.value_length`
- `<arch>.attention.kv_lora_rank` & `<arch>.rope.dimension_count` (for DeepSeek-V2/V3/R1 Multi-Head Latent Attention)

Vision encoder keys (`clip.*`, `*.vision.*`) are ignored during LLM KV calculation so multimodal projectors never corrupt LLM layer counts.

---

## 2. Exact KV-Cache Formula (`llama.cpp`-Aligned)

RatKing computes KV bytes per token directly from ggml block sizes:

| KV Cache Type | Bytes / Element | Notes |
| --- | --- | --- |
| `f32` | `4.0000` | Full precision |
| `f16` / `bf16` | `2.0000` | Standard half precision |
| `q8_0` | `1.0625` (`34/32`) | Default Auto-Tune KV type (paired with Flash Attention) |
| `q5_1` | `0.7500` (`24/32`) | Quantized KV |
| `q5_0` | `0.6875` (`22/32`) | Quantized KV |
| `q4_1` | `0.6250` (`20/32`) | Quantized KV |
| `q4_0` / `iq4_nl` | `0.5625` (`18/32`) | Avoided as default because non-32-aligned head dims crash |

### Standard / GQA / Hybrid Models
```text
bytes_per_token = total_kv_heads_across_layers * (key_length * bpe(K) + value_length * bpe(V))
kv_gib          = (bytes_per_token * total_ctx_size) / 1024^3
```

### DeepSeek MLA (with Flash Attention enabled)
```text
bytes_per_token = kv_layer_count * (kv_lora_rank + rope_dim) * bpe(K)
```

### Remote / Unscanned Models (Fallback)
When a model has not been downloaded yet (e.g., browsing Hugging Face Hub), KV cache is estimated from **inferred parameter count (`paramsB`)** rather than compressed quantization file size — because a `Q2_K` and `Q8_0` copy of an 8B model allocate the exact same KV cache.

---

## 3. Split GGUF Shards & Vision Projectors (`mmproj`)

- **Multi-Part Shards**: For split GGUF files matching `*-00001-of-0000N.gguf`, both local scanning (`localScanner.ts`), Hugging Face listing (`hfService.ts`), and auto-tuning (`autoTunerService.ts`) sum **all sibling shards** automatically so weights are never undercounted by a factor of `N`.
- **MMPROJ Files**: Vision projector weights (`mmproj*.gguf`) do not allocate an LLM KV cache; their VRAM footprint is estimated cleanly as weight size + 5% overhead, and they are omitted from the budget whenever `--no-mmproj` is active (such as in the Swarm Preset).

---

## 4. Real Free VRAM, Compute Overhead & Fit Status

Before computing a recommendation, `/api/models/auto-tune` samples fresh live hardware telemetry:

- **NVIDIA GPUs**: Queries `nvidia-smi`, skips invalid `[N/A]` / `0 MB` entries, and clamps usage to `[0, total]`.
- **AMD Linux GPUs & APUs**: Reads `/sys/class/drm/card*/device/mem_info_vram_*` and automatically includes `mem_info_gtt_*` on unified APUs (such as Ryzen/Strix Halo where static BIOS carveout is `<= 2 GB` while GTT exposes the real unified pool).
- **Apple Silicon (`darwin` + `arm64`)**: Probes `sysctl -n iogpu.wired_limit_mb` (defaulting to 75% of unified memory).
- **Linux System RAM**: Parses `MemAvailable:` from `/proc/meminfo` instead of raw `os.freemem()` so reclaimable page cache is not misreported as unavailable RAM.

### Usable VRAM Budgeting
- **No model currently loaded**: `usableVramGb = min(totalVram * 0.92, max(0, freeVram - 0.35))` — respects memory already occupied by your desktop, browser, or games.
- **Active `llama-server` model loaded**: Accounts for VRAM that will be reclaimed when the current model unloads during a swap (`max(freeVram - 0.35, totalVram * 0.88)` capped at `0.92 * totalVram`).

### Fit Classification
1. **`full-gpu` (`-ngl 999`)**: Selected only when `weights + min_viable_kv + compute_overhead <= usableVramGb`. Selects the largest per-slot context (capped to GGUF native `context_length`) that fits cleanly across all parallel slots (`-np`).
2. **`partial-gpu` (`-ngl K`)**: Automatically chosen when full offload + KV exceeds usable VRAM. Computes `K` using the real GGUF `block_count` and per-layer shared `(weights + KV) / totalLayers` so `estimatedVramGb <= usableVramGb` and displays the exact RAM spill separately.
3. **`cpu-only` (`-ngl 0`)**: Used when no GPU is detected or free VRAM cannot hold even one layer safely.

---

## 5. Parallel Swarm Slots (`-np`) & Swarm Preset

- `llama-server`'s `-c` (`--ctx-size`) is the **total** context pool shared across all `-np` slots (`total_ctx = per_slot_ctx * parallel`).
- Setting `parallel: -1` (auto slots) is budgeted as **4 concurrent slots** so KV memory is never underestimated by 4×.
- Clicking **Apply Swarm Preset (`-np 4`)** in the Model Editor persists `--no-mmproj` and `--ctx-checkpoints 4` into the command arguments, sets `parallel = 4`, and runs `/api/models/auto-tune` immediately so context size and layer offload are guaranteed safe for your GPU.
