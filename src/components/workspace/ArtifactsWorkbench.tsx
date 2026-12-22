import React, { useMemo, useState } from 'react';
import { MarkdownContent } from '../ui/MarkdownContent';
import {
  FileText,
  Folder,
  FolderOpen,
  GitBranch,
  CheckCircle2,
  Circle,
  Clock,
  MessageSquarePlus,
  RotateCcw,
  Save,
  AtSign,
  Check,
  RefreshCw,
  Play,
  Send,
} from 'lucide-react';
import type { HostTelemetrySnapshot, RuntimeStatus } from '../../../shared/types';
import type {
  AgentSession,
  ArtifactType,
  GitChangeFile,
  SessionContextBudget,
  WorkspaceEntry,
} from '../../../shared/harnessTypes';
import { WorkspaceBrowserPanel } from './WorkspaceBrowserPanel';
import { StatsPanel } from './StatsPanel';

export type RightTab = 'plan' | 'tasks' | 'files' | 'changes' | 'browser' | 'stats' | 'walkthrough';

interface ArtifactsWorkbenchProps {
  session: AgentSession | null;
  defaultModelAlias: string;
  workspacePath: string;
  tree: WorkspaceEntry[];
  gitBranch: string | null;
  gitChanges: GitChangeFile[];
  activeTab?: RightTab;
  onTabChange?: (tab: RightTab) => void;
  telemetry?: HostTelemetrySnapshot | null;
  daemonStatus?: RuntimeStatus;
  contextBudget?: SessionContextBudget;
  onCompactSession?: () => void;
  compacting?: boolean;
  onRefreshWorkspace: () => Promise<void>;
  onAttachFile: (relativePath: string) => void;
  onAddComment: (
    sessionId: string,
    payload: { artifactType: ArtifactType | 'diff'; sectionRef: string; selectedText?: string; body: string }
  ) => Promise<void>;
  onToggleComment: (sessionId: string, commentId: string) => Promise<void>;
  onApprovePlan: (sessionId: string) => Promise<void>;
  onRevisePlan: (sessionId: string) => Promise<void>;
  onRevertFile: (relativePath: string) => Promise<void>;
  onToast?: (text: string, kind?: 'info' | 'error') => void;
}

interface PlanBlock {
  id: string;
  heading: string;
  lines: string[];
}

