import React from 'react';

interface PillSwitchProps {
  checked: boolean;
  onChange: (next: boolean) => void | Promise<void>;
  label?: string;
  ariaLabel?: string;
  title?: string;
  disabled?: boolean;
  compact?: boolean;
  showStateText?: boolean;
  variant?: 'pill' | 'inline';
  icon?: React.ReactNode;
}

/**
 * Unified Llamero pill toggle switch used across every Studio menu and drawer.
 * - `variant="pill"`: bordered toolbar pill containing optional icon, label, sliding track, and On/Off readout.
 * - `variant="inline"`: clean inline switch for cards, table rows, and form settings.
 */
export function PillSwitch({
  checked,
  onChange,
  label,
  ariaLabel,
  title,
  disabled = false,
  compact = false,
  showStateText = true,
  variant = 'inline',
  icon,
}: PillSwitchProps) {
  const track = (
    <span
      aria-hidden="true"
      className={`relative inline-flex shrink-0 items-center rounded-sm border transition-colors duration-150 ${
        compact ? 'h-4 w-7' : 'h-[18px] w-8'
      } ${
        checked ? 'border-accent bg-accent' : 'border-border-strong bg-elevated'
      }`}
    >
      <span
        className={`inline-block rounded-[1px] transition-transform duration-150 ${
          compact ? 'h-2.5 w-2.5' : 'h-3 w-3'
        } ${
          checked
            ? compact
              ? 'translate-x-3.5 bg-accent-ink'
              : 'translate-x-4 bg-accent-ink'
            : 'translate-x-0.5 bg-ink-muted'
        }`}
      />
    </span>
  );

  const stateText = showStateText ? (
    <span
      className={`font-mono text-[10px] uppercase tracking-wider w-5 text-left ${
        checked ? 'text-accent font-semibold' : 'text-ink-muted'
      }`}
    >
      {checked ? 'On' : 'Off'}
    </span>
  ) : null;

  if (variant === 'pill') {
    return (
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={ariaLabel || label}
        disabled={disabled}
        title={title}
        onClick={() => void onChange(!checked)}
        className={`inline-flex items-center gap-2 rounded-sm border transition-colors duration-150 whitespace-nowrap shrink-0 disabled:opacity-45 cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent ${
          compact ? 'px-2.5 py-1 text-[11px]' : 'px-3 py-1.5 text-xs'
        } ${
          checked
            ? 'border-accent/60 bg-accent-soft/45 text-ink hover:border-accent'
            : 'border-border-strong bg-canvas text-ink-secondary hover:text-ink hover:border-accent/60'
        }`}
      >
        {icon}
        {label && <span className="font-medium">{label}</span>}
        {track}
        {stateText}
      </button>
    );
  }

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel || label}
      disabled={disabled}
      title={title}
      onClick={() => void onChange(!checked)}
      className={`inline-flex items-center gap-2 rounded-sm whitespace-nowrap shrink-0 disabled:opacity-45 cursor-pointer transition-colors duration-150 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent ${
        compact ? 'text-[11px]' : 'text-xs'
      } text-ink-secondary hover:text-ink`}
    >
      {icon}
      {label && <span className="font-medium">{label}</span>}
      {track}
      {stateText}
    </button>
  );
}
