// HUD di Kestra sul PC (finestra trasparente sempre sopra, aperta da desktop/kestra_hud.py).
// Riceve dal server le "finestrelle" (risposte con testo, fonti, grafici, immagini), i video e la musica
// chiesti dal PC, e li mostra senza coprire il lavoro: le finestrelle spariscono da sole, la musica
// resta in un mini-lettore.

import { renderVisual, VISUAL_CSS } from './visual.js';

document.head.append(Object.assign(document.createElement('style'), { textContent: VISUAL_CSS }));

const token = new URLSearchParams(location.hash.slice(1)).get('t') || '';
// Questo PC (d=desktop-<nome>): con più PC ognuno riceve solo le sue finestrelle. Senza, il canale comune 'pc'.
const device = new URLSearchParams(location.hash.slice(1)).get('d') || 'pc';
const $ = (id) => document.getElementById(id);
const cards = $('cards');
// Il logo è lo stesso del telefono (overlay.html: simbolo di Kestra con gli anelli che girano a scatti), vivo sulla rete vera.
$('core').src = '/overlay.html#t=' + encodeURIComponent(token) + '&hud=1';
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

/** Il programma del PC ridimensiona la finestra sul contenuto tenendo conto dello zoom DPI di Windows. */
function fit() {
  requestAnimationFrame(() => {
    const r = $('wrap').getBoundingClientRect();
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    const wide = cards.children.length || !$('player').classList.contains('hidden') || !$('ask').classList.contains('hidden');
    const cssW = wide ? 420 : 96;
    const cssH = Math.max(96, Math.ceil(r.height) + 6);
    window.pywebview?.api?.fit?.(Math.ceil(cssW * dpr), Math.ceil(cssH * dpr));
  });
}

const openLink = (url) => (window.pywebview?.api?.open ? window.pywebview.api.open(url) : window.open(url, '_blank', 'noopener'));
const embed = (id, extra = '') => `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&playsinline=1&rel=0&enablejsapi=1${extra}`;

function closeCard(c) { c.classList.add('out'); setTimeout(() => { c.remove(); fit(); }, 300); }

function addCard({ title, text, visual, sources, videoId, seconds = 25 }) {
  while (cards.children.length >= 3) cards.firstChild.remove();
  let timer = 0;
  const c = el('div', { class: 'card new', onmouseenter: () => clearTimeout(timer), onmouseleave: () => { if (!videoId) timer = setTimeout(() => closeCard(c), 8000); } },
    el('div', { class: 'head' }, el('span', { class: 'title' }, title || 'Kestra'), el('button', { class: 'x', type: 'button', title: 'Chiudi', onclick: () => closeCard(c) }, '✕')),
    text ? el('div', { class: 'text' }, text) : null,
    visual ? el('div', { class: 'vis' }, renderVisual(visual)) : null,
    videoId ? el('iframe', { src: embed(videoId), allow: 'autoplay; encrypted-media; picture-in-picture', allowfullscreen: 'true' }) : null,
    sources?.length ? el('div', { class: 'src' }, sources.map(s => el('a', { href: s.url, title: s.url, onclick: (e) => { e.preventDefault(); openLink(s.url); } }, s.title || s.url))) : null);
  cards.append(c);
  // I video restano finché non li chiudi; le risposte spariscono da sole (si fermano col mouse sopra).
  if (!videoId) timer = setTimeout(() => closeCard(c), Math.max(8, Math.min(120, seconds)) * 1000);
  fit();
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
    if (v?.videoId) addCard({ title: v.title || 'Video', videoId: v.videoId });
    else addCard({ title: 'Video', text: `Non ho trovato "${ev.query || v?.query || ''}".`, seconds: 8 });
  } else if (ev.type === 'stop_music') $('pclose').onclick();
}

// Si parte dall'ultimo evento: al riavvio non si rivedono le finestrelle vecchie.
let after = -1;
async function poll() {
  let wait = 1500;
  if (token) {
    try {
      const f = await api('GET', `/hud/feed?device=${encodeURIComponent(device)}&after=${Math.max(0, after)}`);
      if (after < 0) after = f.last;
      else for (const ev of f.events) { after = Math.max(after, ev.id); await handle(ev); }
      wait = f.nextInMs || 1500;
    } catch { wait = 6000; }
  }
  setTimeout(poll, wait);
}
poll();

// Chiedere a Kestra scrivendo: clic sul logo (o Ctrl+Spazio dal programma del PC).
const toggleAsk = (show) => { $('ask').classList.toggle('hidden', show === undefined ? undefined : !show); if (!$('ask').classList.contains('hidden')) $('q').focus(); fit(); };
$('orb').onclick = () => toggleAsk();
$('ask').onsubmit = async (e) => {
  e.preventDefault();
  const text = $('q').value.trim();
  if (!text) return;
  $('q').value = ''; toggleAsk(false);
  $('orb').classList.add('busy'); coreState('THINKING');
  try { await api('POST', '/chat', { text, session: 'main', source: 'app', clientId: 'desktop-hud', deviceKind: 'pc', deviceId: device === 'pc' ? '' : device }); }
  catch { addCard({ title: 'Kestra', text: 'Il server non risponde.', seconds: 6 }); }
  finally { $('orb').classList.remove('busy'); coreState('WAITING'); }
};
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { toggleAsk(false); [...cards.children].forEach(closeCard); } });
window.hud = { ask: () => toggleAsk(true), state: (s) => { coreState(s); $('orb').classList.toggle('busy', s === 'THINKING'); $('orb').classList.toggle('speaking', s === 'SPEAKING'); } };
fit();
