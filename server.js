// Mały serwer na komputerze w kościele.
// Otwórz w przeglądarce: http://localhost:3300 (albo http://<IP-komputera>:3300 z innego urządzenia)

const http = require('http');
const fs = require('fs');
const path = require('path');
const { DmxOutput } = require('./dmx');
const { Player } = require('./player');
const { Cloud } = require('./cloud');
const { CompanionLink, SLOTS } = require('./companion');
const Render = require('./public/render.js');

const PORT = 3300;
const VERSION = require('./package.json').version;
const CONFIG_FILE = path.join(__dirname, 'config.json');

function loadConfig() {
  try { return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')); }
  catch { return { serialPort: null }; }
}
function saveConfig(cfg) {
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2));
}

const config = loadConfig();
const dmx = new DmxOutput();
const player = new Player(dmx);

// dane chmury: adres i klucz publiczny z public/config.js, login/hasło komputera z config.json
const pubCfg = (() => {
  const txt = fs.readFileSync(path.join(__dirname, 'public', 'config.js'), 'utf8');
  return { url: (txt.match(/supabaseUrl:\s*'([^']+)'/) || [])[1], key: (txt.match(/supabaseKey:\s*'([^']+)'/) || [])[1] };
})();
const cloud = new Cloud({
  url: process.env.SUPABASE_URL || pubCfg.url, key: pubCfg.key,
  email: config.cloudEmail, password: config.cloudPassword,
  onSnapshot: (snap) => player.setSnapshot(snap)
});
if (cloud.snapshot) player.setSnapshot(cloud.snapshot);
cloud.start();

// Sceny w kolejności z panelu — to są "sloty" na Stream Decku (1, 2, 3...)
function orderedScenes() {
  return [...player.scenes()].sort((a, b) => (a.sort || 0) - (b.sort || 0));
}
function activeSlot() {
  const i = orderedScenes().findIndex(s => s.id === player.activeSceneId);
  return i < 0 ? 0 : i + 1;
}

if (config.companionUrl === undefined) config.companionUrl = 'http://127.0.0.1:8000';
const companion = new CompanionLink({
  getUrl: () => config.companionUrl || null,
  getState: () => ({ names: orderedScenes().slice(0, SLOTS).map(s => s.name), active: activeSlot(), master: player.master })
});

function scenesForUi() {
  const snap = player.snapshot || {};
  return orderedScenes().map((sc, i) => {
    const chans = Render.sceneToChannels(snap, sc);
    const colors = (snap.fixtures || []).slice(0, 6).map(f => {
      const t = Render.typeOf(snap, f);
      return Render.previewColor(t, chans.slice(f.address - 1, f.address - 1 + t.channels.length));
    });
    return { id: sc.id, name: sc.name, fade_ms: sc.fade_ms, colors, slot: i + 1 };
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

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');

  try {
    if (url.pathname === '/api/status' && req.method === 'GET') {
      return sendJson(res, 200, {
        ...dmx.status(), version: VERSION, player: player.status(),
        companion: { url: config.companionUrl, ...companion.status },
        cloud: { ...cloud.status, email: cloud.email || null, configured: cloud.configured() }
      });
    }
    if (url.pathname === '/api/ports' && req.method === 'GET') {
      return sendJson(res, 200, await DmxOutput.listPorts());
    }
    if (url.pathname === '/api/connect' && req.method === 'POST') {
      const { path: p } = await readBody(req);
      const ok = await dmx.connect(p);
      if (ok) { config.serialPort = p; saveConfig(config); }
      return sendJson(res, ok ? 200 : 500, dmx.status());
    }
    if (url.pathname === '/api/disconnect' && req.method === 'POST') {
      await dmx.disconnect();
      config.serialPort = null; saveConfig(config);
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
    if (url.pathname === '/api/off') { player.blackout(Number(url.searchParams.get('fade') || 0)); return sendJson(res, 200, { ok: true }); }
    if ((m = url.pathname.match(/^\/api\/master\/(up|down|\d+)$/))) {
      const v = m[1] === 'up' ? player.master + 10 : m[1] === 'down' ? player.master - 10 : Number(m[1]);
      player.setMaster(v);
      return sendJson(res, 200, player.status());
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
      return sendJson(res, 200, { scenes: scenesForUi(), ...player.status() });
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
      const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' };
      res.writeHead(200, { 'Content-Type': types[path.extname(full)] || 'application/octet-stream' });
      res.end(data);
    });
  } catch (e) {
    sendJson(res, 500, { error: e.message });
  }
});

server.listen(PORT, '0.0.0.0', async () => {
  console.log('');
  console.log('  Światła kościół — wersja ' + VERSION);
  console.log('  Otwórz w przeglądarce:  http://localhost:' + PORT);
  console.log('  (Ctrl+C zamyka program)');
  console.log('');
  if (config.serialPort) {
    const ok = await dmx.connect(config.serialPort);
    console.log(ok ? '  Połączono z interfejsem: ' + config.serialPort
                   : '  Nie udało się połączyć z ' + config.serialPort + ': ' + dmx.lastError);
  }
});
