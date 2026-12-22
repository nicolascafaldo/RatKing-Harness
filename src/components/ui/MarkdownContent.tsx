import React, { useMemo, useState } from 'react';
import { Check, Copy } from 'lucide-react';

interface MarkdownContentProps {
  content: string;
  compact?: boolean;
  className?: string;
}

type Block =
  | { type: 'code'; lang: string; code: string }
  | { type: 'heading'; level: number; text: string }
  | { type: 'hr' }
  | { type: 'blockquote'; lines: string[] }
  | { type: 'table'; headers: string[]; rows: string[][] }
  | { type: 'ul'; items: Array<{ text: string; checked?: boolean }> }
  | { type: 'ol'; items: string[] }
  | { type: 'paragraph'; text: string };

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('|')) return false;
  const cells = trimmed
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());
  return cells.length > 0 && cells.every((c) => /^:?-{3,}:?$/.test(c));
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());
}

function parseBlocks(raw: string): Block[] {
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  const blocks: Block[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block (streaming-safe: handles unclosed fence)
    const fenceMatch = line.match(/^\s*(`{3,}|~{3,})\s*([a-zA-Z0-9_+#.-]*)\s*$/);
    if (fenceMatch) {
      const fenceChar = fenceMatch[1][0];
      const fenceLen = fenceMatch[1].length;
      const lang = fenceMatch[2] || '';
      const codeLines: string[] = [];
      i += 1;
      const closeRe = new RegExp(`^\\s*${fenceChar === '`' ? '`' : '~'}{${fenceLen},}\\s*$`);
      while (i < lines.length && !closeRe.test(lines[i])) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push({ type: 'code', lang, code: codeLines.join('\n') });
      continue;
    }

    // Horizontal rule
    if (/^\s*(?:---+|___+|\*\*\*+)\s*$/.test(line)) {
      blocks.push({ type: 'hr' });
      i += 1;
      continue;
    }

    // Heading
    const headingMatch = line.match(/^\s*(#{1,4})\s+(.+?)\s*#*$/);
    if (headingMatch) {
      blocks.push({
        type: 'heading',
        level: headingMatch[1].length,
        text: headingMatch[2],
      });
      i += 1;
      continue;
    }

    // Markdown table
    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim().length > 0) {
        rows.push(splitTableRow(lines[i]));
        i += 1;
      }
      blocks.push({ type: 'table', headers, rows });
      continue;
    }

    // Blockquote
    if (/^\s*>\s?/.test(line)) {
      const qLines: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        qLines.push(lines[i].replace(/^\s*>\s?/, ''));
        i += 1;
      }
      blocks.push({ type: 'blockquote', lines: qLines });
      continue;
    }

    // Unordered list (including task checkboxes)
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: Array<{ text: string; checked?: boolean }> = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        let itemText = lines[i].replace(/^\s*[-*+]\s+/, '');
        let checked: boolean | undefined;
        const cbMatch = itemText.match(/^\[([ xX])\]\s+(.*)$/);
        if (cbMatch) {
          checked = cbMatch[1].toLowerCase() === 'x';
          itemText = cbMatch[2];
        }
        // Absorb indented continuation lines
        while (
          i + 1 < lines.length &&
          /^\s{2,}\S/.test(lines[i + 1]) &&
          !/^\s*[-*+]\s+/.test(lines[i + 1]) &&
          !/^\s*\d+\.\s+/.test(lines[i + 1])
        ) {
          i += 1;
          itemText += ` ${lines[i].trim()}`;
        }
        items.push({ text: itemText, checked });
        i += 1;
      }
      blocks.push({ type: 'ul', items });
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        let itemText = lines[i].replace(/^\s*\d+\.\s+/, '');
        while (
          i + 1 < lines.length &&
          /^\s{2,}\S/.test(lines[i + 1]) &&
          !/^\s*\d+\.\s+/.test(lines[i + 1]) &&
          !/^\s*[-*+]\s+/.test(lines[i + 1])
        ) {
          i += 1;
          itemText += ` ${lines[i].trim()}`;
        }
        items.push(itemText);
        i += 1;
      }
      blocks.push({ type: 'ol', items });
      continue;
    }

    // Paragraph: accumulate until next blank line or structural block
    const pLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim().length > 0 &&
      !/^\s*(`{3,}|~{3,})/.test(lines[i]) &&
      !/^\s*#{1,4}\s+/.test(lines[i]) &&
      !/^\s*(?:---+|___+|\*\*\*+)\s*$/.test(lines[i]) &&
      !/^\s*>\s?/.test(lines[i]) &&
      !/^\s*[-*+]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i]) &&
      !(lines[i].includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
    ) {
      pLines.push(lines[i]);
      i += 1;
    }
    if (pLines.length > 0) {
      blocks.push({ type: 'paragraph', text: pLines.join('\n') });
    } else {
      i += 1;
    }
  }

  return blocks;
}

