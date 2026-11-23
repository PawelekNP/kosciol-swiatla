// Mały serwer na komputerze w kościele.
// Otwórz w przeglądarce: http://localhost:3300 (albo http://<IP-komputera>:3300 z innego urządzenia)

const http = require('http');
const fs = require('fs');
const path = require('path');
const { DmxOutput } = require('./dmx');
const { Player } = require('./player');
const { Cloud } = require('./cloud');
const { CompanionLink, SLOTS } = require('./companion');
const { EventState } = require('./events');
const { Updater } = require('./update');
const Render = require('./public/render.js');

const PORT = 3300;
const VERSION = require('./package.json').version;
const { DATA_DIR, dataFile } = require('./datadir');
const CONFIG_FILE = dataFile('config.json');

function loadConfig() {
  try { return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')); }
  catch { return { serialPort: null }; }
}
function saveConfig(cfg) {
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2));
}

const config = loadConfig();
const Shortcuts = require('./shortcuts.js');
// po aktualizacji: odśwież skróty (nowa ikonka), zachowując wybór "otwieraj ekran"
if (Shortcuts.isWin && config.iconsVersion !== 1) {
  setTimeout(async () => {
    const st = await Shortcuts.getAutostart();
    const screen = config.autostartScreen !== undefined ? config.autostartScreen : st.screen;
    const r = await Shortcuts.setAutostart(screen);
    if (r.ok) { config.iconsVersion = 1; config.autostartScreen = screen; saveConfig(config); }
  }, 5000);
}
const dmx = new DmxOutput();
const player = new Player(dmx);
if (config.bpm) player.setBpm(config.bpm);

// dane chmury: adres i klucz publiczny z public/config.js, login/hasło komputera z config.json
const pubCfg = (() => {
  const txt = fs.readFileSync(path.join(__dirname, 'public', 'config.js'), 'utf8');
  return { url: (txt.match(/supabaseUrl:\s*'([^']+)'/) || [])[1], key: (txt.match(/supabaseKey:\s*'([^']+)'/) || [])[1] };
})();
const cloud = new Cloud({
  url: process.env.SUPABASE_URL || pubCfg.url, key: pubCfg.key,
  email: config.cloudEmail, password: config.cloudPassword, siteId: config.siteId,
  onSnapshot: (snap) => receiveSnapshot(snap),
  onSite: (id) => { if (config.siteId !== id) { config.siteId = id; saveConfig(config); console.log('  Miejsce: ' + id); } }
});

// ---- Blokada w trakcie wydarzenia: nowe sceny czekają do końca wydarzenia ----
let pendingSnapshot = null;
function eventRunning() { return !!events.active(player.snapshot); }
function receiveSnapshot(snap) {
  const otherSite = player.snapshot && snap._siteId && player.snapshot._siteId && snap._siteId !== player.snapshot._siteId;
  if (otherSite) player.blackout(0);
  if (!otherSite && config.lockDuringEvent !== false && player.snapshot && eventRunning()) {
    pendingSnapshot = snap;
    console.log('  Nowe sceny czekają do końca wydarzenia (blokada).');
  } else { pendingSnapshot = null; player.setSnapshot(snap); }
}
setInterval(() => {
  if (pendingSnapshot && !eventRunning()) { console.log('  Wydarzenie zakończone — wczytuję oczekujące sceny.'); player.setSnapshot(pendingSnapshot); pendingSnapshot = null; }
}, 5000);
if (cloud.snapshot) player.setSnapshot(cloud.snapshot);
cloud.start();

const events = new EventState();

const updater = new Updater({
  currentVersion: VERSION,
  getToken: () => config.githubToken || null,
  canUpdateNow: () => !eventRunning(),
  log: (l) => console.log(l)
});
async function autoUpdate() {
  if (config.autoUpdate === false) return;
  if (await updater.checkAndInstall(false)) setTimeout(() => process.exit(42), 500);
}
setTimeout(autoUpdate, 60 * 1000);
setInterval(autoUpdate, 30 * 60 * 1000);

// Sceny bieżącego wydarzenia (+ wspólne) w kolejności z panelu — to są "sloty" na Stream Decku (1, 2, 3...)
function orderedScenes() {
  return events.scenes(player.snapshot);
}
function eventStatus() { return events.status(player.snapshot); }

