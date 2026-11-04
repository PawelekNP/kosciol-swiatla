// Odtwarzanie scen: płynne przejścia, master, ręczne nadpisania z testera kanałów.

const Render = require('./public/render.js');

const TICK_MS = 25;

class Player {
  constructor(dmx) {
    this.dmx = dmx;
    this.snapshot = null;
    this.mask = new Array(512).fill(false);
    this.current = new Array(512).fill(0);   // stan sceny (przed masterem)
    this.from = new Array(512).fill(0);
    this.target = new Array(512).fill(0);
    this.fadeStart = 0; this.fadeMs = 0;
    this.master = 100;                        // %
    this.manual = new Map();                  // kanał -> wartość (tester / ręczne)
    this.activeSceneId = null;
    this.fxScene = null;       // scena, której efekty są teraz grane
    this.fxFadingOut = false;
    this.out = new Array(512).fill(0);
    setInterval(() => this._tick(), TICK_MS);
  }

  setSnapshot(snap) {
    this.snapshot = snap;
    this.mask = Render.intensityMask(snap || {});
    // jeśli aktywna scena nadal istnieje — odśwież ją (np. po zmianie w panelu)
    if (this.activeSceneId) {
      const sc = this._scene(this.activeSceneId);
      if (sc) { this.fxScene = sc; this._fadeTo(Render.sceneToChannels(snap, sc), 500); }
      else this.activeSceneId = null;
    }
  }

  scenes() { return (this.snapshot && this.snapshot.scenes) || []; }
  _scene(id) { return this.scenes().find(s => s.id === id); }

  play(id, fadeOverrideMs) {
    const sc = this._scene(id);
    if (!sc) return false;
    if (this.previewing) { this.previewing = false; this.fxSnap = null; this.mask = Render.intensityMask(this.snapshot || {}); }
    this.manual.clear();
    this.activeSceneId = id;
    this.fxScene = sc; this.fxFadingOut = false;
    const fade = fadeOverrideMs !== undefined ? fadeOverrideMs : (sc.fade_ms || 0);
    this._fadeTo(Render.sceneToChannels(this.snapshot, sc), fade);
    return true;
  }

  blackout(fadeMs = 0) {
    this.manual.clear();
    this.activeSceneId = null;
    this.fxFadingOut = true;
    this._fadeTo(new Array(512).fill(0), fadeMs);
  }

  // Podgląd z edytora (nie zmienia aktywnej sceny)
  preview(scene, snap) {
    this.previewing = true;
    this.manual.clear();
    this.fxScene = scene; this.fxFadingOut = false; this.fxSnap = snap || null;
    this.mask = Render.intensityMask(snap || this.snapshot || {});
    this._fadeTo(Render.sceneToChannels(snap || this.snapshot || {}, scene), 120);
  }
  stopPreview() {
    if (!this.previewing) return;
    this.previewing = false; this.fxSnap = null;
    this.mask = Render.intensityMask(this.snapshot || {});
    const sc = this.activeSceneId ? this._scene(this.activeSceneId) : null;
    if (sc) { this.fxScene = sc; this._fadeTo(Render.sceneToChannels(this.snapshot, sc), 600); }
    else { this.fxFadingOut = true; this._fadeTo(new Array(512).fill(0), 600); }
  }

  setMaster(pct) { this.master = Math.max(0, Math.min(100, Number(pct) || 0)); }

  setManual(ch, value) {
    if (ch >= 1 && ch <= 512) this.manual.set(ch, Math.max(0, Math.min(255, Math.round(value))));
  }

  _fadeTo(target, ms) {
    this.from = this.current.slice();
    this.target = target;
    this.fadeStart = Date.now();
    this.fadeMs = Math.max(0, ms || 0);
  }

  _tick() {
    const t = this.fadeMs ? Math.min(1, (Date.now() - this.fadeStart) / this.fadeMs) : 1;
    const k = this.master / 100;
    for (let i = 0; i < 512; i++) this.current[i] = this.from[i] + (this.target[i] - this.from[i]) * t;
    const out = this.out;
    for (let i = 0; i < 512; i++) out[i] = this.current[i];
    const fxSnap = this.fxSnap || this.snapshot;
    if (this.fxScene && fxSnap && Render.hasEffects(this.fxScene)) {
      const w = this.fxFadingOut ? 1 - t : t;
      if (w > 0) Render.applyEffects(fxSnap, this.fxScene, out, Date.now(), w);
      else if (this.fxFadingOut) this.fxScene = null;
    }
    for (let i = 0; i < 512; i++) {
      let v = out[i];
      if (this.mask[i]) v *= k;
      if (this.manual.has(i + 1)) v = this.manual.get(i + 1);
      this.dmx.setChannel(i + 1, v);
    }
  }

  status() {
    const sc = this.activeSceneId ? this._scene(this.activeSceneId) : null;
    return { activeSceneId: this.activeSceneId, activeSceneName: sc ? sc.name : null, master: this.master, previewing: !!this.previewing };
  }
}

module.exports = { Player };
