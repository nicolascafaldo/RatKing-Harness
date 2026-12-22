export type SwarmTopology = 'peer_swarm' | 'coordinator_team';

export type SwarmRole = 'coordinator' | 'worker' | 'peer' | 'verifier';

export type SwarmMemberState =
  | 'idle'
  | 'working'
  | 'waiting'
  | 'done'
  | 'stopped'
  | 'error';

export type SwarmRunStatus = 'idle' | 'running' | 'completed' | 'stopped' | 'error';

export type SwarmWakeMode = 'mentions' | 'any';

export interface SwarmBoardMessage {
  id: string;
  agent: string;
  channel: string;
  text: string;
  mentions: string[];
  timestamp: number;
}

export interface SwarmChannel {
  name: string;
  description: string;
  members: string[];
}

export interface SwarmMember {
  name: string;
  role: SwarmRole;
  sessionId: string;
  modelAlias: string;
  state: SwarmMemberState;
  wakeMode: SwarmWakeMode;
  worktreePath: string | null;
  worktreeBranch: string | null;
  turnCount: number;
  tokensUsed: number;
  lastActiveAt: number;
  lastError: string | null;
}

export interface SwarmRun {
  id: string;
  title: string;
  goal: string;
  topology: SwarmTopology;
  workspacePath: string;
  boardDir: string;
  modelAlias: string;
  status: SwarmRunStatus;
  useGitWorktrees: boolean;
  maxTurnsPerAgent: number;
  createdAt: number;
  updatedAt: number;
  members: SwarmMember[];
  channels: SwarmChannel[];
  messages: SwarmBoardMessage[];
}

export interface SwarmLaunchRequest {
  title?: string;
  goal: string;
  topology: SwarmTopology;
  modelAlias: string;
  agentCount?: number;
  includeVerifier?: boolean;
  useGitWorktrees?: boolean;
  maxTurnsPerAgent?: number;
  workspacePath?: string;
}

export interface SwarmStateSnapshot {
  runs: SwarmRun[];
  activeRunId: string | null;
  workspacePath: string;
  gitAvailable: boolean;
  gitUnavailableReason?: string;
  swarmMdDetected: boolean;
  activeModelParallelSlots: number;
}

export interface SwarmAddMemberRequest {
  name: string;
  brief: string;
  role?: SwarmRole;
  modelAlias?: string;
  wakeMode?: SwarmWakeMode;
}

export function isSwarmModelAlias(alias?: string | null): boolean {
  if (!alias) return false;
  return /(?:\bswarm\b|multi[-_ ]?agent)/i.test(alias);
}

export function isSwarmCapableModel(
  alias?: string | null,
  parallelSlots?: number | null
): boolean {
  if (!alias || !alias.trim()) return false;
  if (typeof parallelSlots === 'number') {
    return parallelSlots >= 1 || parallelSlots === -1;
  }
  return true;
}
