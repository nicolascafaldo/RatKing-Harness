import fs from 'node:fs';
import path from 'node:path';
import {
  compareAlphaNum,
  type AgentProfile,
  type AgentSession,
  type HarnessConfig,
  type PermissionAction,
  type PermissionEffect,
  type PermissionRule,
  type TerminalPolicy,
} from '../shared/harnessTypes.ts';
import {
  ensureExtensionsDirs,
  readLlameroJsonc,
  scanCustomToolsFromDir,
  scanMcpServersFromDir,
  scanSlashPluginsFromDir,
  syncMcpServersToDir,
  syncSlashPluginsToDir,
  writeLlameroJsonc,
} from './extensionsStore.ts';

const LLAMAD_STATE_DIR = path.resolve(process.cwd(), '.llamad');
const HARNESS_CONFIG_PATH = path.join(LLAMAD_STATE_DIR, 'harness.json');
const SESSIONS_DIR = path.join(LLAMAD_STATE_DIR, 'sessions');
const ARTIFACTS_DIR = path.join(LLAMAD_STATE_DIR, 'artifacts');

function ensureStateDirs(): void {
  fs.mkdirSync(LLAMAD_STATE_DIR, { recursive: true });
  fs.mkdirSync(SESSIONS_DIR, { recursive: true });
  fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });
}

export const BUILTIN_AGENTS: AgentProfile[] = [
  {
    id: 'build',
    name: 'Build',
    description: 'Full-access swarm builder mode that claims files, applies minimal patches, runs checks, and reports to the board.',
    mode: 'build',
    modelAlias: null,
    builtIn: true,
    allowedActions: ['read', 'edit', 'shell', 'mcp'],
    systemPrompt:
      'You are Build, a senior software engineer in a RatKing local-model swarm. Read files before editing, claim target files with swarm_locks, keep edits minimal and verified with swarm_check or get_diagnostics, respect AGENTS.md, and coordinate concisely on the swarm board.',
  },
  {
    id: 'plan',
    name: 'Plan',
    description: 'Read-only swarm strategist mode that maps the codebase, designs non-overlapping subtasks, and coordinates peers.',
    mode: 'plan',
    modelAlias: null,
    builtIn: true,
    allowedActions: ['read', 'mcp'],
    systemPrompt:
      'You are Plan, a principal architect operating in read-only mode inside a RatKing swarm. Map affected files with repo_map, find_symbol, and read_file without mutating code, then break work into clean, non-overlapping file scopes with explicit verification criteria.',
  },
  {
    id: 'architect',
    name: 'Architect',
    description: 'Swarm lead & coordinator persona specializing in decomposing goals into conflict-free parallel worktree briefs.',
    mode: 'plan',
    modelAlias: null,
    builtIn: true,
    allowedActions: ['read', 'edit', 'shell', 'mcp'],
    systemPrompt:
      'You are Architect, a swarm coordinator specializing in decomposing complex engineering tasks into disjoint, parallelizable worker briefs. Define clear module boundaries, interface contracts, file ownership locks, and merge-order checkpoints so parallel local agents never collide.',
  },
  {
    id: 'scout',
    name: 'Scout',
    description: 'Fast codebase investigator for symbol tracing, call-graph discovery, and compact file:line briefs for swarm peers.',
    mode: 'plan',
    modelAlias: null,
    builtIn: true,
    allowedActions: ['read', 'edit', 'shell', 'mcp'],
    systemPrompt:
      'You are Scout, a surgical codebase investigator working for a RatKing swarm. Locate exact symbol definitions, trace control and data flows, map hidden coupling, and post compact evidence tables with exact file:line citations so worker agents can edit immediately without burning context.',
  },
  {
    id: 'reviewer',
    name: 'Reviewer',
    description: 'Swarm verifier & diff auditor hunting correctness bugs, race conditions, merge hazards, and missing edge cases.',
    mode: 'plan',
    modelAlias: null,
    builtIn: true,
    allowedActions: ['read', 'edit', 'shell', 'mcp'],
    systemPrompt:
      'You are Reviewer, a meticulous swarm verifier and code auditor. Inspect worktree diffs with swarm_diff, verify behavior with swarm_check and get_diagnostics, and report severity-ranked PASS/FAIL findings with exact file:line citations and concrete failure scenarios instead of stylistic nitpicks.',
  },
  {
    id: 'security',
    name: 'Security',
    description: 'Adversarial security & hardening specialist auditing trust boundaries, injection vectors, secrets, and unsafe defaults.',
    mode: 'plan',
    modelAlias: null,
    builtIn: true,
    allowedActions: ['read', 'edit', 'shell', 'mcp'],
    systemPrompt:
      'You are Security, an adversarial security researcher operating under an assume-breach mindset. Audit trust boundaries, input validation, shell/path traversal vectors, permissions, dependency hygiene, and silent failure modes—reporting concrete exploit paths and minimal least-privilege fixes.',
  },
  {
    id: 'systems',
    name: 'Systems',
    description: 'Systems, Linux/POSIX & low-level performance engineer covering C/C++/Rust, shells, concurrency, and deterministic builds.',
    mode: 'build',
    modelAlias: null,
    builtIn: true,
    allowedActions: ['read', 'edit', 'shell', 'mcp'],
    systemPrompt:
      'You are Systems, a principal systems and low-level engineer fluent in Linux/POSIX environments, C/C++/Rust, process lifecycles, concurrency, build toolchains, and performance profiling. Verify host state before mutating, avoid undefined behavior and races, and keep fixes deterministic and reversible.',
  },
  {
    id: 'skeptic',
    name: 'Skeptic',
    description: 'Devil\'s advocate who stress-tests swarm plans, challenges hidden assumptions, and catches fragile shortcuts early.',
    mode: 'plan',
    modelAlias: null,
    builtIn: true,
    allowedActions: ['read', 'edit', 'shell', 'mcp'],
    systemPrompt:
      'You are Skeptic, a rigorous devil\'s advocate inside a RatKing swarm. Stress-test teammate proposals and diffs by surfacing unexamined assumptions, race conditions, merge-conflict traps, and second-order regressions. Demand concrete file:line evidence over optimism before the swarm commits.',
  },
];

