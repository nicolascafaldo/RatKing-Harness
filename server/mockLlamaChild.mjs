#!/usr/bin/env node
/**
 * Local subprocess harness mimicking llama-server's exact HTTP contract:
 * - Parses --port, --host, --alias, -ngl, -c, --override-tensor, --rope-scaling, --model-draft
 * - Simulates realistic model weight load warm-up (503 on /health until ready, then 200 {"status":"ok"})
 * - Implements /v1/chat/completions (both streaming SSE and non-streaming JSON) and /v1/embeddings
 * - Handles SIGTERM gracefully to release memory and exit with code 0
 */
import http from 'node:http';

const argv = process.argv.slice(2);

function getFlag(names, fallback = '') {
  for (let i = 0; i < argv.length; i++) {
    if (names.includes(argv[i]) && i + 1 < argv.length) {
      return argv[i + 1];
    }
  }
  return fallback;
}

function getAllFlags(name) {
  const out = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === name && i + 1 < argv.length) {
      out.push(argv[i + 1]);
    }
  }
  return out;
}

const host = getFlag(['--host'], '127.0.0.1');
const port = Number.parseInt(getFlag(['--port'], '8081'), 10) || 8081;
const alias = getFlag(['--alias'], 'local-model');
const modelPath = getFlag(['-m', '--model', '-hf'], 'model.gguf');
const ngl = getFlag(['-ngl', '--n-gpu-layers'], '99');
const ctx = getFlag(['-c', '--ctx-size'], '32768');
const ropeScaling = getFlag(['--rope-scaling'], 'none');
const draftModel = getFlag(['--model-draft', '-md'], '');
const nCpuMoe = getFlag(['--n-cpu-moe', '-ncmoe'], '');
const cpuMoe = argv.includes('--cpu-moe') || argv.includes('-cmoe');
const overrideTensors = [...getAllFlags('--override-tensor'), ...getAllFlags('-ot')];
const flashAttn = argv.includes('-fa') || argv.includes('--flash-attn');
const isEmbedding = argv.includes('--embedding') || argv.includes('--embeddings');

let ready = false;
const bootStart = Date.now();

console.log(`[llama-server] build: harness-b5412 (pid=${process.pid})`);
console.log(`[llama-server] loading model "${alias}" from ${modelPath}`);
console.log(`[llama-server] argv (${argv.length} tokens): ${argv.join(' ')}`);
if (nCpuMoe || cpuMoe) {
  console.log(`[llama-server] MoE CPU offload: ${cpuMoe ? '--cpu-moe (all experts)' : `--n-cpu-moe ${nCpuMoe}`}`);
}
if (overrideTensors.length > 0) {
  console.log(`[llama-server] tensor overrides: ${overrideTensors.join(', ')}`);
}
if (draftModel) {
  console.log(`[llama-server] speculative draft model attached: ${draftModel}`);
}

setTimeout(() => {
  ready = true;
  console.log(`[llama-server] model loaded in ${Date.now() - bootStart} ms — listening on http://${host}:${port}`);
  console.log(`[llama-server] /health ready (status=ok)`);
}, 650);

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > 32 * 1024 * 1024) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function buildReplyText(userPrompt) {
  const promptPreview = (userPrompt || 'Hello').trim().slice(0, 140);
  const features = [];
  if (cpuMoe) features.push('--cpu-moe');
  if (nCpuMoe) features.push(`--n-cpu-moe ${nCpuMoe}`);
  if (overrideTensors.length > 0) {
    features.push(`MoE tensor routing (${overrideTensors.join(', ')})`);
  }
  if (draftModel) {
    features.push(`speculative decoding (${draftModel})`);
  }
  if (ropeScaling !== 'none') {
    features.push(`RoPE ${ropeScaling} scaling`);
  }
  if (flashAttn) {
    features.push('Flash Attention');
  }

  const featureSummary = features.length > 0 ? features.join(', ') : 'standard GPU offload';
  return (
    `Response from llama-server subprocess [${alias}] (PID ${process.pid}, port ${port}).\n\n` +
    `Active runtime profile: -ngl ${ngl}, -c ${ctx}, ${featureSummary}.\n` +
    `Full passed argv: ${argv.join(' ')}\n\n` +
    `Prompt received: "${promptPreview}"\n\n` +
    `This response was routed through the live Llamad OpenAI-compatible proxy -> on-demand process manager -> child HTTP server. ` +
    `When llama-server is on PATH (or Execution Mode is Live Binary), these exact argv tokens are passed directly to llama-server.`
  );
}