// log zmiany wydarzenia z harmonogramu
let lastEventName;
setInterval(() => {
  const n = eventStatus().activeEventName;
  if (n !== lastEventName) { console.log('  Wydarzenie: ' + (n || '(brak — tylko sceny wspólne)')); lastEventName = n; }
}, 5000);
// ---- Harmonogram zapala scenę: na początku terminu włącza wybraną scenę, na końcu gasi ----
let schedKey;            // termin ze sceną, który trwa (undefined = jeszcze nie sprawdzano)
let schedStarted = null; // { name, off }
function scheduleTick() {
  const cb = events.currentBlock(player.snapshot);
  const key = cb && cb.block.scene ? cb.key : null;
  if (key === schedKey) return;
  const first = schedKey === undefined;
  schedKey = key;
  if (key) {
    const sc = ((player.snapshot && player.snapshot.scenes) || []).find(x => x.id === cb.block.scene);
    if (sc) {
      player.play(sc.id);
      schedStarted = { name: sc.name, off: cb.block.off !== false };
      console.log(`  Harmonogram: ${cb.ev.name} ${cb.block.start}–${cb.block.end} → zapalam „${sc.name}”`);
    } else schedStarted = null;
    return;
  }
  if (!first && schedStarted && schedStarted.off && player.activeSceneId) {
    player.blackout(3000);
    console.log(`  Harmonogram: koniec terminu → gaszę („${schedStarted.name}”)`);
  }
  schedStarted = null;
}
setInterval(scheduleTick, 5000);
setTimeout(scheduleTick, 1500);

// ---- Zdalnie z panelu w internecie: stan komputera + polecenia (aktualizacja, restart) ----
let remoteWarned = false;
cloud.afterCheck = async () => {
  try {
    const ps = player.status();
    const data = {
      version: VERSION, update: updater.status, lamps: dmx.status().connected,
      event: eventStatus().activeEventName, scene: ps.activeSceneName, pending: !!pendingSnapshot,
      publicationId: cloud.status.publicationId
    };
    if (!cloud.siteId) return;   // baza bez "miejsc" — zdalne sterowanie wymaga SQL 006
    await cloud.rest('POST', 'agents', [{ site_id: cloud.siteId, data, seen_at: new Date().toISOString() }], { Prefer: 'resolution=merge-duplicates,return=minimal' });
    const cmds = await cloud.rest('GET', `agent_commands?done_at=is.null&site_id=eq.${cloud.siteId}&order=id.asc&limit=5`);
    for (const c of cmds || []) await runRemote(c);
    remoteWarned = false;
  } catch (e) {
    if (!remoteWarned) { console.log('  Zdalne sterowanie niedostępne (' + e.message + ') — czy uruchomiono SQL 006?'); remoteWarned = true; }
  }
};
async function runRemote(c) {
  const done = (result) => cloud.rest('PATCH', 'agent_commands?id=eq.' + c.id, { done_at: new Date().toISOString(), result }, { Prefer: 'return=minimal' });
  if (Date.now() - new Date(c.created_at).getTime() > 15 * 60 * 1000) return done('Pominięte — polecenie było za stare');
  console.log('  Polecenie z internetu: ' + c.cmd);
  if (c.cmd === 'check') { await updater.check(); return done(updater.status.state === 'available' ? 'Dostępna wersja ' + updater.status.latest : 'Najnowsza wersja: ' + VERSION); }
  if (c.cmd === 'restart') { await done('Uruchamiam ponownie'); setTimeout(() => process.exit(42), 500); return; }
  if (c.cmd === 'update') {
    await updater.check();
    if (updater.status.state !== 'available') return done(updater.status.error || ('Masz już najnowszą wersję ' + VERSION));
    await done('Instaluję wersję ' + updater.status.latest + '…');
    const ok = await updater.checkAndInstall(true);
    if (ok) setTimeout(() => process.exit(42), 500);
    else await done('Nie udało się: ' + (updater.status.error || updater.status.note || 'nieznany błąd'));
    return;
  }
  return done('Nieznane polecenie');
}