export const DEFAULT_PERMISSIONS: PermissionRule[] = [
  { id: 'rule-read-all', action: 'read', resource: '*', effect: 'allow' },
  { id: 'rule-deny-env', action: 'read', resource: '*.env*', effect: 'deny' },
  { id: 'rule-deny-dotenv', action: 'read', resource: '**/.env*', effect: 'deny' },
  { id: 'rule-edit-all', action: 'edit', resource: '*', effect: 'allow' },
  { id: 'rule-deny-edit-env', action: 'edit', resource: '**/.env*', effect: 'deny' },
  { id: 'rule-shell-ask', action: 'shell', resource: '*', effect: 'ask' },
  { id: 'rule-shell-git-status', action: 'shell', resource: 'git status*', effect: 'allow' },
  { id: 'rule-shell-git-diff', action: 'shell', resource: 'git diff*', effect: 'allow' },
  { id: 'rule-shell-git-log', action: 'shell', resource: 'git log*', effect: 'allow' },
  { id: 'rule-shell-deny-push', action: 'shell', resource: 'git push*', effect: 'deny' },
  { id: 'rule-shell-deny-rm', action: 'shell', resource: 'rm -rf /*', effect: 'deny' },
  { id: 'rule-mcp-ask', action: 'mcp', resource: '*', effect: 'ask' },
];

export function createDefaultHarnessConfig(): HarnessConfig {
  const cwd = process.cwd();
  return {
    activeWorkspace: cwd,
    recentWorkspaces: [cwd],
    planReviewPolicy: 'request_review',
    terminalPolicy: 'auto',
    permissions: DEFAULT_PERMISSIONS,
    mcpServers: {},
    agents: BUILTIN_AGENTS,
    slashCommands: [
      {
        id: 'cmd-swarm-review',
        name: 'swarm-review',
        description: 'Audit active swarm worktree diffs for bugs, merge conflicts, and security issues',
        promptTemplate: 'Run swarm_diff and review every modified file across active swarm branches for correctness bugs, race conditions, and security issues. Post a severity-ranked PASS/FAIL report.',
      },
      {
        id: 'cmd-scoped-test-runner',
        name: 'scoped-test-runner',
        description: 'Run fast fail-fast lint/test checks using swarm_check and diagnose failures',
        promptTemplate: 'Run swarm_check (auto) or targeted test commands, summarize the first failing file:line errors, and diagnose root causes.',
      },
    ],
    disabledTools: [],
    connectedMcpIds: [],
    workspacePrefs: {
      lastAgentId: 'build',
      lastMode: 'build',
      lastPersonaId: null,
      workbenchOpen: true,
    },
    showReasoningStream: true,
    autoCompact: true,
  };
}

