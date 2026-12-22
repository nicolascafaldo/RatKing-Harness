/**
 * Llamero — 100% Offline Local Desktop Shell (Electron)
 * Boots a single local Llamero daemon strictly on 127.0.0.1 (or attaches to an
 * already-running Llamero daemon on the preferred port) and renders the bundled
 * local UI inside a native desktop window with zero browser or internet reliance.
 */
import { app, BrowserWindow, dialog, ipcMain, Menu, Notification, shell } from 'electron';
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DESKTOP_TOKEN = crypto.randomBytes(32).toString('hex');

function logDesktopError(kind, err) {
  const msg = err instanceof Error ? err.stack || err.message : String(err);
  console.error(`[llamero:desktop:${kind}] ${msg}`);
  try {
    const logDir = path.join(ROOT_DIR, '.llamad');
    fs.mkdirSync(logDir, { recursive: true });
    fs.appendFileSync(path.join(logDir, 'desktop-crash.log'), `[${new Date().toISOString()}] [${kind}] ${msg}\n`);
  } catch {
    // ignore
  }
}

process.on('unhandledRejection', (reason) => logDesktopError('unhandledRejection', reason));
process.on('uncaughtException', (err) => logDesktopError('uncaughtException', err));

// Enforce a single desktop instance so double-clicking or relaunching never
// spawns duplicate Electron windows or multiple backend servers.
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
  process.exit(0);
}

let daemonProc = null;
let ownsDaemon = false;
let daemonStderr = '';
let mainWindow = null;
let activePort = null;

function resolveNodeBinary() {
  const fromEnv = process.env.LLAMERO_NODE_BIN?.trim();
  if (fromEnv && fs.existsSync(fromEnv)) {
    return { cmd: fromEnv, needsRunAsNode: false };
  }

  const which = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['node'], {
    encoding: 'utf8',
    timeout: 2000,
  });
  if (which.status === 0 && which.stdout) {
    const first = which.stdout.trim().split(/\r?\n/)[0]?.trim();
    if (first && fs.existsSync(first)) {
      return { cmd: first, needsRunAsNode: false };
    }
  }

  for (const candidate of ['/usr/bin/node', '/usr/local/bin/node', '/opt/homebrew/bin/node']) {
    if (fs.existsSync(candidate)) {
      return { cmd: candidate, needsRunAsNode: false };
    }
  }

  // Last resort: use Electron's embedded Node runtime ONLY with ELECTRON_RUN_AS_NODE=1
  return { cmd: process.execPath, needsRunAsNode: true };
}

function probeExistingLlameroDaemon(port, timeoutMs = 1200) {
  return new Promise((resolve) => {
    const req = http.get(`http://127.0.0.1:${port}/api/state`, { timeout: timeoutMs }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        if (body.length < 32768) body += chunk;
      });
      res.on('end', () => {
        if (res.statusCode !== 200) {
          resolve(false);
          return;
        }
        try {
          const parsed = JSON.parse(body);
          resolve(Boolean(parsed && typeof parsed === 'object' && parsed.config && parsed.status));
        } catch {
          resolve(false);
        }
      });
    });
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
    req.on('error', () => resolve(false));
    req.end();
  });
}

function findFreePort(preferred = 3000) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.unref();
    server.on('error', () => {
      const fallback = net.createServer();
      fallback.unref();
      fallback.listen(0, '127.0.0.1', () => {
        const addr = fallback.address();
        const port = typeof addr === 'object' && addr ? addr.port : 3030;
        fallback.close(() => resolve(port));
      });
    });
    server.listen(preferred, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr && addr.port > 0 ? addr.port : preferred;
      server.close(() => resolve(port));
    });
  });
}

function waitForDaemon(port, proc, timeoutMs = 20000) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    let settled = false;
    let pollTimer = null;

    const finish = (err) => {
      if (settled) return;
      settled = true;
      if (pollTimer) clearTimeout(pollTimer);
      proc?.off('exit', onEarlyExit);
      proc?.off('error', onSpawnError);
      if (err) reject(err);
      else resolve();
    };

    const onEarlyExit = (code, signal) => {
      const details = daemonStderr.trim();
      finish(
        new Error(
          `Llamero backend exited unexpectedly (code=${code ?? 'null'}, signal=${signal ?? 'none'}).` +
            (details ? `\n\n${details.slice(-1200)}` : '')
        )
      );
    };

    const onSpawnError = (err) => {
      finish(new Error(`Failed to spawn Llamero backend process: ${err.message}`));
    };

    proc?.once('exit', onEarlyExit);
    proc?.once('error', onSpawnError);

    const poll = () => {
      if (settled) return;
      const req = http.get(
        `http://127.0.0.1:${port}/api/state`,
        { headers: { 'X-Llamero-Desktop-Token': DESKTOP_TOKEN } },
        (res) => {
          res.resume();
          if (res.statusCode && res.statusCode < 500) {
            finish(null);
          } else if (Date.now() - started > timeoutMs) {
            finish(new Error('Llamero daemon did not become ready in time.'));
          } else {
            pollTimer = setTimeout(poll, 200);
          }
        }
      );
      req.on('error', () => {
        if (settled) return;
        if (Date.now() - started > timeoutMs) {
          const details = daemonStderr.trim();
          finish(
            new Error(
              'Timed out waiting for local Llamero daemon on 127.0.0.1.' +
                (details ? `\n\n${details.slice(-1200)}` : '')
            )
          );
        } else {
          pollTimer = setTimeout(poll, 200);
        }
      });
      req.end();
    };
    poll();
  });
}

