import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ExternalLink,
  Globe,
  RefreshCw,
  Monitor,
  Clock,
  Trash2,
  AlertTriangle,
} from 'lucide-react';
import { KineticSlashes } from '../LlameroMark';

interface BrowserOption {
  id: string;
  name: string;
  isDefault: boolean;
}

interface BrowserEnvInfo {
  platform: string;
  defaultBrowserName: string;
  defaultHandlerRaw: string | null;
  canLaunchHostBrowser: boolean;
  browsers: BrowserOption[];
}

interface WorkspaceBrowserPanelProps {
  onToast?: (text: string, kind?: 'info' | 'error') => void;
}

const HISTORY_STORAGE_KEY = 'llamero.workspace.browser.recent.v1';

const QUICK_LOCAL_TARGETS = [
  { label: 'localhost:3000', url: 'http://localhost:3000' },
  { label: 'localhost:5173', url: 'http://localhost:5173' },
  { label: 'localhost:8080', url: 'http://localhost:8080' },
  { label: '127.0.0.1:11434', url: 'http://127.0.0.1:11434' },
];

function normalizeHttpUrl(raw: string): { url: string | null; error: string | null } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { url: null, error: 'Enter a URL to open.' };
  }
  if (/[\r\n\t\0]/.test(trimmed)) {
    return { url: null, error: 'Invalid characters in URL.' };
  }

  let candidate = trimmed;
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(candidate)) {
    // Reject explicit non-http schemes like javascript: or data:
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(candidate) && !/^localhost:\d+/i.test(candidate) && !/^127\.0\.0\.1:\d+/.test(candidate)) {
      return { url: null, error: 'Only http:// and https:// URLs are supported.' };
    }
    const isLocalHost =
      /^localhost(\b|[:/])/i.test(candidate) ||
      /^127\.0\.0\.1(\b|[:/])/.test(candidate) ||
      /^0\.0\.0\.0(\b|[:/])/.test(candidate) ||
      /^\[::1\](\b|[:/])/.test(candidate);
    candidate = `${isLocalHost ? 'http://' : 'https://'}${candidate}`;
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { url: null, error: 'Only http:// and https:// URLs are supported.' };
    }
    return { url: parsed.toString(), error: null };
  } catch {
    return { url: null, error: 'Enter a valid http:// or https:// address.' };
  }
}

function loadRecentUrls(): string[] {
  try {
    const raw = window.localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((u): u is string => typeof u === 'string')
      .map((u) => normalizeHttpUrl(u).url)
      .filter((u): u is string => Boolean(u))
      .slice(0, 8);
  } catch {
    return [];
  }
}

