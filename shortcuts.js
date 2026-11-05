// Skróty Windows: autostart programu (i ewentualnie ekranu świateł) + ikonka na pulpicie.
// Działa tylko na Windowsie; na innych systemach nic nie robi.
const { execFile } = require('child_process');
const path = require('path');

const isWin = process.platform === 'win32';
const APPDIR = __dirname;
const ICON = path.join(APPDIR, 'public', 'favicon.ico');
const VBS = path.join(APPDIR, 'start-ukryty.vbs');

function ps(script) {
  return new Promise((resolve) => {
    if (!isWin) return resolve({ ok: false, out: 'nie Windows' });
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { windowsHide: true, timeout: 20000 }, (err, stdout, stderr) => resolve({ ok: !err, out: String(stdout || stderr || (err && err.message) || '').trim() }));
  });
}
const q = (s) => "'" + String(s).replace(/'/g, "''") + "'";

// Ustawia skrót w Autostarcie. screen = true → po włączeniu komputera otwiera się też ekran świateł.
// Przy okazji odświeża ikonkę skrótu na pulpicie.
async function setAutostart(screen) {
  const script = `
$sh = New-Object -ComObject WScript.Shell
$s = $sh.CreateShortcut([Environment]::GetFolderPath('Startup') + '\\Swiatla kosciol.lnk')
$s.TargetPath = 'wscript.exe'
$s.Arguments = '"' + ${q(VBS)} + '"' + ${screen ? "' panel'" : "''"}
$s.WorkingDirectory = ${q(APPDIR)}
$s.IconLocation = ${q(ICON)}
$s.Save()
$dp = [Environment]::GetFolderPath('Desktop') + '\\Swiatla kosciol.lnk'
$d = $sh.CreateShortcut($dp)
$d.TargetPath = 'wscript.exe'
$d.Arguments = '"' + ${q(VBS)} + '" panel'
$d.WorkingDirectory = ${q(APPDIR)}
$d.IconLocation = ${q(ICON)}
$d.Save()
'ok'`;
  return ps(script);
}

// Sprawdza, czy w Autostarcie jest skrót i czy otwiera ekran
async function getAutostart() {
  const r = await ps(`
$p = [Environment]::GetFolderPath('Startup') + '\\Swiatla kosciol.lnk'
if (Test-Path $p) { $s = (New-Object -ComObject WScript.Shell).CreateShortcut($p); 'yes|' + $s.Arguments } else { 'no|' }`);
  if (!r.ok) return { supported: isWin, installed: false, screen: false };
  const [inst, args] = r.out.split('|');
  return { supported: true, installed: inst === 'yes', screen: /panel\s*$/.test(args || '') };
}

module.exports = { setAutostart, getAutostart, isWin };
