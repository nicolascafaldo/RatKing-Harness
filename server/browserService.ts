import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface BrowserOption {
  id: string;
  name: string;
  isDefault: boolean;
  /** Internal executable path/command (never exposed as arbitrary user input). */
  executable?: string;
}

export interface BrowserEnvironmentInfo {
  platform: NodeJS.Platform;
  defaultBrowserName: string;
  defaultHandlerRaw: string | null;
  canLaunchHostBrowser: boolean;
  browsers: Array<{
    id: string;
    name: string;
    isDefault: boolean;
  }>;
}

interface ResolvedBrowserCandidate {
  id: string;
  name: string;
  executable: string;
  argsPrefix?: string[];
}

const LINUX_DESKTOP_NAME_MAP: Array<[RegExp, string]> = [
  [/zen/i, 'Zen Browser'],
  [/librewolf/i, 'LibreWolf'],
  [/waterfox/i, 'Waterfox'],
  [/floorp/i, 'Floorp'],
  [/firefox/i, 'Firefox'],
  [/brave/i, 'Brave'],
  [/vivaldi/i, 'Vivaldi'],
  [/edge/i, 'Microsoft Edge'],
  [/opera/i, 'Opera'],
  [/google-chrome|chrome/i, 'Google Chrome'],
  [/chromium/i, 'Chromium'],
  [/epiphany|gnome\.web/i, 'GNOME Web'],
  [/qutebrowser/i, 'qutebrowser'],
  [/falkon/i, 'Falkon'],
];

const LINUX_KNOWN_BINARIES: Array<{ id: string; name: string; binaries: string[] }> = [
  { id: 'firefox', name: 'Firefox', binaries: ['firefox'] },
  { id: 'zen', name: 'Zen Browser', binaries: ['zen-browser', 'zen'] },
  { id: 'brave', name: 'Brave', binaries: ['brave-browser', 'brave'] },
  { id: 'chrome', name: 'Google Chrome', binaries: ['google-chrome', 'google-chrome-stable'] },
  { id: 'chromium', name: 'Chromium', binaries: ['chromium', 'chromium-browser'] },
  { id: 'vivaldi', name: 'Vivaldi', binaries: ['vivaldi', 'vivaldi-stable'] },
  { id: 'edge', name: 'Microsoft Edge', binaries: ['microsoft-edge', 'microsoft-edge-stable'] },
  { id: 'librewolf', name: 'LibreWolf', binaries: ['librewolf'] },
  { id: 'epiphany', name: 'GNOME Web', binaries: ['epiphany'] },
];

const MACOS_KNOWN_APPS: Array<{ id: string; name: string; appName: string; bundlePattern: RegExp }> = [
  { id: 'safari', name: 'Safari', appName: 'Safari', bundlePattern: /safari/i },
  { id: 'chrome', name: 'Google Chrome', appName: 'Google Chrome', bundlePattern: /chrome/i },
  { id: 'firefox', name: 'Firefox', appName: 'Firefox', bundlePattern: /firefox/i },
  { id: 'arc', name: 'Arc', appName: 'Arc', bundlePattern: /arc|thebrowser/i },
  { id: 'brave', name: 'Brave', appName: 'Brave Browser', bundlePattern: /brave/i },
  { id: 'zen', name: 'Zen Browser', appName: 'Zen Browser', bundlePattern: /zen/i },
  { id: 'edge', name: 'Microsoft Edge', appName: 'Microsoft Edge', bundlePattern: /edgemac|edge/i },
  { id: 'vivaldi', name: 'Vivaldi', appName: 'Vivaldi', bundlePattern: /vivaldi/i },
];

const WINDOWS_PROGID_MAP: Array<[RegExp, string]> = [
  [/chrome/i, 'Google Chrome'],
  [/firefox/i, 'Firefox'],
  [/msedge|edge/i, 'Microsoft Edge'],
  [/brave/i, 'Brave'],
  [/vivaldi/i, 'Vivaldi'],
  [/opera/i, 'Opera'],
  [/zen/i, 'Zen Browser'],
];

