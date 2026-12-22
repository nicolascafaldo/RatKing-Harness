import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, Bell, Plus } from 'lucide-react';
import type {
  BackendBuildState,
  ComputeBackendId,
  DaemonConfig,
  DaemonLogEntry,
  HostTelemetrySnapshot,
  LocalGgufFile,
  LocalScanResult,
  ModelEntry,
  PullJob,
  PullMethod,
  RuntimeStatus,
} from '../shared/types';
import { detectModelCapabilities } from '../shared/modelCapabilities';
import type {
  AgentMode,
  AgentSession,
  ArtifactType,
  HarnessConfig,
  McpServerRuntime,
  PendingApproval,
  PendingQuestion,
  QuestionAnswerPayload,
} from '../shared/harnessTypes';
import type {
  SwarmLaunchRequest,
  SwarmRun,
  SwarmStateSnapshot,
} from '../shared/swarmTypes';
import { HomeView, type HomeDestination } from './components/HomeView';
import { ModelConfigView } from './components/ModelConfigView';
import { SettingsView, type SettingsTabId } from './components/SettingsView';
import { ModelEditorDrawer } from './components/ModelEditorDrawer';
import { WorkspaceView } from './components/workspace/WorkspaceView';
import { KineticSlashes, LlameroIcon, RatKingBrandMark } from './components/LlameroMark';
import { NewspaperCollageBackdrop } from './components/NewspaperCollageBackdrop';
import { applyTheme, loadSavedTheme, type ThemeId } from './themes/theme';
import {
  loadNotificationPrefs,
  sendAttentionNotification,
} from './utils/notifications';

type AppSection = 'home' | 'workspace' | 'models' | 'settings';

interface ToastMessage {
  id: number;
  kind: 'info' | 'error';
  text: string;
}

const SECTION_TITLES: Record<Exclude<AppSection, 'home' | 'workspace'>, string> = {
  models: 'Models & Hub',
  settings: 'Settings',
};

