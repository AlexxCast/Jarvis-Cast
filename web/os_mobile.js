// Kestra OS Mobile: cassetto App, cartelle automatiche, dock preferite e stato Launcher
// integrati con l'estetica cyberpunk attuale di Kestra (#05020a, #39ff14, #a855f7).

const CAT_ICONS = {
  'Social e chat': '💬',
  'Internet': '🌐',
  'Musica e film': '🎵',
  'Giochi': '🎮',
  'Studio e ufficio': '📚',
  'Grafica e video': '🎨',
  'Vita quotidiana': '☀',
  'Sistema': '⚙',
  'Altro': '▣',
};
const CAT_ORDER = Object.keys(CAT_ICONS);
const PINS_KEY = 'kestra_os_mobile_pins';
// Fila della Home quando non ci sono ancora Preferite: le app di tutti i giorni, se installate.
const DEFAULT_FAVS = [/telefono|phone|dialer/i, /messaggi|messages/i, /whatsapp/i, /chrome|internet|browser/i, /fotocamera|camera/i, /impostazioni|settings/i];

export const OS_MOBILE_CSS = `
.kos-meta { font-family: var(--mono, monospace); font-size: .72rem; letter-spacing: .08em; color: var(--neon, #39ff14);
  display: inline-flex; align-items: center; gap: 8px; white-space: nowrap; }
.kos-meta .kos-bat { color: var(--lilla, #d8b4fe); }
.kos-overlay { position: fixed; inset: 0; z-index: 95; background: rgba(5, 2, 10, .94);
  display: flex; flex-direction: column; padding: calc(10px + env(safe-area-inset-top)) 12px calc(12px + env(safe-area-inset-bottom));
  gap: 10px; overflow: hidden; }
.kos-overlay[hidden] { display: none; }
.kos-head { display: flex; align-items: center; gap: 8px; padding-bottom: 6px; border-bottom: 1px solid rgba(57,255,20,.28); }
.kos-head b { font-family: var(--mono, monospace); font-size: .92rem; letter-spacing: .12em; color: var(--neon, #39ff14); flex: 1; }
.kos-search { width: 100%; min-height: 42px; padding: 9px 12px; background: #080412; color: var(--text, #eef7f1);
  border: 1px solid rgba(168,85,247,.45); font-family: var(--mono, monospace); font-size: .9rem;
  clip-path: polygon(8px 0, 100% 0, 100% calc(100% - 8px), calc(100% - 8px) 100%, 0 100%, 0 8px); }
.kos-search:focus { outline: none; border-color: var(--neon, #39ff14); }
.kos-cats { display: flex; gap: 6px; overflow-x: auto; flex: none; padding: 2px 0; scrollbar-width: none; }
.kos-cats::-webkit-scrollbar { display: none; }
.kos-cat { flex: none; padding: 6px 11px; font-family: var(--mono, monospace); font-size: .74rem; letter-spacing: .04em;
  background: #10081e; color: var(--text, #eef7f1); border: 1px solid rgba(168,85,247,.35); cursor: pointer;
  clip-path: polygon(6px 0, 100% 0, calc(100% - 6px) 100%, 0 100%); }
.kos-cat.on { background: rgba(57,255,20,.16); border-color: var(--neon, #39ff14); color: var(--neon, #39ff14); }
.kos-section-lbl { font-family: var(--mono, monospace); font-size: .68rem; letter-spacing: .18em; color: var(--lilla, #d8b4fe);
  text-transform: uppercase; margin: 2px 2px 4px; }
.kos-scroll { flex: 1; min-height: 0; overflow-y: auto; -webkit-overflow-scrolling: touch; padding-bottom: 10px; }
.kos-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px 8px; }
.kos-tile { position: relative; display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 8px 4px;
  background: rgba(16, 8, 30, .72); border: 1px solid rgba(168,85,247,.25); border-left: 2px solid rgba(57,255,20,.55);
  color: var(--text, #eef7f1); cursor: pointer; text-align: center;
  clip-path: polygon(8px 0, 100% 0, 100% calc(100% - 8px), calc(100% - 8px) 100%, 0 100%, 0 8px); }
.kos-tile:active { transform: scale(.96); border-color: var(--neon, #39ff14); background: rgba(57,255,20,.12); }
.kos-tile img { width: 42px; height: 42px; object-fit: contain; border-radius: 9px; }
.kos-tile .kos-ini { width: 42px; height: 42px; display: grid; place-items: center; font-family: var(--mono, monospace);
  font-weight: 700; font-size: .95rem; color: var(--neon, #39ff14); background: rgba(57,255,20,.08);
  border: 1px solid rgba(57,255,20,.3); border-radius: 9px; }
.kos-tile span { font-size: .72rem; line-height: 1.2; max-width: 100%; overflow: hidden;
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; word-break: break-word; }
.kos-pin { position: absolute; top: 3px; right: 4px; font-size: .72rem; color: var(--muted, #86c9a4); opacity: .65; padding: 2px; }
.kos-pin.on { color: var(--neon, #39ff14); opacity: 1; }
.kos-foot { display: flex; gap: 8px; flex-wrap: wrap; padding-top: 8px; border-top: 1px solid rgba(168,85,247,.28); }
.kos-foot .btn { flex: 1; min-width: 110px; min-height: 38px; font-size: .78rem; padding: 6px 10px; }
.kos-favs { display: flex; justify-content: safe center; align-items: flex-start; gap: 6px; padding: 6px 4px 2px; flex: none; z-index: 15; overflow-x: auto; scrollbar-width: none; }
.kos-favs::-webkit-scrollbar { display: none; }
.kos-favs .kos-tile { flex: 0 0 50px; padding: 5px 1px; gap: 3px; }
.kos-favs .kos-tile img, .kos-favs .kos-tile .kos-ini { width: 34px; height: 34px; }
.kos-favs .kos-tile span { font-size: .58rem; -webkit-line-clamp: 1; }
/* ── Home Kestra OS dallo schizzo: stato, pagine, cruscotto col grafo, Liquid Glass, tendina ── */
#app.kos-home-on > header.top { display: none; }
#app.kos-home-on main { overflow: hidden; padding-bottom: 0; }
main > .kos-h2 { flex: 1 1 0; min-height: 0; flex-shrink: 1; }
.kos-h2 { position: relative; flex: none !important; display: flex; flex-direction: column; min-height: 0; margin: -4px -12px 0; }
.kos-status { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 6px 14px 4px;
  font-family: var(--mono, monospace); font-size: .72rem; color: var(--text, #eef7f1); flex: none; letter-spacing: .04em; }
.kos-status b { font-size: .9rem; color: var(--neon, #39ff14); letter-spacing: .1em; }
.kos-st-l, .kos-st-r { display: inline-flex; align-items: center; gap: 6px; min-width: 0; color: var(--lilla, #d8b4fe); }
.kos-st-r { gap: 10px; }
.kos-st-l img { width: 18px; height: 18px; }
.kos-st-l i { width: 6px; height: 6px; border-radius: 50%; background: #555; display: inline-block; }
.kos-st-l i.on { background: var(--neon, #39ff14); box-shadow: 0 0 6px var(--neon, #39ff14); }
.kos-pages { flex: 1; min-height: 0; display: flex; overflow-x: auto; overflow-y: hidden; scroll-snap-type: x mandatory;
  scrollbar-width: none; -webkit-overflow-scrolling: touch; overscroll-behavior-x: contain; }
.kos-pages::-webkit-scrollbar { display: none; }
.kos-page { flex: 0 0 100%; min-width: 0; scroll-snap-align: start; scroll-snap-stop: always; overflow-y: auto; overflow-x: hidden;
  padding: 4px 12px 10px; scrollbar-width: none; }
.kos-page-in { display: flex; flex-direction: column; gap: 10px; transform-origin: center; will-change: transform; }
.kos-row4 { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px 8px; }
.kos-rows { align-content: start; }
.kos-h2 .kos-tile { background: transparent; border: 0; clip-path: none; padding: 4px 2px; touch-action: pan-x pan-y; user-select: none; -webkit-user-select: none; }
.kos-h2 .kos-tile img, .kos-h2 .kos-tile .kos-ini, .kos-h2 .kos-folder-ico { width: 48px; height: 48px; }
.kos-h2 .kos-tile span { font-size: .68rem; -webkit-line-clamp: 1; text-shadow: 0 1px 3px #000; }
.kos-h2 .kos-pin { display: none; }
.kos-empty { min-height: 66px; }
.kos-folder-ico { display: grid; grid-template-columns: 1fr 1fr; gap: 3px; padding: 5px; border-radius: 14px;
  background: rgba(168,85,247,.16); border: 1px solid rgba(168,85,247,.45); box-shadow: inset 0 0 10px rgba(168,85,247,.25); backdrop-filter: blur(6px); }
.kos-h2 .kos-tile .kos-folder-ico img, .kos-folder-ico i { min-width: 0; min-height: 0; width: 100%; height: 100%; border-radius: 4px; object-fit: contain; display: block; background: rgba(57,255,20,.08); }
.kos-dash { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.55fr) minmax(0, 1fr); gap: 6px; align-items: center; }
.kos-col { display: flex; flex-direction: column; gap: 8px; }
.kos-mid { min-width: 0; }
.kos-brain2 { display: flex; flex-direction: column; aspect-ratio: 1 / 1.08; }
.kos-brain2 .hud-core { flex: 1; min-height: 0; }
.kos-brain2 .caption { flex: none; margin: 0; font-size: .7rem; line-height: 1.25; max-height: 2.5em; overflow: hidden; text-align: center; }
.kos-w { display: flex; flex-direction: column; align-items: center; gap: 3px; background: none; border: 0; padding: 0; color: var(--text, #eef7f1); cursor: pointer; touch-action: pan-x pan-y; user-select: none; -webkit-user-select: none; }
.kos-w-circle { position: relative; width: 100%; max-width: 106px; aspect-ratio: 1; border-radius: 50%;
  background: radial-gradient(circle, rgba(5,2,10,.92) 52%, rgba(168,85,247,.10) 70%, transparent 72%);
  box-shadow: 0 0 18px rgba(168,85,247,.18); }
.kos-scan { transform-origin: 50px 50px; animation: kosScan 6s linear infinite; }
@keyframes kosScan { to { transform: rotate(360deg); } }
.kos-seg { animation: kosSegIn .5s ease-out both; }
@keyframes kosSegIn { from { opacity: 0; } }
.kos-w-svg { position: absolute; inset: 0; width: 100%; height: 100%; }
.kos-w-in { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; font-family: var(--mono, monospace); line-height: 1.05; }
.kos-w-in b { font-size: .95rem; color: var(--neon, #39ff14); text-shadow: 0 0 6px rgba(57,255,20,.55); letter-spacing: .02em; }
.kos-w-in b.pink { color: var(--primary, #a855f7); font-size: .82rem; text-shadow: 0 0 6px rgba(168,85,247,.7); }
.kos-w-in small { font-size: .52rem; color: var(--lilla, #d8b4fe); letter-spacing: .06em; }
.kos-w-in.act { justify-content: space-between; padding: 14% 0 12%; }
.kos-w-in.top { justify-content: flex-start; padding-top: 20%; }
.kos-w-lbl { font-family: var(--mono, monospace); font-size: .54rem; color: var(--muted, #86c9a4); text-align: center; line-height: 1.25; width: 100%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.kos-w-lbl i { font-style: normal; margin: 0 1px 0 3px; }
.kos-bar-grow { transform-box: fill-box; transform-origin: bottom; animation: kosGrow .9s cubic-bezier(.2,.8,.2,1) both; }
@keyframes kosGrow { from { transform: scaleY(0); } }
/* Barra Liquid Glass per scrivere a Kestra */
.kos-glass { position: relative; width: 74%; align-self: center; margin: 0 auto; border-radius: 22px; padding: 2px 3px; background: linear-gradient(135deg, rgba(255,255,255,.14), rgba(168,85,247,.10) 45%, rgba(57,255,20,.08));
  border: 1px solid rgba(255,255,255,.22); box-shadow: inset 0 1px 0 rgba(255,255,255,.35), inset 0 -8px 18px rgba(168,85,247,.15), 0 8px 24px rgba(0,0,0,.45);
  backdrop-filter: blur(18px) saturate(1.6); -webkit-backdrop-filter: blur(18px) saturate(1.6); }
.kos-glass .composer { margin: 0; padding: 0; background: transparent; border: 0; box-shadow: none; flex-wrap: nowrap; gap: 4px; }
.kos-glass .composer > button:not([aria-label="Invia"]):not([aria-pressed]) { display: none; }
.kos-glass .composer textarea { background: transparent; border: 0; box-shadow: none; min-height: 32px; padding: 6px 10px; font-size: .82rem; }
.kos-glass .composer .btn.icon { width: 32px; height: 32px; min-width: 32px; min-height: 32px; padding: 0; border-radius: 50%; }
.kos-glass .composer .btn.icon svg { width: 16px; height: 16px; }
.kos-wins { display: flex; flex-direction: column; gap: 8px; }
.kos-wins:empty { display: none; }
.kos-wins .hud-win { position: relative !important; left: auto !important; top: auto !important; width: auto !important; max-width: none; margin: 0; transform: none; }
.kos-dots { display: flex; justify-content: center; gap: 6px; padding: 2px 0; flex: none; }
.kos-dots i { width: 6px; height: 6px; border-radius: 50%; background: rgba(168,85,247,.4); transition: all .25s; }
.kos-dots i.on { width: 18px; border-radius: 3px; background: var(--neon, #39ff14); box-shadow: 0 0 6px var(--neon, #39ff14); }
.kos-handle { flex: none; display: flex; flex-direction: column; align-items: center; gap: 2px; padding: 2px 0 4px; background: none; border: 0;
  color: var(--muted, #86c9a4); font-family: var(--mono, monospace); font-size: .6rem; letter-spacing: .14em; text-transform: uppercase; cursor: pointer; }
.kos-handle i { width: 38px; height: 4px; border-radius: 2px; background: rgba(216,180,254,.55); }
.kos-editing [data-slot] { animation: kosWiggle .32s ease-in-out infinite alternate; }
.kos-editing [data-slot]:nth-child(2n) { animation-delay: -.16s; }
@keyframes kosWiggle { from { transform: rotate(-1.6deg); } to { transform: rotate(1.6deg); } }
.kos-lift { outline: 2px dashed var(--neon, #39ff14); outline-offset: 2px; animation: none !important; transform: scale(1.06); }
.kos-done { position: absolute; top: 4px; right: 50%; transform: translateX(50%); z-index: 30; }
.kos-ask { width: 100%; margin-top: 6px; }
.kos-caption { margin: -4px 4px 0 !important; font-size: .78rem !important; line-height: 1.3; max-height: 2.7em; overflow: hidden; text-align: center; }
`;

