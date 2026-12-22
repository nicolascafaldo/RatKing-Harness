import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Send,
  X,
} from 'lucide-react';
import type { PendingQuestion, QuestionAnswerPayload } from '../../../shared/harnessTypes';
import { KineticSlashes } from '../LlameroMark';

interface AgentQuestionModalProps {
  pendingQuestion: PendingQuestion;
  onSubmit: (questionId: string, payload: QuestionAnswerPayload) => Promise<void>;
  onMinimize: () => void;
}

interface QuestionDraft {
  selectedOptions: string[];
  useCustom: boolean;
  customText: string;
}

function createInitialDrafts(pending: PendingQuestion): Record<string, QuestionDraft> {
  const map: Record<string, QuestionDraft> = {};
  for (const q of pending.questions) {
    map[q.id] = {
      selectedOptions: [],
      useCustom: false,
      customText: '',
    };
  }
  return map;
}

function isQuestionAnswered(draft: QuestionDraft | undefined): boolean {
  if (!draft) return false;
  if (draft.selectedOptions.length > 0) return true;
  if (draft.useCustom && draft.customText.trim().length > 0) return true;
  return false;
}

export function AgentQuestionModal({
  pendingQuestion,
  onSubmit,
  onMinimize,
}: AgentQuestionModalProps) {
  const [currentIndex, setCurrentIndex] = useState(0);
  const [drafts, setDrafts] = useState<Record<string, QuestionDraft>>(() =>
    createInitialDrafts(pendingQuestion)
  );
  const [submitting, setSubmitting] = useState(false);
  const customInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setCurrentIndex(0);
    setDrafts(createInitialDrafts(pendingQuestion));
    setSubmitting(false);
  }, [pendingQuestion.id]);

  const total = pendingQuestion.questions.length;
  const activeQuestion = pendingQuestion.questions[currentIndex] || pendingQuestion.questions[0];
  const activeDraft: QuestionDraft = drafts[activeQuestion.id] || {
    selectedOptions: [],
    useCustom: false,
    customText: '',
  };

  const answeredCount = pendingQuestion.questions.filter((q) =>
    isQuestionAnswered(drafts[q.id])
  ).length;
  const hasAnyAnswer = answeredCount > 0;
  const isLast = currentIndex === total - 1;

  const updateDraft = (questionId: string, updater: (prev: QuestionDraft) => QuestionDraft) => {
    setDrafts((prev) => {
      const curr = prev[questionId] || {
        selectedOptions: [],
        useCustom: false,
        customText: '',
      };
      return {
        ...prev,
        [questionId]: updater(curr),
      };
    });
  };

  const toggleOption = (option: string) => {
    updateDraft(activeQuestion.id, (curr) => {
      if (activeQuestion.isMultiSelect) {
        const exists = curr.selectedOptions.includes(option);
        return {
          ...curr,
          selectedOptions: exists
            ? curr.selectedOptions.filter((o) => o !== option)
            : [...curr.selectedOptions, option],
        };
      }
      return {
        ...curr,
        selectedOptions: [option],
        useCustom: false,
      };
    });
  };

  const activateCustom = () => {
    updateDraft(activeQuestion.id, (curr) => ({
      ...curr,
      selectedOptions: activeQuestion.isMultiSelect ? curr.selectedOptions : [],
      useCustom: true,
    }));
    requestAnimationFrame(() => {
      customInputRef.current?.focus();
    });
  };

  const handleCustomTextChange = (value: string) => {
    updateDraft(activeQuestion.id, (curr) => {
      const hasText = value.trim().length > 0;
      return {
        ...curr,
        selectedOptions: activeQuestion.isMultiSelect
          ? curr.selectedOptions
          : hasText
            ? []
            : curr.selectedOptions,
        useCustom: hasText ? true : curr.useCustom,
        customText: value,
      };
    });
  };

  const handleSubmitAnswers = async () => {
    if (submitting || !hasAnyAnswer) return;
    setSubmitting(true);
    try {
      const payload: QuestionAnswerPayload = {
        skipped: false,
        answers: pendingQuestion.questions.map((q) => {
          const d = drafts[q.id];
          return {
            questionId: q.id,
            question: q.question,
            selectedOptions: d?.selectedOptions || [],
            customAnswer:
              d?.useCustom && d.customText.trim() ? d.customText.trim() : undefined,
          };
        }),
      };
      await onSubmit(pendingQuestion.id, payload);
    } finally {
      setSubmitting(false);
    }
  };

  const handleSkip = async () => {
    if (submitting) return;
    setSubmitting(true);
    try {
      await onSubmit(pendingQuestion.id, { answers: [], skipped: true });
    } finally {
      setSubmitting(false);
    }
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (total > 1 && !isLast) {
      setCurrentIndex((i) => Math.min(total - 1, i + 1));
      return;
    }
    void handleSubmitAnswers();
  };

  // Keyboard shortcuts: Escape minimizes, 1-N selects options when not typing in input
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        e.preventDefault();
        onMinimize();
        return;
      }
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable);
      if (isTyping) return;

      if (/^[1-9]$/.test(e.key)) {
        const num = Number(e.key);
        if (num >= 1 && num <= activeQuestion.options.length) {
          e.preventDefault();
          toggleOption(activeQuestion.options[num - 1]);
        } else if (num === activeQuestion.options.length + 1) {
          e.preventDefault();
          activateCustom();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const writeInIndex = activeQuestion.options.length + 1;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="agent-question-modal-title"
    >
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-black/55 backdrop-blur-[1px]"
        onClick={() => {
          if (!submitting) onMinimize();
        }}
      />

      {/* Modal Form Card (matches Pull Model modal formality) */}
      <form
        onSubmit={handleFormSubmit}
        className="relative z-10 w-full max-w-lg kinetic-card rounded-sm border border-border-strong bg-surface overflow-hidden shadow-2xl"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-border-subtle flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2
              id="agent-question-modal-title"
              className="kinetic-heading text-sm text-ink flex items-center gap-2"
            >
              <KineticSlashes size="xs" />
              <span className="truncate">
                {pendingQuestion.title ||
                  (total > 1 ? 'Clarifying Questions' : 'Agent Question')}
              </span>
            </h2>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] text-ink-muted tabular-nums">
              <span className="text-ink-secondary">{pendingQuestion.agentId}</span>
              <span aria-hidden="true" className="text-border-strong">·</span>
              <span>
                {total > 1
                  ? `Question ${currentIndex + 1} of ${total}`
                  : 'Waiting for response'}
              </span>
              {total > 1 && (
                <>
                  <span aria-hidden="true" className="text-border-strong">·</span>
                  <span>
                    {answeredCount}/{total} answered
                  </span>
                </>
              )}
            </div>
          </div>

          <button
            type="button"
            disabled={submitting}
            onClick={onMinimize}
            title="Minimize to inspect workspace"
            aria-label="Minimize question dialog"
            className="p-1 rounded-sm text-ink-muted hover:text-ink hover:bg-elevated transition-colors cursor-pointer shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4">
          {/* Segmented Question Stepper (matches standard Llamero segmented controls) */}
          {total > 1 && (
            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex rounded-sm border border-border-subtle bg-canvas p-0.5 overflow-x-auto">
                {pendingQuestion.questions.map((q, idx) => {
                  const isCurrent = idx === currentIndex;
                  const answered = isQuestionAnswered(drafts[q.id]);
                  return (
                    <button
                      key={q.id}
                      type="button"
                      onClick={() => setCurrentIndex(idx)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-sm font-mono text-[11px] transition-colors whitespace-nowrap cursor-pointer ${
                        isCurrent
                          ? 'bg-accent text-accent-ink font-semibold'
                          : answered
                            ? 'text-status-ok hover:text-ink'
                            : 'text-ink-muted hover:text-ink'
                      }`}
                    >
                      {answered && !isCurrent && <Check className="h-3 w-3 shrink-0" />}
                      <span>Q{idx + 1}</span>
                    </button>
                  );
                })}
              </div>

              <span className="text-[11px] font-medium text-ink-muted shrink-0">
                {activeQuestion.isMultiSelect ? 'Multi-select' : 'Single choice'}
              </span>
            </div>
          )}

          {/* Question Text + Options */}
          <div className="space-y-2">
            <div className="space-y-0.5">
              <p className="text-xs font-semibold text-ink leading-relaxed">
                {activeQuestion.question}
              </p>
              <span className="block text-[11px] font-medium text-ink-muted">
                {activeQuestion.isMultiSelect
                  ? 'Select all options that apply, or write in your own answer below.'
                  : 'Choose an option below, or write in your own answer.'}
              </span>
            </div>

            <div className="space-y-2 pt-1">
              {activeQuestion.options.map((opt, idx) => {
                const selected = activeDraft.selectedOptions.includes(opt);
                return (
                  <button
                    key={`${activeQuestion.id}-${idx}`}
                    type="button"
                    onClick={() => toggleOption(opt)}
                    className={`kinetic-card w-full text-left rounded-sm border px-3.5 py-2.5 flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                      selected
                        ? 'border-accent bg-accent-soft/50'
                        : 'border-border-subtle bg-canvas/50 hover:border-accent'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={`font-mono text-[11px] tabular-nums shrink-0 ${
                          selected ? 'text-accent font-semibold' : 'text-ink-muted'
                        }`}
                      >
                        {idx + 1}.
                      </span>
                      <span className="text-xs font-medium text-ink leading-snug">
                        {opt}
                      </span>
                    </span>
                    {selected && <Check className="h-3.5 w-3.5 text-accent shrink-0" />}
                  </button>
                );
              })}

              {/* Write-in Custom Answer Card (matches Pull Model input + kinetic-card formality) */}
              <div
                onClick={() => {
                  if (!activeDraft.useCustom) activateCustom();
                }}
                className={`kinetic-card w-full rounded-sm border px-3.5 py-2.5 space-y-2 transition-colors cursor-text ${
                  activeDraft.useCustom
                    ? 'border-accent bg-accent-soft/50'
                    : 'border-border-subtle bg-canvas/50 hover:border-accent'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={`font-mono text-[11px] tabular-nums shrink-0 ${
                        activeDraft.useCustom ? 'text-accent font-semibold' : 'text-ink-muted'
                      }`}
                    >
                      {writeInIndex}.
                    </span>
                    <span className="text-xs font-medium text-ink">
                      Other (write in)
                    </span>
                  </span>
                  {activeDraft.useCustom && (
                    <Check className="h-3.5 w-3.5 text-accent shrink-0" />
                  )}
                </div>

                <input
                  ref={customInputRef}
                  type="text"
                  value={activeDraft.customText}
                  onFocus={() => {
                    if (!activeDraft.useCustom) activateCustom();
                  }}
                  onChange={(e) => handleCustomTextChange(e.target.value)}
                  placeholder="Type your own answer..."
                  aria-label="Write in your own answer"
                  className="w-full rounded-sm border border-border-strong bg-canvas px-3 py-1.5 text-xs text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none transition-colors"
                />
              </div>
            </div>
          </div>
        </div>

        {/* Footer (matches Pull Model modal footer) */}
        <div className="px-5 py-3.5 border-t border-border-subtle bg-canvas/50 flex items-center justify-between gap-2">
          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleSkip()}
            className="rounded-sm border border-border-strong bg-canvas px-3.5 py-1.5 text-xs font-medium text-ink-secondary hover:border-accent hover:text-ink transition-colors disabled:opacity-45 cursor-pointer"
          >
            Skip
          </button>

          <div className="flex items-center gap-2">
            {total > 1 && currentIndex > 0 && (
              <button
                type="button"
                disabled={submitting}
                onClick={() => setCurrentIndex((i) => Math.max(0, i - 1))}
                className="inline-flex items-center gap-1.5 rounded-sm border border-border-strong bg-canvas px-3.5 py-1.5 text-xs font-medium text-ink-secondary hover:border-accent hover:text-ink transition-colors disabled:opacity-45 cursor-pointer"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back
              </button>
            )}

            {total > 1 && !isLast ? (
              <button
                type="submit"
                disabled={submitting}
                className="kinetic-btn inline-flex items-center gap-1.5 bg-accent px-4 py-1.5 text-xs font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-45 whitespace-nowrap cursor-pointer"
              >
                Next
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            ) : (
              <button
                type="submit"
                disabled={submitting || !hasAnyAnswer}
                className="kinetic-btn inline-flex items-center gap-1.5 bg-accent px-4 py-1.5 text-xs font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-45 whitespace-nowrap cursor-pointer"
              >
                <Send className="h-3.5 w-3.5" />
                {submitting
                  ? 'Sending...'
                  : total > 1
                    ? 'Submit Answers'
                    : 'Submit'}
              </button>
            )}
          </div>
        </div>
      </form>
    </div>
  );
}
