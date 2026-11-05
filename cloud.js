// Pobieranie opublikowanych scen z Supabase i trzymanie lokalnej kopii (działa też bez internetu).

const fs = require('fs');
const path = require('path');

const SNAPSHOT_FILE = require('./datadir').dataFile('snapshot.json');
const CHECK_EVERY_MS = 15000;

class Cloud {
  constructor({ url, key, email, password, onSnapshot }) {
    this.url = url; this.key = key;
    this.email = email; this.password = password;
    this.onSnapshot = onSnapshot || (() => {});
    this.token = null; this.refreshToken = null; this.tokenExpires = 0;
    this.status = { online: false, lastCheck: null, lastError: null, publicationId: null, publishedAt: null };
    this.snapshot = this._loadLocal();
    this._timer = null;
  }

  _loadLocal() {
    try {
      const s = JSON.parse(fs.readFileSync(SNAPSHOT_FILE, 'utf8'));
      this.status.publicationId = s._publicationId || null;
      this.status.publishedAt = s.published_at || null;
      return s;
    } catch { return null; }
  }

  configured() { return !!(this.url && this.key && this.email && this.password); }

  setCredentials(email, password) {
    this.email = email; this.password = password;
    this.token = null; this.refreshToken = null;
  }

  async _login() {
    const now = Date.now();
    if (this.token && now < this.tokenExpires - 60000) return;
    let body, grant;
    if (this.refreshToken) { grant = 'refresh_token'; body = { refresh_token: this.refreshToken }; }
    else { grant = 'password'; body = { email: this.email, password: this.password }; }
    let res = await fetch(`${this.url}/auth/v1/token?grant_type=${grant}`, {
      method: 'POST',
      headers: { apikey: this.key, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    if (!res.ok && grant === 'refresh_token') { this.refreshToken = null; return this._login(); }
    if (!res.ok) {
      const t = await res.text();
      throw new Error(res.status === 400 ? 'Zły e-mail lub hasło do chmury' : 'Logowanie: ' + res.status + ' ' + t.slice(0, 120));
    }
    const j = await res.json();
    this.token = j.access_token; this.refreshToken = j.refresh_token;
    this.tokenExpires = now + (j.expires_in || 3600) * 1000;
  }

  async check() {
    if (!this.configured()) { this.status.lastError = 'Brak danych logowania do chmury'; return; }
    try {
      await this._login();
      const res = await fetch(`${this.url}/rest/v1/publications?select=id,created_at,snapshot&order=id.desc&limit=1`, {
        headers: { apikey: this.key, Authorization: 'Bearer ' + this.token }
      });
      if (res.status === 401) { this.token = null; throw new Error('Sesja wygasła, ponawiam'); }
      if (!res.ok) throw new Error('Pobieranie: ' + res.status);
      const rows = await res.json();
      this.status.online = true; this.status.lastError = null; this.status.lastCheck = new Date().toISOString();
      const pub = rows[0];
      if (pub && pub.id !== this.status.publicationId) {
        const snap = pub.snapshot || {};
        snap._publicationId = pub.id;
        fs.writeFileSync(SNAPSHOT_FILE, JSON.stringify(snap));
        this.snapshot = snap;
        this.status.publicationId = pub.id;
        this.status.publishedAt = snap.published_at || pub.created_at;
        console.log('  Pobrano nową wersję scen (publikacja #' + pub.id + ')');
        this.onSnapshot(snap);
      }
      if (this.afterCheck) await this.afterCheck().catch(() => {});
    } catch (e) {
      this.status.online = false;
      this.status.lastError = /fetch failed|ENOTFOUND|ECONN|ETIMEDOUT/i.test(e.message + (e.cause ? e.cause.code : ''))
        ? 'brak internetu albo serwer nie odpowiada' : e.message;
      this.status.lastCheck = new Date().toISOString();
    }
  }

  // Zwykłe zapytanie do bazy (dla zdalnego sterowania)
  async rest(method, pathQ, body, headers) {
    await this._login();
    const res = await fetch(`${this.url}/rest/v1/${pathQ}`, {
      method, headers: Object.assign({ apikey: this.key, Authorization: 'Bearer ' + this.token, 'Content-Type': 'application/json' }, headers || {}),
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    if (res.status === 401) { this.token = null; }
    if (!res.ok) throw new Error(pathQ.split('?')[0] + ': ' + res.status);
    const txt = await res.text();
    return txt ? JSON.parse(txt) : null;
  }

  start() {
    if (this._timer) return;
    this.check();
    this._timer = setInterval(() => this.check(), CHECK_EVERY_MS);
  }
}

module.exports = { Cloud };