function activeSlot() {
  const i = orderedScenes().findIndex(s => s.id === player.activeSceneId);
  return i < 0 ? 0 : i + 1;
}

// stara metoda (zmienne własne w Companionie) — domyślnie wyłączona, zastąpiona modułem
if (config.companionUrl === undefined) config.companionUrl = null;
const companion = new CompanionLink({
  getUrl: () => config.companionUrl || null,
  getState: () => ({ names: orderedScenes().slice(0, SLOTS).map(s => s.name), active: activeSlot(), master: player.master, event: eventStatus().activeEventName || '' })
});

// Wszystkie sceny ze wszystkich wydarzeń (dla modułu Companiona — wybór po nazwie)
function allScenesList() {
  const snap = player.snapshot || {};
  const evs = [...(snap.events || [])].sort((a, b) => (a.sort || 0) - (b.sort || 0));
  const out = [];
  const add = (ev) => [...(snap.scenes || [])].filter(s => (s.event_id || null) === (ev ? ev.id : null))
    .sort((a, b) => (a.sort || 0) - (b.sort || 0))
    .forEach(s => out.push({ id: s.id, name: s.name, eventId: ev ? ev.id : null, eventName: ev ? ev.name : 'Wspólne', eventColor: ev ? ev.color : null }));
  evs.forEach(add); add(null);
  return out;
}

function scenesForUi() {
  const snap = player.snapshot || {};
  return orderedScenes().map((sc, i) => {
    const chans = Render.sceneToChannels(snap, sc);
    const colors = [...(snap.fixtures || [])].sort((a, b) => (a.sort || 0) - (b.sort || 0) || a.address - b.address).slice(0, 16).map((f, i) => {
      const t = Render.typeOf(snap, f);
      const c = Render.previewColor(t, chans.slice(f.address - 1, f.address - 1 + t.channels.length));
      // przejście kolorów: pokaż kolory palety zamiast koloru bazowego
      const cfx = sc.data && sc.data[f.id] && sc.data[f.id].cfx;
      if (cfx && cfx.type === 'palette') {
        const pal = Render.paletteOf(cfx), k = Math.max(...c) / 255;
        return pal[i % pal.length].map(v => Math.round(v * k));
      }
      return c;
    });
    return { id: sc.id, name: sc.name, fade_ms: sc.fade_ms, colors, slot: i + 1, common: !sc.event_id, fx: Render.hasEffects(sc) };
  });
}

function sendJson(res, code, data) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function readBody(req) {
  return new Promise((resolve) => {
    let body = '';
    req.on('data', c => { body += c; if (body.length > 1e6) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(body || '{}')); } catch { resolve({}); } });
  });
}

// ---- Pełny stan dla ekranów (strumień na żywo) ----
let bpmTimer = null;
function saveBpmSoon() {
  clearTimeout(bpmTimer);
  bpmTimer = setTimeout(() => { config.bpm = player.bpm; saveConfig(config); }, 3000);
}

function fullState() {
  return {
    version: VERSION,
    dmx: dmx.status(),
    player: player.status(),
    scenes: scenesForUi(),
    allScenes: allScenesList(),
    event: eventStatus(),
    cloud: { ...cloud.status, email: cloud.email || null, configured: cloud.configured() },
    companion: { url: config.companionUrl, ...companion.status, module: [...streamClients].some(r => r._companion) },
    pending: pendingSnapshot ? { publishedAt: pendingSnapshot.published_at, id: pendingSnapshot._publicationId } : null,
    lockDuringEvent: config.lockDuringEvent !== false,
    update: updater.status
  };
}
const streamClients = new Set();
let lastStateJson = '';
setInterval(() => {
  if (!streamClients.size) return;
  const st = fullState();
  const json = JSON.stringify({ ...st, dmx: { ...st.dmx, fps: undefined, frameMs: undefined } });
  const changed = json !== lastStateJson;
  lastStateJson = json;
  const msg = 'data: ' + JSON.stringify(st) + '\n\n';
  for (const res of streamClients) {
    if (changed || !res._lastSent || Date.now() - res._lastSent > 5000) { res.write(msg); res._lastSent = Date.now(); }
  }
}, 250);

function cors(res) {
  // panel edycji z Vercela może wysyłać podgląd na żywo, gdy działa w sieci kościoła
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Allow-Private-Network', 'true');
}

