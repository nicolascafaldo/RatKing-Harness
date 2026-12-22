import React from 'react';

const RAT_ANGLES = [36, 108, 180, 252, 324] as const;

/**
 * Stylized punk-woodcut Rat King emblem:
 * 5 angular rats bound together by a central knotted-tail nexus,
 * crowned at 12 o'clock with a jagged 3-spike punk crown.
 */
export function RatKingIcon({
  className = 'h-9 w-9',
  monochrome = false,
}: {
  className?: string;
  monochrome?: boolean;
}) {
  const crownFill = monochrome
    ? 'currentColor'
    : 'var(--accent-secondary, currentColor)';
  const knotAccent = monochrome
    ? 'currentColor'
    : 'var(--accent-primary, currentColor)';

  return (
    <svg
      viewBox="0 0 64 64"
      className={className}
      fill="none"
      aria-hidden="true"
    >
      {/* Jagged 3-Spike Punk Crown nestled between the top two rats */}
      <path
        d="M21 16.8 L18.8 6 L27 11.4 L32 2.8 L37 11.4 L45.2 6 L43 16.8 Z"
        fill={crownFill}
        stroke="var(--bg-canvas)"
        strokeWidth="1.35"
        strokeLinejoin="miter"
      />
      {/* Crown band stud rivets */}
      <rect x="25.2" y="13.2" width="2.3" height="2" fill="var(--bg-canvas)" />
      <rect x="30.8" y="12.4" width="2.4" height="2.6" fill="var(--bg-canvas)" />
      <rect x="36.5" y="13.2" width="2.3" height="2" fill="var(--bg-canvas)" />

      {/* 5 Radiating Rats Bound by Their Knotted Tails */}
      <g transform="translate(32 36)">
        {/* Swirling Knotted Tail Strands */}
        {RAT_ANGLES.map((deg) => (
          <g key={`tail-${deg}`} transform={`rotate(${deg})`}>
            <path
              d="M-1.5 -10.5 C-5.8 -7.2, -6.5 -2.4, 0.6 -1.3 C4.4 -0.5, 5.4 -3.9, 3.3 -7.5"
              stroke="currentColor"
              strokeWidth="2.6"
              strokeLinecap="round"
              fill="none"
            />
          </g>
        ))}

        {/* Central Entangled Tail Knot Core */}
        <circle
          cx="0"
          cy="0"
          r="6.4"
          fill={knotAccent}
          stroke="var(--bg-canvas)"
          strokeWidth="1.6"
        />
        {/* Braided knot criss-cross woodcut cuts */}
        <path
          d="M-3.7 -2.2 C-1 -4.4, 1.6 -4.4, 3.7 -1.8 M-3.7 2.1 C-1.2 4.4, 1.5 4.2, 3.8 1.7 M-2.3 -3.5 L2.3 3.5"
          stroke="var(--bg-canvas)"
          strokeWidth="1.4"
          strokeLinecap="round"
        />

        {/* 5 Stylized Angular Rat Silhouettes Facing Outward */}
        {RAT_ANGLES.map((deg) => (
          <g key={`rat-${deg}`} transform={`rotate(${deg})`}>
            {/* Notched Punk Rat Ears */}
            <path
              d="M-4.4 -15.4 L-8.9 -19.4 L-3.4 -19.9 Z"
              fill="currentColor"
            />
            <path
              d="M4.4 -15.4 L8.9 -19.4 L3.4 -19.9 Z"
              fill="currentColor"
            />
            {/* Angular Rat Body & Sharp Pointed Snout */}
            <path
              d="M-4.7 -10.4 L-6.4 -15.8 L-3.7 -20.2 L0 -26.2 L3.7 -20.2 L6.4 -15.8 L4.7 -10.4 L0 -12.3 Z"
              fill="currentColor"
            />
            {/* Inner Ear Notches */}
            <path
              d="M-5.2 -17.1 L-7.0 -18.6 L-4.5 -18.8 Z M5.2 -17.1 L7.0 -18.6 L4.5 -18.8 Z"
              fill="var(--bg-canvas)"
            />
            {/* Fierce Angled Punk Eyes */}
            <path
              d="M-3.2 -19.6 L-1.2 -20.9 L-1.6 -18.6 Z M3.2 -19.6 L1.2 -20.9 L1.6 -18.6 Z"
              fill="var(--bg-canvas)"
            />
            {/* Sharp Whisker Slashes */}
            <path
              d="M-3.3 -22.2 L-6.8 -23.1 M3.3 -22.2 L6.8 -23.1"
              stroke="currentColor"
              strokeWidth="1.2"
              strokeLinecap="square"
            />
          </g>
        ))}
      </g>
    </svg>
  );
}

/**
 * Punk tally/slash accent motif (3 jagged bars in theme accent colors).
 */
