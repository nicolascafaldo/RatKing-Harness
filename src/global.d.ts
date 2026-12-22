export interface DesktopNotificationPayload {
  title: string;
  body: string;
  urgency?: 'low' | 'normal' | 'critical';
  silent?: boolean;
  sessionId?: string;
  tab?: string;
}

export interface LlamadDesktopBridge {
  isDesktop: boolean;
  platform: string;
  pickDirectory: (defaultPath?: string) => Promise<string | null>;
  openPath?: (targetPath: string) => Promise<boolean>;
  openExternal?: (url: string) => Promise<boolean>;
  relaunchApp?: () => Promise<boolean>;
  notify?: (payload: DesktopNotificationPayload) => Promise<boolean>;
  onNotificationClick?: (
    handler: (data: { sessionId?: string | null; tab?: string }) => void
  ) => () => void;
}

declare global {
  interface Window {
    llamadDesktop?: LlamadDesktopBridge;
  }
}
