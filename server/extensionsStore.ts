import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import YAML from 'yaml';
import {
  BUILTIN_TOOL_CATALOG,
  compareAlphaNum,
  normalizeUniversalName,
  type CustomSlashCommand,
  type CustomToolDefinition,
  type ExtensionsPaths,
  type LifecycleHookConfig,
  type LifecycleHookEvent,
  type McpServerConfig,
} from '../shared/harnessTypes.ts';
import { getEnrichedEnv } from './hostEnvironment.ts';

const BUILTIN_TOOL_NAMES = new Set(BUILTIN_TOOL_CATALOG.map((t) => t.name));

export function getExtensionsPaths(): ExtensionsPaths {
  const rawRoot = process.env.LLAMERO_EXTENSIONS_DIR?.trim();
  const rootDir = rawRoot
    ? path.resolve(
        rawRoot.startsWith('~/') ? path.join(os.homedir(), rawRoot.slice(2)) : rawRoot
      )
    : path.resolve(process.cwd(), 'extensions');
  const configFile = path.resolve(process.cwd(), 'llamero.jsonc');
  return {
    configFile,
    rootDir,
    mcpsDir: path.join(rootDir, 'mcps'),
    toolsDir: path.join(rootDir, 'tools'),
    pluginsDir: path.join(rootDir, 'plugins'),
  };
}

/**
 * Strip // line comments, /* block comments *\/, and trailing commas from JSONC
 * without touching string literals (e.g. "http://127.0.0.1:8787/mcp").
 */
export function parseJsonc(raw: string): unknown {
  let out = '';
  let inString = false;
  let escaped = false;
  let i = 0;
  while (i < raw.length) {
    const ch = raw[i];
    const next = raw[i + 1];
    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      i++;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      i++;
      continue;
    }
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < raw.length && raw[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < raw.length && !(raw[i] === '*' && raw[i + 1] === '/')) i++;
      i += 2;
      continue;
    }
    out += ch;
    i++;
  }
  // Remove trailing commas before } or ]
  const cleaned = out.replace(/,\s*([}\]])/g, '$1');
  return JSON.parse(cleaned);
}

export interface LlameroJsoncData {
  mcp: Record<string, McpServerConfig>;
  plugins: CustomSlashCommand[];
  disabledTools?: string[];
  hooks?: LifecycleHookConfig[];
}

export function writeLlameroJsonc(
  configFile: string,
  data: {
    mcp: Record<string, McpServerConfig>;
    plugins: CustomSlashCommand[];
    disabledTools: string[];
    hooks?: LifecycleHookConfig[];
  }
): void {
  const existingJsonc = data.hooks === undefined ? readLlameroJsonc(configFile) : null;
  const existingHooks = data.hooks !== undefined ? data.hooks : existingJsonc?.hooks;
  const mcpBlock: Record<string, Record<string, unknown>> = {};
  const sortedMcpEntries = Object.entries(data.mcp).sort(([a], [b]) => compareAlphaNum(a, b));
  for (const [rawId, srv] of sortedMcpEntries) {
    const id = sanitizeId(rawId, 'mcp');
    const normName = sanitizeId(srv.name || id, 'mcp');
    mcpBlock[id] =
      srv.type === 'http'
        ? {
            type: 'http',
            name: normName,
            enabled: srv.enabled,
            url: srv.url || '',
            ...(srv.headers && Object.keys(srv.headers).length > 0 ? { headers: srv.headers } : {}),
            ...(srv.oauth !== undefined ? { oauth: srv.oauth } : {}),
            ...(srv.timeout !== undefined ? { timeout: srv.timeout } : {}),
          }
        : {
            type: 'stdio',
            name: normName,
            enabled: srv.enabled,
            command: srv.command || '',
            args: srv.args || [],
            ...(srv.env && Object.keys(srv.env).length > 0 ? { env: srv.env } : {}),
            ...(srv.timeout !== undefined ? { timeout: srv.timeout } : {}),
          };
  }

  const pluginsBlock: Record<string, { description: string; promptTemplate: string }> = {};
  const sortedPlugins = [...data.plugins].sort((a, b) => compareAlphaNum(a.name, b.name));
  for (const cmd of sortedPlugins) {
    // Only inline short user-defined plugins; large SKILL.md directories live in extensions/plugins/
    if (cmd.promptTemplate.length <= 1200) {
      const normCmdName = sanitizeId(cmd.name, 'cmd');
      pluginsBlock[normCmdName] = {
        description: cmd.description,
        promptTemplate: cmd.promptTemplate,
      };
    }
  }

  const sortedDisabled = [...new Set(data.disabledTools)].sort(compareAlphaNum);

  const payload: Record<string, unknown> = {
    mcp: mcpBlock,
    plugins: pluginsBlock,
    disabledTools: sortedDisabled,
  };
  if (existingHooks && existingHooks.length > 0) {
    payload.hooks = existingHooks;
  }

  const body = JSON.stringify(payload, null, 2);

  const header = [
    '// RatKing configuration (JSONC — comments allowed)',
    '// Add local MCP servers under "mcp" and slash command plugins under "plugins",',
    '// or drop files directly into extensions/mcps, extensions/tools, and extensions/plugins.',
    '',
  ].join('\n');

  fs.writeFileSync(configFile, `${header}${body}\n`, 'utf8');
}

