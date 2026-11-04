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

  const api = { sceneToChannels, intensityMask, previewColor, typeOf, clamp };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Render = api;
})(typeof window !== 'undefined' ? window : globalThis);