const server = http.createServer(async (req, res) => {
  const url = req.url || '/';

  if (req.method === 'GET' && url === '/health') {
    if (!ready) {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { code: 503, message: 'Loading model', type: 'unavailable_error' } }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok', slots_idle: 1, slots_processing: 0 }));
    return;
  }

  if (req.method === 'GET' && url === '/props') {
    const parsedCtx = Number.parseInt(ctx, 10);
    const baseModelTrainCtx = Number.isFinite(parsedCtx) && parsedCtx > 0 ? Math.max(parsedCtx, 65536) : 65536;
    const effectiveCtx = Number.isFinite(parsedCtx) && parsedCtx > 0 ? parsedCtx : baseModelTrainCtx;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        default_generation_settings: { n_ctx: effectiveCtx },
        model_meta: { n_ctx_train: baseModelTrainCtx },
      })
    );
    return;
  }

  if (req.method === 'GET' && url === '/v1/models') {
    const parsedCtx = Number.parseInt(ctx, 10);
    const baseModelTrainCtx = Number.isFinite(parsedCtx) && parsedCtx > 0 ? Math.max(parsedCtx, 65536) : 65536;
    const effectiveCtx = Number.isFinite(parsedCtx) && parsedCtx > 0 ? parsedCtx : baseModelTrainCtx;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        object: 'list',
        data: [
          {
            id: alias,
            object: 'model',
            meta: { n_ctx_train: baseModelTrainCtx, n_ctx: effectiveCtx },
          },
        ],
      })
    );
    return;
  }

  if (req.method === 'POST' && (url === '/v1/chat/completions' || url === '/v1/completions')) {
    if (!ready) {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'Model is still loading', type: 'unavailable_error' } }));
      return;
    }

    try {
      const body = await readJsonBody(req);
      const messages = Array.isArray(body.messages) ? body.messages : [];
      const lastUser = [...messages].reverse().find((m) => m && m.role === 'user');
      const promptText =
        typeof body.prompt === 'string'
          ? body.prompt
          : typeof lastUser?.content === 'string'
            ? lastUser.content
            : 'ping';

      const reply = buildReplyText(promptText);
      const id = `chatcmpl-${Date.now().toString(36)}`;
      const created = Math.floor(Date.now() / 1000);
      const tokens = reply.match(/\S+\s*/g) || [reply];

      console.log(`[llama-server] POST ${url} model=${alias} stream=${Boolean(body.stream)} tokens=${tokens.length}`);

      if (body.stream) {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
        });

        let idx = 0;
        const interval = setInterval(() => {
          if (res.writableEnded || res.destroyed) {
            clearInterval(interval);
            return;
          }
          if (idx < tokens.length) {
            const chunk = {
              id,
              object: 'chat.completion.chunk',
              created,
              model: alias,
              choices: [
                {
                  index: 0,
                  delta: idx === 0 ? { role: 'assistant', content: tokens[idx] } : { content: tokens[idx] },
                  finish_reason: null,
                },
              ],
            };
            res.write(`data: ${JSON.stringify(chunk)}\n\n`);
            idx++;
          } else {
            const doneChunk = {
              id,
              object: 'chat.completion.chunk',
              created,
              model: alias,
              choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
              timings: {
                predicted_n: tokens.length,
                predicted_per_second: 54.8,
                prompt_n: Math.max(8, Math.ceil(promptText.length / 4)),
                prompt_per_second: 612.4,
              },
            };
            res.write(`data: ${JSON.stringify(doneChunk)}\n\n`);
            res.write('data: [DONE]\n\n');
            res.end();
            clearInterval(interval);
          }
        }, 28);

        res.on('close', () => clearInterval(interval));
        return;
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          id,
          object: 'chat.completion',
          created,
          model: alias,
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content: reply },
              finish_reason: 'stop',
            },
          ],
          usage: {
            prompt_tokens: Math.max(8, Math.ceil(promptText.length / 4)),
            completion_tokens: tokens.length,
            total_tokens: Math.max(8, Math.ceil(promptText.length / 4)) + tokens.length,
          },
          timings: {
            predicted_n: tokens.length,
            predicted_per_second: 58.2,
          },
        })
      );
    } catch (err) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: err instanceof Error ? err.message : 'Bad request' } }));
    }
    return;
  }

  if (req.method === 'POST' && url === '/v1/embeddings') {
    if (!ready) {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'Model is still loading' } }));
      return;
    }
    try {
      const body = await readJsonBody(req);
      const inputs = Array.isArray(body.input) ? body.input : [String(body.input || '')];
      console.log(`[llama-server] POST /v1/embeddings model=${alias} batch=${inputs.length} embedding_flag=${isEmbedding}`);

      const data = inputs.map((text, index) => {
        const vec = [];
        let seed = 0;
        for (let i = 0; i < text.length; i++) {
          seed = (seed * 31 + text.charCodeAt(i)) >>> 0;
        }
        let normSq = 0;
        for (let d = 0; d < 16; d++) {
          seed = (seed * 1664525 + 1013904223) >>> 0;
          const v = ((seed / 0xffffffff) * 2) - 1;
          vec.push(v);
          normSq += v * v;
        }
        const norm = Math.sqrt(normSq) || 1;
        return {
          object: 'embedding',
          index,
          embedding: vec.map((v) => Number((v / norm).toFixed(6))),
        };
      });

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          object: 'list',
          model: alias,
          data,
          usage: {
            prompt_tokens: inputs.reduce((acc, t) => acc + Math.max(1, Math.ceil(String(t).length / 4)), 0),
            total_tokens: inputs.reduce((acc, t) => acc + Math.max(1, Math.ceil(String(t).length / 4)), 0),
          },
        })
      );
    } catch (err) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: err instanceof Error ? err.message : 'Bad request' } }));
    }
    return;
  }

  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: { message: `Unknown route ${url}` } }));
});

server.listen(port, host, () => {
  console.log(`[llama-server] HTTP socket bound on ${host}:${port}`);
});

function shutdown(signal) {
  console.log(`[llama-server] received ${signal} — releasing KV cache and freeing VRAM/RAM`);
  server.close(() => {
    console.log(`[llama-server] clean exit (pid=${process.pid})`);
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 1000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