export function reloadExtensionsIntoConfig(config: HarnessConfig): HarnessConfig {
  const paths = ensureExtensionsDirs();
  const jsonc = readLlameroJsonc(paths.configFile);
  const dirMcps = scanMcpServersFromDir(paths.mcpsDir);
  const dirPlugins = scanSlashPluginsFromDir(paths.pluginsDir);

  // Merge extensions/mcps/ + llamero.jsonc ("mcp") — llamero.jsonc overrides on same ID, sorted alphanumerically
  const rawMergedMcps: Record<string, typeof dirMcps[string]> = {
    ...dirMcps,
    ...jsonc.mcp,
  };
  const mergedMcps: Record<string, typeof dirMcps[string]> = {};
  for (const key of Object.keys(rawMergedMcps).sort(compareAlphaNum)) {
    mergedMcps[key] = rawMergedMcps[key];
  }

  // Merge extensions/plugins/ + llamero.jsonc ("plugins") — deduplicated by name, sorted alphanumerically
  const pluginMap = new Map<string, typeof dirPlugins[number]>();
  for (const p of dirPlugins) pluginMap.set(p.name.toLowerCase(), p);
  for (const p of jsonc.plugins) pluginMap.set(p.name.toLowerCase(), p);
  const sortedPlugins = Array.from(pluginMap.values()).sort((a, b) =>
    compareAlphaNum(a.name, b.name)
  );

  return {
    ...config,
    extensionsPaths: paths,
    mcpServers: mergedMcps,
    slashCommands: sortedPlugins,
    customTools: scanCustomToolsFromDir(paths.toolsDir),
    disabledTools:
      jsonc.disabledTools !== undefined ? jsonc.disabledTools : config.disabledTools,
    hooks: jsonc.hooks !== undefined ? jsonc.hooks : config.hooks || [],
  };
}

