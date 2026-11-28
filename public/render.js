// Wspólny kod (przeglądarka + program w kościele): zamiana sceny na wartości kanałów DMX.
//
// Format sceny:  scene.data = { "<id lampy>": { "ch": [v0, v1, ...] } }
// ch[i] to wartość i-tego kanału lampy (licząc od jej adresu), 0..255.

(function (root) {
  function typeOf(snapshot, fixture) {
    return (snapshot.types || []).find(t => t.id === fixture.type_id) || { channels: [] };
  }

  // ---------- GŁOWY (pan / tilt) ----------
  // W scenie zapisujemy położenie "logiczne" (0..1). Przy wysyłaniu do lampy uwzględniamy
  // ustawienia lampy: fixture.opts = { invPan, invTilt, positions: { "Ołtarz": [pan, tilt] } }.
  function ptChannels(type) {
    const r = {};
    type.channels.forEach((c, i) => { if (['pan', 'pan_fine', 'tilt', 'tilt_fine'].includes(c.kind) && r[c.kind] === undefined) r[c.kind] = i; });
    return r;
  }
  function isHead(type) { const p = ptChannels(type); return p.pan !== undefined || p.tilt !== undefined; }
  // odczyt położenia 0..1 z wartości kanałów lampy (ch = tablica wartości od adresu lampy)
  function readPT(pt, ch) {
    const rd = (hi, lo) => hi === undefined ? null : ((ch[hi] || 0) * 256 + (lo === undefined ? 0 : (ch[lo] || 0))) / (lo === undefined ? 255 * 256 : 65535);
    return [rd(pt.pan, pt.pan_fine), rd(pt.tilt, pt.tilt_fine)];
  }
  // zapis położenia 0..1 do tablicy (base = przesunięcie w tablicy)
  function writePT(pt, arr, base, pan, tilt) {
    const wr = (hi, lo, v) => {
      if (hi === undefined || v === null || v === undefined) return;
      v = Math.max(0, Math.min(1, v));
      if (lo === undefined) { arr[base + hi] = Math.round(v * 255); return; }
      const w = Math.round(v * 65535); arr[base + hi] = w >> 8; if (base + lo < 512) arr[base + lo] = w & 255;
    };
    wr(pt.pan, pt.pan_fine, pan); wr(pt.tilt, pt.tilt_fine, tilt);
  }
  function headPos(fixture, entry, type) {
    const pt = ptChannels(type);
    let [pan, tilt] = readPT(pt, (entry && entry.ch) || []);
    const o = fixture.opts || {};
    const saved = entry && entry.pos && o.positions && o.positions[entry.pos];
    if (saved) { pan = saved[0]; tilt = saved[1]; }   // zapisana pozycja (np. "Ołtarz") — zmiana pozycji zmienia wszystkie sceny
    return { pt, pan, tilt };
  }
  // pary kanałów 16-bit (pan + pan dokładnie), żeby przejście scen płynęło bez drgań
  function finePairs(snapshot) {
    const out = [];
    for (const f of (snapshot && snapshot.fixtures) || []) {
      const pt = ptChannels(typeOf(snapshot, f)); const b = f.address - 1;
      if (pt.pan !== undefined && pt.pan_fine !== undefined) out.push([b + pt.pan, b + pt.pan_fine]);
      if (pt.tilt !== undefined && pt.tilt_fine !== undefined) out.push([b + pt.tilt, b + pt.tilt_fine]);
    }
    return out.filter(([h, l]) => h >= 0 && h < 512 && l >= 0 && l < 512);
  }
  const physical = (o, pan, tilt) => [pan === null ? null : (o.invPan ? 1 - pan : pan), tilt === null ? null : (o.invTilt ? 1 - tilt : tilt)];

  // Zwraca tablicę 512 wartości (kanał 1 = indeks 0)
  function sceneToChannels(snapshot, scene) {
    const out = new Array(512).fill(0);
    if (!scene) return out;
    for (const f of snapshot.fixtures || []) {
      const t = typeOf(snapshot, f);
      const e = scene.data && scene.data[f.id];
      const ch = (e && e.ch) || [];
      for (let i = 0; i < t.channels.length; i++) {
        const idx = f.address - 1 + i;
        const v = ch[i] === undefined || ch[i] === null ? (t.channels[i].def || 0) : ch[i];
        if (idx >= 0 && idx < 512) out[idx] = clamp(v);
      }
      if (isHead(t) && e) {
        const h = headPos(f, e, t);
        const [pp, tt] = physical(f.opts || {}, h.pan, h.tilt);
        const tmp = out.slice(f.address - 1, f.address - 1 + t.channels.length);
        writePT(h.pt, tmp, 0, pp, tt);
        tmp.forEach((v, i) => { const idx = f.address - 1 + i; if (idx >= 0 && idx < 512) out[idx] = v; });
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
    if (n === 0 && d !== null) {
      // sam dimmer = biały; z kołem kolorów — kolor z koła
      let wc = [255, 255, 255];
      type.channels.forEach((c, i) => {
        if (c.kind !== 'colorwheel' || !Array.isArray(c.caps)) return;
        const v = ch[i] || 0; const cap = c.caps.find(k => v >= k.min && v <= k.max);
        if (cap && cap.color) wc = hexRgb(cap.color);
      });
      r = wc[0] * d / 255; g = wc[1] * d / 255; b = wc[2] * d / 255; d = null;
    }
    r = Math.min(255, r + w); g = Math.min(255, g + w); b = Math.min(255, b + w);
    if (d !== null) { r = r * d / 255; g = g * d / 255; b = b * d / 255; }
    return [Math.round(r), Math.round(g), Math.round(b)];
  }

  // ---------------- EFEKTY ----------------
  // scene.data[id].fx  = { type, period: s, depth: 0..100, c2: [r,g,b], c2hex, across, reverse, sync }
  // scene.data[id].fx2 = drugi efekt na tej samej lampie (opcjonalnie, liczony po pierwszym)
  // ctx = { bpm, beatOrigin (ms), audioLevel 0..1, audioAt (ms), startedAt (ms — start sceny) }
  const EFFECTS = {
    breathe: 'Oddychanie', wave: 'Fala', colorwave: 'Przejście kolorów', gradient: 'Gradient',
    candle: 'Świeczki', rainbow: 'Tęcza', ocean: 'Fale morskie', aurora: 'Zorza', sunrise: 'Wschód / zachód słońca',
    chase: 'Pościg', bounce: 'Odbijanie', center: 'Od środka', alternate: 'Na zmianę', randomcolor: 'Losowe kolory',
    sparkle: 'Iskrzenie', flash: 'Błysk i wygaszanie', meter: 'Ładowanie', strobe: 'Strobo',
    sound: 'Muzyka — pulsowanie', soundbar: 'Muzyka — słupek',
    circle: 'Koło', eight: 'Ósemka', sway: 'Lewo – prawo', nod: 'Góra – dół', search: 'Szukanie',
    square: 'Kwadrat', triangle: 'Trójkąt', spiral: 'Spirala', zigzag: 'Zygzak', pendulum: 'Wahadło',
    flower: 'Rozeta', cross: 'Na krzyż', ballyhoo: 'Szaleństwo'
  };
  // Animacje ruchu głów (działają tylko na lampach z pan/tilt)
  const MOVE = { circle: 1, eight: 1, sway: 1, nod: 1, search: 1, square: 1, triangle: 1, spiral: 1, zigzag: 1, pendulum: 1, flower: 1, cross: 1, ballyhoo: 1 };
  EFFECTS.palette = 'Przejście kolorów (paleta)';
  // Animacje (ruch i jasność) — do wyboru w panelu w sekcji "Animacja".
  // Efekty kolorowe (tęcza, gradient, zorza…) są teraz w sekcji "Kolor" jako palety; stare sceny z nimi nadal działają.
  const EFFECT_GROUPS = [
    ['Spokojne', ['breathe', 'wave', 'candle', 'sunrise']],
    ['Dynamiczne', ['chase', 'bounce', 'center', 'alternate', 'sparkle', 'flash', 'meter', 'strobe']],
    ['Na żywo (mikrofon)', ['sound', 'soundbar']],
    ['Ruch głów', ['circle', 'eight', 'sway', 'nod', 'cross', 'pendulum', 'square', 'triangle', 'spiral', 'zigzag', 'flower', 'search', 'ballyhoo']]
  ];
  const COLOR_FX = { rainbow: 1, colorwave: 1, gradient: 1, aurora: 1, randomcolor: 1, ocean: 1, palette: 1 };

  // Gotowe palety kolorów (sekcja "Kolor" → "Przejścia kolorów")
  const PALETTES = {
    rainbow: ['Tęcza', ['#ff0000', '#ff8000', '#ffe000', '#00ff00', '#00e0ff', '#0040ff', '#a000ff']],
    worship: ['Uwielbienie', ['#5000ff', '#0040ff', '#c000ff', '#0090ff']],
    ocean: ['Ocean', ['#0030ff', '#00b4dc', '#00ffb4', '#0070ff']],
    aurora: ['Zorza', ['#00ff5a', '#00c8be', '#7828ff', '#00ff96']],
    sunset: ['Zachód słońca', ['#ff3c00', '#ff0050', '#a000c8', '#ff7800']],
    fire: ['Ogień', ['#ff1e00', '#ff6400', '#ffaa00', '#ff3c00']],
    warm: ['Ciepłe', ['#ffb45a', '#ff781e', '#ffc88c', '#ff9640']],
    forest: ['Las', ['#00ff28', '#78ff00', '#00a03c', '#c8ff3c']],
    ice: ['Lód', ['#b4e6ff', '#0096ff', '#ffffff', '#00dcff']],
    pastel: ['Pastele', ['#ff96c8', '#96c8ff', '#c8ffaa', '#ffe696', '#d2a0ff']],
    xmas: ['Święta', ['#ff0000', '#ffb428', '#00c828']],
    party: ['Impreza', ['#ff0000', '#ff7800', '#ffdc00', '#00ff00', '#00dcff', '#003cff', '#aa00ff', '#ff0096']],
  };
  const PAL_MODES = { flow: 'Płynie', together: 'Razem', jump: 'Skokami', random: 'Losowo' };
  function hexRgb(h) { h = String(h || '').replace('#', ''); if (h.length !== 6) return [255, 255, 255]; return [0, 2, 4].map(i => parseInt(h.substr(i, 2), 16) || 0); }
  function paletteOf(fx) {
    const list = fx.pal === 'custom' && Array.isArray(fx.colors) && fx.colors.length ? fx.colors : (PALETTES[fx.pal] || PALETTES.rainbow)[1];
    return list.map(hexRgb);
  }
  // Efekty, które potrzebują drugiego koloru
  const NEEDS_C2 = { colorwave: '#8a2be2', gradient: '#8a2be2', ocean: '#00b4c8' };
  // Efekty, które nie mają tempa
  const NO_TEMPO = { sound: 1, soundbar: 1 };
  // Wolno/średnio/szybko w rytmie: ile uderzeń na cykl
  function beatsFor(period) { return period >= 6 ? 4 : period >= 3 ? 2 : 1; }

  // Pseudolosowość powtarzalna (ta sama w panelu i w kościele)
  function hash(a, b) { let h = (a * 374761393 + b * 668265263) | 0; h = (h ^ (h >>> 13)) * 1274126177; h = h ^ (h >>> 16); return ((h >>> 0) % 100000) / 100000; }
  function smoothNoise(seed, x) { const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f); return hash(seed, i) * (1 - u) + hash(seed, i + 1) * u; }
  function hsv(h) { const i = Math.floor(h * 6), f = h * 6 - i, q = 1 - f; const m = [[1, f, 0], [q, 1, 0], [0, 1, f], [0, q, 1], [f, 0, 1], [1, 0, q]][((i % 6) + 6) % 6]; return m; }
  const frac = (x) => x - Math.floor(x);
  const c01 = (x) => x < 0 ? 0 : x > 1 ? 1 : x;
  const band = (phase, pos, width) => { let d = Math.abs(frac(phase) - pos); d = Math.min(d, 1 - d); return Math.max(0, 1 - d / width); };
  const mix3 = (a, b, m) => [a[0] + (b[0] - a[0]) * m, a[1] + (b[1] - a[1]) * m, a[2] + (b[2] - a[2]) * m];
  const AURORA = [[0, 255, 90], [0, 200, 190], [120, 40, 255], [0, 255, 90]];
  const RANDOM = [[255, 0, 0], [255, 120, 0], [255, 220, 0], [0, 255, 0], [0, 220, 255], [0, 60, 255], [170, 0, 255], [255, 0, 150]];
  const WARM = [255, 90, 10];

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
  const WHOLE = { breathe: 1, sunrise: 1, flash: 1, strobe: 1, sound: 1 }; // całe lampy naraz (bez fali po segmentach)

  function validFx(fx) { return !!(fx && EFFECTS[fx.type]); }

  // Jeden efekt dla jednego segmentu → { k: mnożnik jasności, col: kolor do wmieszania, m: ile, scale: w jasności sceny }
  function fxValue(fx, pos, p, seed, parity, tMs, ctx, depth) {
    const dir = fx.reverse ? -1 : 1;
    let period = Math.max(0.2, Number(fx.period) || 4);
    let tAbs = tMs / 1000, t = tAbs;
    if (fx.sync && ctx.bpm > 0) {                 // w rytm: okres = uderzenia, czas liczony od "tap"
      period = beatsFor(period) * 60 / ctx.bpm;
      t = (tMs - (ctx.beatOrigin || 0)) / 1000;
    }
    const wave = 0.5 - 0.5 * Math.cos(2 * Math.PI * (t / period - dir * pos));
    const r = { k: 1, col: null, m: 0, scale: false };
    switch (fx.type) {
      case 'breathe': case 'wave': r.k = 1 - depth * wave; break;
      case 'colorwave': r.col = fx.c2 || [0, 0, 0]; r.m = wave * depth; break;
      case 'gradient': {
        // spokojnie przesuwające się przejście kolor sceny ↔ 2. kolor wzdłuż sali
        const g = 0.5 - 0.5 * Math.cos(2 * Math.PI * (pos * 0.5 - dir * t / (period * 4)));
        r.col = fx.c2 || [0, 0, 0]; r.m = g * depth; break;
      }
      case 'candle': r.k = 1 - depth * 0.7 * Math.pow(smoothNoise(seed, tAbs * 8 / period), 1.6); break;
      case 'rainbow': r.col = hsv(frac(dir * pos * 0.85 - t / period)).map(v => v * 255); r.m = depth; r.scale = true; break;
      case 'ocean': {
        const w1 = Math.cos(2 * Math.PI * (t / period - dir * pos));
        const w2 = Math.cos(2 * Math.PI * (t / (period * 1.7) + dir * pos * 1.6 + 0.3));
        const v = 0.5 + 0.25 * (w1 + w2);
        r.col = fx.c2 || [0, 180, 200]; r.m = v * depth * 0.8; r.k = 1 - depth * 0.45 * (1 - v); break;
      }
      case 'aurora': {
        const n = smoothNoise(7, pos * 3 + dir * t / (period * 1.5));
        const x = n * 3, i = Math.min(2, Math.floor(x));
        r.col = mix3(AURORA[i], AURORA[i + 1], x - i); r.m = depth; r.scale = true;
        r.k = 1 - depth * 0.5 * smoothNoise(11, pos * 2 - t / period); break;
      }
      case 'sunrise': {
        // od zapalenia sceny: wolno ≈ 5 min, średnio ≈ 2,5 min, szybko ≈ 1 min; "w drugą stronę" = zachód
        const dur = Math.max(30, (Number(fx.period) || 4) * 37.5);
        const el = ctx.startedAt ? (tMs - ctx.startedAt) / 1000 : dur;
        let lv = c01(el / dur); if (fx.reverse) lv = 1 - lv;
        lv = lv * lv * (3 - 2 * lv);
        r.k = 1 - depth * (1 - lv); r.col = WARM; r.m = depth * 0.7 * (1 - lv); r.scale = true; break;
      }
      case 'chase': r.k = (1 - depth) + depth * band(t / period * dir, pos, 0.14); break;
      case 'bounce': { const tri = 1 - Math.abs(1 - 2 * frac(t / period)); const ph = dir > 0 ? tri : 1 - tri; r.k = (1 - depth) + depth * band(ph, pos, 0.14); break; }
      case 'center': {
        const pc = Math.abs(pos - 0.5) * 2;   // 0 = środek, 1 = brzegi
        r.k = (1 - depth) + depth * band(t / period * dir, pc, 0.22); break;
      }
      case 'alternate': {
        const v = c01(0.5 + 2 * Math.cos(2 * Math.PI * t / period));  // szybkie, miękkie przełączenie
        r.k = 1 - depth * (1 - (parity ? v : 1 - v)); break;
      }
      case 'randomcolor': {
        const x = t / period, step = Math.floor(x), f = frac(x);
        const c1 = RANDOM[Math.floor(hash(seed, step) * 8)], c0 = RANDOM[Math.floor(hash(seed, step - 1) * 8)];
        r.col = f < 0.2 ? mix3(c0, c1, f / 0.2) : c1; r.m = depth; r.scale = true; break;
      }
      case 'sparkle': { const step = Math.floor(tAbs * 8 / period * 3); if (hash(seed, step) < 0.12) { r.col = [255, 255, 255]; r.m = depth; } break; }
      case 'flash': r.k = (1 - depth) + depth * Math.exp(-frac(t / period) * 5); break;
      case 'meter': { const pp = dir > 0 ? pos : 1 - pos; r.k = pp <= frac(t / period) + 0.001 ? 1 : 1 - depth; break; }
      case 'strobe': { const hz = Math.min(12, 12 / period); r.k = frac(t * hz) < 0.25 ? 1 : 1 - depth; break; }
      case 'palette': {
        const cols = paletteOf(fx), n = cols.length;
        const mode = fx.mode || 'flow';
        if (mode === 'jump' || mode === 'random') {
          // zmiana koloru co "tempo" (w rytmie: co 4 / 2 / 1 uderzenie), krótkie płynne przejście
          const x = t / period, step = Math.floor(x), f = frac(x);
          const pick = (st) => mode === 'random' ? cols[Math.floor(hash(seed, st) * n)] : cols[((st % n) + n) % n];
          r.col = f < 0.15 ? mix3(pick(step - 1), pick(step), f / 0.15) : pick(step);
        } else {
          // płynne przejście przez wszystkie kolory palety; jeden kolor ≈ "tempo"
          const x = frac((mode === 'together' ? 0 : pos * (fx.across ? 1 : 0.5)) - dir * t / (period * n)) * n;
          const i = Math.floor(x) % n;
          r.col = mix3(cols[i], cols[(i + 1) % n], x - Math.floor(x));
        }
        r.m = depth; r.scale = true; break;
      }
      case 'sound': case 'soundbar': {
        const fresh = ctx.audioAt && (Date.now() - ctx.audioAt) < 1500;
        if (!fresh) break;                      // brak mikrofonu → lampy świecą normalnie
        const lv = c01(Number(ctx.audioLevel) || 0);
        if (fx.type === 'sound') r.k = (1 - depth) + depth * lv;
        else { const pp = dir > 0 ? pos : 1 - pos; r.k = pp <= lv ? 1 : 1 - depth; }
        break;
      }
    }
    return r;
  }

  // Modyfikuje tablicę 512 wartości `out` (kanał 1 = indeks 0) wg efektów sceny w chwili tMs.
  // weight 0..1 — siła efektu (np. narastanie przy przejściu scen).
  // Fala liczona jest WEDŁUG POŁOŻENIA W POZIOMIE (plan sali + kolumna segmentu),
  // więc płynie przez salę od lewej do prawej, a rzędy jednej kolumny zmieniają się razem.
  function applyEffects(snapshot, scene, out, tMs, weight, ctx) {
    if (!scene || !scene.data) return out;
    weight = weight === undefined || weight === null ? 1 : weight;
    ctx = ctx || {};
    const fixtures = [...(snapshot.fixtures || [])].sort((a, b) => (a.pos_x || 0) - (b.pos_x || 0) || a.address - b.address);
    const done = new Uint8Array(512); // lampy-bliźniaki (ten sam adres) — efekt tylko raz na kanał
    // zakres X dla lamp z opcją "przez wszystkie lampy" (osobno dla każdego rodzaju efektu)
    const span = {};
    for (const f of fixtures) {
      const e = scene.data[f.id]; if (!e) continue;
      for (const fx of [e.cfx, e.fx, e.fx2]) {
        if (!validFx(fx) || !fx.across) continue;
        const x = Number(f.pos_x) || 0;
        const sp = span[fx.type] = span[fx.type] || { min: Infinity, max: -Infinity };
        sp.min = Math.min(sp.min, x - PANEL_W / 2); sp.max = Math.max(sp.max, x + PANEL_W / 2);
      }
    }
    const moveIdx = {};
    fixtures.forEach((f, fi) => {
      const e = scene.data[f.id]; if (!e) return;
      const list = [e.cfx, e.fx, e.fx2].filter(validFx);   // najpierw kolor, potem animacje
      if (!list.length) return;
      const type = typeOf(snapshot, f); const L = layout(type);
      const base = f.address - 1;
      const fx0 = Number(f.pos_x) || 0;
      // ruch głów
      const moves = list.filter(fx => MOVE[fx.type]);
      if (moves.length && isHead(type)) applyMove(f, type, moves, out, tMs, ctx, weight, fi, span, moveIdx, done);
      const units = L.segs.length ? L.segs : [null];
      const n = units.length;
      units.forEach((sg, i) => {
        const at = (k) => (k === undefined ? -1 : base + k);
        // kanały tego segmentu
        const idxs = sg ? ['red', 'green', 'blue', 'white'].map(c => at(sg[c])).filter(x => x >= 0 && x < 512)
          : (L.dimmer >= 0 && base + L.dimmer < 512 ? [base + L.dimmer] : []);
        if (!idxs.length || idxs.some(x => done[x])) return;
        const p = segPos(type, i, n);
        const seed = (f.address * 131 + i * 17) | 0;
        const parity = (p.col + p.row + fi) % 2;
        for (const fx of list) {
          const depth = c01((fx.depth === undefined ? 100 : Number(fx.depth)) / 100) * weight;
          const sp = fx.across ? span[fx.type] : null;
          let pos;
          if (sp && sp.max > sp.min) {
            const x = WHOLE[fx.type] ? fx0 : fx0 - PANEL_W / 2 + (p.col + 0.5) / p.cols * PANEL_W;
            pos = (x - sp.min) / (sp.max - sp.min);
          } else {
            pos = WHOLE[fx.type] ? 0 : (p.cols > 1 ? p.col / p.cols : 0);
          }
          const r = fxValue(fx, pos, p, seed, parity, tMs, ctx, depth);
          if (sg) {
            if (r.col && r.m > 0) {
              let scale = 1;
              if (r.scale) { const b = Math.max(out[at(sg.red)] || 0, out[at(sg.green)] || 0, out[at(sg.blue)] || 0); scale = b / 255; }
              [['red', 0], ['green', 1], ['blue', 2]].forEach(([kk, j]) => {
                const idx = at(sg[kk]); if (idx < 0 || idx > 511) return;
                out[idx] = out[idx] * (1 - r.m) + r.col[j] * scale * r.m;
              });
            }
            if (r.k !== 1) idxs.forEach(x => { out[x] = out[x] * r.k; });
          } else if (r.k !== 1) {
            // lampa bez kolorów — działa tylko jasność
            idxs.forEach(x => { out[x] = out[x] * r.k; });
          }
        }
        idxs.forEach(x => { out[x] = clamp(out[x]); done[x] = 1; });
      });
    });
    return out;
  }

  function applyMove(f, type, moves, out, tMs, ctx, weight, fi, span, moveIdx, done) {
    const pt = ptChannels(type); const base = f.address - 1; const o = f.opts || {};
    const hiIdx = [pt.pan, pt.tilt].filter(x => x !== undefined).map(x => base + x);
    if (!hiIdx.length || hiIdx.some(x => x < 0 || x > 511 || done[x])) return;
    // odczyt fizycznej pozycji → logiczna
    const cur = out.slice(base, base + type.channels.length);
    let [pan, tilt] = readPT(pt, cur);
    if (pan !== null && o.invPan) pan = 1 - pan;
    if (tilt !== null && o.invTilt) tilt = 1 - tilt;
    for (const fx of moves) {
      const k = moveIdx[fx.type] = (moveIdx[fx.type] || 0) + 1;     // która to głowa z tym ruchem (1, 2, …)
      const depth = c01((fx.depth === undefined ? 60 : Number(fx.depth)) / 100) * weight;
      const amp = 0.15 * depth;                                       // "mocno" = ±15% zakresu obrotu
      let period = Math.max(0.5, Number(fx.period) || 4) * 1.5;       // ruch wolniej niż światło
      let t = tMs / 1000;
      if (fx.sync && ctx.bpm > 0) { period = beatsFor(Number(fx.period) || 4) * 2 * 60 / ctx.bpm; t = (tMs - (ctx.beatOrigin || 0)) / 1000; }
      const sp = fx.across ? span[fx.type] : null;
      const pos = sp && sp.max > sp.min ? ((Number(f.pos_x) || 0) - sp.min) / (sp.max - sp.min) : 0;
      const dir = fx.reverse ? -1 : 1;
      const ph = 2 * Math.PI * (dir * t / period - pos * 0.5);
      let dp = 0, dt = 0;
      switch (fx.type) {
        case 'circle': dp = Math.sin(ph); dt = Math.cos(ph); break;
        case 'eight': dp = Math.sin(ph); dt = 0.6 * Math.sin(2 * ph); break;
        case 'sway': dp = Math.sin(ph); break;
        case 'nod': dt = Math.sin(ph); break;
        case 'search': { const sd = (f.address * 31) | 0; dp = 2 * smoothNoise(sd, t / period) - 1; dt = 2 * smoothNoise(sd + 7, t / period) - 1; break; }
        case 'square': case 'triangle': {
          // po obwodzie wielokąta (stała prędkość)
          const P = fx.type === 'square' ? [[-1, -1], [1, -1], [1, 1], [-1, 1]] : [[0, -1], [1, 1], [-1, 1]];
          const u = frac(ph / (2 * Math.PI)) * P.length, i = Math.floor(u), f2 = u - i, a = P[i], b = P[(i + 1) % P.length];
          dp = a[0] + (b[0] - a[0]) * f2; dt = a[1] + (b[1] - a[1]) * f2; break;
        }
        case 'spiral': { const r = 0.5 - 0.5 * Math.cos(ph / 4); dp = r * Math.sin(ph); dt = r * Math.cos(ph); break; }
        case 'zigzag': { const tri = (x) => 1 - 4 * Math.abs(frac(x) - 0.5); dp = tri(ph / (2 * Math.PI) + 0.25); dt = tri(ph / (2 * Math.PI) * 4); break; }
        case 'pendulum': { const sn = Math.sin(ph); dp = Math.tanh(2.2 * sn) / Math.tanh(2.2); dt = 0.35 - 0.7 * (1 - dp * dp); break; }
        case 'flower': { const r = Math.cos(3 * ph); dp = r * Math.cos(ph); dt = r * Math.sin(ph); break; }
        case 'cross': dp = Math.sin(ph); dt = Math.sin(ph); break;
        case 'ballyhoo': dp = Math.sin(ph) * Math.cos(ph * 0.37); dt = Math.sin(ph * 1.7 + 1); break;
      }
      if (fx.mirror && k % 2 === 0) dp = -dp;                        // lustrzane odbicie co drugiej głowy
      if (Array.isArray(fx.area) && fx.area.length === 4) {
        // ruch tylko w wybranym obszarze (prostokąt na polu celowania): wzór wypełnia cały obszar
        const [x0, y0, x1, y1] = fx.area;
        if (pan !== null) pan = c01((x0 + x1) / 2 + dp * Math.abs(x1 - x0) / 2);
        if (tilt !== null) tilt = c01((y0 + y1) / 2 + dt * Math.abs(y1 - y0) / 2);
      } else {
        if (pan !== null) pan = c01(pan + dp * amp);
        if (tilt !== null) tilt = c01(tilt + dt * amp);
      }
    }
    const [pp, tt] = physical(o, pan, tilt);
    writePT(pt, cur, 0, pp, tt);
    cur.forEach((v, i) => { const idx = base + i; if (idx >= 0 && idx < 512) out[idx] = v; });
    hiIdx.forEach(x => { done[x] = 1; });
  }

  function hasEffects(scene) {
    return !!(scene && scene.data && Object.values(scene.data).some(e => e && (validFx(e.cfx) || validFx(e.fx) || validFx(e.fx2))));
  }
  function usesSound(scene) {
    return !!(scene && scene.data && Object.values(scene.data).some(e => e && [e.fx, e.fx2].some(f => f && (f.type === 'sound' || f.type === 'soundbar'))));
  }
  function usesBeat(scene) {
    return !!(scene && scene.data && Object.values(scene.data).some(e => e && [e.cfx, e.fx, e.fx2].some(f => validFx(f) && f.sync)));
  }

  const api = { sceneToChannels, intensityMask, previewColor, typeOf, clamp, applyEffects, hasEffects, usesSound, usesBeat, layout, segPos, EFFECTS, EFFECT_GROUPS, MOVE, isHead, finePairs, ptChannels, readPT, writePT, headPos, hexRgb, NEEDS_C2, NO_TEMPO, beatsFor, PALETTES, PAL_MODES, COLOR_FX, paletteOf };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Render = api;
})(typeof window !== 'undefined' ? window : globalThis);
