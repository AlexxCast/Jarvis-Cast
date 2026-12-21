// Notizie di Kestra: i fatti del giorno per categoria raccontati a voce (anche da soli appena entri)
// e un feed di video brevi verticali, stile Reels/TikTok, con un'info utile alla fine di ognuno.
// I dati arrivano da /api/notiziario (server/src/notiziario.js); l'ultima copia resta sul telefono.

import { anim } from './notizie_anim.js';

const hashArgs = new URLSearchParams(location.hash.slice(1));
const token = hashArgs.get('t') || (() => { try { return localStorage.getItem('jarvis_token') || ''; } catch { return ''; } })();
const native = window.JarvisNative || null;
const nativeCall = (name, ...args) => { try { return native && typeof native[name] === 'function' ? native[name](...args) : null; } catch { return null; } };
const $ = (id) => document.getElementById(id);

const COLORI = {
  mondo: ['#2563eb', '#14b8a6', '#5eead4'], tecnologia: ['#7c3aed', '#06b6d4', '#a5f3fc'], finanza: ['#059669', '#ca8a04', '#bef264'],
  arte: ['#db2777', '#f59e0b', '#fcd34d'], moda: ['#be185d', '#a855f7', '#f9a8d4'], cinema: ['#b91c1c', '#7c2d12', '#fca5a5'],
  videogiochi: ['#4f46e5', '#22c55e', '#86efac'], fumetti: ['#ea580c', '#e11d48', '#fde047'],
};

const store = { cat: '', data: null, racconto: null, shorts: null, mode: hashArgs.get('v') === 'shorts' ? 'shorts' : 'racconto', voice: true };

function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k === 'style' && typeof v === 'object') for (const [p, x] of Object.entries(v)) { if (x != null) n.style.setProperty(p, x); }
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) n.append(c.nodeType ? c : document.createTextNode(String(c)));
  return n;
}

async function api(path) {
  const key = 'nz:' + path;
  try {
    const res = await fetch('/api' + path, { cache: 'no-store', headers: { authorization: 'Bearer ' + token } });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    try { localStorage.setItem(key, JSON.stringify(data)); } catch { /* spazio finito */ }
    return data;
  } catch (e) {
    try { const old = JSON.parse(localStorage.getItem(key) || 'null'); if (old) return { ...old, offline: true }; } catch { /* niente copia */ }
    throw e;
  }
}

const openLink = (url) => { if (native && nativeCall('openUrl', url) !== null) return; window.open(url, '_blank', 'noopener'); };

function quando(ts) {
  if (!ts) return '';
  const min = Math.round((Date.now() - ts) / 60000);
  if (min < 60) return `${Math.max(1, min)} min fa`;
  const h = Math.round(min / 60);
  return h < 24 ? `${h} h fa` : `${Math.round(h / 24)} g fa`;
}

// ── Voce: nell'app la voce di Kestra (Android), nel browser quella del sistema ──────────────────
const voce = {
  token: 0,
  speak(text, { onSentence, onEnd } = {}) {
    const my = ++this.token;
    const frasi = String(text || '').match(/[^.!?]+[.!?]*\s*/g) || [];
    if (native && typeof native.speak === 'function') {
      nativeCall('speak', text);
      // Android non dice a che frase è arrivato: si stima (circa 14 lettere al secondo).
      let t = 0;
      frasi.forEach((f, i) => { setTimeout(() => { if (my === this.token) onSentence?.(i); }, t); t += f.length / 14 * 1000; });
      setTimeout(() => { if (my === this.token) onEnd?.(); }, t);
      return;
    }
    const ss = window.speechSynthesis;
    if (!ss) { onEnd?.(); return; }
    ss.cancel();
    const it = ss.getVoices?.().find(v => /^it/i.test(v.lang) && /female|donna|elsa|alice|isabella/i.test(v.name)) || ss.getVoices?.().find(v => /^it/i.test(v.lang));
    frasi.forEach((f, i) => {
      const u = new SpeechSynthesisUtterance(f.trim());
      u.lang = 'it-IT'; if (it) u.voice = it;
      u.onstart = () => { if (my === this.token) onSentence?.(i); };
      if (i === frasi.length - 1) u.onend = () => { if (my === this.token) onEnd?.(); };
      ss.speak(u);
    });
    if (!frasi.length) onEnd?.();
  },
  stop() {
    this.token++;
    try { window.speechSynthesis?.cancel(); } catch { /* niente voce */ }
  },
};

