// Wspólny kod (przeglądarka + program w kościele): zamiana sceny na wartości kanałów DMX.
//
// Format sceny:  scene.data = { "<id lampy>": { "ch": [v0, v1, ...] } }
// ch[i] to wartość i-tego kanału lampy (licząc od jej adresu), 0..255.

(function (root) {
  function typeOf(snapshot, fixture) {
    return (snapshot.types || []).find(t => t.id === fixture.type_id) || { channels: [] };
  }

  // Zwraca tablicę 512 wartości (kanał 1 = indeks 0)
  function sceneToChannels(snapshot, scene) {
    const out = new Array(512).fill(0);
    if (!scene) return out;
    for (const f of snapshot.fixtures || []) {
      const t = typeOf(snapshot, f);
      const ch = (scene.data && scene.data[f.id] && scene.data[f.id].ch) || [];
      for (let i = 0; i < t.channels.length; i++) {
        const idx = f.address - 1 + i;
        if (idx >= 0 && idx < 512) out[idx] = clamp(ch[i] || 0);
      }
    }
    return out;
  }

  // Kanały, które są "jasnością" (dimmer, kolory) — skalowane przez master.
  // Pozostałe (np. pan/tilt, strobo, tryby) master zostawia w spokoju.
  function intensityMask(snapshot) {
    const mask = new Array(512).fill(false);
    const scaled = ['dimmer', 'red', 'green', 'blue', 'white', 'amber', 'uv'];
    for (const f of snapshot.fixtures || []) {
      const t = typeOf(snapshot, f);
      t.channels.forEach((c, i) => {
        const idx = f.address - 1 + i;
        if (idx >= 0 && idx < 512 && scaled.includes(c.kind)) mask[idx] = true;
      });
    }
    return mask;
  }

  function clamp(v) { v = Math.round(Number(v) || 0); return v < 0 ? 0 : v > 255 ? 255 : v; }

  // Kolor (r,g,b 0..255) dla podglądu lampy w scenie
  function previewColor(type, ch) {
    ch = ch || [];
    let r = 0, g = 0, b = 0, w = 0, d = null, n = 0;
    type.channels.forEach((c, i) => {
      const v = ch[i] || 0;
      if (c.kind === 'red') { r += v; n++; }
      if (c.kind === 'green') g += v;
      if (c.kind === 'blue') b += v;
      if (c.kind === 'white') w = Math.max(w, v);
      if (c.kind === 'dimmer') d = v;
    });
    const segs = Math.max(1, n);
    r = r / segs; g = g / segs; b = b / segs;
    if (n === 0 && d !== null) { r = g = b = d; d = null; } // sam dimmer = biały
    r = Math.min(255, r + w); g = Math.min(255, g + w); b = Math.min(255, b + w);
    if (d !== null) { r = r * d / 255; g = g * d / 255; b = b * d / 255; }
    return [Math.round(r), Math.round(g), Math.round(b)];
  }

  // ---------------- EFEKTY ----------------
  // scene.data[id].fx = { type: 'breathe'|'wave'|'colorwave', period: s, depth: 0..100,
  //                       c2: [r,g,b] (drugi kolor, już z jasnością), across: bool, reverse: bool }
  const EFFECTS = {
    breathe: 'Oddychanie', wave: 'Fala', colorwave: 'Przejście kolorów', candle: 'Świeczki', rainbow: 'Tęcza',
    chase: 'Pościg', bounce: 'Odbijanie', sparkle: 'Iskrzenie', strobe: 'Strobo'
  };
  // Grupy do wyboru w panelu
  const EFFECT_GROUPS = [
    ['Spokojne', ['breathe', 'wave', 'colorwave', 'candle', 'rainbow']],
    ['Dynamiczne', ['chase', 'bounce', 'sparkle', 'strobe']]
  ];

  // Pseudolosowość powtarzalna (ta sama w panelu i w kościele)
  function hash(a, b) { let h = (a * 374761393 + b * 668265263) | 0; h = (h ^ (h >>> 13)) * 1274126177; h = h ^ (h >>> 16); return ((h >>> 0) % 100000) / 100000; }
  function smoothNoise(seed, x) { const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f); return hash(seed, i) * (1 - u) + hash(seed, i + 1) * u; }
  function hsv(h) { const i = Math.floor(h * 6), f = h * 6 - i, q = 1 - f; const m = [[1, f, 0], [q, 1, 0], [0, 1, f], [0, q, 1], [f, 0, 1], [1, 0, q]][((i % 6) + 6) % 6]; return m; }
  const frac = (x) => x - Math.floor(x);
  const band = (phase, pos, width) => { let d = Math.abs(frac(phase) - pos); d = Math.min(d, 1 - d); return Math.max(0, 1 - d / width); };

  // Segmenty lampy: [{r,g,b}] indeksy kanałów; plus dimmer
  function layout(type) {
    const segs = {}; let dimmer = -1;
    type.channels.forEach((c, i) => {
      if (['red', 'green', 'blue', 'white'].includes(c.kind)) {
        const s = c.segment || 1; segs[s] = segs[s] || {}; segs[s][c.kind] = i;
      } else if (c.kind === 'dimmer' && dimmer < 0) dimmer = i;
    });
    return { segs: Object.keys(segs).sort((a, b) => a - b).map(k => segs[k]), dimmer };
  }

  // Układ segmentów na lampie: type.layout = { cols, rows, order: 'rows' | 'snake' }
  //  rows  — każdy rząd od lewej do prawej
  //  snake — rzędy na zmianę: L→P, P→L, ... (tak jak panele 200W)
  // Zwraca dla segmentu nr i (0..n-1) jego kolumnę i rząd.
  function segPos(type, i, n) {
    const lay = type.layout || {};
    const cols = Math.max(1, Number(lay.cols) || n), rows = Math.max(1, Number(lay.rows) || Math.ceil(n / cols));
    let row = Math.floor(i / cols), col = i % cols;
    if (lay.order === 'snake' && row % 2 === 1) col = cols - 1 - col;
    return { col, row, cols, rows: Math.max(rows, row + 1) };
  }

  const PANEL_W = 0.06; // szerokość lampy na planie sali (w skali 0..1), do rozłożenia kolumn segmentów

  // Modyfikuje tablicę 512 wartości `out` (kanał 1 = indeks 0) wg efektów sceny w chwili tMs.
  // weight 0..1 — siła efektu (np. narastanie przy przejściu scen).
  // Fala liczona jest WEDŁUG POŁOŻENIA W POZIOMIE (plan sali + kolumna segmentu),
  // więc płynie przez salę od lewej do prawej, a rzędy jednej kolumny zmieniają się razem.
  function applyEffects(snapshot, scene, out, tMs, weight) {
    if (!scene || !scene.data) return out;
    weight = weight === undefined ? 1 : weight;
    const fixtures = [...(snapshot.fixtures || [])].sort((a, b) => (a.pos_x || 0) - (b.pos_x || 0) || a.address - b.address);
    const t = tMs / 1000;
    const done = new Uint8Array(512); // lampy-bliźniaki (ten sam adres) — efekt tylko raz na kanał
    // zakres X dla lamp z opcją "przez wszystkie lampy" (osobno dla każdego rodzaju efektu)
    const span = {};
    for (const f of fixtures) {
      const e = scene.data[f.id]; const fx = e && e.fx;
      if (!fx || !fx.across || !EFFECTS[fx.type]) continue;
      const x = Number(f.pos_x) || 0;
      const sp = span[fx.type] = span[fx.type] || { min: Infinity, max: -Infinity };
      sp.min = Math.min(sp.min, x - PANEL_W / 2); sp.max = Math.max(sp.max, x + PANEL_W / 2);
    }
    for (const f of fixtures) {
      const e = scene.data[f.id]; const fx = e && e.fx;
      if (!fx || !EFFECTS[fx.type]) continue;
      const type = typeOf(snapshot, f); const L = layout(type);
      const base = f.address - 1;
      const period = Math.max(0.2, Number(fx.period) || 4);
      const depth = Math.max(0, Math.min(1, (fx.depth === undefined ? 100 : Number(fx.depth)) / 100)) * weight;
      const dir = fx.reverse ? -1 : 1;
      const sp = fx.across ? span[fx.type] : null;
      const fx0 = Number(f.pos_x) || 0;
      const units = L.segs.length ? L.segs : [null];
      const n = units.length;
      units.forEach((sg, i) => {
        const p = segPos(type, i, n);
        // pozycja tego segmentu w fali (0..1)
        let pos;
        if (sp && sp.max > sp.min) {
          const x = fx.type === 'breathe' ? fx0 : fx0 - PANEL_W / 2 + (p.col + 0.5) / p.cols * PANEL_W;
          pos = (x - sp.min) / (sp.max - sp.min);
        } else {
          pos = fx.type === 'breathe' ? 0 : (p.cols > 1 ? p.col / p.cols : 0);
        }
        const wave = 0.5 - 0.5 * Math.cos(2 * Math.PI * (t / period - dir * pos));
        const at = (k) => (k === undefined ? -1 : base + k);
        const seed = (f.address * 131 + i * 17) | 0;
        // Każdy efekt daje: k = mnożnik jasności (0..1) albo col = kolor do wmieszania (m = ile)
        let k = 1, col = null, m = 0;
        switch (fx.type) {
          case 'breathe': case 'wave': k = 1 - depth * wave; break;
          case 'colorwave': col = fx.c2 || [0, 0, 0]; m = wave * depth; break;
          case 'candle': k = 1 - depth * 0.7 * Math.pow(smoothNoise(seed, t * 8 / period), 1.6); break;
          case 'rainbow': {
            const h = hsv(frac(dir * pos * 0.85 - t / period));
            col = h.map(v => v * 255); m = depth; col.__scaleToBase = true; break;
          }
          case 'chase': k = (1 - depth) + depth * band(t / period * dir, pos, 0.14); break;
          case 'bounce': { const tri = 1 - Math.abs(1 - 2 * frac(t / period)); const ph = dir > 0 ? tri : 1 - tri; k = (1 - depth) + depth * band(ph, pos, 0.14); break; }
          case 'sparkle': { const step = Math.floor(t * 8 / period * 3); if (hash(seed, step) < 0.12) { col = [255, 255, 255]; m = depth; } break; }
          case 'strobe': { const hz = 12 / period; k = frac(t * hz) < 0.25 ? 1 : 1 - depth; break; }
        }
        if (col && sg) {
          // tęcza: kolor w jasności sceny
          let scale = 1;
          if (col.__scaleToBase) { const b = Math.max(out[at(sg.red)] || 0, out[at(sg.green)] || 0, out[at(sg.blue)] || 0); scale = b / 255; }
          [['red', 0], ['green', 1], ['blue', 2]].forEach(([kk, j]) => {
            const idx = at(sg[kk]); if (idx < 0 || idx > 511 || done[idx]) return;
            out[idx] = clamp(out[idx] * (1 - m) + col[j] * scale * m); done[idx] = 1;
          });
        } else {
          if (col && !sg) k = 1; // lampa bez kolorów — efekt kolorowy nic nie robi
          if (sg) ['red', 'green', 'blue', 'white'].forEach(c => { const idx = at(sg[c]); if (idx >= 0 && idx < 512 && !done[idx]) { out[idx] = clamp(out[idx] * k); done[idx] = 1; } });
          else { const idx = base + L.dimmer; if (L.dimmer >= 0 && idx < 512 && !done[idx]) { out[idx] = clamp(out[idx] * k); done[idx] = 1; } }
        }
      });
    }
    return out;
  }

  function hasEffects(scene) {
    return !!(scene && scene.data && Object.values(scene.data).some(e => e && e.fx && EFFECTS[e.fx.type]));
  }

  const api = { sceneToChannels, intensityMask, previewColor, typeOf, clamp, applyEffects, hasEffects, layout, segPos, EFFECTS, EFFECT_GROUPS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Render = api;
})(typeof window !== 'undefined' ? window : globalThis);
