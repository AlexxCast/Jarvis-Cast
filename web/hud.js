// HUD FUI di Kestra sul PC (finestra trasparente sempre sopra, spostabile ovunque sullo schermo, aperta da desktop/kestra_hud.py).
// Riceve dal server le "finestrelle" (risposte con testo, fonti, grafici, immagini), i video e la musica
// chiesti dal PC, e li mostra in vetro trasparente senza coprire il lavoro.

import { renderVisual, VISUAL_CSS } from './visual.js';

document.head.append(Object.assign(document.createElement('style'), { textContent: VISUAL_CSS }));

const token = new URLSearchParams(location.hash.slice(1)).get('t') || '';
// Questo PC (d=desktop-<nome>): con più PC ognuno riceve solo le sue finestrelle. Senza, il canale comune 'pc'.
const device = new URLSearchParams(location.hash.slice(1)).get('d') || 'pc';
const $ = (id) => document.getElementById(id);
const cards = $('cards');
// Il nucleo è lo stesso dell'overlay mobile (#hud=1): simbolo di Kestra + celle curve + goniometro FUI in trasparenza.
if (new URLSearchParams(location.hash.slice(1)).get('embed') !== '1') $('core').src = '/overlay.html#t=' + encodeURIComponent(token) + '&hud=1';
const coreState = (s) => { try { $('core').contentWindow.overlay?.state(s); } catch { /* non ancora caricato */ } };
const api = (method, path, body) => fetch('/api' + path, {
  method, cache: 'no-store',
  headers: { authorization: 'Bearer ' + token, ...(body ? { 'content-type': 'application/json' } : {}) },
  body: body ? JSON.stringify(body) : undefined,
}).then(r => (r.ok ? r.json() : Promise.reject(new Error('HTTP ' + r.status))));

const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else if (v != null) n.setAttribute(k, v);
  }
  for (const c of kids.flat()) if (c != null) n.append(c.nodeType ? c : document.createTextNode(String(c)));
  return n;
};

/** Passa dimensione CSS e devicePixelRatio reale al processo Python per ancorare l'HUD senza tagli a qualsiasi DPI. */
// embed=1 (kestra_hud.py dal 23/11): il logo è una finestrella nativa a parte; questa pagina mostra solo le
// finestrelle in una finestra scura e chiede 0x0 (= nascondi) quando non c'è niente da mostrare.
const EMBED = new URLSearchParams(location.hash.slice(1)).get('embed') === '1';
if (EMBED) document.documentElement.classList.add('embed');
function fit() {
  requestAnimationFrame(() => {
    const r = $('wrap').getBoundingClientRect();
    const wide = cards.children.length || !$('player').classList.contains('hidden') || !$('ask').classList.contains('hidden');
    const dpr = window.devicePixelRatio || 1;
    if (EMBED) {
      const h = wide ? Math.ceil(r.height) + 2 : 0;
      window.pywebview?.api?.fit?.(wide ? 424 : 0, h, dpr);
      return;
    }
    const cssW = wide ? 424 : 102;
    const cssH = Math.max(102, Math.ceil(r.height) + 4);
    window.pywebview?.api?.fit?.(cssW, cssH, dpr);
  });
}
const nativeState = (s) => { try { window.pywebview?.api?.state?.(s); } catch { /* fuori da kestra_hud.py */ } };

// Trascinamento fluido dell'HUD su tutto lo schermo (dal nucleo #orb, dalla testata delle schede o dal mini-player)
let dragCandidate = null;
let suppressClickUntil = 0;

function attachDragHandle(handle) {
  handle.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('.x, .pbar button, a, input')) return;
    dragCandidate = { x: e.screenX, y: e.screenY, active: false };
  });
}
window.addEventListener('pointermove', (e) => {
  if (!dragCandidate || dragCandidate.active) return;
  if (Math.hypot(e.screenX - dragCandidate.x, e.screenY - dragCandidate.y) > 4) {
    dragCandidate.active = true;
    suppressClickUntil = Date.now() + 500;
    document.body.classList.add('dragging');
    window.pywebview?.api?.start_drag?.();
  }
});
const clearDrag = () => {
  if (dragCandidate?.active) suppressClickUntil = Date.now() + 260;
  dragCandidate = null;
  document.body.classList.remove('dragging');
};
window.addEventListener('pointerup', clearDrag);
window.addEventListener('pointercancel', clearDrag);
window.addEventListener('blur', clearDrag);

attachDragHandle($('orb'));
attachDragHandle($('player').querySelector('.pbar'));