export default function App() {
  const [section, setSection] = useState<AppSection>('home');
  const [settingsTab, setSettingsTab] = useState<SettingsTabId>('appearance');
  const [themeId, setThemeId] = useState<ThemeId>(() => loadSavedTheme());

  const [config, setConfig] = useState<DaemonConfig | null>(null);
  const [rawYaml, setRawYaml] = useState('');
  const [status, setStatus] = useState<RuntimeStatus | null>(null);
  const [telemetry, setTelemetry] = useState<HostTelemetrySnapshot | null>(null);
  const [localScan, setLocalScan] = useState<LocalScanResult | null>(null);
  const [logs, setLogs] = useState<DaemonLogEntry[]>([]);
  const [pulls, setPulls] = useState<PullJob[]>([]);

  // Harness / Swarm state
  const [harnessConfig, setHarnessConfig] = useState<HarnessConfig | null>(null);
  const [sessions, setSessions] = useState<AgentSession[]>([]);
  const [mcpRuntimes, setMcpRuntimes] = useState<McpServerRuntime[]>([]);
  const [pendingApprovals, setPendingApprovals] = useState<PendingApproval[]>([]);
  const [pendingQuestions, setPendingQuestions] = useState<PendingQuestion[]>([]);
  const [backendBuild, setBackendBuild] = useState<BackendBuildState | null>(null);
  const [swarmState, setSwarmState] = useState<SwarmStateSnapshot | null>(null);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingModel, setEditingModel] = useState<ModelEntry | null>(null);
  const [drawerMode, setDrawerMode] = useState<'create' | 'edit' | 'duplicate' | 'register-local'>('create');

  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  useEffect(() => {
    applyTheme(themeId);
  }, [themeId]);

  const handleSelectTheme = useCallback((next: ThemeId) => {
    setThemeId(next);
    applyTheme(next);
  }, []);

  const pushToast = useCallback((text: string, kind: 'info' | 'error' = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev.slice(-3), { id, kind, text }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3400);
  }, []);

  // Push / Desktop Attention Notifications (deduplicated; silent on initial hydration)
  const notificationsHydratedRef = useRef(false);
  const seenApprovalIdsRef = useRef<Set<string>>(new Set());
  const seenQuestionIdsRef = useRef<Set<string>>(new Set());
  const prevSessionStatusRef = useRef<Map<string, string>>(new Map());

  useEffect(() => {
    const off = window.llamadDesktop?.onNotificationClick?.((data) => {
      if (data?.tab === 'workspace' || !data?.tab) {
        setSection('workspace');
      }
      if (data?.sessionId) {
        setHarnessConfig((prev) =>
          prev
            ? {
                ...prev,
                workspacePrefs: { ...(prev.workspacePrefs || {}), lastSessionId: data.sessionId || undefined },
              }
            : prev
        );
      }
    });
    return () => {
      off?.();
    };
  }, []);

  useEffect(() => {
    if (loading) return;
    if (!notificationsHydratedRef.current) {
      notificationsHydratedRef.current = true;
      for (const a of pendingApprovals) seenApprovalIdsRef.current.add(a.id);
      for (const q of pendingQuestions) seenQuestionIdsRef.current.add(q.id);
      for (const s of sessions) prevSessionStatusRef.current.set(s.id, s.status);
      return;
    }

    for (const a of pendingApprovals) {
      if (seenApprovalIdsRef.current.has(a.id)) continue;
      seenApprovalIdsRef.current.add(a.id);
      void sendAttentionNotification({
        title: `RatKing · Approval Needed (${a.toolName})`,
        body: `${a.action.toUpperCase()}: ${a.resource || a.reason || 'Tool execution requires approval'}`,
        tag: `approval-${a.id}`,
        sessionId: a.sessionId,
        tab: 'workspace',
        urgency: 'critical',
        onClick: () => setSection('workspace'),
      });
    }

    for (const q of pendingQuestions) {
      if (seenQuestionIdsRef.current.has(q.id)) continue;
      seenQuestionIdsRef.current.add(q.id);
      const firstQ = q.questions[0]?.question || q.title || 'An agent is waiting for your input.';
      void sendAttentionNotification({
        title: 'RatKing · Agent Needs Input',
        body: firstQ,
        tag: `question-${q.id}`,
        sessionId: q.sessionId,
        tab: 'workspace',
        urgency: 'critical',
        onClick: () => setSection('workspace'),
      });
    }

    const prefs = loadNotificationPrefs();
    for (const s of sessions) {
      const prevStatus = prevSessionStatusRef.current.get(s.id);
      if (prevStatus && prevStatus !== s.status) {
        if (s.status === 'awaiting_plan_review') {
          void sendAttentionNotification({
            title: 'RatKing · Plan Ready for Review',
            body: `${s.title} is waiting for your plan approval.`,
            tag: `plan-${s.id}`,
            sessionId: s.id,
            tab: 'workspace',
            urgency: 'normal',
            onClick: () => setSection('workspace'),
          });
        } else if (prevStatus === 'running' && s.status === 'error') {
          void sendAttentionNotification({
            title: 'RatKing · Agent Error',
            body: s.error || `${s.title} encountered an error.`,
            tag: `error-${s.id}`,
            sessionId: s.id,
            tab: 'workspace',
            urgency: 'critical',
            onClick: () => setSection('workspace'),
          });
        } else if (
          prevStatus === 'running' &&
          s.status === 'idle' &&
          prefs.notifyOnTurnComplete
        ) {
          void sendAttentionNotification({
            title: 'RatKing · Turn Complete',
            body: `${s.title} finished and is ready for review.`,
            tag: `done-${s.id}`,
            sessionId: s.id,
            tab: 'workspace',
            urgency: 'normal',
            onlyWhenUnfocused: true,
            onClick: () => setSection('workspace'),
          });
        }
      }
      prevSessionStatusRef.current.set(s.id, s.status);
    }
  }, [loading, pendingApprovals, pendingQuestions, sessions]);

  const refreshLocalScan = useCallback(async () => {
    try {
      const res = await fetch('/api/local-ggufs');
      if (res.ok) {
        const data = (await res.json()) as LocalScanResult;
        setLocalScan(data);
      }
    } catch {
      // ignore
    }
  }, []);

  const refreshBackendState = useCallback(async () => {
    try {
      const res = await fetch('/api/runtime/backend');
      if (res.ok) {
        setBackendBuild((await res.json()) as BackendBuildState);
      }
    } catch {
      // ignore
    }
  }, []);

  const fetchInitialState = async () => {
    try {
      const [daemonRes, harnessRes, backendRes, swarmRes] = await Promise.all([
        fetch('/api/state'),
        fetch('/api/harness/state'),
        fetch('/api/runtime/backend').catch(() => null),
        fetch('/api/swarm/state').catch(() => null),
      ]);
      if (!daemonRes.ok) throw new Error(`HTTP ${daemonRes.status}`);
      const data = await daemonRes.json();
      setConfig(data.config);
      setRawYaml(data.rawYaml);
      setStatus(data.status);
      setTelemetry(data.telemetry || null);
      setLocalScan(data.localScan || null);
      setLogs(data.logs || []);
      setPulls(data.pulls || []);

      if (harnessRes.ok) {
        const hData = await harnessRes.json();
        setHarnessConfig(hData.config || null);
        setSessions(hData.sessions || []);
        setMcpRuntimes(hData.mcpRuntimes || []);
        setPendingApprovals(hData.pendingApprovals || []);
        setPendingQuestions(hData.pendingQuestions || []);
      }

      if (backendRes && backendRes.ok) {
        setBackendBuild((await backendRes.json()) as BackendBuildState);
      }

      if (swarmRes && swarmRes.ok) {
        setSwarmState((await swarmRes.json()) as SwarmStateSnapshot);
      }

      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed to connect to RatKing daemon.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchInitialState();

    let hasConnectedOnce = false;
    const es = new EventSource('/api/events');
    es.onopen = () => {
      if (hasConnectedOnce) {
        void fetchInitialState();
      }
      hasConnectedOnce = true;
    };
    es.addEventListener('status', (evt) => {
      try {
        setStatus(JSON.parse((evt as MessageEvent).data));
      } catch {
        // ignore
      }
    });
    es.addEventListener('telemetry', (evt) => {
      try {
        setTelemetry(JSON.parse((evt as MessageEvent).data));
      } catch {
        // ignore
      }
    });
    es.addEventListener('log', (evt) => {
      try {
        const entry = JSON.parse((evt as MessageEvent).data) as DaemonLogEntry;
        setLogs((prev) => [...prev.slice(-399), entry]);
      } catch {
        // ignore
      }
    });
    es.addEventListener('logs-cleared', () => {
      setLogs([]);
    });
    es.addEventListener('config', (evt) => {
      try {
        const payload = JSON.parse((evt as MessageEvent).data) as {
          config: DaemonConfig;
          rawYaml: string;
        };
        setConfig(payload.config);
        setRawYaml(payload.rawYaml);
        void refreshLocalScan();
      } catch {
        // ignore
      }
    });
    es.addEventListener('pull', (evt) => {
      try {
        const job = JSON.parse((evt as MessageEvent).data) as PullJob;
        setPulls((prev) => {
          const idx = prev.findIndex((j) => j.id === job.id);
          if (idx === -1) return [job, ...prev];
          const copy = [...prev];
          copy[idx] = job;
          return copy;
        });
        if (job.status === 'completed') {
          void refreshLocalScan();
        }
      } catch {
        // ignore
      }
    });

    // Harness live SSE events
    es.addEventListener('session-update', (evt) => {
      try {
        const updated = JSON.parse((evt as MessageEvent).data) as AgentSession;
        setSessions((prev) => {
          const idx = prev.findIndex((s) => s.id === updated.id);
          if (idx === -1) return [updated, ...prev];
          const copy = [...prev];
          copy[idx] = updated;
          return copy.sort((a, b) => b.updatedAt - a.updatedAt);
        });
      } catch {
        // ignore
      }
    });
    es.addEventListener('session-delta', (evt) => {
      try {
        const { sessionId, messageId, delta, reasoningDelta, activity } = JSON.parse(
          (evt as MessageEvent).data
        ) as {
          sessionId: string;
          messageId: string;
          delta?: string;
          reasoningDelta?: string;
          activity?: string | null;
        };
        setSessions((prev) =>
          prev.map((s) => {
            if (s.id !== sessionId) return s;
            const nextActivity = activity !== undefined ? activity : s.activity;
            const hasMsgDelta = Boolean(messageId && (delta || reasoningDelta));
            return {
              ...s,
              activity: nextActivity,
              messages: hasMsgDelta
                ? s.messages.map((m) =>
                    m.id === messageId
                      ? {
                          ...m,
                          content: delta ? m.content + delta : m.content,
                          ...(reasoningDelta
                            ? { reasoning: (m.reasoning || '') + reasoningDelta }
                            : {}),
                        }
                      : m
                  )
                : s.messages,
            };
          })
        );
      } catch {
        // ignore
      }
    });
    es.addEventListener('session-deleted', (evt) => {
      try {
        const { id } = JSON.parse((evt as MessageEvent).data) as { id: string };
        setSessions((prev) => prev.filter((s) => s.id !== id));
      } catch {
        // ignore
      }
    });
    es.addEventListener('harness-config', (evt) => {
      try {
        setHarnessConfig(JSON.parse((evt as MessageEvent).data));
      } catch {
        // ignore
      }
    });
    es.addEventListener('approvals-update', (evt) => {
      try {
        setPendingApprovals(JSON.parse((evt as MessageEvent).data));
      } catch {
        // ignore
      }
    });
    es.addEventListener('questions-update', (evt) => {
      try {
        setPendingQuestions(JSON.parse((evt as MessageEvent).data));
      } catch {
        // ignore
      }
    });
    es.addEventListener('mcp-update', (evt) => {
      try {
        setMcpRuntimes(JSON.parse((evt as MessageEvent).data));
      } catch {
        // ignore
      }
    });
    es.addEventListener('backend-build', (evt) => {
      try {
        setBackendBuild(JSON.parse((evt as MessageEvent).data));
      } catch {
        // ignore
      }
    });
    es.addEventListener('swarm-update', (evt) => {
      try {
        setSwarmState(JSON.parse((evt as MessageEvent).data));
      } catch {
        // ignore
      }
    });

    return () => {
      es.close();
    };
  }, [refreshLocalScan]);

  // Safety resync poll ONLY while any session is actively running/queued/compacting,
  // ensuring the UI never stalls even if an SSE connection drops under heavy local load.
  const hasActiveSession = sessions.some(
    (s) => s.status === 'running' || s.status === 'queued' || s.status === 'compacting'
  );
  useEffect(() => {
    if (!hasActiveSession) return;
    let cancelled = false;
    const timer = window.setInterval(async () => {
      try {
        const res = await fetch('/api/harness/state');
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as {
          sessions?: AgentSession[];
          pendingApprovals?: PendingApproval[];
          pendingQuestions?: PendingQuestion[];
        };
        if (cancelled) return;
        if (Array.isArray(data.sessions)) {
          const polledSessions = data.sessions;
          setSessions((prev) => {
            const prevById = new Map(prev.map((s) => [s.id, s]));
            return polledSessions.map((remote) => {
              const local = prevById.get(remote.id);
              if (!local || remote.status !== local.status) return remote;
              if (remote.messages.length !== local.messages.length) return remote;
              const lastIdx = remote.messages.length - 1;
              if (lastIdx < 0) return remote;
              const rLast = remote.messages[lastIdx];
              const lLast = local.messages[lastIdx];
              if (rLast.id !== lLast.id) return remote;
              // Preserve slightly newer in-flight SSE deltas if the poll response raced ahead
              const mergedLast = {
                ...rLast,
                content: lLast.content.length > rLast.content.length ? lLast.content : rLast.content,
                reasoning:
                  (lLast.reasoning?.length || 0) > (rLast.reasoning?.length || 0)
                    ? lLast.reasoning
                    : rLast.reasoning,
              };
              const msgs = [...remote.messages];
              msgs[lastIdx] = mergedLast;
              return { ...remote, messages: msgs };
            });
          });
        }
        if (Array.isArray(data.pendingApprovals)) {
          setPendingApprovals(data.pendingApprovals);
        }
        if (Array.isArray(data.pendingQuestions)) {
          setPendingQuestions(data.pendingQuestions);
        }
      } catch {
        // ignore transient poll failures
      }
    }, 2500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [hasActiveSession]);

  const handleHomeNavigate = (dest: HomeDestination) => {
    if (dest === 'settings') {
      setSettingsTab('appearance');
    }
    setSection(dest);
  };

  // Daemon handlers
  const handleLoadModel = async (alias: string) => {
    const res = await fetch('/api/lifecycle/load', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ alias }),
    });
    const data = await res.json();
    if (data.status) setStatus(data.status);
    if (res.ok) {
      pushToast(`Loaded "${alias}"`);
    } else {
      pushToast(data.error || `Failed to load "${alias}"`, 'error');
    }
  };

  const handleUnloadActive = async () => {
    const res = await fetch('/api/lifecycle/unload', { method: 'POST' });
    const data = await res.json();
    if (data.status) setStatus(data.status);
    pushToast('Model unloaded');
  };

  const handleSaveModel = async (
    originalAlias: string | null,
    entry: ModelEntry,
    restartAfterSave = false
  ) => {
    const url = originalAlias
      ? `/api/models/${encodeURIComponent(originalAlias)}`
      : '/api/models';
    const method = originalAlias ? 'PUT' : 'POST';

    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(entry),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Could not save model preset.');
    }
    setConfig(data.config);
    setRawYaml(data.rawYaml);
    void refreshLocalScan();

    if (restartAfterSave) {
      pushToast(`Saved "${entry.alias}" — restarting llama-server...`);
      await fetch('/api/lifecycle/unload', { method: 'POST' });
      await handleLoadModel(entry.alias);
    } else {
      pushToast(originalAlias ? `Saved "${entry.alias}"` : `Added "${entry.alias}"`);
    }
  };

  const handleDeleteModel = async (alias: string) => {
    const res = await fetch(`/api/models/${encodeURIComponent(alias)}`, {
      method: 'DELETE',
    });
    const data = await res.json();
    if (res.ok) {
      setConfig(data.config);
      setRawYaml(data.rawYaml);
      void refreshLocalScan();
      pushToast(`Removed "${alias}"`);
    } else {
      pushToast(data.error || 'Delete failed', 'error');
    }
  };

  const handleSaveRawYaml = async (yamlText: string) => {
    const res = await fetch('/api/config/yaml', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ yaml: yamlText }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'YAML validation failed.');
    setConfig(data.config);
    setRawYaml(data.rawYaml);
    void refreshLocalScan();
    pushToast('Saved and reloaded models.yaml');
  };

  const handleUpdateSettings = async (patch: Partial<DaemonConfig>) => {
    const res = await fetch('/api/config/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    const data = await res.json();
    if (!res.ok) {
      pushToast(data.error || 'Failed to update settings.', 'error');
      throw new Error(data.error || 'Failed to update settings.');
    }
    setConfig(data.config);
    setRawYaml(data.rawYaml);
    if (data.status) setStatus(data.status);
    if (patch.modelsDir !== undefined || patch.ggufSecurityScan !== undefined) {
      await refreshLocalScan();
    }
    pushToast(
      patch.ggufSecurityScan !== undefined
        ? patch.ggufSecurityScan
          ? 'GGUF security scanning enabled'
          : 'GGUF security scanning turned off (on-demand only)'
        : 'Settings saved'
    );
  };

  const handleStartPull = async (payload: {
    repoId: string;
    filePath: string;
    quant: string;
    alias: string;
    method: PullMethod;
    sizeBytes: number;
    scanAfterPull?: boolean;
    pipelineTag?: string | null;
  }) => {
    const res = await fetch('/api/hf/pull', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
      pushToast(data.error || 'Failed to start pull.', 'error');
      throw new Error(data.error || 'Failed to start pull.');
    }
    if (data.job) {
      setPulls((prev) => {
        const exists = prev.some((j) => j.id === data.job.id);
        return exists ? prev : [data.job, ...prev];
      });
      pushToast(
        payload.method === 'hf-flag'
          ? `Registered "${data.job.alias}" via -hf`
          : `Started downloading "${data.job.alias}"`
      );
    }
  };

  const handleCancelPull = async (id: string) => {
    await fetch(`/api/hf/pull/${encodeURIComponent(id)}/cancel`, { method: 'POST' });
    pushToast('Cancelled download');
  };

  const handleClearLogs = async () => {
    await fetch('/api/logs', { method: 'DELETE' });
    setLogs([]);
    pushToast('Cleared log buffer');
  };

  const handleRebuildBackend = async (backend: ComputeBackendId, sourceDir?: string) => {
    const res = await fetch('/api/runtime/backend/rebuild', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ backend, sourceDir }),
    });
    const data = await res.json();
    if (!res.ok) {
      pushToast(data.error || 'Could not start backend rebuild', 'error');
      return;
    }
    if (data.state) setBackendBuild(data.state);
    pushToast(`Rebuilding llama-server for ${backend.toUpperCase()}...`);
  };

  const handleCancelBackendBuild = async () => {
    const res = await fetch('/api/runtime/backend/cancel', { method: 'POST' });
    const data = await res.json().catch(() => ({}));
    if (data.state) setBackendBuild(data.state);
    pushToast('Cancelled backend build');
  };

  const handleRestartApp = async () => {
    pushToast('Restarting RatKing...');
    if (window.llamadDesktop?.relaunchApp) {
      await window.llamadDesktop.relaunchApp();
      return;
    }
    await fetch('/api/runtime/restart', { method: 'POST' }).catch(() => null);
    const poll = setInterval(async () => {
      try {
        const res = await fetch('/api/state', { cache: 'no-store' });
        if (res.ok) {
          clearInterval(poll);
          window.location.reload();
        }
      } catch {
        // waiting for restarted server
      }
    }, 600);
  };

  // Harness / IDE handlers
  const handleUpdateHarnessConfig = async (patch: Partial<HarnessConfig>) => {
    const res = await fetch('/api/harness/config', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    const data = await res.json();
    if (!res.ok) {
      pushToast(data.error || 'Failed to save configuration', 'error');
      throw new Error(data.error || 'Failed to save configuration');
    }
    if (data.config) setHarnessConfig(data.config);
    if (data.mcpRuntimes) setMcpRuntimes(data.mcpRuntimes);
  };

  const handleRescanExtensions = async (silent = false) => {
    try {
      const res = await fetch('/api/extensions/rescan', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        if (!silent) pushToast(data.error || 'Failed to rescan extensions', 'error');
        return;
      }
      if (data.config) setHarnessConfig(data.config);
      if (data.mcpRuntimes) setMcpRuntimes(data.mcpRuntimes);
      if (!silent) {
        const mcps = Object.keys(data.config?.mcpServers || {}).length;
        const tools = (data.config?.customTools || []).length;
        const plugins = (data.config?.slashCommands || []).length;
        pushToast(`Rescanned extensions: ${mcps} MCP, ${tools} tools, ${plugins} skills + plugins`);
      }
    } catch {
      if (!silent) pushToast('Failed to rescan extensions folder', 'error');
    }
  };

  const handleCreateCustomTool = async (payload: {
    name: string;
    description: string;
    language: 'sh' | 'py' | 'js';
    code: string;
  }) => {
    const res = await fetch('/api/extensions/tools', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
      pushToast(data.error || 'Failed to create tool script', 'error');
      throw new Error(data.error || 'Failed to create tool script');
    }
    if (data.config) setHarnessConfig(data.config);
    if (data.mcpRuntimes) setMcpRuntimes(data.mcpRuntimes);
  };

  const handleDeleteCustomTool = async (filePath: string) => {
    const res = await fetch(`/api/extensions/tools/${encodeURIComponent(filePath)}`, {
      method: 'DELETE',
    });
    const data = await res.json();
    if (!res.ok) {
      pushToast(data.error || 'Failed to remove tool file', 'error');
      throw new Error(data.error || 'Failed to remove tool file');
    }
    if (data.config) setHarnessConfig(data.config);
    if (data.mcpRuntimes) setMcpRuntimes(data.mcpRuntimes);
  };

  const handleCreateSession = async (opts?: {
    title?: string;
    workspacePath?: string;
    agentId?: string;
    mode?: AgentMode;
    personaId?: string | null;
    modelAlias?: string;
  }): Promise<AgentSession> => {
    const res = await fetch('/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(opts || {}),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to create session');
    setSessions((prev) => {
      const filtered = prev.filter((s) => s.id !== data.session.id);
      return [data.session, ...filtered];
    });
    return data.session as AgentSession;
  };

  const handleUpdateSessionMeta = async (
    sessionId: string,
    patch: {
      title?: string;
      agentId?: string;
      mode?: AgentMode;
      personaId?: string | null;
      modelAlias?: string;
    }
  ) => {
    const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    const data = await res.json();
    if (res.ok && data.session) {
      setSessions((prev) => prev.map((s) => (s.id === sessionId ? data.session : s)));
    }
  };

  const handleDeleteSession = async (sessionId: string) => {
    await fetch(`/api/sessions/${encodeURIComponent(sessionId)}`, { method: 'DELETE' });
    setSessions((prev) => prev.filter((s) => s.id !== sessionId));
  };

  const handleSendPrompt = async (sessionId: string, content: string, attachments: string[]) => {
    const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content, attachments }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      pushToast(data.error || 'Failed to send prompt', 'error');
      return;
    }
    if (data.session) {
      const updated = data.session as AgentSession;
      setSessions((prev) => {
        const idx = prev.findIndex((s) => s.id === updated.id);
        if (idx === -1) return [updated, ...prev];
        const copy = [...prev];
        copy[idx] = updated;
        return copy.sort((a, b) => b.updatedAt - a.updatedAt);
      });
    }
  };

  const handleStopSession = async (sessionId: string) => {
    await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/stop`, { method: 'POST' });
    pushToast('Stopped active agent run');
  };

  const handleCompactSession = async (sessionId: string, instructions?: string) => {
    const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/compact`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(instructions?.trim() ? { instructions: instructions.trim() } : {}),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      pushToast(data.error || 'Compact failed', 'error');
    }
  };

  const handleInitAgentsMd = async (sessionId: string) => {
    const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/init-agents`, {
      method: 'POST',
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      pushToast(data.error || 'Could not create AGENTS.md', 'error');
    }
  };

  const handleAddComment = async (
    sessionId: string,
    payload: { artifactType: ArtifactType | 'diff'; sectionRef: string; selectedText?: string; body: string }
  ) => {
    const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/comments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      pushToast(data.error || 'Could not add comment', 'error');
    }
  };

  const handleToggleComment = async (sessionId: string, commentId: string) => {
    await fetch(
      `/api/sessions/${encodeURIComponent(sessionId)}/comments/${encodeURIComponent(commentId)}/toggle`,
      { method: 'POST' }
    );
  };

  const handleApprovePlan = async (sessionId: string) => {
    const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/plan/approve`, {
      method: 'POST',
    });
    if (res.ok) {
      pushToast('Plan approved — starting Build execution');
    } else {
      const data = await res.json().catch(() => ({}));
      pushToast(data.error || 'Could not approve plan', 'error');
    }
  };

  const handleRevisePlan = async (sessionId: string) => {
    const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/plan/revise`, {
      method: 'POST',
    });
    if (res.ok) {
      pushToast('Sent review comments for plan revision');
    } else {
      const data = await res.json().catch(() => ({}));
      pushToast(data.error || 'Could not request revision', 'error');
    }
  };

  const handleResolveApproval = async (
    approvalId: string,
    decision: 'once' | 'session' | 'deny'
  ) => {
    await fetch(`/api/approvals/${encodeURIComponent(approvalId)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision }),
    });
  };

  const handleResolveQuestion = async (
    questionId: string,
    payload: QuestionAnswerPayload
  ) => {
    const res = await fetch(`/api/questions/${encodeURIComponent(questionId)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      pushToast(data.error || 'Could not submit answers', 'error');
    }
  };

  const handleConnectMcp = async (id: string) => {
    const res = await fetch(`/api/mcp/${encodeURIComponent(id)}/connect`, { method: 'POST' });
    const data = await res.json();
    if (data.runtimes) setMcpRuntimes(data.runtimes);
    const rt = data.runtime as McpServerRuntime | undefined;
    if (!res.ok || rt?.status === 'error') {
      pushToast(rt?.error || data.error || `MCP "${id}" connection failed`, 'error');
    } else {
      pushToast(`Connected MCP "${id}" (${rt?.tools.length || 0} tools)`);
    }
  };

  const handleDisconnectMcp = async (id: string) => {
    const res = await fetch(`/api/mcp/${encodeURIComponent(id)}/disconnect`, { method: 'POST' });
    const data = await res.json();
    if (data.runtimes) setMcpRuntimes(data.runtimes);
  };

  const handleLaunchSwarm = async (req: SwarmLaunchRequest): Promise<SwarmRun | null> => {
    const res = await fetch('/api/swarm/launch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req),
    });
    const data = await res.json();
    if (!res.ok) {
      pushToast(data.error || 'Could not launch swarm', 'error');
      return null;
    }
    if (data.snapshot) setSwarmState(data.snapshot);
    pushToast(`Swarm "${data.run.title}" launched (${data.run.members.length} agents)`);
    return data.run as SwarmRun;
  };

  const handlePostSwarmBoard = async (swarmId: string, text: string, channel?: string) => {
    const res = await fetch(`/api/swarm/${encodeURIComponent(swarmId)}/post`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, channel }),
    });
    const data = await res.json();
    if (!res.ok) {
      pushToast(data.error || 'Could not post message to board', 'error');
      return;
    }
    if (data.snapshot) setSwarmState(data.snapshot);
  };

  const handleStopSwarm = async (swarmId: string) => {
    const res = await fetch(`/api/swarm/${encodeURIComponent(swarmId)}/stop`, { method: 'POST' });
    const data = await res.json();
    if (!res.ok) {
      pushToast(data.error || 'Could not stop swarm', 'error');
      return;
    }
    if (data.snapshot) setSwarmState(data.snapshot);
    pushToast('Swarm stopped');
  };

  const handleStopSwarmMember = async (swarmId: string, memberName: string) => {
    const res = await fetch(
      `/api/swarm/${encodeURIComponent(swarmId)}/members/${encodeURIComponent(memberName)}/stop`,
      { method: 'POST' }
    );
    const data = await res.json();
    if (!res.ok) {
      pushToast(data.error || `Could not stop @${memberName}`, 'error');
      return;
    }
    if (data.snapshot) setSwarmState(data.snapshot);
  };

  const handleWakeSwarmMember = async (swarmId: string, memberName: string) => {
    const res = await fetch(
      `/api/swarm/${encodeURIComponent(swarmId)}/members/${encodeURIComponent(memberName)}/wake`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({}) }
    );
    const data = await res.json();
    if (!res.ok) {
      pushToast(data.error || `Could not wake @${memberName}`, 'error');
      return;
    }
    if (data.snapshot) setSwarmState(data.snapshot);
    pushToast(`Woke @${memberName}`);
  };

  const handleAddSwarmMember = async (
    swarmId: string,
    payload: { name: string; brief: string; role?: 'coordinator' | 'worker' | 'peer' | 'verifier'; modelAlias?: string }
  ) => {
    const res = await fetch(`/api/swarm/${encodeURIComponent(swarmId)}/members`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
      pushToast(data.error || 'Could not add swarm worker', 'error');
      return;
    }
    if (data.snapshot) setSwarmState(data.snapshot);
    pushToast(`Added @${data.member?.name || payload.name} to swarm`);
  };

  const handleCreateSwarmChannel = async (swarmId: string, name: string, description?: string) => {
    const res = await fetch(`/api/swarm/${encodeURIComponent(swarmId)}/channels`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, description }),
    });
    const data = await res.json();
    if (!res.ok) {
      pushToast(data.error || 'Could not create channel', 'error');
      return;
    }
    if (data.snapshot) setSwarmState(data.snapshot);
    pushToast(`Created #${data.channel?.name || name}`);
  };

  const handleMergeSwarmBranches = async (swarmId: string) => {
    const res = await fetch(`/api/swarm/${encodeURIComponent(swarmId)}/merge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    const data = await res.json();
    if (!res.ok) {
      pushToast(data.error || 'Branch merge failed', 'error');
      return;
    }
    if (data.snapshot) setSwarmState(data.snapshot);
    pushToast(data.summary || 'Merged swarm worker branches');
  };

  const handleCleanupSwarmWorktrees = async (swarmId: string) => {
    const res = await fetch(`/api/swarm/${encodeURIComponent(swarmId)}/worktrees/cleanup`, {
      method: 'POST',
    });
    const data = await res.json();
    if (!res.ok) {
      pushToast(data.error || 'Worktree cleanup failed', 'error');
      return;
    }
    if (data.snapshot) setSwarmState(data.snapshot);
    pushToast('Cleaned up swarm git worktrees');
  };

  const handleDeleteSwarm = async (swarmId: string) => {
    const res = await fetch(`/api/swarm/${encodeURIComponent(swarmId)}`, { method: 'DELETE' });
    const data = await res.json();
    if (!res.ok) {
      pushToast(data.error || 'Could not delete swarm run', 'error');
      return;
    }
    if (data.snapshot) setSwarmState(data.snapshot);
  };

  const handleEnableSwarmModelSlots = async (modelAlias: string, slots: number) => {
    if (!config || !config.models[modelAlias]) return;
    const target = config.models[modelAlias];
    const existingExtra = [...(target.llamaArgs.extraArgs || [])];
    if (!existingExtra.includes('--no-mmproj')) {
      existingExtra.push('--no-mmproj');
    }
    if (!existingExtra.some((t) => t === '--ctx-checkpoints' || t.startsWith('--ctx-checkpoints='))) {
      existingExtra.push('--ctx-checkpoints', String(Math.max(4, slots)));
    }
    const updatedModel: ModelEntry = {
      ...target,
      llamaArgs: {
        ...target.llamaArgs,
        parallel: Math.max(4, slots),
        ctxSize: target.llamaArgs.ctxSize >= 65536 ? target.llamaArgs.ctxSize : 131072,
        flashAttn: 'on',
        cacheTypeK: 'q8_0',
        cacheTypeV: 'q8_0',
        jinja: true,
        extraArgs: existingExtra,
      },
    };
    const res = await fetch(`/api/models/${encodeURIComponent(modelAlias)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(updatedModel),
    });
    const data = await res.json();
    if (!res.ok) {
      pushToast(data.error || `Could not update ${modelAlias}`, 'error');
      return;
    }
    if (data.config) setConfig(data.config);
    if (data.rawYaml) setRawYaml(data.rawYaml);
    pushToast(`Enabled Swarm preset (-np ${updatedModel.llamaArgs.parallel}) on ${modelAlias}`);
  };

  const openCreateModal = () => {
    setEditingModel(null);
    setDrawerMode('create');
    setDrawerOpen(true);
  };

  const openEditModal = (model: ModelEntry) => {
    setEditingModel(model);
    setDrawerMode('edit');
    setDrawerOpen(true);
  };

  const openDuplicateModal = (model: ModelEntry) => {
    setEditingModel(model);
    setDrawerMode('duplicate');
    setDrawerOpen(true);
  };

  const openRegisterFromLocalFile = (file: LocalGgufFile) => {
    if (!config) return;
    const detected = detectModelCapabilities({
      alias: file.suggestedAlias,
      filename: file.filename,
      ggufPath: file.relativePath,
      architecture: file.detectedArchitecture ?? file.securityScan?.architecture ?? null,
    });
    const capabilities =
      file.detectedCapabilities && file.detectedCapabilities.length > 0
        ? file.detectedCapabilities
        : detected.capabilities;
    const isEmbed = capabilities.includes('embeddings');
    const archText = file.detectedArchitecture
      ? `${file.quant} · ${file.detectedArchitecture}`
      : `${file.quant} · Local GGUF`;
    const prefilled: ModelEntry = {
      alias: file.suggestedAlias,
      description: `Local GGUF weight discovered in ${config.modelsDir}.`,
      source: 'local',
      ggufPath: file.relativePath,
      sizeBytes: file.sizeBytes,
      architecture: archText,
      capabilities,
      keepAliveSec: config.defaultKeepAliveSec,
      wrapper: { type: 'none' },
      llamaArgs: {
        ngl: 'auto',
        ctxSize: 0,
        batchSize: 2048,
        ubatchSize: 512,
        parallel: isEmbed ? 1 : 4,
        threads: null,
        flashAttn: !isEmbed,
        cacheTypeK: 'q8_0',
        cacheTypeV: 'q8_0',
        jinja: !isEmbed,
        embeddings: isEmbed,
        overrideTensors: [],
        ropeScaling: 'none',
        ropeFreqBase: null,
        ropeFreqScale: null,
        yarnOrigCtx: null,
        draftModelPath: '',
        draftMax: null,
        draftMin: null,
        draftNgl: null,
        extraArgs: file.detectedMmprojPath ? ['--mmproj', file.detectedMmprojPath] : [],
      },
    };
    setEditingModel(prefilled);
    setDrawerMode('register-local');
    setDrawerOpen(true);
  };

  const showFloatingAttention =
    section !== 'workspace' && (pendingApprovals.length > 0 || pendingQuestions.length > 0);

  const toastPortal = (toasts.length > 0 || showFloatingAttention) && (
    <div
      className="fixed bottom-5 right-5 z-50 flex flex-col gap-2.5 max-w-sm pointer-events-none"
      aria-live="polite"
    >
      {showFloatingAttention &&
        pendingApprovals.slice(0, 2).map((approval) => (
          <div
            key={approval.id}
            className="pointer-events-auto rounded-sm border border-status-warn/70 bg-surface p-3.5 shadow-xl space-y-2.5 text-xs"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 font-semibold text-status-warn">
                <Bell className="h-3.5 w-3.5 shrink-0" />
                <span>Approval Needed · {approval.toolName}</span>
              </div>
              <button
                type="button"
                onClick={() => setSection('workspace')}
                className="font-mono text-[10px] text-accent hover:underline shrink-0 cursor-pointer"
              >
                Open
              </button>
            </div>
            <div className="font-mono text-[11px] text-ink break-all line-clamp-2">
              {approval.action}: {approval.resource || approval.reason}
            </div>
            <div className="flex items-center gap-1.5 pt-0.5">
              <button
                type="button"
                onClick={() => void handleResolveApproval(approval.id, 'once')}
                className="flex-1 rounded-sm bg-accent px-2 py-1 text-[11px] font-semibold text-accent-ink hover:bg-accent-hover cursor-pointer"
              >
                Approve
              </button>
              <button
                type="button"
                onClick={() => void handleResolveApproval(approval.id, 'session')}
                className="rounded-sm border border-border-strong bg-canvas px-2 py-1 text-[11px] text-ink hover:border-accent hover:text-accent cursor-pointer"
              >
                Session
              </button>
              <button
                type="button"
                onClick={() => void handleResolveApproval(approval.id, 'deny')}
                className="rounded-sm border border-status-err/50 bg-status-err/10 px-2 py-1 text-[11px] font-medium text-status-err hover:bg-status-err hover:text-white cursor-pointer"
              >
                Deny
              </button>
            </div>
          </div>
        ))}

      {showFloatingAttention &&
        pendingQuestions.slice(0, 1).map((q) => (
          <div
            key={q.id}
            className="pointer-events-auto rounded-sm border border-accent/70 bg-surface p-3.5 shadow-xl space-y-2 text-xs"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-semibold text-accent">
                <Bell className="h-3.5 w-3.5 shrink-0" />
                <span>Agent Needs Input</span>
              </div>
              <button
                type="button"
                onClick={() => setSection('workspace')}
                className="rounded-sm bg-accent px-2.5 py-1 text-[11px] font-semibold text-accent-ink hover:bg-accent-hover cursor-pointer"
              >
                Respond
              </button>
            </div>
            <p className="text-[11px] text-ink-secondary line-clamp-2">
              {q.questions[0]?.question || q.title || 'Click Respond to answer in Workspace.'}
            </p>
          </div>
        ))}

      {toasts.map((t) => (
        <div
          key={t.id}
          className={`pointer-events-auto border-2 px-4 py-2.5 font-mono text-xs font-bold shadow-[4px_4px_0_var(--punk-shadow)] flex items-center gap-2.5 ${
            t.kind === 'error'
              ? 'border-status-err bg-surface text-status-err'
              : 'border-border-strong bg-surface text-ink'
          }`}
        >
          <KineticSlashes size="xs" />
          <span>{t.text}</span>
        </div>
      ))}
    </div>
  );

  // Loading / Fatal Error State
  if (loading) {
    return (
      <div className="relative h-screen text-ink">
        <NewspaperCollageBackdrop />
        <div className="relative z-10 h-full kinetic-canvas-bg flex items-center justify-center gap-3 text-xs font-mono text-ink-muted">
          <div className="flex items-center gap-3 border-2 border-border-strong bg-surface/95 px-5 py-3 shadow-[4px_4px_0_var(--punk-shadow)]">
            <LlameroIcon className="h-6 w-6 text-accent" />
            <span>Connecting to RatKing...</span>
          </div>
        </div>
      </div>
    );
  }

  if (loadError || !config || !status || !harnessConfig) {
    return (
      <div className="relative min-h-screen text-ink">
        <NewspaperCollageBackdrop />
        <div className="relative z-10 min-h-screen p-8 flex items-center justify-center">
          <div className="max-w-md w-full border-2 border-status-err bg-surface/95 p-6 text-sm text-status-err shadow-[6px_6px_0_var(--punk-shadow)]">
            {loadError || 'Unable to load RatKing state.'}
          </div>
        </div>
      </div>
    );
  }

  // 1. HOME PAGE (Launch Screen)
  if (section === 'home') {
    return (
      <div className="relative h-screen w-full overflow-hidden text-ink">
        <NewspaperCollageBackdrop />
        <HomeView
          config={config}
          status={status}
          harnessConfig={harnessConfig}
          sessions={sessions}
          mcpRuntimes={mcpRuntimes}
          pendingApprovals={pendingApprovals}
          pulls={pulls}
          logs={logs}
          swarmState={swarmState}
          themeId={themeId}
          onSelectTheme={handleSelectTheme}
          onNavigate={handleHomeNavigate}
        />
        {toastPortal}
      </div>
    );
  }

  // 2. WORKSPACE (Full-Viewport RatKing Swarm UI)
  if (section === 'workspace') {
    return (
      <div className="relative h-screen w-full overflow-hidden text-ink">
        <NewspaperCollageBackdrop />
        <div className="relative z-10 h-full w-full overflow-hidden">
          <WorkspaceView
            daemonConfig={config}
            daemonStatus={status}
            harnessConfig={harnessConfig}
            sessions={sessions}
            mcpRuntimes={mcpRuntimes}
            pendingApprovals={pendingApprovals}
            pendingQuestions={pendingQuestions}
            themeId={themeId}
            onSelectTheme={handleSelectTheme}
            onExitWorkspace={() => setSection('home')}
            onLoadModel={handleLoadModel}
            onUnloadActive={handleUnloadActive}
            onUpdateHarnessConfig={handleUpdateHarnessConfig}
            onCreateSession={handleCreateSession}
            onUpdateSessionMeta={handleUpdateSessionMeta}
            onDeleteSession={handleDeleteSession}
            onSendPrompt={handleSendPrompt}
            onStopSession={handleStopSession}
            onCompactSession={handleCompactSession}
            onInitAgentsMd={handleInitAgentsMd}
            onAddComment={handleAddComment}
            onToggleComment={handleToggleComment}
            onApprovePlan={handleApprovePlan}
            onRevisePlan={handleRevisePlan}
            onResolveApproval={handleResolveApproval}
            onResolveQuestion={handleResolveQuestion}
            onConnectMcp={handleConnectMcp}
            onDisconnectMcp={handleDisconnectMcp}
            swarmState={swarmState}
            onLaunchSwarm={handleLaunchSwarm}
            onPostSwarmBoard={handlePostSwarmBoard}
            onStopSwarm={handleStopSwarm}
            onStopSwarmMember={handleStopSwarmMember}
            onWakeSwarmMember={handleWakeSwarmMember}
            onAddSwarmMember={handleAddSwarmMember}
            onCreateSwarmChannel={handleCreateSwarmChannel}
            onMergeSwarmBranches={handleMergeSwarmBranches}
            onCleanupSwarmWorktrees={handleCleanupSwarmWorktrees}
            onDeleteSwarm={handleDeleteSwarm}
            onEnableSwarmModelSlots={handleEnableSwarmModelSlots}
            telemetry={telemetry}
            onToast={pushToast}
          />
        </div>
        {toastPortal}
      </div>
    );
  }

  // 3. SUB-PAGES (Local GGUF Models, Hugging Face, Tooling, Settings, Logs) — Clean 44px Header
  const sectionTitle = SECTION_TITLES[section];

  return (
    <div className="relative h-screen w-full overflow-hidden text-ink">
      <NewspaperCollageBackdrop />
      <div className="relative z-10 h-full w-full overflow-hidden kinetic-canvas-bg zine-grain flex flex-col">
      {/* Punk Zine 44px Sub-Page Header */}
      <header className="z-30 h-11 px-5 sm:px-6 border-b-2 border-border-strong bg-canvas/95 backdrop-blur-xs flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={() => setSection('home')}
            className="inline-flex items-center gap-2 border border-transparent px-1.5 py-1 text-xs text-ink-muted hover:text-ink hover:bg-surface hover:border-border-strong transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <RatKingBrandMark size="sm" />
          </button>
          <span aria-hidden="true" className="text-accent font-mono text-xs font-bold">/</span>
          <h1 className="kinetic-heading text-sm text-ink truncate flex items-center gap-2">
            <span>{sectionTitle}</span>
            <KineticSlashes size="xs" />
          </h1>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {section === 'models' && (
            <button
              type="button"
              onClick={openCreateModal}
              className="kinetic-btn inline-flex items-center gap-1.5 bg-accent px-3.5 py-1.5 text-xs font-semibold text-accent-ink hover:bg-accent-hover whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Model
            </button>
          )}
        </div>
      </header>

      {/* Main Content Canvas — Zine Sheet Floating Over Multilingual Newspaper Collage */}
      <div className="flex-1 overflow-y-auto w-full px-3 sm:px-6 py-5 sm:py-7">
        <main className="w-full max-w-6xl mx-auto px-5 sm:px-8 py-6 sm:py-7 border-2 border-border-strong bg-canvas/92 backdrop-blur-[2px] shadow-[8px_8px_0_var(--punk-shadow)]">
          {section === 'models' && (
            <ModelConfigView
              config={config}
              status={status}
              telemetry={telemetry}
              localScan={localScan}
              pulls={pulls}
              onStartPull={handleStartPull}
              onCancelPull={handleCancelPull}
              onRescanLocal={refreshLocalScan}
              onUpdateModelsDir={(dir) => handleUpdateSettings({ modelsDir: dir })}
              onToggleGgufScan={(enabled) => handleUpdateSettings({ ggufSecurityScan: enabled })}
              onRegisterLocalFile={openRegisterFromLocalFile}
              onEditModel={openEditModal}
              onDuplicateModel={openDuplicateModal}
              onCreateModel={openCreateModal}
              onDeleteModel={handleDeleteModel}
              onLoadModel={handleLoadModel}
              onUnloadActive={handleUnloadActive}
            />
          )}

          {section === 'settings' && (
            <SettingsView
              initialTab={settingsTab}
              themeId={themeId}
              onSelectTheme={handleSelectTheme}
              config={config}
              rawYaml={rawYaml}
              hostInfo={status.hostInfo}
              harnessConfig={harnessConfig}
              mcpRuntimes={mcpRuntimes}
              logs={logs}
              backendBuild={backendBuild}
              onRefreshBackend={refreshBackendState}
              onRebuildBackend={handleRebuildBackend}
              onCancelBackendBuild={handleCancelBackendBuild}
              onRestartApp={handleRestartApp}
              onSaveRawYaml={handleSaveRawYaml}
              onUpdateSettings={handleUpdateSettings}
              onUpdateHarnessConfig={handleUpdateHarnessConfig}
              onRescanExtensions={handleRescanExtensions}
              onCreateCustomTool={handleCreateCustomTool}
              onDeleteCustomTool={handleDeleteCustomTool}
              onConnectMcp={handleConnectMcp}
              onDisconnectMcp={handleDisconnectMcp}
              onClearLogs={handleClearLogs}
              onToast={pushToast}
            />
          )}
        </main>
      </div>

      {/* Model Configuration Slide-Over Drawer */}
      {drawerOpen && (
        <ModelEditorDrawer
          config={config}
          initialModel={editingModel}
          localFiles={localScan?.files || []}
          isCurrentlyRunning={Boolean(
            editingModel &&
              drawerMode === 'edit' &&
              status.activeAlias === editingModel.alias &&
              status.state === 'running'
          )}
          mode={drawerMode}
          onClose={() => setDrawerOpen(false)}
          onSave={handleSaveModel}
        />
      )}

      {toastPortal}
      </div>
    </div>
  );
}
