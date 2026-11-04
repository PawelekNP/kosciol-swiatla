// Wysyłanie DMX przez interfejs typu "Open DMX" (chip FTDI, w QLC+ tryb "Open TX").
// Interfejs nie ma własnego procesora, więc komputer sam musi ciągle wysyłać ramki:
// BREAK -> MAB -> kod startowy 0 -> 512 kanałów, ok. 30 razy na sekundę.
//
// Dwa sposoby połączenia:
//  - "ftdi:<numer seryjny>"  — bezpośrednio przez sterownik FTDI (zalecane, jak QLC+)
//  - "COM3" itp.             — przez port COM (zapasowo)

const { SerialPort } = require('serialport');
const ftdi = require('./ftdi');

ftdi.improveTimers();

const FRAME_PERIOD_MS = 33; // ok. 30 klatek/s — tak jak w QLC+

class DmxOutput {
  constructor() {
    this.values = Buffer.alloc(513, 0); // [0] = kod startowy, [1..512] = kanały
    this.port = null;      // SerialPort (tryb COM)
    this.device = null;    // FtdiDevice (tryb FTDI)
    this.portPath = null;
    this.running = false;
    this.fps = 0;
    this.frameMs = 0;
    this.lastError = null;
    this._frames = 0;
    setInterval(() => { this.fps = this._frames; this._frames = 0; }, 1000);
  }

  static async listPorts() {
    const out = [];
    for (const d of ftdi.listDevices()) {
      out.push({
        path: 'ftdi:' + d.serial,
        label: `FTDI ${d.description} (S/N ${d.serial}) — zalecane`,
        recommended: true
      });
    }
    try {
      for (const p of await SerialPort.list()) {
        const isFtdi = (p.vendorId || '').toLowerCase() === '0403' || /ftdi/i.test(p.manufacturer || '');
        out.push({
          path: p.path,
          label: `${p.path} ${p.manufacturer || ''} ${p.serialNumber ? '(S/N ' + p.serialNumber + ')' : ''} — port COM${isFtdi ? ' (zapasowo)' : ''}`,
          recommended: false
        });
      }
    } catch {}
    return out;
  }

  setChannel(ch, value) {
    if (ch < 1 || ch > 512) return;
    this.values[ch] = Math.max(0, Math.min(255, Math.round(value)));
  }

  getChannels() { return Array.from(this.values.subarray(1)); }

  blackout() { this.values.fill(0, 1); }

  async connect(path) {
    await this.disconnect();
    this.lastError = null;

    if (path.startsWith('ftdi:')) {
      try {
        const dev = new ftdi.FtdiDevice(path.slice(5));
        dev.open();
        this.device = dev;
      } catch (e) {
        this.lastError = e.message;
        return false;
      }
    } else {
      const ok = await new Promise((resolve) => {
        const port = new SerialPort({ path, baudRate: 250000, dataBits: 8, stopBits: 2, parity: 'none', autoOpen: false });
        port.open((err) => {
          if (err) { this.lastError = 'Nie udało się otworzyć portu: ' + err.message + ' (czy QLC+ jest zamknięty?)'; return resolve(false); }
          this.port = port;
          port.on('error', (e) => { this.lastError = e.message; });
          resolve(true);
        });
      });
      if (!ok) return false;
    }

    this.portPath = path;
    this.failCount = 0;
    this.running = true;
    this._loop();
    return true;
  }

  async disconnect() {
    this.running = false;
    await new Promise(r => setTimeout(r, FRAME_PERIOD_MS * 2)); // daj pętli się zakończyć
    if (this.device) { this.device.close(); this.device = null; }
    if (this.port) { const p = this.port; this.port = null; await new Promise(r => p.close(() => r())); }
    this.portPath = null;
  }

  async _sendCom(buf) {
    const call = (fn) => new Promise((res, rej) => fn(e => e ? rej(e) : res()));
    await call(cb => this.port.set({ brk: true }, cb));
    await call(cb => this.port.set({ brk: false }, cb));
    await call(cb => this.port.write(buf, cb));
  }

  async _loop() {
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    let next = Date.now();
    while (this.running && (this.device || this.port)) {
      const start = Date.now();
      try {
        const buf = Buffer.from(this.values);
        if (this.device) await this.device.sendFrame(buf);
        else await this._sendCom(buf);
        this._frames++;
        if (this.failCount) { this.failCount = 0; this.lastError = null; }
      } catch (e) {
        this.failCount = (this.failCount || 0) + 1;
        this.lastError = 'Błąd wysyłania: ' + e.message;
        await sleep(500);
      }
      this.frameMs = Date.now() - start;
      next += FRAME_PERIOD_MS;
      const now = Date.now();
      if (next < now) next = now + 1; // jeśli nie nadążamy, nie nadrabiamy na siłę
      await sleep(next - now);
    }
  }

  status() {
    return {
      connected: !!(this.device || this.port),
      port: this.portPath,
      mode: this.device ? 'FTDI' : (this.port ? 'COM' : null),
      fps: this.fps,
      frameMs: this.frameMs,
      failCount: this.failCount || 0,
      error: this.lastError,
      ftdiDriver: ftdi.available() ? 'ok' : ftdi.loadError()
    };
  }
}

module.exports = { DmxOutput };
