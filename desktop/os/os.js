// Kestra OS: la pagina del desktop. Parla con kestra_os.py (window.pywebview.api) e riceve da lui
// mani, volto, finestre e stato della voce (window.KOS.*). Aperta in un browser normale (anteprima) usa demo.json.
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
let demo = null;
const DEMO = new URLSearchParams(location.search).has('demo');  // anteprima nel browser, con dati finti
const store = { folders: [], cfg: {}, face: {}, wins: [], open: null, sel: 0, results: [] };

async function api(name, ...args) {
  const p = window.pywebview?.api;
  if (p && p[name]) return p[name](...args);
  if (!DEMO) return null;
  demo = demo || await fetch('/os/demo.json').then(r => r.json()).catch(() => ({}));
  const d = {
    info: () => demo.info, apps: () => demo.folders, windows: () => demo.windows, stats: () => demo.stats, state: () => 'WAITING',
    ask: (t) => ({ reply: `(anteprima) Kestra risponderebbe a: "${t}"` }), set_cfg: (c) => { Object.assign(demo.info.cfg, c); return demo.info; },
    move_app: (key, folder) => { moveDemo(key, folder); return demo.folders; },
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
    + (r.length ? `<button type="button" data-ask="1">◆ <span>Chiedi a Kestra: "${esc($('ask').value)}"</span></button>` : '');
  for (const b of $('results').querySelectorAll('button')) b.onclick = () => b.dataset.ask ? askKestra() : launch(r[Number(b.dataset.i)]);
}
$('ask').oninput = () => { store.results = search($('ask').value); store.sel = 0; renderResults(); };
$('ask').onkeydown = (e) => {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('askbar').requestSubmit(); return; }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    store.sel = Math.max(0, Math.min(store.results.length - 1, store.sel + (e.key === 'ArrowDown' ? 1 : -1)));
    renderResults();
  }
};
$('askbar').onsubmit = (e) => {
  e.preventDefault();
  const a = store.results[store.sel];
  if (a && a.name.toLowerCase().startsWith($('ask').value.trim().toLowerCase())) launch(a); else askKestra();
  store.results = []; renderResults();
};
async function askKestra() {
  const t = $('ask').value.trim();
  if (!t) return;
  $('ask').value = ''; store.results = []; renderResults();
  setState('thinking');
  $('reply').hidden = false;
  $('reply').innerHTML = `<span class="you">${esc(t)}</span>…`; $('reply').classList.add('pending');
  const r = await api('ask', t);
  $('reply').classList.remove('pending');
  $('reply').innerHTML = `<span class="you">${esc(t)}</span>${esc(r?.reply || 'Nessuna risposta.')}`;
  setState('idle');
}