function isSafeHref(href: string): boolean {
  try {
    const parsed = new URL(href);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'mailto:';
  } catch {
    return false;
  }
}

function renderInline(text: string, keyPrefix: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  // Matches: `code`, [label](url), **bold**, __bold__, ~~strike~~, *italic*
  const tokenRe =
    /(`[^`\n]+`|\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*\n]+)\*\*|__([^_\n]+)__|~~([^~\n]+)~~|\*([^*\n]+)\*)/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  let tokenIdx = 0;

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIdx) {
      nodes.push(text.slice(lastIdx, match.index));
    }
    const full = match[0];
    const key = `${keyPrefix}-${tokenIdx++}`;

    if (full.startsWith('`')) {
      nodes.push(
        <code
          key={key}
          className="rounded-xs border border-border-subtle bg-surface/90 px-1.5 py-[1px] font-mono text-[0.86em] text-accent break-words"
        >
          {full.slice(1, -1)}
        </code>
      );
    } else if (match[2] !== undefined && match[3] !== undefined) {
      const label = match[2];
      const href = match[3];
      if (isSafeHref(href)) {
        nodes.push(
          <a
            key={key}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="text-accent underline decoration-accent/50 underline-offset-2 hover:decoration-accent"
          >
            {label}
          </a>
        );
      } else {
        nodes.push(
          <span key={key} className="font-mono text-[0.92em] text-accent">
            {label}
          </span>
        );
      }
    } else if (match[4] !== undefined || match[5] !== undefined) {
      nodes.push(
        <strong key={key} className="font-semibold text-ink">
          {match[4] ?? match[5]}
        </strong>
      );
    } else if (match[6] !== undefined) {
      nodes.push(
        <del key={key} className="text-ink-muted line-through">
          {match[6]}
        </del>
      );
    } else if (match[7] !== undefined) {
      nodes.push(
        <em key={key} className="italic text-ink-secondary">
          {match[7]}
        </em>
      );
    }

    lastIdx = match.index + full.length;
  }

  if (lastIdx < text.length) {
    nodes.push(text.slice(lastIdx));
  }

  return nodes;
}

