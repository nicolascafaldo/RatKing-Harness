import React, { useEffect, useState } from 'react';
import { Globe, Play, Square, Copy, Check, ExternalLink } from 'lucide-react';
import { KineticSlashes } from './LlameroMark';

interface WebServerStatus {
  desktopMode: boolean;
  running: boolean;
  host: '127.0.0.1' | '0.0.0.0';
  port: number;
  url: string | null;
  startedAt: number | null;
  lastError: string | null;
}

interface WebServerControlCardProps {
  onToast?: (text: string, kind?: 'info' | 'error') => void;
}

export function WebServerControlCard({ onToast }: WebServerControlCardProps) {
  const [status, setStatus] = useState<WebServerStatus | null>(null);
  const [host, setHost] = useState<'127.0.0.1' | '0.0.0.0'>('127.0.0.1');
  const [portDraft, setPortDraft] = useState('3000');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const fetchStatus = async () => {
    try {
      const res = await fetch('/api/web-server/status');
      if (!res.ok) return;
      const data = (await res.json()) as WebServerStatus;
      setStatus(data);
      setHost(data.host);
      setPortDraft(String(data.port));
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    void fetchStatus();
  }, []);

  const handleStart = async () => {
    setBusy(true);
    try {
      const parsedPort = Number.parseInt(portDraft, 10);
      const res = await fetch('/api/web-server/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          host,
          port: Number.isInteger(parsedPort) ? parsedPort : 3000,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        onToast?.(data.error || 'Could not start web server', 'error');
        if (data.status) setStatus(data.status as WebServerStatus);
        return;
      }
      setStatus(data as WebServerStatus);
      onToast?.(`Web server started on http://${data.host}:${data.port}`);
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : 'Failed to start web server', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleStop = async () => {
    setBusy(true);
    try {
      const res = await fetch('/api/web-server/stop', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        onToast?.(data.error || 'Could not stop web server', 'error');
        return;
      }
      setStatus(data as WebServerStatus);
      onToast?.('Web server stopped (desktop-only mode)');
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : 'Failed to stop web server', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleCopyUrl = async () => {
    if (!status?.url) return;
    try {
      await navigator.clipboard.writeText(status.url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore
    }
  };

  const isRunning = Boolean(status?.running);
  const isDesktopMode = status?.desktopMode ?? false;

  return (
    <section className="kinetic-card rounded-sm border border-border-subtle bg-surface p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="kinetic-heading text-sm text-ink flex items-center gap-2">
            <Globe className="h-3.5 w-3.5 text-accent" />
            <span>Local Web Server</span>
            <KineticSlashes size="xs" />
          </h2>
          <p className="text-xs text-ink-muted mt-0.5">
            {isDesktopMode
              ? 'Off by default in the desktop app. Start manually here when you want browser or API access on this port.'
              : 'Started in standalone web-server mode via CLI.'}
          </p>
        </div>

        <span
          className={`inline-flex items-center gap-1.5 rounded-sm border px-2 py-0.5 font-mono text-[11px] ${
            isRunning
              ? 'border-status-ok/50 bg-status-ok/10 text-status-ok'
              : 'border-border-subtle bg-canvas text-ink-muted'
          }`}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${isRunning ? 'bg-status-ok' : 'bg-ink-muted'}`}
          />
          {isRunning ? `Running (${status?.host}:${status?.port})` : 'Stopped — Desktop Only'}
        </span>
      </div>

      {isDesktopMode ? (
        <div className="flex flex-wrap items-end gap-2.5 pt-1">
          <div className="min-w-[200px] flex-1">
            <label className="block text-[11px] font-medium text-ink-secondary mb-1">
              Bind Interface
            </label>
            <select
              value={host}
              disabled={busy || isRunning}
              onChange={(e) => setHost(e.target.value === '0.0.0.0' ? '0.0.0.0' : '127.0.0.1')}
              className="w-full rounded-sm border border-border-strong bg-canvas px-2.5 py-1.5 font-mono text-xs text-ink focus:border-accent focus:outline-none disabled:opacity-55"
            >
              <option value="127.0.0.1">127.0.0.1 (This machine only)</option>
              <option value="0.0.0.0">0.0.0.0 (Local network / LAN)</option>
            </select>
          </div>

          <div className="w-28">
            <label className="block text-[11px] font-medium text-ink-secondary mb-1">Port</label>
            <input
              type="number"
              min={1024}
              max={65535}
              value={portDraft}
              disabled={busy || isRunning}
              onChange={(e) => setPortDraft(e.target.value)}
              className="w-full rounded-sm border border-border-strong bg-canvas px-2.5 py-1.5 font-mono text-xs tabular-nums text-ink focus:border-accent focus:outline-none disabled:opacity-55"
            />
          </div>

          {isRunning ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleStop()}
              className="inline-flex items-center gap-1.5 rounded-sm border border-status-err/60 bg-status-err/10 px-3.5 py-1.5 text-xs font-semibold text-status-err hover:bg-status-err hover:text-white transition-colors disabled:opacity-45 cursor-pointer"
            >
              <Square className="h-3.5 w-3.5" />
              {busy ? 'Stopping...' : 'Stop Web Server'}
            </button>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleStart()}
              className="kinetic-btn inline-flex items-center gap-1.5 bg-accent px-3.5 py-1.5 text-xs font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-45 cursor-pointer"
            >
              <Play className="h-3.5 w-3.5" />
              {busy ? 'Starting...' : 'Start Web Server'}
            </button>
          )}
        </div>
      ) : null}

      {isRunning && status?.url && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-sm border border-border-subtle bg-canvas px-3 py-2 font-mono text-[11px]">
          <span className="text-ink truncate">{status.url}</span>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void handleCopyUrl()}
              className="inline-flex items-center gap-1 rounded-sm border border-border-subtle px-2 py-0.5 text-[10px] text-ink-secondary hover:border-accent hover:text-ink cursor-pointer"
            >
              {copied ? <Check className="h-3 w-3 text-status-ok" /> : <Copy className="h-3 w-3" />}
              {copied ? 'Copied' : 'Copy'}
            </button>
            <button
              type="button"
              onClick={() => {
                if (window.llamadDesktop?.openExternal && status.url) {
                  void window.llamadDesktop.openExternal(status.url);
                } else if (status.url) {
                  window.open(status.url, '_blank', 'noopener,noreferrer');
                }
              }}
              className="inline-flex items-center gap-1 rounded-sm border border-border-subtle px-2 py-0.5 text-[10px] text-ink-secondary hover:border-accent hover:text-ink cursor-pointer"
            >
              <ExternalLink className="h-3 w-3" />
              Open
            </button>
          </div>
        </div>
      )}

      {status?.lastError && (
        <div className="text-[11px] font-mono text-status-err">{status.lastError}</div>
      )}
    </section>
  );
}
