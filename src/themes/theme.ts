export type ThemeId =
  | 'anarchy-zine'
  | 'toxic-pit'
  | 'xerox-flyer';

export interface ThemeOption {
  id: ThemeId;
  name: string;
  tagline: string;
  mode: 'light' | 'dark';
  swatches: string[];
}

export const THEMES: ThemeOption[] = [
  {
    id: 'anarchy-zine',
    name: 'Anarchy Zine',
    tagline: 'Inverted photocopier negative — heavy toner black, bleached bone, sharpie crimson, wheatpaste yellow.',
    mode: 'dark',
    swatches: ['#0A0A0B', '#FF1744', '#F4EFE6', '#F5E614'],
  },
  {
    id: 'xerox-flyer',
    name: 'Xerox Flyer',
    tagline: 'Raw Kinko’s newsprint zine — aged paper, brutalist black photocopy ink, and riot red.',
    mode: 'light',
    swatches: ['#ECE5D5', '#D6002A', '#0D0D0D', '#E85D04'],
  },
  {
    id: 'toxic-pit',
    name: 'Toxic Pit',
    tagline: 'Basement club wheatpaste — oil-slick black, fluorescent slime highlighter, and riot magenta.',
    mode: 'dark',
    swatches: ['#080B09', '#B4FF00', '#F0F4EC', '#FF1E8E'],
  },
];

const STORAGE_KEY = 'ratking_theme_id';
const LEGACY_STORAGE_KEY = 'llamero_theme_id';

const LEGACY_THEME_MAP: Record<string, ThemeId> = {
  'free-intelligence': 'anarchy-zine',
  'cluster-amber': 'anarchy-zine',
  'bedrock': 'anarchy-zine',
  'tokyo-night': 'anarchy-zine',
  'nord-frost': 'anarchy-zine',
  'opencode-dark': 'anarchy-zine',
  'carbon-amber': 'anarchy-zine',
  'antigravity-obsidian': 'anarchy-zine',
  'obsidian-dark': 'anarchy-zine',
  'catppuccin-mocha': 'anarchy-zine',
  'catawampus': 'anarchy-zine',
  'emerald-terminal': 'toxic-pit',
  'acidwave-69': 'toxic-pit',
  'synthwave-84': 'toxic-pit',
  'gruvbox-dark': 'toxic-pit',
  'local-light': 'xerox-flyer',
  'llamad-light': 'xerox-flyer',
  'llamero-light': 'xerox-flyer',
  'solarized-paper': 'xerox-flyer',
  'grand-prix': 'xerox-flyer',
};

export function loadSavedTheme(): ThemeId {
  try {
    const raw =
      localStorage.getItem(STORAGE_KEY) || localStorage.getItem(LEGACY_STORAGE_KEY);
    if (raw) {
      const normalized = (LEGACY_THEME_MAP[raw] || raw) as ThemeId;
      if (THEMES.some((t) => t.id === normalized)) return normalized;
    }
  } catch {
    // ignore
  }
  return 'anarchy-zine';
}

export function applyTheme(id: ThemeId): void {
  const normalized = (LEGACY_THEME_MAP[id] || id) as ThemeId;
  const theme =
    THEMES.find((t) => t.id === normalized) ||
    THEMES.find((t) => t.id === 'anarchy-zine') ||
    THEMES[0];
  const root = document.documentElement;
  root.setAttribute('data-theme', theme.id);
  if (theme.mode === 'dark') {
    root.classList.add('dark');
  } else {
    root.classList.remove('dark');
  }
  try {
    localStorage.setItem(STORAGE_KEY, theme.id);
  } catch {
    // ignore
  }
}
