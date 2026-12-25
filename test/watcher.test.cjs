// Prüft den kompletten Weg: Datei im Ordner → Upload → _uploaded bzw. _failed.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { Watcher } = require('../watcher');

async function run(status, fileNames, body = {}) {
  const requests = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      requests.push({ url: req.url, key: req.headers['x-3mfflow-api-key'], body: Buffer.concat(chunks).toString('utf8') });
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(typeof body === 'string' ? body : JSON.stringify(body));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), '3mfflow-'));
  for (const n of fileNames) fs.writeFileSync(path.join(dir, n), 'INHALT');

  const done = [];
  let watcher;
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Zeitüberschreitung')), 20000);
    const finish = (r) => { done.push(r); clearTimeout(timer); resolve(); };
    watcher = new Watcher(
      { apiBaseUrl: `http://127.0.0.1:${server.address().port}`, apiKey: '3mfflow_test', watchFolder: dir, stabilityWaitMs: 50, maxRetries: 2, retryBackoffMs: 20 },
      { onUploadSuccess: () => finish('ok'), onUploadError: (_f, reason) => finish(reason) }
    );
    watcher.start();
  });
  await watcher.stop();
  server.closeAllConnections();
  server.close();
  return { dir, requests, result: done[0] };
}

const list = (dir, sub) => fs.readdirSync(path.join(dir, sub));

test('3MF wird hochgeladen und nach _uploaded verschoben, andere Dateien bleiben liegen', async () => {
  const { dir, requests, result } = await run(200, ['Würfel.gcode.3mf', 'notiz.txt']);
  assert.equal(result, 'ok');
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, '/api/3mf-flow/upload');
  assert.equal(requests[0].key, '3mfflow_test');
  assert.match(requests[0].body, /INHALT/);
  assert.equal(list(dir, '_uploaded').length, 1);
  assert.ok(fs.existsSync(path.join(dir, 'notiz.txt')));
  assert.ok(!fs.existsSync(path.join(dir, 'Würfel.gcode.3mf')));
});

test('Ungültiger Key: kein zweiter Versuch, Datei landet mit Hinweis in _failed', async () => {
  const { dir, requests, result } = await run(401, ['a.3mf']);
  assert.equal(result, 'invalid_key');
  assert.equal(requests.length, 1);
  assert.equal(list(dir, '_failed').length, 2);
});

test('Serverfehler: wird wiederholt, danach _failed', async () => {
  const { dir, requests, result } = await run(500, ['a.3mf']);
  assert.equal(result, 'network');
  assert.equal(requests.length, 2);
  assert.equal(list(dir, '_failed').length, 2);
});

const errorText = (dir) => fs.readFileSync(path.join(dir, '_failed', list(dir, '_failed').find((f) => f.endsWith('.error.txt'))), 'utf8');

test('Tarif ohne 3MF-Import: eigener Hinweis statt „API-Key ungültig“, kein zweiter Versuch', async () => {
  const { dir, requests, result } = await run(403, ['a.3mf'], { error: '3MF-Import ist in deinem Tarif (Free) nicht enthalten.', code: 'PLAN_LIMIT', feature: 'import_3mf' });
  assert.equal(result, 'plan');
  assert.equal(requests.length, 1);
  assert.match(errorText(dir), /Tarif nicht enthalten/);
});

test('Key ohne Upload-Recht (z. B. von VaultFlow): eigener Hinweis', async () => {
  const { result } = await run(403, ['a.3mf'], { error: 'insufficient_scope', scope: 'queue:write' });
  assert.equal(result, 'forbidden');
});

test('Datei zu groß (HTML-Antwort vom Webserver): kein zweiter Versuch', async () => {
  const { dir, requests, result } = await run(413, ['a.3mf'], '<html>413</html>');
  assert.equal(result, 'rejected');
  assert.equal(requests.length, 1);
  assert.match(errorText(dir), /zu groß/);
});
