import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ShieldCheck,
  ShieldAlert,
  AlertTriangle,
  RefreshCw,
  Upload,
  ChevronDown,
  ChevronUp,
  FileSearch,
} from 'lucide-react';
import type { GgufSecurityReport, GgufSecurityVerdict } from '../../shared/types';
import { formatBytes, formatTimestamp } from '../utils/format';
import { GgufScanToggle } from './GgufScanToggle';
import { KineticSlashes } from './LlameroMark';

const HEAD_SLICE_BYTES = 4 * 1024 * 1024; // 4 MiB head window
const TAIL_SLICE_BYTES = 256 * 1024; // 256 KiB tail window

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function formatOffset(offset: number | null | undefined): string {
  if (offset === null || offset === undefined) return '—';
  return `0x${offset.toString(16).toUpperCase()}`;
}

function VerdictLabel({ verdict }: { verdict: GgufSecurityVerdict }) {
  if (verdict === 'blocked') {
    return (
      <span className="inline-flex items-center gap-1.5 font-medium text-status-err whitespace-nowrap">
        <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
        Blocked
      </span>
    );
  }
  if (verdict === 'warning') {
    return (
      <span className="inline-flex items-center gap-1.5 font-medium text-status-warn whitespace-nowrap">
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
        Warning
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 font-medium text-status-ok whitespace-nowrap">
      <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
      Clean
    </span>
  );
}

interface GgufSecurityPanelProps {
  modelsDir: string;
  scanEnabled: boolean;
  onToggleScan: (enabled: boolean) => Promise<void>;
  initialReports?: GgufSecurityReport[];
  focusedFilePath?: string | null;
  onRescanLocal?: () => Promise<void>;
}

export function GgufSecurityPanel({
  modelsDir,
  scanEnabled,
  onToggleScan,
  initialReports = [],
  focusedFilePath,
  onRescanLocal,
}: GgufSecurityPanelProps) {
  const [diskReports, setDiskReports] = useState<GgufSecurityReport[]>(initialReports);
  const [uploadedReports, setUploadedReports] = useState<GgufSecurityReport[]>([]);
  const [loading, setLoading] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [rescanningPath, setRescanningPath] = useState<string | null>(null);
  const [inspectingFile, setInspectingFile] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expandedKey, setExpandedKey] = useState<string | null>(focusedFilePath || null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const fetchDiskReports = useCallback(async (forceRescan = false) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        forceRescan ? '/api/security/gguf-scan' : '/api/security/gguf-scans',
        forceRescan
          ? {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ force: true }),
            }
          : undefined
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load GGUF security reports.');
      setDiskReports(Array.isArray(data.reports) ? data.reports : []);
      if (forceRescan && onRescanLocal) {
        await onRescanLocal();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to scan local GGUF files.');
    } finally {
      setLoading(false);
    }
  }, [onRescanLocal]);

  useEffect(() => {
    void fetchDiskReports(false);
  }, [fetchDiskReports, scanEnabled]);

  useEffect(() => {
    if (focusedFilePath) {
      setExpandedKey(focusedFilePath);
    }
  }, [focusedFilePath]);

  const handleToggleAutoScan = async (next: boolean) => {
    setToggling(true);
    setError(null);
    try {
      await onToggleScan(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update GGUF scan preference.');
    } finally {
      setToggling(false);
    }
  };

  const allReports = useMemo(() => {
    const merged: GgufSecurityReport[] = [...uploadedReports, ...diskReports];
    return merged;
  }, [uploadedReports, diskReports]);

  const counts = useMemo(() => {
    let clean = 0;
    let warning = 0;
    let blocked = 0;
    for (const r of allReports) {
      if (r.verdict === 'blocked') blocked++;
      else if (r.verdict === 'warning') warning++;
      else clean++;
    }
    return { clean, warning, blocked, total: allReports.length };
  }, [allReports]);

  const handleRescanSingle = async (report: GgufSecurityReport) => {
    if (report.filePath.startsWith('local-upload://')) return;
    setRescanningPath(report.filePath);
    setError(null);
    try {
      const res = await fetch('/api/security/gguf-scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filePath: report.filePath, force: true }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Single-file rescan failed.');
      if (data.report) {
        setDiskReports((prev) =>
          prev.map((item) => (item.filePath === report.filePath ? data.report : item))
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not rescan file.');
    } finally {
      setRescanningPath(null);
    }
  };

  const inspectClientGgufFile = async (file: File) => {
    if (!file.name.toLowerCase().endsWith('.gguf')) {
      setError('Select a .gguf model file to inspect its head, metadata, and tail.');
      return;
    }

    setInspectingFile(file.name);
    setError(null);
    try {
      const headLen = Math.min(file.size, HEAD_SLICE_BYTES);
      const tailLen = Math.min(file.size, TAIL_SLICE_BYTES);
      const tailOffset = Math.max(0, file.size - tailLen);

      const [headArrayBuf, tailArrayBuf] = await Promise.all([
        file.slice(0, headLen).arrayBuffer(),
        file.slice(tailOffset, file.size).arrayBuffer(),
      ]);

      const res = await fetch('/api/security/gguf-inspect-slices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filename: file.name,
          fileSizeBytes: file.size,
          headBase64: arrayBufferToBase64(headArrayBuf),
          tailBase64: arrayBufferToBase64(tailArrayBuf),
          tailOffset,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'GGUF slice inspection failed.');

      const report = data.report as GgufSecurityReport;
      setUploadedReports((prev) => [
        report,
        ...prev.filter((r) => r.filePath !== report.filePath),
      ]);
      setExpandedKey(report.filePath);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to inspect selected .gguf file.');
    } finally {
      setInspectingFile(null);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void inspectClientGgufFile(file);
    }
  };

  return (
    <div className="space-y-4">
      {/* Automated Protection Summary + Instant Client-Sliced Dropzone */}
      <div className="kinetic-card rounded-sm border border-border-subtle bg-surface overflow-hidden">
        <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-border-subtle">
          <div className="lg:col-span-7 p-4 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1 flex-1 min-w-[220px]">
                <h3 className="kinetic-heading text-sm text-ink flex items-center gap-2">
                  <span>GGUF Head, Metadata &amp; Tail Scanner</span>
                  <KineticSlashes size="xs" />
                </h3>
                <p className="text-xs text-ink-muted leading-relaxed">
                  Passively checks byte 0 magic, shifted polyglot prefixes, Jinja{' '}
                  <code className="font-mono text-ink-secondary">chat_template</code> gadgets,
                  alignment &amp; inter-tensor slack gaps, and trailing bytes past tensor EOF where{' '}
                  <code className="font-mono text-ink-secondary">llama.cpp</code> stops reading.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <GgufScanToggle
                  enabled={scanEnabled}
                  disabled={toggling}
                  onChange={handleToggleAutoScan}
                  label="Auto-scan"
                  title="Automatically scan .gguf files before loading models, after pulls, and in local folder listings"
                />
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => void fetchDiskReports(true)}
                  className="inline-flex items-center gap-1.5 rounded-sm border border-border-strong bg-canvas px-3 py-1.5 text-xs font-medium text-ink-secondary hover:text-ink hover:border-accent transition-colors disabled:opacity-45 whitespace-nowrap cursor-pointer"
                >
                  <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
                  {loading ? 'Scanning...' : diskReports.length > 0 ? 'Rescan Folder' : 'Scan Local Folder'}
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-[11px] font-mono tabular-nums border-t border-border-subtle">
              <span className="text-status-ok">{counts.clean} Clean</span>
              <span aria-hidden="true" className="text-border-strong">/</span>
              <span className={counts.warning > 0 ? 'text-status-warn font-medium' : 'text-ink-muted'}>
                {counts.warning} Warning
              </span>
              <span aria-hidden="true" className="text-border-strong">/</span>
              <span className={counts.blocked > 0 ? 'text-status-err font-medium' : 'text-ink-muted'}>
                {counts.blocked} Blocked
              </span>
              <span aria-hidden="true" className="text-border-strong">/</span>
              <span className={scanEnabled ? 'text-accent' : 'text-ink-muted'}>
                {scanEnabled ? 'Auto-scan enabled on load & pull' : 'On-demand only (auto-scan off)'}
              </span>
            </div>
          </div>

          {/* Zero-Upload Browser File.slice() Dropzone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={handleDrop}
            className={`lg:col-span-5 p-4 flex flex-col justify-between gap-2.5 transition-colors ${
              dragActive ? 'bg-accent-soft/40' : 'bg-canvas/40'
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="space-y-0.5">
                <div className="kinetic-heading text-xs text-ink flex items-center gap-1.5">
                  <FileSearch className="h-3.5 w-3.5 text-accent" />
                  <span>Inspect Any Local .gguf File</span>
                </div>
                <p className="text-[11px] text-ink-muted">
                  Slices only the 4 MiB head &amp; 256 KiB tail in-browser — instant even on 70B+ files.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept=".gguf"
                className="hidden"
                onChange={(e) => {
                  const picked = e.target.files?.[0];
                  if (picked) void inspectClientGgufFile(picked);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                disabled={Boolean(inspectingFile)}
                onClick={() => fileInputRef.current?.click()}
                className="kinetic-btn inline-flex items-center gap-1.5 bg-accent px-3.5 py-1.5 text-xs font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-45 whitespace-nowrap cursor-pointer"
              >
                <Upload className="h-3.5 w-3.5" />
                {inspectingFile ? `Inspecting ${inspectingFile}...` : 'Choose .gguf or Drop Here'}
              </button>
            </div>
          </div>
        </div>
      </div>

      {error && (
        <div className="rounded-sm border border-status-err/45 bg-status-err/10 px-4 py-2.5 text-xs text-status-err">
          {error}
        </div>
      )}

      {/* Reports Table */}
      <div className="kinetic-card rounded-sm border border-border-subtle bg-surface overflow-hidden">
        {allReports.length === 0 ? (
          <div className="px-6 py-10 text-center space-y-2.5">
            <p className="text-xs font-medium text-ink">
              {scanEnabled
                ? (
                  <>
                    No local <code className="font-mono">.gguf</code> files found in{' '}
                    <code className="font-mono text-ink-secondary">{modelsDir}</code>
                  </>
                )
                : 'No GGUF files scanned yet'}
            </p>
            <p className="text-[11px] text-ink-muted max-w-md mx-auto">
              {scanEnabled
                ? 'Place .gguf weights in your models directory, or drop any .gguf file above for immediate head and tail verification.'
                : 'Scanning is opt-in. Click Scan Local Folder above, toggle Auto-scan on for automatic load & pull checks, or drop any .gguf file to inspect on demand.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-border-subtle text-[11px] text-ink-muted">
                  <th className="py-2.5 pl-4 pr-3 font-medium">Model File</th>
                  <th className="py-2.5 px-3 font-medium">Verdict</th>
                  <th className="py-2.5 px-3 font-medium">Head Magic</th>
                  <th className="py-2.5 px-3 text-right font-medium">Trailing Bytes</th>
                  <th className="py-2.5 px-3 text-right font-medium">Findings</th>
                  <th className="py-2.5 pl-3 pr-4 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle">
                {allReports.map((report) => {
                  const isExpanded = expandedKey === report.filePath;
                  const isUploaded = report.filePath.startsWith('local-upload://');
                  const criticalCount = report.findings.filter((f) => f.severity === 'critical').length;
                  const warningCount = report.findings.filter((f) => f.severity === 'warning').length;

                  return (
                    <React.Fragment key={report.filePath}>
                      <tr
                        className={`transition-colors ${
                          report.verdict === 'blocked'
                            ? 'bg-status-err/5 hover:bg-status-err/10'
                            : 'hover:bg-elevated/40'
                        }`}
                      >
                        <td className="py-3 pl-4 pr-3 align-middle">
                          <div className="flex items-start gap-2">
                            <button
                              type="button"
                              onClick={() => setExpandedKey(isExpanded ? null : report.filePath)}
                              className="mt-0.5 text-ink-muted hover:text-ink"
                              aria-label={`Toggle forensic report for ${report.filename}`}
                            >
                              {isExpanded ? (
                                <ChevronUp className="h-3.5 w-3.5" />
                              ) : (
                                <ChevronDown className="h-3.5 w-3.5" />
                              )}
                            </button>
                            <div className="min-w-0">
                              <div className="font-mono font-medium text-ink truncate max-w-[280px]">
                                {report.filename}
                              </div>
                              <div className="font-mono text-[11px] text-ink-muted truncate max-w-[300px]">
                                {isUploaded ? 'Ad-hoc slice inspection' : report.filePath}
                                {report.architecture ? ` · ${report.architecture}` : ''}
                                {report.ggufVersion !== null ? ` · GGUF v${report.ggufVersion}` : ''}
                              </div>
                            </div>
                          </div>
                        </td>

                        <td className="py-3 px-3 align-middle">
                          <VerdictLabel verdict={report.verdict} />
                        </td>

                        <td className="py-3 px-3 align-middle font-mono text-[11px] whitespace-nowrap">
                          <span className={report.magicValid ? 'text-ink-secondary' : 'text-status-err font-semibold'}>
                            {report.magicHex || '—'}
                          </span>
                          <span className="ml-1.5 text-ink-muted">
                            {report.magicValid ? 'GGUF' : 'Invalid'}
                          </span>
                        </td>

                        <td className="py-3 px-3 align-middle text-right font-mono text-[11px] tabular-nums whitespace-nowrap">
                          {report.trailingBytes === null ? (
                            <span className="text-ink-muted">Uncomputed</span>
                          ) : report.trailingBytes === 0 ? (
                            <span className="text-status-ok">0 B</span>
                          ) : (
                            <span className={report.trailingNonZeroBytes ? 'text-status-err font-medium' : 'text-status-warn'}>
                              +{report.trailingBytes.toLocaleString()} B
                            </span>
                          )}
                        </td>

                        <td className="py-3 px-3 align-middle text-right font-mono text-[11px] tabular-nums whitespace-nowrap">
                          {criticalCount > 0 ? (
                            <span className="text-status-err font-medium">
                              {criticalCount} critical{warningCount > 0 ? ` · ${warningCount} warn` : ''}
                            </span>
                          ) : warningCount > 0 ? (
                            <span className="text-status-warn font-medium">{warningCount} warn</span>
                          ) : report.findings.length > 0 ? (
                            <span className="text-ink-muted">{report.findings.length} info</span>
                          ) : (
                            <span className="text-ink-muted">0</span>
                          )}
                        </td>

                        <td className="py-3 pl-3 pr-4 align-middle text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setExpandedKey(isExpanded ? null : report.filePath)}
                              className="text-[11px] font-medium text-ink-secondary hover:text-ink"
                            >
                              {isExpanded ? 'Hide' : 'Details'}
                            </button>
                            {!isUploaded && (
                              <button
                                type="button"
                                disabled={rescanningPath === report.filePath}
                                onClick={() => void handleRescanSingle(report)}
                                className="inline-flex items-center gap-1 rounded-sm border border-border-strong bg-canvas px-2.5 py-1 text-[11px] font-medium text-ink-secondary hover:text-ink hover:border-accent transition-colors disabled:opacity-45 cursor-pointer"
                              >
                                <RefreshCw
                                  className={`h-3 w-3 ${
                                    rescanningPath === report.filePath ? 'animate-spin' : ''
                                  }`}
                                />
                                Rescan
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>

                      {isExpanded && (
                        <tr className="bg-canvas/70">
                          <td colSpan={6} className="px-4 py-4 border-t border-border-subtle space-y-4">
                            {/* Structural & Byte-Boundary Accounting */}
                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-[11px]">
                              <div className="space-y-0.5">
                                <div className="text-ink-muted">Actual File Size</div>
                                <div className="font-mono text-ink tabular-nums">
                                  {formatBytes(report.fileSizeBytes)} ({report.fileSizeBytes.toLocaleString()} B)
                                </div>
                              </div>
                              <div className="space-y-0.5">
                                <div className="text-ink-muted">Header / Tensor Start</div>
                                <div className="font-mono text-ink tabular-nums">
                                  {formatOffset(report.headerEndOffset)} / {formatOffset(report.tensorDataStartOffset)}
                                </div>
                              </div>
                              <div className="space-y-0.5">
                                <div className="text-ink-muted">Expected Tensor EOF</div>
                                <div className="font-mono text-ink tabular-nums">
                                  {formatOffset(report.expectedTensorEndOffset)}
                                </div>
                              </div>
                              <div className="space-y-0.5">
                                <div className="text-ink-muted">Structure &amp; Scan Time</div>
                                <div className="font-mono text-ink tabular-nums">
                                  {report.tensorCount ?? '—'} tensors · {report.metadataKvCount ?? '—'} KVs · {report.scanDurationMs} ms
                                </div>
                              </div>
                              <div className="space-y-0.5">
                                <div className="text-ink-muted">Alignment / Template</div>
                                <div className="font-mono text-ink tabular-nums">
                                  {report.alignment} B · chat_template: {report.chatTemplatePresent ? 'Yes' : 'No'}
                                </div>
                              </div>
                              <div className="space-y-0.5">
                                <div className="text-ink-muted">Trailing / Non-Zero</div>
                                <div className="font-mono text-ink tabular-nums">
                                  {report.trailingBytes !== null ? `${report.trailingBytes.toLocaleString()} B` : '—'} /{' '}
                                  {report.trailingNonZeroBytes !== null ? `${report.trailingNonZeroBytes.toLocaleString()} B` : '—'}
                                </div>
                              </div>
                              <div className="space-y-0.5">
                                <div className="text-ink-muted">Inspected Windows</div>
                                <div className="font-mono text-ink tabular-nums">
                                  Head {formatBytes(report.headInspectedBytes)} · Tail {formatBytes(report.tailInspectedBytes)}
                                </div>
                              </div>
                              <div className="space-y-0.5">
                                <div className="text-ink-muted">Last Verified</div>
                                <div className="font-mono text-ink tabular-nums">
                                  {formatTimestamp(report.scannedAt)}
                                </div>
                              </div>
                            </div>

                            {/* Head & Tail Hex Previews */}
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                              <div className="rounded-sm border border-border-subtle bg-code-bg px-3 py-2 space-y-1">
                                <div className="font-mono text-[10px] text-ink-muted">
                                  Head bytes (offset 0x00, first 24 bytes)
                                </div>
                                <div className="font-mono text-[11px] text-ink break-all">
                                  {report.headPreviewHex || '—'}
                                </div>
                              </div>
                              <div className="rounded-sm border border-border-subtle bg-code-bg px-3 py-2 space-y-1">
                                <div className="font-mono text-[10px] text-ink-muted">
                                  Tail bytes (EOF - 24 bytes)
                                </div>
                                <div className="font-mono text-[11px] text-ink break-all">
                                  {report.tailPreviewHex || '—'}
                                </div>
                              </div>
                            </div>

                            {/* Findings */}
                            <div className="space-y-2">
                              <div className="text-[11px] font-medium text-ink-secondary">
                                Forensic Findings ({report.findings.length})
                              </div>
                              {report.findings.length === 0 ? (
                                <div className="rounded-sm border border-border-subtle bg-surface px-3.5 py-2.5 text-xs text-status-ok flex items-center gap-2">
                                  <ShieldCheck className="h-4 w-4 shrink-0" />
                                  <span>
                                    Verified clean: valid GGUF header at byte 0, safe metadata &amp; chat template, no hidden inter-tensor slack payloads, and zero malicious trailing bytes at EOF.
                                  </span>
                                </div>
                              ) : (
                                <div className="divide-y divide-border-subtle rounded-sm border border-border-subtle bg-surface overflow-hidden">
                                  {report.findings.map((finding, idx) => (
                                    <div key={`${finding.id}-${idx}`} className="px-3.5 py-2.5 space-y-1">
                                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                                        <div className="flex items-center gap-2">
                                          <span
                                            className={`font-mono text-[11px] font-semibold uppercase ${
                                              finding.severity === 'critical'
                                                ? 'text-status-err'
                                                : finding.severity === 'warning'
                                                  ? 'text-status-warn'
                                                  : 'text-ink-muted'
                                            }`}
                                          >
                                            {finding.severity}
                                          </span>
                                          <span aria-hidden="true" className="text-border-strong">/</span>
                                          <span className="font-mono text-[11px] text-ink-muted">
                                            {finding.region}
                                          </span>
                                          <span className="font-medium text-ink">{finding.title}</span>
                                        </div>
                                        {finding.offset !== undefined && (
                                          <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                                            offset {formatOffset(finding.offset)}
                                            {finding.length !== undefined ? ` · ${finding.length.toLocaleString()} B` : ''}
                                          </span>
                                        )}
                                      </div>
                                      <p className="text-[11px] text-ink-secondary leading-relaxed">
                                        {finding.detail}
                                      </p>
                                      {finding.evidence && (
                                        <div className="mt-1 rounded-sm bg-code-bg px-2.5 py-1.5 font-mono text-[11px] text-ink break-all">
                                          {finding.evidence}
                                        </div>
                                      )}
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