// ── Vista "Oggi": racconto + notizie per categoria ──────────────────────────────────────────
function viewRacconto() {
  const main = $('racconto');
  const d = store.data;
  const cats = d?.categorie || [];
  const r = store.racconto;
  const speaking = !!store.speaking;
  const frasi = r ? (r.testo.match(/[^.!?]+[.!?]*\s*/g) || [r.testo]) : [];
  const play = () => {
    if (store.speaking) { voce.stop(); store.speaking = false; store.frase = -1; return viewRacconto(); }
    if (!r) return;
    store.speaking = true; viewRacconto();
    voce.speak(r.testo, {
      onSentence: (i) => { store.frase = i; markFrase(); },
      onEnd: () => { store.speaking = false; store.frase = -1; viewRacconto(); },
    });
  };
  const auto = (() => { try { return localStorage.getItem('nz_auto') !== '0'; } catch { return true; } })();
  const nomeCat = cats.find(c => c.id === store.cat)?.label;
  const hero = el('div', { class: 'nz-hero' + (speaking ? ' speaking' : '') },
    el('div', { class: 'nz-hero-row' },
      el('div', { class: 'nz-orb', 'aria-hidden': 'true' }),
      el('div', {},
        el('h2', {}, nomeCat ? `Kestra ti racconta: ${nomeCat}` : 'Kestra ti racconta la giornata'),
        el('div', { class: 'sub' }, r ? (r.model ? 'Fatti veri da Google News, raccontati da un modello gratuito' : 'Versione semplice dai titoli') + (d?.offline ? ' · copia salvata' : '') : 'Preparo il racconto…')),
      el('button', { class: 'nz-play', onclick: play, disabled: !r }, speaking ? '■ Stop' : '▶ Ascolta')),
    el('div', { class: 'nz-text' + (r ? '' : ' muted'), id: 'nz-text' }, r ? frasi.map((f, i) => el('span', { class: i === store.frase ? 'now' : null }, f)) : 'Raccolgo le notizie di oggi…'),
    el('label', { class: 'nz-auto' },
      el('input', { type: 'checkbox', checked: auto, onchange: (e) => { try { localStorage.setItem('nz_auto', e.target.checked ? '1' : '0'); } catch { /* */ } } }),
      'Racconta da sola quando apro Notizie'));

  const chips = el('div', { class: 'nz-chips', role: 'tablist' },
    [{ id: '', label: 'Tutte', emoji: '✨' }, ...(cats.length ? cats : [])].map(c =>
      el('button', { 'aria-pressed': String(store.cat === c.id), onclick: () => selectCat(c.id) }, `${c.emoji} ${c.label}`)));

  const shown = store.cat ? cats.filter(c => c.id === store.cat) : cats;
  const list = !d
    ? [el('div', { class: 'nz-skel' }), el('div', { class: 'nz-skel' }), el('div', { class: 'nz-skel' })]
    : shown.map(c => el('section', { class: 'nz-cat' },
      el('h3', {}, `${c.emoji} ${c.label}`, c.error ? el('small', {}, ' · non raggiungibile adesso') : null),
      c.items.length ? c.items.map(i => el('button', { class: 'nz-card', style: { '--c': (COLORI[c.id] || [])[0] }, onclick: () => openLink(i.link) },
        el('b', {}, i.title),
        el('div', { class: 'nz-meta' },
          i.sources.length > 1 ? el('span', { class: 'nz-hot' }, `🔥 ${i.sources.length} fonti`) : null,
          el('span', { class: 'nz-src' }, i.source),
          el('span', {}, quando(i.publishedAt))))) : el('p', { class: 'nz-empty' }, c.error ? 'Non raggiungibile: ' + c.error : 'Nessuna notizia trovata per ora.')));
  main.replaceChildren(hero, chips, ...list);
}

