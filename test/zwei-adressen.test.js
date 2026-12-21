'use strict';

// rookhub.org ist die Hauptadresse (v1.91.0), die alte Adresse führt auf dieselbe Instanz. Bestehende Verbindungen und
// Gastprofile auf der alten Adresse bleiben gültig, und fällt eine der beiden aus, geht die Anfrage an die andere — nie an
// ein drittes Ziel. Getestet wird der ausgelieferte Worker in einer vm.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Rookhub = require('../extension/lib/rookhub-client.js');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'extension', 'background.js'), 'utf8');
const NEU = 'https://rookhub.org';
const ALT = 'https://rookhub.oberschmid.homes';
const JWT = 'eyJhbGciOiJIUzI1NiJ9.' + Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url') + '.sig';

function ladeWorker(storage, { tot = [], stumm = [], abriss = [], tabs = [], status = 200 } = {}) {
  const fetches = [], listeners = [], geoeffnet = [];
  const nop = { addListener() {} };
  const chrome = {
    runtime: { id: 'x', onMessage: { addListener: (f) => listeners.push(f) }, onInstalled: nop, getURL: (p) => 'chrome-extension://x/' + p },
    tabs: {
      onUpdated: nop, onRemoved: nop,
      query: async ({ url }) => tabs.filter((t) => t.url.startsWith(url.replace(/\*$/, ''))),
      create: async ({ url }) => { const t = { id: 99, url, status: 'complete' }; tabs.push(t); geoeffnet.push(url); return t; },
      get: async (id) => tabs.find((t) => t.id === id), update: async () => {}, remove: async () => {},
    },
    scripting: { executeScript: async () => [{ result: JWT }] },
    action: { setBadgeText() {}, setBadgeBackgroundColor() {} },
    storage: { local: {
      get: (k, cb) => cb({ [k]: storage[k] }), set: (o, cb) => { Object.assign(storage, JSON.parse(JSON.stringify(o))); if (cb) cb(); },
      remove: (k, cb) => { delete storage[k]; if (cb) cb(); } } },
  };
  const fetch = (url, init) => {
    const o = new URL(url).origin;
    const i = init || {};
    fetches.push({ url, method: i.method || 'GET', auth: (i.headers || {}).Authorization || null, body: i.body || null, credentials: i.credentials });
    if (tot.includes(o) || (abriss.includes(o) && !/\/api\/menu$/.test(url))) return Promise.reject(new TypeError('Failed to fetch'));
    if (stumm.includes(o)) return new Promise((_, rej) => i.signal.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
    const body = /\/api\/profile\/tokens$/.test(url) ? { id: 5, rawToken: 'rkh_NEU' } : { ok: 1 };
    return Promise.resolve({ ok: status < 400, status, text: async () => JSON.stringify(body) });
  };
  // Zeitgrenzen (8 s/10 s) im Zeitraffer.
  const flott = (fn, ms) => setTimeout(fn, ms / 500);
  const ctx = vm.createContext({ chrome, fetch, URL, atob, navigator: { userAgent: 'Chrome/130' }, console, Date, setTimeout: flott, clearTimeout, AbortController, TypeError });
  vm.runInContext(SRC, ctx, { filename: 'background.js' });
  const senden = (msg) => new Promise((res) => { for (const f of listeners) if (f(Object.assign({ type: 'rookhub-fetch', expect: 'json' }, msg), { id: 'x' }, res) === true) break; });
  return { ctx, fetches, senden, geoeffnet };
}
const AUTH = { Authorization: 'Bearer rkh_x' };
const ziele = (w) => w.fetches.map((f) => f.method + ' ' + f.url);

test('gespeicherte alte Adresse: geht unverändert dorthin, Config wird nicht umgeschrieben', async () => {
  const storage = { rookhubConfig: { url: ALT, token: 'rkh_x', tokenId: 3 } };
  const w = ladeWorker(storage);
  const r = await w.senden({ url: ALT + '/api/extension/repertoires', headers: AUTH });
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(ziele(w), ['GET ' + ALT + '/api/extension/repertoires']);
  assert.deepStrictEqual(storage.rookhubConfig, { url: ALT, token: 'rkh_x', tokenId: 3 });
});

test('eine Adresse tot: Lesen und Schreiben gehen an die andere, danach direkt; die Probe trägt keinen Token', async () => {
  for (const [tot, lebt] of [[NEU, ALT], [ALT, NEU]]) {
    const w = ladeWorker({ rookhubConfig: { url: tot, token: 'rkh_x' } }, { tot: [tot] });
    const r = await w.senden({ url: tot + '/api/extension/games?x=1', method: 'POST', headers: AUTH, body: '{"a":1}' });
    assert.strictEqual(r.ok, true, tot);
    const letzte = w.fetches[w.fetches.length - 1];
    assert.deepStrictEqual([letzte.url, letzte.method, letzte.auth, letzte.body, letzte.credentials],
      [lebt + '/api/extension/games?x=1', 'POST', 'Bearer rkh_x', '{"a":1}', 'omit']);
    for (const p of w.fetches.filter((f) => /\/api\/menu$/.test(f.url))) assert.strictEqual(p.auth, null);
    w.fetches.length = 0;
    await w.senden({ url: tot + '/api/extension/repertoires', headers: AUTH });
    assert.deepStrictEqual(ziele(w), ['GET ' + lebt + '/api/extension/repertoires']);
  }
});

test('Adresse antwortet gar nicht (Verbindung hängt): nach kurzer Prüfung die andere', async () => {
  const w = ladeWorker({}, { stumm: [NEU] });
  const r = await w.senden({ url: NEU + '/api/extension/guest', method: 'POST', body: '{}' });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(w.fetches[w.fetches.length - 1].url, ALT + '/api/extension/guest');
});

test('kein Wechsel: HTTP-Fehler, abgerissener Upload bei lebender Adresse, Netz ganz weg', async () => {
  const f500 = ladeWorker({}, { status: 503 });
  assert.strictEqual((await f500.senden({ url: NEU + '/api/extension/repertoires', headers: AUTH })).status, 503);
  assert.strictEqual(f500.fetches.length, 1);

  const ab = ladeWorker({}, { abriss: [NEU] });
  assert.strictEqual((await ab.senden({ url: NEU + '/api/extension/games', method: 'POST', headers: AUTH, body: '{}' })).ok, false);
  assert.ok(!ab.fetches.some((f) => f.url.startsWith(ALT)), 'könnte angekommen sein — nicht doppelt senden');

  const weg = ladeWorker({}, { tot: [NEU, ALT] });
  const r = await weg.senden({ url: NEU + '/api/extension/repertoires', headers: AUTH });
  assert.match(r.error, /failed to fetch/i);
  assert.ok(!weg.fetches.some((f) => f.auth && f.url.startsWith(ALT)));
});

test('selbst eingetragene Instanz: nie ein Rückfall auf die Standard-Adressen', async () => {
  const DEV = 'https://rookhub-dev.example';
  const w = ladeWorker({ rookhubConfig: { url: DEV, token: 'rkh_dev' } }, { tot: [DEV] });
  const r = await w.senden({ url: DEV + '/api/extension/repertoires', headers: { Authorization: 'Bearer rkh_dev' } });
  assert.strictEqual(r.ok, false);
  assert.deepStrictEqual(ziele(w), ['GET ' + DEV + '/api/extension/repertoires']);
});

test('Gast der alten Adresse gilt weiter, wenn die Vorgabe rookhub.org ist — und nur für diese Instanz', () => {
  const gast = { url: ALT, token: 'rkh_g' };
  assert.strictEqual(Rookhub.guestFor(null, gast), gast);
  assert.strictEqual(Rookhub.guestFor({ url: NEU }, gast), gast);
  assert.strictEqual(Rookhub.guestFor({ url: 'https://rookhub.example' }, gast), null);
  assert.strictEqual(Rookhub.sameInstance('https://x.example/a', 'https://x.example/b'), true);
  assert.strictEqual(Rookhub.sameInstance(NEU, 'https://rookhub.org.evil.example'), false);
  assert.strictEqual(Rookhub.sameInstance(NEU, 'http://rookhub.org'), false);
});

test('Verbinden: offener Tab der anderen Adresse wird benutzt, tote Adresse umgangen, sonst die gewünschte', async () => {
  const start = async (opts, storage = {}) => {
    const w = ladeWorker(storage, opts);
    const st = await w.ctx.pairStart(NEU);
    return { w, st, storage };
  };
  let x = await start({ tabs: [{ id: 5, url: ALT + '/games', status: 'complete' }] });
  assert.strictEqual(x.st.state, 'done');
  assert.deepStrictEqual(x.w.geoeffnet, []);
  assert.strictEqual(x.storage.rookhubConfig.url, ALT, 'JWT und Token gehören zur Adresse des Tabs');
  x = await start({});
  assert.deepStrictEqual(x.w.geoeffnet, [NEU]);
  assert.strictEqual(x.storage.rookhubConfig.url, NEU);
  x = await start({ tot: [NEU] });
  assert.deepStrictEqual(x.w.geoeffnet, [ALT]);
});

test('Wechsel alt → neu: alter Token bleibt bis zum Erfolg und wird dann widerrufen (dieselbe Instanz)', async () => {
  const storage = { rookhubConfig: { url: ALT, token: 'rkh_ALT', tokenId: 7 } };
  const w = ladeWorker(storage, { tabs: [{ id: 5, url: NEU + '/', status: 'complete' }] });
  const st = await w.ctx.pairStart(NEU);
  assert.strictEqual(st.state, 'done');
  assert.deepStrictEqual(storage.rookhubConfig, { url: NEU, token: 'rkh_NEU', tokenId: 5 });
  assert.ok(ziele(w).includes('DELETE ' + NEU + '/api/profile/tokens/7'));
});
