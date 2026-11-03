// Bezpośrednia obsługa chipu FTDI przez sterownik D2XX (ftd2xx.dll) — tak samo robi QLC+.
// Dużo szybsze i stabilniejsze niż port COM na Windowsie.

let koffi = null;
try { koffi = require('koffi'); } catch { /* brak modułu — działamy tylko przez COM */ }

const FT_OK = 0;
const FT_OPEN_BY_SERIAL_NUMBER = 1;

let lib = null;
let loadError = null;

function load() {
  if (lib || loadError) return lib;
  if (!koffi) { loadError = 'Brak modułu koffi'; return null; }
  const candidates = [
    'ftd2xx.dll',
    'C:\\Windows\\System32\\ftd2xx.dll',
    'C:\\QLC+\\ftd2xx.dll',
    'C:\\Program Files\\QLC+\\ftd2xx.dll',
    'C:\\Program Files (x86)\\QLC+\\ftd2xx.dll',
    'libftd2xx.so', 'libftd2xx.dylib'
  ];
  for (const name of candidates) {
    try {
      const l = koffi.load(name);
      lib = {
        CreateDeviceInfoList: l.func('uint32 FT_CreateDeviceInfoList(_Out_ uint32_t *num)'),
        GetDeviceInfoDetail: l.func('uint32 FT_GetDeviceInfoDetail(uint32 index, _Out_ uint32_t *flags, _Out_ uint32_t *type, _Out_ uint32_t *id, _Out_ uint32_t *locId, uint8_t *serial, uint8_t *desc, _Out_ void **handle)'),
        OpenEx: l.func('uint32 FT_OpenEx(const char *arg, uint32 flags, _Out_ void **handle)'),
        Close: l.func('uint32 FT_Close(void *h)'),
        ResetDevice: l.func('uint32 FT_ResetDevice(void *h)'),
        SetBaudRate: l.func('uint32 FT_SetBaudRate(void *h, uint32 baud)'),
        SetDataCharacteristics: l.func('uint32 FT_SetDataCharacteristics(void *h, uint8 bits, uint8 stop, uint8 parity)'),
        SetFlowControl: l.func('uint32 FT_SetFlowControl(void *h, uint16 flow, uint8 xon, uint8 xoff)'),
        ClrRts: l.func('uint32 FT_ClrRts(void *h)'),
        Purge: l.func('uint32 FT_Purge(void *h, uint32 mask)'),
        SetLatencyTimer: l.func('uint32 FT_SetLatencyTimer(void *h, uint8 ms)'),
        SetBreakOn: l.func('uint32 FT_SetBreakOn(void *h)'),
        SetBreakOff: l.func('uint32 FT_SetBreakOff(void *h)'),
        Write: l.func('uint32 FT_Write(void *h, uint8_t *buf, uint32 len, _Out_ uint32_t *written)')
      };
      return lib;
    } catch { /* próbujemy następną ścieżkę */ }
  }
  loadError = 'Nie znaleziono sterownika ftd2xx.dll';
  return null;
}

function cstr(buf) {
  const i = buf.indexOf(0);
  return buf.toString('latin1', 0, i < 0 ? buf.length : i);
}

function listDevices() {
  const l = load();
  if (!l) return [];
  const num = [0];
  if (l.CreateDeviceInfoList(num) !== FT_OK) return [];
  const out = [];
  for (let i = 0; i < num[0]; i++) {
    const flags = [0], type = [0], id = [0], loc = [0], h = [null];
    const serial = Buffer.alloc(16), desc = Buffer.alloc(64);
    if (l.GetDeviceInfoDetail(i, flags, type, id, loc, serial, desc, h) === FT_OK) {
      out.push({ serial: cstr(serial), description: cstr(desc) });
    }
  }
  return out;
}

// Precyzyjniejsze timery w Windowsie (domyślnie ~15 ms)
function improveTimers() {
  if (!koffi || process.platform !== 'win32') return;
  try { koffi.load('winmm.dll').func('uint32 timeBeginPeriod(uint32)')(1); } catch {}
}

class FtdiDevice {
  constructor(serial) { this.serial = serial; this.h = null; }

  open() {
    const l = load();
    if (!l) throw new Error(loadError);
    const h = [null];
    let st = l.OpenEx(this.serial, FT_OPEN_BY_SERIAL_NUMBER, h);
    if (st !== FT_OK) throw new Error('Nie można otworzyć urządzenia FTDI (kod ' + st + '). Czy QLC+ jest zamknięty?');
    this.h = h[0];
    const chk = (name, s) => { if (s !== FT_OK) throw new Error(name + ' kod ' + s); };
    chk('Reset', l.ResetDevice(this.h));
    chk('Baud', l.SetBaudRate(this.h, 250000));
    chk('Data', l.SetDataCharacteristics(this.h, 8, 2, 0)); // 8 bitów, 2 stop, bez parzystości
    chk('Flow', l.SetFlowControl(this.h, 0, 0, 0));
    l.ClrRts(this.h);
    l.SetLatencyTimer(this.h, 2);
    l.Purge(this.h, 3);
  }

  // Wysyła jedną ramkę DMX; zapis odbywa się w wątku w tle (nie blokuje strony).
  sendFrame(buf) {
    return new Promise((resolve, reject) => {
      const l = lib;
      if (!this.h) return reject(new Error('Urządzenie zamknięte'));
      l.SetBreakOn(this.h);
      const t = process.hrtime.bigint();
      while (process.hrtime.bigint() - t < 150000n) { /* BREAK min. 88 µs */ }
      l.SetBreakOff(this.h);
      const written = [0];
      l.Write.async(this.h, buf, buf.length, written, (err, st) => {
        if (err) return reject(err);
        if (st !== FT_OK) return reject(new Error('FT_Write kod ' + st));
        resolve();
      });
    });
  }

  close() {
    if (this.h && lib) { try { lib.Close(this.h); } catch {} }
    this.h = null;
  }
}

module.exports = { FtdiDevice, listDevices, improveTimers, available: () => !!load(), loadError: () => loadError };
