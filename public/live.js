// Połączenie na żywo z programem: stan przychodzi sam (bez odświeżania strony).
// - po zgubieniu połączenia pokazuje nakładkę i sam łączy się ponownie,
// - po aktualizacji programu (nowa wersja) sam przeładowuje stronę.
// Na Vercelu (w internecie) nie ma programu świateł — tam jest tylko panel edycji
if (/\.vercel\.app$/.test(location.hostname)) location.replace('/panel.html');
(function () {
  let firstVersion = null, es = null, lastMsg = 0;
  const handlers = [];
  const overlay = document.createElement('div');
  overlay.id = 'offline'; overlay.className = 'hidden';
  overlay.innerHTML = '<div>⏳ Łączę z programem świateł…<div style="font-size:14px;font-weight:400;color:#a3a9b4;margin-top:10px">Jeśli to trwa dłużej, sprawdź czy komputer jest włączony.</div></div>';
  document.addEventListener('DOMContentLoaded', () => document.body.appendChild(overlay));

  function connect() {
    if (es) es.close();
    es = new EventSource('/api/stream');
    es.onmessage = (e) => {
      lastMsg = Date.now();
      overlay.classList.add('hidden');
      const st = JSON.parse(e.data);
      if (firstVersion === null) firstVersion = st.version;
      else if (st.version !== firstVersion) { location.reload(); return; }
      handlers.forEach(h => { try { h(st); } catch (err) { console.error(err); } });
    };
    es.onerror = () => { if (Date.now() - lastMsg > 3000) overlay.classList.remove('hidden'); };
  }
  // strażnik: jeśli długo nic nie przyszło (np. uśpiona karta), połącz ponownie
  setInterval(() => { if (Date.now() - lastMsg > 15000) { overlay.classList.remove('hidden'); connect(); } }, 5000);
  // raz na dobę pełne przeładowanie strony (dla pewności przy pracy 24/7), o 4:00
  const loadedAt = Date.now();
  setInterval(() => { const d = new Date(); if (d.getHours() === 4 && d.getMinutes() < 5 && Date.now() - loadedAt > 10 * 60000) location.reload(); }, 60000);

  // Pełny ekran: przełącznik (wejście i wyjście tym samym przyciskiem)
  function toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else document.documentElement.requestFullscreen().catch(() => {});
  }
  document.addEventListener('fullscreenchange', () => {
    document.querySelectorAll('[data-fs]').forEach(b => b.textContent = document.fullscreenElement ? '⤡ Zamknij pełny ekran' : '⛶ Pełny ekran');
  });

  window.Live = {
    toggleFullscreen,
    on(h) { handlers.push(h); },
    post(url, body) {
      return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
    },
    toast(msg) {
      let t = document.getElementById('toast');
      if (!t) { t = document.createElement('div'); t.id = 'toast'; document.body.appendChild(t); }
      t.textContent = msg; t.classList.add('show'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 2200);
    },
    esc(s) { return String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
  };
  connect();
})();