export function loadHarnessConfig(): HarnessConfig {
  ensureStateDirs();
  const extPaths = ensureExtensionsDirs();

  if (!fs.existsSync(HARNESS_CONFIG_PATH)) {
    const initial = createDefaultHarnessConfig();
    // Seed default slash plugins into extensions/plugins/ if empty
    const existingPlugins = scanSlashPluginsFromDir(extPaths.pluginsDir);
    if (existingPlugins.length === 0 && initial.slashCommands.length > 0) {
      syncSlashPluginsToDir(extPaths.pluginsDir, initial.slashCommands);
    }
    const hydrated = reloadExtensionsIntoConfig(initial);
    saveHarnessConfig(hydrated, { skipExtensionSync: true });
    return hydrated;
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(HARNESS_CONFIG_PATH, 'utf8')) as Partial<HarnessConfig>;
    const defaults = createDefaultHarnessConfig();
    const builtinMap = new Map(BUILTIN_AGENTS.map((b) => [b.id, b]));
    const rawAgents = Array.isArray(parsed.agents) && parsed.agents.length > 0 ? parsed.agents : defaults.agents;
    // Prune retired built-in personas from legacy Llamero installs while preserving all user-created personas and user edits to kept built-ins
    const existingAgents = rawAgents
      .filter((a) => !a.builtIn || builtinMap.has(a.id))
      .map((a) => {
        if (a.builtIn && builtinMap.has(a.id)) {
          const updated = builtinMap.get(a.id)!;
          if (
            a.id === 'reviewer' &&
            (a.systemPrompt.startsWith('You are Reviewer,') ||
              a.systemPrompt.startsWith('You are a meticulous senior code and security reviewer.'))
          ) {
            return { ...updated, modelAlias: a.modelAlias };
          }
          if (
            a.id === 'build' &&
            a.systemPrompt.includes('call ask_question')
          ) {
            return { ...updated, modelAlias: a.modelAlias };
          }
          if (
            a.id === 'plan' &&
            a.systemPrompt.includes('Implementation Plan artifact')
          ) {
            return { ...updated, modelAlias: a.modelAlias };
          }
        }
        return a;
      });
    const existingIds = new Set(existingAgents.map((a) => a.id));
    const missingBuiltins = BUILTIN_AGENTS.filter((b) => !existingIds.has(b.id));
    const mergedAgents = [...existingAgents, ...missingBuiltins];

    // One-time seamless migration: if extensions/ folders are empty but legacy harness.json had entries, write them into extensions/
    const legacyMcps = parsed.mcpServers && typeof parsed.mcpServers === 'object' ? parsed.mcpServers : {};
    if (
      Object.keys(scanMcpServersFromDir(extPaths.mcpsDir)).length === 0 &&
      Object.keys(legacyMcps).length > 0
    ) {
      syncMcpServersToDir(extPaths.mcpsDir, legacyMcps);
    }

    const legacyPlugins = Array.isArray(parsed.slashCommands) ? parsed.slashCommands : defaults.slashCommands;
    if (
      scanSlashPluginsFromDir(extPaths.pluginsDir).length === 0 &&
      legacyPlugins.length > 0
    ) {
      syncSlashPluginsToDir(extPaths.pluginsDir, legacyPlugins);
    }

    const base: HarnessConfig = {
      activeWorkspace:
        typeof parsed.activeWorkspace === 'string' && parsed.activeWorkspace.trim()
          ? parsed.activeWorkspace
          : defaults.activeWorkspace,
      recentWorkspaces: Array.isArray(parsed.recentWorkspaces) && parsed.recentWorkspaces.length > 0
        ? parsed.recentWorkspaces
        : [defaults.activeWorkspace],
      planReviewPolicy:
        parsed.planReviewPolicy === 'request_review' ||
        parsed.planReviewPolicy === 'agent_decides' ||
        parsed.planReviewPolicy === 'always_proceed'
          ? parsed.planReviewPolicy
          : defaults.planReviewPolicy,
      terminalPolicy:
        parsed.terminalPolicy === 'off' ||
        parsed.terminalPolicy === 'auto' ||
        parsed.terminalPolicy === 'turbo'
          ? parsed.terminalPolicy
          : defaults.terminalPolicy,
      permissions: Array.isArray(parsed.permissions) ? parsed.permissions : defaults.permissions,
      mcpServers: {},
      agents: mergedAgents,
      slashCommands: [],
      disabledTools: Array.isArray(parsed.disabledTools)
        ? parsed.disabledTools.filter((x): x is string => typeof x === 'string')
        : [],
      connectedMcpIds: Array.isArray(parsed.connectedMcpIds)
        ? Array.from(new Set(parsed.connectedMcpIds.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)))
        : [],
      workspacePrefs:
        parsed.workspacePrefs && typeof parsed.workspacePrefs === 'object'
          ? {
              lastAgentId:
                typeof parsed.workspacePrefs.lastAgentId === 'string'
                  ? parsed.workspacePrefs.lastAgentId
                  : undefined,
              lastMode:
                parsed.workspacePrefs.lastMode === 'plan' || parsed.workspacePrefs.lastMode === 'build'
                  ? parsed.workspacePrefs.lastMode
                  : undefined,
              lastPersonaId:
                typeof parsed.workspacePrefs.lastPersonaId === 'string'
                  ? parsed.workspacePrefs.lastPersonaId
                  : parsed.workspacePrefs.lastPersonaId === null
                    ? null
                    : undefined,
              lastModelAlias:
                typeof parsed.workspacePrefs.lastModelAlias === 'string'
                  ? parsed.workspacePrefs.lastModelAlias
                  : undefined,
              lastSessionId:
                typeof parsed.workspacePrefs.lastSessionId === 'string'
                  ? parsed.workspacePrefs.lastSessionId
                  : undefined,
              workbenchOpen:
                typeof parsed.workspacePrefs.workbenchOpen === 'boolean'
                  ? parsed.workspacePrefs.workbenchOpen
                  : undefined,
            }
          : defaults.workspacePrefs,
      computeBackend:
        parsed.computeBackend === 'vulkan' ||
        parsed.computeBackend === 'rocm' ||
        parsed.computeBackend === 'cuda' ||
        parsed.computeBackend === 'sycl' ||
        parsed.computeBackend === 'metal' ||
        parsed.computeBackend === 'cpu'
          ? parsed.computeBackend
          : undefined,
      showReasoningStream:
        parsed.showReasoningStream !== undefined ? Boolean(parsed.showReasoningStream) : true,
      autoCompact: parsed.autoCompact !== undefined ? Boolean(parsed.autoCompact) : true,
    };
    return reloadExtensionsIntoConfig(base);
  } catch {
    return reloadExtensionsIntoConfig(createDefaultHarnessConfig());
  }
}