function startLocalDaemon(port, preferredWebPort = 3000) {
  const distExists = fs.existsSync(path.join(ROOT_DIR, 'dist', 'index.html'));
  const standaloneServer = path.join(ROOT_DIR, 'server.mjs');
  const useStandalone = fs.existsSync(standaloneServer);
  const tsxBin = path.join(ROOT_DIR, 'node_modules', '.bin', 'tsx');
  const useTsx = !useStandalone && fs.existsSync(tsxBin);

  let cmd;
  let args;
  const childEnv = {
    ...process.env,
    PORT: String(port),
    LLAMAD_HOST: '127.0.0.1',
    LLAMERO_DESKTOP_MODE: '1',
    LLAMERO_DESKTOP_TOKEN: DESKTOP_TOKEN,
    LLAMERO_WEB_PORT: String(preferredWebPort),
    NODE_ENV: useStandalone || distExists ? 'production' : 'development',
    DISABLE_HMR: 'true',
  };

  if (useTsx) {
    cmd = tsxBin;
    args = [path.join(ROOT_DIR, 'server.ts')];
    delete childEnv.ELECTRON_RUN_AS_NODE;
  } else {
    const nodeBin = resolveNodeBinary();
    cmd = nodeBin.cmd;
    args = [useStandalone ? standaloneServer : path.join(ROOT_DIR, 'server.ts')];
    if (nodeBin.needsRunAsNode) {
      childEnv.ELECTRON_RUN_AS_NODE = '1';
    } else {
      delete childEnv.ELECTRON_RUN_AS_NODE;
    }
  }

  daemonStderr = '';
  ownsDaemon = true;
  daemonProc = spawn(cmd, args, {
    cwd: ROOT_DIR,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: childEnv,
  });

  daemonProc.stdout?.on('data', (chunk) => {
    process.stdout.write(`[llamero] ${chunk.toString()}`);
  });
  daemonProc.stderr?.on('data', (chunk) => {
    const text = chunk.toString();
    daemonStderr = (daemonStderr + text).slice(-4096);
    process.stderr.write(`[llamero:err] ${text}`);
  });
  daemonProc.on('exit', () => {
    daemonProc = null;
  });

  return daemonProc;
}

function stopLocalDaemon() {
  if (ownsDaemon && daemonProc && !daemonProc.killed) {
    try {
      daemonProc.kill('SIGTERM');
    } catch {
      // ignore
    }
    daemonProc = null;
  }
}

async function createDesktopWindow(port) {
  const preloadCjs = path.join(__dirname, 'preload.cjs');
  const preloadPath = fs.existsSync(preloadCjs) ? preloadCjs : path.join(__dirname, 'preload.mjs');

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1024,
    minHeight: 680,
    title: 'Llamero',
    backgroundColor: '#101215',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
    },
  });

  try {
    const avail = mainWindow.webContents.session.availableSpellCheckerLanguages || [];
    const preferred = avail.includes('en-US') ? ['en-US'] : avail.slice(0, 1);
    if (preferred.length > 0) {
      mainWindow.webContents.session.setSpellCheckerLanguages(preferred);
    }
  } catch {
    // ignore on platforms without bundled dictionaries
  }

  mainWindow.webContents.on('context-menu', (_event, params) => {
    const template = [];
    if (params.misspelledWord) {
      if (params.dictionarySuggestions && params.dictionarySuggestions.length > 0) {
        for (const suggestion of params.dictionarySuggestions.slice(0, 6)) {
          template.push({
            label: suggestion,
            click: () => mainWindow?.webContents.replaceMisspelling(suggestion),
          });
        }
      } else {
        template.push({ label: 'No spelling suggestions', enabled: false });
      }
      template.push({ type: 'separator' });
      template.push({
        label: `Add "${params.misspelledWord}" to dictionary`,
        click: () =>
          mainWindow?.webContents.session.addWordToSpellCheckerDictionary(params.misspelledWord),
      });
      template.push({ type: 'separator' });
    }

    if (params.isEditable) {
      template.push(
        { role: 'cut', enabled: params.editFlags.canCut },
        { role: 'copy', enabled: params.editFlags.canCopy },
        { role: 'paste', enabled: params.editFlags.canPaste },
        { type: 'separator' },
        { role: 'selectAll', enabled: params.editFlags.canSelectAll }
      );
    } else if (params.selectionText && params.selectionText.trim().length > 0) {
      template.push({ role: 'copy' }, { role: 'selectAll' });
    }

    if (template.length > 0) {
      Menu.buildFromTemplate(template).popup({ window: mainWindow || undefined });
    }
  });

  const localOrigin = `http://127.0.0.1:${port}`;
  mainWindow.webContents.session.webRequest.onBeforeSendHeaders(
    { urls: [`${localOrigin}/*`, `ws://127.0.0.1:${port}/*`] },
    (details, callback) => {
      details.requestHeaders['X-Llamero-Desktop-Token'] = DESKTOP_TOKEN;
      callback({ requestHeaders: details.requestHeaders });
    }
  );
  mainWindow.once('ready-to-show', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show();
      mainWindow.focus();
    }
  });
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
    console.error(`[llamero:ui] Failed to load ${validatedURL}: (${errorCode}) ${errorDescription}`);
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) {
      mainWindow.show();
    }
  });
  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    if (!targetUrl.startsWith(localOrigin)) {
      event.preventDefault();
    }
  });
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  await mainWindow.loadURL(localOrigin);
  if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) {
    mainWindow.show();
    mainWindow.focus();
  }
}

