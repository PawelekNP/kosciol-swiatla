// Wysyłanie DMX przez interfejs typu "Open DMX" (chip FTDI, w QLC+ tryb "Open TX").
// Interfejs nie ma własnego procesora, więc komputer sam musi ciągle wysyłać ramki:
// BREAK -> MAB -> kod startowy 0 -> 512 kanałów, ok. 30 razy na sekundę.

const { SerialPort } = require('serialport');

class DmxOutput {
  constructor() {
    this.values = Buffer.alloc(513, 0); // [0] = kod startowy, [1..512] = kanały
    this.port = null;
    this.portPath = null;
    this.running = false;
    this.fps = 0;
    this.lastError = null;
    this._frames = 0;
    setInterval(() => { this.fps = this._frames; this._frames = 0; }, 1000);
  }

  static async listPorts() {
    try {
      const ports = await SerialPort.list();
      return ports.map(p => ({
        path: p.path,
        manufacturer: p.manufacturer || '',
        serialNumber: p.serialNumber || '',
        vendorId: p.vendorId || '',
        isFtdi: (p.vendorId || '').toLowerCase() === '0403' || /ftdi/i.test(p.manufacturer || '')
      }));
    } catch (e) {
      return [];
    }
  }

  setChannel(ch, value) {
    if (ch < 1 || ch > 512) return;
    this.values[ch] = Math.max(0, Math.min(255, Math.round(value)));
  }

  getChannels() {
    return Array.from(this.values.subarray(1));
  }

  blackout() {
    this.values.fill(0, 1);
  }

  async connect(path) {
    await this.disconnect();
    this.lastError = null;
    return new Promise((resolve) => {
      const port = new SerialPort({
        path,
        baudRate: 250000,
        dataBits: 8,
        stopBits: 2,
        parity: 'none',
        autoOpen: false
      });
      port.open((err) => {
        if (err) {
          this.lastError = 'Nie udało się otworzyć portu: ' + err.message +
            ' (czy QLC+ jest zamknięty?)';
          return resolve(false);
        }
        this.port = port;
        this.portPath = path;
        port.on('error', (e) => { this.lastError = e.message; });
        port.on('close', () => { this.running = false; this.port = null; });
        this.running = true;
        this._loop();
        resolve(true);
      });
    });
  }

  async disconnect() {
    this.running = false;
    if (this.port) {
      const p = this.port;
      this.port = null;
      await new Promise(r => p.close(() => r()));
    }
    this.portPath = null;
  }

  _set(opts) {
    return new Promise((res, rej) => this.port.set(opts, e => e ? rej(e) : res()));
  }

  _drain() {
    return new Promise((res, rej) => this.port.drain(e => e ? rej(e) : res()));
  }

  async _loop() {
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    // Bez port.drain(): na Windowsie potrafi blokować bardzo długo i robić opóźnienia.
    // Zamiast tego po wysłaniu czekamy tyle, ile fizycznie trwa nadanie 513 bajtów
    // (513 × 44 µs ≈ 23 ms), i dopiero wtedy robimy kolejny BREAK.
    while (this.running && this.port) {
      const start = Date.now();
      try {
        await this._set({ brk: true });   // BREAK
        await sleep(1);
        await this._set({ brk: false });  // MAB
        await new Promise((res, rej) =>
          this.port.write(Buffer.from(this.values), e => e ? rej(e) : res()));
        this._frames++;
      } catch (e) {
        this.lastError = 'Błąd wysyłania: ' + e.message;
        await sleep(500);
      }
      // Zawsze czekamy pełny czas nadawania PO wysłaniu ramki, żeby kolejny BREAK
      // nie uciął końcówki poprzedniej ramki (Windows ma zegar ~15 ms, więc liczymy z zapasem).
      await sleep(26);
      this.frameMs = Date.now() - start;
    }
  }

  status() {
    return {
      connected: !!this.port,
      port: this.portPath,
      fps: this.fps,
      frameMs: this.frameMs || 0,
      error: this.lastError
    };
  }
}

module.exports = { DmxOutput };
