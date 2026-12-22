import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Trash2, Copy, Check, Search } from 'lucide-react';
import type { DaemonLogEntry, LogLevel } from '../../shared/types';
import { formatTimestamp } from '../utils/format';
import { PillSwitch } from './ui/PillSwitch';

interface LogsViewProps {
  logs: DaemonLogEntry[];
  onClearLogs: () => Promise<void>;
}

type FilterMode = 'all' | 'lifecycle' | 'proxy' | 'process' | 'errors';

export function LogsView({ logs, onClearLogs }: LogsViewProps) {
  const [filter, setFilter] = useState<FilterMode>('all');
  const [query, setQuery] = useState('');
  const [autoScroll, setAutoScroll] = useState(true);
  const [copied, setCopied] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return logs.filter((entry) => {
      if (filter === 'lifecycle' && entry.level !== 'lifecycle' && entry.level !== 'info') {
        return false;
      }
      if (filter === 'proxy' && entry.level !== 'proxy') {
        return false;
      }
      if (filter === 'process' && entry.level !== 'stdout' && entry.level !== 'stderr') {
        return false;
      }
      if (filter === 'errors' && entry.level !== 'error' && entry.level !== 'warn') {
        return false;
      }
      if (!q) return true;
      return (
        entry.message.toLowerCase().includes(q) ||
        entry.source.toLowerCase().includes(q)
      );
    });
  }, [logs, filter, query]);

  useEffect(() => {
    if (autoScroll) {
      bottomRef.current?.scrollIntoView({ behavior: 'auto' });
    }
  }, [filtered.length, autoScroll]);

  const handleCopy = async () => {
    const text = filtered
      .map((l) => `${formatTimestamp(l.timestamp)} [${l.level}] (${l.source}) ${l.message}`)
      .join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore
    }
  };

  const levelColor = (level: LogLevel): string => {
    switch (level) {
      case 'error':
        return 'text-status-err';
      case 'warn':
        return 'text-status-warn';
      case 'lifecycle':
        return 'text-accent';
      case 'proxy':
        return 'text-status-ok';
      case 'stderr':
        return 'text-status-warn';
      default:
        return 'text-ink-muted';
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-center gap-3 flex-wrap">
          <div className="relative w-64">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-ink-muted" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter logs..."
              className="w-full rounded-sm border border-border-strong bg-canvas pl-8 pr-3 py-1.5 text-xs text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none transition-colors"
            />
          </div>

          <div className="inline-flex rounded-sm border border-border-subtle hover:border-accent/70 bg-canvas p-0.5 transition-colors">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'lifecycle', label: 'Lifecycle' },
                { id: 'proxy', label: 'Proxy' },
                { id: 'process', label: 'llama-server' },
                { id: 'errors', label: 'Warnings & Errors' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`px-2.5 py-1 text-xs rounded-sm border transition-colors whitespace-nowrap cursor-pointer ${
                  filter === tab.id
                    ? 'border-accent bg-accent text-accent-ink font-semibold'
                    : 'border-transparent text-ink-muted hover:text-ink hover:border-accent/60'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <span className="font-mono text-[11px] text-ink-muted tabular-nums">
            {filtered.length === logs.length
              ? `${logs.length} ${logs.length === 1 ? 'entry' : 'entries'}`
              : `${filtered.length} / ${logs.length} entries`}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <PillSwitch
            variant="pill"
            compact
            checked={autoScroll}
            onChange={(next) => setAutoScroll(next)}
            label="Follow tail"
            title="Automatically scroll to newest log lines"
          />
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="inline-flex items-center gap-1.5 rounded-sm border border-border-strong bg-canvas px-3 py-1.5 text-xs font-medium text-ink-secondary hover:border-accent hover:text-ink transition-colors whitespace-nowrap cursor-pointer"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-status-ok" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? 'Copied' : 'Copy'}
          </button>
          <button
            type="button"
            onClick={() => void onClearLogs()}
            className="inline-flex items-center gap-1.5 rounded-sm border border-border-strong bg-canvas px-3 py-1.5 text-xs font-medium text-ink-secondary hover:border-status-err hover:text-status-err transition-colors whitespace-nowrap cursor-pointer"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Clear
          </button>
        </div>
      </div>

      <section className="kinetic-card rounded-sm border border-border-subtle bg-surface overflow-hidden">
        <div className="min-h-[420px] divide-y divide-border-subtle font-mono text-xs">
          {filtered.length === 0 ? (
            <div className="p-10 text-center font-sans text-xs text-ink-muted">
              No log lines match the current filter. Trigger a model load or proxy request to inspect live output.
            </div>
          ) : (
            filtered.map((entry) => (
              <div
                key={entry.id}
                className="px-4 py-2 flex items-start gap-3 hover:bg-elevated/70"
              >
                <span className="text-ink-muted tabular-nums shrink-0">
                  {formatTimestamp(entry.timestamp)}
                </span>
                <span className={`w-16 shrink-0 font-semibold ${levelColor(entry.level)}`}>
                  {entry.level}
                </span>
                <span className="w-32 shrink-0 text-ink-muted truncate" title={entry.source}>
                  {entry.source}
                </span>
                <span className="text-ink whitespace-pre-wrap break-all flex-1">
                  {entry.message}
                </span>
              </div>
            ))
          )}
          <div ref={bottomRef} />
        </div>
      </section>
    </div>
  );
}