export function createMobileOS({ native, nativeCall, nativeJson, toast, onRender, ask }) {
  const supported = !!(native && typeof native.getInstalledApps === 'function');
  let apps = [];
  let loaded = false;
  let open = false;
  let query = '';
  let activeCat = '';
  let editPins = false;
  let overlayEl = null;

  const loadPins = () => {
    try { return JSON.parse(localStorage.getItem(PINS_KEY) || '[]') || []; } catch { return []; }
  };
  let pins = loadPins();
  const savePins = () => { try { localStorage.setItem(PINS_KEY, JSON.stringify(pins)); } catch {} };

  function loadApps(force = false) {
    if (!supported) return;
    if (loaded && !force) return;
    const raw = nativeJson(force ? 'refreshInstalledApps' : 'getInstalledApps');
    if (Array.isArray(raw)) {
      apps = raw;
      loaded = true;
    }
  }

  function isLauncher() {
    return supported && nativeCall('isLauncher') === true;
  }

  function togglePin(pkg) {
    if (pins.includes(pkg)) pins = pins.filter(p => p !== pkg);
    else pins = [...pins, pkg].slice(0, 12);
    savePins();
    renderDrawer();
  }

  function launchApp(a) {
    closeDrawer();
    const ok = nativeCall('openPackage', a.pkg) === true || nativeCall('openApp', a.name) === true;
    if (!ok) toast(`Non riesco ad aprire ${a.name}.`);
  }

  function tileEl(a) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'kos-tile';
    btn.onclick = () => (editPins ? togglePin(a.pkg) : launchApp(a));
    if (a.icon) {
      const img = document.createElement('img');
      img.src = a.icon;
      img.alt = '';
      img.loading = 'lazy';
      btn.append(img);
    } else {
      const ini = document.createElement('div');
      ini.className = 'kos-ini';
      ini.textContent = String(a.name || '?').slice(0, 2).toUpperCase();
      btn.append(ini);
    }
    const lbl = document.createElement('span');
    lbl.textContent = a.name || a.pkg;
    btn.append(lbl);
    if (editPins || pins.includes(a.pkg)) {
      const star = document.createElement('i');
      star.className = 'kos-pin' + (pins.includes(a.pkg) ? ' on' : '');
      star.textContent = pins.includes(a.pkg) ? '★' : '☆';
      btn.append(star);
    }
    return btn;
  }

  function ensureOverlay() {
    if (overlayEl) return overlayEl;
    overlayEl = document.createElement('div');
    overlayEl.id = 'kos-drawer';
    overlayEl.className = 'kos-overlay';
    overlayEl.hidden = true;
    document.body.append(overlayEl);
    return overlayEl;
  }

  function renderDrawer() {
    const el = ensureOverlay();
    el.hidden = !open;
    if (!open) return;
    el.replaceChildren();

    // Intestazione
    const head = document.createElement('div');
    head.className = 'kos-head';
    const title = document.createElement('b');
    const now = new Date().toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
    const bat = nativeJson('getBattery') || {};
    const batTxt = bat.level >= 0 ? ` · ${bat.charging ? '⚡' : ''}${bat.level}%` : '';
    title.textContent = homeMode() ? '◆ KESTRA' : `◆ KESTRA OS · ${now}${batTxt}`;

    const pinBtn = document.createElement('button');
    pinBtn.type = 'button';
    pinBtn.className = 'hud-pill' + (editPins ? ' active' : '');
    pinBtn.textContent = editPins ? '★ Fine' : '★ Preferite';
    pinBtn.onclick = () => { editPins = !editPins; renderDrawer(); };

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'hud-pill';
    closeBtn.textContent = '✕';
    closeBtn.setAttribute('aria-label', 'Chiudi cassetto app');
    closeBtn.onclick = closeDrawer;

    head.append(title, pinBtn, closeBtn);

    // Ricerca istantanea
    const search = document.createElement('input');
    search.type = 'search';
    search.className = 'kos-search';
    search.placeholder = homeMode() ? 'Cerca un\'app o chiedi a Kestra…' : 'Cerca un\'app sul telefono…';
    search.value = query;
    search.oninput = () => {
      query = search.value;
      renderGridOnly();
    };
    search.onkeydown = (e) => {
      if (e.key === 'Enter') {
        const list = filteredApps();
        if (list[0]) launchApp(list[0]);
        else if (query.trim() && ask) { const q = query.trim(); closeDrawer(); ask(q); }
      } else if (e.key === 'Escape') {
        closeDrawer();
      }
    };

    // Cartelle / categorie (nella tendina le app sono libere: le cartelle si vedono solo aprendone una dalla Home)
    const catsWrap = document.createElement('div');
    catsWrap.className = 'kos-cats';
    if (homeMode() && !activeCat) catsWrap.style.display = 'none';
    const counts = {};
    for (const a of apps) counts[a.cat || 'Altro'] = (counts[a.cat || 'Altro'] || 0) + 1;
    const catKeys = [''].concat(CAT_ORDER.filter(c => counts[c]));
    for (const c of catKeys) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'kos-cat' + (activeCat === c ? ' on' : '');
      b.textContent = c ? `${CAT_ICONS[c] || '▣'} ${c} (${counts[c]})` : `◈ Tutte (${apps.length})`;
      b.onclick = () => { activeCat = c; query = ''; search.value = ''; renderDrawer(); };
      catsWrap.append(b);
    }

    // Corpo scorrevole (preferite + griglia app)
    const scroll = document.createElement('div');
    scroll.className = 'kos-scroll';

    function filteredApps() {
      const q = query.trim().toLowerCase();
      return apps.filter(a => {
        if (q) return (a.name || '').toLowerCase().includes(q) || (a.cat || '').toLowerCase().includes(q);
        return !activeCat || (a.cat || 'Altro') === activeCat;
      });
    }

    function renderGridOnly() {
      scroll.replaceChildren();
      const q = query.trim();
      if (!q && !activeCat && pins.length) {
        const pinned = pins.map(p => apps.find(a => a.pkg === p)).filter(Boolean);
        if (pinned.length) {
          const lbl = document.createElement('div');
          lbl.className = 'kos-section-lbl';
          lbl.textContent = '★ Preferite';
          const g = document.createElement('div');
          g.className = 'kos-grid';
          for (const a of pinned) g.append(tileEl(a));
          scroll.append(lbl, g);
        }
      }
      const list = filteredApps();
      const lbl = document.createElement('div');
      lbl.className = 'kos-section-lbl';
      lbl.style.marginTop = (!q && !activeCat && pins.length) ? '12px' : '2px';
      lbl.textContent = q ? `Risultati (${list.length})` : (activeCat ? `${CAT_ICONS[activeCat] || '▣'} ${activeCat}` : `Tutte le app (${list.length})`);
      const grid = document.createElement('div');
      grid.className = 'kos-grid';
      if (!list.length && q && ask) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'btn primary kos-ask';
        b.textContent = `◆ Chiedi a Kestra: "${q}"`;
        b.onclick = () => { closeDrawer(); ask(q); };
        scroll.append(lbl, b);
      } else if (!list.length) {
        const empty = document.createElement('p');
        empty.className = 'muted small';
        empty.textContent = 'Nessuna app trovata.';
        scroll.append(lbl, empty);
      } else {
        for (const a of list) grid.append(tileEl(a));
        scroll.append(lbl, grid);
      }
    }
    renderGridOnly();

    // Controlli rapidi sistema in fondo
    const foot = document.createElement('div');
    foot.className = 'kos-foot';
    const bSys = document.createElement('button');
    bSys.type = 'button';
    bSys.className = 'btn';
    bSys.textContent = '⚙ Impostazioni Android';
    bSys.onclick = () => { closeDrawer(); nativeCall('openSystemSettings'); };

    const bHome = document.createElement('button');
    bHome.type = 'button';
    bHome.className = 'btn' + (isLauncher() ? '' : ' primary');
    bHome.textContent = isLauncher() ? '🏠 Cambia Home' : '🏠 Imposta Kestra Home';
    bHome.onclick = () => { closeDrawer(); nativeCall('openLauncherSettings'); setTimeout(() => onRender?.(), 2500); };

    const bRef = document.createElement('button');
    bRef.type = 'button';
    bRef.className = 'btn';
    bRef.textContent = '↻ Rileggi app';
    bRef.onclick = () => { loadApps(true); renderDrawer(); toast(`Caricate ${apps.length} app.`); };

    foot.append(bSys, bHome, bRef);
    el.append(head, search, catsWrap, scroll, foot);
  }

  function openDrawer() {
    if (!supported) return;
    loadApps(false);
    open = true;
    editPins = false;
    renderDrawer();
  }

  function closeDrawer() {
    if (!open) return false;
    open = false;
    editPins = false;
    query = '';
    if (overlayEl) overlayEl.hidden = true;
    return true;
  }

  // Tasto Indietro di Android: chiude prima la cartella/cassetto App
  window.kestraBack = () => {
    if (open) {
      if (activeCat) { activeCat = ''; renderDrawer(); return true; }
      return closeDrawer();
    }
    return false;
  };

  function headerMeta(h) {
    if (!supported || !isLauncher()) return null;
    const now = new Date().toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
    const bat = nativeJson('getBattery') || {};
    return h('span', { class: 'kos-meta' },
      now,
      bat.level >= 0 ? h('span', { class: 'kos-bat' }, `${bat.charging ? '⚡' : ''}${bat.level}%`) : null);
  }

  // Fila di app fissa nella schermata principale (come il dock di una Home vera):
  // le ★ Preferite, altrimenti telefono/messaggi/WhatsApp/browser/fotocamera/impostazioni, e "◆" per tutte.
  let favsScheduled = false;
  function favStrip(h) {
    if (!supported || homeMode()) return null;
    if (!loaded) {
      // L'elenco con le icone si prepara in sottofondo all'avvio: lo chiediamo appena è pronto, senza bloccare il primo disegno.
      if (!favsScheduled) { favsScheduled = true; setTimeout(() => { loadApps(false); if (loaded) onRender?.(); }, 1200); }
      return null;
    }
    let list = pins.map(p => apps.find(a => a.pkg === p)).filter(Boolean);
    if (!list.length) {
      for (const re of DEFAULT_FAVS) {
        const a = apps.find(x => re.test(x.name || '') && !list.includes(x));
        if (a) list.push(a);
      }
    }
    list = list.slice(0, 6);
    const all = document.createElement('button');
    all.type = 'button';
    all.className = 'kos-tile';
    all.title = 'Tutte le app e cartelle';
    const ini = document.createElement('div');
    ini.className = 'kos-ini';
    ini.textContent = '◆';
    const lbl = document.createElement('span');
    lbl.textContent = 'App';
    all.append(ini, lbl);
    all.onclick = openDrawer;
    return h('div', { class: 'kos-favs', role: 'toolbar', 'aria-label': 'App preferite' }, ...list.map(tileEl), all);
  }

  // ── Home Kestra OS: attiva da sola quando Kestra è l'App Home di Android; si può forzare da Impostazioni. ──
  const HOME_KEY = 'kestra_os_home';
  function homePref() { try { return localStorage.getItem(HOME_KEY); } catch { return null; } }
  function homeMode() {
    if (!supported) return false;
    const p = homePref();
    if (p === '1') return true;
    if (p === '0') return false;
    return isLauncher();
  }
  function setHomeMode(on) { try { localStorage.setItem(HOME_KEY, on ? '1' : '0'); } catch {} onRender?.(); }

  function favApps() {
    let list = pins.map(p => apps.find(a => a.pkg === p)).filter(Boolean);
    if (!list.length) {
      for (const re of DEFAULT_FAVS) {
        const a = apps.find(x => re.test(x.name || '') && !list.includes(x));
        if (a) list.push(a);
      }
    }
    return list;
  }

  function folderTile(cat, list) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'kos-tile';
    btn.dataset.kosKey = 'cat:' + cat;
    const ico = document.createElement('div');
    ico.className = 'kos-folder-ico';
    for (const a of list.slice(0, 4)) {
      if (a.icon) { const im = document.createElement('img'); im.src = a.icon; im.alt = ''; ico.append(im); }
      else ico.append(document.createElement('i'));
    }
    const lbl = document.createElement('span');
    lbl.textContent = cat;
    btn.append(ico, lbl);
    btn.onclick = () => { activeCat = cat; query = ''; openDrawer(); };
    return btn;
  }

  // Le app e le schede si spostano scivolando (FLIP): ricordiamo dove stava ogni pezzo nella griglia.
  let lastPos = new Map();
  let gridScroll = 0;
  function animateGrid(grid) {
    requestAnimationFrame(() => {
      if (!grid.isConnected) return;
      grid.scrollTop = gridScroll;
      const next = new Map();
      for (const el of grid.querySelectorAll('[data-kos-key]')) {
        const k = el.dataset.kosKey;
        const p = { x: el.offsetLeft, y: el.offsetTop };
        next.set(k, p);
        const old = lastPos.get(k);
        if (!el.animate) continue;
        if (old && (old.x !== p.x || old.y !== p.y)) {
          el.animate([{ transform: `translate(${old.x - p.x}px, ${old.y - p.y}px)` }, { transform: 'none' }],
            { duration: 420, easing: 'cubic-bezier(.2,.8,.2,1)' });
        } else if (!old && lastPos.size) {
          el.animate([{ opacity: 0, transform: 'scale(.92)' }, { opacity: 1, transform: 'none' }], { duration: 320, easing: 'ease-out' });
        }
      }
      lastPos = next;
    });
  }

  // ── Home dallo schizzo di Alessio (26/11/2026 sera) ──
  // Barra di stato · pagine di app che scorrono (1ª pagina: cartelle + cruscotto con il grafo al centro, cerchi ai lati,
  // barra Liquid Glass per scrivere) · su = tendina con tutte le app · tenendo premuto si spostano app e widget.
  const LAYOUT_KEY = 'kestra_os_layout_v2';
  let page = 0;
  let editMode = false;
  let dragFrom = null;
  const WIDGETS = ['cal', 'act', 'next', 'week'];

  function loadLayout() {
    let L = null;
    try { L = JSON.parse(localStorage.getItem(LAYOUT_KEY) || 'null'); } catch {}
    if (!L || !Array.isArray(L.p1) || !Array.isArray(L.pages) || !Array.isArray(L.w)) L = null;
    const byCat = new Map();
    for (const a of apps) { const c = a.cat || 'Altro'; if (!byCat.has(c)) byCat.set(c, []); byCat.get(c).push(a); }
    const validKey = (k) => k === '' || (k?.startsWith('cat:') ? byCat.has(k.slice(4)) : !!apps.find(a => 'app:' + a.pkg === k));
    if (!L) {
      // Prima pagina: le app raggruppate in cartelle secondo logica, poi le app di tutti i giorni.
      const p1 = CAT_ORDER.filter(c => byCat.get(c)?.length).map(c => 'cat:' + c);
      for (const a of favApps()) if (p1.length < 12) p1.push('app:' + a.pkg);
      while (p1.length < 12) p1.push('');
      L = { p1: p1.slice(0, 12), pages: [], w: WIDGETS.slice() };
    }
    L.p1 = L.p1.map(k => (validKey(k) ? k : ''));
    while (L.p1.length < 12) L.p1.push('');
    // Pagine seguenti: tutte le app una per una; le app nuove si aggiungono in fondo, quelle disinstallate spariscono.
    const placed = new Set();
    L.pages = L.pages.map(pg => pg.map(k => (validKey(k) && k.startsWith('app:') && !placed.has(k) ? (placed.add(k), k) : '')));
    const missing = apps.filter(a => !placed.has('app:' + a.pkg)).map(a => 'app:' + a.pkg);
    for (const k of missing) {
      let pg = L.pages.find(x => x.length < 20 || x.includes(''));
      if (!pg) { pg = []; L.pages.push(pg); }
      const hole = pg.indexOf('');
      if (hole >= 0) pg[hole] = k; else pg.push(k);
    }
    L.pages = L.pages.map(pg => { const x = pg.slice(0, 20); while (x.length < 20) x.push(''); return x; }).filter(pg => pg.some(Boolean));
    if (!WIDGETS.every(w => L.w.includes(w)) || L.w.length !== 4) L.w = WIDGETS.slice();
    return L;
  }
  function saveLayout(L) { try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(L)); } catch {} }

  function slotEl(key, slotId) {
    let el;
    if (!key) { el = document.createElement('div'); el.className = 'kos-tile kos-empty'; }
    else if (key.startsWith('cat:')) {
      const cat = key.slice(4);
      el = folderTile(cat, apps.filter(a => (a.cat || 'Altro') === cat));
    } else {
      const a = apps.find(x => 'app:' + x.pkg === key);
      el = a ? tileEl(a) : document.createElement('div');
    }
    el.dataset.slot = slotId;
    el.dataset.kosKey = key || ('empty:' + slotId);
    return el;
  }

  // ── Grafici: cerchi di caricamento con la percentuale dentro ──
  const NS = 'http://www.w3.org/2000/svg';
  const svgEl = (tag, attrs) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; };
  // Anelli HUD: segmenti staccati come un display, punta luminosa sul valore, tacche esterne e un arco che scansiona.
  function ring(svg, r, pct, color, width = 5, from = -90, span = 360) {
    const segs = Math.max(12, Math.round((r * span) / 360 * 1.15));
    const step = span / segs;
    const gap = step * 0.28;
    const v = Math.max(0, Math.min(1, pct / 100));
    const on = Math.round(segs * v);
    const arc = (a0, a1) => {
      const p0 = [50 + r * Math.cos((a0 * Math.PI) / 180), 50 + r * Math.sin((a0 * Math.PI) / 180)];
      const p1 = [50 + r * Math.cos((a1 * Math.PI) / 180), 50 + r * Math.sin((a1 * Math.PI) / 180)];
      return `M${p0[0].toFixed(2)} ${p0[1].toFixed(2)} A${r} ${r} 0 0 1 ${p1[0].toFixed(2)} ${p1[1].toFixed(2)}`;
    };
    const g = svgEl('g', {});
    for (let i = 0; i < segs; i++) {
      const a0 = from + i * step, a1 = a0 + step - gap;
      const lit = i < on;
      g.append(svgEl('path', { d: arc(a0, a1), fill: 'none', stroke: lit ? color : 'rgba(216,180,254,.13)', 'stroke-width': width,
        ...(lit ? { style: `filter: drop-shadow(0 0 2.5px ${color})`, class: 'kos-seg', 'data-i': i } : {}) }));
    }
    if (on > 0) {
      const ae = ((from + on * step - gap / 2) * Math.PI) / 180;
      g.append(svgEl('circle', { cx: 50 + r * Math.cos(ae), cy: 50 + r * Math.sin(ae), r: width * 0.42, fill: '#fff', style: `filter: drop-shadow(0 0 4px ${color})` }));
    }
    svg.append(g);
  }
  function hudFrame(svg, color) {
    // Tacche esterne ogni 6°, più lunghe ogni 30°; arco scanner che gira piano; cerchio interno a puntini.
    for (let i = 0; i < 60; i++) {
      const a = (i * 6 * Math.PI) / 180, long = i % 5 === 0;
      const r0 = long ? 46.2 : 47.4, r1 = 49.2;
      svg.append(svgEl('line', { x1: 50 + r0 * Math.cos(a), y1: 50 + r0 * Math.sin(a), x2: 50 + r1 * Math.cos(a), y2: 50 + r1 * Math.sin(a),
        stroke: long ? color : 'rgba(216,180,254,.28)', 'stroke-width': long ? 0.9 : 0.5 }));
    }
    const scan = svgEl('g', { class: 'kos-scan' });
    scan.append(svgEl('path', { d: 'M50 0.8 A49.2 49.2 0 0 1 84.8 15.2', fill: 'none', stroke: color, 'stroke-width': 1.2, 'stroke-linecap': 'round', opacity: 0.85 }));
    svg.append(scan);
    svg.append(svgEl('circle', { cx: 50, cy: 50, r: 19, fill: 'none', stroke: 'rgba(216,180,254,.22)', 'stroke-width': 0.6, 'stroke-dasharray': '0.6 2.2' }));
  }
  // Testo dentro il cerchio disegnato nell'SVG: centrato al millimetro e ridotto se non ci sta.
  function txt(svg, y, str, size, color, maxW = 50, weight = 700) {
    str = String(str);
    const attrs = { x: 50, y, 'text-anchor': 'middle', 'dominant-baseline': 'middle', 'font-size': size, 'font-weight': weight,
      fill: color, 'font-family': 'ui-monospace, "JetBrains Mono", "Share Tech Mono", monospace', 'letter-spacing': size < 7 ? 0.6 : 0.2 };
    if (str.length * size * 0.62 > maxW) Object.assign(attrs, { textLength: maxW, lengthAdjust: 'spacingAndGlyphs' });
    if (size >= 9) attrs.style = `filter: drop-shadow(0 0 2px ${color})`;
    const e = svgEl('text', attrs);
    e.textContent = str;
    svg.append(e);
  }
  const pctOf = (a, b) => (b > 0 ? Math.round((a / b) * 100) : 0);

  function widgetEl(id, d) {
    const t = d.t || {};
    const box = document.createElement('button');
    box.type = 'button';
    box.className = 'kos-w';
    box.dataset.slot = 'w:' + id;
    box.dataset.kosKey = 'w:' + id;
    const svg = svgEl('svg', { viewBox: '0 0 100 100', class: 'kos-w-svg' });
    const center = document.createElement('div');
    center.className = 'kos-w-in';
    const lbl = document.createElement('span');
    lbl.className = 'kos-w-lbl';
    if (id === 'cal') {
      // Calorie fuori, proteine e carboidrati negli anelli dentro (stile anelli attività).
      const pK = pctOf(t.eaten || 0, t.target || 0);
      const carbT = Math.round(((t.target || 2000) * 0.45) / 4);
      hudFrame(svg, '#39ff14');
      ring(svg, 41, pK, '#39ff14', 5);
      ring(svg, 33, pctOf(t.protein || 0, t.proteinTarget || 0), '#a855f7', 4.5);
      ring(svg, 26, pctOf(t.carbs || 0, carbT), '#d8b4fe', 4);
      txt(svg, 46, `${pK}%`, 12, '#39ff14', 36);
      txt(svg, 57, `${Math.round(t.eaten || 0)} kcal`, 5.4, '#d8b4fe', 34, 500);
      lbl.innerHTML = `<i style="color:#a855f7">◆</i>P ${Math.round(t.protein || 0)}g <i style="color:#d8b4fe">◆</i>C ${Math.round(t.carbs || 0)}g`;
      box.onclick = d.onCal;
    } else if (id === 'act') {
      // Passi sopra e attività sotto, in un emiciclo intorno al cerchio; dentro solo le percentuali e barrette che crescono.
      const pS = pctOf(t.steps || 0, 10000);
      const pA = pctOf(t.burned || 0, 300);
      hudFrame(svg, '#a855f7');
      ring(svg, 41, pS, '#39ff14', 5, 182, 176);
      ring(svg, 41, pA, '#a855f7', 5, 2, 176);
      const bars = (d.days || []).slice(0, 7).reverse();
      const max = Math.max(1, ...bars.map(x => x.steps || 0));
      bars.forEach((x, i) => {
        const hgt = 1.5 + 8 * ((x.steps || 0) / max);
        svg.append(svgEl('rect', { x: 31.5 + i * 5.3, y: 55 - hgt, width: 3.8, height: hgt, rx: 0.8, fill: i === bars.length - 1 ? '#39ff14' : 'rgba(57,255,20,.4)', class: 'kos-bar-grow', style: i === bars.length - 1 ? 'filter: drop-shadow(0 0 2px #39ff14)' : '' }));
      });
      txt(svg, 25, 'PASSI', 4.8, '#d8b4fe', 30, 500);
      txt(svg, 36, `${pS}%`, 10, '#39ff14', 34);
      txt(svg, 66, `${pA}%`, 10, '#a855f7', 34);
      txt(svg, 76, 'ATTIVITÀ', 4.8, '#d8b4fe', 32, 500);
      lbl.textContent = `${Math.round(t.steps || 0)} passi · ${Math.round(t.burned || 0)} kcal`;
      box.onclick = d.onAct;
    } else if (id === 'next') {
      const n = d.nextItem;
      const mins = n?.inMs != null ? Math.max(0, Math.round(n.inMs / 60000)) : null;
      hudFrame(svg, '#39ff14');
      ring(svg, 41, mins != null ? 100 - Math.min(100, (mins / (24 * 60)) * 100) : 0, '#39ff14', 5);
      const rel = mins == null ? '' : mins < 60 ? `${mins} min` : mins < 24 * 60 ? `${Math.floor(mins / 60)} h ${String(mins % 60).padStart(2, '0')}` : `${Math.round(mins / 1440)} gg`;
      txt(svg, 38, n ? 'TRA' : 'AGENDA', 5.4, '#d8b4fe', 34, 500);
      txt(svg, 52, n ? (rel || '—') : 'libero', 11, '#39ff14', 54);
      lbl.textContent = n ? (n.title.length > 22 ? n.title.slice(0, 21) + '…' : n.title) : 'Nessun impegno';
      box.onclick = d.onNext;
    } else {
      // Ultimi 7 giorni: media kcal rispetto all'obiettivo, barrette per giorno.
      const days = (d.days || []).slice(0, 7).reverse();
      const avg = days.length ? days.reduce((a, x) => a + (x.kcal || 0), 0) / days.length : 0;
      const pW = pctOf(avg, t.target || 0);
      hudFrame(svg, '#a855f7');
      ring(svg, 41, pW, '#a855f7', 5);
      const max = Math.max(1, t.target || 1, ...days.map(x => x.kcal || 0));
      days.forEach((x, i) => {
        const hgt = 2 + 16 * ((x.kcal || 0) / max);
        svg.append(svgEl('rect', { x: 31.5 + i * 5.3, y: 72 - hgt, width: 3.8, height: hgt, rx: 1, fill: (x.kcal || 0) > (t.target || 1e9) ? '#d8b4fe' : 'rgba(168,85,247,.8)', class: 'kos-bar-grow' }));
      });
      txt(svg, 33, `${pW}%`, 11, '#a855f7', 36);
      txt(svg, 43, 'MEDIA 7 GG', 4.6, '#d8b4fe', 34, 500);
      lbl.textContent = `${Math.round(avg)} kcal al giorno`;
      box.onclick = d.onWeek;
    }
    const circle = document.createElement('div');
    circle.className = 'kos-w-circle';
    circle.append(svg, center);
    box.append(circle, lbl);
    return box;
  }

  function statusBar(d) {
    const bar = document.createElement('div');
    bar.className = 'kos-status';
    const now = new Date().toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
    const bat = nativeJson('getBattery') || {};
    const nn = nativeJson('getNetwork') || {};
    const net = { online: typeof nn.online === 'boolean' ? nn.online : navigator.onLine, wifi: typeof nn.wifi === 'boolean' ? nn.wifi : null };
    const wifi = !net.online ? '✕ offline' : net.wifi === true ? '◉ Wi-Fi' : net.wifi === false ? '📶 dati' : '◉ online';
    bar.innerHTML = `<span class="kos-st-l"><img src="/logo.png" alt="">${d.listening ? '<i class="on"></i>in ascolto' : '<i></i>muto'}</span>`
      + `<b>${now}</b>`
      + `<span class="kos-st-r">${wifi}<span>${bat.level >= 0 ? (bat.charging ? '⚡' : '') + bat.level + '%' : ''}</span></span>`;
    return bar;
  }

  // Movimento: tenendo premuto si entra in modifica; si trascina un'app o un widget sopra un altro e si scambiano.
  function wireEdit(root, L) {
    let timer = null;
    root.addEventListener('pointerdown', (e) => {
      const slot = e.target.closest('[data-slot]');
      if (!slot) return;
      if (editMode) { dragFrom = slot.dataset.slot; slot.classList.add('kos-lift'); return; }
      timer = setTimeout(() => { editMode = true; dragFrom = slot.dataset.slot; onRender?.(); navigator.vibrate?.(25); }, 520);
    });
    const cancel = () => clearTimeout(timer);
    root.addEventListener('pointermove', (e) => { if (Math.abs(e.movementX) + Math.abs(e.movementY) > 6) cancel(); });
    root.addEventListener('pointerup', (e) => {
      cancel();
      if (!editMode || !dragFrom) return;
      const over = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-slot]');
      const to = over?.dataset.slot;
      const from = dragFrom;
      dragFrom = null;
      if (!to || to === from) { root.querySelectorAll('.kos-lift').forEach(x => x.classList.remove('kos-lift')); return; }
      const get = (id) => (id.startsWith('w:') ? ['w', L.w.indexOf(id.slice(2))] : id.startsWith('p1:') ? ['p1', +id.slice(3)] : ['pg', id.slice(3).split('.').map(Number)]);
      const read = ([k, i]) => (k === 'w' ? L.w[i] : k === 'p1' ? L.p1[i] : L.pages[i[0]][i[1]]);
      const write = ([k, i], v) => { if (k === 'w') L.w[i] = v; else if (k === 'p1') L.p1[i] = v; else L.pages[i[0]][i[1]] = v; };
      const A = get(from), B = get(to);
      if ((A[0] === 'w') !== (B[0] === 'w')) return; // i widget si scambiano tra loro, le app tra loro
      const va = read(A), vb = read(B);
      write(A, vb); write(B, va);
      saveLayout(L);
      onRender?.();
    });
    root.addEventListener('click', (e) => { if (editMode && e.target.closest('[data-slot]')) { e.stopPropagation(); e.preventDefault(); } }, true);
  }

  function home(h, { brain, caption = null, composer, widgets = [], banner = null, dash = {} }) {
    if (!loaded && !favsScheduled) {
      favsScheduled = true;
      setTimeout(() => { loadApps(false); if (loaded) onRender?.(); }, 600);
    }
    const L = loadLayout();
    const root = document.createElement('div');
    root.className = 'kos-h2' + (editMode ? ' kos-editing' : '');
    root.append(statusBar(dash));

    const pages = document.createElement('div');
    pages.className = 'kos-pages';

    // ── Pagina 1 ──
    const p1 = document.createElement('div');
    p1.className = 'kos-page kos-page1';
    const top = document.createElement('div');
    top.className = 'kos-row4';
    L.p1.slice(0, 4).forEach((k, i) => top.append(slotEl(k, 'p1:' + i)));
    const dashEl = document.createElement('div');
    dashEl.className = 'kos-dash';
    const colL = document.createElement('div'); colL.className = 'kos-col';
    const colR = document.createElement('div'); colR.className = 'kos-col';
    colL.append(widgetEl(L.w[0], dash), widgetEl(L.w[1], dash));
    colR.append(widgetEl(L.w[2], dash), widgetEl(L.w[3], dash));
    const mid = document.createElement('div');
    mid.className = 'kos-mid';
    mid.append(brain);
    dashEl.append(colL, mid, colR);
    const glass = document.createElement('div');
    glass.className = 'kos-glass';
    glass.append(composer);
    const wins = document.createElement('div');
    wins.className = 'kos-wins';
    for (const w of widgets) {
      if (!w) continue;
      const wrap = document.createElement('div');
      wrap.className = 'kos-widget';
      wrap.dataset.kosKey = 'hud:' + (w.dataset?.hudId || '');
      wrap.append(w);
      wins.append(wrap);
    }
    const bottom = document.createElement('div');
    bottom.className = 'kos-row4 kos-rows';
    L.p1.slice(4, 12).forEach((k, i) => bottom.append(slotEl(k, 'p1:' + (i + 4))));
    if (caption) caption.classList.add('kos-caption');
    p1.append(top, dashEl, caption, glass);
    if (banner) p1.append(banner);
    p1.append(wins, bottom);
    const p1w = document.createElement('div');
    p1w.className = 'kos-page';
    p1.classList.remove('kos-page');
    p1.classList.add('kos-page-in');
    p1w.append(p1);
    pages.append(p1w);

    // ── Altre pagine: tutte le app ──
    L.pages.forEach((pg, pi) => {
      const el = document.createElement('div');
      el.className = 'kos-page';
      const g = document.createElement('div');
      g.className = 'kos-row4 kos-rows';
      pg.forEach((k, i) => g.append(slotEl(k, `pg:${pi}.${i}`)));
      const inner = document.createElement('div');
      inner.className = 'kos-page-in';
      inner.append(g);
      el.append(inner);
      pages.append(el);
    });

    const dots = document.createElement('div');
    dots.className = 'kos-dots';
    const nPages = 1 + L.pages.length;
    for (let i = 0; i < nPages; i++) dots.append(Object.assign(document.createElement('i'), { className: i === page ? 'on' : '' }));

    // Cambio pagina con effetto: le pagine ruotano leggermente come un cubo mentre si scorre.
    const fx = () => {
      const w = pages.clientWidth || 1;
      const pos = pages.scrollLeft / w;
      [...pages.children].forEach((pgEl, i) => {
        // L'effetto va sul contenuto, non sulla pagina: così l'aggancio dello scorrimento resta esatto.
        const el = pgEl.firstElementChild;
        if (!el) return;
        const dd = i - pos;
        const a = Math.max(-1, Math.min(1, dd));
        el.style.transform = `perspective(1100px) rotateY(${a * -28}deg) scale(${1 - Math.abs(a) * 0.1})`;
        el.style.opacity = String(1 - Math.abs(a) * 0.55);
      });
      const cur = Math.round(pos);
      if (cur !== page) { page = cur; [...dots.children].forEach((d, i) => d.className = i === page ? 'on' : ''); }
    };
    pages.addEventListener('scroll', fx, { passive: true });

    // Tirando su dal fondo si apre la tendina con tutte le app.
    let sy = null, sx = null;
    root.addEventListener('touchstart', (e) => { const t = e.touches[0]; sy = t.clientY; sx = t.clientX; }, { passive: true });
    root.addEventListener('touchend', (e) => {
      if (sy == null || editMode) return;
      const t = e.changedTouches[0];
      const dy = t.clientY - sy, dx = t.clientX - sx;
      const pg = pages.children[page];
      const atBottom = !pg || pg.scrollTop + pg.clientHeight >= pg.scrollHeight - 4;
      if (dy < -70 && Math.abs(dx) < 50 && atBottom && !e.target.closest('.kos-glass, .hud-win, textarea')) { activeCat = ''; openDrawer(); }
      sy = null;
    }, { passive: true });

    const handle = document.createElement('button');
    handle.type = 'button';
    handle.className = 'kos-handle';
    handle.innerHTML = '<i></i><span>Tutte le app</span>';
    handle.onclick = () => { activeCat = ''; openDrawer(); };

    const done = editMode ? h('button', { type: 'button', class: 'hud-pill active kos-done', onclick: () => { editMode = false; onRender?.(); } }, '✓ Fine') : null;
    root.append(pages, dots, handle);
    if (done) root.append(done);
    wireEdit(root, L);

    // Altezza esatta dello schermo meno la barra delle schede: la Home non scorre mai tutta insieme, solo le pagine.
    const fit = () => {
      if (!root.isConnected) return window.removeEventListener('resize', fit);
      const nav = document.querySelector('nav');
      const navH = nav ? nav.getBoundingClientRect().height : 0;
      const top = root.getBoundingClientRect().top;
      root.style.height = Math.max(320, window.innerHeight - navH - Math.max(0, top)) + 'px';
    };
    window.addEventListener('resize', fit);
    requestAnimationFrame(() => {
      if (!pages.isConnected) return;
      fit();
      pages.scrollLeft = page * pages.clientWidth;
      fx();
      // Le app della prima pagina scivolano quando si apre o chiude una scheda.
      const next = new Map();
      for (const el of p1.querySelectorAll('[data-kos-key]')) {
        const k = el.dataset.kosKey;
        const p = { x: el.offsetLeft, y: el.offsetTop };
        next.set(k, p);
        const old = lastPos.get(k);
        if (!el.animate) continue;
        if (old && (old.x !== p.x || old.y !== p.y)) el.animate([{ transform: `translate(${old.x - p.x}px, ${old.y - p.y}px)` }, { transform: 'none' }], { duration: 420, easing: 'cubic-bezier(.2,.8,.2,1)' });
        else if (!old && lastPos.size && k.startsWith('hud:')) el.animate([{ opacity: 0, transform: 'scale(.92)' }, { opacity: 1, transform: 'none' }], { duration: 320, easing: 'ease-out' });
      }
      lastPos = next;
    });
    return root;
  }
  function dockButton(h) {
    if (!supported || homeMode()) return null;
    return h('button', {
      type: 'button',
      class: 'hud-pill' + (isLauncher() ? ' active' : ''),
      title: 'Apri cassetto App e cartelle (Kestra OS Mobile)',
      onclick: openDrawer,
    }, '◆ App');
  }

  function settingsBlock(h) {
    if (!supported) return null;
    const active = isLauncher();
    return h('div', { class: 'row wrap' },
      h('p', { class: 'grow' }, active
        ? 'Kestra OS Mobile è attiva come schermata Home del telefono: premi Home per tornare qui, usa "◆ App" per aprire le app raggruppate in cartelle.'
        : 'Vuoi usare Kestra come sistema operativo (schermata Home) del telefono mantenendo questa estetica? Impostala come App Home predefinita.'),
      h('button', {
        class: 'btn' + (active ? '' : ' primary'),
        onclick: () => { nativeCall('openLauncherSettings'); setTimeout(() => onRender?.(), 2500); },
      }, active ? 'Cambia Launcher' : 'Attiva Kestra OS Home'),
      h('label', { class: 'row', style: 'gap:8px;width:100%' },
        h('input', { type: 'checkbox', checked: homeMode(), onchange: (e) => setHomeMode(e.target.checked) }),
        h('span', { class: 'small' }, 'Schermata Kestra come Home di Android: cervello in alto, griglia di app e cartelle, schede che si fanno spazio')));
  }

  return { supported, isLauncher, homeMode, setHomeMode, home, openDrawer, closeDrawer, headerMeta, dockButton, favStrip, settingsBlock };
}