function parseMcpTimeout(raw: unknown): McpServerConfig['timeout'] {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return raw;
  }
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const t = raw as Record<string, unknown>;
    const out: { startup?: number; catalog?: number; execution?: number } = {};
    if (typeof t.startup === 'number' && Number.isFinite(t.startup) && t.startup > 0) {
      out.startup = t.startup;
    }
    if (typeof t.catalog === 'number' && Number.isFinite(t.catalog) && t.catalog > 0) {
      out.catalog = t.catalog;
    }
    if (typeof t.execution === 'number' && Number.isFinite(t.execution) && t.execution > 0) {
      out.execution = t.execution;
    }
    if (Object.keys(out).length > 0) return out;
  }
  return undefined;
}

function unwrapMcpMap(source: Record<string, unknown>): Record<string, unknown> {
  // Support Llamero nested `"mcp": { "servers": { ... } }` as well as flat `"mcp": { "id": { ... } }`
  if (
    source.servers &&
    typeof source.servers === 'object' &&
    !Array.isArray(source.servers) &&
    typeof source.command !== 'string' &&
    !Array.isArray(source.command) &&
    typeof source.url !== 'string'
  ) {
    return source.servers as Record<string, unknown>;
  }
  return source;
}

function parseMcpServerEntries(
  mapSource: Record<string, unknown>,
  baseDir: string
): McpServerConfig[] {
  const results: McpServerConfig[] = [];
  for (const [key, val] of Object.entries(mapSource)) {
    if (!val || typeof val !== 'object' || Array.isArray(val)) continue;
    const obj = val as Record<string, unknown>;
    const hasUrl = typeof obj.url === 'string' && obj.url.trim().length > 0;
    const hasCmd =
      (typeof obj.command === 'string' && obj.command.trim().length > 0) ||
      (Array.isArray(obj.command) && obj.command.length > 0);
    if (!hasUrl && !hasCmd) continue;

    const id = sanitizeId(typeof obj.id === 'string' && obj.id.trim() ? obj.id : key, 'mcp');
    const name = sanitizeId(typeof obj.name === 'string' && obj.name.trim() ? obj.name : id, 'mcp');
    const enabled = obj.enabled !== false;
    const timeout = parseMcpTimeout(obj.timeout);

    if (hasUrl && !hasCmd) {
      const headers =
        obj.headers && typeof obj.headers === 'object' && !Array.isArray(obj.headers)
          ? Object.fromEntries(
              Object.entries(obj.headers as Record<string, unknown>).map(([k, v]) => [k, String(v)])
            )
          : undefined;
      let oauthCfg: McpServerConfig['oauth'];
      if (typeof obj.oauth === 'boolean') {
        oauthCfg = obj.oauth;
      } else if (obj.oauth && typeof obj.oauth === 'object' && !Array.isArray(obj.oauth)) {
        const o = obj.oauth as Record<string, unknown>;
        oauthCfg = {
          ...(typeof o.clientId === 'string' && o.clientId.trim() ? { clientId: o.clientId.trim() } : {}),
          ...(typeof o.clientSecret === 'string' && o.clientSecret.trim() ? { clientSecret: o.clientSecret.trim() } : {}),
          ...(typeof o.scope === 'string' && o.scope.trim() ? { scope: o.scope.trim() } : {}),
          ...(typeof o.authorizationUrl === 'string' && o.authorizationUrl.trim() ? { authorizationUrl: o.authorizationUrl.trim() } : {}),
          ...(typeof o.tokenUrl === 'string' && o.tokenUrl.trim() ? { tokenUrl: o.tokenUrl.trim() } : {}),
        };
      }
      results.push({
        id,
        name,
        type: 'http',
        enabled,
        url: String(obj.url).trim(),
        ...(headers && Object.keys(headers).length > 0 ? { headers } : {}),
        ...(oauthCfg !== undefined ? { oauth: oauthCfg } : {}),
        ...(timeout !== undefined ? { timeout } : {}),
      });
    } else {
      // Support both command: "npx" + args: [...] AND array-style command: ["python3", "/path/server.py"]
      let cmdStr = '';
      let argList: string[] = [];
      if (Array.isArray(obj.command)) {
        const parts = obj.command.map(String);
        cmdStr = resolveRelativeTo(baseDir, parts[0] || '');
        argList = parts.slice(1).map((a) => resolveRelativeTo(baseDir, a));
      } else {
        cmdStr = resolveRelativeTo(baseDir, String(obj.command).trim());
        argList = Array.isArray(obj.args)
          ? obj.args.map((a) => resolveRelativeTo(baseDir, String(a)))
          : [];
      }
      const rawEnv =
        (obj.env && typeof obj.env === 'object' && !Array.isArray(obj.env)
          ? (obj.env as Record<string, unknown>)
          : null) ||
        (obj.environment && typeof obj.environment === 'object' && !Array.isArray(obj.environment)
          ? (obj.environment as Record<string, unknown>)
          : null);
      const env = rawEnv
        ? Object.fromEntries(
            Object.entries(rawEnv).map(([k, v]) => [k, resolveRelativeTo(baseDir, String(v))])
          )
        : undefined;
      results.push({
        id,
        name,
        type: 'stdio',
        enabled,
        command: cmdStr,
        args: argList,
        ...(env && Object.keys(env).length > 0 ? { env } : {}),
        ...(timeout !== undefined ? { timeout } : {}),
      });
    }
  }
  return results;
}