function markFrase() {
  const spans = $('nz-text')?.children || [];
  [...spans].forEach((s, i) => s.classList.toggle('now', i === store.frase));
}

async function selectCat(id) {
  voce.stop(); store.speaking = false; store.frase = -1;
  store.cat = id; store.racconto = copia('/notiziario/racconto' + (id ? '?cat=' + encodeURIComponent(id) : '')); viewRacconto();
  if (store.racconto) return;
  try { store.racconto = await api('/notiziario/racconto' + (id ? '?cat=' + encodeURIComponent(id) : '')); } catch (e) { store.racconto = { testo: 'Non riesco a raggiungere il server adesso: ' + e.message, model: '' }; }
  viewRacconto();
}

// ── Video brevi ─────────────────────────────────────────────────────────────────────────
const PROPER = /(\b\d[\d.,]*\s?(?:%|€|\$|miliardi|milioni)?|(?<=\S\s)[A-ZÀ-Ü][\p{L}]+(?:\s[A-ZÀ-Ü][\p{L}]+)*)/gu;
// Testo cinetico: le parole entrano una alla volta; nomi e numeri sono evidenziati.
function evidenzia(text) {
  const parts = []; let last = 0;
  for (const m of text.matchAll(PROPER)) {
    if (m.index > last) parts.push([text.slice(last, m.index), false]);
    parts.push([m[0], true]); last = m.index + m[0].length;
  }
  parts.push([text.slice(last), false]);
  const out = []; let n = 0;
  for (const [chunk, hot] of parts) {
    for (const w of chunk.split(/(\s+)/)) {
      if (!w) continue;
      if (/^\s+$/.test(w)) { out.push(' '); continue; }
      out.push(el(hot ? 'em' : 'span', { class: 'nz-w', style: { 'animation-delay': (n++ * 70) + 'ms' } }, w));
    }
  }
  return out;
}

const player = { idx: -1, scene: 0, timer: 0, paused: false };

function shortNode(s, i) {
  const [c1, c2, hl] = COLORI[s.cat] || COLORI.mondo;
  const scenes = [...s.scene, null]; // l'ultima scena è l'info utile
  const node = el('article', { class: 'nz-short', 'data-i': i, style: { '--c1': c1, '--c2': c2, '--hl': hl } },
    el('canvas', { class: 'nz-canvas', 'aria-hidden': 'true' }),
    el('div', { class: 'nz-bars' }, scenes.map(() => el('i', {}, el('b')))),
    el('div', { class: 'nz-tag' }, `${s.emoji} ${(s.cat || '').replace(/^./, x => x.toUpperCase())}`),
    el('div', { class: 'nz-stage', onclick: () => togglePause() }, el('div', { class: 'nz-slot' })),
    el('div', { class: 'nz-foot' }, el('b', {}, s.titolo), el('div', { class: 'nz-from' }, 'Fonte: ' + s.fonti.map(f => f.source).join(', '))),
    el('div', { class: 'nz-rail' },
      el('button', { 'aria-label': 'Voce', class: 'nz-voice', onclick: (e) => { e.stopPropagation(); store.voice = !store.voice; if (!store.voice) voce.stop(); else if (player.idx === i) voce.speak(s.voce); document.querySelectorAll('.nz-voice').forEach(b => { b.textContent = store.voice ? '🔊' : '🔇'; }); } }, store.voice ? '🔊' : '🔇'),
      el('span', {}, 'Voce'),
      el('button', { 'aria-label': 'Apri la notizia', onclick: (e) => { e.stopPropagation(); openLink(s.fonti[0].link); } }, '↗'),
      el('span', {}, 'Fonte'),
      el('button', { 'aria-label': 'Rivedi', onclick: (e) => { e.stopPropagation(); play(i, true); } }, '↺'),
      el('span', {}, 'Rivedi')),
    i === 0 ? el('div', { class: 'nz-hint' }, '↑ scorri per il prossimo') : null);
  node._short = s; node._scenes = scenes;
  return node;
}

