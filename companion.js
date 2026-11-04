// Wysyłanie nazw scen i aktywnej sceny do Bitfocus Companion (zmienne własne / custom variables).
//
// W Companionie trzeba raz utworzyć zmienne własne:
//   sw_1 ... sw_10   — nazwy scen na przyciskach 1..10
//   sw_aktywna       — numer aktywnej sceny (0 = żadna)
//   sw_master        — master w %
// Przyciski: tekst $(custom:sw_1), akcja HTTP: http://127.0.0.1:3300/api/slot/1

const SLOTS = 10;
const RESEND_ALL_MS = 60000;

class CompanionLink {
  constructor({ getUrl, getState }) {
    this.getUrl = getUrl;       // () => 'http://127.0.0.1:8000' albo null (wyłączone)
    this.getState = getState;   // () => { names: [...], active: n, master: n }
    this.sent = {};
    this.status = { ok: null, lastError: null, missing: [] };
    this._busy = false;
    setInterval(() => this.sync(), 1000);
    setInterval(() => { this.sent = {}; }, RESEND_ALL_MS); // co minutę wyślij wszystko (np. po restarcie Companiona)
  }

  wanted() {
    const s = this.getState();
    const v = { sw_aktywna: String(s.active || 0), sw_master: String(Math.round(s.master)), sw_wydarzenie: s.event || '' };
    for (let i = 1; i <= SLOTS; i++) v['sw_' + i] = s.names[i - 1] || '';
    return v;
  }

  async sync(force) {
    const base = this.getUrl();
    if (!base || this._busy) return;
    this._busy = true;
    if (force) this.sent = {};
    const missing = [];
    let anyOk = false, lastErr = null;
    try {
      for (const [name, value] of Object.entries(this.wanted())) {
        if (this.sent[name] === value) { anyOk = true; continue; }
        try {
          const res = await fetch(`${base.replace(/\/$/, '')}/api/custom-variable/${name}/value?value=${encodeURIComponent(value)}`,
            { method: 'POST', signal: AbortSignal.timeout(2000) });
          if (res.ok) { this.sent[name] = value; anyOk = true; }
          else if (res.status === 404) { if (name === 'sw_wydarzenie') this.sent[name] = value; else missing.push(name); } // sw_wydarzenie opcjonalna
          else lastErr = 'Companion odpowiedział ' + res.status;
        } catch (e) {
          lastErr = 'Brak połączenia z Companionem (' + base + ')';
          break;
        }
      }
    } finally {
      this._busy = false;
    }
    this.status = {
      ok: !lastErr && missing.length === 0 && anyOk,
      lastError: lastErr || (missing.length ? 'Brakuje zmiennych w Companionie: ' + missing.join(', ') : null),
      missing
    };
  }
}

module.exports = { CompanionLink, SLOTS };
