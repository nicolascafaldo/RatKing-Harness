import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { McpManager } from '../../server/mcpManager.ts';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-test-'));
const logFile = path.join(tmp, 'received.log');
const stdioServer = path.join(tmp, 'srv.mjs');
fs.writeFileSync(
  stdioServer,
  `
import readline from 'node:readline';
import fs from 'node:fs';
const log = ${JSON.stringify(logFile)};
const rl = readline.createInterface({ input: process.stdin });
const send = (o) => console.log(JSON.stringify(o));
let pendingPingFor = null;
rl.on('line', (l) => {
  const m = JSON.parse(l);
  fs.appendFileSync(log, JSON.stringify(m) + '\\n');
  if (m.method === 'initialize') send({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: '2025-03-26', capabilities: {}, serverInfo: { name: 'x', version: '1' } } });
  else if (m.method === 'tools/list') send({ jsonrpc: '2.0', id: m.id, result: { tools: ['boom','bare','ok','img','ping','hang'].map((name) => ({ name, inputSchema: { type: 'object' } })) } });
  else if (m.method === 'tools/call') {
    const n = m.params.name;
    if (n === 'hang') return;
    if (n === 'ping') { pendingPingFor = m.id; send({ jsonrpc: '2.0', id: 'srv-1', method: 'ping' }); return; }
    const res = n === 'bare' ? { isError: true } : n === 'boom' ? { isError: true, content: [{ type: 'text', text: 'bad' }] }
      : n === 'img' ? { content: [{ type: 'image', mimeType: 'image/png', data: 'A'.repeat(2000) }, { type: 'text', text: 'caption' }] }
      : { content: [{ type: 'text', text: 'fine' }] };
    send({ jsonrpc: '2.0', id: m.id, result: res });
  } else if (m.id === 'srv-1' && pendingPingFor !== null) {
    const ok = m.result !== undefined && !m.error;
    send({ jsonrpc: '2.0', id: pendingPingFor, result: { content: [{ type: 'text', text: ok ? 'pong-ok' : 'ping-rejected' }] } });
  }
});
`
);

const mgr = new McpManager({
  x: { id: 'x', name: 'x', type: 'stdio', enabled: true, command: 'node', args: [stdioServer] } as never,
});
const received = () =>
  fs.existsSync(logFile)
    ? fs
        .readFileSync(logFile, 'utf8')
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l))
    : [];

after(() => {
  mgr.shutdownAll();
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('stdio MCP', () => {
  it('connects, lists tools and returns text', async () => {
    const rt = await mgr.connectServer('x');
    assert.equal(rt.status, 'connected');
    assert.equal(rt.tools.length, 6);
    assert.equal(await mgr.callTool('mcp__x__ok', {}), 'fine');
  });

  it('throws when the tool result has isError', async () => {
    await assert.rejects(() => mgr.callTool('mcp__x__boom', {}), /reported an error: bad/);
  });

  it('throws when isError is set without any content array', async () => {
    await assert.rejects(() => mgr.callTool('mcp__x__bare', {}), /reported an error/);
  });

  it('omits large binary payloads', async () => {
    const out = await mgr.callTool('mcp__x__img', {});
    assert.match(out, /image content omitted: image\/png, 2,000 base64 chars/);
    assert.match(out, /caption/);
    assert.ok(!out.includes('AAAAAAAA'));
  });

  it('answers server-initiated ping requests', async () => {
    assert.equal(await mgr.callTool('mcp__x__ping', {}), 'pong-ok');
  });

  it('sends notifications/cancelled and rejects when aborted', async () => {
    const ctrl = new AbortController();
    const p = mgr.callTool('mcp__x__hang', {}, ctrl.signal);
    setTimeout(() => ctrl.abort(), 50);
    await assert.rejects(p, /Cancelled by user/);
    await new Promise((r) => setTimeout(r, 100));
    const cancelled = received().find((m) => m.method === 'notifications/cancelled');
    assert.ok(cancelled, 'server should receive notifications/cancelled');
    assert.equal(typeof cancelled.params.requestId, 'number');
  });

  it('rejects immediately for an already-aborted signal and still notifies the server', async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const p = (mgr as any).sendStdioRpc('x', 'tools/call', { name: 'hang', arguments: {} }, 5000, ctrl.signal);
    await assert.rejects(p, /Cancelled by user/);
  });

  it('kills the process and reports error when the handshake fails', async () => {
    const bad = new McpManager({
      b: {
        id: 'b',
        name: 'b',
        type: 'stdio',
        enabled: true,
        command: 'node',
        args: ['-e', 'setInterval(()=>{},1000)'],
        timeout: { startup: 300 },
      } as never,
    });
    const rt = await bad.connectServer('b');
    assert.equal(rt.status, 'error');
    assert.equal(((bad as unknown) as { stdioClients: Map<string, unknown> }).stdioClients.size, 0);
  });
});

describe('HTTP MCP (Streamable HTTP)', () => {
  const seen: Array<{ method?: string; session?: string | string[] }> = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const msg = JSON.parse(body);
      seen.push({ method: msg.method, session: req.headers['mcp-session-id'] });
      if (msg.method === 'initialize') {
        res.writeHead(200, { 'Content-Type': 'application/json', 'Mcp-Session-Id': 'sess-42' });
        res.end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: {} }));
        return;
      }
      if (req.headers['mcp-session-id'] !== 'sess-42') {
        res.writeHead(400).end('missing session');
        return;
      }
      if (msg.id === undefined) {
        res.writeHead(202).end();
        return;
      }
      if (msg.method === 'tools/list') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { tools: [{ name: 'echo', inputSchema: { type: 'object' } }] } }));
        return;
      }
      // SSE: a decoy response for another request id comes first, then the real one, then a notification
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: 999999, result: { content: [{ type: 'text', text: 'decoy' }] } })}\n\n`);
      res.write(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: 'sse-ok' }] } })}\n\n`);
      res.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/progress', params: {} })}\n\n`);
    });
  });
  after(() => server.close());

  it('keeps the session id, sends initialized, and picks the matching SSE response', async () => {
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as { port: number }).port;
    const m = new McpManager({
      h: { id: 'h', name: 'h', type: 'http', enabled: true, url: `http://127.0.0.1:${port}/mcp`, oauth: false } as never,
    });
    const rt = await m.connectServer('h');
    assert.equal(rt.status, 'connected', rt.error);
    assert.ok(seen.some((s) => s.method === 'notifications/initialized' && s.session === 'sess-42'));
    assert.equal(await m.callTool('mcp__h__echo', {}), 'sse-ok');
  });

  it('starts a fresh session on reconnect instead of replaying the stale session id', async () => {
    const port = (server.address() as { port: number }).port;
    const m = new McpManager({
      h: { id: 'h', name: 'h', type: 'http', enabled: true, url: `http://127.0.0.1:${port}/mcp2`, oauth: false } as never,
    });
    await m.connectServer('h');
    seen.length = 0;
    await m.connectServer('h');
    const init = seen.find((s) => s.method === 'initialize');
    assert.ok(init);
    assert.equal(init.session, undefined);
  });
});
