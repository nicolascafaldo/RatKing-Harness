import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { EventEmitter } from 'node:events';
import os from 'node:os';
import path from 'node:path';
import {
  compareAlphaNum,
  normalizeUniversalName,
  type McpServerConfig,
  type McpServerRuntime,
  type McpToolInfo,
} from '../shared/harnessTypes.ts';
import { findBinaryInPath, getEnrichedEnv } from './hostEnvironment.ts';

function compactSchemaNode(node: unknown, depth = 0): unknown {
  if (depth > 8 || node === null || typeof node !== 'object') return node;
  if (Array.isArray(node)) {
    return node.slice(0, 32).map((item) => compactSchemaNode(item, depth + 1));
  }
  const src = node as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(src)) {
    if (
      key === '$schema' ||
      key === '$id' ||
      key === '$comment' ||
      key === 'title' ||
      key === 'examples'
    ) {
      continue;
    }
    if (key === 'description' && typeof val === 'string') {
      out[key] = val.length > 200 ? `${val.slice(0, 197).trimEnd()}...` : val;
      continue;
    }
    out[key] = compactSchemaNode(val, depth + 1);
  }
  return out;
}

function sanitizeMcpInputSchema(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { type: 'object', properties: {} };
  }
  const copy = compactSchemaNode(raw, 0) as Record<string, unknown>;
  if (!copy.type) copy.type = 'object';
  if (copy.type === 'object' && (!copy.properties || typeof copy.properties !== 'object')) {
    copy.properties = {};
  }
  return copy;
}

interface PendingRpc {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

interface ActiveStdioClient {
  proc: ChildProcessWithoutNullStreams;
  nextId: number;
  buffer: string;
  pending: Map<number, PendingRpc>;
}

function validateHttpMcpUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Invalid MCP server URL.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('MCP HTTP server must use http:// or https://.');
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === '169.254.169.254' ||
    host.startsWith('169.254.') ||
    host.startsWith('::ffff:169.254.') ||
    host.startsWith('fe80:') ||
    host === 'metadata.google.internal' ||
    host === 'metadata.goog'
  ) {
    throw new Error('Blocked cloud metadata / link-local host for MCP server URL.');
  }
  return parsed;
}

function sanitizeToolIdentifier(value: string): string {
  return normalizeUniversalName(value, 'tool');
}

function sanitizeSnakeIdentifier(value: string): string {
  const cleaned = value
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || 'tool';
}

function expandEnvPlaceholders(value: string): string {
  return value.replace(/\{env:([A-Za-z_][A-Za-z0-9_]*)\}/g, (_match, varName: string) => {
    return process.env[varName] ?? '';
  });
}

function expandRecordEnv(record?: Record<string, string>): Record<string, string> {
  if (!record) return {};
  return Object.fromEntries(
    Object.entries(record).map(([k, v]) => [k, expandEnvPlaceholders(String(v))])
  );
}

function resolveMcpTimeout(
  cfg: McpServerConfig,
  phase: 'startup' | 'catalog' | 'execution'
): number {
  const defaults = { startup: 15000, catalog: 15000, execution: 60000 };
  if (typeof cfg.timeout === 'number' && Number.isFinite(cfg.timeout) && cfg.timeout > 0) {
    return cfg.timeout;
  }
  if (cfg.timeout && typeof cfg.timeout === 'object') {
    const val = cfg.timeout[phase];
    if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
      return val;
    }
  }
  return defaults[phase];
}