function sceneDur(text) { return Math.max(3200, Math.min(7000, String(text || '').split(/\s+/).length * 420)); }

function showScene(node, k) {
  const s = node._short;
  const bars = node.querySelectorAll('.nz-bars i');
  bars.forEach((b, j) => { b.className = j < k ? 'done' : ''; });
  const scene = node._scenes[k];
  const text = scene ?? s.consiglio;
  const dur = sceneDur(text);
  bars[k].style.setProperty('--dur', dur + 'ms');
  anim.scene(k, scene == null, dur);
  void bars[k].offsetWidth; bars[k].className = 'run';
  const slot = node.querySelector('.nz-slot');
  slot.replaceChildren(scene != null
    ? el('div', { class: 'nz-scene in' }, evidenzia(scene))
    : el('div', { class: 'nz-tip nz-scene in' }, el('small', {}, '💡 Info utile'), evidenzia(s.consiglio || 'Resta curioso: ogni notizia ha più di una fonte.')));
  clearTimeout(player.timer);
  player.left = dur; player.started = Date.now();
  player.timer = setTimeout(() => next(node), dur);
}

function next(node) {
  if (player.paused) return;
  if (player.scene < node._scenes.length - 1) { player.scene++; showScene(node, player.scene); return; }
  // Fine del video: si passa al prossimo da soli, come nei Reels.
  const nxt = node.nextElementSibling;
  if (nxt) nxt.scrollIntoView({ behavior: 'smooth' });
}

function play(i, restart = false) {
  const node = document.querySelector(`.nz-short[data-i="${i}"]`);
  if (!node || (player.idx === i && !restart)) return;
  player.idx = i; player.scene = 0; player.paused = false;
  document.querySelectorAll('.nz-short').forEach(n => n.classList.remove('paused'));
  anim.attach(node.querySelector('.nz-canvas'), node._short.cat, COLORI[node._short.cat] || COLORI.mondo);
  showScene(node, 0);
  if (store.voice) voce.speak(node._short.voce); else voce.stop();
}

function togglePause() {
  const node = document.querySelector(`.nz-short[data-i="${player.idx}"]`);
  if (!node) return;
  player.paused = !player.paused;
  node.classList.toggle('paused', player.paused);
  anim.pause(player.paused);
  if (player.paused) { clearTimeout(player.timer); player.left -= Date.now() - player.started; voce.stop(); }
  else { player.started = Date.now(); player.timer = setTimeout(() => next(node), Math.max(300, player.left)); }
}

let observer;
function viewShorts() {
  const box = $('shorts');
  if (!store.shorts) { box.replaceChildren(el('div', { class: 'nz-short', style: { '--c1': '#7c3aed', '--c2': '#06b6d4', '--hl': '#a5f3fc' } }, el('div', { class: 'nz-stage' }, el('div', { class: 'nz-emoji' }, '🎬'), el('div', { class: 'nz-scene' }, 'Preparo i video brevi di oggi…')))); return; }
  const list = store.shorts.shorts || [];
  if (!list.length) { box.replaceChildren(el('div', { class: 'nz-short', style: { '--c1': '#444', '--c2': '#222', '--hl': '#fff' } }, el('div', { class: 'nz-stage' }, el('div', { class: 'nz-scene' }, 'Niente video adesso: le notizie non sono raggiungibili.')))); return; }
  box.replaceChildren(...list.map(shortNode));
  observer?.disconnect();
  observer = new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting && e.intersectionRatio > 0.6) play(Number(e.target.dataset.i));
  }, { root: box, threshold: [0.6] });
  box.querySelectorAll('.nz-short').forEach(n => observer.observe(n));
  player.idx = -1;
}

