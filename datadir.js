// Stałe miejsce na ustawienia i kopię scen — niezależne od folderu programu,
// żeby aktualizacja (nowy ZIP w innym folderze) nie kasowała logowania i interfejsu.
//   Windows: C:\Users\<nazwa>\AppData\Roaming\SwiatlaKosciol
const fs = require('fs');
const path = require('path');
const os = require('os');

const DATA_DIR = process.env.SWIATLA_DATA_DIR ||
  (process.env.APPDATA ? path.join(process.env.APPDATA, 'SwiatlaKosciol') : path.join(os.homedir(), '.swiatla-kosciol'));
fs.mkdirSync(DATA_DIR, { recursive: true });

// jednorazowe przeniesienie plików ze starego miejsca (folder programu)
for (const f of ['config.json', 'snapshot.json']) {
  const oldP = path.join(__dirname, f), newP = path.join(DATA_DIR, f);
  try { if (fs.existsSync(oldP) && !fs.existsSync(newP)) fs.copyFileSync(oldP, newP); } catch {}
}

module.exports = { DATA_DIR, dataFile: (name) => path.join(DATA_DIR, name) };
