// Wydarzenia: które jest teraz aktywne (z harmonogramu albo wybrane ręcznie).
//
// Zasady:
//  - Harmonogram: wydarzenie jest aktywne w swoje dni i godziny (czas komputera w kościele).
//  - Ręczny wybór ma pierwszeństwo i trzyma do północy albo do kliknięcia "Automatycznie".
//  - Sceny bez wydarzenia ("wspólne") są dostępne zawsze, po scenach bieżącego wydarzenia.

function toMin(hhmm) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

class EventState {
  constructor() {
    this.manual = null;       // { id: string|null, until: timestamp }  (id null = "bez wydarzenia")
  }

  events(snapshot) {
    return [...((snapshot && snapshot.events) || [])].sort((a, b) => (a.sort || 0) - (b.sort || 0));
  }

  scheduled(snapshot, now = new Date()) {
    const day = now.getDay();
    const min = now.getHours() * 60 + now.getMinutes();
    for (const ev of this.events(snapshot)) {
      for (const s of ev.schedule || []) {
        const a = toMin(s.start), b = toMin(s.end);
        if (Number(s.day) !== day || a === null || b === null) continue;
        if (a <= b ? (min >= a && min < b) : (min >= a || min < b)) return ev;
      }
    }
    return null;
  }

  // Termin z harmonogramu, który trwa teraz (z informacją, jaką scenę zapalić)
  currentBlock(snapshot, now = new Date()) {
    const day = now.getDay();
    const min = now.getHours() * 60 + now.getMinutes();
    for (const ev of this.events(snapshot)) {
      for (const s of ev.schedule || []) {
        const a = toMin(s.start), b = toMin(s.end);
        if (Number(s.day) !== day || a === null || b === null) continue;
        if (a <= b ? (min >= a && min < b) : (min >= a || min < b)) return { ev, block: s, key: [ev.id, s.day, s.start, s.end, s.scene || ''].join('|') };
      }
    }
    return null;
  }

  setManual(id) {
    const midnight = new Date(); midnight.setHours(24, 0, 0, 0);
    this.manual = { id: id || null, until: midnight.getTime() };
  }

  setAuto() { this.manual = null; }

  isManual() {
    if (this.manual && Date.now() >= this.manual.until) this.manual = null;
    return !!this.manual;
  }

  active(snapshot) {
    if (this.isManual()) return this.events(snapshot).find(e => e.id === this.manual.id) || null;
    return this.scheduled(snapshot);
  }

  // Sceny do przycisków: najpierw sceny bieżącego wydarzenia, potem wspólne
  scenes(snapshot) {
    const ev = this.active(snapshot);
    const all = [...((snapshot && snapshot.scenes) || [])].sort((a, b) => (a.sort || 0) - (b.sort || 0));
    const own = ev ? all.filter(s => s.event_id === ev.id) : [];
    const common = all.filter(s => !s.event_id);
    return [...own, ...common];
  }

  status(snapshot) {
    const ev = this.active(snapshot);
    const sch = this.scheduled(snapshot);
    return {
      mode: this.isManual() ? 'manual' : 'auto',
      activeEventId: ev ? ev.id : null,
      activeEventName: ev ? ev.name : null,
      scheduledEventName: sch ? sch.name : null,
      events: this.events(snapshot).map(e => ({ id: e.id, name: e.name, color: e.color }))
    };
  }
}

module.exports = { EventState, toMin };