const server = http.createServer(async (req, res) => {
  cors(res);
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  const url = new URL(req.url, 'http://x');

  try {
    if (url.pathname === '/api/stream') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      res.write('retry: 2000\n\n');
      res.write('data: ' + JSON.stringify(fullState()) + '\n\n'); res._lastSent = Date.now();
      res._companion = url.searchParams.get('client') === 'companion';
      streamClients.add(res);
      req.on('close', () => streamClients.delete(res));
      return;
    }
    if (url.pathname === '/api/preview' && req.method === 'POST') {
      const { scene, types, fixtures } = await readBody(req);
      if (config.lockDuringEvent !== false && eventRunning()) return sendJson(res, 423, { error: 'Trwa wydarzenie — podgląd wyłączony' });
      if (!scene) { player.stopPreview(); return sendJson(res, 200, { ok: true }); }
      player.preview(scene, types && fixtures ? { types, fixtures } : null);
      return sendJson(res, 200, { ok: true });
    }
    if (url.pathname === '/api/status' && req.method === 'GET') {
      return sendJson(res, 200, {
        ...dmx.status(), version: VERSION, player: player.status(),
        companion: { url: config.companionUrl, ...companion.status, module: [...streamClients].some(r => r._companion) },
        event: eventStatus(),
        pending: pendingSnapshot ? { publishedAt: pendingSnapshot.published_at, id: pendingSnapshot._publicationId } : null,
        lockDuringEvent: config.lockDuringEvent !== false,
        update: updater.status,
        cloud: { ...cloud.status, email: cloud.email || null, configured: cloud.configured() }
      });
    }
    if (url.pathname === '/api/ports' && req.method === 'GET') {
      return sendJson(res, 200, await DmxOutput.listPorts());
    }
    if (url.pathname === '/api/connect' && req.method === 'POST') {
      const { path: p } = await readBody(req);
      const ok = await dmx.connect(p);
      if (ok) { config.serialPort = p; config.manualDisconnect = false; saveConfig(config); }
      return sendJson(res, ok ? 200 : 500, dmx.status());
    }
    if (url.pathname === '/api/disconnect' && req.method === 'POST') {
      await dmx.disconnect();
      config.serialPort = null; config.manualDisconnect = true; saveConfig(config);
      return sendJson(res, 200, dmx.status());
    }
    if (url.pathname === '/api/channels' && req.method === 'GET') {
      return sendJson(res, 200, dmx.getChannels());
    }
    if (url.pathname === '/api/channels' && req.method === 'POST') {
      // { "values": { "1": 255, "67": 128 } }
      const { values } = await readBody(req);
      for (const [ch, v] of Object.entries(values || {})) player.setManual(Number(ch), Number(v));
      return sendJson(res, 200, { ok: true });
    }
    if (url.pathname === '/api/blackout' && req.method === 'POST') {
      const { fade_ms } = await readBody(req);
      player.blackout(fade_ms || 0);
      return sendJson(res, 200, { ok: true });
    }
    // ---- proste adresy dla Companiona (działa GET i POST) ----
    let m;
    if ((m = url.pathname.match(/^\/api\/slot\/(\d+)$/))) {
      const sc = orderedScenes()[Number(m[1]) - 1];
      if (!sc) return sendJson(res, 404, { error: 'Brak sceny nr ' + m[1] });
      player.play(sc.id);
      return sendJson(res, 200, player.status());
    }
    // ---- rytm (tap tempo) i dźwięk ----
    if (url.pathname === '/api/tap') { const bpm = player.tap(); saveBpmSoon(); return sendJson(res, 200, { bpm }); }
    if ((m = url.pathname.match(/^\/api\/bpm\/(\d+(?:\.\d+)?)$/))) { const bpm = player.setBpm(Number(m[1])); saveBpmSoon(); return sendJson(res, 200, { bpm }); }
    if (url.pathname === '/api/bpm' && req.method === 'POST') { const { bpm } = await readBody(req); const v = player.setBpm(bpm); saveBpmSoon(); return sendJson(res, 200, { bpm: v }); }
    if (url.pathname === '/api/audio' && req.method === 'POST') {
      const { level } = await readBody(req);
      player.setAudio(level);
      res.writeHead(204); return res.end();
    }
    if (url.pathname === '/api/off') { player.blackout(Number(url.searchParams.get('fade') || 0)); return sendJson(res, 200, { ok: true }); }
    // ---- światło na sali (suwak) ----
    if ((m = url.pathname.match(/^\/api\/house\/(up|down|scene|\d+)$/))) {
      const st = player.status().house;
      if (!st) return sendJson(res, 404, { error: 'Żadna lampa nie jest oznaczona jako „światło na sali”' });
      if (m[1] === 'scene') player.houseRelease();
      else player.setHouse(m[1] === 'up' ? st.level + 10 : m[1] === 'down' ? st.level - 10 : Number(m[1]));
      return sendJson(res, 200, player.status().house);
    }
    if (url.pathname === '/api/house' && req.method === 'POST') {
      const { value } = await readBody(req);
      if (value === null || value === 'scene') player.houseRelease(); else player.setHouse(value);
      return sendJson(res, 200, player.status().house || {});
    }
    if ((m = url.pathname.match(/^\/api\/master\/(up|down|\d+)$/))) {
      const v = m[1] === 'up' ? player.master + 10 : m[1] === 'down' ? player.master - 10 : Number(m[1]);
      player.setMaster(v);
      return sendJson(res, 200, player.status());
    }
    if ((m = url.pathname.match(/^\/api\/event\/(auto|none|\d+)$/))) {
      if (m[1] === 'auto') events.setAuto();
      else if (m[1] === 'none') events.setManual(null);
      else {
        const ev = events.events(player.snapshot)[Number(m[1]) - 1];
        if (!ev) return sendJson(res, 404, { error: 'Brak wydarzenia nr ' + m[1] });
        events.setManual(ev.id);
      }
      return sendJson(res, 200, eventStatus());
    }
    if (url.pathname === '/api/event' && req.method === 'POST') {
      const { id } = await readBody(req);
      if (id === 'auto') events.setAuto(); else events.setManual(id || null);
      return sendJson(res, 200, eventStatus());
    }
    if (url.pathname === '/api/pending/apply' && req.method === 'POST') {
      if (pendingSnapshot) { player.setSnapshot(pendingSnapshot); pendingSnapshot = null; }
      return sendJson(res, 200, { ok: true });
    }
    if (url.pathname === '/api/settings' && req.method === 'POST') {
      const b = await readBody(req);
      if (typeof b.lockDuringEvent === 'boolean') config.lockDuringEvent = b.lockDuringEvent;
      if (typeof b.githubToken === 'string') config.githubToken = b.githubToken.trim() || undefined;
      saveConfig(config);
      if (typeof b.siteId === 'string' && b.siteId !== cloud.siteId) {
        cloud.setSite(b.siteId); await cloud.check();
      }
      return sendJson(res, 200, { ok: true });
    }
    if (url.pathname === '/api/update' && req.method === 'POST') {
      const { install } = await readBody(req);
      if (!install) return sendJson(res, 200, await updater.check());
      const ok = await updater.checkAndInstall(true);
      sendJson(res, 200, updater.status);
      if (ok) setTimeout(() => process.exit(42), 500);
      return;
    }
    // autostart z Windowsem (tylko z tego komputera)
    if (url.pathname === '/api/autostart') {
      if (req.method === 'POST') {
        const ip = req.socket.remoteAddress || '';
        if (!/127\.0\.0\.1|::1/.test(ip)) return sendJson(res, 403, { error: 'Zmień to na komputerze w kościele' });
        const { screen } = await readBody(req);
        config.autostartScreen = !!screen; saveConfig(config);
        const r = await Shortcuts.setAutostart(!!screen);
        if (!r.ok) return sendJson(res, 500, { error: 'Nie udało się zmienić autostartu: ' + r.out });
      }
      return sendJson(res, 200, await Shortcuts.getAutostart());
    }
    if (url.pathname === '/api/shutdown' && req.method === 'POST') {
      const ip = req.socket.remoteAddress || '';
      if (!/127\.0\.0\.1|::1/.test(ip)) return sendJson(res, 403, { error: 'Tylko z tego komputera' });
      sendJson(res, 200, { ok: true });
      console.log('  Zatrzymano z przeglądarki.');
      player.blackout(0);
      setTimeout(() => process.exit(43), 300);
      return;
    }
    if (url.pathname === '/api/companion' && req.method === 'GET') {
      return sendJson(res, 200, { url: config.companionUrl, ...companion.status });
    }
    if (url.pathname === '/api/companion' && req.method === 'POST') {
      const { url: cu } = await readBody(req);
      config.companionUrl = (cu || '').trim() || null; saveConfig(config);
      await companion.sync(true);
      return sendJson(res, 200, { url: config.companionUrl, ...companion.status });
    }

    if (url.pathname === '/api/scenes' && req.method === 'GET') {
      return sendJson(res, 200, { scenes: scenesForUi(), ...player.status(), event: eventStatus() });
    }
    if (url.pathname === '/api/scene' && req.method === 'POST') {
      const { id } = await readBody(req);
      const ok = player.play(id);
      return sendJson(res, ok ? 200 : 404, ok ? player.status() : { error: 'Nie ma takiej sceny' });
    }
    if (url.pathname === '/api/master' && req.method === 'POST') {
      const { value } = await readBody(req);
      player.setMaster(value);
      return sendJson(res, 200, player.status());
    }
    if (url.pathname === '/api/cloud/login' && req.method === 'POST') {
      const { email, password } = await readBody(req);
      cloud.setCredentials(email, password);
      await cloud.check();
      if (cloud.status.online) { config.cloudEmail = email; config.cloudPassword = password; saveConfig(config); }
      return sendJson(res, cloud.status.online ? 200 : 400, cloud.status);
    }
    if (url.pathname === '/api/cloud/check' && req.method === 'POST') {
      await cloud.check();
      return sendJson(res, 200, cloud.status);
    }

    // pliki strony
    const file = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    const full = path.join(__dirname, 'public', path.normalize(file));
    if (!full.startsWith(path.join(__dirname, 'public'))) { res.writeHead(403); return res.end(); }
    fs.readFile(full, (err, data) => {
      if (err) { res.writeHead(404); return res.end('Nie znaleziono'); }
      const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
        '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
      res.writeHead(200, { 'Content-Type': types[path.extname(full)] || 'application/octet-stream' });
      res.end(data);
    });
  } catch (e) {
    sendJson(res, 500, { error: e.message });
  }
});