function safeExecFileText(cmd: string, args: string[], timeoutMs = 1500): string | null {
  try {
    const out = execFileSync(cmd, args, {
      encoding: 'utf8',
      timeout: timeoutMs,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const trimmed = out.trim();
    return trimmed || null;
  } catch {
    return null;
  }
}

function findBinaryOnPath(binary: string): string | null {
  if (!/^[a-z0-9._-]+$/i.test(binary)) return null;
  const locator = process.platform === 'win32' ? 'where' : 'which';
  const out = safeExecFileText(locator, [binary], 1000);
  if (!out) return null;
  const firstLine = out.split(/\r?\n/)[0]?.trim();
  return firstLine || null;
}

function formatLinuxDesktopName(rawDesktop: string): string {
  for (const [pattern, label] of LINUX_DESKTOP_NAME_MAP) {
    if (pattern.test(rawDesktop)) return label;
  }
  const cleaned = rawDesktop
    .replace(/\.desktop$/i, '')
    .split('.')
    .pop()
    ?.replace(/[-_]+/g, ' ')
    .trim();
  if (!cleaned) return 'System Default Browser';
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

function detectLinuxDefault(): { name: string; raw: string | null } {
  const fromSettings = safeExecFileText('xdg-settings', ['get', 'default-web-browser']);
  if (fromSettings) {
    return { name: formatLinuxDesktopName(fromSettings), raw: fromSettings };
  }
  const fromMime = safeExecFileText('xdg-mime', ['query', 'default', 'x-scheme-handler/https']);
  if (fromMime) {
    return { name: formatLinuxDesktopName(fromMime), raw: fromMime };
  }
  if (process.env.BROWSER) {
    const base = path.basename(process.env.BROWSER.split(':')[0] || '').trim();
    if (base) {
      return { name: formatLinuxDesktopName(base), raw: base };
    }
  }
  return { name: 'System Default Browser', raw: null };
}

function detectMacDefault(): { name: string; raw: string | null } {
  const plistPath = path.join(
    os.homedir(),
    'Library',
    'Preferences',
    'com.apple.LaunchServices',
    'com.apple.launchservices.secure.plist'
  );
  const out = safeExecFileText('plutil', ['-convert', 'json', '-o', '-', plistPath], 1500);
  if (out) {
    try {
      const parsed = JSON.parse(out) as {
        LSHandlers?: Array<{ LSHandlerURLScheme?: string; LSHandlerRoleAll?: string }>;
      };
      const httpsHandler = parsed.LSHandlers?.find(
        (h) => h.LSHandlerURLScheme === 'https' && typeof h.LSHandlerRoleAll === 'string'
      );
      const bundleId = httpsHandler?.LSHandlerRoleAll || null;
      if (bundleId) {
        const match = MACOS_KNOWN_APPS.find((a) => a.bundlePattern.test(bundleId));
        return { name: match ? match.name : bundleId, raw: bundleId };
      }
    } catch {
      // ignore parse failure
    }
  }
  return { name: 'Safari', raw: null };
}

function detectWindowsDefault(): { name: string; raw: string | null } {
  const out = safeExecFileText(
    'reg',
    [
      'query',
      'HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https\\UserChoice',
      '/v',
      'ProgId',
    ],
    1500
  );
  if (out) {
    const match = out.match(/ProgId\s+REG_SZ\s+(\S+)/i);
    const progId = match?.[1] || null;
    if (progId) {
      for (const [pattern, label] of WINDOWS_PROGID_MAP) {
        if (pattern.test(progId)) return { name: label, raw: progId };
      }
      return { name: progId, raw: progId };
    }
  }
  return { name: 'System Default Browser', raw: null };
}

function listInstalledBrowserCandidates(): ResolvedBrowserCandidate[] {
  const candidates: ResolvedBrowserCandidate[] = [];
  if (process.platform === 'linux') {
    for (const item of LINUX_KNOWN_BINARIES) {
      for (const bin of item.binaries) {
        const resolved = findBinaryOnPath(bin);
        if (resolved) {
          candidates.push({ id: item.id, name: item.name, executable: resolved });
          break;
        }
      }
    }
  } else if (process.platform === 'darwin') {
    for (const item of MACOS_KNOWN_APPS) {
      const appPath = `/Applications/${item.appName}.app`;
      const sysAppPath = `/System/Applications/${item.appName}.app`;
      if (fs.existsSync(appPath) || fs.existsSync(sysAppPath)) {
        candidates.push({
          id: item.id,
          name: item.name,
          executable: 'open',
          argsPrefix: ['-a', item.appName],
        });
      }
    }
  }
  return candidates;
}

export function validateExternalHttpUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048 || /[\r\n\t\0]/.test(trimmed)) {
    throw new Error('Enter a valid http:// or https:// URL.');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('URL could not be parsed. Include http:// or https://.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http:// and https:// URLs are allowed.');
  }
  return parsed.toString();
}

function canLaunchOnHost(): boolean {
  if (process.platform === 'darwin' || process.platform === 'win32') return true;
  const hasGui = Boolean(process.env.DISPLAY || process.env.WAYLAND_DISPLAY);
  if (!hasGui) return false;
  return Boolean(findBinaryOnPath('xdg-open'));
}

export function getBrowserEnvironmentInfo(): BrowserEnvironmentInfo {
  const detected =
    process.platform === 'linux'
      ? detectLinuxDefault()
      : process.platform === 'darwin'
        ? detectMacDefault()
        : process.platform === 'win32'
          ? detectWindowsDefault()
          : { name: 'System Default Browser', raw: null };

  const installed = listInstalledBrowserCandidates();
  const browsers: BrowserEnvironmentInfo['browsers'] = [
    {
      id: 'system-default',
      name:
        detected.name === 'System Default Browser'
          ? 'System Default Browser'
          : `${detected.name} (Default)`,
      isDefault: true,
    },
    ...installed.map((b) => ({
      id: b.id,
      name: b.name,
      isDefault: false,
    })),
  ];

  return {
    platform: process.platform,
    defaultBrowserName: detected.name,
    defaultHandlerRaw: detected.raw,
    canLaunchHostBrowser: canLaunchOnHost(),
    browsers,
  };
}

export function launchUrlInBrowser(
  rawUrl: string,
  browserId = 'system-default'
): { launched: boolean; url: string; browserName: string; fallbackToClientLink: boolean } {
  const safeUrl = validateExternalHttpUrl(rawUrl);
  const info = getBrowserEnvironmentInfo();

  if (!info.canLaunchHostBrowser) {
    return {
      launched: false,
      url: safeUrl,
      browserName: info.defaultBrowserName,
      fallbackToClientLink: true,
    };
  }

  // Strictly match browserId against the allowlisted installed browser set; default to OS default browser.
  if (browserId && browserId !== 'system-default') {
    const installed = listInstalledBrowserCandidates();
    const chosen = installed.find((b) => b.id === browserId);
    if (chosen) {
      const child = spawn(chosen.executable, [...(chosen.argsPrefix || []), safeUrl], {
        detached: true,
        stdio: 'ignore',
        shell: false,
      });
      child.unref();
      return {
        launched: true,
        url: safeUrl,
        browserName: chosen.name,
        fallbackToClientLink: false,
      };
    }
  }

  // Default path: open with the user's OS default browser without invoking a shell.
  if (process.platform === 'darwin') {
    const child = spawn('open', [safeUrl], { detached: true, stdio: 'ignore', shell: false });
    child.unref();
  } else if (process.platform === 'win32') {
    const child = spawn('rundll32', ['url.dll,FileProtocolHandler', safeUrl], {
      detached: true,
      stdio: 'ignore',
      shell: false,
    });
    child.unref();
  } else {
    const child = spawn('xdg-open', [safeUrl], { detached: true, stdio: 'ignore', shell: false });
    child.unref();
  }

  return {
    launched: true,
    url: safeUrl,
    browserName: info.defaultBrowserName,
    fallbackToClientLink: false,
  };
}
