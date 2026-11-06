// Widok 3D sali: elementy sceny (ekran LED, krata, podest, totem, ściana) + lampy ze snopami światła.
// Układ współrzędnych (metry): x — w poprzek sali (0 = środek), z — od ściany za sceną (0) w stronę ludzi, y — w górę.
import * as THREE from './vendor/three/three.module.min.js';
import { OrbitControls } from './vendor/three/OrbitControls.js';

const R = window.Render;
const DEG = Math.PI / 180;

export const DEFAULT_STAGE = { room: { w: 15, d: 20, h: 6 }, items: [] };

export const ITEM_KINDS = {
  screen: { name: 'Ekran LED', def: { w: 4, h: 2.25, d: 0.12, y: 1.2 } },
  truss: { name: 'Krata (belka)', def: { w: 8, h: 0.3, d: 0.3, y: 4.5 } },
  totem: { name: 'Totem', def: { w: 0.3, h: 2.5, d: 0.3, y: 0 } },
  stage: { name: 'Podest / scena', def: { w: 8, h: 0.6, d: 4, y: 0 } },
  wall: { name: 'Ściana / kotara', def: { w: 6, h: 3, d: 0.05, y: 0 } },
};

// Położenie lampy w sali: zapisane w fixture.opts.p3 albo wyliczone z planu 2D (pos_x / pos_y)
export function lampPos(f, room) {
  const p = (f.opts && f.opts.p3) || {};
  const px = f.pos_x === null || f.pos_x === undefined ? 0.5 : Number(f.pos_x);
  const py = f.pos_y === null || f.pos_y === undefined ? 0.3 : Number(f.pos_y);
  return {
    x: p.x !== undefined ? p.x : (px - 0.5) * room.w,
    z: p.z !== undefined ? p.z : py * room.d,
    y: p.y !== undefined ? p.y : Math.min(room.h - 0.5, 4),
    ry: p.ry !== undefined ? p.ry : 0,      // obrót: 0 = świeci w stronę ludzi
    rx: p.rx !== undefined ? p.rx : 35,     // pochylenie w dół (stopnie)
  };
}

function lampKind(type) {
  if (R.isHead(type)) return 'head';
  const L = R.layout(type);
  if (L.segs.length > 1) return 'panel';
  if (L.segs.length === 1) return 'par';
  return 'pc';
}