export function WorkspaceBrowserPanel({ onToast }: WorkspaceBrowserPanelProps) {
  const [browserEnv, setBrowserEnv] = useState<BrowserEnvInfo | null>(null);
  const [selectedBrowserId, setSelectedBrowserId] = useState<string>('system-default');
  const [mode, setMode] = useState<'default-browser' | 'preview'>('default-browser');

  const initialUrl = useMemo(() => {
    if (typeof window !== 'undefined' && window.location.origin.startsWith('http')) {
      return window.location.origin;
    }
    return 'http://localhost:3000';
  }, []);

  const [urlInput, setUrlInput] = useState(initialUrl);
  const [activeUrl, setActiveUrl] = useState(initialUrl);
  const [navStack, setNavStack] = useState<string[]>([initialUrl]);
  const [navIndex, setNavIndex] = useState(0);
  const [reloadNonce, setReloadNonce] = useState(0);

  const [recentUrls, setRecentUrls] = useState<string[]>(() => loadRecentUrls());
  const [opening, setOpening] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [needsClientLink, setNeedsClientLink] = useState(false);

  useEffect(() => {
    let active = true;
    const loadInfo = async () => {
      try {
        const res = await fetch('/api/workspace/browser/info');
        if (!res.ok) return;
        const data = (await res.json()) as BrowserEnvInfo;
        if (active) {
          setBrowserEnv(data);
        }
      } catch {
        // Fallback gracefully to system-default label
      }
    };
    void loadInfo();
    return () => {
      active = false;
    };
  }, []);

  const persistRecent = (url: string) => {
    setRecentUrls((prev) => {
      const next = [url, ...prev.filter((u) => u !== url)].slice(0, 8);
      try {
        window.localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore storage quota errors
      }
      return next;
    });
  };

  const pushHistory = (url: string) => {
    setActiveUrl(url);
    setUrlInput(url);
    setNavStack((prev) => {
      const head = prev.slice(0, navIndex + 1);
      if (head[head.length - 1] === url) {
        setNavIndex(head.length - 1);
        return head;
      }
      const next = [...head, url];
      setNavIndex(next.length - 1);
      return next;
    });
    persistRecent(url);
  };

  const activeBrowserLabel = useMemo(() => {
    const found = browserEnv?.browsers.find((b) => b.id === selectedBrowserId);
    if (found) return found.name;
    if (browserEnv?.defaultBrowserName) return `${browserEnv.defaultBrowserName} (Default)`;
    return 'System Default Browser';
  }, [browserEnv, selectedBrowserId]);

  const activeBrowserShortName = useMemo(
    () => activeBrowserLabel.replace(/\s*\(Default\)$/, ''),
    [activeBrowserLabel]
  );

  const openInSelectedBrowser = async (targetRaw: string) => {
    const { url, error } = normalizeHttpUrl(targetRaw);
    if (!url || error) {
      setErrorMsg(error || 'Invalid URL.');
      return;
    }
    setErrorMsg(null);
    setNeedsClientLink(false);
    pushHistory(url);
    setOpening(true);

    try {
      // Desktop Electron shell: open straight in the user's OS default browser when system-default is chosen.
      if (selectedBrowserId === 'system-default' && window.llamadDesktop?.openExternal) {
        const ok = await window.llamadDesktop.openExternal(url);
        if (ok) {
          onToast?.(`Opened in ${browserEnv?.defaultBrowserName || 'default browser'}`);
          return;
        }
      }

      const res = await fetch('/api/workspace/browser/open', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url, browserId: selectedBrowserId }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Could not launch browser.');
      }

      if (data.launched) {
        onToast?.(`Opened in ${data.browserName || activeBrowserLabel}`);
      } else {
        setNeedsClientLink(true);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not launch browser.');
    } finally {
      setOpening(false);
    }
  };

  const handleSubmitUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    const { url, error } = normalizeHttpUrl(urlInput);
    if (!url || error) {
      setErrorMsg(error || 'Invalid URL.');
      return;
    }
    setErrorMsg(null);
    if (mode === 'default-browser') {
      await openInSelectedBrowser(url);
    } else {
      pushHistory(url);
      setReloadNonce((n) => n + 1);
    }
  };

  const canGoBack = navIndex > 0;
  const canGoForward = navIndex < navStack.length - 1;

  const handleGoBack = () => {
    if (!canGoBack) return;
    const nextIdx = navIndex - 1;
    const target = navStack[nextIdx];
    setNavIndex(nextIdx);
    setActiveUrl(target);
    setUrlInput(target);
  };

  const handleGoForward = () => {
    if (!canGoForward) return;
    const nextIdx = navIndex + 1;
    const target = navStack[nextIdx];
    setNavIndex(nextIdx);
    setActiveUrl(target);
    setUrlInput(target);
  };

  const safeActiveHref = useMemo(() => {
    const normalized = normalizeHttpUrl(activeUrl);
    return normalized.url || 'http://localhost:3000';
  }, [activeUrl]);

  const launcherHref = useMemo(() => {
    const fromInput = normalizeHttpUrl(urlInput);
    return fromInput.url || safeActiveHref;
  }, [urlInput, safeActiveHref]);

  const useDirectAnchor =
    selectedBrowserId === 'system-default' &&
    !window.llamadDesktop?.isDesktop &&
    browserEnv !== null &&
    !browserEnv.canLaunchHostBrowser;

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-canvas/30">
      {/* Top Browser Mode + Target Bar */}
      <div className="px-3 py-2.5 border-b border-border-subtle bg-surface space-y-2.5 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex rounded-sm border border-border-subtle hover:border-accent/70 bg-canvas p-0.5 transition-colors">
            <button
              type="button"
              onClick={() => setMode('default-browser')}
              className={`px-2 py-0.5 rounded-sm border text-[11px] transition-colors whitespace-nowrap cursor-pointer ${
                mode === 'default-browser'
                  ? 'border-accent bg-accent text-accent-ink font-semibold'
                  : 'border-transparent text-ink-muted hover:text-ink hover:border-accent/60'
              }`}
            >
              Default Browser
            </button>
            <button
              type="button"
              onClick={() => setMode('preview')}
              className={`px-2 py-0.5 rounded-sm border text-[11px] transition-colors whitespace-nowrap cursor-pointer ${
                mode === 'preview'
                  ? 'border-accent bg-accent text-accent-ink font-semibold'
                  : 'border-transparent text-ink-muted hover:text-ink hover:border-accent/60'
              }`}
            >
              Inline Preview
            </button>
          </div>

          <select
            aria-label="Target browser"
            value={selectedBrowserId}
            onChange={(e) => setSelectedBrowserId(e.target.value)}
            className="max-w-[175px] rounded-sm border border-border-strong bg-canvas px-2 py-1 text-[11px] text-ink focus:border-accent focus:outline-none transition-colors truncate"
          >
            {browserEnv?.browsers?.length ? (
              browserEnv.browsers.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))
            ) : (
              <option value="system-default">System Default Browser</option>
            )}
          </select>
        </div>

        {/* URL Navigation Bar */}
        <form onSubmit={(e) => void handleSubmitUrl(e)} className="flex items-center gap-1.5">
          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              disabled={!canGoBack}
              onClick={handleGoBack}
              title="Back"
              aria-label="Back"
              className="p-1.5 rounded-sm border border-border-strong bg-canvas text-ink-muted hover:text-ink hover:border-accent disabled:opacity-35 transition-colors cursor-pointer"
            >
              <ArrowLeft className="h-3 w-3" />
            </button>
            <button
              type="button"
              disabled={!canGoForward}
              onClick={handleGoForward}
              title="Forward"
              aria-label="Forward"
              className="p-1.5 rounded-sm border border-border-strong bg-canvas text-ink-muted hover:text-ink hover:border-accent disabled:opacity-35 transition-colors cursor-pointer"
            >
              <ArrowRight className="h-3 w-3" />
            </button>
            {mode === 'preview' && (
              <button
                type="button"
                onClick={() => setReloadNonce((n) => n + 1)}
                title="Reload preview"
                aria-label="Reload preview"
                className="p-1.5 rounded-sm border border-border-strong bg-canvas text-ink-muted hover:text-ink hover:border-accent transition-colors cursor-pointer"
              >
                <RefreshCw className="h-3 w-3" />
              </button>
            )}
          </div>

          <input
            type="text"
            value={urlInput}
            onChange={(e) => {
              setUrlInput(e.target.value);
              if (errorMsg) setErrorMsg(null);
            }}
            placeholder="http://localhost:3000"
            aria-label="Browser URL"
            className="flex-1 min-w-0 rounded-sm border border-border-strong bg-canvas px-2.5 py-1 font-mono text-[11px] text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none transition-colors"
          />

          <button
            type="submit"
            disabled={opening}
            className="kinetic-btn bg-accent px-2.5 py-1 text-[11px] font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {mode === 'default-browser' ? (opening ? 'Opening...' : 'Open') : 'Go'}
          </button>
        </form>

        {/* Quick Local Dev Targets */}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] font-mono">
          {QUICK_LOCAL_TARGETS.map((item, idx) => (
            <React.Fragment key={item.url}>
              {idx > 0 && (
                <span aria-hidden="true" className="text-border-strong">
                  /
                </span>
              )}
              <button
                type="button"
                onClick={() => {
                  setUrlInput(item.url);
                  if (mode === 'preview') {
                    pushHistory(item.url);
                    setReloadNonce((n) => n + 1);
                  } else {
                    void openInSelectedBrowser(item.url);
                  }
                }}
                className="text-ink-muted hover:text-accent transition-colors whitespace-nowrap cursor-pointer"
              >
                {item.label}
              </button>
            </React.Fragment>
          ))}
        </div>

        {errorMsg && (
          <div className="rounded-sm border border-status-err/50 bg-status-err/10 px-2.5 py-1.5 text-[11px] text-status-err flex items-center gap-1.5">
            <AlertTriangle className="h-3 w-3 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}
      </div>

      {/* Mode 1: Default Browser Launcher (Default) */}
      {mode === 'default-browser' ? (
        <div className="flex-1 overflow-y-auto p-3.5 space-y-4">
          <div className="kinetic-card rounded-sm border border-border-subtle bg-surface p-4 space-y-3 overflow-hidden">
            <div className="flex items-start justify-between gap-2">
              <div className="space-y-1 min-w-0">
                <h3 className="kinetic-heading text-xs text-ink flex items-center gap-1.5">
                  <KineticSlashes size="xs" />
                  <span>{activeBrowserLabel}</span>
                </h3>
                <p className="text-[11px] text-ink-muted leading-relaxed">
                  Opens workspace URLs directly in your system default browser using your existing sessions, DevTools, and extensions.
                </p>
              </div>
              <Globe className="h-4 w-4 text-accent shrink-0 mt-0.5" />
            </div>

            <div className="rounded-sm border border-border-subtle bg-canvas px-3 py-2 font-mono text-[11px] text-ink truncate" title={launcherHref}>
              {launcherHref}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {useDirectAnchor || needsClientLink ? (
                <a
                  href={launcherHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => pushHistory(launcherHref)}
                  className="kinetic-btn inline-flex items-center gap-1.5 bg-accent px-3 py-1.5 text-xs font-semibold text-accent-ink hover:bg-accent-hover whitespace-nowrap cursor-pointer"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Open in {activeBrowserShortName}
                </a>
              ) : (
                <button
                  type="button"
                  disabled={opening}
                  onClick={() => void openInSelectedBrowser(urlInput)}
                  className="kinetic-btn inline-flex items-center gap-1.5 bg-accent px-3 py-1.5 text-xs font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-45 whitespace-nowrap cursor-pointer"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  {opening ? 'Launching...' : `Open in ${activeBrowserShortName}`}
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  const { url } = normalizeHttpUrl(urlInput);
                  if (url) pushHistory(url);
                  setMode('preview');
                }}
                className="inline-flex items-center gap-1.5 rounded-sm border border-border-strong bg-canvas px-3 py-1.5 text-xs font-medium text-ink-secondary hover:border-accent hover:text-ink transition-colors whitespace-nowrap cursor-pointer"
              >
                <Monitor className="h-3.5 w-3.5" />
                Preview Inline
              </button>
            </div>

            {needsClientLink && (
              <p className="text-[11px] text-ink-muted">
                Host GUI launcher is unavailable in this environment—click the button above to open the link directly in your browser.
              </p>
            )}
          </div>

          {/* Recent Browser URLs */}
          <div className="kinetic-card rounded-sm border border-border-subtle bg-surface overflow-hidden">
            <div className="px-3.5 py-2 border-b border-border-subtle flex items-center justify-between gap-2">
              <span className="kinetic-heading text-xs text-ink flex items-center gap-1.5">
                <Clock className="h-3 w-3 text-accent" />
                <span>Recent URLs</span>
              </span>
              {recentUrls.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setRecentUrls([]);
                    try {
                      window.localStorage.removeItem(HISTORY_STORAGE_KEY);
                    } catch {
                      // ignore
                    }
                  }}
                  className="inline-flex items-center gap-1 text-[11px] text-ink-muted hover:text-status-err transition-colors cursor-pointer"
                >
                  <Trash2 className="h-3 w-3" />
                  Clear
                </button>
              )}
            </div>

            {recentUrls.length === 0 ? (
              <div className="px-3.5 py-6 text-center text-[11px] text-ink-muted">
                URLs you open from the workspace appear here for quick relaunch.
              </div>
            ) : (
              <div className="divide-y divide-border-subtle">
                {recentUrls.map((url) => (
                  <div
                    key={url}
                    className="px-3.5 py-2 flex items-center justify-between gap-2 hover:bg-elevated/40 transition-colors"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setUrlInput(url);
                        void openInSelectedBrowser(url);
                      }}
                      className="min-w-0 flex-1 text-left font-mono text-[11px] text-ink-secondary hover:text-ink truncate cursor-pointer"
                      title={url}
                    >
                      {url}
                    </button>
                    <a
                      href={url}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(e) => {
                        if (!useDirectAnchor) {
                          e.preventDefault();
                          void openInSelectedBrowser(url);
                        }
                      }}
                      title="Open in browser"
                      className="p-1 rounded-sm text-ink-muted hover:text-accent shrink-0"
                    >
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : (
        /* Mode 2: Embedded Inline Preview */
        <div className="flex-1 flex flex-col min-h-0">
          <div className="px-3 py-1.5 border-b border-border-subtle bg-canvas/60 flex items-center justify-between gap-2 text-[11px] text-ink-muted shrink-0">
            <span className="font-mono truncate" title={safeActiveHref}>
              {safeActiveHref}
            </span>
            {useDirectAnchor ? (
              <a
                href={safeActiveHref}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-accent hover:underline whitespace-nowrap shrink-0"
              >
                <ExternalLink className="h-3 w-3" />
                Open in Default Browser
              </a>
            ) : (
              <button
                type="button"
                onClick={() => void openInSelectedBrowser(safeActiveHref)}
                className="inline-flex items-center gap-1 text-accent hover:underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                <ExternalLink className="h-3 w-3" />
                Open in Default Browser
              </button>
            )}
          </div>
          <div className="flex-1 min-h-0 bg-canvas relative">
            <iframe
              key={`${safeActiveHref}-${reloadNonce}`}
              src={safeActiveHref}
              title="Workspace Browser Preview"
              sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
              referrerPolicy="no-referrer"
              className="w-full h-full border-0 bg-white"
            />
          </div>
        </div>
      )}
    </div>
  );
}