async function setMode(mode) {
  store.mode = mode;
  voce.stop(); store.speaking = false; clearTimeout(player.timer); player.idx = -1; if (mode !== 'shorts') anim.stop();
  $('m-racconto').setAttribute('aria-pressed', String(mode === 'racconto'));
  $('m-shorts').setAttribute('aria-pressed', String(mode === 'shorts'));
  $('shorts').hidden = mode !== 'shorts';
  $('nz').classList.toggle('nz-shorts-on', mode === 'shorts');
  if (mode === 'shorts') {
    viewShorts();
    if (!store.shorts) {
      try { store.shorts = await api('/notiziario/shorts'); } catch { store.shorts = { shorts: [] }; }
      if (store.mode === 'shorts') viewShorts();
    }
  } else viewRacconto();
}

// #v=shorts apre i video brevi (anche quando la pagina è già aperta, es. dal widget di Kestra OS sul PC).
window.addEventListener('hashchange', () => setMode(new URLSearchParams(location.hash.slice(1)).get('v') === 'shorts' ? 'shorts' : 'racconto'));
$('m-racconto').onclick = () => setMode('racconto');
$('m-shorts').onclick = () => setMode('shorts');
$('back').onclick = () => { voce.stop(); if (history.length > 1) history.back(); else location.href = '/'; };
document.addEventListener('visibilitychange', () => { if (document.hidden) { voce.stop(); store.speaking = false; clearTimeout(player.timer); } });

// Le copie salvate sul telefono si mostrano subito; quelle nuove arrivano dietro le quinte.
const copia = (path) => { try { return JSON.parse(localStorage.getItem('nz:' + path) || 'null'); } catch { return null; } };
const autoOn = () => { try { return localStorage.getItem('nz_auto') !== '0'; } catch { return true; } };
let autoDone = false;
function autoRacconto() {
  if (autoDone || store.mode !== 'racconto' || !store.racconto?.testo || !autoOn()) return;
  autoDone = true;
  document.querySelector('.nz-play')?.click();
}

async function aggiorna() {
  const [data, racconto, shorts] = await Promise.allSettled([api('/notiziario'), api('/notiziario/racconto'), api('/notiziario/shorts')]);
  if (data.status === 'fulfilled') store.data = data.value;
  else if (!store.data) store.data = { categorie: [], error: data.reason?.message };
  // Il racconto in corso non si cambia sotto la voce.
  if (racconto.status === 'fulfilled' && !store.speaking && !store.cat) store.racconto = racconto.value;
  else if (!store.racconto) store.racconto = { testo: 'Non riesco a raggiungere le notizie adesso, Capo.', model: '' };
  // I video si sostituiscono solo se non li stai guardando.
  if (shorts.status === 'fulfilled' && (store.mode !== 'shorts' || !store.shorts?.shorts?.length)) {
    store.shorts = shorts.value;
    if (store.mode === 'shorts') viewShorts();
  }
  if (store.mode === 'racconto' && !store.speaking) viewRacconto();
  autoRacconto();
  // Racconti delle singole categorie in anticipo: cambiando categoria si sentono subito.
  for (const c of store.data?.categorie || []) api('/notiziario/racconto?cat=' + encodeURIComponent(c.id)).catch(() => {});
}

async function boot() {
  if (!token) { $('racconto').replaceChildren(el('p', { class: 'nz-empty' }, 'Apri prima Kestra ed entra col tuo token.')); return; }
  store.data = copia('/notiziario');
  store.racconto = copia('/notiziario/racconto');
  store.shorts = copia('/notiziario/shorts');
  setMode(store.mode);
  autoRacconto();
  aggiorna();
  // Con la pagina aperta si aggiorna da sola ogni 30 minuti.
  setInterval(() => { if (!document.hidden) aggiorna(); }, 30 * 60_000);
}
boot();
