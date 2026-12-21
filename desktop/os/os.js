// Kestra OS: la pagina del desktop. Parla con kestra_os.py (window.pywebview.api) e riceve da lui
// mani, volto, finestre e stato della voce (window.KOS.*). Aperta in un browser normale (anteprima) usa demo.json.
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
let demo = null;
const DEMO = new URLSearchParams(location.search).has('demo');  // anteprima nel browser, con dati finti
const store = { folders: [], cfg: {}, face: {}, wins: [], open: null, sel: 0, results: [], debug: { active: false, elapsed: 0 } };

async function api(name, ...args) {
  const p = window.pywebview?.api;
  if (p && p[name]) return p[name](...args);
  if (!DEMO) return null;
  demo = demo || await fetch('/os/demo.json').then(r => r.json()).catch(() => ({}));
  const d = {
    info: () => demo.info, apps: () => demo.folders, windows: () => demo.windows, stats: () => demo.stats, state: () => 'WAITING',
    set_cfg: (c) => { Object.assign(demo.info.cfg, c); return demo.info; },
    move_app: (key, folder) => { moveDemo(key, folder); return demo.folders; },
    debug_status: () => store.debug,
    widgets: () => ({ layout: demo.widgets || { L: ['app', 'oggi'], R: ['agenda', 'musica', 'finestre'] }, auto: !!demo.info.cfg.os_widget_auto, catalog: demo.catalog, tema: demo.info.cfg.os_tema || 'viola', meteo: 'Klagenfurt' }),
    widgets_save: (l) => { demo.widgets = l; return d.widgets(); },
    widget_used: () => null,
    proposal: () => demo.proposal || null,
    proposal_answer: (p, a) => { demo.proposal = null; if (a !== 'no' && p) { const l = demo.widgets || { L: ['app', 'oggi'], R: ['agenda', 'musica', 'finestre'] }; for (const c of ['L', 'R']) l[c] = l[c].filter(x => x !== p.widget); if (p.op === 'add') l[p.col || 'R'].unshift(p.widget); demo.widgets = l; } return d.widgets(); },
    system: (cmd) => cmd === 'audio' ? demo.audio : { ok: true },
    debug_toggle: () => { store.debug = { active: !store.debug.active, elapsed: 0 }; return { ...store.debug, msg: store.debug.active ? 'Debug acceso (demo).' : 'Debug fermato (demo).' }; },
  }[name];
  return d ? d(...args) : null;
}
function moveDemo(key, folder) {
  let app = null;
  for (const f of demo.folders) { const i = f.apps.findIndex(a => (a.id || a.name) === key); if (i >= 0) app = f.apps.splice(i, 1)[0]; }
  if (!app) return;
  let f = demo.folders.find(x => x.name === folder);
  if (!f) demo.folders.push(f = { name: folder, icon: '▣', apps: [] });
  f.apps.push({ ...app, cat: folder });
  demo.folders = demo.folders.filter(x => x.apps.length);
}

// ── icone delle app: quella vera se c'è, se no le iniziali ──
function icon(a) {
  if (a.icon) return `<div class="tile-ic"><img src="${esc(a.icon)}" alt="" loading="lazy"></div>`;
  const ini = String(a.name).replace(/[^\p{L}\p{N} ]/gu, '').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '?';
  return `<div class="tile-ic">${esc(ini)}</div>`;
}

function renderFolders() {
  const n = store.folders.reduce((s, f) => s + f.apps.length, 0);
  $('appcount').textContent = `${n} APP · ${store.folders.length} CARTELLE`;
  $('folders').innerHTML = store.folders.map((f, i) => `
    <div class="hud-win fold" data-i="${i}" data-name="${esc(f.name)}" role="button" tabindex="0">
      <div class="hud-win-bar"><span class="fi">${esc(f.icon)}</span><span class="hud-win-title">${esc(f.name)}</span><i class="count">${f.apps.length}</i></div>
      <div class="mini">${f.apps.slice(0, 4).map(icon).join('')}</div>
    </div>`).join('') || '<p class="empty">Sto leggendo le app installate…</p>';
  for (const el of $('folders').querySelectorAll('.fold')) {
    el.onclick = () => openFolder(Number(el.dataset.i));
    dropTarget(el, el.dataset.name);
  }
}

function openFolder(i) {
  const f = store.folders[i];
  if (!f) return;
  store.open = f.name;
  $('ftitle').textContent = `${f.icon} ${f.name.toUpperCase()}`;
  $('fdrop').innerHTML = store.folders.filter(x => x.name !== f.name).map(x => `<span class="hud-pill" data-name="${esc(x.name)}">${esc(x.icon)} ${esc(x.name)}</span>`).join('')
    + '<span class="hud-pill sweep" data-name="__new">＋ nuova cartella</span>';
  for (const c of $('fdrop').querySelectorAll('.hud-pill')) dropTarget(c, c.dataset.name);
  $('fapps').innerHTML = f.apps.map((a, j) => `<button class="app" draggable="true" data-j="${j}" title="${esc(a.name)}">${icon(a)}<span>${esc(a.name)}</span></button>`).join('');
  for (const el of $('fapps').querySelectorAll('.app')) {
    const a = f.apps[Number(el.dataset.j)];
    el.onclick = () => launch(a);
    el.ondragstart = (e) => { e.dataTransfer.setData('text/plain', a.id || a.name); };
  }
  $('folder').hidden = false;
}

function dropTarget(el, name) {
  el.ondragover = (e) => { e.preventDefault(); el.classList.add('drop'); };
  el.ondragleave = () => el.classList.remove('drop');
  el.ondrop = async (e) => {
    e.preventDefault(); el.classList.remove('drop');
    const key = e.dataTransfer.getData('text/plain');
    let folder = name;
    if (name === '__new') folder = (prompt('Nome della nuova cartella') || '').trim();
    if (!key || !folder) return;
    store.folders = await api('move_app', key, folder) || store.folders;
    renderFolders();
    const i = store.folders.findIndex(x => x.name === store.open);
    if (i >= 0) openFolder(i); else $('folder').hidden = true;
    toast(`Spostata in ${folder}`);
  };
}