function diagnoseMcpError(
  errorMsg: string,
  cfg: McpServerConfig,
  stderrLines: string[]
): string {
  const lower = errorMsg.toLowerCase();
  const stderrJoined = stderrLines.join('\n').toLowerCase();

  if (lower.includes('enoent')) {
    return `Executable "${cfg.command || '(empty)'}" was not found in PATH. Install it locally or set the full absolute binary path (for example /usr/bin/node or /usr/local/bin/uvx).`;
  }
  if (lower.includes('eacces')) {
    return `Permission denied executing "${cfg.command || ''}". Run chmod +x on the binary or verify file permissions.`;
  }
  if (lower.includes('econnrefused') || lower.includes('fetch failed')) {
    return `Could not reach ${cfg.url || 'the configured URL'}. Make sure the local HTTP MCP server is running and listening on that host/port.`;
  }
  if (lower.includes('returned 401') || lower.includes('returned 403')) {
    return 'The MCP HTTP server rejected authentication (401/403). Add the required Authorization or API key header in server settings.';
  }
  if (lower.includes('returned 404')) {
    return `Endpoint ${cfg.url || ''} returned 404 Not Found. Check whether the server expects a path like /mcp or /rpc.`;
  }
  if (lower.includes('timed out')) {
    if (cfg.type === 'stdio') {
      return 'The process started but never replied to the MCP initialize handshake within 15s. Check stderr output below—some tools wait for flags, download packages on first run, or print prompts instead of JSON-RPC.';
    }
    return 'The HTTP endpoint did not respond within 15s. Verify the server is healthy and responds to POST JSON-RPC 2.0 requests.';
  }
  if (lower.includes('unexpected token') || lower.includes('json')) {
    return 'Received non-JSON output from the server. Ensure the endpoint implements MCP JSON-RPC 2.0 (or SSE data: JSON envelopes) and is not serving an HTML page.';
  }
  if (stderrJoined.includes('command not found') || stderrJoined.includes('cannot find module')) {
    return 'A required package or module is missing. Check the stderr output below and install the dependency or fix the command arguments.';
  }
  if (lower.includes('exited unexpectedly')) {
    return 'The MCP child process exited before finishing startup. Review the stderr output below to see which flag, path, or environment variable caused it to abort.';
  }
  if (lower.includes('invalid mcp server url')) {
    return 'Enter a valid full URL including protocol, such as http://127.0.0.1:8787/mcp.';
  }
  return cfg.type === 'stdio'
    ? 'Verify the command, arguments, and working permissions, then retry the connection.'
    : 'Verify the HTTP URL is reachable and implements the MCP JSON-RPC 2.0 initialize and tools/list methods.';
}

const MCP_PROTOCOL_VERSION = '2025-03-26';

export class McpManager extends EventEmitter {
  private configs: Record<string, McpServerConfig> = {};
  private runtimes = new Map<string, McpServerRuntime>();
  private stdioClients = new Map<string, ActiveStdioClient>();
  private connectingPromises = new Map<string, Promise<McpServerRuntime>>();
  private httpNextId = 1;

  constructor(initialServers: Record<string, McpServerConfig>) {
    super();
    this.configs = { ...initialServers };
    for (const srv of Object.values(this.configs)) {
      this.runtimes.set(srv.id, {
        id: srv.id,
        name: srv.name,
        type: srv.type,
        enabled: srv.enabled,
        status: 'disconnected',
        tools: [],
        stderr: [],
      });
    }
  }

  public listRuntimes(): McpServerRuntime[] {
    return Array.from(this.runtimes.values())
      .map((rt) => ({
        ...rt,
        tools: [...rt.tools].sort((a, b) => compareAlphaNum(a.name, b.name)),
      }))
      .sort((a, b) => compareAlphaNum(a.name || a.id, b.name || b.id));
  }

  public listAllTools(): McpToolInfo[] {
    const tools: McpToolInfo[] = [];
    for (const rt of this.listRuntimes()) {
      if (rt.enabled && rt.status === 'connected') {
        tools.push(...rt.tools);
      }
    }
    return tools.sort((a, b) => compareAlphaNum(a.namespacedName, b.namespacedName));
  }

  public async syncServers(servers: Record<string, McpServerConfig>): Promise<void> {
    const incomingIds = new Set(Object.keys(servers));
    for (const existingId of Array.from(this.runtimes.keys())) {
      if (!incomingIds.has(existingId)) {
        this.disconnectServer(existingId);
        this.runtimes.delete(existingId);
      }
    }

    this.configs = { ...servers };
    for (const srv of Object.values(servers)) {
      const existing = this.runtimes.get(srv.id);
      if (!srv.enabled) {
        this.disconnectServer(srv.id);
        this.runtimes.set(srv.id, {
          id: srv.id,
          name: srv.name,
          type: srv.type,
          enabled: false,
          status: 'disconnected',
          tools: [],
          stderr: [],
        });
      } else if (!existing) {
        this.runtimes.set(srv.id, {
          id: srv.id,
          name: srv.name,
          type: srv.type,
          enabled: true,
          status: 'disconnected',
          tools: [],
          stderr: [],
        });
      } else {
        existing.name = srv.name;
        existing.type = srv.type;
        existing.enabled = srv.enabled;
      }
    }
    this.emit('update', this.listRuntimes());
  }

