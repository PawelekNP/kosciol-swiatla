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

const ymd = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');

// Czy termin obowiązuje danego dnia (kalendarzowo)?
//  - jednorazowy: { date: 'RRRR-MM-DD', to?: 'RRRR-MM-DD' } — każdy dzień od date do to
//  - cotygodniowy: { day: 0..6, from?, to? } — w ten dzień tygodnia, opcjonalnie tylko w zakresie dat
function onDate(s, d) {
  const k = ymd(d);
  if (s.date) return k >= s.date && k <= (s.to || s.date);
  if (s.day === undefined || s.day === null || Number(s.day) !== d.getDay()) return false;
  return (!s.from || k >= s.from) && (!s.to || k <= s.to);
}
// Czy termin trwa w tej chwili (także przez północ — liczy się dzień rozpoczęcia)
function blockActive(s, now) {
  const a = toMin(s.start), b = toMin(s.end);
  if (a === null || b === null) return false;
  const min = now.getHours() * 60 + now.getMinutes();
  if (onDate(s, now) && (a <= b ? (min >= a && min < b) : min >= a)) return true;
  if (a > b && min < b) { const y = new Date(now); y.setDate(y.getDate() - 1); return onDate(s, y); }
  return false;
}

class EventState {
  constructor() {
    this.manual = null;       // { id: string|null, until: timestamp }  (id null = "bez wydarzenia")
  }

  events(snapshot) {
    return [...((snapshot && snapshot.events) || [])].sort((a, b) => (a.sort || 0) - (b.sort || 0));
  }

  scheduled(snapshot, now = new Date()) {
    const c = this.currentBlock(snapshot, now);
    return c ? c.ev : null;
  }

  // Termin z harmonogramu, który trwa teraz (z informacją, jaką scenę zapalić).
  // Jednorazowe terminy (z datą) mają pierwszeństwo przed cotygodniowymi.
  currentBlock(snapshot, now = new Date()) {
    let weekly = null;
    for (const ev of this.events(snapshot)) {
      for (const s of ev.schedule || []) {
        if (!blockActive(s, now)) continue;
        const hit = { ev, block: s, key: [ev.id, s.date || s.day, s.start, s.end, s.scene || ''].join('|') };
        if (s.date) return hit;
        if (!weekly) weekly = hit;
      }
    }
    return weekly;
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

module.exports = { EventState, toMin, blockActive, onDate };