// ── sfera di Kestra (la stessa della web app) ──
let orb = null;
async function initOrb() {
  try {
    const { createOrb } = await import('/web/orb.js');
    orb = createOrb();
    $('orb').append(orb.el);
    orb.sync();
    window.addEventListener('resize', () => orb.sync());
    const g = await fetch('/api/graph').then(r => r.ok ? r.json() : null).catch(() => null);
    const branches = g?.data?.branches || demo?.graph || (await api('info'), demo?.graph);
    if (branches) orb.setGraph(branches);
    orb.onPick?.((id) => orb.focus(orb.focused === id ? null : id));
  } catch (e) { console.warn('sfera', e); }
}
function setState(s) {
  document.body.dataset.k = s;
  orb?.setState(s);
}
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
let hover = null, pinchAt = null;
function under(x, y) {
  const hand = $('hand'); hand.style.display = 'none';
  const el = document.elementFromPoint(x, y); hand.style.display = '';
  return el?.closest('.fold, .app, .win, button, .hud-pill, label, input, textarea') || null;
}
const KOS = {
  hand({ x, y, pinch, shape, grab }) {
    const h = $('hand'), px = x * innerWidth, py = y * innerHeight;
    h.hidden = false; h.style.left = px + 'px'; h.style.top = py + 'px';
    h.className = (pinch ? 'pinch ' : '') + (grab ? 'grab ' : '') + (shape === 'palm' ? 'palm' : '');
    const el = under(px, py);
    if (el !== hover) { hover?.classList.remove('hover'); el?.classList.add('hover'); hover = el; }
    clearTimeout(KOS._hide); KOS._hide = setTimeout(() => { h.hidden = true; hover?.classList.remove('hover'); hover = null; }, 700);
  },
  pinch({ phase, x, y }) {
    if (phase === 'start') pinchAt = { x, y, moved: false, el: under(x * innerWidth, y * innerHeight) };
    else if (phase === 'move' && pinchAt) {
      if (Math.hypot(x - pinchAt.x, y - pinchAt.y) > 0.03) pinchAt.moved = true;
      if (pinchAt.moved) $('folders').scrollTop -= (y - (pinchAt.ly ?? y)) * innerHeight * 1.5;
      pinchAt.ly = y;
    } else if (phase === 'end' && pinchAt) {
      if (!pinchAt.moved && pinchAt.el) pinchAt.el.click();  // pizzico e lascia = clic
      pinchAt = null;
    }
  },
  zoom(s) { $('orbwrap').style.transform = `scale(${Math.max(0.6, Math.min(1.5, s))})`; clearTimeout(KOS._z); KOS._z = setTimeout(() => { $('orbwrap').style.transform = ''; }, 2500); },
  face(info) { store.face = info || {}; renderFace(); },
  windows(list) { store.wins = list || []; renderWins(); },
  state(s) { setState(VOICE[s] || 'idle'); },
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
$('gear').onclick = () => { renderSettings(); $('settings').hidden = false; };
$('sclose').onclick = () => { $('settings').hidden = true; };
$('fclose').onclick = () => { $('folder').hidden = true; };
$('desk').onclick = () => api('show_desktop');
for (const c of $('settings').querySelectorAll('input[data-k]')) {
  c.onchange = async () => { const i = await api('set_cfg', { [c.dataset.k]: c.checked }); if (i) { store.cfg = i.cfg; store.vision = i.vision; renderFace(); } };
}
$('enroll').onclick = async () => { const ok = await api('enroll_face'); toast(ok ? 'Guarda la webcam: registro il tuo volto (5 foto)…' : 'Webcam non disponibile'); };
$('refresh').onclick = async () => { toast('Rileggo le app…'); store.folders = await api('apps', true) || []; renderFolders(); };
$('quit').onclick = () => api('quit_os');
for (const id of ['folder', 'settings']) $(id).onclick = (e) => { if (e.target === $(id)) $(id).hidden = true; };
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { $('folder').hidden = true; $('settings').hidden = true; store.results = []; renderResults(); return; }
  // si scrive in qualsiasi punto del desktop: va nella barra
  if (e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey && document.activeElement !== $('ask')) $('ask').focus();
});

async function boot() {
  tick(); setInterval(tick, 1000 * 10);
  const info = await api('info') || {};
  store.cfg = info.cfg || {}; store.face = info.face || {}; store.vision = info.vision;
  $('pc').textContent = info.pc ? `· ${info.pc}` : '';
  renderFace();
  initOrb();
  store.folders = await api('apps') || []; renderFolders();
  store.wins = await api('windows') || []; renderWins();
  stats(); setInterval(stats, 3000);
  setInterval(async () => { const i = await api('info'); if (i) { store.vision = i.vision; renderFace(); } }, 4000);
}
// pywebview prepara window.pywebview.api poco dopo il caricamento della pagina
if (window.pywebview?.api) boot();
else {
  let started = false;
  const go = () => { if (!started) { started = true; boot(); } };
  window.addEventListener('pywebviewready', go);
  setTimeout(go, DEMO ? 0 : 5000);
}