export function PunkSlashes({
  size = 'sm',
  className = '',
}: {
  size?: 'xs' | 'sm' | 'md';
  className?: string;
}) {
  const dims =
    size === 'md'
      ? { b1: 'h-5 w-1.5', b2: 'h-5 w-1', b3: 'h-5 w-1' }
      : size === 'sm'
        ? { b1: 'h-3.5 w-1', b2: 'h-3.5 w-[2.5px]', b3: 'h-3.5 w-[2.5px]' }
        : { b1: 'h-2.5 w-[3px]', b2: 'h-2.5 w-[2px]', b3: 'h-2.5 w-[2px]' };

  return (
    <span
      className={`inline-flex items-center gap-[3px] -skew-x-18 shrink-0 ${className}`}
      aria-hidden="true"
    >
      <span className={dims.b1} style={{ backgroundColor: 'var(--slash-1, var(--accent-primary))' }} />
      <span className={dims.b2} style={{ backgroundColor: 'var(--slash-2, var(--accent-primary))' }} />
      <span className={dims.b3} style={{ backgroundColor: 'var(--slash-3, var(--accent-primary))' }} />
    </span>
  );
}

/**
 * Torn / scissor-cut horizontal zine divider rule.
 */
export function ZineTornDivider({ className = '' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 600 10"
      preserveAspectRatio="none"
      className={`w-full h-2.5 text-border-strong ${className}`}
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M0 5 L18 2 L34 7 L52 3 L71 8 L90 2 L112 6 L133 3 L156 8 L178 2 L199 7 L222 3 L244 7 L268 2 L292 8 L314 3 L337 6 L360 2 L384 8 L408 3 L431 7 L454 2 L478 7 L502 3 L526 8 L548 2 L572 7 L600 4"
        stroke="currentColor"
        strokeWidth="2"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

/**
 * Classic 70s/80s punk zine ransom-note cut-out lettering for RATKING.
 */
const RANSOM_LETTERS: Array<{
  ch: string;
  rot: string;
  variant: 'ink' | 'accent' | 'secondary' | 'outline';
  font: 'display' | 'mono';
}> = [
  { ch: 'R', rot: '-4deg', variant: 'accent', font: 'display' },
  { ch: 'A', rot: '3deg', variant: 'ink', font: 'display' },
  { ch: 'T', rot: '-2.5deg', variant: 'outline', font: 'mono' },
  { ch: 'K', rot: '4deg', variant: 'secondary', font: 'display' },
  { ch: 'I', rot: '-3.5deg', variant: 'ink', font: 'mono' },
  { ch: 'N', rot: '2.5deg', variant: 'accent', font: 'display' },
  { ch: 'G', rot: '-4.5deg', variant: 'ink', font: 'display' },
];

export function RatKingBrandMark({
  size = 'lg',
}: {
  size?: 'sm' | 'lg';
}) {
  if (size === 'sm') {
    return (
      <span className="inline-flex items-center gap-2 select-none">
        <RatKingIcon className="h-5 w-5 text-accent shrink-0" />
        <span className="font-display text-sm font-bold tracking-[0.06em] uppercase leading-none bg-ink text-canvas px-1.5 py-0.5">
          RATKING
        </span>
      </span>
    );
  }

  return (
    <div className="flex items-center gap-4 select-none">
      {/* Taped Woodcut Emblem Patch */}
      <div className="relative shrink-0">
        <span
          aria-hidden="true"
          className="zine-tape -top-2.5 left-1/2 -translate-x-1/2 -rotate-6 w-12 h-3.5"
        />
        <div className="h-16 w-16 sm:h-18 sm:w-18 flex items-center justify-center border-2 border-border-strong bg-canvas text-ink shadow-[4px_4px_0_var(--accent-primary)] -rotate-2">
          <RatKingIcon className="h-14 w-14 sm:h-16 sm:w-16" />
        </div>
      </div>

      {/* Ransom-Note Cut-and-Paste Magazine Letters */}
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center gap-1 sm:gap-1.5 flex-wrap" aria-label="RATKING">
          {RANSOM_LETTERS.map((tile, idx) => {
            const bgClass =
              tile.variant === 'accent'
                ? 'bg-accent text-accent-ink border-border-strong'
                : tile.variant === 'secondary'
                  ? 'bg-accent-secondary text-[#0A0A0B] border-border-strong'
                  : tile.variant === 'outline'
                    ? 'bg-canvas text-ink border-border-strong'
                    : 'bg-ink text-canvas border-border-strong';

            return (
              <span
                key={idx}
                aria-hidden="true"
                style={{ transform: `rotate(${tile.rot})` }}
                className={`inline-flex items-center justify-center border-2 px-2 sm:px-2.5 py-0.5 text-[28px] sm:text-[36px] font-bold uppercase leading-none shadow-[2px_2px_0_var(--punk-shadow)] ${bgClass} ${
                  tile.font === 'mono' ? 'font-mono' : 'font-display'
                }`}
              >
                {tile.ch}
              </span>
            );
          })}
        </div>
        <div className="flex items-center gap-2 font-mono text-[11px] font-bold tracking-[0.12em] uppercase text-ink-secondary">
          <span>DIY LOCAL GGUF SWARM ZINE</span>
          <span aria-hidden="true" className="text-accent">★</span>
          <span>100% OFFLINE</span>
        </div>
      </div>
    </div>
  );
}

// Preserve legacy symbol exports so existing imports continue working seamlessly.
export const LlameroIcon = RatKingIcon;
export const KineticSlashes = PunkSlashes;
export const LlameroBrandMark = RatKingBrandMark;
