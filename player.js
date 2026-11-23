// Odtwarzanie scen: płynne przejścia, master, ręczne nadpisania z testera kanałów.
//
// Przejście miesza dwie "warstwy": to, co świeciło (A) i nową scenę (B).
// Każda warstwa to wartości sceny + jej efekt liczony na bieżąco, więc przy zmianie sceny
// nic nie skacze — zaczynamy dokładnie od tego, co w tej chwili świeci (także w trakcie efektu).

const Render = require('./public/render.js');

const TICK_MS = 25;
const ZERO = () => new Array(512).fill(0);

class Player {
  constructor(dmx) {
    this.dmx = dmx;
    this.snapshot = null;
    this.mask = new Array(512).fill(false);
    this.master = 100;                        // %
    this.manual = new Map();                  // kanał -> wartość (tester / ręczne)
    this.activeSceneId = null;
    this.previewing = false;
    this.layerA = { base: ZERO(), scene: null, snap: null };  // to, co było
    this.layerB = { base: ZERO(), scene: null, snap: null };  // to, do czego przechodzimy
    this.fadeStart = 0; this.fadeMs = 0;
    this.out = ZERO();                        // to, co świeci (przed masterem)
    // Rytm i dźwięk dla efektów
    this.bpm = 0; this.beatOrigin = 0; this.taps = [];
    this.audioLevel = 0; this.audioAt = 0;
    // Światło na sali: lampy oznaczone w panelu (opts.house). Suwak nadpisuje poziom ze sceny
    // do czasu włączenia kolejnej sceny / wygaszenia.
    this.house = null;        // docelowy poziom 0..1 (null = jak w scenie)
    this.houseCur = null;     // poziom wygładzony (płynny ruch suwaka)
    this.houseCh = [];        // [{ idx, kind: 'dim'|'rgb' }]
    setInterval(() => this._tick(), TICK_MS);
  }

  setSnapshot(snap) {
    this.snapshot = snap;
    this.houseCh = houseChannels(snap);
    if (!this.previewing) this.mask = Render.intensityMask(snap || {});
    // jeśli aktywna scena nadal istnieje — odśwież ją (np. po zmianie w panelu)
    if (this.activeSceneId && !this.previewing) {
      const sc = this._scene(this.activeSceneId);
      if (sc) this._switchTo(this._layer(sc, snap), 500);
      else this.activeSceneId = null;
    }
  }

  scenes() { return (this.snapshot && this.snapshot.scenes) || []; }
  _scene(id) { return this.scenes().find(s => s.id === id); }
  _layer(scene, snap) { snap = snap || this.snapshot || {}; return { base: Render.sceneToChannels(snap, scene), scene, snap }; }

  play(id, fadeOverrideMs) {
    const sc = this._scene(id);
    if (!sc) return false;
    if (this.previewing) { this.previewing = false; this.mask = Render.intensityMask(this.snapshot || {}); }
    this.manual.clear();
    this.activeSceneId = id;
    this._releaseHouse();
    const fade = fadeOverrideMs !== undefined ? fadeOverrideMs : (sc.fade_ms || 0);
    this._switchTo(this._layer(sc), fade);
    return true;
  }

  blackout(fadeMs = 0) {
    this.manual.clear();
    this._releaseHouse();
    this.activeSceneId = null;
    this._switchTo({ base: ZERO(), scene: null, snap: null }, fadeMs);
  }

  // Podgląd z edytora (nie zmienia aktywnej sceny)
  preview(scene, snap) {
    this.previewing = true;
    this.manual.clear();
    this.mask = Render.intensityMask(snap || this.snapshot || {});
    this._switchTo(this._layer(scene, snap), 120);
  }
  stopPreview() {
    if (!this.previewing) return;
    this.previewing = false;
    this.mask = Render.intensityMask(this.snapshot || {});
    const sc = this.activeSceneId ? this._scene(this.activeSceneId) : null;
    this._switchTo(sc ? this._layer(sc) : { base: ZERO(), scene: null, snap: null }, 600);
  }

  // ---- światło na sali ----
  setHouse(pct) {
    if (!this.houseCh.length) return null;
    const v = Math.max(0, Math.min(100, Number(pct) || 0)) / 100;
    if (this.house === null) this.houseCur = this.houseLevel();   // start od tego, co świeci
    this.house = v;
    return Math.round(v * 100);
  }
  // wróć do poziomu ze sceny (płynnie)
  _releaseHouse() {
    if (this.house === null) return;
    this.house = null; this.houseCur = null;
    this._houseRelease = true;   // następne przejście zaczyna się od aktualnego stanu (z nadpisaniem)
  }
  houseRelease() { if (this.house === null) return; this._releaseHouse(); this._switchTo(this.layerB, 600); }
  // aktualny poziom światła na sali 0..1 (z tego, co świeci)
  houseLevel() {
    const c = this.houseCh[0]; if (!c) return 0;
    if (c.kind === 'dim') return (this.out[c.idx] || 0) / 255;
    return Math.max(this.out[c.idx] || 0, this.out[c.idx + 1] || 0, this.out[c.idx + 2] || 0) / 255;
  }

  setMaster(pct) { this.master = Math.max(0, Math.min(100, Number(pct) || 0)); }

  setManual(ch, value) {
    if (ch >= 1 && ch <= 512) this.manual.set(ch, Math.max(0, Math.min(255, Math.round(value))));
  }