app.on('second-instance', () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  } else if (activePort) {
    void createDesktopWindow(activePort);
  }
});

ipcMain.handle('llamad:pick-directory', async (_event, defaultPath) => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Select Local Folder',
    defaultPath: typeof defaultPath === 'string' && defaultPath ? defaultPath : undefined,
    properties: ['openDirectory'],
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  return result.filePaths[0];
});

ipcMain.handle('llamad:open-path', async (_event, targetPath) => {
  if (typeof targetPath !== 'string' || !targetPath.trim()) return false;
  const resolved = path.resolve(targetPath);
  if (!fs.existsSync(resolved)) return false;
  const err = await shell.openPath(resolved);
  return err === '';
});

ipcMain.handle('llamad:open-external', async (_event, rawUrl) => {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    await shell.openExternal(parsed.toString());
    return true;
  } catch {
    return false;
  }
});

ipcMain.handle('llamad:relaunch', async () => {
  stopLocalDaemon();
  app.relaunch();
  app.exit(0);
  return true;
});

const activeNotifications = new Set();

ipcMain.handle('llamad:notify', (_event, payload) => {
  try {
    if (!Notification.isSupported()) return false;
    const title = typeof payload?.title === 'string' && payload.title.trim()
      ? payload.title.trim().slice(0, 120)
      : 'Llamero';
    const body = typeof payload?.body === 'string'
      ? payload.body.trim().slice(0, 320)
      : '';
    const urgency =
      payload?.urgency === 'critical' || payload?.urgency === 'low'
        ? payload.urgency
        : 'normal';
    const silent = Boolean(payload?.silent);
    const sessionId = typeof payload?.sessionId === 'string' ? payload.sessionId : null;
    const tab = typeof payload?.tab === 'string' ? payload.tab : 'workspace';

    const notification = new Notification({
      title,
      body,
      urgency,
      silent,
    });
    activeNotifications.add(notification);

    notification.on('click', () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.show();
        mainWindow.focus();
        mainWindow.webContents.send('llamad:notification-click', { sessionId, tab });
      }
    });
    notification.on('close', () => {
      activeNotifications.delete(notification);
    });

    notification.show();

    if (
      urgency === 'critical' &&
      mainWindow &&
      !mainWindow.isDestroyed() &&
      !mainWindow.isFocused()
    ) {
      try {
        mainWindow.flashFrame(true);
      } catch {
        // unsupported on some platforms
      }
    }
    return true;
  } catch (err) {
    logDesktopError('notify', err);
    return false;
  }
});

app.whenReady().then(async () => {
  try {
    const preferredWebPort = Number.parseInt(process.env.PORT || '3000', 10) || 3000;
    // Always bind the private desktop control plane on an ephemeral loopback port
    // protected by DESKTOP_TOKEN; the user-facing web server (default :3000) stays OFF
    // until manually started from Settings inside the desktop app.
    activePort = await findFreePort(0);
    const proc = startLocalDaemon(activePort, preferredWebPort);
    await waitForDaemon(activePort, proc);

    await createDesktopWindow(activePort);

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0 && activePort) {
        void createDesktopWindow(activePort);
      }
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[llamero:fatal] ${message}`);
    try {
      const logDir = path.join(ROOT_DIR, '.llamad');
      fs.mkdirSync(logDir, { recursive: true });
      fs.appendFileSync(
        path.join(logDir, 'desktop-crash.log'),
        `[${new Date().toISOString()}] ${message}\n`
      );
    } catch {
      // ignore log write failures
    }
    dialog.showErrorBox('Llamero Failed to Start', message);
    stopLocalDaemon();
    app.quit();
  }
});

app.on('before-quit', () => {
  stopLocalDaemon();
});

app.on('window-all-closed', () => {
  stopLocalDaemon();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
