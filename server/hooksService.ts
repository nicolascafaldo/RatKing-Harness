import { spawn } from 'node:child_process';
import type {
  LifecycleHookConfig,
  LifecycleHookEvent,
} from '../shared/harnessTypes.ts';
import { getEnrichedEnv } from './hostEnvironment.ts';

export interface HookExecutionContext {
  event: LifecycleHookEvent;
  workspacePath: string;
  sessionId: string;
  toolName?: string;
  canonicalKey?: string;
  toolArgs?: Record<string, unknown>;
  toolStatus?: string;
  turnStatus?: string;
}

export interface HookRunResult {
  blocked: boolean;
  blockReason?: string;
  outputs: Array<{ hookId: string; exitCode: number; output: string }>;
}

function hookMatcherMatches(matcher: string | undefined, toolName?: string, canonicalKey?: string): boolean {
  const pattern = (matcher || '*').trim();
  if (!pattern || pattern === '*') return true;
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*');
  const re = new RegExp(`^${escaped}$`, 'i');
  return Boolean(
    (toolName && re.test(toolName)) ||
      (canonicalKey && re.test(canonicalKey))
  );
}

function execHookCommand(
  command: string,
  cwd: string,
  env: NodeJS.ProcessEnv,
  timeoutMs: number
): Promise<{ exitCode: number; output: string }> {
  return new Promise((resolve) => {
    const isPosix = process.platform !== 'win32';
    const child = spawn('/bin/bash', ['-lc', command], {
      cwd,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: isPosix,
    });
    let out = '';
    let settled = false;
    const finish = (exitCode: number, text: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ exitCode, output: text.trim().slice(0, 4000) });
    };

    const timer = setTimeout(() => {
      if (isPosix && child.pid) {
        try {
          process.kill(-child.pid, 'SIGKILL');
        } catch {
          try { child.kill('SIGKILL'); } catch { /* ignore */ }
        }
      } else {
        try {
          child.kill('SIGKILL');
        } catch {
          // ignore
        }
      }
      finish(124, `${out}\n[hook timed out after ${timeoutMs}ms]`);
    }, timeoutMs);

    child.stdout?.on('data', (chunk) => {
      if (out.length < 8192) out += chunk.toString();
    });
    child.stderr?.on('data', (chunk) => {
      if (out.length < 8192) out += chunk.toString();
    });
    child.on('error', (err) => finish(1, err.message));
    child.on('close', (code) => finish(code ?? 0, out));
  });
}

/**
 * Executes all enabled lifecycle hooks matching `ctx.event` (and `ctx.toolName` matcher
 * for PreToolUse / PostToolUse). For PreToolUse, exit code 2 blocks the tool call and
 * surfaces stdout/stderr as the block reason.
 */
export async function runLifecycleHooks(
  hooks: LifecycleHookConfig[] | undefined,
  ctx: HookExecutionContext
): Promise<HookRunResult> {
  if (!hooks || hooks.length === 0) {
    return { blocked: false, outputs: [] };
  }

  const matching = hooks.filter((h) => {
    if (!h.enabled || !h.command?.trim()) return false;
    if (h.event !== ctx.event) return false;
    if (ctx.event === 'PreToolUse' || ctx.event === 'PostToolUse') {
      return hookMatcherMatches(h.matcher, ctx.toolName, ctx.canonicalKey);
    }
    return true;
  });

  if (matching.length === 0) {
    return { blocked: false, outputs: [] };
  }

  const outputs: HookRunResult['outputs'] = [];
  const env = getEnrichedEnv({
    LLAMERO_HOOK_EVENT: ctx.event,
    LLAMERO_HOOK_SESSION: ctx.sessionId,
    LLAMERO_HOOK_WORKSPACE: ctx.workspacePath,
    ...(ctx.toolName ? { LLAMERO_HOOK_TOOL: ctx.toolName } : {}),
    ...(ctx.canonicalKey ? { LLAMERO_HOOK_TOOL_KEY: ctx.canonicalKey } : {}),
    ...(ctx.toolArgs
      ? { LLAMERO_HOOK_ARGS: JSON.stringify(ctx.toolArgs).slice(0, 8192) }
      : {}),
    ...(ctx.toolStatus ? { LLAMERO_HOOK_STATUS: ctx.toolStatus } : {}),
    ...(ctx.turnStatus ? { LLAMERO_HOOK_TURN_STATUS: ctx.turnStatus } : {}),
  });

  for (const hook of matching) {
    const timeoutMs = Math.max(500, Math.min(60_000, hook.timeoutMs ?? 15_000));
    const res = await execHookCommand(hook.command, ctx.workspacePath, env, timeoutMs);
    outputs.push({ hookId: hook.id, exitCode: res.exitCode, output: res.output });
    if (ctx.event === 'PreToolUse' && res.exitCode === 2) {
      return {
        blocked: true,
        blockReason: res.output || `Blocked by PreToolUse hook "${hook.id}".`,
        outputs,
      };
    }
  }

  return { blocked: false, outputs };
}
