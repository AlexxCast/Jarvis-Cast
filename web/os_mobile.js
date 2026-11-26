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
/* ── Home Kestra OS (launcher): cervello in alto, riga per scrivere, griglia app con schede che spostano le app ── */
main > .kos-home { flex: 1 1 0; min-height: 0; flex-shrink: 1; }
.kos-home { display: flex; flex-direction: column; gap: 8px; min-height: 0; margin: 0 -4px; }
.kos-brain { position: relative; flex: none; height: clamp(210px, 34vh, 330px); display: flex; flex-direction: column; }
.kos-brain .hud-core { flex: 1; min-height: 0; }
.kos-brain .caption { flex: none; margin: 2px auto 0; width: min(92%, 560px); font-size: .8rem; line-height: 1.3; max-height: 2.7em; overflow: hidden; text-align: center; }
.kos-corner { position: absolute; z-index: 8; display: flex; flex-direction: column; gap: 2px; min-width: 92px; max-width: 46%;
  padding: 6px 9px; background: rgba(10, 5, 20, .72); border: 1px solid rgba(168,85,247,.35); color: var(--text, #eef7f1);
  font-family: var(--mono, monospace); text-align: left; cursor: pointer; backdrop-filter: blur(3px);
  clip-path: polygon(8px 0, 100% 0, 100% calc(100% - 8px), calc(100% - 8px) 100%, 0 100%, 0 8px); transition: border-color .2s, background .2s; }
.kos-corner.on { border-color: var(--neon, #39ff14); background: rgba(57,255,20,.12); }
.kos-corner b { font-size: .92rem; color: var(--neon, #39ff14); font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.kos-corner-lbl { font-size: .6rem; letter-spacing: .14em; color: var(--lilla, #d8b4fe); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.kos-corner-sub { font-size: .66rem; color: var(--muted, #86c9a4); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.kos-corner.tl { top: 4px; left: 4px; } .kos-corner.tr { top: 4px; right: 4px; text-align: right; align-items: flex-end; }
.kos-corner.bl { bottom: 3.4em; left: 4px; } .kos-corner.br { bottom: 3.4em; right: 4px; text-align: right; align-items: flex-end; }
.kos-corner .kos-bar { display: block; height: 3px; width: 100%; background: rgba(168,85,247,.25); margin-top: 2px; }
.kos-corner .kos-bar i { display: block; height: 100%; background: var(--neon, #39ff14); box-shadow: 0 0 6px var(--neon, #39ff14); }
.kos-home .composer { flex: none; margin: 0 4px; }
.kos-home .hud-dock { flex-wrap: nowrap; justify-content: safe center; overflow-x: auto; scrollbar-width: none; padding: 0 4px; }
.kos-home .hud-dock::-webkit-scrollbar { display: none; }
.kos-home .hud-dock .kos-dup { display: none; }
.kos-home .hud-dock .hud-pill { flex: none; font-size: .72rem; padding: 4px 10px; }
.kos-homegrid { flex: 1; min-height: 0; overflow-y: auto; overflow-x: hidden; -webkit-overflow-scrolling: touch; padding: 4px 6px 10px;
  display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); grid-auto-flow: row dense; gap: 12px 8px; align-content: start; }
.kos-homegrid > .kos-widget { grid-column: 1 / -1; min-width: 0; }
.kos-homegrid > .kos-widget .hud-win { position: relative !important; left: auto !important; top: auto !important; width: auto !important;
  max-width: none; margin: 0; transform: none; }
.kos-homegrid .kos-tile { background: transparent; border: 0; clip-path: none; padding: 4px 2px; }
.kos-homegrid .kos-tile img, .kos-homegrid .kos-tile .kos-ini, .kos-folder-ico { width: 50px; height: 50px; }
.kos-homegrid .kos-tile span { font-size: .7rem; -webkit-line-clamp: 1; text-shadow: 0 1px 3px #000; }
.kos-folder-ico { display: grid; grid-template-columns: 1fr 1fr; gap: 3px; padding: 5px; border-radius: 13px;
  background: rgba(168,85,247,.16); border: 1px solid rgba(168,85,247,.45); box-shadow: inset 0 0 10px rgba(168,85,247,.25); }
.kos-homegrid .kos-tile .kos-folder-ico img, .kos-folder-ico i { min-width: 0; min-height: 0; width: 100%; height: 100%; border-radius: 4px; object-fit: contain; display: block; background: rgba(57,255,20,.08); }
.kos-homegrid .kos-pin { display: none; }
.kos-homegrid .kos-sep { grid-column: 1 / -1; font-family: var(--mono, monospace); font-size: .62rem; letter-spacing: .2em;
  color: var(--lilla, #d8b4fe); border-bottom: 1px solid rgba(168,85,247,.25); padding-bottom: 3px; margin-top: 2px; }
`;

export function createMobileOS({ native, nativeCall, nativeJson, toast, onRender }) {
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
    title.textContent = `◆ KESTRA OS · ${now}${batTxt}`;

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
    search.placeholder = 'Cerca un\'app sul telefono…';
    search.value = query;
    search.oninput = () => {
      query = search.value;
      renderGridOnly();
    };
    search.onkeydown = (e) => {
      if (e.key === 'Enter') {
        const list = filteredApps();
        if (list[0]) launchApp(list[0]);
      } else if (e.key === 'Escape') {
        closeDrawer();
      }
    };

    // Cartelle / categorie
    const catsWrap = document.createElement('div');
    catsWrap.className = 'kos-cats';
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
      if (!list.length) {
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

  function home(h, { brain, dock, composer, widgets = [], banner = null }) {
    if (!loaded && !favsScheduled) {
      // Le icone si preparano in sottofondo all'avvio: le chiediamo un attimo dopo, senza bloccare il primo disegno.
      favsScheduled = true;
      setTimeout(() => { loadApps(false); if (loaded) onRender?.(); }, 600);
    }
    const grid = document.createElement('div');
    grid.className = 'kos-homegrid';
    grid.addEventListener('scroll', () => { gridScroll = grid.scrollTop; }, { passive: true });
    // 1. Le schede chieste a Kestra (calorie, sport, grafiche, video…) entrano in cima e spingono giù le app.
    for (const w of widgets) {
      if (!w) continue;
      const wrap = document.createElement('div');
      wrap.className = 'kos-widget';
      wrap.dataset.kosKey = 'w:' + (w.dataset?.hudId || Math.random());
      wrap.append(w);
      grid.append(wrap);
    }
    // 2. App preferite, come la prima pagina di un telefono.
    for (const a of favApps().slice(0, 8)) {
      const t = tileEl(a);
      t.dataset.kosKey = 'app:' + a.pkg;
      grid.append(t);
    }
    // 3. Cartelle automatiche con le icone vere dentro.
    const byCat = new Map();
    for (const a of apps) { const c = a.cat || 'Altro'; if (!byCat.has(c)) byCat.set(c, []); byCat.get(c).push(a); }
    for (const c of CAT_ORDER) if (byCat.get(c)?.length) grid.append(folderTile(c, byCat.get(c)));
    // 4. Tutte le app.
    const all = document.createElement('button');
    all.type = 'button';
    all.className = 'kos-tile';
    all.dataset.kosKey = 'all';
    const ini = document.createElement('div');
    ini.className = 'kos-ini';
    ini.textContent = '◆';
    const lbl = document.createElement('span');
    lbl.textContent = 'Tutte';
    all.append(ini, lbl);
    all.onclick = () => { activeCat = ''; openDrawer(); };
    grid.append(all);
    animateGrid(grid);
    return h('div', { class: 'kos-home' }, brain, composer, dock, banner, grid);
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