  // Tap tempo: kolejne stuknięcia w rytm → BPM (średnia z ostatnich)
  tap(now = Date.now()) {
    const last = this.taps[this.taps.length - 1];
    if (last && now - last > 2000) this.taps = [];       // przerwa = liczymy od nowa
    this.taps.push(now);
    if (this.taps.length > 8) this.taps.shift();
    if (this.taps.length >= 2) {
      const d = (this.taps[this.taps.length - 1] - this.taps[0]) / (this.taps.length - 1);
      this.bpm = Math.round(Math.max(30, Math.min(240, 60000 / d)) * 10) / 10;
    }
    this.beatOrigin = now;                                // efekty "w rytm" startują od tego uderzenia
    return this.bpm;
  }
  setBpm(v) {
    v = Number(v) || 0;
    this.bpm = v <= 0 ? 0 : Math.round(Math.max(30, Math.min(240, v)) * 10) / 10;
    this.taps = [];
    if (!this.beatOrigin) this.beatOrigin = Date.now();
    return this.bpm;
  }
  setAudio(level) {
    this.audioLevel = Math.max(0, Math.min(1, Number(level) || 0));
    this.audioAt = Date.now();
  }
  _ctx(layer) {
    return { bpm: this.bpm, beatOrigin: this.beatOrigin, audioLevel: this.audioLevel, audioAt: this.audioAt, startedAt: layer.startedAt || 0 };
  }

  _progress() { return this.fadeMs ? Math.min(1, (Date.now() - this.fadeStart) / this.fadeMs) : 1; }

  _switchTo(layer, ms) {
    // Punkt startowy = dokładnie to, co teraz świeci.
    // Jeśli poprzednie przejście się skończyło, zostawiamy starą scenę "żywą" (efekt dalej płynie, wygasając);
    // jeśli przerywamy przejście w połowie — zamrażamy aktualny miks.
    if (this._progress() >= 1 && !this._houseRelease && this.house === null) this.layerA = this.layerB;
    else this.layerA = { base: this.out.slice(), scene: null, snap: null };
    this._houseRelease = false;
    this.layerB = layer;
    // czas startu sceny (dla "wschodu słońca"); odświeżenie tej samej sceny zachowuje start
    if (layer.scene) {
      if (!this._start || this._start.id !== layer.scene.id) this._start = { id: layer.scene.id, at: Date.now() };
      layer.startedAt = this._start.at;
    } else this._start = null;
    this.fadeStart = Date.now();
    this.fadeMs = Math.max(0, ms || 0);
  }

  _render(layer, now, into) {
    for (let i = 0; i < 512; i++) into[i] = layer.base[i];
    if (layer.scene && Render.hasEffects(layer.scene)) Render.applyEffects(layer.snap || this.snapshot || {}, layer.scene, into, now, 1, this._ctx(layer));
    return into;
  }

  _tick() {
    const now = Date.now();
    const t = this._progress();
    const b = this._render(this.layerB, now, this._bufB || (this._bufB = ZERO()));
    const out = this.out;
    if (t >= 1) {
      for (let i = 0; i < 512; i++) out[i] = b[i];
    } else {
      const a = this._render(this.layerA, now, this._bufA || (this._bufA = ZERO()));
      for (let i = 0; i < 512; i++) out[i] = a[i] + (b[i] - a[i]) * t;
      // głowy: obrót/pochylenie 16-bit liczone razem — płynny ruch bez drgań
      const snap = this.layerB.snap || this.snapshot;
      if (snap !== this._pairsFor) { this._pairsFor = snap; this._pairs = Render.finePairs(snap || {}); }
      for (const [hi, lo] of this._pairs) {
        const va = a[hi] * 256 + a[lo], vb = b[hi] * 256 + b[lo];
        const v = Math.round(va + (vb - va) * t);
        out[hi] = v >> 8; out[lo] = v & 255;
      }
    }
    // światło na sali — nadpisanie z suwaka (wygładzone)
    if (this.house !== null && this.houseCh.length) {
      if (this.houseCur === null) this.houseCur = this.house;
      const d = this.house - this.houseCur; this.houseCur += Math.sign(d) * Math.min(Math.abs(d), 0.06);
      const v = this.houseCur * 255;
      for (const c of this.houseCh) {
        if (c.kind === 'dim') out[c.idx] = v;
        else { out[c.idx] = v; out[c.idx + 1] = v; out[c.idx + 2] = v; }
      }
    }
    const k = this.master / 100;
    for (let i = 0; i < 512; i++) {
      let v = out[i];
      if (this.mask[i]) v *= k;
      if (this.manual.has(i + 1)) v = this.manual.get(i + 1);
      this.dmx.setChannel(i + 1, v);
    }
  }

  status() {
    const sc = this.activeSceneId ? this._scene(this.activeSceneId) : null;
    const live = this.layerB.scene;
    return {
      activeSceneId: this.activeSceneId, activeSceneName: sc ? sc.name : null, master: this.master, previewing: !!this.previewing,
      bpm: this.bpm, usesSound: Render.usesSound(live), usesBeat: Render.usesBeat(live),
      house: this.houseCh.length ? { level: Math.round((this.house !== null ? this.house : this.houseLevel()) * 100), override: this.house !== null } : null
    };
  }
}

// Kanały lamp oznaczonych jako "światło na sali": dimmer albo (bez dimmera) R,G,B na biało
function houseChannels(snap) {
  const out = [];
  for (const f of (snap && snap.fixtures) || []) {
    if (!(f.opts && f.opts.house)) continue;
    const t = Render.typeOf(snap, f); const L = Render.layout(t); const b = f.address - 1;
    if (L.dimmer >= 0) out.push({ idx: b + L.dimmer, kind: 'dim' });
    else L.segs.forEach(sg => { if (sg.red !== undefined && sg.green === sg.red + 1 && sg.blue === sg.red + 2) out.push({ idx: b + sg.red, kind: 'rgb' }); });
  }
  return out.filter(c => c.idx >= 0 && c.idx < 510);
}

module.exports = { Player };