async function launch(a, profile) {
  // Chrome con più account: prima scegli con quale (Alessio 27/11: "non mi dà la selezione degli account")
  if (profile === undefined) {
    const ps = (await api('chrome_profiles', a.id)) || [];
    if (ps.length >= 2) return chooseProfile(a, ps);
  }
  toast(`Apro ${a.name}…`);
  await api('launch', a.id, profile || '');
  $('folder').hidden = true;
}
function chooseProfile(a, ps) {
  store.open = '';
  $('ftitle').textContent = '🌐 CON QUALE ACCOUNT APRO CHROME?';
  $('fdrop').innerHTML = '';
  $('fapps').innerHTML = ps.map((p, j) => `<button class="app" data-j="${j}" title="${esc(p.email || p.dir)}"><span class="ficon">${j ? '○' : '◉'}</span><span>${esc(p.name || p.dir)}</span><small>${esc(p.email || '')}</small></button>`).join('');
  for (const el of $('fapps').querySelectorAll('.app')) el.onclick = () => launch(a, ps[Number(el.dataset.j)].dir);
  $('folder').hidden = false;
}

// ── barra: cerca un'app o chiedi a Kestra ──
function allApps() { return store.folders.flatMap(f => f.apps.map(a => ({ ...a, folder: f.name }))); }
function search(q) {
  q = q.trim().toLowerCase();
  if (!q) return [];
  const list = allApps().filter(a => a.name.toLowerCase().includes(q));
  list.sort((x, y) => x.name.toLowerCase().indexOf(q) - y.name.toLowerCase().indexOf(q) || x.name.length - y.name.length);
  return list.slice(0, 6);
}
// File (Alessio 26/11: "deve esserci la ricerca file, non solo app"): sotto le app, i file trovati dall'indice di
// Windows. Clic = apri, tasto destro = Esplora file col file selezionato, ultima riga = ricerca in Esplora file.
let fileTimer = 0, fileSeq = 0;
function searchFiles(q) {
  clearTimeout(fileTimer);
  q = q.trim();
  if (q.length < 2) return;
  const seq = ++fileSeq;
  fileTimer = setTimeout(async () => {
    const files = (await api('files', q)) || [];
    if (seq !== fileSeq || $('ask').value.trim() !== q) return;
    const apps = store.results.filter(r => !r.file && !r.explorer);
    store.results = [...apps, ...files.map(f => ({ ...f, file: true })), { explorer: true, name: `Cerca «${q}» in Esplora file`, q }];
    renderResults();
  }, 250);
}
function pick(a, reveal) {
  if (a.explorer) { api('explorer_search', a.q); toast('Apro Esplora file…'); }
  else if (a.file) { api('open_file', a.path, !!reveal); toast(reveal ? 'Mostro il file in Esplora file…' : `Apro ${a.name}…`); }
  else return launch(a);
  $('ask').value = ''; store.results = []; renderResults();
}
function renderResults() {
  const r = store.results;
  $('results').hidden = !r.length;
  $('results').innerHTML = r.map((a, i) => {
    const ic = a.explorer ? '<span class="ficon">🔎</span>' : a.file ? '<span class="ficon">📄</span>' : icon(a);
    const sub = a.explorer ? 'Esplora file' : a.file ? a.folder : a.folder;
    return `<button type="button" class="${i === store.sel ? 'sel' : ''}${a.file ? ' file' : ''}" data-i="${i}" title="${esc(a.path || '')}">${ic}<span>${esc(a.name)}</span><small>${esc(sub)}</small></button>`;
  }).join('');
  for (const b of $('results').querySelectorAll('button')) {
    b.onclick = () => pick(r[Number(b.dataset.i)]);
    b.oncontextmenu = (e) => { e.preventDefault(); const a = r[Number(b.dataset.i)]; if (a.file) pick(a, true); };
  }
}
$('ask').oninput = () => { store.results = search($('ask').value); store.sel = 0; renderResults(); searchFiles($('ask').value); };
$('ask').onkeydown = (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    const a = store.results[store.sel];
    if (a) return pick(a);
    $('ask').value = ''; store.results = []; renderResults();
    return;
  }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    store.sel = Math.max(0, Math.min(store.results.length - 1, store.sel + (e.key === 'ArrowDown' ? 1 : -1)));
    renderResults();
  }
};
// ── la web app vera di Kestra al centro ──
function initApp() {
  // anteprima nel browser: l'app di prova su ?app=…; sul PC il server locale di Kestra OS (porta 47841)
  const src = new URLSearchParams(location.search).get('app') || `http://${location.hostname}:47841/`;
  $('kapp').src = src;
}
function setState(s) { document.body.dataset.k = s; }
const VOICE = { LISTENING: 'listening', THINKING: 'thinking', SPEAKING: 'speaking', WAITING: 'idle', OFF: 'off' };

// ── orologio, sistema, finestre ──
function tick() {
  const d = new Date();
  $('time').textContent = d.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
  $('date').textContent = d.toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' });
}
async function stats() {
  const s = await api('stats') || {};
  if (s.cpu != null) { $('cpu').textContent = `CPU ${s.cpu}%`; $('cpu').classList.toggle('hot', s.cpu > 85); }
  if (s.ram != null) { $('ram').textContent = `RAM ${s.ram}%`; $('ram').classList.toggle('hot', s.ram > 90); }
  renderSistema(s);
  if (s.bat != null) { $('bat').hidden = false; $('bat').textContent = `${s.plug ? '⚡' : 'BAT'} ${s.bat}%`; $('bat').classList.toggle('hot', s.bat < 15 && !s.plug); }
}
function renderWins() {
  $('wincount').textContent = store.wins.length || '';
  $('wins').innerHTML = store.wins.map(w => `<div class="hud-item win" data-id="${w.id}" title="${esc(w.title)}">${esc(w.title)}</div>`).join('')
    || '<p class="empty">Nessuna finestra aperta: il desktop è tutto tuo.</p>';
  for (const el of $('wins').querySelectorAll('.win')) el.onclick = () => api('focus_window', Number(el.dataset.id));
}
function renderFace() {
  const f = store.face || {}, cfg = store.cfg || {}, el = $('eye');
  const on = cfg.os_gesti || cfg.os_volto;
  el.className = 'hud-pill' + (f.owner ? ' owner' : f.faces && f.enrolled ? ' stranger' : on && store.vision === 'accesa' ? ' on' : '');
  el.textContent = f.owner ? '◉ TI VEDO, CAPO' : f.faces && f.enrolled ? '◉ VOLTO SCONOSCIUTO'
    : f.faces ? '◉ VOLTO (non registrato)' : store.vision === 'accesa' ? '◉ webcam accesa' : `◉ webcam ${store.vision || 'spenta'}`;
  if ($('eye2')) { $('eye2').className = el.className; $('eye2').textContent = el.textContent; }
  document.body.classList.toggle('nohands', !cfg.os_gesti);
  $('gstate').textContent = !cfg.os_gesti ? 'SPENTI' : cfg.os_solo_capo && f.enrolled && !f.owner ? 'SOLO CON TE' : 'ATTIVI';
}

