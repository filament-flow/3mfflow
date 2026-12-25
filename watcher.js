// watcher.js
// Kapselt die komplette Ordner-Watch- und Upload-Logik. Wird von main.js
// gestartet/gestoppt, sobald sich die Konfiguration ändert.

const fs = require('fs');
const path = require('path');
const chokidar = require('chokidar');

function ensureSubfolders(watchFolder) {
  const uploadedDir = path.join(watchFolder, '_uploaded');
  const failedDir = path.join(watchFolder, '_failed');
  fs.mkdirSync(uploadedDir, { recursive: true });
  fs.mkdirSync(failedDir, { recursive: true });
  return { uploadedDir, failedDir };
}

async function waitUntilStable(filePath, waitMs) {
  let lastSize = -1;
  for (let i = 0; i < 10; i++) {
    let stat;
    try {
      stat = fs.statSync(filePath);
    } catch (_) {
      return false;
    }
    if (stat.size === lastSize && stat.size > 0) return true;
    lastSize = stat.size;
    await new Promise((r) => setTimeout(r, waitMs));
  }
  return true;
}

// Antworten, bei denen ein neuer Versuch nichts bringt → Grund + verständlicher Text.
// null = vorübergehend (Netzwerk, Server), wird wiederholt.
function permanentError(status, bodyText) {
  let body = {};
  try { body = JSON.parse(bodyText) || {}; } catch (_) { /* z. B. HTML-Seite vom Webserver */ }
  const serverText = typeof body.error === 'string' ? body.error : '';

  if (status === 401) {
    return { reason: 'invalid_key', message: 'API-Key ungültig oder widerrufen. Bitte in Filament Flow einen neuen Key erzeugen und eintragen.' };
  }
  if (status === 403) {
    if (body.code === 'PLAN_LIMIT' || body.error === 'plan_required') {
      return { reason: 'plan', message: 'Der 3MF-Import ist in deinem Filament-Flow-Tarif nicht enthalten (Pro-Funktion). Der API-Key ist in Ordnung.' };
    }
    return { reason: 'forbidden', message: 'Dieser API-Key darf keine 3MF-Dateien hochladen. Bitte in Filament Flow einen Key für 3MF Flow erzeugen.' };
  }
  if (status === 413) return { reason: 'rejected', message: serverText || 'Die Datei ist zu groß für den Upload.' };
  if (status === 415) return { reason: 'rejected', message: serverText || 'Die Datei ist keine gültige 3MF-Datei.' };
  return null;
}

async function uploadFile(filePath, cfg, log) {
  const fileName = path.basename(filePath);
  const buffer = fs.readFileSync(filePath);
  const maxRetries = cfg.maxRetries || 5;
  const retryBackoffMs = cfg.retryBackoffMs || 5000;

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      const form = new FormData();
      form.append('file', new Blob([buffer]), fileName);

      const res = await fetch(`${cfg.apiBaseUrl}/api/3mf-flow/upload`, {
        method: 'POST',
        headers: { 'x-3mfflow-api-key': cfg.apiKey },
        body: form
      });

      if (!res.ok) {
        const body = await res.text().catch(() => '');
        const permanent = permanentError(res.status, body);
        if (permanent) {
          log('error', `Upload abgelehnt (${res.status}): ${permanent.message}`);
          return { ok: false, ...permanent };
        }
        throw new Error(`HTTP ${res.status}: ${body}`);
      }
      log('info', `Hochgeladen: ${fileName}`);
      return { ok: true };
    } catch (err) {
      log('warn', `Upload-Versuch ${attempt}/${maxRetries} für ${fileName} fehlgeschlagen: ${err.message}`);
      if (attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, retryBackoffMs * attempt));
      }
    }
  }
  return { ok: false, reason: 'network', message: 'Filament Flow war wiederholt nicht erreichbar.' };
}

class Watcher {
  constructor(config, handlers) {
    this.config = config;
    this.handlers = handlers || {};
    this.processing = new Set();
    this.chokidarWatcher = null;
  }

  log(level, message) {
    if (this.handlers.onLog) this.handlers.onLog(level, message);
  }

  async handleNewFile(filePath, dirs) {
    if (this.processing.has(filePath)) return;
    this.processing.add(filePath);
    try {
      const fileName = path.basename(filePath);
      this.log('info', `Neue 3MF-Datei erkannt: ${fileName}`);

      const stable = await waitUntilStable(filePath, this.config.stabilityWaitMs || 2000);
      if (!stable || !fs.existsSync(filePath)) {
        this.log('warn', `${fileName} verschwand vor Upload, übersprungen.`);
        return;
      }

      const result = await uploadFile(filePath, this.config, this.log.bind(this));
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-');

      if (result.ok) {
        const target = path.join(dirs.uploadedDir, `${timestamp}_${fileName}`);
        fs.renameSync(filePath, target);
        if (this.handlers.onUploadSuccess) this.handlers.onUploadSuccess(fileName);
      } else {
        const target = path.join(dirs.failedDir, `${timestamp}_${fileName}`);
        fs.renameSync(filePath, target);
        fs.writeFileSync(`${target}.error.txt`,
          `Upload fehlgeschlagen am ${new Date().toISOString()}.\n` +
          `Ursache: ${result.message}\n`);
        this.log('error', `${fileName} konnte nicht hochgeladen werden, nach _failed verschoben.`);
        if (this.handlers.onUploadError) this.handlers.onUploadError(fileName, result.reason, result.message);
      }
    } catch (err) {
      this.log('error', `Unerwarteter Fehler bei ${filePath}: ${err.stack || err.message}`);
    } finally {
      this.processing.delete(filePath);
    }
  }

  start() {
    if (!fs.existsSync(this.config.watchFolder)) {
      throw new Error(`Überwachter Ordner existiert nicht: ${this.config.watchFolder}`);
    }
    const dirs = ensureSubfolders(this.config.watchFolder);

    this.chokidarWatcher = chokidar.watch(this.config.watchFolder, {
      ignored: [`${dirs.uploadedDir}/**`, `${dirs.failedDir}/**`],
      ignoreInitial: false,
      depth: 0,
      awaitWriteFinish: { stabilityThreshold: 1000, pollInterval: 200 }
    });

    this.chokidarWatcher.on('add', (filePath) => {
      if (filePath.toLowerCase().endsWith('.3mf')) {
        this.handleNewFile(filePath, dirs);
      }
    });
    this.chokidarWatcher.on('error', (err) => {
      this.log('error', `Watcher-Fehler: ${err.message}`);
    });

    this.log('info', `3MF Flow gestartet, überwache: ${this.config.watchFolder}`);
  }

  async stop() {
    if (this.chokidarWatcher) {
      await this.chokidarWatcher.close();
      this.chokidarWatcher = null;
      this.log('info', '3MF Flow gestoppt.');
    }
  }
}

module.exports = { Watcher };