function CodeBlock({ lang, code, compact }: { lang: string; code: string; compact?: boolean }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    void navigator.clipboard?.writeText(code).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    });
  };

  return (
    <div className="rounded-sm border border-border-subtle bg-canvas/95 overflow-hidden my-1.5">
      <div className="flex items-center justify-between gap-2 px-3 py-1 bg-surface/80 border-b border-border-subtle text-[10px] font-mono text-ink-muted">
        <span className="uppercase tracking-wider">{lang || 'code'}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 text-ink-muted hover:text-ink transition-colors cursor-pointer"
          title="Copy code"
        >
          {copied ? (
            <>
              <Check className="h-3 w-3 text-status-ok" />
              <span className="text-status-ok">Copied</span>
            </>
          ) : (
            <>
              <Copy className="h-3 w-3" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <pre
        className={`overflow-x-auto font-mono text-ink leading-relaxed ${
          compact ? 'px-3 py-2 text-[11px]' : 'px-3.5 py-2.5 text-xs'
        }`}
      >
        <code>{code}</code>
      </pre>
    </div>
  );
}

export const MarkdownContent: React.FC<MarkdownContentProps> = React.memo(
  ({ content, compact = false, className = '' }) => {
    const blocks = useMemo(() => parseBlocks(content), [content]);

    if (!content.trim()) return null;

    return (
      <div
        className={`${
          compact ? 'text-xs space-y-2' : 'text-sm space-y-2.5'
        } text-ink leading-relaxed break-words ${className}`}
      >
        {blocks.map((block, idx) => {
          const k = `b-${idx}`;
          switch (block.type) {
            case 'code':
              return <CodeBlock key={k} lang={block.lang} code={block.code} compact={compact} />;
            case 'hr':
              return <hr key={k} className="border-border-subtle my-2" />;
            case 'heading': {
              const cls =
                block.level === 1
                  ? compact
                    ? 'text-xs font-semibold text-ink pt-1'
                    : 'text-base font-semibold text-ink pt-1.5 pb-0.5 border-b border-border-subtle'
                  : block.level === 2
                    ? compact
                      ? 'text-[11px] font-semibold uppercase tracking-wider text-accent pt-1.5'
                      : 'text-sm font-semibold text-ink pt-1.5'
                    : 'text-xs font-semibold text-ink-secondary pt-1';
              return (
                <div key={k} className={cls}>
                  {renderInline(block.text, k)}
                </div>
              );
            }
            case 'blockquote':
              return (
                <blockquote
                  key={k}
                  className="border-l-2 border-accent/60 bg-surface/40 pl-3 py-1.5 text-ink-secondary space-y-1 rounded-r-xs"
                >
                  {block.lines.map((l, li) => (
                    <div key={`${k}-${li}`}>{renderInline(l, `${k}-${li}`)}</div>
                  ))}
                </blockquote>
              );
            case 'table':
              return (
                <div
                  key={k}
                  className="overflow-x-auto rounded-sm border border-border-subtle my-1.5"
                >
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="bg-surface/80 border-b border-border-subtle font-mono text-[11px] text-ink-secondary">
                      <tr>
                        {block.headers.map((h, hi) => (
                          <th key={`${k}-h-${hi}`} className="px-2.5 py-1.5 font-medium">
                            {renderInline(h, `${k}-h-${hi}`)}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border-subtle">
                      {block.rows.map((row, ri) => (
                        <tr key={`${k}-r-${ri}`} className="hover:bg-surface/40">
                          {row.map((cell, ci) => (
                            <td key={`${k}-r-${ri}-c-${ci}`} className="px-2.5 py-1.5 align-top">
                              {renderInline(cell, `${k}-r-${ri}-c-${ci}`)}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              );
            case 'ul':
              return (
                <ul key={k} className="space-y-1 pl-4 list-none">
                  {block.items.map((item, ii) => (
                    <li key={`${k}-${ii}`} className="relative pl-1">
                      {item.checked !== undefined ? (
                        <span
                          aria-hidden="true"
                          className={`absolute -left-4 top-[3px] inline-flex h-3 w-3 items-center justify-center rounded-xs border text-[9px] font-mono ${
                            item.checked
                              ? 'border-status-ok bg-status-ok/15 text-status-ok'
                              : 'border-border-strong text-ink-muted'
                          }`}
                        >
                          {item.checked ? '✓' : ''}
                        </span>
                      ) : (
                        <span
                          aria-hidden="true"
                          className="absolute -left-3.5 text-accent/80 select-none"
                        >
                          •
                        </span>
                      )}
                      <span>{renderInline(item.text, `${k}-${ii}`)}</span>
                    </li>
                  ))}
                </ul>
              );
            case 'ol':
              return (
                <ol key={k} className="space-y-1 pl-5 list-decimal marker:text-ink-muted marker:font-mono marker:text-[0.85em]">
                  {block.items.map((item, ii) => (
                    <li key={`${k}-${ii}`} className="pl-0.5">
                      {renderInline(item, `${k}-${ii}`)}
                    </li>
                  ))}
                </ol>
              );
            case 'paragraph':
            default: {
              const pLines = block.text.split('\n');
              return (
                <p key={k} className="whitespace-pre-wrap">
                  {pLines.map((pl, pi) => (
                    <React.Fragment key={`${k}-p-${pi}`}>
                      {pi > 0 && <br />}
                      {renderInline(pl, `${k}-p-${pi}`)}
                    </React.Fragment>
                  ))}
                </p>
              );
            }
          }
        })}
      </div>
    );
  }
);

MarkdownContent.displayName = 'MarkdownContent';