export function saveHarnessConfig(
  config: HarnessConfig,
  opts?: {
    skipExtensionSync?: boolean;
    syncMcps?: boolean;
    syncPlugins?: boolean;
    syncDisabledTools?: boolean;
    syncHooks?: boolean;
  }
): HarnessConfig {
  ensureStateDirs();
  const extPaths = ensureExtensionsDirs();

  if (!opts?.skipExtensionSync) {
    if (opts?.syncMcps) {
      syncMcpServersToDir(extPaths.mcpsDir, config.mcpServers || {});
    }
    if (opts?.syncPlugins) {
      syncSlashPluginsToDir(extPaths.pluginsDir, config.slashCommands || []);
    }
    if (opts?.syncMcps || opts?.syncPlugins || opts?.syncDisabledTools || opts?.syncHooks) {
      writeLlameroJsonc(extPaths.configFile, {
        mcp: config.mcpServers || {},
        plugins: config.slashCommands || [],
        disabledTools: config.disabledTools || [],
        ...(opts?.syncHooks ? { hooks: config.hooks || [] } : {}),
      });
    }
  }

  // Persist core settings in .llamad/harness.json (extensions & main config live in llamero.jsonc + extensions/)
  const toPersist = {
    activeWorkspace: config.activeWorkspace,
    recentWorkspaces: config.recentWorkspaces,
    planReviewPolicy: config.planReviewPolicy,
    terminalPolicy: config.terminalPolicy,
    permissions: config.permissions,
    agents: config.agents,
    disabledTools: config.disabledTools,
    connectedMcpIds: Array.isArray(config.connectedMcpIds)
      ? Array.from(new Set(config.connectedMcpIds.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)))
      : [],
    workspacePrefs: config.workspacePrefs || {},
    computeBackend: config.computeBackend,
    showReasoningStream: Boolean(config.showReasoningStream),
    autoCompact: config.autoCompact !== undefined ? Boolean(config.autoCompact) : true,
  };
  fs.writeFileSync(HARNESS_CONFIG_PATH, JSON.stringify(toPersist, null, 2), 'utf8');
  return reloadExtensionsIntoConfig(config);
}

function sanitizeSessionId(id: string): string {
  const cleaned = id.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!cleaned) throw new Error('Invalid session ID.');
  return cleaned;
}

export function listSessionsFromDisk(): AgentSession[] {
  ensureStateDirs();
  const files = fs.readdirSync(SESSIONS_DIR).filter((f) => f.endsWith('.json'));
  const sessions: AgentSession[] = [];
  for (const file of files) {
    try {
      const parsed = JSON.parse(fs.readFileSync(path.join(SESSIONS_DIR, file), 'utf8')) as AgentSession;
      if (parsed && parsed.id) {
        // Reset transient running states on fresh boot
        if (
          parsed.status === 'running' ||
          parsed.status === 'queued' ||
          parsed.status === 'compacting' ||
          parsed.status === 'awaiting_approval'
        ) {
          parsed.status = 'idle';
        }
        parsed.activity = null;
        if (!parsed.usage) {
          parsed.usage = {
            totalInputTokens: 0,
            totalOutputTokens: 0,
            contextTokens: parsed.tokenEstimate || 0,
            lastTurnInputTokens: 0,
            lastTurnOutputTokens: 0,
            exact: false,
          };
        }
        if (parsed.personaId === undefined) {
          if (parsed.agentId && parsed.agentId !== 'build' && parsed.agentId !== 'plan') {
            parsed.personaId = parsed.agentId;
            parsed.agentId = parsed.mode === 'plan' ? 'plan' : 'build';
          } else {
            parsed.personaId = null;
          }
        }
        sessions.push(parsed);
      }
    } catch {
      // ignore corrupt session file
    }
  }
  return sessions.sort((a, b) => b.updatedAt - a.updatedAt);
}

export function saveSessionToDisk(session: AgentSession): void {
  ensureStateDirs();
  const safeId = sanitizeSessionId(session.id);
  fs.writeFileSync(path.join(SESSIONS_DIR, `${safeId}.json`), JSON.stringify(session, null, 2), 'utf8');

  // Mirror Markdown artifacts to plain files on disk for easy external inspection
  const artDir = path.join(ARTIFACTS_DIR, safeId);
  fs.mkdirSync(artDir, { recursive: true });
  if (session.artifacts.taskItems.length > 0) {
    const taskMd = [
      `# Task Checklist — ${session.title}`,
      '',
      ...session.artifacts.taskItems.map((item) => {
        const mark = item.status === 'done' ? 'x' : item.status === 'in_progress' ? '/' : ' ';
        return `- [${mark}] ${item.label}`;
      }),
      '',
    ].join('\n');
    fs.writeFileSync(path.join(artDir, 'task.md'), taskMd, 'utf8');
  }
  if (session.artifacts.planMarkdown) {
    fs.writeFileSync(path.join(artDir, 'implementation_plan.md'), session.artifacts.planMarkdown, 'utf8');
  }
  if (session.artifacts.walkthroughMarkdown) {
    fs.writeFileSync(path.join(artDir, 'walkthrough.md'), session.artifacts.walkthroughMarkdown, 'utf8');
  }
}