export function readLlameroJsonc(configFile: string): LlameroJsoncData {
  if (!fs.existsSync(configFile)) {
    return { mcp: {}, plugins: [] };
  }
  try {
    const parsed = parseJsonc(fs.readFileSync(configFile, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { mcp: {}, plugins: [] };
    }
    const root = parsed as Record<string, unknown>;
    const baseDir = path.dirname(configFile);
    const mcp: Record<string, McpServerConfig> = {};

    const rawMcpSource =
      (root.mcp && typeof root.mcp === 'object' && !Array.isArray(root.mcp)
        ? (root.mcp as Record<string, unknown>)
        : null) ||
      (root.mcpServers && typeof root.mcpServers === 'object' && !Array.isArray(root.mcpServers)
        ? (root.mcpServers as Record<string, unknown>)
        : null) ||
      (root.servers && typeof root.servers === 'object' && !Array.isArray(root.servers)
        ? (root.servers as Record<string, unknown>)
        : null);

    if (rawMcpSource) {
      const parsedEntries = parseMcpServerEntries(unwrapMcpMap(rawMcpSource), baseDir).sort((a, b) =>
        compareAlphaNum(a.id, b.id)
      );
      for (const srv of parsedEntries) {
        mcp[srv.id] = srv;
      }
    }

    const plugins: CustomSlashCommand[] = [];
    if (root.plugins && typeof root.plugins === 'object' && !Array.isArray(root.plugins)) {
      for (const [key, val] of Object.entries(root.plugins as Record<string, unknown>)) {
        const cleanName = sanitizeId(key, 'cmd');
        if (!cleanName) continue;
        if (typeof val === 'string' && val.trim()) {
          plugins.push({
            id: `plugin-${cleanName}`,
            name: cleanName,
            description: `Run /${cleanName} plugin`,
            promptTemplate: val.trim(),
          });
        } else if (val && typeof val === 'object' && !Array.isArray(val)) {
          const obj = val as Record<string, unknown>;
          const prompt = typeof obj.promptTemplate === 'string'
            ? obj.promptTemplate.trim()
            : typeof obj.prompt === 'string'
              ? obj.prompt.trim()
              : '';
          if (!prompt) continue;
          plugins.push({
            id: `plugin-${cleanName}`,
            name: cleanName,
            description:
              typeof obj.description === 'string' && obj.description.trim()
                ? obj.description.trim()
                : `Run /${cleanName} plugin`,
            promptTemplate: prompt,
          });
        }
      }
    }

    plugins.sort((a, b) => compareAlphaNum(a.name, b.name));

    const disabledTools = Array.isArray(root.disabledTools)
      ? root.disabledTools
          .filter((x): x is string => typeof x === 'string')
          .map((x) => normalizeUniversalName(x, x))
          .sort(compareAlphaNum)
      : undefined;

    const validHookEvents = new Set<LifecycleHookEvent>([
      'PreToolUse',
      'PostToolUse',
      'SessionStart',
      'TurnComplete',
    ]);
    const hooks: LifecycleHookConfig[] | undefined = Array.isArray(root.hooks)
      ? root.hooks
          .filter((h): h is Record<string, unknown> => Boolean(h && typeof h === 'object' && !Array.isArray(h)))
          .map((h, idx) => {
            const event = validHookEvents.has(h.event as LifecycleHookEvent)
              ? (h.event as LifecycleHookEvent)
              : null;
            const command = typeof h.command === 'string' ? h.command.trim() : '';
            if (!event || !command) return null;
            const id = sanitizeId(typeof h.id === 'string' ? h.id : `hook-${idx + 1}`, `hook-${idx + 1}`);
            return {
              id,
              event,
              ...(typeof h.matcher === 'string' && h.matcher.trim() ? { matcher: h.matcher.trim() } : {}),
              command,
              enabled: h.enabled !== false,
              ...(typeof h.timeoutMs === 'number' && Number.isFinite(h.timeoutMs)
                ? { timeoutMs: Math.max(500, Math.min(60_000, Math.round(h.timeoutMs))) }
                : {}),
              ...(typeof h.description === 'string' && h.description.trim()
                ? { description: h.description.trim() }
                : {}),
            } as LifecycleHookConfig;
          })
          .filter((h): h is LifecycleHookConfig => h !== null)
      : undefined;

    return {
      mcp,
      plugins,
      disabledTools,
      ...(hooks ? { hooks } : {}),
    };
  } catch {
    return { mcp: {}, plugins: [] };
  }
}

export function ensureExtensionsDirs(): ExtensionsPaths {
  const paths = getExtensionsPaths();
  fs.mkdirSync(paths.rootDir, { recursive: true });
  fs.mkdirSync(paths.mcpsDir, { recursive: true });
  fs.mkdirSync(paths.toolsDir, { recursive: true });
  fs.mkdirSync(paths.pluginsDir, { recursive: true });

  if (!fs.existsSync(paths.configFile)) {
    writeLlameroJsonc(paths.configFile, {
      mcp: {},
      plugins: [],
      disabledTools: [],
    });
  }

  const readmePath = path.join(paths.rootDir, 'README.md');
  if (!fs.existsSync(readmePath)) {
    fs.writeFileSync(
      readmePath,
      [
        '# RatKing Extensions',
        '',
        '- **Main config**: `../llamero.jsonc`',
        '- **MCP servers**: `./mcps/`',
        '- **Custom tools**: `./tools/`',
        '- **Plugins**: `./plugins/` (one `<name>/SKILL.md` folder per slash command)',
        '',
      ].join('\n'),
      'utf8'
    );
  }
  return paths;
}

function sanitizeId(raw: string, fallbackPrefix: string): string {
  const cleaned = normalizeUniversalName(raw, '');
  return cleaned || `${fallbackPrefix}-${Date.now()}`;
}

function sanitizeToolName(raw: string): string {
  const safe = normalizeUniversalName(raw, 'custom-tool');
  return BUILTIN_TOOL_NAMES.has(safe) ? `ext-${safe}` : safe;
}

function resolveRelativeTo(baseDir: string, val: string): string {
  if (val.startsWith('./') || val.startsWith('../')) {
    return path.resolve(baseDir, val);
  }
  if (val === '~') return os.homedir();
  if (val.startsWith('~/')) return path.join(os.homedir(), val.slice(2));
  return val;
}

// ---------------------------------------------------------------------------
// 1. MCP Servers (extensions/mcps/)
// ---------------------------------------------------------------------------

function parseMcpJsonFile(filePath: string): McpServerConfig[] {
  let parsed: unknown;
  try {
    parsed = parseJsonc(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return [];
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return [];
  const root = parsed as Record<string, unknown>;
  const fileDir = path.dirname(filePath);
  const fileStem = path.basename(filePath).replace(/\.jsonc?$/i, '');
  const fallbackKey =
    fileStem.toLowerCase() === 'mcp' ? path.basename(fileDir) : fileStem;

  let mapSource: Record<string, unknown>;
  if (root.mcp && typeof root.mcp === 'object' && !Array.isArray(root.mcp)) {
    mapSource = unwrapMcpMap(root.mcp as Record<string, unknown>);
  } else if (root.mcpServers && typeof root.mcpServers === 'object' && !Array.isArray(root.mcpServers)) {
    mapSource = root.mcpServers as Record<string, unknown>;
  } else if (root.servers && typeof root.servers === 'object' && !Array.isArray(root.servers)) {
    mapSource = root.servers as Record<string, unknown>;
  } else if (
    typeof root.command === 'string' ||
    Array.isArray(root.command) ||
    typeof root.url === 'string'
  ) {
    mapSource = {
      [typeof root.id === 'string' && root.id.trim() ? root.id.trim() : fallbackKey]: root,
    };
  } else {
    mapSource = root;
  }

  return parseMcpServerEntries(mapSource, fileDir);
}

export function scanMcpServersFromDir(mcpsDir: string): Record<string, McpServerConfig> {
  if (!fs.existsSync(mcpsDir)) return {};
  const out: Record<string, McpServerConfig> = {};
  const entries = fs.readdirSync(mcpsDir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name)
  );

  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const full = path.join(mcpsDir, entry.name);
    if (entry.isFile() && /\.jsonc?$/i.test(entry.name)) {
      for (const srv of parseMcpJsonFile(full)) {
        out[srv.id] = srv;
      }
    } else if (entry.isDirectory()) {
      for (const candidate of ['mcp.jsonc', 'mcp.json']) {
        const nestedMcp = path.join(full, candidate);
        if (fs.existsSync(nestedMcp)) {
          for (const srv of parseMcpJsonFile(nestedMcp)) {
            out[srv.id] = srv;
          }
          break;
        }
      }
    }
  }
  const sortedOut: Record<string, McpServerConfig> = {};
  for (const key of Object.keys(out).sort(compareAlphaNum)) {
    sortedOut[key] = out[key];
  }
  return sortedOut;
}

export function syncMcpServersToDir(
  mcpsDir: string,
  servers: Record<string, McpServerConfig>
): void {
  fs.mkdirSync(mcpsDir, { recursive: true });
  const keepIds = new Set(Object.keys(servers));

  // Remove managed <id>.json files that were deleted in the UI
  for (const entry of fs.readdirSync(mcpsDir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
    const stem = path.basename(entry.name, '.json');
    const full = path.join(mcpsDir, entry.name);
    const parsed = parseMcpJsonFile(full);
    if (parsed.length === 1 && !keepIds.has(parsed[0].id)) {
      fs.unlinkSync(full);
    } else if (parsed.length === 0 && !keepIds.has(stem)) {
      // leave unknown files untouched
    } else if (parsed.length > 1) {
      // If a multi-server mcp.json file had some servers removed, rewrite it with remaining ones
      const remaining = parsed.filter((s) => keepIds.has(s.id));
      if (remaining.length === 0) {
        fs.unlinkSync(full);
      } else if (remaining.length !== parsed.length) {
        const mapped = Object.fromEntries(remaining.map((s) => [s.id, s]));
        fs.writeFileSync(full, JSON.stringify({ mcpServers: mapped }, null, 2), 'utf8');
      }
    }
  }

  // Write/update each active server config as a clean <id>.json file
  for (const [id, srv] of Object.entries(servers)) {
    const safeId = sanitizeId(id, 'mcp');
    const filePath = path.join(mcpsDir, `${safeId}.json`);
    const payload =
      srv.type === 'stdio'
        ? {
            id: safeId,
            name: srv.name,
            type: 'stdio',
            enabled: srv.enabled,
            command: srv.command || '',
            args: srv.args || [],
            ...(srv.env && Object.keys(srv.env).length > 0 ? { env: srv.env } : {}),
          }
        : {
            id: safeId,
            name: srv.name,
            type: 'http',
            enabled: srv.enabled,
            url: srv.url || '',
            ...(srv.headers && Object.keys(srv.headers).length > 0 ? { headers: srv.headers } : {}),
          };
    fs.writeFileSync(filePath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  }
}

// ---------------------------------------------------------------------------
// 2. Slash Command Plugins (extensions/plugins/)
// ---------------------------------------------------------------------------

function parseMarkdownPlugin(filePath: string, fallbackName?: string): CustomSlashCommand | null {
  let raw: string;
  try {
    raw = fs.readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }
  const stem = (fallbackName || path.basename(filePath, '.md')).trim();
  if (!stem) return null;

  let name = stem.toLowerCase().replace(/\s+/g, '-');
  let description = `Run /${name} plugin`;
  let body = raw.trim();

  // Optional YAML frontmatter (supports single-line and multiline >-/| descriptions)
  const fmMatch = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (fmMatch) {
    let parsedFm: Record<string, unknown> | null = null;
    try {
      const y = YAML.parse(fmMatch[1]);
      if (y && typeof y === 'object' && !Array.isArray(y)) {
        parsedFm = y as Record<string, unknown>;
      }
    } catch {
      // Fallback to simple line parser if YAML has unquoted colons
    }
    if (parsedFm) {
      if (typeof parsedFm.name === 'string' && parsedFm.name.trim()) {
        name = parsedFm.name.trim().replace(/^\/+/, '').replace(/\s+/g, '-');
      }
      if (typeof parsedFm.description === 'string' && parsedFm.description.trim()) {
        description = parsedFm.description.replace(/\s+/g, ' ').trim();
      }
    } else {
      const fmLines = fmMatch[1].split(/\r?\n/);
      for (const line of fmLines) {
        const m = line.match(/^([a-zA-Z0-9_-]+)\s*:\s*(.+)$/);
        if (!m) continue;
        const key = m[1].toLowerCase();
        const val = m[2].trim().replace(/^["']|["']$/g, '');
        if (key === 'name' && val) name = val.replace(/^\/+/, '').replace(/\s+/g, '-');
        if (key === 'description' && val && val !== '>-' && val !== '|') description = val;
      }
    }
    body = fmMatch[2].trim();
  } else {
    // Otherwise check if first line is a markdown heading "# Description"
    const lines = raw.split(/\r?\n/);
    if (lines[0]?.startsWith('# ')) {
      description = lines[0].slice(2).trim() || description;
      body = lines.slice(1).join('\n').trim() || body;
    }
  }

  if (!body) return null;

  // If this is a directory skill with supporting references/, append a compact pointer
  const skillDir = path.dirname(filePath);
  const refsDir = path.join(skillDir, 'references');
  if (fallbackName && fs.existsSync(refsDir) && fs.statSync(refsDir).isDirectory()) {
    body = `${body}\n\n[Supporting references directory: ${refsDir}]`;
  }

  const normalizedName = sanitizeId(name, 'cmd');

  return {
    id: `plugin-${normalizedName}`,
    name: normalizedName,
    description,
    promptTemplate: body,
  };
}

function parseJsonPlugin(filePath: string): CustomSlashCommand | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<CustomSlashCommand>;
    const stem = path.basename(filePath, '.json');
    const name = sanitizeId(parsed.name || stem, 'cmd');
    const promptTemplate = (parsed.promptTemplate || '').trim();
    if (!name || !promptTemplate) return null;
    return {
      id: parsed.id || `plugin-${name}`,
      name,
      description: (parsed.description || `Run /${name} plugin`).trim(),
      promptTemplate,
    };
  } catch {
    return null;
  }
}

export function scanSlashPluginsFromDir(pluginsDir: string): CustomSlashCommand[] {
  if (!fs.existsSync(pluginsDir)) return [];
  const results: CustomSlashCommand[] = [];
  const seen = new Set<string>();
  const entries = fs.readdirSync(pluginsDir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name)
  );

  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const full = path.join(pluginsDir, entry.name);
    let cmd: CustomSlashCommand | null = null;
    if (entry.isFile()) {
      if (entry.name.endsWith('.md')) {
        cmd = parseMarkdownPlugin(full);
      } else if (entry.name.endsWith('.json')) {
        cmd = parseJsonPlugin(full);
      }
    } else if (entry.isDirectory()) {
      const skillMd = path.join(full, 'SKILL.md');
      if (fs.existsSync(skillMd)) {
        cmd = parseMarkdownPlugin(skillMd, entry.name);
      }
    }
    if (cmd && !seen.has(cmd.name.toLowerCase())) {
      seen.add(cmd.name.toLowerCase());
      results.push(cmd);
    }
  }
  return results.sort((a, b) => compareAlphaNum(a.name, b.name));
}

export function syncSlashPluginsToDir(
  pluginsDir: string,
  commands: CustomSlashCommand[]
): void {
  fs.mkdirSync(pluginsDir, { recursive: true });
  const keepNames = new Set(commands.map((c) => c.name.trim().toLowerCase()));
  const dirSkillNames = new Set<string>();

  // Track directory-based <dir>/SKILL.md plugins and remove deleted flat plugin files
  for (const entry of fs.readdirSync(pluginsDir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const full = path.join(pluginsDir, entry.name);
    if (entry.isDirectory()) {
      const skillMd = path.join(full, 'SKILL.md');
      if (fs.existsSync(skillMd)) {
        const parsed = parseMarkdownPlugin(skillMd, entry.name);
        if (parsed) {
          if (!keepNames.has(parsed.name.toLowerCase())) {
            fs.rmSync(full, { recursive: true, force: true });
          } else {
            dirSkillNames.add(parsed.name.toLowerCase());
          }
        }
      }
      continue;
    }
    if (!entry.isFile()) continue;
    if (entry.name.endsWith('.md')) {
      const parsed = parseMarkdownPlugin(full);
      if (parsed && !keepNames.has(parsed.name.toLowerCase())) {
        fs.unlinkSync(full);
      }
    } else if (entry.name.endsWith('.json')) {
      const parsed = parseJsonPlugin(full);
      if (parsed && !keepNames.has(parsed.name.toLowerCase())) {
        fs.unlinkSync(full);
      }
    }
  }

  for (const cmd of commands) {
    // Do not duplicate directory-based <dir>/SKILL.md plugins as flat .md files
    if (dirSkillNames.has(cmd.name.trim().toLowerCase())) continue;
    const cleanName = sanitizeId(cmd.name.replace(/^\/+/, ''), 'cmd');
    const mdPath = path.join(pluginsDir, `${cleanName}.md`);
    const content = [
      '---',
      `name: ${cmd.name.replace(/^\/+/, '')}`,
      `description: ${cmd.description.replace(/\r?\n/g, ' ')}`,
      '---',
      '',
      cmd.promptTemplate.trim(),
      '',
    ].join('\n');
    fs.writeFileSync(mdPath, content, 'utf8');
  }
}

// ---------------------------------------------------------------------------
// 3. Custom Executable Tools (extensions/tools/)
// ---------------------------------------------------------------------------

function extractScriptDescription(filePath: string, fallback: string): string {
  try {
    const head = fs.readFileSync(filePath, 'utf8').slice(0, 1024);
    for (const line of head.split(/\r?\n/).slice(0, 12)) {
      const m = line.match(/^\s*(?:#|\/\/|\*)\s*description\s*:\s*(.+)$/i);
      if (m && m[1].trim()) return m[1].trim();
    }
  } catch {
    // ignore binary files
  }
  return fallback;
}

export function scanCustomToolsFromDir(toolsDir: string): CustomToolDefinition[] {
  if (!fs.existsSync(toolsDir)) return [];
  const results: CustomToolDefinition[] = [];
  const seenNames = new Set<string>();
  const entries = fs.readdirSync(toolsDir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name)
  );

  for (const entry of entries) {
    if (
      !entry.isFile() ||
      entry.name.startsWith('.') ||
      entry.name.toLowerCase() === 'readme.txt' ||
      entry.name.toLowerCase() === 'readme.md'
    ) {
      continue;
    }
    const absPath = path.join(toolsDir, entry.name);
    const ext = path.extname(entry.name).toLowerCase();
    const stem = path.basename(entry.name, ext);

    if (ext === '.json') {
      try {
        const parsed = JSON.parse(fs.readFileSync(absPath, 'utf8')) as {
          name?: string;
          description?: string;
          command?: string;
          args?: string[];
        };
        if (typeof parsed.command !== 'string' || !parsed.command.trim()) continue;
        const name = sanitizeToolName(parsed.name || stem);
        if (seenNames.has(name)) continue;
        seenNames.add(name);
        results.push({
          id: `tool-${name}`,
          name,
          description: parsed.description?.trim() || `Custom tool (${entry.name})`,
          filePath: entry.name,
          absPath,
          runtime: 'manifest',
          command: resolveRelativeTo(toolsDir, parsed.command.trim()),
          args: Array.isArray(parsed.args)
            ? parsed.args.map((a) => resolveRelativeTo(toolsDir, String(a)))
            : [],
          source: 'manifest',
        });
      } catch {
        // ignore invalid json
      }
      continue;
    }

    let runtime: CustomToolDefinition['runtime'] | null = null;
    let command = absPath;
    let args: string[] = [];

    if (ext === '.sh') {
      runtime = 'bash';
      command = 'bash';
      args = [absPath];
    } else if (ext === '.py') {
      runtime = 'python3';
      command = 'python3';
      args = [absPath];
    } else if (ext === '.js' || ext === '.mjs' || ext === '.cjs') {
      runtime = 'node';
      command = process.execPath;
      args = [absPath];
    } else {
      // Executable binary / shebang script with no recognized extension
      try {
        const st = fs.statSync(absPath);
        if ((st.mode & 0o111) !== 0) {
          runtime = 'binary';
          command = absPath;
          args = [];
        }
      } catch {
        // ignore
      }
    }

    if (!runtime) continue;
    const name = sanitizeToolName(stem);
    if (seenNames.has(name)) continue;
    seenNames.add(name);

    const description =
      runtime === 'binary'
        ? `Executable tool (${entry.name})`
        : extractScriptDescription(absPath, `Custom ${runtime} tool (${entry.name})`);

    results.push({
      id: `tool-${name}`,
      name,
      description,
      filePath: entry.name,
      absPath,
      runtime,
      command,
      args,
      source: 'file',
    });
  }

  return results.sort((a, b) => compareAlphaNum(a.name, b.name));
}

export function createCustomToolScript(params: {
  name: string;
  description: string;
  language: 'sh' | 'py' | 'js';
  code: string;
}): CustomToolDefinition {
  const { toolsDir } = ensureExtensionsDirs();
  const safeName = sanitizeToolName(params.name);
  const filename = `${safeName}.${params.language}`;
  const absPath = path.join(toolsDir, filename);

  const desc = params.description.trim() || `Custom ${params.language} tool`;
  const trimmedCode = params.code.trim();
  const hasDescHeader = /description\s*:/i.test(trimmedCode.slice(0, 300));

  let content = trimmedCode;
  if (!hasDescHeader) {
    if (params.language === 'sh') {
      content = trimmedCode.startsWith('#!')
        ? trimmedCode.replace(/^#!.*\n?/, (m) => `${m}# Description: ${desc}\n`)
        : `#!/usr/bin/env bash\n# Description: ${desc}\nset -euo pipefail\n\n${trimmedCode}\n`;
    } else if (params.language === 'py') {
      content = trimmedCode.startsWith('#!')
        ? trimmedCode.replace(/^#!.*\n?/, (m) => `${m}# Description: ${desc}\n`)
        : `#!/usr/bin/env python3\n# Description: ${desc}\n\n${trimmedCode}\n`;
    } else {
      content = `// Description: ${desc}\n\n${trimmedCode}\n`;
    }
  } else if (!content.endsWith('\n')) {
    content += '\n';
  }

  fs.writeFileSync(absPath, content, 'utf8');
  if (params.language === 'sh' || params.language === 'py') {
    try {
      fs.chmodSync(absPath, 0o755);
    } catch {
      // ignore chmod errors
    }
  }

  const scanned = scanCustomToolsFromDir(toolsDir);
  const found = scanned.find((t) => t.name === safeName);
  if (!found) {
    throw new Error(`Created ${filename} but could not register it.`);
  }
  return found;
}

export function deleteCustomToolFile(filePath: string): void {
  const { toolsDir } = ensureExtensionsDirs();
  const resolved = path.resolve(toolsDir, path.basename(filePath));
  if (!resolved.startsWith(toolsDir + path.sep)) {
    throw new Error('Invalid custom tool path.');
  }
  if (fs.existsSync(resolved)) {
    fs.unlinkSync(resolved);
  }
}

export function readCustomToolSource(filePath: string): string {
  const { toolsDir } = ensureExtensionsDirs();
  const resolved = path.resolve(toolsDir, path.basename(filePath));
  if (!resolved.startsWith(toolsDir + path.sep) || !fs.existsSync(resolved)) {
    throw new Error('Custom tool file not found.');
  }
  return fs.readFileSync(resolved, 'utf8');
}

export function runCustomTool(
  tool: CustomToolDefinition,
  workspacePath: string,
  toolArgs: Record<string, unknown>,
  timeoutMs = 30000,
  signal?: AbortSignal,
  extraEnv?: Record<string, string>
): Promise<{ exitCode: number; output: string }> {
  if (signal?.aborted) {
    return Promise.resolve({ exitCode: 130, output: '[Cancelled before execution]' });
  }
  return new Promise((resolve) => {
    const extraArgs: string[] = [];
    if (typeof toolArgs.args === 'string' && toolArgs.args.trim()) {
      extraArgs.push(...toolArgs.args.trim().split(/\s+/));
    } else if (Array.isArray(toolArgs.args)) {
      extraArgs.push(...toolArgs.args.map(String));
    }

    const isPosix = process.platform !== 'win32';
    const proc = spawn(tool.command, [...tool.args, ...extraArgs], {
      cwd: workspacePath,
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: isPosix,
      env: getEnrichedEnv({
        RATKING_WORKSPACE: workspacePath,
        LLAMERO_WORKSPACE: workspacePath,
        LLAMERO_TOOL_NAME: tool.name,
        LLAMERO_TOOL_INPUT: JSON.stringify(toolArgs || {}),
        ...(extraEnv || {}),
      }),
    });

    let stdout = '';
    let stderr = '';
    let done = false;

    const killGroup = (sig: NodeJS.Signals) => {
      if (isPosix && proc.pid) {
        try {
          process.kill(-proc.pid, sig);
          return;
        } catch {
          // fallback
        }
      }
      try {
        proc.kill(sig);
      } catch {
        // ignore
      }
    };

    const finish = (result: { exitCode: number; output: string }) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      resolve(result);
    };

    const onAbort = () => {
      killGroup('SIGKILL');
      finish({ exitCode: 130, output: `${stdout}${stderr}\n[Cancelled by user]`.trim() });
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    const timer = setTimeout(() => {
      killGroup('SIGKILL');
      finish({
        exitCode: 124,
        output: `${stdout}${stderr}\n[Timed out after ${Math.round(timeoutMs / 1000)}s]`.trim(),
      });
    }, timeoutMs);

    proc.stdout?.on('data', (chunk) => {
      if (stdout.length < 32000) stdout += chunk.toString('utf8');
    });
    proc.stderr?.on('data', (chunk) => {
      if (stderr.length < 16000) stderr += chunk.toString('utf8');
    });

    proc.on('error', (err) => {
      finish({ exitCode: 1, output: `Failed to spawn ${tool.command}: ${err.message}` });
    });

    proc.on('close', (code) => {
      const combined = [stdout.trimEnd(), stderr.trimEnd()].filter(Boolean).join('\n');
      finish({ exitCode: code ?? 0, output: combined || '(no output)' });
    });

    try {
      const stdinPayload =
        typeof toolArgs.input === 'string'
          ? toolArgs.input
          : JSON.stringify(toolArgs || {});
      proc.stdin?.end(stdinPayload);
    } catch {
      // ignore closed stdin
    }
  });
}
