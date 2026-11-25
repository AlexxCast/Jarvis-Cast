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

async function launch(a) {
  toast(`Apro ${a.name}…`);
  await api('launch', a.id);
  $('folder').hidden = true;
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
function renderResults() {
  const r = store.results;
  $('results').hidden = !r.length;
  $('results').innerHTML = r.map((a, i) => `<button type="button" class="${i === store.sel ? 'sel' : ''}" data-i="${i}">${icon(a)}<span>${esc(a.name)}</span><small>${esc(a.folder)}</small></button>`).join('')
    ;
  for (const b of $('results').querySelectorAll('button')) b.onclick = () => launch(r[Number(b.dataset.i)]);
}
$('ask').oninput = () => { store.results = search($('ask').value); store.sel = 0; renderResults(); };
$('ask').onkeydown = (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    const a = store.results[store.sel];
    if (a) launch(a);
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
  document.body.classList.toggle('nohands', !cfg.os_gesti);
  $('gstate').textContent = !cfg.os_gesti ? 'SPENTI' : cfg.os_solo_capo && f.enrolled && !f.owner ? 'SOLO CON TE' : 'ATTIVI';
}

// ── mani: puntatore, pizzico come clic, zoom della sfera ──
let hover = null, lastHitAt = 0, lastHitX = -99, lastHitY = -99;
function under(x, y) {
  const hand = $('hand'); hand.style.display = 'none';
  const el = document.elementFromPoint(x, y); hand.style.display = '';
  return el?.closest('.fold, .app, .win, button, .hud-pill, label, input, textarea') || null;
}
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
    try { $('kapp').contentWindow?.postMessage({ kestraOS: 'visible', visible: !!v }, '*'); } catch (e) {}
  },
  closeLayers() { for (const id of ['folder', 'settings']) $(id).hidden = true; closeCalib(); },
  calibOpen({ calib }) { openCalib(calib || {}); },
  calib(data) { calibFrame(data); },
  zoom() {},
  face(info) { store.face = info || {}; renderFace(); },
  windows(list) { store.wins = list || []; renderWins(); },
  state(s) {
    setState(VOICE[s] || 'idle');
    // la sfera dell'app al centro si accende quando il PC ti ascolta, pensa o parla
    try { $('kapp').contentWindow?.postMessage({ kestraOS: 'status', status: String(s || 'WAITING') }, '*'); } catch (e) {}
  },
  toast,
};
window.KOS = KOS;

function toast(msg) {
  const t = $('toast'); t.textContent = msg; t.classList.add('show');  // stesso avviso dell'app
  clearTimeout(toast._t); toast._t = setTimeout(() => { t.classList.remove('show'); }, 2600);
}

// ── impostazioni ──
function renderSettings() {
  for (const c of $('settings').querySelectorAll('input[data-k]')) c.checked = !!store.cfg[c.dataset.k];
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
  if (e.key === 'Escape') { $('folder').hidden = true; $('settings').hidden = true; closeCalib(); store.results = []; renderResults(); return; }
  // si scrive in qualsiasi punto del desktop: va nella barra
  if (e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey && document.activeElement !== $('ask')) $('ask').focus();
});

// ── aggancio del puntatore: dove sono le cose cliccabili (desktop + app al centro), in frazioni dello schermo ──
let appTargets = [];
window.addEventListener('message', (e) => {
  const d = e.data;
  if (e.source !== $('kapp').contentWindow || !d || d.kestraOS !== 'targets') return;
  const f = $('kapp').getBoundingClientRect(), k = f.width / (d.vw || f.width);
  appTargets = (d.rects || []).map(([x, y, w, h]) => [f.left + x * k, f.top + y * k, w * k, h * k])
    .filter(([x, y, w, h]) => x + w > f.left && y + h > f.top && x < f.right && y < f.bottom);
});
let lastTargets = '';
function sendTargets() {
  if (Date.now() - (KOS._handAt || 0) > 3000) return;  // solo mentre la mano è davanti alla webcam
  try { $('kapp').contentWindow?.postMessage({ kestraOS: 'targets?' }, '*'); } catch (e) {}
  const layer = ['folder', 'settings', 'calib'].map($).find(l => !l.hidden);
  const root = layer || document;
  const els = [...root.querySelectorAll('.fold, .app, .win, button, .hud-pill, input, label.check, #results button')];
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
  $('calibinfo').textContent = dom ? 'Vedo la tua mano dominante' : (calLast?.hands?.length ? "Vedo solo l'altra mano" : 'Metti la mano davanti alla webcam');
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

async function boot() {
  tick(); setInterval(tick, 1000 * 10);
  const info = await api('info') || {};
  store.cfg = info.cfg || {}; store.face = info.face || {}; store.vision = info.vision;
  $('pc').textContent = info.pc ? `· ${info.pc}` : '';
  renderFace();
  renderDebug(info.debug);
  initApp();
  store.folders = await api('apps') || []; renderFolders();
  store.wins = await api('windows') || []; renderWins();
  stats(); setInterval(stats, 5000);
  setInterval(() => { if (store.debug.active) { store.debug.elapsed += 1; renderDebug(); } }, 1000);
  setInterval(async () => { const i = await api('info'); if (i) { store.vision = i.vision; renderFace(); if (i.debug) renderDebug(i.debug); } }, 10000);
}
// pywebview prepara window.pywebview.api poco dopo il caricamento della pagina
if (window.pywebview?.api) boot();
else {
  let started = false;
  const go = () => { if (!started) { started = true; boot(); } };
  window.addEventListener('pywebviewready', go);
  setTimeout(go, DEMO ? 0 : 5000);
}
