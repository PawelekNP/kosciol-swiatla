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
  const EFFECTS = { breathe: 'Oddychanie', wave: 'Fala', colorwave: 'Przejście kolorów' };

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

  // Modyfikuje tablicę 512 wartości `out` (kanał 1 = indeks 0) wg efektów sceny w chwili tMs.
  // weight 0..1 — siła efektu (np. narastanie przy przejściu scen).
  function applyEffects(snapshot, scene, out, tMs, weight) {
    if (!scene || !scene.data) return out;
    weight = weight === undefined ? 1 : weight;
    const fixtures = [...(snapshot.fixtures || [])].sort((a, b) => a.address - b.address);
    const acrossList = fixtures.filter(f => scene.data[f.id] && scene.data[f.id].fx && scene.data[f.id].fx.across);
    const t = tMs / 1000;
    for (const f of fixtures) {
      const e = scene.data[f.id]; const fx = e && e.fx;
      if (!fx || !EFFECTS[fx.type]) continue;
      const type = typeOf(snapshot, f); const L = layout(type);
      const base = f.address - 1;
      const period = Math.max(0.2, Number(fx.period) || 4);
      const depth = Math.max(0, Math.min(1, (fx.depth === undefined ? 100 : Number(fx.depth)) / 100)) * weight;
      const dir = fx.reverse ? -1 : 1;
      let off = 0, total = 1;
      if (fx.across && acrossList.length > 1) { off = acrossList.indexOf(f); total = acrossList.length; }
      const units = L.segs.length ? L.segs : [null];
      units.forEach((sg, i) => {
        const n = units.length;
        // pozycja segmentu w całej "fali" (0..1)
        const pos = (off + (n > 1 ? i / n : 0)) / total;
        const phaseShift = fx.type === 'breathe' ? (fx.across ? off / total : 0) : pos;
        const wave = 0.5 - 0.5 * Math.cos(2 * Math.PI * (t / period - dir * phaseShift));
        const at = (k) => (k === undefined ? -1 : base + k);
        if (fx.type === 'colorwave' && sg) {
          const c2 = fx.c2 || [0, 0, 0];
          const m = wave * depth;
          [['red', 0], ['green', 1], ['blue', 2]].forEach(([k, j]) => {
            const idx = at(sg[k]); if (idx < 0 || idx > 511) return;
            out[idx] = clamp(out[idx] * (1 - m) + c2[j] * m);
          });
        } else {
          const k = 1 - depth * wave; // breathe/wave: przyciemnianie
          if (sg) ['red', 'green', 'blue', 'white'].forEach(c => { const idx = at(sg[c]); if (idx >= 0 && idx < 512) out[idx] = clamp(out[idx] * k); });
          else if (L.dimmer >= 0 && base + L.dimmer < 512) out[base + L.dimmer] = clamp(out[base + L.dimmer] * k);
        }
      });
    }
    return out;
  }

  function hasEffects(scene) {
    return !!(scene && scene.data && Object.values(scene.data).some(e => e && e.fx && EFFECTS[e.fx.type]));
  }

  const api = { sceneToChannels, intensityMask, previewColor, typeOf, clamp, applyEffects, hasEffects, layout, EFFECTS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Render = api;
})(typeof window !== 'undefined' ? window : globalThis);