// ── mani: puntatore, pizzico come clic, zoom della sfera ──
let hover = null, lastHitAt = 0, lastHitX = -99, lastHitY = -99;
function under(x, y) {
  const hand = $('hand'); hand.style.display = 'none';
  const el = document.elementFromPoint(x, y); hand.style.display = '';
  return el?.closest('.fold, .app, .win, button, .hud-pill, label, input, textarea, .addslot') || null;
}
let desktopVisible = true;
const KOS = {
  hand({ x, y, pinch, shape, grab, snap }) {
    const h = $('hand'), px = x * innerWidth, py = y * innerHeight;
    h.hidden = false;
    h.style.transform = `translate3d(${px}px, ${py}px, 0)`;
    h.className = (pinch ? 'pinch ' : '') + (grab ? 'grab ' : '') + (shape === 'palm' ? 'palm ' : '') + (snap ? 'snap' : '');
    const now = Date.now();
    KOS._handAt = now;
    // Evita reflow sincroni (elementFromPoint) a 25Hz: massimo ogni 80ms e solo se il puntatore si è mosso
    if (now - lastHitAt >= 80 && (Math.abs(px - lastHitX) > 4 || Math.abs(py - lastHitY) > 4)) {
      lastHitAt = now; lastHitX = px; lastHitY = py;
      const el = under(px, py);
      if (el !== hover) { hover?.classList.remove('hover'); el?.classList.add('hover'); hover = el; }
    }
    clearTimeout(KOS._hide); KOS._hide = setTimeout(() => { h.hidden = true; hover?.classList.remove('hover'); hover = null; }, 700);
  },
  pinch() {},  // il pizzico ora è un clic vero del mouse (kestra_os.py), vale anche dentro l'app
  // comandi a voce del desktop (kestra_os_comandi.py)
  openFolderByName(name) { const i = store.folders.findIndex(f => f.name === name); if (i >= 0) openFolder(i); },
  openSettings() { renderSettings(); $('settings').hidden = false; },
  folders(list) { if (Array.isArray(list)) { store.folders = list; renderFolders(); } },
  visible(v) {
    const was = desktopVisible;
    desktopVisible = !!v;
    try { $('kapp').contentWindow?.postMessage({ kestraOS: 'visible', visible: desktopVisible }, '*'); } catch (e) {}
    if (desktopVisible && !was) { tick(); stats(); }
  },
  closeLayers() { for (const id of ['folder', 'settings', 'wgal']) $(id).hidden = true; closeCalib(); setEditing(false); },
  calibOpen({ calib }) { openCalib(calib || {}); },
  calib(data) { calibFrame(data); },
  zoom() {},
  face(info) { store.face = info || {}; renderFace(); },
  // dove sei davanti alla webcam: gli occhi del busto di Kestra (nell'app qui dentro) ti seguono
  gaze(g) { try { $('kapp').contentWindow?.postMessage({ kestraOS: 'gaze', gaze: g || null }, '*'); } catch (e) {} },
  windows(list) { store.wins = list || []; renderWins(); },
  state(s) {
    setState(VOICE[s] || 'idle');
    // la sfera dell'app al centro si accende quando il PC ti ascolta, pensa o parla
    try { $('kapp').contentWindow?.postMessage({ kestraOS: 'status', status: String(s || 'WAITING') }, '*'); } catch (e) {}
  },
  toast,
  editWidgets(on) { setEditing(on !== false); },
  cfg(info) { if (info?.cfg) { store.cfg = info.cfg; applyTheme(); renderFace(); } },
};
window.KOS = KOS;

function toast(msg) {
  const t = $('toast'); t.textContent = msg; t.classList.add('show');  // stesso avviso dell'app
  clearTimeout(toast._t); toast._t = setTimeout(() => { t.classList.remove('show'); }, 2600);
}

