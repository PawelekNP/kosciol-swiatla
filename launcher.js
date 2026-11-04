// Strażnik programu: uruchamia server.js w tle i podnosi go po awarii.
// Kod wyjścia 42 = po aktualizacji -> uruchamiamy od nowa (także sam launcher, żeby wczytał nowy kod).
// Log: %APPDATA%\SwiatlaKosciol\log.txt

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { dataFile } = require('./datadir');

const LOG = dataFile('log.txt');
function log(line) {
  const s = new Date().toLocaleString('pl-PL') + '  ' + line.replace(/\s+$/, '') + '\n';
  try {
    if (fs.existsSync(LOG) && fs.statSync(LOG).size > 2 * 1024 * 1024) fs.renameSync(LOG, LOG + '.old');
    fs.appendFileSync(LOG, s);
  } catch {}
  process.stdout.write(s);
}

let delay = 2000;
function run() {
  const started = Date.now();
  const child = spawn(process.execPath, [path.join(__dirname, 'server.js')], { cwd: __dirname, windowsHide: true });
  child.stdout.on('data', d => String(d).split('\n').filter(l => l.trim()).forEach(l => log(l)));
  child.stderr.on('data', d => String(d).split('\n').filter(l => l.trim()).forEach(l => log('BŁĄD: ' + l)));
  child.on('exit', (code) => {
    if (code === 43) { log('Program zatrzymany na życzenie.'); process.exit(0); }
    if (code === 42) {
      log('Restart po aktualizacji...');
      const fresh = spawn(process.execPath, [path.join(__dirname, 'launcher.js')], { cwd: __dirname, detached: true, stdio: 'ignore', windowsHide: true });
      fresh.unref();
      process.exit(0);
    }
    if (Date.now() - started > 60000) delay = 2000; else delay = Math.min(delay * 2, 30000);
    log('Program zakończył się (kod ' + code + '), ponowne uruchomienie za ' + Math.round(delay / 1000) + ' s');
    setTimeout(run, delay);
  });
}

// Jeśli program już działa (np. ktoś kliknął ikonkę drugi raz) — nic nie rób
fetch('http://127.0.0.1:3300/api/status', { signal: AbortSignal.timeout(1500) })
  .then(() => { log('Program już działa — nie uruchamiam drugi raz.'); process.exit(0); })
  .catch(() => { log('Start strażnika programu (launcher)'); run(); });
