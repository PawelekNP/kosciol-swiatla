// Etap 1: mały serwer na komputerze w kościele.
// Otwórz w przeglądarce: http://localhost:3300 (albo http://<IP-komputera>:3300 z innego urządzenia)

const http = require('http');
const fs = require('fs');
const path = require('path');
const { DmxOutput } = require('./dmx');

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
      return sendJson(res, 200, { ...dmx.status(), version: VERSION });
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
      for (const [ch, v] of Object.entries(values || {})) dmx.setChannel(Number(ch), Number(v));
      return sendJson(res, 200, { ok: true });
    }
    if (url.pathname === '/api/blackout' && req.method === 'POST') {
      dmx.blackout();
      return sendJson(res, 200, { ok: true });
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
