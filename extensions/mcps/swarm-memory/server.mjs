#!/usr/bin/env node
/**
 * RatKing Swarm Memory — Zero-dependency offline stdio MCP server.
 * Persists shared architectural facts, gotchas, and decisions across swarm runs
 * inside <workspace>/.swarm/memory.json.
 */

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

const PROTOCOL_VERSION = '2025-03-26';
const WORKSPACE = path.resolve(process.env.RATKING_WORKSPACE || process.cwd());
const MEMORY_PATH = path.join(WORKSPACE, '.swarm', 'memory.json');

const TOOLS = [
  {
    name: 'save_fact',
    description:
      'Persist a concise architectural fact, gotcha, build/test command, or swarm decision to .swarm/memory.json so future swarm agents inherit it.',
    inputSchema: {
      type: 'object',
      properties: {
        key: {
          type: 'string',
          description: 'Short unique slug key (e.g. "test-command", "auth-flow")',
        },
        value: {
          type: 'string',
          description: 'Concise verified fact or decision (1-3 sentences)',
        },
        tags: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional keyword tags for search',
        },
      },
      required: ['key', 'value'],
    },
  },
  {
    name: 'query_facts',
    description:
      'Search persisted cross-swarm memory facts by keyword, key, or tag.',
    inputSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Case-insensitive keyword to search keys, values, and tags',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'list_facts',
    description: 'List all persisted cross-swarm memory facts stored for this workspace.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'delete_fact',
    description: 'Delete an outdated or incorrect fact from cross-swarm memory by key.',
    inputSchema: {
      type: 'object',
      properties: {
        key: {
          type: 'string',
          description: 'Exact fact key to remove',
        },
      },
      required: ['key'],
    },
  },
];

function loadStore() {
  try {
    if (!fs.existsSync(MEMORY_PATH)) return {};
    const parsed = JSON.parse(fs.readFileSync(MEMORY_PATH, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function saveStore(store) {
  fs.mkdirSync(path.dirname(MEMORY_PATH), { recursive: true });
  const tmp = `${MEMORY_PATH}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(store, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, MEMORY_PATH);
}

function normalizeKey(raw) {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

function handleToolCall(name, args) {
  const store = loadStore();

  if (name === 'save_fact') {
    const key = normalizeKey(args?.key);
    const value = String(args?.value || '').trim().slice(0, 2000);
    if (!key || !value) {
      return {
        isError: true,
        content: [{ type: 'text', text: 'Both "key" and "value" are required.' }],
      };
    }
    const tags = Array.isArray(args?.tags)
      ? args.tags.map((t) => String(t).trim().toLowerCase()).filter(Boolean).slice(0, 8)
      : [];
    store[key] = {
      value,
      tags,
      updatedAt: new Date().toISOString(),
    };
    saveStore(store);
    return {
      content: [
        {
          type: 'text',
          text: `Saved swarm memory fact "${key}"${tags.length ? ` [${tags.join(', ')}]` : ''}.`,
        },
      ],
    };
  }

  if (name === 'query_facts') {
    const q = String(args?.query || '').trim().toLowerCase();
    const entries = Object.entries(store).filter(([k, entry]) => {
      if (!q) return true;
      const hay = `${k} ${entry?.value || ''} ${(entry?.tags || []).join(' ')}`.toLowerCase();
      return hay.includes(q);
    });
    if (entries.length === 0) {
      return {
        content: [{ type: 'text', text: `No swarm memory facts matched "${q}".` }],
      };
    }
    const text = entries
      .map(
        ([k, e]) =>
          `- **${k}**${e.tags?.length ? ` [${e.tags.join(', ')}]` : ''}: ${e.value}`
      )
      .join('\n');
    return { content: [{ type: 'text', text }] };
  }

  if (name === 'list_facts') {
    const entries = Object.entries(store);
    if (entries.length === 0) {
      return {
        content: [{ type: 'text', text: 'Swarm memory is empty (.swarm/memory.json).' }],
      };
    }
    const text = entries
      .map(
        ([k, e]) =>
          `- **${k}**${e.tags?.length ? ` [${e.tags.join(', ')}]` : ''}: ${e.value}`
      )
      .join('\n');
    return { content: [{ type: 'text', text }] };
  }

  if (name === 'delete_fact') {
    const key = normalizeKey(args?.key);
    if (!key || !store[key]) {
      return {
        content: [{ type: 'text', text: `Fact "${key || args?.key || ''}" not found.` }],
      };
    }
    delete store[key];
    saveStore(store);
    return {
      content: [{ type: 'text', text: `Deleted swarm memory fact "${key}".` }],
    };
  }

  return {
    isError: true,
    content: [{ type: 'text', text: `Unknown tool: ${name}` }],
  };
}

function send(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

const rl = readline.createInterface({ input: process.stdin, terminal: false });
rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let req;
  try {
    req = JSON.parse(trimmed);
  } catch {
    return;
  }
  const { id, method, params } = req;
  if (method === 'notifications/initialized' || method === 'notifications/cancelled') {
    return;
  }
  if (id === undefined) return;

  if (method === 'initialize') {
    send({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: { name: 'ratking-swarm-memory', version: '1.0.0' },
      },
    });
    return;
  }

  if (method === 'ping') {
    send({ jsonrpc: '2.0', id, result: {} });
    return;
  }

  if (method === 'tools/list') {
    send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
    return;
  }

  if (method === 'tools/call') {
    const result = handleToolCall(params?.name, params?.arguments || {});
    send({ jsonrpc: '2.0', id, result });
    return;
  }

  send({
    jsonrpc: '2.0',
    id,
    error: { code: -32601, message: `Method not found: ${method}` },
  });
});