// Automatyczne łączenie z interfejsem: przy starcie i po odłączeniu/podłączeniu USB.
// Najpierw zapamiętany interfejs, a jeśli go nie ma — pierwszy FTDI (zalecany).
let autoBusy = false;
async function autoConnect(verbose) {
  if (autoBusy || dmx.status().connected || config.manualDisconnect) return;
  autoBusy = true;
  try {
    const ports = await DmxOutput.listPorts();
    const saved = config.serialPort && ports.find(p => p.path === config.serialPort);
    const pick = saved || ports.find(p => p.recommended);
    if (!pick) { if (verbose) console.log('  Nie widzę interfejsu USB — podłącz go, połączę się sam.'); return; }
    const ok = await dmx.connect(pick.path);
    if (ok) { config.serialPort = pick.path; saveConfig(config); console.log('  Połączono z interfejsem: ' + pick.label); }
    else if (verbose) console.log('  Nie udało się połączyć z interfejsem: ' + dmx.lastError);
  } finally { autoBusy = false; }
}
// jeśli połączenie padnie (np. wyjęty kabel), dmx zgłosi błąd — rozłącz i próbuj ponownie
setInterval(async () => {
  const st = dmx.status();
  if (st.connected && st.failCount >= 3) { console.log('  Utracono interfejs: ' + st.error); await dmx.disconnect(); }
  autoConnect(false);
}, 5000);

server.listen(PORT, '0.0.0.0', async () => {
  console.log('');
  console.log('  Światła kościół — wersja ' + VERSION);
  console.log('  Otwórz w przeglądarce:  http://localhost:' + PORT);
  console.log('  Ustawienia zapisane w:  ' + DATA_DIR);
  console.log('  (Ctrl+C zamyka program)');
  console.log('');
  await autoConnect(true);
});