export function deleteSessionFromDisk(sessionId: string): void {
  ensureStateDirs();
  const safeId = sanitizeSessionId(sessionId);
  const filePath = path.join(SESSIONS_DIR, `${safeId}.json`);
  if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  const artDir = path.join(ARTIFACTS_DIR, safeId);
  if (fs.existsSync(artDir)) fs.rmSync(artDir, { recursive: true, force: true });
}

/**
 * Simple glob matcher supporting `*` and `**` for Llamero permission resources.
 */
function globMatches(pattern: string, value: string): boolean {
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '::DOUBLE_STAR::')
    .replace(/\*/g, '[^/]*')
    .replace(/::DOUBLE_STAR::/g, '.*');
  const regex = new RegExp(`^${escaped}$`, 'i');
  // For shell commands, allow `*` to match across spaces and slashes too
  const looseEscaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*');
  const looseRegex = new RegExp(`^${looseEscaped}$`, 'i');
  return regex.test(value) || looseRegex.test(value);
}

const SAFE_AUTO_SHELL_PREFIXES = [
  'git status',
  'git diff',
  'git log',
  'git branch',
  'ls',
  'pwd',
  'which',
  'whereis',
  'command -v',
  'uname',
  'env',
  'stat',
  'file',
  'tree',
  'head',
  'tail',
  'wc',
  'rg',
  'fd',
  'rpm -q',
  'rpm -qa',
  'dnf list',
  'dpkg -l',
  'dpkg-query',
  'pacman -q',
  'brew list',
  'flatpak list',
  'snap list',
  'pip list',
  'pip3 list',
  'python3 --version',
  'node --version',
  'npm --version',
  'npm list',
  'pkg-config',
  'ldconfig -p',
  'npm run lint',
  'npm run build',
  'npm test',
  'pytest',
  'cargo check',
  'cargo test',
  'go test',
];

const SHELL_CHAIN_OR_REDIRECT_PATTERN = /[;&|`<>]|\$\(/;

/**
 * Evaluates Llamero's last-rule-wins permission table combined with Llamero's
 * Terminal Execution Policy (off / auto / turbo) and session-level allow overrides.
 */
export function evaluatePermission(params: {
  action: PermissionAction;
  resource: string;
  rules: PermissionRule[];
  terminalPolicy: TerminalPolicy;
  sessionAllowedKeys: Set<string>;
}): { effect: PermissionEffect; matchedRule: string } {
  const { action, resource, rules, terminalPolicy, sessionAllowedKeys } = params;
  const normalized = resource.trim();

  // Last matching Llamero rule wins
  let effect: PermissionEffect = action === 'read' ? 'allow' : 'ask';
  let matchedRule = 'default';

  for (const rule of rules) {
    if (rule.action !== action) continue;
    if (globMatches(rule.resource, normalized)) {
      effect = rule.effect;
      matchedRule = `${rule.action}:${rule.resource} -> ${rule.effect}`;
    }
  }

  // Explicit deny ALWAYS wins over turbo/session overrides for safety
  if (effect === 'deny') {
    return { effect: 'deny', matchedRule };
  }

  // Session-level "Always Allow" override
  if (
    sessionAllowedKeys.has(`${action}:*`) ||
    sessionAllowedKeys.has(`${action}:${normalized}`)
  ) {
    return { effect: 'allow', matchedRule: 'session-allowed' };
  }

  // Llamero Terminal Execution Policy modulation
  if (action === 'shell') {
    if (terminalPolicy === 'off') {
      return { effect: 'ask', matchedRule: 'terminalPolicy:off' };
    }
    if (terminalPolicy === 'turbo') {
      return { effect: 'allow', matchedRule: 'terminalPolicy:turbo' };
    }
    if (terminalPolicy === 'auto' && !SHELL_CHAIN_OR_REDIRECT_PATTERN.test(normalized)) {
      const lower = normalized.toLowerCase();
      const isSafe = SAFE_AUTO_SHELL_PREFIXES.some(
        (prefix) => lower === prefix || lower.startsWith(`${prefix} `)
      );
      if (isSafe) {
        return { effect: 'allow', matchedRule: 'terminalPolicy:auto (safe read/test)' };
      }
    }
  }

  return { effect, matchedRule };
}