function splitMarkdownBlocks(markdown: string): PlanBlock[] {
  if (!markdown.trim()) return [];
  const rawLines = markdown.split('\n');
  const blocks: PlanBlock[] = [];
  let current: PlanBlock = { id: 'sec-0', heading: 'Overview', lines: [] };

  for (const line of rawLines) {
    if (/^#{1,3}\s+/.test(line)) {
      if (current.lines.length > 0 || blocks.length > 0) {
        blocks.push(current);
      }
      current = {
        id: `sec-${blocks.length + 1}`,
        heading: line.replace(/^#{1,3}\s+/, '').trim(),
        lines: [],
      };
    } else {
      current.lines.push(line);
    }
  }
  if (current.lines.length > 0 || current.heading) {
    blocks.push(current);
  }
  return blocks;
}

export function ArtifactsWorkbench({
  session,
  defaultModelAlias,
  workspacePath,
  tree,
  gitBranch,
  gitChanges,
  activeTab,
  onTabChange,
  telemetry = null,
  daemonStatus,
  contextBudget,
  onCompactSession,
  compacting = false,
  onRefreshWorkspace,
  onAttachFile,
  onAddComment,
  onToggleComment,
  onApprovePlan,
  onRevisePlan,
  onRevertFile,
  onToast,
}: ArtifactsWorkbenchProps) {
  const [internalTab, setInternalTab] = useState<RightTab>('files');
  const tab = activeTab ?? internalTab;
  const setTab = (next: RightTab) => {
    setInternalTab(next);
    onTabChange?.(next);
  };

  // File tree & lightweight code editor state
  const [expandedDirs, setExpandedDirs] = useState<Record<string, boolean>>({});
  const [openFilePath, setOpenFilePath] = useState<string | null>(null);
  const [fileContent, setFileContent] = useState('');
  const [fileDirty, setFileDirty] = useState(false);
  const [loadingFile, setLoadingFile] = useState(false);
  const [savingFile, setSavingFile] = useState(false);
  const [fileFeedback, setFileFeedback] = useState<string | null>(null);

  // Inline comment composer state
  const [commentTarget, setCommentTarget] = useState<{
    artifactType: ArtifactType | 'diff';
    sectionRef: string;
  } | null>(null);
  const [commentBody, setCommentBody] = useState('');
  const [submittingComment, setSubmittingComment] = useState(false);
  const [busyAction, setBusyAction] = useState(false);

  const planBlocks = useMemo(
    () => splitMarkdownBlocks(session?.artifacts.planMarkdown || ''),
    [session?.artifacts.planMarkdown]
  );

  const openComments = useMemo(
    () => (session?.artifacts.comments || []).filter((c) => !c.resolved),
    [session?.artifacts.comments]
  );

  const hasWalkthrough = Boolean(session?.artifacts.walkthroughMarkdown);
  const taskCount = session?.artifacts.taskItems.length || 0;

  const openWorkspaceFile = async (relativePath: string) => {
    setLoadingFile(true);
    setFileFeedback(null);
    try {
      const res = await fetch(
        `/api/workspace/file?path=${encodeURIComponent(relativePath)}&workspace=${encodeURIComponent(workspacePath)}`
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not read file');
      setOpenFilePath(data.relativePath);
      setFileContent(data.content);
      setFileDirty(false);
    } catch (err) {
      setFileFeedback(err instanceof Error ? err.message : 'Failed to open file');
    } finally {
      setLoadingFile(false);
    }
  };

  const handleSaveFile = async () => {
    if (!openFilePath) return;
    setSavingFile(true);
    setFileFeedback(null);
    try {
      const res = await fetch('/api/workspace/file', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspace: workspacePath, path: openFilePath, content: fileContent }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Save failed');
      setFileDirty(false);
      setFileFeedback('Saved');
      await onRefreshWorkspace();
      setTimeout(() => setFileFeedback(null), 1600);
    } catch (err) {
      setFileFeedback(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSavingFile(false);
    }
  };

  const submitComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!session || !commentTarget || !commentBody.trim()) return;
    setSubmittingComment(true);
    try {
      await onAddComment(session.id, {
        artifactType: commentTarget.artifactType,
        sectionRef: commentTarget.sectionRef,
        body: commentBody.trim(),
      });
      setCommentBody('');
      setCommentTarget(null);
    } finally {
      setSubmittingComment(false);
    }
  };

  const renderTree = (entries: WorkspaceEntry[], depth = 0) =>
    entries.map((entry) => {
      if (entry.type === 'dir') {
        const expanded = Boolean(expandedDirs[entry.relativePath]);
        return (
          <div key={entry.relativePath}>
            <button
              type="button"
              onClick={() =>
                setExpandedDirs((prev) => ({
                  ...prev,
                  [entry.relativePath]: !prev[entry.relativePath],
                }))
              }
              style={{ paddingLeft: `${depth * 14 + 12}px` }}
              className="w-full flex items-center gap-1.5 py-1 pr-3 text-left text-xs text-ink-secondary hover:bg-elevated/60 hover:text-ink transition-colors"
            >
              {expanded ? (
                <FolderOpen className="h-3.5 w-3.5 text-ink-muted shrink-0" />
              ) : (
                <Folder className="h-3.5 w-3.5 text-ink-muted shrink-0" />
              )}
              <span className="truncate font-mono">{entry.name}</span>
            </button>
            {expanded && entry.children && renderTree(entry.children, depth + 1)}
          </div>
        );
      }

      const isActive = openFilePath === entry.relativePath;
      return (
        <div
          key={entry.relativePath}
          style={{ paddingLeft: `${depth * 14 + 12}px` }}
          className={`group flex items-center justify-between gap-1 py-1 pr-3 text-xs transition-colors ${
            isActive ? 'bg-accent-soft text-accent font-medium' : 'text-ink-secondary hover:bg-elevated/60 hover:text-ink'
          }`}
        >
          <button
            type="button"
            onClick={() => void openWorkspaceFile(entry.relativePath)}
            className="flex items-center gap-1.5 min-w-0 flex-1 text-left"
          >
            <FileText className="h-3.5 w-3.5 text-ink-muted shrink-0" />
            <span className="truncate font-mono">{entry.name}</span>
          </button>
          <button
            type="button"
            onClick={() => onAttachFile(entry.relativePath)}
            title={`Attach @${entry.relativePath}`}
            className="opacity-0 group-hover:opacity-100 p-0.5 text-ink-muted hover:text-accent transition-opacity shrink-0"
          >
            <AtSign className="h-3 w-3" />
          </button>
        </div>
      );
    });

  const tabs: { id: RightTab; label: string; count?: number }[] = [
    { id: 'files', label: 'Files' },
    { id: 'changes', label: 'Changes', count: gitChanges.length || undefined },
    { id: 'stats', label: 'Stats' },
    { id: 'plan', label: 'Plan', count: openComments.length || undefined },
    { id: 'tasks', label: 'Tasks', count: taskCount || undefined },
    { id: 'browser', label: 'Browser' },
    ...(hasWalkthrough ? [{ id: 'walkthrough' as const, label: 'Summary' }] : []),
  ];

  return (
    <aside className="flex flex-col h-full bg-surface kinetic-canvas-bg border-l border-border-subtle min-w-0">
      {/* Single Clean Kinetic Tab Row (aligned with main top bar) */}
      <div className="h-11 flex items-center justify-between gap-2 px-3 border-b border-border-subtle shrink-0">
        <div className="flex items-stretch h-full gap-1 overflow-x-auto">
          {tabs.map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`px-2.5 text-xs border-b-2 -mb-px transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 cursor-pointer ${
                  active
                    ? 'border-accent text-ink font-semibold'
                    : 'border-transparent text-ink-muted hover:text-ink hover:border-accent/60'
                }`}
              >
                <span>{item.label}</span>
                {item.count !== undefined && (
                  <span className={`font-mono text-[10px] tabular-nums ${active ? 'text-accent' : 'text-ink-muted'}`}>
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => void onRefreshWorkspace()}
          title="Refresh files & git diff"
          className="p-1.5 rounded-sm border border-transparent text-ink-muted hover:text-ink hover:bg-elevated hover:border-accent transition-colors shrink-0 cursor-pointer"
        >
          <RefreshCw className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* FILES TAB */}
      {tab === 'files' && (
        <div className="flex-1 flex flex-col min-h-0">
          <div className={`${openFilePath ? 'max-h-52 border-b border-border-subtle' : 'flex-1'} overflow-y-auto py-1.5`}>
            {tree.length === 0 ? (
              <div className="p-6 text-xs text-ink-muted text-center">Empty directory.</div>
            ) : (
              renderTree(tree)
            )}
          </div>

          {openFilePath && (
            <div className="flex-1 flex flex-col min-h-0">
              <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-border-subtle text-xs">
                <span className="font-mono text-ink truncate" title={openFilePath}>
                  {openFilePath}
                  {fileDirty ? ' *' : ''}
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  {fileFeedback && (
                    <span className="text-[11px] text-status-ok">{fileFeedback}</span>
                  )}
                  <button
                    type="button"
                    onClick={() => onAttachFile(openFilePath)}
                    className="inline-flex items-center gap-1 text-ink-muted hover:text-accent"
                    title="Attach to prompt"
                  >
                    <AtSign className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={!fileDirty || savingFile}
                    onClick={() => void handleSaveFile()}
                    className="inline-flex items-center gap-1 rounded bg-accent px-2 py-0.5 text-[11px] font-medium text-accent-ink hover:bg-accent-hover disabled:opacity-40"
                  >
                    {savingFile ? <Check className="h-3 w-3" /> : <Save className="h-3 w-3" />}
                    Save
                  </button>
                </div>
              </div>
              {loadingFile ? (
                <div className="p-4 text-xs text-ink-muted">Loading...</div>
              ) : (
                <textarea
                  value={fileContent}
                  onChange={(e) => {
                    setFileContent(e.target.value);
                    setFileDirty(true);
                  }}
                  spellCheck={false}
                  className="flex-1 w-full bg-canvas p-3 font-mono text-xs text-ink leading-relaxed focus:outline-none resize-none"
                />
              )}
            </div>
          )}
        </div>
      )}

      {/* CHANGES TAB */}
      {tab === 'changes' && (
        <div className="flex-1 overflow-y-auto p-3 space-y-3">
          {gitBranch && (
            <div className="flex items-center justify-between text-[11px] text-ink-muted px-1 font-mono">
              <span className="inline-flex items-center gap-1.5">
                <GitBranch className="h-3 w-3" />
                {gitBranch}
              </span>
              <span className="tabular-nums">{gitChanges.length} modified</span>
            </div>
          )}

          {gitChanges.length === 0 ? (
            <div className="py-12 text-center text-xs text-ink-muted">
              Working tree clean.
            </div>
          ) : (
            gitChanges.map((file) => {
              const isCommenting =
                commentTarget?.artifactType === 'diff' && commentTarget.sectionRef === file.path;
              return (
                <div
                  key={file.path}
                  className="border-b border-border-subtle pb-3 last:border-0 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-mono text-ink truncate">{file.path}</span>
                    <div className="flex items-center gap-2 shrink-0 font-mono text-[11px] tabular-nums">
                      <span className="text-status-ok">+{file.additions}</span>
                      <span className="text-status-err">-{file.deletions}</span>
                      {session && (
                        <button
                          type="button"
                          onClick={() =>
                            setCommentTarget(
                              isCommenting ? null : { artifactType: 'diff', sectionRef: file.path }
                            )
                          }
                          className="text-ink-muted hover:text-accent"
                          title="Comment on diff"
                        >
                          <MessageSquarePlus className="h-3.5 w-3.5" />
                        </button>
                      )}
                      {file.status !== '??' && (
                        <button
                          type="button"
                          onClick={() => void onRevertFile(file.path)}
                          className="text-ink-muted hover:text-status-err"
                          title="Revert file"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  <pre className="p-2.5 rounded-sm bg-code-bg font-mono text-[11px] leading-relaxed overflow-x-auto max-h-56 overflow-y-auto">
                    {file.diff.split('\n').map((line, i) => (
                      <div
                        key={i}
                        className={
                          line.startsWith('+') && !line.startsWith('+++')
                            ? 'text-status-ok'
                            : line.startsWith('-') && !line.startsWith('---')
                              ? 'text-status-err'
                              : line.startsWith('@@')
                                ? 'text-accent'
                                : 'text-ink-secondary'
                        }
                      >
                        {line}
                      </div>
                    ))}
                  </pre>

                  {isCommenting && (
                    <form onSubmit={submitComment} className="pt-1 space-y-2">
                      <textarea
                        rows={2}
                        value={commentBody}
                        onChange={(e) => setCommentBody(e.target.value)}
                        placeholder={`Comment on ${file.path}...`}
                        className="w-full rounded-sm border border-border-strong bg-canvas px-2.5 py-1.5 text-xs text-ink focus:border-accent focus:outline-none"
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setCommentTarget(null)}
                          className="text-xs text-ink-muted hover:text-ink cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={submittingComment || !commentBody.trim()}
                          className="kinetic-btn bg-accent px-2.5 py-1 text-xs font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-45 cursor-pointer"
                        >
                          Add
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* PLAN TAB */}
      {tab === 'plan' && (
        <div className="flex-1 flex flex-col min-h-0">
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            {!session || planBlocks.length === 0 ? (
              <div className="py-12 text-center text-xs text-ink-muted">
                No plan yet. Send a prompt with the Plan agent to generate one.
              </div>
            ) : (
              planBlocks.map((block) => {
                const blockComments = session.artifacts.comments.filter(
                  (c) => c.artifactType === 'plan' && c.sectionRef === block.heading
                );
                const isCommenting =
                  commentTarget?.artifactType === 'plan' &&
                  commentTarget.sectionRef === block.heading;

                return (
                  <div
                    key={block.id}
                    className="pb-4 border-b border-border-subtle last:border-0 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="font-display text-xs font-semibold text-ink">
                        {block.heading}
                      </h4>
                      <button
                        type="button"
                        onClick={() =>
                          setCommentTarget(
                            isCommenting
                              ? null
                              : { artifactType: 'plan', sectionRef: block.heading }
                          )
                        }
                        className="text-ink-muted hover:text-accent transition-colors shrink-0"
                        title="Add inline comment"
                      >
                        <MessageSquarePlus className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <div className="text-xs text-ink-secondary whitespace-pre-wrap leading-relaxed">
                      {block.lines.join('\n').trim()}
                    </div>

                    {blockComments.length > 0 && (
                      <div className="pt-2 space-y-1.5">
                        {blockComments.map((c) => (
                          <div
                            key={c.id}
                            className="flex items-start justify-between gap-2 text-xs bg-elevated/60 rounded-sm px-2.5 py-1.5"
                          >
                            <span className={c.resolved ? 'line-through text-ink-muted' : 'text-ink'}>
                              {c.body}
                            </span>
                            <button
                              type="button"
                              onClick={() => void onToggleComment(session.id, c.id)}
                              className="text-[11px] text-ink-muted hover:text-status-ok shrink-0 cursor-pointer"
                            >
                              {c.resolved ? 'Reopen' : 'Resolve'}
                            </button>
                          </div>
                        ))}
                      </div>
                    )}

                    {isCommenting && (
                      <form onSubmit={submitComment} className="pt-2 space-y-2">
                        <textarea
                          rows={2}
                          value={commentBody}
                          onChange={(e) => setCommentBody(e.target.value)}
                          placeholder={`Comment on "${block.heading}"...`}
                          className="w-full rounded-sm border border-border-strong bg-canvas px-2.5 py-1.5 text-xs text-ink focus:border-accent focus:outline-none"
                        />
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setCommentTarget(null)}
                            className="text-xs text-ink-muted hover:text-ink cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="submit"
                            disabled={submittingComment || !commentBody.trim()}
                            className="kinetic-btn bg-accent px-2.5 py-1 text-xs font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-45 cursor-pointer"
                          >
                            Add
                          </button>
                        </div>
                      </form>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {session && session.artifacts.planMarkdown && (
            <div className="border-t border-border-subtle px-3 py-2.5 flex items-center justify-between gap-2 shrink-0">
              <button
                type="button"
                disabled={busyAction || openComments.length === 0}
                onClick={async () => {
                  setBusyAction(true);
                  try {
                    await onRevisePlan(session.id);
                  } finally {
                    setBusyAction(false);
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-sm border border-border-strong bg-canvas px-2.5 py-1.5 text-xs font-medium text-ink-secondary hover:border-accent hover:text-ink disabled:opacity-45 whitespace-nowrap cursor-pointer"
              >
                <Send className="h-3 w-3" />
                Revise ({openComments.length})
              </button>
              <button
                type="button"
                disabled={busyAction}
                onClick={async () => {
                  setBusyAction(true);
                  try {
                    await onApprovePlan(session.id);
                  } finally {
                    setBusyAction(false);
                  }
                }}
                className="kinetic-btn inline-flex items-center gap-1.5 bg-accent px-3 py-1.5 text-xs font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-45 whitespace-nowrap cursor-pointer"
              >
                <Play className="h-3 w-3" />
                Approve &amp; Build
              </button>
            </div>
          )}
        </div>
      )}

      {/* TASKS TAB */}
      {tab === 'tasks' && (
        <div className="flex-1 overflow-y-auto p-4">
          {!session || session.artifacts.taskItems.length === 0 ? (
            <div className="py-12 text-center text-xs text-ink-muted">
              No active tasks.
            </div>
          ) : (
            <div className="space-y-2">
              {session.artifacts.taskItems.map((item) => (
                <div
                  key={item.id}
                  className="flex items-start gap-2.5 py-2 border-b border-border-subtle last:border-0 text-xs"
                >
                  {item.status === 'done' ? (
                    <CheckCircle2 className="h-3.5 w-3.5 text-status-ok shrink-0 mt-0.5" />
                  ) : item.status === 'in_progress' ? (
                    <Clock className="h-3.5 w-3.5 text-status-warn shrink-0 mt-0.5" />
                  ) : (
                    <Circle className="h-3.5 w-3.5 text-ink-muted shrink-0 mt-0.5" />
                  )}
                  <span className={item.status === 'done' ? 'text-ink-muted line-through' : 'text-ink'}>
                    {item.label}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* BROWSER TAB */}
      {tab === 'browser' && <WorkspaceBrowserPanel onToast={onToast} />}

      {/* STATS TAB */}
      {tab === 'stats' && (
        <StatsPanel
          session={session}
          contextBudget={
            contextBudget || {
              maxContextTokens: 32768,
              baseModelContextTokens: null,
              configuredContextTokens: null,
              parallelSlots: 1,
              source: 'fallback',
              autoCompactThresholdTokens: 25559,
              autoCompactRatio: 0.78,
              autoCompactEnabled: true,
            }
          }
          telemetry={telemetry}
          daemonStatus={daemonStatus}
          activeModelAlias={defaultModelAlias}
          onCompactSession={onCompactSession}
          compacting={compacting}
        />
      )}

      {/* WALKTHROUGH TAB */}
      {tab === 'walkthrough' && (
        <div className="flex-1 overflow-y-auto p-4">
          <MarkdownContent content={session?.artifacts.walkthroughMarkdown || ''} compact />
        </div>
      )}
    </aside>
  );
}
