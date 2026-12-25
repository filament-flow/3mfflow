// main.js
const { app, BrowserWindow, Tray, Menu, ipcMain, dialog, shell, Notification, safeStorage } = require('electron');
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

// Der API-Key steht verschlüsselt als apiKeyEnc in der config.json (Windows-Datenschutz,
// nur mit demselben Windows-Benutzer auf diesem PC lesbar). Im Programm heißt er weiter apiKey.
function loadConfig() {
  if (!fs.existsSync(CONFIG_PATH)) return { ...DEFAULT_CONFIG };
  let stored;
  try {
    stored = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  } catch (_) {
    return { ...DEFAULT_CONFIG };
  }
  const { apiKeyEnc, ...rest } = stored;
  const cfg = { ...DEFAULT_CONFIG, ...rest };
  if (apiKeyEnc) {
    try {
      cfg.apiKey = safeStorage.decryptString(Buffer.from(apiKeyEnc, 'base64'));
    } catch (_) {
      cfg.apiKey = ''; // z. B. config.json von einem anderen PC → Key neu eintragen
    }
  } else if (cfg.apiKey && safeStorage.isEncryptionAvailable()) {
    // Übernahme aus Version 1.0.0 und älter: Klartext-Key einmalig verschlüsseln
    try { saveConfig(cfg); } catch (_) { /* beim nächsten Speichern erneut */ }
  }
  return cfg;
}

function saveConfig(cfg) {
  const { apiKey, ...stored } = cfg;
  if (apiKey && safeStorage.isEncryptionAvailable()) {
    stored.apiKeyEnc = safeStorage.encryptString(apiKey).toString('base64');
  } else {
    stored.apiKey = apiKey || '';
  }
  // Erst vollständig schreiben, dann ersetzen, damit nie eine halbe Datei übrig bleibt
  const tmp = `${CONFIG_PATH}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(stored, null, 2));
  fs.renameSync(tmp, CONFIG_PATH);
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
    onUploadError: (fileName, reason, message) => {
      // Betrifft jede weitere Datei → bis zum nächsten erfolgreichen Upload anzeigen
      if (['invalid_key', 'plan', 'forbidden'].includes(reason)) setStatus(false, message);
      const title = reason === 'plan' ? '3MF Flow – Tarif ohne 3MF-Import' : '3MF Flow – Fehler';
      notify(title, `${fileName} wurde nicht hochgeladen. ${message}`);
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

ipcMain.handle('get-version', () => app.getVersion());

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
