// Automatyczne aktualizacje z GitHuba.
// Program sprawdza co 30 min, czy na GitHubie jest nowsza wersja (package.json).
// Jeśli tak i NIE trwa wydarzenie — pobiera ZIP, podmienia pliki, doinstalowuje moduły
// i kończy się kodem 42, a launcher uruchamia już nową wersję.
//
// Repozytorium publiczne: nic nie trzeba ustawiać.
// Repozytorium prywatne: w ustawieniach (config.json) potrzebny "githubToken" (token tylko do odczytu).

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const REPO = 'PawelekNP/kosciol-swiatla';
const BRANCH = 'main';
const APP_DIR = __dirname;

function cmpVersions(a, b) {
  const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) { const d = (pa[i] || 0) - (pb[i] || 0); if (d) return d > 0 ? 1 : -1; }
  return 0;
}

class Updater {
  constructor({ currentVersion, getToken, canUpdateNow, log }) {
    this.current = currentVersion;
    this.getToken = getToken || (() => null);
    this.canUpdateNow = canUpdateNow || (() => true);
    this.log = log || console.log;
    this.status = { current: currentVersion, latest: null, lastCheck: null, error: null, state: 'idle', note: null };
    this._busy = false;
  }

  _headers(raw) {
    const h = { 'User-Agent': 'swiatla-kosciol-updater' };
    const t = this.getToken();
    if (t) { h.Authorization = 'Bearer ' + t; if (raw) h.Accept = 'application/vnd.github.raw'; }
    return h;
  }

  async latestVersion() {
    const t = this.getToken();
    const url = t
      ? `https://api.github.com/repos/${REPO}/contents/package.json?ref=${BRANCH}`
      : `https://raw.githubusercontent.com/${REPO}/${BRANCH}/package.json`;
    const res = await fetch(url, { headers: this._headers(true), signal: AbortSignal.timeout(15000) });
    if (res.status === 404) throw new Error(t ? 'Nie znaleziono repozytorium (sprawdź token)' : 'Repozytorium jest prywatne — potrzebny token GitHub');
    if (!res.ok) throw new Error('GitHub odpowiedział ' + res.status);
    return JSON.parse(await res.text()).version;
  }

  async check() {
    if (this._busy) return this.status;
    this._busy = true;
    try {
      this.status.latest = await this.latestVersion();
      this.status.error = null;
      this.status.state = cmpVersions(this.status.latest, this.current) > 0 ? 'available' : 'uptodate';
    } catch (e) {
      this.status.error = /fetch failed|ENOTFOUND|ETIMEDOUT|aborted/i.test(e.message) ? 'brak internetu' : e.message;
    } finally {
      this.status.lastCheck = new Date().toISOString();
      this._busy = false;
    }
    return this.status;
  }

  // Zwraca true, jeśli zaktualizowano (wtedy trzeba zrestartować program)
  async checkAndInstall(force) {
    await this.check();
    if (this.status.state !== 'available') return false;
    if (!force && !this.canUpdateNow()) { this.status.note = 'Czeka do końca wydarzenia'; return false; }
    if (process.platform !== 'win32') { this.status.note = 'Automatyczna instalacja tylko na Windowsie'; return false; }
    this._busy = true; this.status.state = 'installing'; this.status.note = null;
    try {
      this.log('  Aktualizacja: pobieram wersję ' + this.status.latest + '...');
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'swiatla-upd-'));
      const zip = path.join(tmp, 'app.zip');
      const url = this.getToken()
        ? `https://api.github.com/repos/${REPO}/zipball/${BRANCH}`
        : `https://github.com/${REPO}/archive/refs/heads/${BRANCH}.zip`;
      const res = await fetch(url, { headers: this._headers(false), redirect: 'follow', signal: AbortSignal.timeout(120000) });
      if (!res.ok) throw new Error('Pobieranie: ' + res.status);
      fs.writeFileSync(zip, Buffer.from(await res.arrayBuffer()));

      const out = path.join(tmp, 'x');
      execFileSync('powershell.exe', ['-NoProfile', '-Command',
        `Expand-Archive -LiteralPath '${zip}' -DestinationPath '${out}' -Force`], { stdio: 'ignore' });
      const top = fs.readdirSync(out).map(n => path.join(out, n)).find(p => fs.statSync(p).isDirectory());
      if (!top || !fs.existsSync(path.join(top, 'server.js'))) throw new Error('Niepoprawna paczka aktualizacji');

      // kopiujemy nowe pliki na stare (node_modules zostaje)
      try {
        execFileSync('robocopy', [top, APP_DIR, '/E', '/NFL', '/NDL', '/NJH', '/NJS', '/XD', 'node_modules', '.git'], { stdio: 'ignore' });
      } catch (e) { if (!(e.status < 8)) throw new Error('Kopiowanie plików nie powiodło się (kod ' + e.status + ')'); } // robocopy: <8 = OK

      this.log('  Aktualizacja: instaluję moduły...');
      execFileSync('cmd.exe', ['/c', 'npm', 'install', '--no-audit', '--no-fund', '--loglevel=error'], { cwd: APP_DIR, stdio: 'ignore' });
      try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
      this.log('  Aktualizacja zakończona: ' + this.current + ' → ' + this.status.latest + '. Restart...');
      this.status.state = 'restarting';
      return true;
    } catch (e) {
      this.status.state = 'error'; this.status.error = 'Aktualizacja nieudana: ' + e.message;
      this.log('  ' + this.status.error);
      return false;
    } finally {
      this._busy = false;
    }
  }
}

module.exports = { Updater, cmpVersions };