  public disconnectServer(serverId: string): void {
    const client = this.stdioClients.get(serverId);
    if (client) {
      for (const p of client.pending.values()) {
        clearTimeout(p.timer);
        p.reject(new Error('MCP server disconnected.'));
      }
      client.pending.clear();
      const proc = client.proc;
      try {
        proc.kill('SIGTERM');
        if (proc.exitCode === null && proc.signalCode === null) {
          const forceKill = setTimeout(() => {
            try {
              if (proc.exitCode === null && proc.signalCode === null) {
                proc.kill('SIGKILL');
              }
            } catch {
              // already exited
            }
          }, 2000);
          forceKill.unref();
        }
      } catch {
        // ignore
      }
      this.stdioClients.delete(serverId);
    }

    const rt = this.runtimes.get(serverId);
    if (rt) {
      rt.status = 'disconnected';
      rt.tools = [];
      rt.error = undefined;
      rt.hint = undefined;
      rt.exitCode = undefined;
    }
    this.emit('update', this.listRuntimes());
  }

  public getServerConfig(serverId: string): McpServerConfig | undefined {
    return this.configs[serverId];
  }

  public findServerByQuery(query: string): McpServerRuntime | null {
    const trimmed = query.trim();
    if (!trimmed) return null;
    const lower = trimmed.toLowerCase();
    const normKebab = sanitizeToolIdentifier(trimmed);
    const normSnake = sanitizeSnakeIdentifier(trimmed);
    return (
      this.listRuntimes().find(
        (rt) =>
          rt.id === trimmed ||
          rt.id.toLowerCase() === lower ||
          rt.name.toLowerCase() === lower ||
          sanitizeToolIdentifier(rt.id) === normKebab ||
          sanitizeToolIdentifier(rt.name) === normKebab ||
          sanitizeSnakeIdentifier(rt.id) === normSnake ||
          sanitizeSnakeIdentifier(rt.name) === normSnake
      ) || null
    );
  }

  public async ensureServerConnected(serverId: string): Promise<McpServerRuntime> {
    const existing = this.runtimes.get(serverId);
    if (existing && existing.status === 'connected') {
      return existing;
    }
    const inflight = this.connectingPromises.get(serverId);
    if (inflight) {
      return inflight;
    }
    const p = this.connectServer(serverId).finally(() => {
      this.connectingPromises.delete(serverId);
    });
    this.connectingPromises.set(serverId, p);
    return p;
  }

  public async connectServer(serverId: string): Promise<McpServerRuntime> {
    const cfg = this.configs[serverId];
    if (!cfg) {
      throw new Error(`MCP server "${serverId}" not found.`);
    }
    this.disconnectServer(serverId);

    const runtime: McpServerRuntime = {
      id: cfg.id,
      name: cfg.name,
      type: cfg.type,
      enabled: true,
      status: 'disconnected',
      tools: [],
      stderr: [],
      lastCheckedAt: Date.now(),
    };
    this.runtimes.set(cfg.id, runtime);

    try {
      if (cfg.type === 'stdio') {
        await this.connectStdio(cfg, runtime);
      } else {
        await this.connectHttp(cfg, runtime);
      }
      runtime.status = 'connected';
      runtime.error = undefined;
      runtime.hint = undefined;
      runtime.authRequired = false;
      runtime.lastCheckedAt = Date.now();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to connect to MCP server.';
      runtime.status = 'error';
      runtime.error = msg;
      runtime.authRequired = false;
      runtime.hint = diagnoseMcpError(msg, cfg, runtime.stderr || []);
      runtime.tools = [];
      const leaked = this.stdioClients.get(cfg.id);
      if (leaked) {
        for (const p of leaked.pending.values()) {
          clearTimeout(p.timer);
          p.reject(new Error('MCP server connection failed.'));
        }
        leaked.pending.clear();
        this.stdioClients.delete(cfg.id);
        try {
          leaked.proc.kill('SIGKILL');
        } catch {
          // already exited
        }
      }
      runtime.lastCheckedAt = Date.now();
    }

    this.emit('update', this.listRuntimes());
    return runtime;
  }