const openLink = (url) => (window.pywebview?.api?.open ? window.pywebview.api.open(url) : window.open(url, '_blank', 'noopener'));
window.kestraOpenLink = openLink; // i link delle schede (visual.js) si aprono nel browser del PC
const embed = (id, extra = '') => `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&playsinline=1&rel=0&enablejsapi=1${extra}`;

let cardSeq = 0;
function closeCard(c) { c.classList.add('out'); setTimeout(() => { c.remove(); fit(); }, 280); }

// Più video insieme (Alessio, 24/11): fino a 4 player; le risposte di testo sono al massimo 3 e se ne vanno per prime.
const MAX_VIDEOS = 4, MAX_TEXT = 3;
function makeRoom(isVideo) {
  const all = [...cards.children];
  const vids = all.filter(c => c.classList.contains('vid'));
  const texts = all.filter(c => !c.classList.contains('vid'));
  if (isVideo && vids.length >= MAX_VIDEOS) vids[0].remove();
  if (!isVideo && texts.length >= MAX_TEXT) texts[0].remove();
}

function addCard({ title, text, visual, sources, videoId, seconds = 25 }) {
  if (videoId) return addVideoCard({ videoId, title });
  makeRoom(false);
  let timer = 0;
  const ttlSec = Math.max(8, Math.min(120, seconds));
  const hexTag = videoId ? 'VID' : (visual ? 'VIS' : '0x' + ((++cardSeq) % 256).toString(16).toUpperCase().padStart(2, '0'));
  const head = el('div', { class: 'head', title: 'Trascina per spostare Kestra HUD' },
    el('span', { class: 'title' }, title || 'Kestra'),
    el('span', { class: 'fui-tag' }, hexTag),
    el('button', { class: 'x', type: 'button', title: 'Chiudi', onclick: () => closeCard(c) }, '✕'));
  attachDragHandle(head);
  const c = el('div', {
    class: 'card new',
    onmouseenter: () => clearTimeout(timer),
    onmouseleave: () => { if (!videoId) timer = setTimeout(() => closeCard(c), 8000); },
  },
  head,
  text ? el('div', { class: 'text' }, text) : null,
  visual ? el('div', { class: 'vis' }, renderVisual(visual)) : null,
  videoId ? el('iframe', { src: embed(videoId), allow: 'autoplay; encrypted-media; picture-in-picture', allowfullscreen: 'true' }) : null,
  sources?.length ? el('div', { class: 'src' }, sources.map(s => el('a', { href: s.url, title: s.url, onclick: (e) => { e.preventDefault(); openLink(s.url); } }, s.title || s.url))) : null,
  !videoId ? el('div', { class: 'fui-ttl', style: `--ttl:${ttlSec}s` }, el('i')) : null);
  cards.append(c);
  // I video restano finché non li chiudi; le risposte spariscono da sole (si fermano col mouse sopra).
  if (!videoId) timer = setTimeout(() => closeCard(c), ttlSec * 1000);
  fit();
}

/** Un player dell'HUD: con la ricerca dentro, così si cambia video senza aprire YouTube. */
function addVideoCard(v) {
  makeRoom(true);
  const frame = el('div', { class: 'vframe' });
  const t = el('span', { class: 'title' }, v?.title || 'Player Kestra');
  const show = (x) => {
    if (x?.videoId) { t.textContent = x.title || x.query || 'Video'; frame.replaceChildren(el('iframe', { class: x.vertical ? 'vertical' : '', src: x.embedUrl || embed(x.videoId), allow: 'autoplay; encrypted-media; picture-in-picture', allowfullscreen: 'true' })); }
    else frame.replaceChildren(el('div', { class: 'text' }, x?.query ? `Non ho trovato "${x.query}".` : 'Scrivi qui sopra cosa vuoi vedere.'));
    fit();
  };
  const q = el('input', {
    class: 'vq', placeholder: 'Cerca un video in Kestra…', value: v?.query && !/^https?:/.test(v.query) ? v.query : '',
    onkeydown: async (e) => {
      if (e.key !== 'Enter' || !q.value.trim()) return;
      e.preventDefault();
      show(await resolve({ query: q.value.trim() }) || { query: q.value.trim() });
    },
  });
  const head = el('div', { class: 'head', title: 'Trascina per spostare Kestra HUD' },
    t, el('span', { class: 'fui-tag' }, 'VID'),
    el('button', { class: 'x', type: 'button', title: 'Chiudi', onclick: () => closeCard(c) }, '✕'));
  attachDragHandle(head);
  const c = el('div', { class: 'card vid new' }, head, q, frame);
  cards.append(c);
  show(v);
  if (!v?.videoId) setTimeout(() => q.focus(), 60);
}