// ── impostazioni ──
function renderSettings() {
  for (const c of $('settings').querySelectorAll('input[data-k]')) c.checked = !!store.cfg[c.dataset.k];
  $('tema').checked = (store.cfg.os_tema || 'viola') === 'viola';
}
$('gear').onclick = () => { renderSettings(); renderVocab(); $('settings').hidden = false; };
// Parole che Kestra sbaglia (kestra_vocabolario.py): si aggiungono e si tolgono a mano
async function renderVocab(items) {
  items = items || await api('vocab_list') || [];
  const box = $('vlist');
  if (!box) return;
  box.textContent = '';
  if (!items.length) { const p = document.createElement('p'); p.className = 'note'; p.textContent = 'Ancora nessuna.'; box.appendChild(p); return; }
  for (const it of items) {
    const row = document.createElement('div'); row.className = 'srow';
    const t = document.createElement('span'); t.className = 'note'; t.textContent = `«${it.wrong}» → ${it.right}`;
    const del = document.createElement('button'); del.className = 'btn'; del.textContent = 'Togli';
    del.onclick = async () => renderVocab(await api('vocab_del', it.wrong));
    row.append(t, del); box.appendChild(row);
  }
}
if ($('vadd')) $('vadd').onclick = async () => {
  const w = $('vwrong').value.trim(), r = $('vright').value.trim();
  if (!w || !r) { toast('Scrivi cosa sente e cosa intendi'); return; }
  const res = await api('vocab_add', w, r);
  if (res && res.ok) { $('vwrong').value = ''; $('vright').value = ''; toast(`Ok: «${w}» = ${r}`); }
  renderVocab(res && res.items);
};
$('sclose').onclick = () => { $('settings').hidden = true; };
$('fclose').onclick = () => { $('folder').hidden = true; };
$('desk').onclick = () => api('show_desktop');
function renderDebug(d) {
  if (d) store.debug = { active: !!d.active, elapsed: Number(d.elapsed || 0) };
  const on = !!store.debug.active;
  const sec = Math.max(0, Math.floor(store.debug.elapsed || 0));
  const mm = Math.floor(sec / 60), ss = String(sec % 60).padStart(2, '0');
  const b = $('dbg');
  if (b) {
    b.classList.toggle('rec', on);
    b.textContent = on ? `■ Debug ${mm}:${ss}` : '● Debug';
    b.title = on ? 'Ferma registrazione debug e salva lo zip (Ctrl+Alt+D)' : 'Modalità debug: registra schermo e trascrizione (Ctrl+Alt+D)';
  }
  const sb = $('dbgbtn');
  if (sb) {
    sb.classList.toggle('danger', on);
    sb.textContent = on ? `Ferma debug (${mm}:${ss})` : 'Avvia debug';
  }
}
let dbgBusy = false;
async function toggleDebug() {
  if (dbgBusy) return;
  dbgBusy = true;
  if ($('dbg')) $('dbg').textContent = '… Debug';
  try {
    const res = await api('debug_toggle');
    if (res) {
      renderDebug(res);
      if (res.msg) toast(res.msg);
    }
  } finally { dbgBusy = false; }
}
if ($('dbg')) $('dbg').onclick = toggleDebug;
if ($('dbgbtn')) $('dbgbtn').onclick = () => { $('settings').hidden = true; toggleDebug(); };
for (const c of $('settings').querySelectorAll('input[data-k]')) {
  c.onchange = async () => { const i = await api('set_cfg', { [c.dataset.k]: c.checked }); if (i) { store.cfg = i.cfg; store.vision = i.vision; renderFace(); } };
}
$('enroll').onclick = async () => { const ok = await api('enroll_face'); toast(ok ? 'Guarda la webcam: registro il tuo volto (5 foto)…' : 'Webcam non disponibile'); };
$('refresh').onclick = async () => { toast('Rileggo le app…'); store.folders = await api('apps', true) || []; renderFolders(); };
$('quit').onclick = () => api('quit_os');
for (const id of ['folder', 'settings']) $(id).onclick = (e) => { if (e.target === $(id)) $(id).hidden = true; };
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { $('folder').hidden = true; $('settings').hidden = true; $('wgal').hidden = true; setEditing(false); closeCalib(); store.results = []; renderResults(); return; }
  // si scrive in qualsiasi punto del desktop: va nella barra
  if (e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey && document.activeElement !== $('ask') && $('ask').closest('.wcol') && !/^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName || '')) $('ask').focus();
});

// ── aggancio del puntatore: dove sono le cose cliccabili (desktop + app al centro), in frazioni dello schermo ──
let appTargets = [];
window.addEventListener('message', (e) => {
  const d = e.data;
  if (e.source !== $('kapp').contentWindow || !d) return;
  if (d.kestraOS === 'state' && d.state) {
    W.data = d.state;
    renderOggi(); renderAgenda(); renderSpesa();
    return;
  }
  if (d.kestraOS !== 'targets') return;
  const f = $('kapp').getBoundingClientRect(), k = f.width / (d.vw || f.width);
  appTargets = (d.rects || []).map(([x, y, w, h]) => [f.left + x * k, f.top + y * k, w * k, h * k])
    .filter(([x, y, w, h]) => x + w > f.left && y + h > f.top && x < f.right && y < f.bottom);
});
let lastTargets = '';
function sendTargets() {
  if (Date.now() - (KOS._handAt || 0) > 3000) return;  // solo mentre la mano è davanti alla webcam
  try { $('kapp').contentWindow?.postMessage({ kestraOS: 'targets?' }, '*'); } catch (e) {}
  const layer = ['folder', 'settings', 'calib', 'wgal'].map($).find(l => !l.hidden);
  const root = layer || document;
  const els = [...root.querySelectorAll('.fold, .app, .win, button, .hud-pill, input, label.check, #results button, .addslot')].filter(el => !el.closest('#wpool'));
  const mine = els.map(el => el.getBoundingClientRect()).filter(r => r.width > 4 && r.height > 4 && r.bottom > 0 && r.top < innerHeight)
    .map(r => [r.left, r.top, r.width, r.height]);
  const all = (layer ? mine : mine.concat(appTargets))
    .map(([x, y, w, h]) => [x / innerWidth, y / innerHeight, w / innerWidth, h / innerHeight].map(v => +v.toFixed(4)));
  const j = JSON.stringify(all);
  if (j !== lastTargets) { lastTargets = j; api('set_targets', all); }
}
setInterval(sendTargets, 1000);