  private async connectStdio(cfg: McpServerConfig, runtime: McpServerRuntime): Promise<void> {
    const expandHome = (val: string) => {
      const withEnv = expandEnvPlaceholders(val);
      return withEnv === '~'
        ? os.homedir()
        : withEnv.startsWith('~/')
          ? path.join(os.homedir(), withEnv.slice(2))
          : withEnv;
    };
    const command = expandHome((cfg.command || '').trim());
    if (!command) {
      throw new Error('stdio MCP server requires a command (e.g. npx, node, python3, or a local script path).');
    }
    if (/[\n\r;&|<>`$]/.test(command)) {
      throw new Error('Invalid characters in MCP command binary.');
    }

    const args = Array.isArray(cfg.args) ? cfg.args.map((a) => expandHome(String(a))) : [];
    const expandedEnv = expandRecordEnv(cfg.env);
    const mergedEnv = getEnrichedEnv({
      RATKING_WORKSPACE: process.cwd(),
      ...expandedEnv,
    });
    const resolvedCmd = findBinaryInPath(command, mergedEnv) || command;
    const proc = spawn(resolvedCmd, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: mergedEnv,
      shell: false,
    });

    const client: ActiveStdioClient = {
      proc,
      nextId: 1,
      buffer: '',
      pending: new Map(),
    };
    this.stdioClients.set(cfg.id, client);

    const pushStderr = (chunk: Buffer) => {
      const lines = chunk
        .toString('utf8')
        .split(/\r?\n/)
        .map((l) => l.trimEnd())
        .filter(Boolean);
      if (lines.length === 0) return;
      runtime.stderr = [...(runtime.stderr || []), ...lines].slice(-30);
    };

    proc.stderr.on('data', pushStderr);

    proc.on('error', (spawnErr: NodeJS.ErrnoException) => {
      const errMsg = spawnErr.code
        ? `spawn ${command} ${spawnErr.code}: ${spawnErr.message}`
        : spawnErr.message;
      for (const p of client.pending.values()) {
        clearTimeout(p.timer);
        p.reject(new Error(errMsg));
      }
      client.pending.clear();
      this.stdioClients.delete(cfg.id);
      const rt = this.runtimes.get(cfg.id);
      if (rt) {
        rt.status = 'error';
        rt.error = errMsg;
        rt.hint = diagnoseMcpError(errMsg, cfg, rt.stderr || []);
        rt.lastCheckedAt = Date.now();
        this.emit('update', this.listRuntimes());
      }
    });

    proc.stdout.on('data', (chunk: Buffer) => {
      client.buffer += chunk.toString('utf8');
      const lines = client.buffer.split('\n');
      client.buffer = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const msg = JSON.parse(trimmed) as {
            id?: number | string;
            method?: string;
            result?: unknown;
            error?: { message?: string };
          };
          if (typeof msg.method === 'string' && msg.id !== undefined) {
            // Server-initiated request: answer so the server never blocks waiting on us.
            const reply =
              msg.method === 'ping'
                ? { jsonrpc: '2.0', id: msg.id, result: {} }
                : msg.method === 'roots/list'
                  ? { jsonrpc: '2.0', id: msg.id, result: { roots: [] } }
                  : {
                      jsonrpc: '2.0',
                      id: msg.id,
                      error: { code: -32601, message: `Method not supported: ${msg.method}` },
                    };
            try {
              proc.stdin.write(`${JSON.stringify(reply)}\n`);
            } catch {
              // process is going away
            }
            continue;
          }
          if (typeof msg.id === 'number' && client.pending.has(msg.id)) {
            const p = client.pending.get(msg.id)!;
            clearTimeout(p.timer);
            client.pending.delete(msg.id);
            if (msg.error) {
              p.reject(new Error(msg.error.message || 'MCP JSON-RPC error'));
            } else {
              p.resolve(msg.result);
            }
          }
        } catch {
          // ignore non-JSON stdout banner lines
        }
      }
    });

    proc.on('exit', (code) => {
      const exitMsg =
        code !== null && code !== 0
          ? `MCP stdio process exited unexpectedly (exit code ${code}).`
          : 'MCP stdio process exited unexpectedly.';
      for (const p of client.pending.values()) {
        clearTimeout(p.timer);
        p.reject(new Error(exitMsg));
      }
      client.pending.clear();
      this.stdioClients.delete(cfg.id);
      const rt = this.runtimes.get(cfg.id);
      if (rt) {
        rt.exitCode = code;
        if (rt.status === 'connected') {
          rt.status = code && code !== 0 ? 'error' : 'disconnected';
          if (code && code !== 0) {
            rt.error = exitMsg;
            rt.hint = diagnoseMcpError(exitMsg, cfg, rt.stderr || []);
          }
          rt.tools = [];
          rt.lastCheckedAt = Date.now();
          this.emit('update', this.listRuntimes());
        }
      }
    });

    await this.sendStdioRpc(
      cfg.id,
      'initialize',
      {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: 'ratking', version: '1.0.0' },
      },
      resolveMcpTimeout(cfg, 'startup')
    );

    // Send initialized notification
    proc.stdin.write(
      `${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`
    );

    const listRes = (await this.sendStdioRpc(
      cfg.id,
      'tools/list',
      {},
      resolveMcpTimeout(cfg, 'catalog')
    )) as {
      tools?: Array<{
        name: string;
        description?: string;
        inputSchema?: Record<string, unknown>;
      }>;
    };

    const serverSlug = sanitizeSnakeIdentifier(cfg.id);
    runtime.tools = (listRes?.tools || [])
      .map((t) => {
        const normalizedToolName = sanitizeToolIdentifier(t.name);
        const toolSnake = sanitizeSnakeIdentifier(t.name);
        return {
          serverId: cfg.id,
          serverName: cfg.name,
          name: normalizedToolName,
          rawName: t.name,
          namespacedName: `mcp__${serverSlug}__${toolSnake}`,
          description: t.description || `MCP tool ${t.name} from ${cfg.name}`,
          inputSchema: sanitizeMcpInputSchema(t.inputSchema),
        };
      })
      .sort((a, b) => compareAlphaNum(a.name, b.name));
  }

  private sendStdioRpc(
    serverId: string,
    method: string,
    params: Record<string, unknown>,
    timeoutMs = 15000,
    signal?: AbortSignal
  ): Promise<unknown> {
    const client = this.stdioClients.get(serverId);
    if (!client) {
      return Promise.reject(new Error(`MCP server "${serverId}" is not connected.`));
    }
    const id = client.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        client.pending.delete(id);
        reject(new Error(`MCP RPC "${method}" timed out after ${Math.round(timeoutMs / 1000)}s.`));
      }, timeoutMs);
      client.pending.set(id, { resolve, reject, timer });
      if (signal) {
        const onAbort = () => {
          if (!client.pending.has(id)) return;
          clearTimeout(timer);
          client.pending.delete(id);
          try {
            client.proc.stdin.write(
              `${JSON.stringify({
                jsonrpc: '2.0',
                method: 'notifications/cancelled',
                params: { requestId: id, reason: 'Cancelled by user.' },
              })}\n`
            );
          } catch {
            // process gone
          }
          reject(new Error('Cancelled by user.'));
        };
        if (signal.aborted) onAbort();
        else signal.addEventListener('abort', onAbort, { once: true });
      }
      const payload = JSON.stringify({ jsonrpc: '2.0', id, method, params });
      try {
        client.proc.stdin.write(`${payload}\n`);
      } catch (err) {
        clearTimeout(timer);
        client.pending.delete(id);
        reject(err instanceof Error ? err : new Error('Failed to write to MCP process stdin.'));
      }
    });
  }

  private async buildHttpHeaders(cfg: McpServerConfig): Promise<Record<string, string>> {
    return expandRecordEnv(cfg.headers);
  }

  private async connectHttp(cfg: McpServerConfig, runtime: McpServerRuntime): Promise<void> {
    if (!cfg.url) throw new Error('HTTP MCP server requires a url.');
    const targetUrl = validateHttpMcpUrl(expandEnvPlaceholders(cfg.url));
    const resolvedHeaders = await this.buildHttpHeaders(cfg);
    this.httpSessions.delete(targetUrl.toString());

    await this.sendHttpRpc(
      targetUrl.toString(),
      resolvedHeaders,
      'initialize',
      {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: 'ratking', version: '1.0.0' },
      },
      resolveMcpTimeout(cfg, 'startup')
    );
    await this.sendHttpNotification(
      targetUrl.toString(),
      resolvedHeaders,
      'notifications/initialized'
    );

    const listRes = (await this.sendHttpRpc(
      targetUrl.toString(),
      resolvedHeaders,
      'tools/list',
      {},
      resolveMcpTimeout(cfg, 'catalog')
    )) as {
      tools?: Array<{
        name: string;
        description?: string;
        inputSchema?: Record<string, unknown>;
      }>;
    };

    const serverSlug = sanitizeSnakeIdentifier(cfg.id);
    runtime.tools = (listRes?.tools || [])
      .map((t) => {
        const normalizedToolName = sanitizeToolIdentifier(t.name);
        const toolSnake = sanitizeSnakeIdentifier(t.name);
        return {
          serverId: cfg.id,
          serverName: cfg.name,
          name: normalizedToolName,
          rawName: t.name,
          namespacedName: `mcp__${serverSlug}__${toolSnake}`,
          description: t.description || `MCP tool ${t.name} from ${cfg.name}`,
          inputSchema: sanitizeMcpInputSchema(t.inputSchema),
        };
      })
      .sort((a, b) => compareAlphaNum(a.name, b.name));
  }

  private httpSessions = new Map<string, string>();

  private async sendHttpNotification(
    url: string,
    headers: Record<string, string>,
    method: string,
    timeoutMs = 10000
  ): Promise<void> {
    const sessionId = this.httpSessions.get(url);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          ...(sessionId ? { 'Mcp-Session-Id': sessionId } : {}),
          ...headers,
        },
        body: JSON.stringify({ jsonrpc: '2.0', method }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      await res.text().catch(() => '');
    } catch {
      // Notifications are best-effort; servers may reject them without breaking tool calls.
    }
  }

  private async sendHttpRpc(
    url: string,
    headers: Record<string, string>,
    method: string,
    params: Record<string, unknown>,
    timeoutMs = 15000
  ): Promise<unknown> {
    const id = this.httpNextId++;
    const sessionId = this.httpSessions.get(url);
    let res: Response;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          ...(sessionId ? { 'Mcp-Session-Id': sessionId } : {}),
          ...headers,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      const cause = (err as { cause?: { code?: string; message?: string } })?.cause;
      if (cause?.code) {
        throw new Error(`${cause.code}: ${cause.message || (err as Error).message}`);
      }
      throw err instanceof Error ? err : new Error('HTTP request to MCP server failed.');
    }

    const newSession = res.headers.get('mcp-session-id');
    if (newSession) this.httpSessions.set(url, newSession);

    if (!res.ok) {
      if (res.status === 404 && sessionId) {
        // Session expired server-side; next connect/initialize will establish a fresh one.
        this.httpSessions.delete(url);
      }
      const errBody = await res.text().catch(() => '');
      const detail = errBody.trim() ? ` — ${errBody.trim().slice(0, 200)}` : '';
      throw new Error(`MCP HTTP server returned ${res.status}${detail}`);
    }

    const text = await res.text();
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    type RpcMsg = { id?: number | string; result?: unknown; error?: { message?: string } };
    // Support both direct JSON responses and Streamable HTTP SSE (`event: message\ndata: {...}`) envelopes
    let parsed: RpcMsg | undefined;
    const body = text.trim();
    if (contentType.includes('text/event-stream') || /^(?:event|data):/m.test(body)) {
      const candidates: RpcMsg[] = [];
      for (const line of body.split(/\r?\n/)) {
        const l = line.trim();
        if (!l.startsWith('data:')) continue;
        const d = l.slice(5).trim();
        if (!d || d === '[DONE]') continue;
        try {
          candidates.push(JSON.parse(d) as RpcMsg);
        } catch {
          // skip malformed event
        }
      }
      parsed =
        candidates.find((c) => c.id === id && (c.result !== undefined || c.error)) ||
        candidates.find((c) => c.result !== undefined || c.error);
    } else if (body) {
      parsed = JSON.parse(body) as RpcMsg;
    }
    if (!parsed) {
      throw new Error(`MCP HTTP server returned no JSON-RPC response for "${method}".`);
    }
    if (parsed.error) {
      throw new Error(parsed.error.message || 'MCP HTTP JSON-RPC error');
    }
    return parsed.result;
  }

  public findTool(requestedName: string): McpToolInfo | null {
    const allTools = this.listAllTools();
    const trimmed = requestedName.trim();
    if (!trimmed) return null;
    const lower = trimmed.toLowerCase();
    const normKebab = sanitizeToolIdentifier(trimmed);
    const normSnake = sanitizeSnakeIdentifier(trimmed);

    // 1. Exact or normalized match against canonical namespacedName (`mcp__server__tool` or legacy `mcp-server-tool`)
    const direct = allTools.find((t) => {
      const legacyKebab = `mcp-${sanitizeToolIdentifier(t.serverId)}-${t.name}`;
      return (
        t.namespacedName === trimmed ||
        t.namespacedName.toLowerCase() === lower ||
        sanitizeToolIdentifier(t.namespacedName) === normKebab ||
        legacyKebab === normKebab ||
        sanitizeSnakeIdentifier(t.namespacedName) === normSnake
      );
    });
    if (direct) return direct;

    // 2. Match `server:tool`, `server.tool`, or `server/tool` conventions
    const sepMatch = trimmed.match(/^([a-zA-Z0-9_-]+)[:./]([a-zA-Z0-9_.-]+)$/);
    if (sepMatch) {
      const srvSlug = sanitizeSnakeIdentifier(sepMatch[1]);
      const toolSlug = sanitizeSnakeIdentifier(sepMatch[2]);
      const byPair = allTools.find(
        (t) =>
          (sanitizeSnakeIdentifier(t.serverId) === srvSlug ||
            sanitizeSnakeIdentifier(t.serverName) === srvSlug) &&
          (sanitizeSnakeIdentifier(t.rawName || t.name) === toolSlug ||
            sanitizeSnakeIdentifier(t.name) === toolSlug)
      );
      if (byPair) return byPair;
    }

    // 3. Match bare MCP tool name if unambiguous (or first connected match)
    const byBare = allTools.find(
      (t) =>
        (t.rawName && t.rawName.toLowerCase() === lower) ||
        t.name === normKebab ||
        sanitizeSnakeIdentifier(t.rawName || t.name) === normSnake
    );
    return byBare || null;
  }

  public inferServerIdFromToolName(requestedName: string): string | null {
    const trimmed = requestedName.trim();
    if (!trimmed) return null;
    const candidates: string[] = [];

    const mcpDunder = trimmed.match(/^mcp__([a-zA-Z0-9_-]+)__/i);
    if (mcpDunder) candidates.push(mcpDunder[1]);

    const sepMatch = trimmed.match(/^([a-zA-Z0-9_-]+)[:./][a-zA-Z0-9_.-]+$/);
    if (sepMatch) candidates.push(sepMatch[1]);

    const kebabMatch = trimmed.match(/^mcp-([a-zA-Z0-9-]+)-/i);
    if (kebabMatch) candidates.push(kebabMatch[1]);

    for (const cand of candidates) {
      const rt = this.findServerByQuery(cand);
      if (rt) return rt.id;
    }

    // Prefix match against configured server IDs for legacy `mcp-<server-with-hyphens>-<tool>`
    const normReq = sanitizeSnakeIdentifier(trimmed);
    if (normReq.startsWith('mcp_')) {
      const rest = normReq.slice(4);
      const sorted = this.listRuntimes().sort(
        (a, b) => sanitizeSnakeIdentifier(b.id).length - sanitizeSnakeIdentifier(a.id).length
      );
      for (const rt of sorted) {
        const slug = sanitizeSnakeIdentifier(rt.id);
        if (rest.startsWith(`${slug}_`)) return rt.id;
      }
    }
    return null;
  }

  public async callTool(
    namespacedName: string,
    args: Record<string, unknown>,
    signal?: AbortSignal
  ): Promise<string> {
    if (signal?.aborted) {
      throw new Error('Cancelled by user.');
    }
    let match = this.findTool(namespacedName);
    if (!match) {
      const inferredServerId = this.inferServerIdFromToolName(namespacedName);
      if (inferredServerId) {
        const srvCfg = this.configs[inferredServerId];
        if (srvCfg && srvCfg.enabled) {
          const rt = await this.ensureServerConnected(inferredServerId);
          if (rt.status === 'connected') {
            match = this.findTool(namespacedName);
          } else if (rt.error) {
            throw new Error(
              `MCP server "${rt.name}" failed to connect on demand: ${rt.error}${rt.hint ? ` (${rt.hint})` : ''}`
            );
          }
        }
      }
    }
    if (!match) {
      const connectedNames = this.listAllTools()
        .slice(0, 20)
        .map((t) => t.namespacedName);
      const disconnectedServers = this.listRuntimes()
        .filter((r) => r.enabled && r.status !== 'connected')
        .map((r) => r.id);
      const hintParts: string[] = [];
      if (connectedNames.length > 0) {
        hintParts.push(`Connected MCP tools: ${connectedNames.join(', ')}`);
      }
      if (disconnectedServers.length > 0) {
        hintParts.push(
          `Disconnected MCP servers (call manage_mcp with action="connect" first): ${disconnectedServers.join(', ')}`
        );
      }
      throw new Error(
        `MCP tool "${namespacedName}" is not currently available.${hintParts.length > 0 ? ` ${hintParts.join(' | ')}` : ''}`
      );
    }
    const cfg = this.configs[match.serverId];
    if (!cfg) {
      throw new Error(`MCP server "${match.serverId}" configuration not found.`);
    }

    const wireName = match.rawName || match.name;
    const execTimeout = resolveMcpTimeout(cfg, 'execution');
    const rpcPromise =
      cfg.type === 'stdio'
        ? this.sendStdioRpc(
            cfg.id,
            'tools/call',
            { name: wireName, arguments: args },
            execTimeout,
            signal
          )
        : this.sendHttpRpc(
            validateHttpMcpUrl(expandEnvPlaceholders(cfg.url || '')).toString(),
            await this.buildHttpHeaders(cfg),
            'tools/call',
            { name: wireName, arguments: args },
            execTimeout
          );

    const result = signal
      ? await new Promise<unknown>((resolve, reject) => {
          if (signal.aborted) {
            reject(new Error('Cancelled by user.'));
            return;
          }
          const onAbort = () => reject(new Error('Cancelled by user.'));
          signal.addEventListener('abort', onAbort, { once: true });
          rpcPromise.then(
            (val) => {
              signal.removeEventListener('abort', onAbort);
              resolve(val);
            },
            (err) => {
              signal.removeEventListener('abort', onAbort);
              reject(err);
            }
          );
        })
      : await rpcPromise;

    if (typeof result === 'string') return result;
    const obj = result as
      | {
          isError?: boolean;
          content?: Array<{
            type?: string;
            text?: string;
            mimeType?: string;
            data?: string;
            resource?: { uri?: string; text?: string; mimeType?: string };
          }>;
        }
      | undefined;
    if (obj && Array.isArray(obj.content)) {
      const text = obj.content
        .map((c) => {
          if (typeof c.text === 'string') return c.text;
          if (c.type === 'resource' && c.resource) {
            return typeof c.resource.text === 'string'
              ? c.resource.text
              : `[resource ${c.resource.uri || ''} ${c.resource.mimeType || ''}]`;
          }
          if (typeof c.data === 'string' && c.data.length > 512) {
            return `[${c.type || 'binary'} content omitted: ${c.mimeType || 'unknown type'}, ${c.data.length.toLocaleString()} base64 chars]`;
          }
          return JSON.stringify(c);
        })
        .join('\n');
      if (obj.isError) {
        throw new Error(`MCP tool "${wireName}" reported an error: ${text || '(no details)'}`);
      }
      return text;
    }
    if (obj?.isError) {
      throw new Error(`MCP tool "${wireName}" reported an error: ${JSON.stringify(result)}`);
    }
    return JSON.stringify(result, null, 2);
  }

  public shutdownAll(): void {
    for (const id of Array.from(this.stdioClients.keys())) {
      this.disconnectServer(id);
    }
  }
}
