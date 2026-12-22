import React, { useMemo } from 'react';
import {
  Activity,
  Cpu,
  Gauge,
  HardDrive,
  Layers,
  Minimize2,
  Thermometer,
  Zap,
} from 'lucide-react';
import type { HostTelemetrySnapshot, RuntimeStatus } from '../../../shared/types';
import type { AgentSession, SessionContextBudget } from '../../../shared/harnessTypes';

interface StatsPanelProps {
  session: AgentSession | null;
  contextBudget: SessionContextBudget;
  telemetry: HostTelemetrySnapshot | null;
  daemonStatus?: RuntimeStatus;
  activeModelAlias: string;
  onCompactSession?: () => void;
  compacting?: boolean;
}

function fmtTok(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 10_000) return `${(n / 1000).toFixed(1)}k`;
  if (n >= 1000) return `${(n / 1000).toFixed(2)}k`;
  return String(Math.round(n));
}

function estSegmentTokens(text?: string | null): number {
  if (!text) return 0;
  // Lightweight structure-aware estimate for UI breakdown
  return Math.max(1, Math.ceil(text.length / 3.4));
}

function MiniSparkline({
  values,
  colorClass = 'stroke-accent',
}: {
  values: number[];
  colorClass?: string;
}) {
  if (values.length < 2) return null;
  const w = 120;
  const h = 24;
  const maxVal = Math.max(100, ...values);
  const pts = values
    .map((v, i) => {
      const x = (i / (values.length - 1)) * w;
      const y = h - Math.max(1, Math.min(h - 1, (v / maxVal) * (h - 2)));
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-24 h-6 shrink-0 overflow-visible" aria-hidden="true">
      <polyline
        fill="none"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={colorClass}
        points={pts}
      />
    </svg>
  );
}

export const StatsPanel: React.FC<StatsPanelProps> = ({
  session,
  contextBudget,
  telemetry,
  daemonStatus,
  activeModelAlias,
  onCompactSession,
  compacting = false,
}) => {
  const breakdown = useMemo(() => {
    const msgs = session?.messages || [];
    // Active window starts from the latest compaction checkpoint (matches backend getActiveWindowSlice)
    let startIdx = 0;
    for (let i = msgs.length - 1; i >= 0; i--) {
      if (msgs[i].compacted) {
        startIdx = i;
        break;
      }
    }
    const activeMsgs = msgs.slice(startIdx);

    let handoff = 0;
    let user = 0;
    let assistant = 0;
    let reasoning = 0;
    let tools = 0;
    let activeToolCallCount = 0;

    for (const m of activeMsgs) {
      if (m.compacted) {
        handoff += estSegmentTokens(m.content);
        continue;
      }
      if (m.role === 'user') {
        user += estSegmentTokens(m.content);
        if (m.attachments?.length) user += m.attachments.length * 120;
      } else if (m.role === 'assistant') {
        assistant += estSegmentTokens(m.content);
        if (m.reasoning) reasoning += estSegmentTokens(m.reasoning);
        for (const tc of m.toolCalls || []) {
          activeToolCallCount += 1;
          tools +=
            estSegmentTokens(tc.name) +
            estSegmentTokens(JSON.stringify(tc.args || {})) +
            estSegmentTokens(tc.output || '');
        }
      }
    }

    const activeTotal = Math.max(0, session?.usage?.contextTokens ?? session?.tokenEstimate ?? 0);
    const measuredSum = handoff + user + assistant + reasoning + tools;
    const systemAndSchemas = Math.max(0, activeTotal - measuredSum);
    const effectiveTotal = Math.max(activeTotal, measuredSum);

    const segments = [
      { key: 'system', label: 'System & Tools Schema', tokens: systemAndSchemas, color: 'bg-ink-muted/70' },
      { key: 'handoff', label: 'Compaction Handoff', tokens: handoff, color: 'bg-accent-secondary' },
      { key: 'user', label: 'User Prompts', tokens: user, color: 'bg-accent' },
      { key: 'assistant', label: 'Assistant Output', tokens: assistant, color: 'bg-status-ok' },
      { key: 'reasoning', label: 'Reasoning / Thoughts', tokens: reasoning, color: 'bg-status-warn' },
      { key: 'tools', label: `Tool Calls (${activeToolCallCount})`, tokens: tools, color: 'bg-sky-400' },
    ].filter((s) => s.tokens > 0);

    return {
      activeMsgCount: activeMsgs.length,
      totalMsgCount: msgs.length,
      activeTotal: effectiveTotal,
      segments,
    };
  }, [session]);

  const maxCtx = Math.max(256, contextBudget.maxContextTokens || 32768);
  const usedPct = Math.min(100, (breakdown.activeTotal / maxCtx) * 100);
  const compactThresholdPct = Math.min(
    100,
    (contextBudget.autoCompactThresholdTokens / maxCtx) * 100
  );
  const freeTokens = Math.max(0, maxCtx - breakdown.activeTotal);

  const genTps = telemetry?.lastTokensPerSec ?? null;
  const promptTps = telemetry?.lastPromptTokPerSec ?? null;
  const cpuHistory = useMemo(
    () => (telemetry?.history || []).slice(-30).map((p) => p.cpuPct),
    [telemetry?.history]
  );
  const ramHistory = useMemo(
    () => (telemetry?.history || []).slice(-30).map((p) => p.ramUsedPct),
    [telemetry?.history]
  );
  const vramHistory = useMemo(
    () =>
      (telemetry?.history || [])
        .slice(-30)
        .map((p) => p.vramUsedPct)
        .filter((v): v is number => v !== null),
    [telemetry?.history]
  );

  const sourceLabel =
    contextBudget.source === 'configured'
      ? 'Configured'
      : contextBudget.source === 'remote_provider'
        ? 'Cloud Provider'
        : contextBudget.source === 'base_model'
          ? 'Probed Runtime'
          : 'Fallback';

  const daemonState = daemonStatus?.state || 'idle';
  const compactionCount = useMemo(
    () => (session?.messages || []).filter((m) => m.compacted).length,
    [session?.messages]
  );

  return (
    <div className="flex-1 overflow-y-auto p-3.5 space-y-4">
      {/* 1. Throughput & Model Status */}
      <section className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-mono text-[10px] font-semibold uppercase tracking-wider text-ink-muted flex items-center gap-1.5">
            <Gauge className="h-3 w-3 text-accent" />
            <span>Inference Throughput</span>
          </h3>
          <span className="font-mono text-[10px] text-ink-secondary truncate max-w-[160px]" title={activeModelAlias}>
            {activeModelAlias || 'No model'}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-sm border border-border-subtle bg-canvas/70 px-3 py-2">
            <div className="font-mono text-[10px] text-ink-muted flex items-center gap-1">
              <Zap className="h-3 w-3 text-accent" />
              <span>Generation</span>
            </div>
            <div className="mt-0.5 font-mono text-base font-semibold text-ink tabular-nums">
              {genTps !== null ? `${genTps.toFixed(1)}` : '—'}
              <span className="text-[10px] font-normal text-ink-muted ml-1">tok/s</span>
            </div>
          </div>

          <div className="rounded-sm border border-border-subtle bg-canvas/70 px-3 py-2">
            <div className="font-mono text-[10px] text-ink-muted flex items-center gap-1">
              <Activity className="h-3 w-3 text-status-ok" />
              <span>Prompt Eval</span>
            </div>
            <div className="mt-0.5 font-mono text-base font-semibold text-ink tabular-nums">
              {promptTps !== null ? `${promptTps.toFixed(1)}` : '—'}
              <span className="text-[10px] font-normal text-ink-muted ml-1">tok/s</span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xs border border-border-subtle/70 bg-canvas/40 px-2.5 py-1.5 font-mono text-[10px] text-ink-muted tabular-nums">
          <span>
            state:{' '}
            <span
              className={
                daemonState === 'running'
                  ? 'text-status-ok'
                  : daemonState === 'starting'
                    ? 'text-status-warn'
                    : 'text-ink-secondary'
              }
            >
              {daemonState}
            </span>
          </span>
          <span>slots: {contextBudget.parallelSlots}x</span>
          {telemetry?.childRssMb !== null && telemetry?.childRssMb !== undefined && (
            <span>
              llama RSS: {(telemetry.childRssMb / 1024).toFixed(2)} GB
            </span>
          )}
        </div>
      </section>

      {/* 2. Context Window Breakdown */}
      <section className="space-y-2.5 border-t border-border-subtle pt-3.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-mono text-[10px] font-semibold uppercase tracking-wider text-ink-muted flex items-center gap-1.5">
            <Layers className="h-3 w-3 text-accent" />
            <span>Context Breakdown</span>
          </h3>
          {onCompactSession && session && (
            <button
              type="button"
              onClick={onCompactSession}
              disabled={compacting}
              className="inline-flex items-center gap-1 rounded-xs border border-border-subtle bg-canvas px-2 py-0.5 font-mono text-[10px] text-ink-secondary hover:text-accent hover:border-accent disabled:opacity-40 transition-colors cursor-pointer"
            >
              <Minimize2 className="h-2.5 w-2.5" />
              <span>{compacting ? 'Compacting...' : 'Compact now'}</span>
            </button>
          )}
        </div>

        {/* Main Context Meter + Auto-Compact Marker */}
        <div className="rounded-sm border border-border-subtle bg-canvas/70 p-2.5 space-y-2">
          <div className="flex items-baseline justify-between gap-2 font-mono text-xs tabular-nums">
            <span className="font-semibold text-ink">
              {fmtTok(breakdown.activeTotal)}{' '}
              <span className="font-normal text-ink-muted">/ {fmtTok(maxCtx)} tok</span>
            </span>
            <span
              className={
                usedPct >= 85
                  ? 'text-status-err font-semibold'
                  : usedPct >= compactThresholdPct
                    ? 'text-status-warn font-semibold'
                    : 'text-ink-secondary'
              }
            >
              {usedPct.toFixed(1)}%
            </span>
          </div>

          {/* Stacked Segmented Bar */}
          <div className="relative h-2.5 w-full rounded-xs bg-surface overflow-hidden border border-border-subtle/80">
            <div className="flex h-full w-full">
              {breakdown.segments.map((seg) => {
                const pct = Math.max(0.5, (seg.tokens / maxCtx) * 100);
                return (
                  <div
                    key={seg.key}
                    style={{ width: `${Math.min(100, pct)}%` }}
                    className={`${seg.color} h-full transition-all`}
                    title={`${seg.label}: ~${fmtTok(seg.tokens)} tok`}
                  />
                );
              })}
            </div>
            {/* Auto-compact threshold tick */}
            {contextBudget.autoCompactEnabled && (
              <div
                style={{ left: `${compactThresholdPct}%` }}
                title={`Auto-compact threshold: ${fmtTok(contextBudget.autoCompactThresholdTokens)} tok (${Math.round(compactThresholdPct)}%)`}
                className="absolute top-0 bottom-0 w-[2px] bg-status-warn shadow-xs"
              />
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 font-mono text-[10px] text-ink-muted tabular-nums">
            <span>Free: {fmtTok(freeTokens)} tok</span>
            <span>
              Auto-compact:{' '}
              {contextBudget.autoCompactEnabled
                ? `${fmtTok(contextBudget.autoCompactThresholdTokens)} (${Math.round(compactThresholdPct)}%)`
                : 'off'}
            </span>
            <span>Source: {sourceLabel}</span>
          </div>
        </div>

        {/* Segment Legend Table */}
        <div className="space-y-1">
          {breakdown.segments.length === 0 ? (
            <div className="text-[11px] text-ink-muted font-mono py-1">
              No active messages in context yet.
            </div>
          ) : (
            breakdown.segments.map((seg) => {
              const share =
                breakdown.activeTotal > 0 ? (seg.tokens / breakdown.activeTotal) * 100 : 0;
              return (
                <div
                  key={seg.key}
                  className="flex items-center justify-between gap-2 text-[11px] font-mono py-0.5 border-b border-border-subtle/40 last:border-0"
                >
                  <span className="flex items-center gap-1.5 text-ink-secondary truncate">
                    <span className={`inline-block h-2 w-2 rounded-xs shrink-0 ${seg.color}`} />
                    <span className="truncate">{seg.label}</span>
                  </span>
                  <span className="text-ink tabular-nums shrink-0">
                    {fmtTok(seg.tokens)}{' '}
                    <span className="text-ink-muted text-[10px]">({share.toFixed(0)}%)</span>
                  </span>
                </div>
              );
            })
          )}
        </div>

        {/* Cumulative Session Totals vs Active Window */}
        {session?.usage && (
          <div className="rounded-xs border border-border-subtle/70 bg-canvas/40 p-2.5 grid grid-cols-2 gap-x-3 gap-y-1.5 font-mono text-[10px] tabular-nums">
            <div>
              <div className="text-ink-muted">Cumulative Input</div>
              <div className="text-ink font-semibold">{fmtTok(session.usage.totalInputTokens)} tok</div>
            </div>
            <div>
              <div className="text-ink-muted">Cumulative Output</div>
              <div className="text-ink font-semibold">{fmtTok(session.usage.totalOutputTokens)} tok</div>
            </div>
            <div>
              <div className="text-ink-muted">Last Turn (In / Out)</div>
              <div className="text-ink-secondary">
                {fmtTok(session.usage.lastTurnInputTokens)} / {fmtTok(session.usage.lastTurnOutputTokens)}
              </div>
            </div>
            <div>
              <div className="text-ink-muted">Active / Total Msgs</div>
              <div className="text-ink-secondary">
                {breakdown.activeMsgCount} / {breakdown.totalMsgCount}
                {compactionCount > 0 ? ` (${compactionCount}x compact)` : ''}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* 3. Live GPU / CPU / RAM Telemetry */}
      <section className="space-y-2.5 border-t border-border-subtle pt-3.5">
        <h3 className="font-mono text-[10px] font-semibold uppercase tracking-wider text-ink-muted flex items-center gap-1.5">
          <Cpu className="h-3 w-3 text-accent" />
          <span>System Hardware</span>
        </h3>

        {!telemetry ? (
          <div className="text-xs text-ink-muted font-mono">Waiting for host telemetry...</div>
        ) : (
          <div className="space-y-2.5">
            {/* GPUs */}
            {telemetry.gpus.length > 0 ? (
              telemetry.gpus.map((gpu) => {
                const vramPct =
                  gpu.vramTotalMb > 0 ? Math.min(100, (gpu.vramUsedMb / gpu.vramTotalMb) * 100) : 0;
                return (
                  <div
                    key={`${gpu.vendor}-${gpu.index}`}
                    className="rounded-sm border border-border-subtle bg-canvas/70 p-2.5 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                      <span className="font-semibold text-ink truncate" title={gpu.name}>
                        GPU {gpu.index}: {gpu.name}
                      </span>
                      <span className="flex items-center gap-2 shrink-0 tabular-nums">
                        {gpu.utilizationPct !== null && (
                          <span className="text-accent font-semibold">
                            {Math.round(gpu.utilizationPct)}%
                          </span>
                        )}
                        {gpu.temperatureC !== null && (
                          <span className="inline-flex items-center gap-0.5 text-ink-muted">
                            <Thermometer className="h-3 w-3" />
                            {Math.round(gpu.temperatureC)}°C
                          </span>
                        )}
                      </span>
                    </div>

                    <div className="h-1.5 w-full rounded-xs bg-surface overflow-hidden">
                      <div
                        style={{ width: `${vramPct}%` }}
                        className={`h-full transition-all ${
                          vramPct >= 92
                            ? 'bg-status-err'
                            : vramPct >= 75
                              ? 'bg-status-warn'
                              : 'bg-accent'
                        }`}
                      />
                    </div>

                    <div className="flex items-center justify-between gap-2 font-mono text-[10px] text-ink-muted tabular-nums">
                      <span>
                        VRAM: {(gpu.vramUsedMb / 1024).toFixed(1)} / {(gpu.vramTotalMb / 1024).toFixed(1)} GB ({vramPct.toFixed(0)}%)
                      </span>
                      {vramHistory.length >= 2 && (
                        <MiniSparkline values={vramHistory} colorClass="stroke-accent" />
                      )}
                    </div>
                  </div>
                );
              })
            ) : (
              <div className="rounded-xs border border-border-subtle/70 bg-canvas/40 px-2.5 py-2 font-mono text-[10px] text-ink-muted">
                No discrete GPU telemetry reported (CPU / unified memory mode).
              </div>
            )}

            {/* CPU */}
            <div className="rounded-sm border border-border-subtle bg-canvas/70 p-2.5 space-y-1.5">
              <div className="flex items-center justify-between gap-2 font-mono text-[11px] tabular-nums">
                <span className="text-ink-secondary flex items-center gap-1.5">
                  <Cpu className="h-3 w-3 text-ink-muted" />
                  <span>CPU ({telemetry.cpuCount} cores)</span>
                </span>
                <span className="font-semibold text-ink">{telemetry.cpuPct.toFixed(0)}%</span>
              </div>
              <div className="h-1.5 w-full rounded-xs bg-surface overflow-hidden">
                <div
                  style={{ width: `${Math.min(100, telemetry.cpuPct)}%` }}
                  className="h-full bg-status-ok transition-all"
                />
              </div>
              <div className="flex items-center justify-between gap-2 font-mono text-[10px] text-ink-muted tabular-nums">
                <span>load 1m: {telemetry.loadAvg1m.toFixed(2)}</span>
                <MiniSparkline values={cpuHistory} colorClass="stroke-status-ok" />
              </div>
            </div>

            {/* RAM */}
            <div className="rounded-sm border border-border-subtle bg-canvas/70 p-2.5 space-y-1.5">
              <div className="flex items-center justify-between gap-2 font-mono text-[11px] tabular-nums">
                <span className="text-ink-secondary flex items-center gap-1.5">
                  <HardDrive className="h-3 w-3 text-ink-muted" />
                  <span>System RAM</span>
                </span>
                <span className="font-semibold text-ink">
                  {telemetry.ramUsedGb.toFixed(1)} / {telemetry.ramTotalGb.toFixed(1)} GB
                </span>
              </div>
              <div className="h-1.5 w-full rounded-xs bg-surface overflow-hidden">
                <div
                  style={{ width: `${Math.min(100, telemetry.ramUsedPct)}%` }}
                  className={`h-full transition-all ${
                    telemetry.ramUsedPct >= 90 ? 'bg-status-err' : 'bg-sky-400'
                  }`}
                />
              </div>
              <div className="flex items-center justify-between gap-2 font-mono text-[10px] text-ink-muted tabular-nums">
                <span>{telemetry.ramUsedPct.toFixed(0)}% used · {telemetry.ramFreeGb.toFixed(1)} GB free</span>
                <MiniSparkline values={ramHistory} colorClass="stroke-sky-400" />
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