// ── calibra visione: la webcam con lo scheletro delle mani, area di lavoro, pizzico, fluidità ──
const BONES = [[0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[5,9],[9,10],[10,11],[11,12],[9,13],[13,14],[14,15],[15,16],[13,17],[17,18],[18,19],[19,20],[0,17]];
const CAL_BASE = { mano: 'destra', area: [0.15, 0.15, 0.85, 0.85], pizzico: 0.33, fluidita: 1.2 };
let cal = null, calLast = null, calImg = new Image();
function openCalib(c) {
  cal = { ...CAL_BASE, ...c };
  $('calib').hidden = false; renderCalib();
}
function closeCalib() { if (!$('calib').hidden) { $('calib').hidden = true; api('calib_close'); } }
function renderCalib() {
  for (const b of $('calib').querySelectorAll('[data-mano]')) b.classList.toggle('on', b.dataset.mano === cal.mano);
  $('pz').value = cal.pizzico; $('pzv').textContent = Number(cal.pizzico).toFixed(2);
  $('fl').value = cal.fluidita; $('flv').textContent = Number(cal.fluidita).toFixed(1);
}
function domHand() {
  const side = cal.mano === 'sinistra' ? 'Left' : 'Right';
  const hs = calLast?.hands || [];
  return hs.find(h => h.side === side) || (hs.length === 1 && !hs[0].side ? hs[0] : null);
}
function calibFrame(d) {
  if (!cal || $('calib').hidden) return;
  calLast = d;
  calImg.onload = () => drawCalib();
  calImg.src = 'data:image/jpeg;base64,' + d.img;
}
function drawCalib() {
  const c = $('ccam'), g = c.getContext('2d'), W = c.width, H = c.height;
  g.drawImage(calImg, 0, 0, W, H);
  g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(0, 0, W, H);
  const [x0, y0, x1, y1] = cal.area;
  g.setLineDash([10, 8]); g.strokeStyle = '#39ff14'; g.lineWidth = 2; g.strokeRect(x0 * W, y0 * H, (x1 - x0) * W, (y1 - y0) * H); g.setLineDash([]);
  const dom = domHand();
  for (const h of calLast?.hands || []) {
    const col = h === dom ? '#39ff14' : '#a855f7';
    g.strokeStyle = col; g.lineWidth = 3;
    for (const [a, b] of BONES) { g.beginPath(); g.moveTo(h.lm[a][0] * W, h.lm[a][1] * H); g.lineTo(h.lm[b][0] * W, h.lm[b][1] * H); g.stroke(); }
    g.fillStyle = '#fff';
    for (const p of h.lm) { g.beginPath(); g.arc(p[0] * W, p[1] * H, 3.5, 0, 7); g.fill(); }
    g.fillStyle = col; g.font = '16px monospace';
    g.fillText((h.side === 'Left' ? 'sinistra' : h.side === 'Right' ? 'destra' : 'mano') + (h === dom ? ' · cursore' : ' · zoom/azioni'), h.lm[0][0] * W - 40, h.lm[0][1] * H + 26);
    if (h === dom) { g.beginPath(); g.arc(h.lm[5][0] * W, h.lm[5][1] * H, 9, 0, 7); g.strokeStyle = '#fff'; g.stroke(); }
  }
  $('pznow').textContent = dom ? `${dom.pinch.toFixed(2)} ${dom.pinch < cal.pizzico ? '· CHIUSO' : '· aperto'}` : '–';
  $('calibinfo').textContent = dom ? 'Vedo la tua mano dominante' : (calLast?.hands?.length ? "Vedo solo l'altra mano" : calibWhy(calLast));
}
// Perché non vede la mano (debug del portatile 26/11: la webcam si vedeva ma nessuno scheletro, senza spiegazione).
function calibWhy(d) {
  const st = d?.status || 'ok';
  if (st !== 'ok' && st !== 'in avvio') return `Mani non attive: ${st}`;
  if (d?.light != null && d.light < 60) return 'Poca luce: accendi una luce davanti a te';
  if (d?.light != null && d.light > 200) return 'Troppa luce dietro: girati o abbassa la tapparella';
  return 'Metti la mano aperta davanti alla webcam, a un braccio di distanza';
}
function markCorner(which) {
  let n = 3;
  const btn = $(which === 1 ? 'corner1' : 'corner2'), label = btn.textContent;
  const t = setInterval(() => {
    btn.textContent = n > 0 ? `${n}…` : label;
    if (n-- > 0) return;
    clearInterval(t);
    const h = domHand();
    if (!h) { toast('Non vedo la mano dominante: riprova'); return; }
    const [x, y] = h.lm[5], a = [...cal.area];
    if (which === 1) { a[0] = Math.max(0, x - 0.02); a[1] = Math.max(0, y - 0.02); } else { a[2] = Math.min(1, x + 0.02); a[3] = Math.min(1, y + 0.02); }
    if (a[2] - a[0] < 0.15 || a[3] - a[1] < 0.15) { toast('Area troppo piccola: allarga gli angoli'); return; }
    cal.area = a.map(v => +v.toFixed(3)); toast('Angolo segnato');
  }, 1000);
}
for (const b of $('calib').querySelectorAll('[data-mano]')) b.onclick = () => { cal.mano = b.dataset.mano; renderCalib(); };
$('pz').oninput = () => { cal.pizzico = Number($('pz').value); renderCalib(); };
$('fl').oninput = () => { cal.fluidita = Number($('fl').value); renderCalib(); };
$('corner1').onclick = () => markCorner(1);
$('corner2').onclick = () => markCorner(2);
$('csave').onclick = async () => { await api('calib_save', cal); toast('Calibrazione salvata'); };
$('creset').onclick = () => { cal = { ...CAL_BASE }; renderCalib(); };
$('cclose').onclick = closeCalib;
$('calibbtn').onclick = async () => {
  $('settings').hidden = true;
  const r = await api('calib_open');
  if (r && !r.ok) toast(`Non posso calibrare: ${r.why}`);
  if (!r && DEMO) openCalib({});
};

// ── widget del desktop (Viola Lab, 26/11/2026) ──
// Alessio: "deve essere modulare a piacere cosa mettere e adattabile: Kestra piano piano deve capire cosa mi serve e
// riconfigurare la formazione oltre le richieste dirette". I widget sono blocchi fissi della pagina (in #wpool):
// la disposizione li sposta nelle due colonne, così ogni funzione di prima (cartelle, finestre, gesti) resta com'era.
const W = { layout: { L: ['app', 'oggi'], R: ['agenda', 'finestre', 'gesti'] }, catalog: {}, editing: false, meteo: 'Klagenfurt', data: null };
const wgEl = (w) => document.querySelector(`.wg[data-w="${w}"]`);
function applyTheme() { document.documentElement.classList.toggle('kx-viola', (store.cfg.os_tema || 'viola') === 'viola'); }
async function loadWidgets() {
  const r = await api('widgets');
  if (r) { W.layout = r.layout || W.layout; W.catalog = r.catalog || {}; W.meteo = r.meteo || W.meteo; if (r.tema) { store.cfg.os_tema = r.tema; applyTheme(); } }
  placeWidgets();
}
function placeWidgets(fresh) {
  const pool = $('wpool');
  for (const el of document.querySelectorAll('.wg')) pool.appendChild(el);
  for (const col of ['L', 'R']) {
    const box = col === 'L' ? $('left') : $('right');
    box.textContent = '';
    for (const w of W.layout[col] || []) { const el = wgEl(w); if (el) box.appendChild(el); }
    const add = document.createElement('div');
    add.className = 'addslot'; add.textContent = '+ AGGIUNGI WIDGET'; add.onclick = () => openGallery(col);
    add.ondragover = (e) => e.preventDefault(); add.ondrop = (e) => { e.preventDefault(); dropWidget(e.dataTransfer.getData('kx-w'), col, null); };
    box.appendChild(add);
  }
  if (fresh) wgEl(fresh)?.animate([{ opacity: 0, transform: 'translateY(12px)' }, { opacity: 1, transform: 'none' }], { duration: 400, easing: 'ease-out' });
  for (const el of document.querySelectorAll('.wcol > .wg')) {
    el.draggable = W.editing;
    el.ondragstart = (e) => { if (!W.editing) return; e.dataTransfer.setData('kx-w', el.dataset.w); el.classList.add('drag'); };
    el.ondragend = () => el.classList.remove('drag');
    el.ondragover = (e) => { if (W.editing) e.preventDefault(); };
    el.ondrop = (e) => { e.preventDefault(); dropWidget(e.dataTransfer.getData('kx-w'), el.parentElement.dataset.col, el.dataset.w); };
  }
}
async function saveLayout(fresh) {
  const r = await api('widgets_save', W.layout);
  if (r?.layout) W.layout = r.layout;
  placeWidgets(fresh);
  refreshData();
}
function dropWidget(w, col, before) {
  if (!w || w === before) return;
  for (const c of ['L', 'R']) W.layout[c] = (W.layout[c] || []).filter(x => x !== w);
  const list = W.layout[col] || (W.layout[col] = []);
  const i = before ? list.indexOf(before) : -1;
  list.splice(i < 0 ? list.length : i, 0, w);
  saveLayout(w);
}
function removeWidget(w) {
  for (const c of ['L', 'R']) W.layout[c] = (W.layout[c] || []).filter(x => x !== w);
  saveLayout(); toast(`${W.catalog[w]?.[0] || w}: tolto`);
}
function setEditing(on) {
  W.editing = !!on;
  document.body.classList.toggle('editing', W.editing);
  $('editbtn').textContent = W.editing ? '✓ Fatto' : '✎ Personalizza';
  placeWidgets();
}
let galCol = 'R';
function openGallery(col) {
  galCol = col;
  const used = new Set([...(W.layout.L || []), ...(W.layout.R || [])]);
  $('wglist').innerHTML = Object.entries(W.catalog).map(([id, [t, d]]) => `<button type="button" data-g="${esc(id)}" ${used.has(id) ? 'disabled' : ''}><b>${esc(t)}</b><em>${esc(d)}</em></button>`).join('');
  for (const b of $('wglist').querySelectorAll('button')) b.onclick = () => {
    $('wgal').hidden = true;
    (W.layout[galCol] = W.layout[galCol] || []).push(b.dataset.g);
    saveLayout(b.dataset.g); toast(`${W.catalog[b.dataset.g][0]}: aggiunto`);
  };
  $('wgal').hidden = false;
}
$('editbtn').onclick = () => setEditing(!W.editing);
$('wgclose').onclick = () => { $('wgal').hidden = true; };
$('wgal').onclick = (e) => { if (e.target === $('wgal')) $('wgal').hidden = true; };
for (const x of document.querySelectorAll('.wg .wx')) x.onclick = (e) => { e.stopPropagation(); removeWidget(x.closest('.wg').dataset.w); };
// ogni widget toccato lo annota (così Kestra sa quali usi davvero e quali no)
for (const el of document.querySelectorAll('.wg')) el.addEventListener('pointerdown', () => {
  if (W.editing) return;
  const w = el.dataset.w, now = Date.now();
  if (now - (el._usedAt || 0) > 60000) { el._usedAt = now; api('widget_used', w); }
}, true);
$('tema').onchange = async () => {
  const i = await api('set_cfg', { os_tema: $('tema').checked ? 'viola' : 'classico' });
  store.cfg.os_tema = $('tema').checked ? 'viola' : 'classico'; if (i?.cfg) store.cfg = i.cfg; applyTheme();
};

// ── Kestra propone come cambiare lo schermo ──
let prop = null;
async function askProposal() {
  if (W.editing || !$('sugg').hidden) return;
  const p = await api('proposal');
  if (!p) return;
  if (p.applied) { const r = await api('widgets'); if (r?.layout) { W.layout = r.layout; placeWidgets(p.widget); } toast(`Kestra ha riorganizzato lo schermo: ${p.op === 'add' ? 'aggiunto' : 'tolto'} ${W.catalog[p.widget]?.[0] || p.widget}`); return; }
  prop = p; $('suggt').textContent = p.text; $('sugg').hidden = false;
}
async function answer(a) {
  $('sugg').hidden = true;
  const r = await api('proposal_answer', prop, a);
  if (a !== 'no' && r?.layout) { W.layout = r.layout; placeWidgets(prop?.widget); refreshData(); }
  if (a === 'sempre') { store.cfg.os_widget_auto = true; toast('Ok: da ora riorganizzo da sola e te lo dico'); }
  else if (a === 'no') toast('Ok, non te lo ripropongo per un mese');
  prop = null;
}
$('sugy').onclick = () => answer('si');
$('sugn').onclick = () => answer('no');
$('suga').onclick = () => answer('sempre');
window.KOS_demoProposal = async () => { askProposal(); };

// ── dati dei widget: diario, impegni, spesa (dal server di Kestra), meteo, musica, sistema ──
const visible = (w) => !!wgEl(w)?.closest('.wcol');
async function refreshData() {
  if (visible('oggi') || visible('agenda') || visible('spesa')) {
    try {
      const r = await fetch('/api/state', { cache: 'no-store' });
      if (r.ok) W.data = await r.json();
    } catch (e) {}
    if (!W.data && DEMO) { demo = demo || await fetch('/os/demo.json').then(r => r.json()).catch(() => ({})); W.data = demo.state || null; }
    renderOggi(); renderAgenda(); renderSpesa();
  }
  if (visible('meteo')) renderMeteo();
  if (visible('notizie')) renderNotizie();
  if (visible('musica')) renderMusica();
}
const ring = (p, color = 'var(--neon)', sub = '') => {
  const pct = Math.max(0, Math.min(1, Number(p) || 0));
  const val = Math.round(pct * 100);
  const c = 188.5;
  const activePads = Math.round(pct * 8);
  // 8 via-holes / pad discreti lungo la circonferenza PCB (partenza da -90°)
  const pads = Array.from({ length: 8 }, (_, i) => {
    const a = (-90 + i * 45) * Math.PI / 180;
    const x = (46 + 38 * Math.cos(a)).toFixed(1);
    const y = (46 + 38 * Math.sin(a)).toFixed(1);
    const on = i < activePads;
    return `<circle cx="${x}" cy="${y}" r="2.7" fill="#160B29" stroke="${on ? color : 'rgba(184,143,247,.34)'}" stroke-width="${on ? '1.6' : '1'}"/>`
      + (on ? `<circle cx="${x}" cy="${y}" r="1" fill="${color}"/>` : '');
  }).join('');
  return `<svg viewBox="0 0 92 92" class="pcb-ring">
  <path d="M 10 18 L 18 10 L 28 10" fill="none" stroke="rgba(184,143,247,.32)" stroke-width="1"/>
  <circle cx="10" cy="18" r="1.8" fill="#160B29" stroke="rgba(184,143,247,.48)" stroke-width="1"/>
  <path d="M 82 74 L 74 82 L 64 82" fill="none" stroke="rgba(98,240,200,.36)" stroke-width="1"/>
  <circle cx="82" cy="74" r="1.8" fill="#160B29" stroke="#62F0C8" stroke-width="1"/>
  <circle cx="46" cy="46" r="38" fill="none" stroke="rgba(184,143,247,.20)" stroke-width="1" stroke-dasharray="10 6 3 6"/>
  <circle cx="46" cy="46" r="30" fill="none" stroke="rgba(184,143,247,.16)" stroke-width="4.5"/>
  <circle cx="46" cy="46" r="30" fill="none" stroke="${color}" stroke-width="4.5" stroke-linecap="round" stroke-dasharray="${(pct * c).toFixed(1)} ${c}" transform="rotate(-90 46 46)"/>
  <circle cx="46" cy="46" r="23.5" fill="rgba(22,11,41,.58)" stroke="rgba(184,143,247,.22)" stroke-width=".9"/>
  ${pads}
  <text x="46" y="${sub ? 44 : 47}" text-anchor="middle" fill="#F4F1FC" font-family="var(--mono, monospace)" font-size="14" font-weight="700">${val}%</text>
  <text x="46" y="${sub ? 57 : 59}" text-anchor="middle" fill="var(--muted)" font-family="var(--mono, monospace)" font-size="7" letter-spacing="1.2">${esc(sub || ('CLK//' + val))}</text></svg>`;
};
const num = (n) => Number(n || 0).toLocaleString('it-IT');
function renderOggi() {
  const t = W.data?.today, box = $('w-oggi');
  if (!t) { box.innerHTML = '<p class="empty">Diario non raggiungibile.</p>'; return; }
  box.innerHTML = `<div class="wg-ring wg-bio-oggi">${ring(t.target ? t.eaten / t.target : 0, 'var(--neon)', 'OGGI')}<div class="bio-orbs">
    <div class="bio-orb" title="Calorie ${num(t.eaten)} / ${num(t.target)}"><b>${num(t.eaten)}</b><span>KCAL</span></div>
    <div class="bio-orb" title="Proteine ${num(t.protein)} / ${num(t.proteinTarget)} g"><b>${num(t.protein)}g</b><span>PROT</span></div>
    <div class="bio-orb" title="Passi oggi"><b>${num(t.steps)}</b><span>PASSI</span></div></div></div>`;
}
function renderAgenda() {
  const today = (W.data?.now || '').slice(0, 10);
  const cal = (W.data?.calendar || []).slice(0, 5);
  // i promemoria creati dagli impegni ("Alle 15:30: Lezione B2") sono già nell'elenco: si mostrano solo gli altri
  const rem = (W.data?.reminders || []).filter(r => !cal.some(e => String(r.text || r.title || '').includes(e.title))).slice(0, 3);
  const rows = cal.map(e => `<div><span>${esc(e.title)}</span><b>${e.date === today ? '' : esc(e.date.slice(8, 10) + '/' + e.date.slice(5, 7)) + ' '}${esc(e.time || '')}</b></div>`)
    .concat(rem.map(r => `<div><span>⏰ ${esc(r.text || r.title || '')}</span><b>${esc(String(r.when || r.at || '').slice(11, 16))}</b></div>`));
  $('w-agenda').innerHTML = rows.length ? `<div class="kv">${rows.join('')}</div>` : '<p class="empty">Niente in programma.</p>';
  $('w-agenda-n').textContent = cal.length || '';
}
function renderSpesa() {
  const l = W.data?.shopping || [];
  $('w-spesa').innerHTML = l.length ? `<div class="kv">${l.slice(0, 8).map(x => `<div><span>☐ ${esc(x.name)}</span><b>${esc(x.qty || '')}</b></div>`).join('')}</div>` : '<p class="empty">Lista vuota.</p>';
  $('w-spesa-n').textContent = l.length || '';
}
const WMO = (c) => c === 0 ? ['☀', 'sereno'] : c <= 2 ? ['⛅', 'poco nuvoloso'] : c === 3 ? ['☁', 'nuvoloso'] : c <= 48 ? ['🌫', 'nebbia'] : c <= 67 ? ['🌧', 'pioggia'] : c <= 77 ? ['❄', 'neve'] : c <= 82 ? ['🌦', 'rovesci'] : ['⛈', 'temporale'];
let meteoAt = 0;
// Notizie: i fatti del giorno già preparati dal server ogni 30 minuti; un clic apre la pagina Notizie
// (racconto e video brevi) nella Kestra al centro.
let notizieAt = 0;
function apriNotizie(v) {
  const base = new URLSearchParams(location.search).get('app') || `http://${location.hostname}:47841/`;
  $('kapp').src = new URL('notizie.html' + (v ? '#v=' + v : ''), base).href;
}
async function renderNotizie() {
  if (Date.now() - notizieAt < 10 * 60 * 1000 && $('w-notizie').dataset.ok) return;
  const box = $('w-notizie');
  try {
    const r = await fetch('/api/notiziario', { cache: 'no-store' });
    const d = r.ok ? await r.json() : null;
    const top = (d?.categorie || []).filter(c => c.items?.length).map(c => ({ ...c.items[0], emoji: c.emoji })).slice(0, 6);
    if (!top.length) throw new Error('vuoto');
    box.innerHTML = `<div class="wg-news">${top.map((i, n) => `<button type="button" class="wg-news-i" data-n="${n}"><span>${esc(i.emoji)}</span>${esc(i.title)}</button>`).join('')}
      <div class="wg-news-a"><button type="button" id="w-notizie-racc">▶ Racconto</button><button type="button" id="w-notizie-video">🎬 Video brevi</button></div></div>`;
    $('w-notizie-n').textContent = top.length;
    for (const b of box.querySelectorAll('.wg-news-i')) b.onclick = () => apriNotizie('');
    $('w-notizie-racc').onclick = () => apriNotizie('');
    $('w-notizie-video').onclick = () => apriNotizie('shorts');
    box.dataset.ok = '1'; notizieAt = Date.now();
  } catch (e) { box.innerHTML = '<p class="empty">Notizie non raggiungibili adesso.</p>'; }
}
async function renderMeteo() {
  if (Date.now() - meteoAt < 20 * 60 * 1000 && $('w-meteo').dataset.ok) return;
  try {
    let d;
    if (DEMO) d = (demo || {}).meteo;
    if (!d) {
      const g = await fetch(`https://geocoding-api.open-meteo.com/v1/search?count=1&language=it&name=${encodeURIComponent(W.meteo)}`).then(r => r.json());
      const p = g.results?.[0];
      d = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${p.latitude}&longitude=${p.longitude}&current=temperature_2m,weather_code&daily=temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=1`).then(r => r.json());
      d.city = p.name;
    }
    const [ic, txt] = WMO(d.current.weather_code);
    $('w-meteo').innerHTML = `<div class="wg-meteo"><div class="wg-meteo-ring"><b>${Math.round(d.current.temperature_2m)}°</b></div><span><span class="ic">${ic}</span>${esc(d.city || W.meteo)}<br>${txt} · max ${Math.round(d.daily.temperature_2m_max[0])}° min ${Math.round(d.daily.temperature_2m_min[0])}°</span></div>`;
    $('w-meteo').dataset.ok = '1'; meteoAt = Date.now();
  } catch (e) { $('w-meteo').innerHTML = '<p class="empty">Meteo non raggiungibile.</p>'; }
}
async function renderMusica() {
  const a = await api('system', 'audio');
  const box = $('w-musica-mix');
  if (!a || !a.ok) { box.innerHTML = `<p class="empty">${esc(a?.msg || 'Volume delle app non disponibile.')}</p>`; return; }
  const apps = (a.apps || []).filter(x => x.name !== 'Suoni di sistema').slice(0, 4);
  box.innerHTML = apps.map((x, i) => `<label><span>${esc(x.name)}</span><input type="range" min="0" max="100" value="${x.vol}" data-i="${i}"><b>${x.vol}%</b></label>`).join('')
    || '<p class="empty">Nessuna app sta suonando.</p>';
  for (const r of box.querySelectorAll('input')) {
    const x = apps[Number(r.dataset.i)];
    r.oninput = () => { r.nextElementSibling.textContent = r.value + '%'; };
    r.onchange = () => api('system', 'app_volume', { key: x.key, vol: Number(r.value) });
  }
}
for (const b of document.querySelectorAll('[data-media]')) b.onclick = () => api('system', 'media', { cmd: b.dataset.media });
function renderSistema(s) {
  if (!visible('sistema')) return;
  const gauges = [];
  if (s.cpu != null) gauges.push(['CPU', s.cpu / 100, s.cpu > 85 ? 'var(--error)' : '#62F0C8']);
  if (s.ram != null) gauges.push(['RAM', s.ram / 100, s.ram > 90 ? 'var(--error)' : '#B88FF7']);
  if (s.bat != null) gauges.push([s.plug ? '⚡ BAT' : 'BAT', s.bat / 100, s.bat < 15 && !s.plug ? 'var(--error)' : '#62F0C8']);
  $('w-sistema').innerHTML = gauges.length
    ? `<div class="wg-gauges">${gauges.map(([lbl, v, col]) => `<div class="hud-gauge">${ring(v, col, lbl)}</div>`).join('')}</div>`
    : '<p class="empty">In lettura…</p>';
}

async function boot() {
  tick(); setInterval(() => { if (desktopVisible) tick(); }, 1000 * 10);
  const info = await api('info') || {};
  store.cfg = info.cfg || {}; store.face = info.face || {}; store.vision = info.vision;
  $('pc').textContent = info.pc ? `· ${info.pc}` : '';
  renderFace();
  renderDebug(info.debug);
  initApp();
  applyTheme();
  await loadWidgets();
  store.folders = await api('apps') || []; renderFolders();
  store.wins = await api('windows') || []; renderWins();
  stats(); setInterval(() => { if (desktopVisible) stats(); }, 5000);
  setInterval(() => { if (store.debug.active) { store.debug.elapsed += 1; renderDebug(); } }, 1000);
  setInterval(async () => { if (!desktopVisible) return; const i = await api('info'); if (i) { store.vision = i.vision; renderFace(); if (i.debug) renderDebug(i.debug); } }, 10000);
  refreshData(); setInterval(() => { if (desktopVisible) refreshData(); }, 20 * 1000);
  setTimeout(askProposal, 20 * 1000); setInterval(askProposal, 10 * 60 * 1000);
}
// pywebview prepara window.pywebview.api poco dopo il caricamento della pagina
if (window.pywebview?.api) boot();
else {
  let started = false;
  const go = () => { if (!started) { started = true; boot(); } };
  window.addEventListener('pywebviewready', go);
  setTimeout(go, DEMO ? 0 : 5000);
}