// tekstura: miękka plama światła na podłodze
function spotTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d'); const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.45, 'rgba(255,255,255,.45)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}
// tekstura snopa: jaśniej przy lampie, zanika w dal
function beamTexture() {
  const c = document.createElement('canvas'); c.width = 4; c.height = 128;
  const g = c.getContext('2d'); const gr = g.createLinearGradient(0, 0, 0, 128);
  gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.75, 'rgba(255,255,255,.55)'); gr.addColorStop(1, 'rgba(255,255,255,1)');
  g.fillStyle = gr; g.fillRect(0, 0, 4, 128);
  return new THREE.CanvasTexture(c);
}
// tekstura ekranu LED (ładne tło jak slajd z uwielbienia)
function screenTexture() {
  const c = document.createElement('canvas'); c.width = 512; c.height = 288;
  const g = c.getContext('2d');
  const gr = g.createLinearGradient(0, 0, 512, 288); gr.addColorStop(0, '#1b2a6b'); gr.addColorStop(0.55, '#4a1d7a'); gr.addColorStop(1, '#0d3b66');
  g.fillStyle = gr; g.fillRect(0, 0, 512, 288);
  const rg = g.createRadialGradient(256, 150, 10, 256, 150, 220); rg.addColorStop(0, 'rgba(255,220,160,.55)'); rg.addColorStop(1, 'rgba(255,220,160,0)');
  g.fillStyle = rg; g.fillRect(0, 0, 512, 288);
  g.fillStyle = 'rgba(255,255,255,.92)'; g.font = '600 34px system-ui, sans-serif'; g.textAlign = 'center';
  g.fillText('Witamy', 256, 150); g.font = '400 18px system-ui, sans-serif'; g.fillStyle = 'rgba(255,255,255,.7)'; g.fillText('ekran LED', 256, 182);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export class Stage3D {
  constructor(el, { mode = 'view', onSelect = () => {}, onMove = () => {} } = {}) {
    this.el = el; this.mode = mode; this.onSelect = onSelect; this.onMove = onMove;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    el.appendChild(this.renderer.domElement);
    this.renderer.domElement.style.cssText = 'position:absolute;inset:0;display:block;width:100%;height:100%;touch-action:none;border-radius:inherit';
    this.scene = new THREE.Scene(); this.scene.background = new THREE.Color(0x0b0d11);
    this.camera = new THREE.PerspectiveCamera(50, 1, 0.1, 300);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true; this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.addEventListener('change', () => this.dirty = true);
    this.scene.add(new THREE.HemisphereLight(0xb8c4ff, 0x1a1410, 0.9));
    const sun = new THREE.DirectionalLight(0xffffff, 0.7); sun.position.set(5, 12, 14); this.scene.add(sun);
    this.texSpot = spotTexture(); this.texBeam = beamTexture(); this.texScreen = screenTexture();
    this.world = new THREE.Group(); this.scene.add(this.world);
    this.lamps = []; this.items = []; this.selected = new Set();
    this.ray = new THREE.Raycaster(); this.ptr = new THREE.Vector2();
    this._bindPointer();
    this.ro = new ResizeObserver(() => this._resize()); this.ro.observe(el); this._resize();
    this.dirty = true; this.alive = true;
    const loop = () => { if (!this.alive) return; this.controls.update(); if (this.dirty) { this.dirty = false; this.renderer.render(this.scene, this.camera); } requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
  }

  destroy() { this.alive = false; this.ro.disconnect(); this.controls.dispose(); this.renderer.dispose(); this.renderer.domElement.remove(); }
  _resize() {
    const w = this.el.clientWidth || 600, h = this.el.clientHeight || 400;
    this.renderer.setSize(w, h, false); this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); this.dirty = true;
  }

  resetCamera() {
    const r = this.room;
    const far = Math.max(1, 1.35 / Math.max(0.6, this.camera.aspect));   // węższy widok = dalej
    this.camera.position.set(r.w * 0.22 * far, r.h * 1.3 * far, r.d * 0.3 + r.d * 0.55 * far);
    this.controls.target.set(0, 1.8, r.d * 0.2);
    this.controls.update(); this.dirty = true;
  }

  // ---------- budowanie świata ----------
  setWorld({ room, items, fixtures, types }, keepCamera) {
    const first = !this.room;
    this.room = Object.assign({}, DEFAULT_STAGE.room, room || {});
    this.types = types; this.fixtures = fixtures;
    this.world.clear(); this.lamps = []; this.items = [];
    this._buildRoom();
    (items || []).forEach(it => this._buildItem(it));
    fixtures.forEach(f => { const t = types.find(x => x.id === f.type_id); if (t) this._buildLamp(f, t); });
    if (first || !keepCamera) this.resetCamera();
    this._applySelection(); this.dirty = true;
  }

  _buildRoom() {
    const { w, d, h } = this.room;
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshStandardMaterial({ color: 0x16191f, roughness: 0.95 }));
    floor.rotation.x = -Math.PI / 2; floor.position.set(0, 0, d / 2); floor.userData.floor = true; this.world.add(floor); this.floor = floor;
    const grid = new THREE.GridHelper(Math.max(w, d), Math.max(w, d), 0x2a2f38, 0x1f232b);
    grid.scale.set(w / Math.max(w, d), 1, d / Math.max(w, d)); grid.position.set(0, 0.002, d / 2); this.world.add(grid);
    const wallMat = new THREE.MeshStandardMaterial({ color: 0x1b1e25, roughness: 1 });
    const back = new THREE.Mesh(new THREE.PlaneGeometry(w, h), wallMat); back.position.set(0, h / 2, 0); this.world.add(back);
    const sideMat = new THREE.MeshStandardMaterial({ color: 0x181b21, roughness: 1, transparent: true, opacity: 0.55, side: THREE.DoubleSide });
    const l = new THREE.Mesh(new THREE.PlaneGeometry(d, h), sideMat); l.rotation.y = Math.PI / 2; l.position.set(-w / 2, h / 2, d / 2); this.world.add(l);
    const r = l.clone(); r.position.x = w / 2; this.world.add(r);
    // obrys sali
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(w, h, d)), new THREE.LineBasicMaterial({ color: 0x2c313b }));
    edges.position.set(0, h / 2, d / 2); this.world.add(edges);
  }

  _metal() { return new THREE.MeshStandardMaterial({ color: 0xa7b0bb, metalness: 0.7, roughness: 0.35 }); }

  _trussSegment(len, size, vertical) {
    // krata: 4 rury + skośne przewiązki
    const g = new THREE.Group(); const m = this._metal(); const r = 0.025, s = size / 2;
    const tube = new THREE.CylinderGeometry(r, r, len, 8);
    for (const [a, b] of [[-s, -s], [-s, s], [s, -s], [s, s]]) {
      const c = new THREE.Mesh(tube, m);
      if (vertical) c.position.set(a, len / 2, b); else { c.rotation.z = Math.PI / 2; c.position.set(0, a, b); }
      g.add(c);
    }
    const pts = []; const n = Math.max(2, Math.round(len / size));
    for (let i = 0; i < n; i++) {
      const p0 = -len / 2 + (i / n) * len, p1 = -len / 2 + ((i + 1) / n) * len;
      for (const [a, b, a2, b2] of [[-s, -s, s, -s], [-s, s, s, s], [-s, -s, -s, s], [s, -s, s, s]]) {
        if (vertical) pts.push(a, p0 + len / 2, b, a2, p1 + len / 2, b2); else pts.push(p0, a, b, p1, a2, b2);
      }
    }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    g.add(new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0x8f98a3 })));
    return g;
  }

  _buildItem(it) {
    const g = new THREE.Group(); const k = it.kind;
    if (k === 'screen') {
      const frame = new THREE.Mesh(new THREE.BoxGeometry(it.w + 0.1, it.h + 0.1, it.d || 0.12), new THREE.MeshStandardMaterial({ color: 0x0c0d10, roughness: 0.6 }));
      frame.position.y = it.h / 2; g.add(frame);
      const scr = new THREE.Mesh(new THREE.PlaneGeometry(it.w, it.h), new THREE.MeshBasicMaterial({ map: this.texScreen }));
      scr.position.set(0, it.h / 2, (it.d || 0.12) / 2 + 0.005); g.add(scr);
      const glow = new THREE.Mesh(new THREE.PlaneGeometry(it.w * 1.6, it.h * 1.8), new THREE.MeshBasicMaterial({ map: this.texSpot, color: 0x5a4bd0, transparent: true, opacity: 0.25, blending: THREE.AdditiveBlending, depthWrite: false }));
      glow.position.set(0, it.h / 2, -0.02); g.add(glow);
    } else if (k === 'truss') {
      const t = this._trussSegment(it.w, it.h || 0.3, false); t.position.y = 0; g.add(t);
    } else if (k === 'totem') {
      const t = this._trussSegment(it.h, it.w || 0.3, true); g.add(t);
      const plate = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.02, 0.6), this._metal()); plate.position.y = 0.01; g.add(plate);
    } else if (k === 'stage') {
      const m = new THREE.Mesh(new THREE.BoxGeometry(it.w, it.h, it.d), new THREE.MeshStandardMaterial({ color: 0x24272e, roughness: 0.8 }));
      m.position.y = it.h / 2; g.add(m);
      const e = new THREE.LineSegments(new THREE.EdgesGeometry(m.geometry), new THREE.LineBasicMaterial({ color: 0x3a3f4a })); e.position.copy(m.position); g.add(e);
    } else if (k === 'wall') {
      const m = new THREE.Mesh(new THREE.BoxGeometry(it.w, it.h, it.d || 0.05), new THREE.MeshStandardMaterial({ color: 0x1d1414, roughness: 1 }));
      m.position.y = it.h / 2; g.add(m);
    }
    g.position.set(it.x || 0, it.y || 0, it.z || 0);
    g.rotation.y = (it.ry || 0) * DEG;
    g.userData = { pick: { type: 'item', id: it.id } };
    this.world.add(g); this.items.push({ it, g });
  }

  _buildLamp(f, t) {
    const kind = lampKind(t); const L = R.layout(t); const p = lampPos(f, this.room);
    const g = new THREE.Group(); g.position.set(p.x, p.y, p.z); g.rotation.y = p.ry * DEG;
    const body = new THREE.MeshStandardMaterial({ color: 0x15171c, roughness: 0.5, metalness: 0.3 });
    const aim = new THREE.Group(); aim.rotation.x = p.rx * DEG; g.add(aim);   // pochylenie w dół
    const entry = { f, t, kind, L, g, aim, segMats: [], p };
    if (kind === 'panel') {
      const lay = t.layout || {}; const n = L.segs.length;
      const cols = Math.max(1, Number(lay.cols) || n), rows = Math.max(1, Number(lay.rows) || Math.ceil(n / cols));
      const W = cols * 0.16, H = rows * 0.18;
      const box = new THREE.Mesh(new THREE.BoxGeometry(W + 0.06, H + 0.06, 0.08), body); aim.add(box);
      L.segs.forEach((sg, i) => {
        const sp = R.segPos(t, i, n);
        const m = new THREE.MeshBasicMaterial({ color: 0x111111 });
        const q = new THREE.Mesh(new THREE.PlaneGeometry(0.14, 0.16), m);
        q.position.set(-W / 2 + (sp.col + 0.5) * (W / cols), H / 2 - (sp.row + 0.5) * (H / rows), 0.042);
        aim.add(q); entry.segMats.push(m);
      });
      entry.beamDeg = 50; entry.beamGain = 0.022;
    } else if (kind === 'head') {
      const base = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.12, 0.28), body); base.position.y = 0.06; g.add(base);
      const yoke = new THREE.Group(); yoke.position.y = 0.3; g.add(yoke);
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.05, 0.08), body); arm.position.y = -0.14; yoke.add(arm);
      const head = new THREE.Group(); yoke.add(head);
      const hb = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.14, 0.3, 20), body); hb.rotation.x = Math.PI / 2; head.add(hb);
      const lens = new THREE.MeshBasicMaterial({ color: 0x111111 });
      const lm = new THREE.Mesh(new THREE.CircleGeometry(0.1, 20), lens); lm.position.z = 0.152; head.add(lm);
      entry.segMats.push(lens); entry.yoke = yoke; entry.head = head; entry.beamDeg = 12; entry.beamGain = 0.3;
      g.remove(aim); entry.aim = head;
    } else {
      const can = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.15, 0.32, 20), body); can.rotation.x = Math.PI / 2; aim.add(can);
      const lens = new THREE.MeshBasicMaterial({ color: 0x111111 });
      const lm = new THREE.Mesh(new THREE.CircleGeometry(0.11, 20), lens); lm.position.z = 0.162; aim.add(lm);
      const hook = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.2, 0.03), body); hook.position.y = 0.16; g.add(hook);
      entry.segMats.push(lens); entry.beamDeg = kind === 'par' ? 30 : 24; entry.beamGain = 0.08;
    }
    // snop światła (stożek) + plama na podłodze
    const beamMat = new THREE.MeshBasicMaterial({ map: this.texBeam, color: 0x000000, transparent: true, opacity: 1, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    entry.beam = new THREE.Mesh(new THREE.ConeGeometry(1, 1, 28, 1, true), beamMat);
    entry.beam.userData.noPick = true; this.world.add(entry.beam);
    const spotMat = new THREE.MeshBasicMaterial({ map: this.texSpot, color: 0x000000, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    entry.spot = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), spotMat); entry.spot.rotation.x = -Math.PI / 2; entry.spot.userData.noPick = true; this.world.add(entry.spot);
    // ramka zaznaczenia
    entry.sel = new THREE.Mesh(new THREE.TorusGeometry(0.36, 0.02, 8, 40), new THREE.MeshBasicMaterial({ color: 0x3fb950 }));
    entry.sel.visible = false; entry.sel.userData.noPick = true; g.add(entry.sel);
    g.userData = { pick: { type: 'lamp', id: f.id } };
    this.world.add(g); this.lamps.push(entry);
  }

  // ---------- kolory z kanałów DMX (out = tablica 512) ----------
  setColors(out) {
    if (!out) return;
    for (const e of this.lamps) {
      const base = e.f.address - 1; const ch = out.slice(base, base + e.t.channels.length);
      const dk = e.L.dimmer >= 0 ? (ch[e.L.dimmer] || 0) / 255 : 1;
      let avg = [0, 0, 0];
      if (e.kind === 'panel') {
        e.L.segs.forEach((sg, i) => {
          const w = sg.white !== undefined ? (ch[sg.white] || 0) : 0;
          const c = [ch[sg.red] || 0, ch[sg.green] || 0, ch[sg.blue] || 0].map(v => Math.min(255, (v + w) * dk));
          e.segMats[i].color.setRGB(...c.map(v => Math.max(v, 14) / 255)).convertSRGBToLinear();
          avg = avg.map((a, j) => a + c[j] / e.L.segs.length);
        });
      } else {
        avg = R.previewColor(e.t, ch);
        e.segMats[0].color.setRGB(...avg.map(v => Math.max(v, 14) / 255)).convertSRGBToLinear();
      }
      // kierunek
      let yaw = e.p.ry * DEG, pitch = e.p.rx * DEG;
      if (e.kind === 'head') {
        const pt = R.ptChannels(e.t); let [pan, tilt] = R.readPT(pt, ch);
        const o = e.f.opts || {};
        if (pan !== null && o.invPan) pan = 1 - pan; if (tilt !== null && o.invTilt) tilt = 1 - tilt;
        const dyaw = ((pan ?? 0.5) - 0.5) * 540 * DEG, dp = ((tilt ?? 0.5) - 0.5) * 200 * DEG;
        e.yoke.rotation.y = dyaw; e.head.rotation.x = e.p.rx * DEG + dp;
        yaw += dyaw; pitch = e.p.rx * DEG + dp;
      }
      const dir = new THREE.Vector3(Math.sin(yaw) * Math.cos(pitch), -Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)).normalize();
      const from = e.g.position.clone(); if (e.kind === 'head') from.y += 0.3;
      let len = 14; if (dir.y < -0.02) len = Math.min(30, from.y / -dir.y);
      const rad = Math.tan(e.beamDeg / 2 * DEG) * len;
      const lvl = Math.max(...avg) / 255;
      const att = Math.min(1, 7 / Math.max(1, len));   // daleko = słabiej
      const bc = avg.map(v => v / 255 * e.beamGain * (0.5 + 0.5 * att));
      e.beam.material.color.setRGB(...bc); e.beam.visible = lvl > 0.02;
      e.beam.scale.set(rad, len, rad);
      // stożek: wierzchołek przy lampie, podstawa na podłodze
      e.beam.position.copy(from).addScaledVector(dir, len / 2);
      e.beam.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir);
      if (dir.y < -0.02) {
        const hit = from.clone().addScaledVector(dir, len);
        e.spot.position.set(hit.x, 0.01, hit.z);
        const stretch = 1 / Math.max(0.25, -dir.y);
        e.spot.scale.set(rad * 2.2, rad * 2.2 * stretch, 1);
        e.spot.rotation.set(-Math.PI / 2, 0, -yaw);
        e.spot.material.color.setRGB(...avg.map(v => v / 255 * (e.kind === 'panel' ? 0.07 : 0.25) * att)); e.spot.visible = lvl > 0.02;
      } else e.spot.visible = false;
    }
    this.dirty = true;
  }

  setSelection(ids) { this.selected = new Set(ids || []); this._applySelection(); }
  _applySelection() {
    this.lamps.forEach(e => { e.sel.visible = this.selected.has(e.f.id); });
    this.items.forEach(({ it, g }) => {
      const on = this.selected.has(it.id);
      if (on && !g.userData.box) { g.userData.box = new THREE.BoxHelper(g, 0x3fb950); this.world.add(g.userData.box); }
      if (!on && g.userData.box) { this.world.remove(g.userData.box); g.userData.box = null; }
      if (g.userData.box) g.userData.box.update();
    });
    this.dirty = true;
  }

  // ---------- myszka / dotyk: zaznaczanie i przeciąganie ----------
  _pick(ev) {
    const r = this.renderer.domElement.getBoundingClientRect();
    this.ptr.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    this.ray.setFromCamera(this.ptr, this.camera);
    const hits = this.ray.intersectObjects(this.world.children, true);
    for (const h of hits) {
      let o = h.object; if (o.userData.noPick) continue;
      while (o && !(o.userData && o.userData.pick)) o = o.parent;
      if (o) return { obj: o, pick: o.userData.pick, point: h.point };
    }
    return null;
  }
  _bindPointer() {
    const dom = this.renderer.domElement;
    let down = null;
    dom.addEventListener('pointerdown', (ev) => {
      const h = this._pick(ev);
      down = { x: ev.clientX, y: ev.clientY, h, moved: false };
      if (h && this.mode === 'edit') {
        this.controls.enabled = false;
        const y = h.obj.position.y;
        down.plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -y);
        const p = new THREE.Vector3(); this.ray.ray.intersectPlane(down.plane, p);
        down.off = p ? h.obj.position.clone().sub(p) : new THREE.Vector3();
        dom.setPointerCapture(ev.pointerId);
      }
    });
    dom.addEventListener('pointermove', (ev) => {
      if (!down || !down.h || this.mode !== 'edit' || !down.plane) return;
      if (Math.abs(ev.clientX - down.x) + Math.abs(ev.clientY - down.y) < 4 && !down.moved) return;
      down.moved = true;
      const r = dom.getBoundingClientRect();
      this.ptr.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
      this.ray.setFromCamera(this.ptr, this.camera);
      const p = new THREE.Vector3(); if (!this.ray.ray.intersectPlane(down.plane, p)) return;
      p.add(down.off);
      const snap = (v) => Math.round(v * 20) / 20;
      const hw = this.room.w / 2;
      down.h.obj.position.x = Math.max(-hw, Math.min(hw, snap(p.x)));
      down.h.obj.position.z = Math.max(0, Math.min(this.room.d, snap(p.z)));
      if (down.h.obj.userData.box) down.h.obj.userData.box.update();
      if (down.h.pick.type === 'lamp' && this._lastOut) this.setColors(this._lastOut);
      this.dirty = true;
    });
    dom.addEventListener('pointerup', (ev) => {
      this.controls.enabled = true;
      if (!down) return;
      const d = down; down = null;
      if (d.moved && d.h) { this.onMove(d.h.pick, { x: d.h.obj.position.x, z: d.h.obj.position.z }); return; }
      if (Math.abs(ev.clientX - d.x) + Math.abs(ev.clientY - d.y) < 6) this.onSelect(d.h ? d.h.pick : null, ev.ctrlKey || ev.metaKey || ev.shiftKey);
    });
  }
  // zapamiętaj ostatnie kanały, żeby przy przeciąganiu snopy szły za lampą
  update(out) { this._lastOut = out; this.setColors(out); }
  snapshot() { this.renderer.render(this.scene, this.camera); return this.renderer.domElement.toDataURL('image/png'); }
}
