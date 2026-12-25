// main.js
const { app, BrowserWindow, Tray, Menu, ipcMain, dialog, shell, Notification } = require('electron');
const path = require('path');
const fs = require('fs');
const { Watcher } = require('./watcher');

function handleFatal(err) {
  const message = (err && err.stack) ? err.stack : String(err);
  console.error('FATAL:', message);
  try {
    const userDataDir = app.getPath('userData');
    fs.mkdirSync(userDataDir, { recursive: true });
    fs.appendFileSync(path.join(userDataDir, '3mfflow.log'),
      `[${new Date().toISOString()}] [FATAL] ${message}\n`);
  } catch (_) {
    // selbst das Loggen kann fehlschlagen, dann zumindest den Dialog noch zeigen
  }
  try {
    dialog.showErrorBox('3MF Flow – Unerwarteter Fehler', message.slice(0, 1800));
  } catch (_) {
    // falls Electron selbst noch nicht bereit ist, bleibt nur die Konsole
  }
  app.exit(1);
}

process.on('uncaughtException', handleFatal);
process.on('unhandledRejection', handleFatal);

const isSingleInstance = app.requestSingleInstanceLock();
if (!isSingleInstance) {
  app.quit();
  process.exit(0);
}

const CONFIG_PATH = path.join(app.getPath('userData'), 'config.json');
const LOG_PATH = path.join(app.getPath('userData'), '3mfflow.log');

const DEFAULT_CONFIG = {
  apiBaseUrl: 'https://filament-flow.com',
  apiKey: '',
  watchFolder: '',
  autoStart: true,
  stabilityWaitMs: 2000,
  maxRetries: 5,
  retryBackoffMs: 5000
};

let tray = null;
let settingsWindow = null;
let currentWatcher = null;
let lastStatus = { running: false, message: 'Noch nicht konfiguriert', lastUpload: null };

function loadConfig() {
  if (fs.existsSync(CONFIG_PATH)) {
    try {
      return { ...DEFAULT_CONFIG, ...JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')) };
    } catch (_) {
      return { ...DEFAULT_CONFIG };
    }
  }
  return { ...DEFAULT_CONFIG };
}

function saveConfig(cfg) {
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2));
}

function appendLog(level, message) {
  const line = `[${new Date().toISOString()}] [${level.toUpperCase()}] ${message}`;
  console.log(line);
  try {
    fs.appendFileSync(LOG_PATH, line + '\n');
  } catch (_) {}
}

function isConfigComplete(cfg) {
  return !!(cfg.apiBaseUrl && cfg.apiKey && cfg.watchFolder);
}

function updateTrayMenu() {
  if (!tray) return;
  const statusLabel = lastStatus.running
    ? `✅ Läuft – ${lastStatus.message}`
    : `⚠️ ${lastStatus.message}`;
  const menu = Menu.buildFromTemplate([
    { label: statusLabel, enabled: false },
    { type: 'separator' },
    { label: 'Einstellungen öffnen…', click: openSettingsWindow },
    { label: 'Überwachten Ordner öffnen', click: openWatchedFolder, enabled: !!loadConfig().watchFolder },
    { label: 'Log-Datei öffnen', click: () => shell.openPath(LOG_PATH) },
    { type: 'separator' },
    { label: 'Beenden', click: () => { app.isQuiting = true; app.quit(); } }
  ]);
  tray.setContextMenu(menu);
  tray.setToolTip(`3MF Flow – ${statusLabel}`);
}

function setStatus(running, message) {
  lastStatus = { ...lastStatus, running, message };
  updateTrayMenu();
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.webContents.send('status-update', lastStatus);
  }
}

function notify(title, body) {
  if (Notification.isSupported()) {
    new Notification({ title, body, icon: path.join(__dirname, 'assets', 'icon_512.png') }).show();
  }
}

async function restartWatcher() {
  const cfg = loadConfig();
  if (currentWatcher) {
    await currentWatcher.stop();
    currentWatcher = null;
  }
  if (!isConfigComplete(cfg)) {
    setStatus(false, 'Noch nicht konfiguriert');
    return;
  }
  currentWatcher = new Watcher(cfg, {
    onLog: appendLog,
    onUploadSuccess: (fileName) => {
      lastStatus.lastUpload = { fileName, at: new Date().toISOString() };
      setStatus(true, `Überwacht: ${cfg.watchFolder}`);
      notify('3MF Flow', `Hochgeladen: ${fileName}`);
    },
    onUploadError: (fileName, reason) => {
      notify('3MF Flow – Fehler', `${fileName} konnte nicht hochgeladen werden (${reason === 'invalid_key' ? 'API-Key ungültig' : 'Netzwerkfehler'})`);
    }
  });
  try {
    currentWatcher.start();
    setStatus(true, `Überwacht: ${cfg.watchFolder}`);
  } catch (err) {
    setStatus(false, err.message);
    appendLog('error', err.message);
  }
}

function openSettingsWindow() {
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.show();
    settingsWindow.focus();
    return;
  }
  settingsWindow = new BrowserWindow({
    width: 480,
    height: 620,
    resizable: false,
    title: '3MF Flow – Einstellungen',
    icon: path.join(__dirname, 'assets', 'icon.ico'),
    backgroundColor: '#09090b',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  settingsWindow.setMenuBarVisibility(false);
  settingsWindow.loadFile('settings.html');
  settingsWindow.on('close', (e) => {
    if (!app.isQuiting) {
      e.preventDefault();
      settingsWindow.hide();
    }
  });
}

function openWatchedFolder() {
  const cfg = loadConfig();
  if (cfg.watchFolder && fs.existsSync(cfg.watchFolder)) {
    shell.openPath(cfg.watchFolder);
  }
}

// ---------------- IPC Handlers (vom Settings-Fenster aus) ----------------

ipcMain.handle('get-config', () => loadConfig());

ipcMain.handle('save-config', async (event, newConfig) => {
  const merged = { ...loadConfig(), ...newConfig };
  saveConfig(merged);
  app.setLoginItemSettings({ openAtLogin: !!merged.autoStart });
  await restartWatcher();
  return loadConfig();
});

ipcMain.handle('choose-folder', async () => {
  const result = await dialog.showOpenDialog(settingsWindow, {
    properties: ['openDirectory', 'createDirectory']
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  return result.filePaths[0];
});

ipcMain.handle('get-status', () => lastStatus);

ipcMain.handle('open-log', () => shell.openPath(LOG_PATH));

// ---------------- App Lifecycle ----------------

app.on('second-instance', () => {
  openSettingsWindow();
});

app.whenReady().then(() => {
  app.dock && app.dock.hide && app.dock.hide(); // macOS: kein Dock-Icon, reine Tray-App (no-op auf Windows)

  tray = new Tray(path.join(__dirname, 'assets', 'tray-icon.png'));
  updateTrayMenu();
  tray.on('click', openSettingsWindow);

  const cfg = loadConfig();
  if (cfg.autoStart) {
    app.setLoginItemSettings({ openAtLogin: true });
  }

  if (!isConfigComplete(cfg)) {
    openSettingsWindow();
  } else {
    restartWatcher();
  }
});

app.on('before-quit', () => {
  app.isQuiting = true;
});

app.on('window-all-closed', (e) => {
  // Tray-App: am Leben bleiben, auch wenn das Settings-Fenster geschlossen wird
  e.preventDefault?.();
});
