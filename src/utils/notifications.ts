export interface NotificationPrefs {
  enabled: boolean;
  sound: boolean;
  notifyOnTurnComplete: boolean;
}

const STORAGE_KEY = 'llamero-notification-prefs';

const DEFAULT_PREFS: NotificationPrefs = {
  enabled: true,
  sound: true,
  notifyOnTurnComplete: true,
};

export function loadNotificationPrefs(): NotificationPrefs {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    const parsed = JSON.parse(raw) as Partial<NotificationPrefs>;
    return {
      enabled: parsed.enabled !== false,
      sound: parsed.sound !== false,
      notifyOnTurnComplete: parsed.notifyOnTurnComplete !== false,
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function saveNotificationPrefs(patch: Partial<NotificationPrefs>): NotificationPrefs {
  const next = { ...loadNotificationPrefs(), ...patch };
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
  return next;
}

export function getBrowserNotificationPermission(): NotificationPermission | 'unsupported' | 'desktop' {
  if (typeof window === 'undefined') return 'unsupported';
  if (window.llamadDesktop?.isDesktop && window.llamadDesktop.notify) return 'desktop';
  if (!('Notification' in window)) return 'unsupported';
  return window.Notification.permission;
}

export async function requestBrowserNotificationPermission(): Promise<
  NotificationPermission | 'unsupported' | 'desktop'
> {
  if (typeof window === 'undefined') return 'unsupported';
  if (window.llamadDesktop?.isDesktop && window.llamadDesktop.notify) return 'desktop';
  if (!('Notification' in window)) return 'unsupported';
  if (window.Notification.permission === 'granted') return 'granted';
  try {
    return await window.Notification.requestPermission();
  } catch {
    return window.Notification.permission;
  }
}

export function isWindowUnfocused(): boolean {
  if (typeof document === 'undefined') return false;
  return document.visibilityState !== 'visible' || !document.hasFocus();
}

export interface AttentionNotificationOptions {
  title: string;
  body: string;
  tag?: string;
  sessionId?: string;
  tab?: string;
  urgency?: 'low' | 'normal' | 'critical';
  onlyWhenUnfocused?: boolean;
  onClick?: () => void;
}

/**
 * Dispatches a native OS notification via Electron IPC when running in the desktop app,
 * or via the standard Web Notification API when running in a browser tab.
 */
export async function sendAttentionNotification(
  opts: AttentionNotificationOptions
): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  const prefs = loadNotificationPrefs();
  if (!prefs.enabled) return false;
  if (opts.onlyWhenUnfocused && !isWindowUnfocused()) return false;

  // 1. Electron Desktop App (native OS notification, no browser permission prompt)
  if (window.llamadDesktop?.isDesktop && window.llamadDesktop.notify) {
    try {
      return await window.llamadDesktop.notify({
        title: opts.title,
        body: opts.body,
        urgency: opts.urgency || 'normal',
        silent: !prefs.sound,
        sessionId: opts.sessionId,
        tab: opts.tab || 'workspace',
      });
    } catch {
      return false;
    }
  }

  // 2. Standard Web Browser Notification API
  if (!('Notification' in window)) return false;
  if (window.Notification.permission !== 'granted') return false;

  try {
    const n = new window.Notification(opts.title, {
      body: opts.body,
      tag: opts.tag,
      silent: !prefs.sound,
      requireInteraction: opts.urgency === 'critical',
    });
    n.onclick = () => {
      try {
        window.focus();
      } catch {
        // ignore
      }
      opts.onClick?.();
      n.close();
    };
    return true;
  } catch {
    return false;
  }
}
