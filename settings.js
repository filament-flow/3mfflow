// settings.js (läuft im Renderer-Prozess, nur über window.api mit main.js verbunden)

const els = {
  status: document.getElementById('status'),
  apiBaseUrl: document.getElementById('apiBaseUrl'),
  apiKey: document.getElementById('apiKey'),
  toggleKey: document.getElementById('toggleKey'),
  watchFolder: document.getElementById('watchFolder'),
  chooseFolder: document.getElementById('chooseFolder'),
  autoStart: document.getElementById('autoStart'),
  startMode: document.getElementById('startMode'),
  form: document.getElementById('settings-form'),
  saveBtn: document.getElementById('saveBtn'),
  saveFeedback: document.getElementById('saveFeedback'),
  openLog: document.getElementById('openLog')
};

function renderStatus(status) {
  els.status.textContent = status.running ? `✅ Läuft – ${status.message}` : `⚠️ ${status.message}`;
  els.status.className = 'status ' + (status.running ? 'status-ok' : 'status-warn');
}

async function init() {
  const cfg = await window.api.getConfig();
  els.apiBaseUrl.value = cfg.apiBaseUrl || 'https://filament-flow.com';
  els.apiKey.value = cfg.apiKey || '';
  els.watchFolder.value = cfg.watchFolder || '';
  els.autoStart.checked = cfg.autoStart !== false;
  els.startMode.value = cfg.startMode;
  els.startMode.disabled = !els.autoStart.checked;

  document.getElementById('version').textContent = `v${await window.api.getVersion()}`;

  const status = await window.api.getStatus();
  renderStatus(status);
}

els.toggleKey.addEventListener('click', () => {
  const isPassword = els.apiKey.type === 'password';
  els.apiKey.type = isPassword ? 'text' : 'password';
  els.toggleKey.textContent = isPassword ? 'Verbergen' : 'Anzeigen';
});

els.chooseFolder.addEventListener('click', async () => {
  const folder = await window.api.chooseFolder();
  if (folder) els.watchFolder.value = folder;
});

els.autoStart.addEventListener('change', () => { els.startMode.disabled = !els.autoStart.checked; });

els.openLog.addEventListener('click', () => window.api.openLog());

els.form.addEventListener('submit', async (e) => {
  e.preventDefault();
  els.saveBtn.disabled = true;
  els.saveFeedback.textContent = 'Speichere…';
  els.saveFeedback.style.color = '#a1a1aa';

  try {
    await window.api.saveConfig({
      apiBaseUrl: els.apiBaseUrl.value.trim().replace(/\/+$/, ''),
      apiKey: els.apiKey.value.trim(),
      watchFolder: els.watchFolder.value.trim(),
      autoStart: els.autoStart.checked,
      startMode: els.startMode.value
    });
    els.saveFeedback.style.color = '#4ade80';
    els.saveFeedback.textContent = 'Gespeichert.';
    setTimeout(() => { els.saveFeedback.textContent = ''; }, 3000);
  } catch (err) {
    els.saveFeedback.style.color = '#f87171';
    els.saveFeedback.textContent = 'Fehler beim Speichern: ' + err.message;
  } finally {
    els.saveBtn.disabled = false;
  }
});

window.api.onStatusUpdate(renderStatus);

init();