async function resolve(ev) {
  if (ev.video?.videoId || ev.video?.notFound) return ev.video;
  const q = ev.query || ev.video?.query;
  if (!q) return null;
  try { return (await api('POST', '/video/search', { query: q, clientId: 'desktop-hud' })).video; } catch { return null; }
}

let playing = true;
function playMusic(v) {
  if (!v?.videoId) { addCard({ title: 'Musica', text: `Non ho trovato "${v?.query || ''}".`, seconds: 8 }); return; }
  $('ptitle').textContent = v.title || v.query || 'Musica';
  $('pframe').replaceChildren(el('iframe', { src: embed(v.videoId, '&loop=1'), allow: 'autoplay; encrypted-media' }));
  $('player').classList.remove('hidden');
  $('player').classList.add('mini');
  playing = true; $('pplay').textContent = '⏸';
  fit();
}
const ytCmd = (func) => $('pframe').querySelector('iframe')?.contentWindow?.postMessage(JSON.stringify({ event: 'command', func, args: [] }), '*');
$('pplay').onclick = () => { playing = !playing; ytCmd(playing ? 'playVideo' : 'pauseVideo'); $('pplay').textContent = playing ? '⏸' : '▶'; };
$('pshow').onclick = () => { $('player').classList.toggle('mini'); fit(); };
$('pclose').onclick = () => { $('pframe').replaceChildren(); $('player').classList.add('hidden'); fit(); };

async function handle(ev) {
  if (ev.type === 'card') addCard(ev);
  else if (ev.type === 'say') addCard({ title: 'Kestra', text: ev.text, seconds: 8 });
  else if (ev.type === 'music') playMusic(await resolve(ev));
  else if (ev.type === 'video') {
    const v = await resolve(ev);
    // "apri YouTube" senza titolo: player vuoto con la ricerca, mai la pagina di YouTube.
    if (v?.videoId || !(ev.query || ev.video?.query)) addVideoCard(v || { query: '' });
    else addCard({ title: 'Video', text: `Non ho trovato "${ev.query || v?.query || ''}".`, seconds: 8 });
  } else if (ev.type === 'stop_music') $('pclose').onclick();
}

// Si parte dall'ultimo evento: al riavvio non si rivedono le finestrelle vecchie.
let after = -1;
let pollTimer = 0;
async function poll() {
  clearTimeout(pollTimer);
  let wait = 8000;
  if (token) {
    try {
      const f = await api('GET', `/hud/feed?device=${encodeURIComponent(device)}&after=${Math.max(0, after)}`);
      if (after < 0) after = f.last;
      else for (const ev of f.events) { after = Math.max(after, ev.id); await handle(ev); }
      wait = f.nextInMs || 8000;
    } catch { wait = 15000; }
  }
  pollTimer = setTimeout(poll, wait);
}
poll();

// Chiedere a Kestra scrivendo: clic sul logo (senza trascinare) o Ctrl+Spazio dal programma del PC.
const toggleAsk = (show) => { $('ask').classList.toggle('hidden', show === undefined ? undefined : !show); if (!$('ask').classList.contains('hidden')) $('q').focus(); fit(); };
$('orb').onclick = (e) => {
  if (Date.now() < suppressClickUntil) { e.preventDefault(); return; }
  toggleAsk();
};
$('ask').onsubmit = async (e) => {
  e.preventDefault();
  const text = $('q').value.trim();
  if (!text) return;
  $('q').value = ''; toggleAsk(false);
  $('orb').classList.add('busy'); coreState('THINKING'); nativeState('THINKING');
  try { await api('POST', '/chat', { text, session: 'main', source: 'app', clientId: 'desktop-hud', deviceKind: 'pc', deviceId: device === 'pc' ? '' : device }); poll(); }
  catch { addCard({ title: 'Kestra', text: 'Il server non risponde.', seconds: 6 }); }
  finally { $('orb').classList.remove('busy'); coreState('WAITING'); nativeState('WAITING'); }
};
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { toggleAsk(false); [...cards.children].forEach(closeCard); } });
window.hud = {
  ask: () => toggleAsk(true),
  closeAll: () => { toggleAsk(false); [...cards.children].forEach(closeCard); },
  state: (s) => { coreState(s); nativeState(s); $('orb').classList.toggle('busy', s === 'THINKING'); $('orb').classList.toggle('speaking', s === 'SPEAKING'); },
  setSide: (side) => { document.body.classList.toggle('left-side', side === 'left'); },
  dragDone: () => { suppressClickUntil = Date.now() + 320; document.body.classList.remove('dragging'); fit(); },
};
window.addEventListener('pywebviewready', async () => {
  try {
    const side = await window.pywebview?.api?.get_side?.();
    if (side) document.body.classList.toggle('left-side', side === 'left');
  } catch {}
  fit();
});
fit();
