import React, { useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Compass,
  Copy,
  FileCode2,
  ListChecks,
  Minimize2,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import type { AgentMessage } from '../../../shared/harnessTypes';
import { MarkdownContent } from '../ui/MarkdownContent';

interface CompactionHandoffCardProps {
  msg: AgentMessage;
  formatTokenCount: (n: number) => string;
  formatTimestamp: (ts: number) => string;
}

interface HandoffSection {
  title: string;
  body: string;
}

function parseHandoffSections(markdown: string): HandoffSection[] {
  const text = (markdown || '').trim();
  if (!text) return [];
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const sections: HandoffSection[] = [];
  let currentTitle = '';
  let currentLines: string[] = [];

  const flush = () => {
    const body = currentLines.join('\n').trim();
    if (currentTitle || body) {
      sections.push({ title: currentTitle || 'Summary', body });
    }
    currentLines = [];
  };

  for (const line of lines) {
    const heading = line.match(/^\s*##\s+(.+?)\s*#*$/);
    if (heading) {
      flush();
      currentTitle = heading[1].trim();
    } else {
      currentLines.push(line);
    }
  }
  flush();

  return sections.filter((s) => s.body.length > 0);
}

function sectionIcon(title: string) {
  const t = title.toLowerCase();
  if (t.includes('goal')) return <Compass className="h-3 w-3 text-accent shrink-0" />;
  if (t.includes('instruction') || t.includes('constraint'))
    return <ShieldAlert className="h-3 w-3 text-status-warn shrink-0" />;
  if (t.includes('accomplish') || t.includes('done') || t.includes('completed'))
    return <CheckCircle2 className="h-3 w-3 text-status-ok shrink-0" />;
  if (t.includes('file') || t.includes('symbol'))
    return <FileCode2 className="h-3 w-3 text-accent-secondary shrink-0" />;
  if (t.includes('remain') || t.includes('next'))
    return <ListChecks className="h-3 w-3 text-accent shrink-0" />;
  return <Sparkles className="h-3 w-3 text-ink-muted shrink-0" />;
}

export const CompactionHandoffCard: React.FC<CompactionHandoffCardProps> = ({
  msg,
  formatTokenCount,
  formatTimestamp,
}) => {
  const isSuperseded = Boolean(msg.compactedIntoId);
  const [expanded, setExpanded] = useState(!isSuperseded && !msg.content);
  const [copied, setCopied] = useState(false);

  const meta = msg.compaction;
  const triggerLabel =
    meta?.trigger === 'auto'
      ? 'Auto-compacted'
      : meta?.trigger === 'overflow_recovery'
        ? 'Overflow recovery'
        : 'Compacted';
  const methodLabel = meta?.method === 'llm' ? 'LLM handoff' : 'Structured handoff';

  const savedPct =
    meta && meta.tokensBefore > 0 && meta.tokensBefore > meta.tokensAfter
      ? Math.round(((meta.tokensBefore - meta.tokensAfter) / meta.tokensBefore) * 100)
      : null;

  const sections = useMemo(() => parseHandoffSections(msg.content || ''), [msg.content]);

  const previewLine = useMemo(() => {
    const nextSec = sections.find((s) => /remain|next/i.test(s.title)) || sections[0];
    if (!nextSec) return '';
    const firstLine = nextSec.body
      .split('\n')
      .map((l) => l.replace(/^[-*+]\s+/, '').replace(/[`*_#]/g, '').trim())
      .find(Boolean);
    return firstLine ? firstLine.slice(0, 140) : '';
  }, [sections]);

  const handleCopy = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!msg.content) return;
    void navigator.clipboard?.writeText(msg.content).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    });
  };

  return (
    <div
      className={`rounded-sm border border-accent/35 bg-surface/75 overflow-hidden transition-opacity ${
        isSuperseded ? 'opacity-55' : ''
      }`}
    >
      {/* Clean Header Bar */}
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className="w-full px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-left hover:bg-surface/90 transition-colors cursor-pointer"
      >
        <div className="flex items-center gap-2 min-w-0">
          {expanded ? (
            <ChevronDown className="h-3.5 w-3.5 text-ink-muted shrink-0" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 text-ink-muted shrink-0" />
          )}
          <span className="inline-flex items-center gap-1.5 rounded-xs border border-accent/40 bg-accent/10 px-1.5 py-0.5 font-mono text-[10px] font-medium text-accent shrink-0">
            <Minimize2 className="h-2.5 w-2.5 shrink-0" />
            <span>{triggerLabel}</span>
          </span>
          <span className="font-mono text-[11px] text-ink-secondary shrink-0">{methodLabel}</span>
          {isSuperseded && (
            <span className="font-mono text-[10px] text-ink-muted/80">(archived)</span>
          )}
        </div>

        <div className="flex items-center gap-2 font-mono text-[11px] text-ink-muted tabular-nums shrink-0">
          {meta && (
            <>
              <span className="text-ink-secondary">
                {formatTokenCount(meta.tokensBefore)} → {formatTokenCount(meta.tokensAfter)} tok
              </span>
              {savedPct !== null && savedPct > 0 && (
                <span className="rounded-xs bg-status-ok/15 text-status-ok px-1.5 py-[1px] text-[10px]">
                  −{savedPct}%
                </span>
              )}
              <span aria-hidden="true" className="text-border-strong">·</span>
              <span>{meta.summarizedMessageCount} msgs</span>
              {meta.prunedToolOutputCount > 0 && (
                <>
                  <span aria-hidden="true" className="text-border-strong">·</span>
                  <span>{meta.prunedToolOutputCount} pruned</span>
                </>
              )}
            </>
          )}
          {msg.content && (
            <span
              role="button"
              tabIndex={0}
              onClick={handleCopy}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') handleCopy(e as unknown as React.MouseEvent);
              }}
              title="Copy handoff summary"
              className="inline-flex items-center gap-1 rounded-xs px-1.5 py-0.5 text-[10px] text-ink-muted hover:text-ink hover:bg-canvas/70 transition-colors"
            >
              {copied ? (
                <Check className="h-3 w-3 text-status-ok" />
              ) : (
                <Copy className="h-3 w-3" />
              )}
            </span>
          )}
          <span>{formatTimestamp(msg.timestamp)}</span>
        </div>
      </button>

      {/* Single-line preview when collapsed */}
      {!expanded && (
        <div className="px-3.5 pb-2.5 pt-0 flex items-center gap-2 text-[11px] text-ink-muted border-t border-border-subtle/50 bg-canvas/30">
          <span className="truncate pt-2">
            {msg.content
              ? previewLine || 'Click to inspect continuation handoff summary'
              : 'Generating structured handoff summary...'}
          </span>
        </div>
      )}

      {/* Structured Sections when expanded */}
      {expanded && (
        <div className="border-t border-border-subtle bg-canvas/35 px-3.5 py-3">
          {!msg.content ? (
            <div className="font-mono text-[11px] text-ink-muted animate-pulse">
              Generating structured handoff summary...
            </div>
          ) : sections.length > 1 || (sections.length === 1 && sections[0].title !== 'Summary') ? (
            <div className="grid grid-cols-1 gap-2.5">
              {sections.map((sec, idx) => (
                <div
                  key={`${sec.title}-${idx}`}
                  className="rounded-xs border border-border-subtle/80 bg-surface/55 px-3 py-2 space-y-1"
                >
                  <div className="flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-ink-secondary">
                    {sectionIcon(sec.title)}
                    <span>{sec.title}</span>
                  </div>
                  <MarkdownContent content={sec.body} compact />
                </div>
              ))}
            </div>
          ) : (
            <MarkdownContent content={msg.content} compact />
          )}
        </div>
      )}
    </div>
  );
};
