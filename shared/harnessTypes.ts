import type { ComputeBackendId } from './types.js';

export type AgentMode = 'plan' | 'build';
export type PlanReviewPolicy = 'request_review' | 'agent_decides' | 'always_proceed';
export type TerminalPolicy = 'off' | 'auto' | 'turbo';
export type PermissionAction = 'read' | 'edit' | 'shell' | 'mcp';
export type PermissionEffect = 'allow' | 'ask' | 'deny';

export interface PermissionRule {
  id: string;
  action: PermissionAction;
  resource: string;
  effect: PermissionEffect;
}

export interface McpServerTimeout {
  startup?: number;
  catalog?: number;
  execution?: number;
}

export interface McpServerConfig {
  id: string;
  name: string;
  type: 'stdio' | 'http';
  enabled: boolean;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
  timeout?: number | McpServerTimeout;
  oauth?:
    | boolean
    | {
        clientId?: string;
        clientSecret?: string;
        scope?: string;
        authorizationUrl?: string;
        tokenUrl?: string;
      };
}

export interface McpToolInfo {
  serverId: string;
  serverName: string;
  /** Normalized universal lowercase kebab-case display/catalog name */
  name: string;
  /** Exact upstream MCP wire tool name used for tools/call */
  rawName?: string;
  namespacedName: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface McpServerRuntime {
  id: string;
  name: string;
  type: 'stdio' | 'http';
  enabled: boolean;
  status: 'disconnected' | 'connected' | 'error';
  error?: string;
  hint?: string;
  authRequired?: boolean;
  oauthConnected?: boolean;
  stderr?: string[];
  exitCode?: number | null;
  lastCheckedAt?: number;
  tools: McpToolInfo[];
}

export function normalizeUniversalName(raw: string, fallback = 'item'): string {
  const cleaned = raw
    .trim()
    .replace(/^\/+/, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || fallback;
}

export function compareAlphaNum(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

export interface BuiltinToolCatalogItem {
  name: string;
  category: 'Swarm Coordination' | 'File Editing & Shell' | 'Workspace Read & Search';
  description: string;
  modes: ('plan' | 'build')[];
  permissionAction: PermissionAction | 'none';
}

export const BUILTIN_TOOL_CATALOG: BuiltinToolCatalogItem[] = [
  {
    name: 'post-message',
    category: 'Swarm Coordination',
    description: 'Post a message to the shared swarm board under your agent identity. Mention @member, @all, or @#channel to wake teammates.',
    modes: ['plan', 'build'],
    permissionAction: 'none',
  },
  {
    name: 'read-board',
    category: 'Swarm Coordination',
    description: 'Read recent messages posted across channels on the shared swarm board.',
    modes: ['plan', 'build'],
    permissionAction: 'none',
  },
  {
    name: 'swarm-wait',
    category: 'Swarm Coordination',
    description: 'Wait for a new message from another swarm agent on the shared board before continuing.',
    modes: ['plan', 'build'],
    permissionAction: 'none',
  },
  {
    name: 'swarm-status',
    category: 'Swarm Coordination',
    description: 'Inspect active swarm members, roles, states, turn counts, and isolated git worktree paths.',
    modes: ['plan', 'build'],
    permissionAction: 'none',
  },
  {
    name: 'swarm-merge',
    category: 'Swarm Coordination',
    description: 'Integrate swarm members\' git worktree branches into the primary workspace (coordinator/peer only).',
    modes: ['build'],
    permissionAction: 'edit',
  },
  {
    name: 'swarm-add-member',
    category: 'Swarm Coordination',
    description: 'Dynamically spawn a helper worker or verifier inside the active swarm with a scoped brief (coordinator/peer only).',
    modes: ['plan', 'build'],
    permissionAction: 'none',
  },
  {
    name: 'swarm-create-channel',
    category: 'Swarm Coordination',
    description: 'Create a dedicated board channel (e.g. #backend, #tests) for sub-team coordination (coordinator/peer only).',
    modes: ['plan', 'build'],
    permissionAction: 'none',
  },
  {
    name: 'check-installed',
    category: 'Workspace Read & Search',
    description: 'Verify whether CLI binaries, distro packages, Python modules, Node packages, or native libraries are installed on this host or workspace.',
    modes: ['plan', 'build'],
    permissionAction: 'read',
  },
  {
    name: 'repo-map',
    category: 'Workspace Read & Search',
    description: 'Generate a compact symbol map (classes, functions, interfaces, types, exports) across the workspace or a subdirectory.',
    modes: ['plan', 'build'],
    permissionAction: 'read',
  },
  {
    name: 'find-symbol',
    category: 'Workspace Read & Search',
    description: 'Locate definitions and references of a symbol with exact file:line citations.',
    modes: ['plan', 'build'],
    permissionAction: 'read',
  },
  {
    name: 'get-diagnostics',
    category: 'Workspace Read & Search',
    description: 'Run fast language diagnostics (tsc, python py_compile/ruff, cargo check, go vet) and return structured file:line errors.',
    modes: ['plan', 'build'],
    permissionAction: 'read',
  },
  {
    name: 'find-files',
    category: 'Workspace Read & Search',
    description: 'Recursively find files anywhere in the workspace by glob pattern or filename substring.',
    modes: ['plan', 'build'],
    permissionAction: 'read',
  },
  {
    name: 'list-files',
    category: 'Workspace Read & Search',
    description: 'List files and subdirectories in the workspace root or any specified subdirectory.',
    modes: ['plan', 'build'],
    permissionAction: 'read',
  },
  {
    name: 'manage-mcp',
    category: 'Workspace Read & Search',
    description: 'Discover configured local MCP servers, inspect their status/tools, and connect any enabled server on demand.',
    modes: ['plan', 'build'],
    permissionAction: 'read',
  },
  {
    name: 'patch-file',
    category: 'File Editing & Shell',
    description: 'Apply an exact snippet replacement inside an existing file.',
    modes: ['build'],
    permissionAction: 'edit',
  },
  {
    name: 'read-file',
    category: 'Workspace Read & Search',
    description: 'Read contents of any non-restricted file inside the workspace with line numbers and optional start/end line pagination.',
    modes: ['plan', 'build'],
    permissionAction: 'read',
  },
  {
    name: 'run-command',
    category: 'File Editing & Shell',
    description: 'Execute a shell command in the workspace with the full user login PATH, subject to terminal & permission policies.',
    modes: ['build'],
    permissionAction: 'shell',
  },
  {
    name: 'search-files',
    category: 'Workspace Read & Search',
    description: 'Deeply search text or regex patterns across workspace source files with optional directory and glob filters.',
    modes: ['plan', 'build'],
    permissionAction: 'read',
  },
  {
    name: 'use-skill',
    category: 'Workspace Read & Search',
    description: 'Load full instructions from an installed RatKing swarm skill/plugin (SKILL.md) by name.',
    modes: ['plan', 'build'],
    permissionAction: 'read',
  },
  {
    name: 'write-file',
    category: 'File Editing & Shell',
    description: 'Create or overwrite a file in the active workspace with diff preview.',
    modes: ['build'],
    permissionAction: 'edit',
  },
];

export interface ExtensionsPaths {
  configFile: string;
  rootDir: string;
  mcpsDir: string;
  toolsDir: string;
  pluginsDir: string;
}

export interface CustomToolDefinition {
  id: string;
  name: string;
  description: string;
  filePath: string;
  absPath: string;
  runtime: 'bash' | 'python3' | 'node' | 'binary' | 'manifest';
  command: string;
  args: string[];
  source: 'file' | 'manifest';
}

export interface AgentProfile {
  id: string;
  name: string;
  description: string;
  mode: AgentMode;
  modelAlias: string | null;
  systemPrompt: string;
  builtIn?: boolean;
  allowedActions: PermissionAction[];
}

export interface CustomSlashCommand {
  id: string;
  name: string;
  description: string;
  promptTemplate: string;
}

export interface WorkspacePrefs {
  lastAgentId?: string;
  lastMode?: AgentMode;
  lastPersonaId?: string | null;
  lastModelAlias?: string;
  lastSessionId?: string;
  workbenchOpen?: boolean;
}

export interface HarnessConfig {
  activeWorkspace: string;
  recentWorkspaces: string[];
  planReviewPolicy: PlanReviewPolicy;
  terminalPolicy: TerminalPolicy;
  permissions: PermissionRule[];
  mcpServers: Record<string, McpServerConfig>;
  /** Persisted IDs of MCP servers that should reconnect automatically on startup */
  connectedMcpIds?: string[];
  /** Persisted workspace & agent preferences across restarts */
  workspacePrefs?: WorkspacePrefs;
  /** Preferred compiled llama.cpp compute backend */
  computeBackend?: ComputeBackendId;
  agents: AgentProfile[];
  slashCommands: CustomSlashCommand[];
  disabledTools: string[];
  /** Stream reasoning/thinking tokens live to the UI (on by default so reasoning models show live progress) */
  showReasoningStream?: boolean;
  /** Automatically compact session context when approaching the active model's context budget (default true) */
  autoCompact?: boolean;
  /** Legacy field kept optional for backward-compatible config parsing (tool loop is uncapped) */
  maxStepsPerTurn?: number;
  /** Unified single-source-of-truth directory paths (extensions/{mcps,tools,plugins}) */
  extensionsPaths?: ExtensionsPaths;
  /** Custom executable tools discovered inside extensions/tools/ */
  customTools?: CustomToolDefinition[];
  /** Declarative lifecycle hooks loaded from llamero.jsonc */
  hooks?: LifecycleHookConfig[];
}

export type LifecycleHookEvent =
  | 'PreToolUse'
  | 'PostToolUse'
  | 'SessionStart'
  | 'TurnComplete';

export interface LifecycleHookConfig {
  id: string;
  event: LifecycleHookEvent;
  /** Optional tool name glob matcher for PreToolUse / PostToolUse (e.g. 'write_file', 'run_command', '*') */
  matcher?: string;
  /** Shell command executed when the event fires */
  command: string;
  enabled: boolean;
  /** Max execution timeout in ms (default 15000, max 60000) */
  timeoutMs?: number;
  description?: string;
}

export interface WorkspaceEntry {
  name: string;
  relativePath: string;
  type: 'file' | 'dir';
  sizeBytes?: number;
  children?: WorkspaceEntry[];
}

export interface GitChangeFile {
  path: string;
  status: string;
  additions: number;
  deletions: number;
  diff: string;
}

export type ArtifactType = 'task' | 'plan' | 'walkthrough';

export interface TaskChecklistItem {
  id: string;
  label: string;
  status: 'pending' | 'in_progress' | 'done';
}

export interface ReviewComment {
  id: string;
  artifactType: ArtifactType | 'diff';
  sectionRef: string;
  selectedText?: string;
  body: string;
  resolved: boolean;
  createdAt: number;
}

export interface SessionArtifacts {
  taskItems: TaskChecklistItem[];
  planMarkdown: string;
  planUpdatedAt: number | null;
  walkthroughMarkdown: string;
  walkthroughUpdatedAt: number | null;
  comments: ReviewComment[];
}

export type ToolSourceKind = 'builtin' | 'custom' | 'mcp' | 'skill';

export interface ToolCallRecord {
  id: string;
  name: string;
  /** Human-friendly display name for the picked tool, skill, or MCP method */
  displayName?: string;
  /** Category indicating whether this invocation used a built-in tool, custom tool, MCP server, or skill */
  sourceKind?: ToolSourceKind;
  /** Source badge label such as server name for MCP or skill/plugin name */
  sourceLabel?: string;
  args: Record<string, unknown>;
  status: 'pending_approval' | 'pending_question' | 'running' | 'completed' | 'denied' | 'error';
  output?: string;
  diffPreview?: string;
  durationMs?: number;
  approvalId?: string;
  approvalReason?: string;
  questionId?: string;
  matchedRule?: string;
  /** True when bulky tool output was pruned during context compaction to save tokens */
  prunedOutput?: boolean;
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  source: 'exact' | 'estimated';
}

export interface SessionTokenUsage {
  totalInputTokens: number;
  totalOutputTokens: number;
  contextTokens: number;
  lastTurnInputTokens: number;
  lastTurnOutputTokens: number;
  exact: boolean;
}

export type ContextSourceKind = 'configured' | 'base_model' | 'remote_provider' | 'fallback';

export interface SessionContextBudget {
  /** Effective context window limit in tokens (per slot when parallelSlots > 1) */
  maxContextTokens: number;
  /** Number of llama-server parallel decoding slots (-np); defaults to 1 */
  parallelSlots?: number;
  /** Base model native context length if detected (GGUF *.context_length or llama-server n_ctx_train) */
  baseModelContextTokens: number | null;
  /** Explicitly configured context size (> 0), or null when defaulting to the base model context */
  configuredContextTokens: number | null;
  /** Where maxContextTokens was resolved from */
  source: ContextSourceKind;
  /** Token threshold at which auto-compaction triggers (1/3 of maxContext when unset/base_model, ~80% when configured) */
  autoCompactThresholdTokens: number;
  /** Ratio of autoCompactThresholdTokens / maxContextTokens */
  autoCompactRatio: number;
  /** Whether auto-compaction is enabled */
  autoCompactEnabled: boolean;
}

export interface CompactionMetadata {
  trigger: 'manual' | 'auto' | 'overflow_recovery';
  method: 'llm' | 'fallback';
  summarizedMessageCount: number;
  prunedToolOutputCount: number;
  tokensBefore: number;
  tokensAfter: number;
  contextLimit: number;
  thresholdTokens: number;
  contextSource: ContextSourceKind;
  modelAlias: string;
  customInstructions?: string;
}

export interface AgentMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  reasoning?: string;
  /** Core mode/agent active when this message was produced */
  agentId?: string;
  /** Optional persona refinement active when this message was produced */
  personaId?: string | null;
  /** Model alias active when this message was produced */
  modelAlias?: string;
  attachments?: string[];
  toolCalls?: ToolCallRecord[];
  usage?: TokenUsage;
  timestamp: number;
  compacted?: boolean;
  /** Detailed metadata for Llamero compaction checkpoint messages */
  compaction?: CompactionMetadata;
  /** ID of the compaction checkpoint message that archived this earlier message out of the active LLM window */
  compactedIntoId?: string;
}

export type SessionStatus =
  | 'idle'
  | 'queued'
  | 'running'
  | 'compacting'
  | 'awaiting_approval'
  | 'awaiting_question'
  | 'awaiting_plan_review'
  | 'error';

export interface SessionCheckpoint {
  id: string;
  /** User message ID that started this turn */
  messageId: string;
  /** Short preview of the user prompt for this turn */
  label: string;
  /** Shadow git tree SHA capturing exact tracked+untracked workspace state before the turn (null if non-git workspace) */
  treeSha: string | null;
  workspacePath: string;
  changedFilesCount: number;
  timestamp: number;
}

export interface VerificationConfig {
  enabled: boolean;
  /** Shell command to verify workspace health (e.g. "npm test", "cargo test", "pytest") */
  command: string;
  /** Max bounded auto-fix retries when verification fails (1..8) */
  maxAttempts: number;
  /** Automatically rewind workspace files to the pre-turn checkpoint if all attempts fail */
  autoRewindOnExhausted: boolean;
  lastStatus?: 'idle' | 'running' | 'passed' | 'failed';
  lastRunAt?: number | null;
  lastOutput?: string;
  attemptsUsed?: number;
}

export interface AgentSession {
  id: string;
  title: string;
  workspacePath: string;
  agentId: string;
  mode: AgentMode;
  /** Optional orthogonal persona that refines the Build/Plan system prompt */
  personaId?: string | null;
  modelAlias: string;
  status: SessionStatus;
  messages: AgentMessage[];
  artifacts: SessionArtifacts;
  tokenEstimate: number;
  usage: SessionTokenUsage;
  /** Resolved context window and auto-compact budget for the session's active model */
  contextBudget?: SessionContextBudget;
  /** Optional swarm membership metadata when this session is managed by a native SwarmRun */
  swarmContext?: {
    swarmId: string;
    memberName: string;
    role: 'coordinator' | 'worker' | 'peer' | 'verifier';
    topology: 'peer_swarm' | 'coordinator_team';
    boardDir: string;
    worktreePath?: string | null;
  } | null;
  touchedFiles: string[];
  /** Automatic pre-turn workspace checkpoints for instant rewind */
  checkpoints?: SessionCheckpoint[];
  /** Optional bounded Fix-Until-Green verification loop configuration */
  verification?: VerificationConfig | null;
  /** Transient live stage description while running (e.g. loading model, prefill, thinking, tool call) */
  activity?: string | null;
  error?: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface PendingApproval {
  id: string;
  sessionId: string;
  toolCallId: string;
  toolName: string;
  action: PermissionAction;
  resource: string;
  args: Record<string, unknown>;
  reason: string;
  matchedRule: string;
}

export interface AgentQuestionItem {
  id: string;
  question: string;
  options: string[];
  isMultiSelect?: boolean;
}

export interface PendingQuestion {
  id: string;
  sessionId: string;
  toolCallId: string;
  agentId: string;
  title?: string;
  questions: AgentQuestionItem[];
  createdAt: number;
}

export interface QuestionAnswerItem {
  questionId: string;
  question: string;
  selectedOptions: string[];
  customAnswer?: string;
}

export interface QuestionAnswerPayload {
  answers: QuestionAnswerItem[];
  skipped?: boolean;
}

/** Auto-compaction fires when the active window reaches this fraction of the model's per-slot context. */
export const AUTO_COMPACT_CONTEXT_RATIO = 1 / 3;
