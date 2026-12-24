// Web app di Jarvis: nessuna build, solo moduli ES. Gira nel browser e dentro l'app Android
// (dove window.JarvisNative dà accesso a microfono, voce, contapassi e ai dati della vecchia app).

import { createOrb } from './orb.js';
import { createBusto } from './busto.js';
import { renderVisual, VISUAL_CSS } from './visual.js';
import { cacheGet, cacheGetBig, cacheSet, emptyState, queue, enqueue, dequeue, pendingMessages, REPLAYABLE, localAnswer, OFFLINE_HELP } from './offline.js';
import { createMobileOS, OS_MOBILE_CSS } from './os_mobile.js';

document.head.append(Object.assign(document.createElement('style'), { textContent: VISUAL_CSS + '\n' + OS_MOBILE_CSS }));
// Ogni grafica si costruisce una volta sola: ridisegnare la pagina non fa ripartire l'animazione.
const visuals = new WeakMap();
const visualOf = (m) => { if (!m?.visual) return null; if (!visuals.has(m)) visuals.set(m, renderVisual(m.visual)); return visuals.get(m); };

const native = window.JarvisNative || null;
const nativeCall = (name, ...args) => { try { return native && typeof native[name] === 'function' ? native[name](...args) : null; } catch { return null; } };
const nativeJson = (name, ...args) => { try { return JSON.parse(nativeCall(name, ...args) || 'null'); } catch { return null; } };
// I link sotto le foto delle schede (visual.js): nel browser del telefono, oppure in una nuova scheda.
window.kestraOpenLink = (url) => { if (native && nativeCall('openUrl', url) !== null) return; window.open(url, '_blank', 'noopener'); };
const mobileOS = createMobileOS({ native, nativeCall, nativeJson, toast: (m) => toast(m), onRender: () => render(), ask: (q) => send(q), api: (m, p, b) => api(m, p, b) });

const CLIENT_ID = (() => {
  try {
    let id = localStorage.getItem('kestra_client_id');
    if (!id) { id = 'dev-' + Math.random().toString(36).slice(2, 10); localStorage.setItem('kestra_client_id', id); }
    return id;
  } catch { return 'dev-local'; }
})();

const store = {
  token: (nativeJson('getConfig') || {}).token || localStorage.getItem('jarvis_token') || '',
  clientId: CLIENT_ID, deviceKind: native ? 'phone' : 'pc',
  tab: 'chat', sub: 'storico', oggiSub: 'diario', state: null, messages: [], sending: false, pendingImage: null, pendingFiles: [],
  memory: null, models: null, inbox: [], openJob: null, error: '', chatOpen: false,
  voice: (nativeJson('getConfig') || {}).status || 'OFF', speakingUntil: 0,
  webSpeak: (() => { try { return localStorage.getItem('kestra_web_speak') !== '0'; } catch { return true; } })(),
  hudPos: {}, hudMin: {}, hudMax: {}, hudOpen: { diet: false, sport: false, devices: false, visual: true, video: false, analysis: false, topo: false },
  videos: [], videoSeq: 0, localAnalysis: null, localVisual: null, hudSwept: false, hudZ: 20,
};

// La sfera vive fuori dal ridisegno della pagina, così l'animazione non riparte a ogni aggiornamento.
const orb = createOrb();
// Il volto di Kestra: il busto (stile del video scelto da Alessio, con le fattezze di Kestra) o la sfera dei ricordi.
// Si sceglie in Impostazioni o col pulsante in alto sulla scena; entrambi ricevono sempre stato e umore.
const busto = createBusto();
const FACES = { busto: 'Kestra', sfera: 'Sfera' };
store.face = (() => { try { const v = localStorage.getItem('kestra_volto'); return FACES[v] ? v : 'busto'; } catch { return 'busto'; } })();
const faceEl = () => (store.face === 'sfera' ? orb.el : busto.el);
function setFace(v) {
  store.face = FACES[v] ? v : 'busto';
  try { localStorage.setItem('kestra_volto', store.face); } catch {}
  render();
}
let speakTimer = 0;
function orbState() {
  if (store.sending || store.voice === 'THINKING') return 'thinking';
  if (store.voice === 'SPEAKING' || Date.now() < store.speakingUntil) return 'speaking';
  if (store.voice === 'LISTENING') return 'listening';
  if (native && store.voice === 'OFF') return 'off';
  return 'idle';
}
// Tutta l'app respira con Kestra: lo stato (ascolta, pensa, parla) arriva anche al body, così schede, barra e sfondo reagiscono.
// Il velo #kx-aura resta fuori dal ridisegno della pagina, come la sfera.
const aura = Object.assign(document.createElement('div'), { id: 'kx-aura' });
aura.setAttribute('aria-hidden', 'true');
aura.append(Object.assign(document.createElement('i'), { className: 'beam' }), Object.assign(document.createElement('i'), { className: 'edge' }));
document.body.append(aura);
function updateOrb() { const s = orbState(); orb.setState(s); busto.setState(s); if (document.body.dataset.k !== s) document.body.dataset.k = s; }
let lastTabDrawn = '';

// Umore di Kestra: colora solo i raggi che partono dal centro (i nodi hanno ognuno il suo colore).
// Tranquilla -> verde, gioia (stato intermedio) -> azzurro, tensione/rabbia -> rosso magenta, confusione -> arancione rosato.
const MOOD_RGB = { calma: [40, 255, 110], gioia: [70, 190, 255], tensione: [235, 30, 120], confusione: [255, 145, 110] };
const MOOD_BASE = { gioia: 0.45, tensione: 0.15, calma: 0.55, confusione: 0.1 };
/** Pesi dell'umore: a riposo vince la calma (verde); ogni emozione pesa per quanto si allontana dalla quiete. */
function moodWeights(m) {
  const dev = (k) => Math.max(0, (Number(m[k]) || MOOD_BASE[k]) - MOOD_BASE[k]);
  const w = Object.fromEntries(Object.keys(MOOD_RGB).map(k => [k, (k === 'calma' ? 0.08 : 0) + dev(k)]));
  for (const k of Object.keys(w)) w[k] = w[k] ** 1.6; // l'emozione dominante si vede, non una media grigia
  const sum = Object.values(w).reduce((a, b) => a + b, 0) || 1;
  return Object.fromEntries(Object.entries(w).map(([k, v]) => [k, v / sum]));
}
function applyMood(m) {
  if (!m) return;
  const w = moodWeights(m);
  const rgb = [0, 1, 2].map(i => Object.keys(w).reduce((a, k) => a + MOOD_RGB[k][i] * w[k], 0));
  const strength = Math.min(1, Math.max(...Object.keys(MOOD_RGB).map(k => Math.abs((Number(m[k]) || MOOD_BASE[k]) - MOOD_BASE[k]))) * 2.5 + 0.15);
  const parts = Object.keys(w).sort((a, b) => w[b] - w[a]).filter(k => w[k] > 0.01).map(k => ({ rgb: MOOD_RGB[k], w: w[k] }));
  orb.setTint(rgb, strength, parts);
  busto.setTint(rgb, strength, parts);
}

// I rami della sfera sono i moduli di memoria di Jarvis (più dieta, agenda e compiti).
let lastLit = '';
async function loadGraph(lightUp = false) {
  try {
    const g = await api('GET', '/graph');
    store.graph = g.branches || [];
    orb.setGraph(store.graph);
    const at = g.last?.at || '';
    if (lightUp && at && at !== lastLit) orb.highlight(g.last.touched || [], g.last.leaves || []);
    lastLit = at;
  } catch (e) {
    // La sfera resta com'era; se è vuota si dice perché, così il motivo si vede.
    // Senza rete la striscia in alto lo dice già: niente avviso in più.
    if (!(store.graph || []).length && !e.offline) toast('Sfera non caricata: ' + (e.message || 'errore'));
  }
}
/** Accende subito i rami di cui sembra parlare il messaggio, senza aspettare il server. */
const TOPIC_HINTS = {
  dieta: /(mangiat|pranz|cena|colazion|spuntin|calori|kcal|protein|pes[oa]|dieta)/i,
  sport: /(allenament|corsa|corr[eoi]|palestra|sport|cammin|bici|nuot|passi)/i,
  agenda: /(ricord|promemoria|appuntament|agenda|domani|stasera|sveglia)/i,
  compiti: /(compito|ricerca|cerca|organizza|pianifica)/i,
};
function guessTopics(text) {
  const words = new Set(String(text || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[^a-z0-9]+/).filter(w => w.length > 3));
  return (store.graph || []).filter(b => TOPIC_HINTS[b.id]?.test(text) ||
    `${b.id} ${b.label} ${b.description || ''}`.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[^a-z0-9]+/).some(w => w.length > 3 && words.has(w))).map(b => b.id);
}
function syncCompact() {
  // Chat chiusa: la sfera occupa lo schermo. Chat aperta: la sfera si rimpicciolisce (se non c'è un ramo aperto).
  orb.el.classList.toggle('full', !store.chatOpen || !!orb.focused);
  orb.el.classList.toggle('compact', store.chatOpen && !orb.focused);
  busto.el.classList.toggle('full', !store.chatOpen);
  busto.el.classList.toggle('compact', store.chatOpen);
}
// Toccare un ramo lo apre (zoom); toccarlo di nuovo, o toccare altrove, torna alla vista intera.
orb.onPick((id) => { orb.focus(id && id !== orb.focused ? id : null); syncCompact(); if (store.hudOpen.topo && !store.chatOpen) render(); });
/** Tiene la sfera in "sto parlando" per la durata stimata della risposta. */
function markSpeaking(text) {
  store.speakingUntil = Date.now() + Math.min(20000, 900 + String(text || '').length * 60);
  clearTimeout(speakTimer);
  speakTimer = setTimeout(updateOrb, store.speakingUntil - Date.now() + 50);
  updateOrb();
}
// L'app Android comunica qui lo stato del servizio vocale (OFF, WAITING, LISTENING, THINKING, SPEAKING, ERROR).
// Registrazione della voce: l'app Android manda qui i passaggi e l'esito.
window.jarvisVoiceEnroll = (done, msg) => {
  store.voiceEnroll = done ? '' : String(msg || '');
  if (done) toast(msg ? String(msg) : 'Voce registrata: ora Kestra la riconosce.');
  render();
};
window.jarvisStatus = (status) => { store.voice = String(status || 'OFF'); updateOrb(); };
// Per la diagnostica e le prove: il busto (stato, qualità, apparizione).
window.kestraBusto = busto;
// Su Kestra OS (PC) la pagina madre ci dice dove sei davanti alla webcam: gli occhi di Kestra ti seguono.
window.addEventListener('message', (e) => {
  const d = e.data;
  if (e.source !== window.parent || window.parent === window || !d || d.kestraOS !== 'gaze') return;
  if (d.gaze && Number.isFinite(+d.gaze.x)) busto.look(+d.gaze.x, +d.gaze.y);
});

/** Azioni che solo il telefono può eseguire (aprire un'app o un indirizzo). */
function runDeviceActions(list) {
  for (const a of list || []) {
    if (a.type === 'open_app') {
      if (!native) { toast(`Per aprire ${a.name} serve l'app Android di Kestra.`); continue; }
      if (nativeCall('openApp', a.name) === true) mobileOS.recordUseByName?.(a.name);
      else toast(`Non trovo l'app "${a.name}" su questo telefono.`);
    } else if (a.type === 'open_url' && /^https:\/\//i.test(a.url)) {
      if (native) nativeCall('openUrl', a.url); else window.open(a.url, '_blank', 'noopener');
    } else if (a.type === 'call') {
      if (!native) { toast('Per telefonare serve l\'app Android di Kestra.'); continue; }
      const r = nativeCall('callContact', a.name);
      if (r === 'permesso') toast('Concedi a Kestra i permessi Contatti e Telefono, poi ripeti.');
      else if (r === 'sconosciuto') toast(`Non trovo "${a.name}" nella rubrica.`);
      else if (r === null) toast('Per telefonare aggiorni l\'app Android di Kestra.');
      else if (!String(r).startsWith('ok')) toast('Il telefono non ha avviato la chiamata.');
    } else if (a.type === 'save_place') savePlaceHere(a.name);
    else if (a.type === 'phone_task') {
      if (!native) { toast('Per usare il telefono serve l\'app Android di Kestra.'); continue; }
      if (nativeCall('runPhoneTask', a.goal) === 'spento') toast('Attiva "Kestra: usa il telefono" in Accessibilità (sezione Altro).');
    } else if (a.type === 'claude') {
      // Kestra passa la richiesta a Claude: lo fa il telefono con l'app di Claude, la risposta torna qui.
      if (!native) { toast('Per parlare con Claude serve l\'app Android di Kestra.'); continue; }
      const r = nativeCall('claudeTask', JSON.stringify(a));
      if (r === 'spento') toast('Attiva "Kestra: usa il telefono" in Accessibilità (sezione Altro).');
      else if (r === null) toast('Per passare le richieste a Claude aggiorna l\'app Android di Kestra.');
      else toast('Ho chiesto anche a Claude: se non risponde entro 10 minuti lo faccio io nel progetto.');
    } else if (a.type === 'start_live_call') {
      openLiveCall();
    }
  }
}

/** Salva la posizione attuale con un nome ("casa", "palestra"): la usa il telefono per i promemoria all'arrivo. */
function savePlaceHere(name) {
  name = String(name || '').trim();
  if (!name) return;
  if (native) {
    const st = nativeCall('savePlaceHere', name);
    if (st === 'permesso') return toast('Mi serve il permesso della posizione: scelga "Consenti sempre", poi ripeta.');
    if (st === 'spento') return toast('La posizione del telefono è spenta: la accenda e ripeta.');
    toast(`Prendo la posizione per "${name}"…`);
    // Il telefono la invia al server da solo; dopo qualche secondo ricarichiamo.
    setTimeout(() => refresh().then(render).catch(() => {}), 9000);
    return;
  }
  if (!navigator.geolocation) return toast('Questo browser non conosce la posizione.');
  navigator.geolocation.getCurrentPosition(async (p) => {
    try {
      await api('POST', '/places', { name, lat: p.coords.latitude, lon: p.coords.longitude });
      await refresh(); render(); toast(`Luogo "${name}" salvato.`);
    } catch (e) { toast(e.message); }
  }, () => toast('Non riesco a leggere la posizione.'), { enableHighAccuracy: true, timeout: 20000 });
}

/** Il telefono controlla da solo quando entra o esce dai luoghi salvati: gli passiamo l'elenco aggiornato. */
let syncedPlaces = '';
function syncPlaces(list) {
  const json = JSON.stringify(list || []);
  if (!native || json === syncedPlaces) return;
  syncedPlaces = json;
  nativeCall('syncPlaces', json);
}

// ------------------------------------------------------------------ utilità

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else if (k === 'checked') el.checked = !!v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c)));
  return el;
}
const icon = (d) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor'); s.setAttribute('stroke-width', '2'); s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round'); s.setAttribute('aria-hidden', 'true'); for (const p of d.split('|')) { const e = document.createElementNS(s.namespaceURI, 'path'); e.setAttribute('d', p); s.append(e); } return s; };
const ICONS = {
  chat: 'M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z',
  oggi: 'M12 3v2|M12 19v2|M3 12h2|M19 12h2|M5.6 5.6l1.4 1.4|M17 17l1.4 1.4|M5.6 18.4L7 17|M17 7l1.4-1.4|M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
  cucina: 'M6 3v8a3 3 0 0 0 6 0V3|M9 3v18|M18 3c-2 2-3 5-3 8h3v10',
  attivita: 'M9 11l3 3 8-8|M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h9',
  altro: 'M4 6h16|M4 12h16|M4 18h16',
  gallery: 'M4 5h16v14H4z|M4 15l4-4 4 4 3-3 5 5|M15 9.5a1 1 0 1 0 0-.01',
  file: 'M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48',
  send: 'M5 12h14|M13 6l6 6-6 6', photo: 'M4 8h3l2-3h6l2 3h3v11H4z|M12 10a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z', mic: 'M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3z|M5 11a7 7 0 0 0 14 0|M12 18v3', trash: 'M4 7h16|M9 7V4h6v3|M6 7l1 13h10l1-13',
  video: 'M3 7a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z|M16 10l5-3v10l-5-3z',
  progetti: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
};
const fmt = (n) => Math.round(Number(n) || 0).toLocaleString('it-IT');
const dateLabel = (iso) => { const d = new Date(iso + 'T12:00:00'); return d.toLocaleDateString('it-IT', { weekday: 'short', day: 'numeric', month: 'short' }); };

let toastTimer;
function toast(text) {
  const t = document.getElementById('toast');
  t.textContent = text; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 3200);
}

// Senza server l'app non si ferma: ogni lettura riuscita resta copiata sul telefono e, se il server non risponde
// (rete assente, Cloudflare giù, scritture finite), si mostra l'ultima copia. store.offline dice perché.
function setOffline(reason) {
  const was = store.offline?.reason || '';
  store.offline = reason ? { reason, since: store.offline?.since || Date.now() } : null;
  if (was !== (reason || '')) queueMicrotask(() => { if (store.state) render(); });
}
async function api(method, path, body, again = 0) {
  const ctrl = new AbortController();
  // Le letture non aspettano all'infinito un server bloccato: dopo 9 secondi vale la copia sul telefono.
  const timer = method === 'GET' ? setTimeout(() => ctrl.abort(), 9000) : 0;
  let res;
  const sent = store.token; // il token di QUESTA richiesta (le altre in parallelo possono cambiarlo nel frattempo)
  try {
    res = await fetch('/api' + path, {
      method, signal: ctrl.signal, headers: { authorization: 'Bearer ' + sent, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    clearTimeout(timer);
    const hit = method === 'GET' ? cacheGet(path) : null;
    setOffline(navigator.onLine === false ? 'rete' : 'server');
    if (hit) return hit.data;
    throw Object.assign(new Error(navigator.onLine === false ? 'sei senza connessione' : 'il server non risponde'), { offline: true });
  }
  clearTimeout(timer);
  let data = null;
  try { data = await res.json(); } catch { /* corpo vuoto */ }
  if (res.status === 401) {
    // Nell'app Android il token salvato nell'app può essere vecchio (token cambiato sul server): se qui è stato
    // inserito a mano un token diverso che funzionava, si riprova con quello invece di tornare al login.
    const saved = (() => { try { return localStorage.getItem('jarvis_token') || ''; } catch { return ''; } })();
    // All'avvio partono più richieste insieme col token vecchio dell'app: la prima passa a quello salvato, le altre
    // trovavano store.token già cambiato e chiudevano tutto col login "Token non valido", e poi si entrava lo stesso.
    // Ora ognuna confronta il token con cui è partita: se un'altra l'ha già cambiato, riprova col nuovo.
    if (store.token && store.token !== sent) return api(method, path, body, again);
    // Si provano tutti i token che il telefono conosce (pagina, app, ultimo usato) prima di chiedere di riscriverlo.
    const nat = nativeJson('getConfig') || {};
    const tried = (store.tokensTried ||= new Set()); tried.add(sent);
    const next = [saved, nat.token, nat.lastToken].find(t => t && !tried.has(t));
    if (next) { store.token = next; return api(method, path, body, again); }
    // Un 401 isolato (rete che cambia, richiesta tagliata) non butta fuori: si riprova una volta dopo un attimo.
    if (!again) { await new Promise(r => setTimeout(r, 1500)); tried.delete(sent); return api(method, path, body, 1); }
    logout(false); throw new Error('Token non valido');
  }
  // Il token che ha funzionato diventa quello di tutti: pagina e app restano allineate e il login non torna più.
  if (sent && store.tokenOk !== sent) {
    store.tokenOk = sent; store.tokensTried = null;
    try { if (localStorage.getItem('jarvis_token') !== sent) localStorage.setItem('jarvis_token', sent); } catch { /* niente spazio */ }
    syncNativeToken(sent);
  }
  if (!res.ok) {
    // 502/503/504 o scritture finite: il server è bloccato, non è un errore della richiesta.
    const down = [502, 503, 504].includes(res.status) || !!data?.writesBlocked;
    if (down) setOffline(data?.writesBlocked ? 'scritture' : 'server');
    const hit = res.status >= 500 && method === 'GET' ? cacheGet(path) : null;
    if (hit) return hit.data;
    throw Object.assign(new Error(data?.error || `Errore ${res.status}`), { offline: down, writesBlocked: !!data?.writesBlocked });
  }
  if (method === 'GET') cacheSet(path, data);
  // Lo stato dice anche se le scritture sono finite; le altre risposte riuscite tolgono solo "senza rete/server".
  if (data?.server) setOffline(data.server.writesBlocked ? 'scritture' : null);
  else if (store.offline?.reason !== 'scritture') setOffline(null);
  return data;
}
const guard = (fn) => async (...a) => { try { return await fn(...a); } catch (e) { toast(e.message || 'Errore'); } };

// Il token che funziona va anche alla parte nativa dell'app (voce, overlay, notifiche): dopo una reinstallazione
// Android può rimettere il token vecchio dal backup, e allora scrivendo va ma a voce "Token non valido".
function syncNativeToken(t) {
  if (!native || !t || typeof native.setServerToken !== 'function') return;
  if ((nativeJson('getConfig') || {}).token !== t) nativeCall('setServerToken', t);
}
function logout(clear = true) {
  if (clear) localStorage.removeItem('jarvis_token');
  store.token = ''; store.state = null; render();
}

// ------------------------------------------------------------------ dati

async function refresh() {
  store.state = await api('GET', '/state');
  openNewVideo(store.state.latestVideo);
  applyMood(store.state.mood);
  // Ai luoghi salvati si aggiungono i supermercati vicini: passandoci accanto il telefono tira fuori la lista della spesa.
  syncPlaces([...(store.state.places || []), ...(store.state.shops || [])]);
  store.error = '';
}
/**
 * Un video nuovo (chiesto a voce, dal PC o collegato a notizie/studio) apre da solo il player:
 * il Capo non deve andarlo a cercare. Al primo avvio si apre solo se è appena arrivato (< 60 s).
 */
function openNewVideo(v) {
  const at = Number(v?.updatedAt || 0);
  if (!(v?.videoId || v?.open) || !at) return;
  const seen = store.videoSeenAt;
  store.videoSeenAt = Math.max(at, seen || 0);
  if (seen === undefined ? Date.now() - at > 60000 : at <= seen) return;
  addVideo(v);
}
/**
 * Ogni video chiesto apre una sua finestra del player (Alessio, 24/11: "più finestre video, non solo una").
 * Lo stesso video già aperto non si raddoppia; oltre 4 finestre si chiude la più vecchia.
 */
const MAX_VIDEO_WINDOWS = 4;
function addVideo(v) {
  if (!v) return;
  store.videoSeenAt = Math.max(Number(v.updatedAt || 0), store.videoSeenAt || 0);
  // Lo stesso video già aperto: si riporta su. Un player vuoto: si riempie. Altrimenti una finestra nuova.
  let w = (v.videoId && store.videos.find(x => x.v?.videoId === v.videoId)) || store.videos.find(x => !x.v?.videoId);
  if (w) w.v = v;
  else {
    w = { key: String(++store.videoSeq), v };
    store.videos.push(w);
    while (store.videos.length > MAX_VIDEO_WINDOWS) store.videos.shift();
  }
  delete store.hudMin['hud-video-' + w.key];
  store.hudOpen.video = true; store.hudSwept = false;
}
async function loadHistory() {
  // In fondo, quello che è ancora solo sul telefono (detto mentre il server era bloccato).
  store.messages = [...((await api('GET', '/history')).messages || []), ...pendingMessages()];
}
/** Applica subito sul telefono le modifiche manuali al diario (anche offline / a scritture bloccate) e aggiorna /state in cache. */
function applyLocalDiaryActions(actions) {
  const s = store.state;
  if (!s?.diary || !s?.today) return;
  const d = s.diary, t = s.today;
  const today = t.date;
  let changed = false;
  for (const a of actions) {
    if (a.type === 'add_meal') {
      const id = 'local_m_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
      const items = (Array.isArray(a.items) ? a.items : []).map(i => ({
        name: String(i.name || '').trim(),
        grams: Math.round(Number(i.grams) || 0),
        kcal: Math.round(Number(i.kcal) || 0),
        protein: Number(i.protein) || 0,
        carbs: Number(i.carbs) || 0,
        fat: Number(i.fat) || 0,
      })).filter(i => i.name);
      d.meals = Array.isArray(d.meals) ? d.meals : [];
      d.meals.push({ id, date: a.date || today, meal: a.meal || 'spuntino', description: a.description || '', items, loggedAt: new Date().toISOString(), offline: true });
      changed = true;
    } else if (a.type === 'delete_meal' && a.id) {
      d.meals = (d.meals || []).filter(m => m.id !== a.id);
      changed = true;
    } else if (a.type === 'add_activity') {
      const id = 'local_a_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
      const dur = Math.round(Number(a.duration_min) || 0) || 25;
      const kcal = Math.round(Number(a.kcal_burned) || 0) || Math.max(15, Math.round(dur * 6));
      d.activities = Array.isArray(d.activities) ? d.activities : [];
      d.activities.push({ id, date: a.date || today, type: a.activity_type || 'allenamento', description: a.description || '', durationMin: dur, kcalBurned: kcal, offline: true });
      changed = true;
    } else if (a.type === 'delete_activity' && a.id) {
      d.activities = (d.activities || []).filter(x => x.id !== a.id);
      changed = true;
    } else if (a.type === 'add_weight' && Number(a.kg) > 20) {
      d.weights = Array.isArray(d.weights) ? d.weights : [];
      d.weights.push({ date: a.date || today, kg: Number(a.kg) });
      changed = true;
    } else if (a.type === 'set_steps' && Number(a.steps) >= 0) {
      d.steps = d.steps || {};
      d.steps[a.date || today] = Math.trunc(Number(a.steps));
      changed = true;
    }
  }
  if (!changed) return;
  const todayMeals = (d.meals || []).filter(m => m.date === today);
  const allItems = todayMeals.flatMap(m => m.items || []);
  t.eaten = Math.round(allItems.reduce((x, i) => x + (Number(i.kcal) || 0), 0));
  t.protein = Math.round(allItems.reduce((x, i) => x + (Number(i.protein) || 0), 0));
  t.carbs = Math.round(allItems.reduce((x, i) => x + (Number(i.carbs) || 0), 0));
  t.fat = Math.round(allItems.reduce((x, i) => x + (Number(i.fat) || 0), 0));
  t.burned = Math.round((d.activities || []).filter(x => x.date === today).reduce((x, a) => x + (Number(a.kcalBurned) || 0), 0));
  if (d.steps && d.steps[today] !== undefined) t.steps = Number(d.steps[today]) || 0;
  t.remaining = (Number(t.target) || 0) - t.eaten;
  cacheSet('/state', s);
}

async function act(...actions) {
  let online = true;
  try {
    store.state = (await api('POST', '/actions', { actions })).state;
    cacheSet('/state', store.state);
  } catch (e) {
    const keep = actions.filter(a => REPLAYABLE.has(a.type));
    if (!e.offline || !keep.length) throw e;
    online = false;
    enqueue({ kind: 'actions', actions: keep });
    applyLocalDiaryActions(keep);
    toast('Salvato sul telefono: lo mando al server appena torna.');
  }
  render();
  return online;
}

/** Manda al server quello che è rimasto in coda. Si ferma al primo errore: riprova al giro dopo. */
let flushing = false;
async function flushQueue() {
  const ops = queue();
  if (!ops.length || flushing || store.offline || store.state?.server?.writesBlocked) return;
  flushing = true;
  try {
    const out = await api('POST', '/sync', { ops: ops.slice(0, 20) });
    dequeue(out.done || []);
    if (out.state) store.state = out.state;
    if ((out.done || []).length) {
      toast(`Ho salvato sul server ${out.done.length === 1 ? 'una cosa rimasta' : out.done.length + ' cose rimaste'} in attesa.`);
      await loadHistory();
      render();
    }
  } catch { /* server ancora giù: resta tutto in coda */ }
  flushing = false;
}

/** Promemoria e timer che il telefono suona da solo quando il server non può avvisare. */
const localTimers = new Map();
function ring(text) {
  toast(text);
  try { navigator.vibrate?.([300, 150, 300]); } catch {}
  nativeCall('speak', text);
}
function startTimer(ms, label) {
  const id = 'timer:' + Date.now();
  localTimers.set(id, setTimeout(() => { localTimers.delete(id); ring(`${label}: tempo scaduto.`); }, ms));
}
function armLocalReminders() {
  if (!store.offline) return;
  const now = Date.now();
  for (const r of store.state?.reminders || []) {
    const id = 'rem:' + r.id;
    if (r.place || !r.dueMs || localTimers.has(id) || r.dueMs < now - 60_000 || r.dueMs > now + 12 * 3_600_000) continue;
    localTimers.set(id, setTimeout(() => ring('Promemoria: ' + r.text), Math.max(0, r.dueMs - now)));
  }
}

let loopsStarted = false;
async function boot() {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
  if (!store.token) return render();
  // Subito l'ultima copia salvata sul telefono: l'app si apre anche se il server è lento o bloccato.
  // Prima il localStorage (immediato), poi la copia grande nella Cache Storage.
  const cached = cacheGet('/state') || await cacheGetBig('/state');
  if (cached?.data && !store.state) {
    store.state = cached.data;
    applyMood(store.state.mood);
    const hist = cacheGet('/history') || await cacheGetBig('/history');
    store.messages = [...(hist?.data?.messages || []), ...pendingMessages()];
    const g = cacheGet('/graph') || await cacheGetBig('/graph');
    if (g?.data?.branches) { store.graph = g.data.branches; orb.setGraph(store.graph); }
    render(); scrollChat();
  }
  try {
    await Promise.all([refresh(), loadHistory(), loadGraph(false)]);
    if (!store.offline) {
      await importLegacyIfNeeded(); syncSteps(); flushQueue();
      api('GET', '/projects').catch(() => {}); // copia dei progetti sul telefono, per vederli anche col server giù
    }
  } catch (e) {
    // Senza rete e senza nessuna copia (11/12/2026): niente più schermata viola che blocca tutto, soprattutto quando
    // Kestra è la Home di Android. Si apre l'app vuota con la striscia "senza rete" e si riprova da soli.
    if (!store.state && e.offline) {
      store.state = emptyState();
      store.messages = pendingMessages();
    } else if (!store.state) store.error = e.message;
  }
  armLocalReminders();
  startLoops();
  render();
  scrollChat();
}

/** Modalità sonno condivisa (27/11/2026): ☾ addormenta Kestra su telefono e PC, ☀ la sveglia. Stato sul server. */
function sleepButton() {
  const on = !!store.state?.sonno?.on;
  return h('button', {
    type: 'button',
    class: 'hud-pill' + (on ? ' active' : ''),
    title: on ? 'Kestra dorme: tocca per svegliarla (telefono e PC)' : 'Fai dormire Kestra su telefono e PC: non risponde al nome finché non la svegli',
    'aria-pressed': on ? 'true' : 'false',
    disabled: store.sleepBusy ? true : undefined,
    onclick: () => toggleSleep(),
  }, on ? '☀ Sveglia' : '☾ Dormi');
}

async function toggleSleep() {
  if (store.sleepBusy) return;
  const want = !store.state?.sonno?.on;
  store.sleepBusy = true; render();
  try {
    const out = await api('POST', '/sonno', { on: want, by: store.deviceKind });
    if (store.state) store.state.sonno = out.sonno;
    toast(out.sonno?.on ? 'Kestra dorme su telefono e PC. Tocca ☀ per svegliarla.' : 'Kestra è sveglia.');
  } catch (e) {
    toast('Non riesco a cambiare il sonno: ' + (e.message || 'errore'));
  } finally {
    store.sleepBusy = false; render();
  }
}

/** Il sonno si cambia anche dal PC (voce, battimani, Barra Start): ogni 30 s, ad app aperta, il pulsante si aggiorna. */
async function pollSleep() {
  if (!store.token || document.hidden || store.offline || !store.state || store.sleepBusy) return;
  try {
    const out = await api('GET', '/sonno');
    if (!!out.sonno?.on !== !!store.state.sonno?.on) { store.state.sonno = out.sonno; render(); }
  } catch {}
}

function startLoops() {
  if (loopsStarted) return;
  loopsStarted = true;
  setInterval(pollSleep, 30_000);
  // Timer interno di ~1.5 minuti (90s): controlla attività in corso, messaggi in arrivo e stato generale.
  setInterval(async () => {
    if (!store.token || store.sending || store.offline) return;
    try {
      const inb = await api('POST', '/inbox/consume');
      for (const it of (inb.items || [])) {
        const social = /\[SOCIAL_POST:([^|\]]+)\|(\w+)\]/.exec(String(it.text || ''));
        if (social) nativeCall('socialOffer', social[1], social[2]); // il post di Monomythos lo pubblica il telefono
        if (/\[SOCIAL_STATS:[^\]]+\]/.test(String(it.text || ''))) nativeCall('socialStats');
        const routine = /\[ROUTINE:([\w-]+)\|(\w+)\]/.exec(String(it.text || ''));
        if (routine) nativeCall('routineRun', routine[1], routine[2]); // compito ripetuto: lo esegue il telefono
        const txt = String(it.text || '').replace(/\[(?:PHONE_TASK|OPEN_APP|SOCIAL_POST|SOCIAL_STATS|ROUTINE):[^\]]+\]\s*/g, '').trim();
        if (txt) { toast(txt); if ((nativeJson('getConfig') || {}).speakReplies) nativeCall('speak', txt); }
      }
      await refresh();
      await loadGraph(true);
      flushQueue();
    } catch {}
  }, 90_000);
  // Senza server: ogni 20 secondi si riprova; appena risponde si ricarica tutto e si svuota la coda.
  setInterval(async () => {
    if (!store.token || store.sending || (!store.offline && store.state)) return;
    try {
      await refresh();
      if (store.offline && store.offline.reason !== 'scritture') return;
      await Promise.all([loadHistory(), loadGraph(false)]);
      store.error = '';
      flushQueue();
      render();
    } catch {}
    armLocalReminders();
  }, 20_000);
  window.addEventListener('online', () => { setOffline(null); window.jarvisRefresh?.(); flushQueue(); });
  window.addEventListener('offline', () => setOffline('rete'));
}

/** Primo avvio dentro l'app Android: porta nel cloud i dati salvati sul telefono, senza cancellarli. */
async function importLegacyIfNeeded() {
  if (!native || store.state?.legacyImported) return;
  const diary = nativeJson('exportLegacyDiary');
  if (!diary || !Array.isArray(diary.meals)) return;
  const hasData = diary.meals.length || (diary.weights || []).length || diary.profile?.birthDate;
  if (!hasData) return;
  const res = await api('POST', '/import/legacy', { diary });
  store.state = res.state;
  await loadHistory();
  toast(`Dati del telefono importati: ${res.meals} pasti, ${res.weights} pesate.`);
}

/** Backup scelto dall'utente: il diario.json della vecchia app o un backup scaricato da Jarvis. Si unisce, non sostituisce. */
function importBackupFile() {
  const input = h('input', { type: 'file', accept: '.json,application/json' });
  input.addEventListener('change', guard(async () => {
    const file = input.files?.[0];
    if (!file) return;
    let obj;
    try { obj = JSON.parse(await file.text()); } catch { return toast('Il file non è un backup valido.'); }
    const diary = obj && obj.diary && Array.isArray(obj.diary.meals) ? obj.diary : obj;
    if (!diary || !Array.isArray(diary.meals)) return toast('Il file non contiene dati di Kestra.');
    const res = await api('POST', '/import/legacy', { diary });
    store.state = res.state;
    await loadHistory();
    render();
    toast(`Backup importato: ${res.meals} pasti, ${res.weights} pesate.`);
  }));
  input.click();
}

function syncSteps() {
  const s = nativeJson('getSteps');
  if (s && s.steps > 0 && s.steps !== store.state?.today?.steps) api('POST', '/steps', s).then(refresh).then(render).catch(() => {});
}

// L'app Android chiama questa funzione dopo uno scambio vocale, per aggiornare lo schermo.
window.jarvisRefresh = guard(async () => { store.mind = null; store.memory = null; await Promise.all([refresh(), loadHistory(), loadGraph(true)]); render(); scrollChat(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden && store.token && !store.sending) window.jarvisRefresh(); });

// ------------------------------------------------------------------ chat

function scrollChat() { requestAnimationFrame(() => { const c = document.querySelector('.chat'); if (c) c.scrollTop = c.scrollHeight; }); }

async function send(text) {
  text = text.trim();
  const image = store.pendingImage;
  const files = store.pendingFiles || [];
  if ((!text && !image && !files.length) || store.sending) return;
  store.sending = true; store.pendingImage = null; store.pendingFiles = [];
  const labelText = text || (image ? 'Guarda questa foto.' : `Analizza: ${files.map(f => f.name).join(', ')}`);
  store.messages.push({ role: 'user', text: files.length ? `[📎 ${files.map(f => f.name).join(', ')}] ${labelText}` : labelText, image: !!image });
  store.speakingUntil = 0;
  render(); scrollChat();
  orb.highlight(guessTopics(text));
  try {
    const out = await api('POST', '/chat', { text, image, files, clientId: store.clientId, deviceKind: store.deviceKind });
    store.mind = null; store.memory = null;
    if (out.sonno && store.state) store.state.sonno = out.sonno; // "Kestra, vai a dormire" scritto in chat
    // Prima la mappa aggiornata (possono essere nati rami e nodi nuovi), poi si accendono.
    loadGraph(false).then(() => orb.highlight(out.touched || [], out.touchedLeaves || []));
    if ((out.device || []).some(d => d.type === 'phone_task')) {
      setTimeout(() => loadGraph(true), 2500);
      setTimeout(() => loadGraph(true), 6000);
    }
    store.messages.push({ role: 'assistant', text: out.reply, card: out.card, model: out.model, visual: out.visual || null });
    const acts = out.actions || [];
    if (out.visual) { store.localVisual = out.visual; store.hudOpen.visual = true; store.hudSwept = false; delete store.hudMin['hud-visual']; }
    if (out.video) addVideo(out.video);
    if (out.analysis) { store.localAnalysis = out.analysis; store.hudOpen.analysis = true; store.hudSwept = false; delete store.hudMin['hud-analysis']; }
    if (acts.includes('live_card')) store.hudSwept = false;
    if (acts.some(a => a === 'add_meal' || a === 'update_meal' || a === 'delete_meal')) { store.hudOpen.diet = true; store.hudSwept = false; delete store.hudMin['hud-diet']; }
    if (acts.some(a => a === 'add_activity' || a === 'update_activity' || a === 'delete_activity')) { store.hudOpen.sport = true; store.hudSwept = false; delete store.hudMin['hud-sport']; }
    if (acts.some(a => String(a).startsWith('recipe_'))) { store.hudSwept = false; delete store.hudMin['hud-cooking']; }
    if (out.unsaved) {
      // Scritture finite: la risposta c'è, ma il server non l'ha salvata. La tiene il telefono e la rimanda dopo.
      setOffline('scritture');
      if ((out.pendingActions || []).length) enqueue({ kind: 'actions', actions: out.pendingActions });
      enqueue({ kind: 'history', messages: [{ role: 'user', text: labelText, at: Date.now() }, { role: 'assistant', text: out.reply, at: Date.now() }] });
    }
    if ((out.actions || []).some(a => String(a).startsWith('project_'))) { store.projects = null; store.projectDetail = null; await refresh(); await loadHistory(); }
    if (out.photoRequest) toast('Kestra chiede una foto: ' + out.photoRequest);
    if ((nativeJson('getConfig') || {}).speakReplies) nativeCall('speak', out.reply);
    else if (!native && store.webSpeak && out.reply) speakBilingual(out.reply);
    markSpeaking(out.reply);
    runDeviceActions(out.device);
    await refresh();
  } catch (e) {
    store.messages.push({ role: 'assistant', text: e.offline ? offlineReply(text) : 'Non riesco a contattare il server: ' + e.message });
  }
  store.sending = false;
  render(); scrollChat();
  document.querySelector('.composer textarea')?.focus();
}

/** Senza server: quello che Kestra sa fare da sola sul telefono, il resto si segna e si registra dopo. */
function offlineReply(text) {
  const nat = native ? { openApp: (n) => nativeCall('openApp', n), callContact: (w) => nativeCall('callContact', w) } : null;
  const ans = text ? localAnswer(text, { state: store.state, native: nat, startTimer }) : null;
  const now = Date.now();
  if (ans?.queue) enqueue({ kind: 'chat', text, at: now });
  else if (ans?.reply) enqueue({ kind: 'history', messages: [{ role: 'user', text, at: now }, { role: 'assistant', text: ans.reply, at: now }] });
  const reply = ans?.reply || OFFLINE_HELP;
  if ((nativeJson('getConfig') || {}).speakReplies) nativeCall('speak', reply);
  markSpeaking(reply);
  return reply;
}

async function extractPdfContent(file) {
  try {
    const pdfjs = await import('https://cdn.jsdelivr.net/npm/pdfjs-dist@4.4.168/build/pdf.min.mjs');
    const buf = await file.arrayBuffer();
    const doc = await pdfjs.getDocument({ data: buf, disableWorker: true, useWorkerFetch: false, isEvalSupported: false }).promise;
    const pages = [];
    const maxPages = Math.min(doc.numPages, 40);
    for (let p = 1; p <= maxPages; p++) {
      const page = await doc.getPage(p);
      const tc = await page.getTextContent();
      const txt = tc.items.map(it => it.str || '').join(' ').replace(/\s+/g, ' ').trim();
      if (txt) pages.push(`[Pagina ${p}]\n${txt}`);
    }
    const fullText = pages.join('\n\n').slice(0, 60000);
    if (fullText.length >= 40) {
      toast(`PDF letto: ${pages.length} pagine estratte.`);
      return { text: fullText, image: null };
    }
    // PDF scansionato (solo immagini): renderizza la prima pagina per leggerla con la Visione
    const page1 = await doc.getPage(1);
    const vp = page1.getViewport({ scale: 1.5 });
    const canvas = h('canvas', { width: Math.round(vp.width), height: Math.round(vp.height) });
    await page1.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
    toast('PDF scansionato: convertito in immagine per la lettura.');
    return { text: '', image: canvas.toDataURL('image/jpeg', 0.85).split(',')[1] };
  } catch {
    // Riserva offline/CDN: invia i byte base64 al server per la lettura nativa con Gemini
    const b64 = await new Promise((res, rej) => {
      const r = new FileReader();
      r.onload = () => res(String(r.result || '').split(',')[1] || '');
      r.onerror = rej;
      r.readAsDataURL(file);
    });
    toast('PDF allegato (lettura diretta sul server).');
    return { base64: b64 };
  }
}

function pickFile() {
  const input = h('input', { type: 'file', multiple: true, accept: '.pdf,application/pdf,.txt,.md,.json,.js,.ts,.jsx,.tsx,.py,.kt,.java,.html,.css,.csv,.log,.xml,.yml,.yaml,.sql,.sh,.bat,text/*,application/json,*/*' });
  input.addEventListener('change', async () => {
    const list = Array.from(input.files || []).slice(0, 4);
    for (const file of list) {
      if (file.type.startsWith('image/')) {
        try {
          const bmp = await createImageBitmap(file);
          const scale = Math.min(1, 1024 / Math.max(bmp.width, bmp.height));
          const canvas = h('canvas', { width: Math.round(bmp.width * scale), height: Math.round(bmp.height * scale) });
          canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
          store.pendingImage = canvas.toDataURL('image/jpeg', 0.82).split(',')[1];
        } catch { toast(`Impossibile leggere l'immagine ${file.name}.`); }
      } else if (file.type.startsWith('video/') || /\.(mp4|mov|webm|mkv|avi)$/i.test(file.name)) {
        toast(`Estraggo 4 fotogrammi dal video ${file.name}…`);
        try {
          const b64 = await extractVideoStoryboard(file);
          if (b64) {
            store.pendingImage = b64;
            store.pendingFiles = [...(store.pendingFiles || []).filter(x => x.name !== file.name), { name: file.name, size: file.size, content: `[Video "${file.name}" convertito in griglia 2x2 di 4 fotogrammi chiave nell'immagine allegata: analizza tutti gli oggetti/alimenti visibili]` }].slice(0, 4);
          } else {
            toast(`Impossibile estrarre fotogrammi da ${file.name}.`);
          }
        } catch { toast(`Impossibile leggere il video ${file.name}.`); }
      } else if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
        toast(`Estraggo testo dal PDF ${file.name}…`);
        const pdf = await extractPdfContent(file);
        if (pdf.image) {
          store.pendingImage = pdf.image;
          store.pendingFiles = [...(store.pendingFiles || []).filter(x => x.name !== file.name), { name: file.name, size: file.size, content: '[PDF scansionato allegato come immagine]' }].slice(0, 4);
        } else if (pdf.text) {
          store.pendingFiles = [...(store.pendingFiles || []).filter(x => x.name !== file.name), { name: file.name, size: file.size, content: pdf.text }].slice(0, 4);
        } else if (pdf.base64) {
          store.pendingFiles = [...(store.pendingFiles || []).filter(x => x.name !== file.name), { name: file.name, size: file.size, encoding: 'base64', content: pdf.base64 }].slice(0, 4);
        } else {
          toast(`Impossibile leggere il PDF ${file.name}.`);
        }
      } else {
        try {
          const content = (await file.text()).slice(0, 60000);
          store.pendingFiles = [...(store.pendingFiles || []).filter(x => x.name !== file.name), { name: file.name, size: file.size, content }].slice(0, 4);
        } catch { toast(`Impossibile leggere il file ${file.name}.`); }
      }
    }
    render();
  });
  input.click();
}

async function extractVideoStoryboard(file) {
  const url = URL.createObjectURL(file);
  const vid = document.createElement('video');
  vid.muted = true;
  vid.playsInline = true;
  vid.preload = 'auto';
  vid.src = url;
  try {
    await new Promise((res, rej) => {
      vid.onloadedmetadata = () => res();
      vid.onerror = () => rej(new Error('video error'));
    });
    const dur = Math.max(0.5, vid.duration || 2);
    const vw = vid.videoWidth || 640, vh = vid.videoHeight || 480;
    const cellW = 384, cellH = Math.round(cellW * (vh / vw));
    const canvas = document.createElement('canvas');
    canvas.width = cellW * 3;
    canvas.height = cellH * 3;
    const ctx = canvas.getContext('2d');
    const spots = [0.05, 0.16, 0.28, 0.4, 0.52, 0.64, 0.76, 0.88, 0.96];
    for (let i = 0; i < spots.length; i++) {
      vid.currentTime = Math.min(dur - 0.05, dur * spots[i]);
      await new Promise((res) => {
        const done = () => { vid.removeEventListener('seeked', done); res(); };
        vid.addEventListener('seeked', done);
        setTimeout(done, 1200);
      });
      const x = (i % 3) * cellW, y = Math.floor(i / 3) * cellH;
      ctx.drawImage(vid, x, y, cellW, cellH);
    }
    return canvas.toDataURL('image/jpeg', 0.8).split(',')[1];
  } finally {
    URL.revokeObjectURL(url);
  }
}

function pickPhoto(camera = false) {
  const input = h('input', { type: 'file', accept: 'image/*', capture: camera ? 'environment' : null });
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    if (!file) return;
    try {
      const bmp = await createImageBitmap(file);
      const scale = Math.min(1, 1024 / Math.max(bmp.width, bmp.height));
      const canvas = h('canvas', { width: Math.round(bmp.width * scale), height: Math.round(bmp.height * scale) });
      canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
      store.pendingImage = canvas.toDataURL('image/jpeg', 0.82).split(',')[1];
      render();
    } catch { toast('Non riesco a leggere questa immagine.'); }
  });
  input.click();
}

// ------------------------------------------------------------------ riquadri scelti da Jarvis

/** Contenuto di un riquadro: [titolo, valore grande, riga piccola]. */
function widgetData(w) {
  const s = store.state, t = s.today, b = s.balance;
  const kg = (v) => (v >= 0 ? '-' : '+') + Math.abs(v).toFixed(1) + ' kg';
  switch (w.type) {
    case 'deficit_cumulativo': return b ? ['Deficit accumulato', fmt(b.cumulativeDeficitVsMaintenance) + ' kcal', `≈ ${kg(b.estimatedWeightLossKg)} dal ${dateLabel(b.startDate)}`] : ['Deficit accumulato', '—', 'completa il profilo'];
    case 'calorie_oggi': return ['Calorie oggi', `${fmt(t.eaten)} / ${fmt(t.target)}`, t.remaining >= 0 ? `restano ${fmt(t.remaining)} kcal` : `oltre di ${fmt(-t.remaining)} kcal`];
    case 'macro_oggi': return ['Macro oggi', `P${t.protein} C${t.carbs} G${t.fat}`, `proteine obiettivo ${t.proteinTarget} g`];
    case 'passi_oggi': return ['Passi oggi', fmt(t.steps), t.burned ? `${fmt(t.burned)} kcal di attività` : 'nessuna attività'];
    case 'peso': {
      const ws = [...(s.diary.weights || [])].sort((a, c) => (a.date < c.date ? -1 : 1));
      const last = ws[ws.length - 1];
      return ['Peso', last ? last.kg + ' kg' : '—', last && ws.length > 1 ? `${kg(ws[0].kg - last.kg)} dal ${dateLabel(ws[0].date)}` : 'nessuna pesata'];
    }
    case 'deficit_medio': return b ? ['Deficit medio', fmt(b.avgDeficitPerDay) + ' kcal/g', `media netta ${fmt(b.avgNetKcalPerDay)} kcal`] : ['Deficit medio', '—', ''];
    case 'promemoria': { const r = s.reminders.find(x => !x.place) || s.reminders[0]; return ['Promemoria', r ? r.text : 'nessuno', r ? (r.place ? reminderWhen(r) : r.due.replace('T', ' ')) : '']; }
    case 'compiti': { const run = s.jobs.filter(j => j.status !== 'done' && j.status !== 'failed'); return ['Compiti', run.length ? String(run.length) : 'nessuno', run[0]?.title || '']; }
    case 'nota': return [w.title || 'Nota', '', w.text];
    default: return null;
  }
}
function fmtClock(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h2 = Math.floor(s / 3600), m2 = Math.floor((s % 3600) / 60), s2 = s % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h2 > 0 ? `${h2}:${pad(m2)}:${pad(s2)}` : `${pad(m2)}:${pad(s2)}`;
}

// Ticker locale da 1 secondo per aggiornare in diretta timer, cronometri e schede vive senza ridisegnare la pagina.
if (!window.__jarvisLiveTick) {
  window.__jarvisLiveTick = setInterval(() => {
    const now = Date.now();
    for (const el of document.querySelectorAll('[data-countdown]')) {
      const rem = Number(el.getAttribute('data-countdown')) - now;
      el.textContent = rem > 0 ? fmtClock(rem) : '00:00';
      if (rem <= 0 && !el.dataset.done) {
        el.dataset.done = '1';
        setTimeout(() => { if (store.token && !store.sending) refresh().then(render).catch(() => {}); }, 1500);
      }
    }
    for (const el of document.querySelectorAll('[data-stopwatch]')) {
      const start = Number(el.getAttribute('data-stopwatch'));
      el.textContent = fmtClock(Math.max(0, now - start));
    }
  }, 1000);
}

/** Sessione di cucina: la ricetta resta a schermo con dosi e passaggi, uno alla volta, finché la chiudi. */
function renderCooking() {
  const c = store.state?.cooking;
  if (!c) return null;
  const have = new Set(c.have || []);
  const steps = c.steps || [];
  const info = [c.servings ? `${c.servings} ${c.servings === 1 ? 'porzione' : 'porzioni'}` : '', c.kcal ? `${c.kcal} kcal${c.kcalServing ? ` (${c.kcalServing} a porzione)` : ''}` : '', c.minutes ? `${c.minutes} min` : ''].filter(Boolean).join(' · ');
  const n1 = (v) => (v == null ? '' : String(Math.round(v * 10) / 10).replace('.', ','));
  const dose = (it) => it.qty || (it.grams ? `${it.grams} g` : '');
  const kcalOf = (it) => (it.kcal == null ? '? kcal' : `${it.est ? '~' : ''}${it.kcal} kcal`);
  return h('div', { class: 'card cooking', role: 'region', 'aria-label': 'Sessione di cucina' },
    h('div', {}, h('h2', { style: 'margin:0' }, '🍳 ' + c.title), info ? h('span', { class: 'muted small' }, info) : null),
    h('div', { class: 'row', style: 'gap:8px;justify-content:flex-end' },
      c.saved ? h('span', { class: 'tag ok' }, 'Salvata') : h('button', { class: 'btn primary', onclick: guard(() => act({ type: 'recipe_save' })) }, 'Salva ricetta'),
      h('button', { class: 'btn ghost', 'aria-label': 'Chiudi la sessione di cucina', onclick: guard(() => act({ type: 'recipe_close' })) }, 'Chiudi')),
    (c.ingredients || []).length ? h('div', { class: 'cook-ing' },
      h('b', { class: 'small' }, 'Ingredienti'),
      (c.ingredients || []).map((it, i) => h('label', { class: 'check small', style: 'cursor:pointer' },
        h('input', { type: 'checkbox', checked: have.has(i), onchange: guard(() => act({ type: 'recipe_toggle', index: i })) }),
        h('span', { class: 'grow', style: have.has(i) ? 'text-decoration:line-through;color:var(--muted)' : '' }, it.name, dose(it) ? h('b', { class: 'num' }, ' ' + dose(it)) : null),
        h('span', { class: 'num muted', style: 'margin-left:auto;white-space:nowrap' + (it.kcal == null ? ';color:var(--warn,#f5a524)' : ''), title: it.est ? 'Stima dalla tabella dei cibi comuni' : '' },
          kcalOf(it) + (it.protein != null ? ` · P ${n1(it.protein)} g` : ''))))) : null,
    c.kcal ? h('div', { class: 'small', style: 'display:flex;flex-wrap:wrap;gap:4px 12px;border-top:1px solid rgba(255,255,255,.08);padding-top:6px' },
      h('b', {}, `Totale ${c.kcal} kcal`),
      c.protein != null ? h('span', { class: 'num' }, `Proteine ${n1(c.protein)} g · Carboidrati ${n1(c.carbs)} g · Grassi ${n1(c.fat)} g`) : null,
      (c.missing || []).length ? h('span', { style: 'color:var(--warn,#f5a524)' }, `Senza calorie: ${c.missing.join(', ')}`) : null,
      (c.ingredients || []).some(it => it.est) ? h('span', { class: 'muted' }, '~ = stima dai valori medi') : null) : null,
    steps.length ? h('div', { class: 'cook-steps' },
      h('b', { class: 'small' }, `Passaggi · ${c.step + 1} di ${steps.length}`),
      h('ol', { style: 'margin:4px 0;padding-left:22px;display:flex;flex-direction:column;gap:6px' }, steps.map((st, i) => h('li', {
        style: i === c.step ? 'font-weight:600;color:var(--text);background:rgba(57,255,20,.08);border-radius:6px;padding:4px 6px' : (i < c.step ? 'color:var(--muted);text-decoration:line-through;padding:0 6px' : 'color:var(--muted);padding:0 6px'),
        onclick: guard(() => act({ type: 'recipe_step', op: 'goto', index: i })),
      }, st))),
      h('div', { class: 'row', style: 'gap:8px' },
        h('button', { class: 'btn', disabled: c.step <= 0, onclick: guard(() => act({ type: 'recipe_step', op: 'prev' })) }, 'Indietro'),
        h('button', { class: 'btn primary grow', disabled: c.step >= steps.length - 1, onclick: guard(() => act({ type: 'recipe_step', op: 'next' })) }, 'Passo successivo')),
      h('span', { class: 'muted small' }, 'A voce: "avanti", "indietro", "ripeti".')) : null);
}

async function schedaPost(payload, msg = '') {
  const res = await api('/api/schede', { method: 'POST', body: payload });
  if (res && res.schede && store.state) store.state.schede = res.schede;
  if (msg) toast(msg);
  render();
  return res;
}

/** Finestra della scheda attiva (statica, ciclica o allenamento con storico carichi e progressioni). */
function renderActiveScheda() {
  const a = store.state?.schede?.active;
  if (!a) return null;
  const isWorkout = a.kind === 'allenamento';
  store.schedaHistOpen = store.schedaHistOpen || {};
  return h('div', { class: 'card scheda-active', role: 'region', 'aria-label': 'Scheda attiva ' + a.cardName },
    h('div', { class: 'row', style: 'justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap' },
      h('div', {},
        h('h2', { style: 'margin:0' }, (isWorkout ? '🏋️ ' : '📑 ') + a.cardName),
        h('span', { class: 'muted small' }, a.topicName + (a.cyclic ? ' · Sequenza ciclica' : ' · Scheda statica'))),
      h('div', { class: 'row', style: 'gap:6px' },
        h('button', { class: 'btn primary', onclick: guard(() => schedaPost({ type: 'scheda_complete', topic: a.topicName, card: a.cardName }, a.cyclic ? 'Scheda completata: passata alla prossima!' : 'Scheda completata!')) }, a.cyclic ? 'Completa → prossima' : 'Completa'),
        h('button', { class: 'btn ghost', onclick: guard(() => schedaPost({ type: 'scheda_close' })) }, 'Chiudi'))),
    h('div', { class: 'list', style: 'margin-top:8px;display:flex;flex-direction:column;gap:8px' },
      (a.items || []).length ? (a.items || []).map((it, idx) => {
        const current = idx === a.itemIndex && !it.done;
        const hist = Array.isArray(it.history) ? it.history : [];
        const histOpen = !!store.schedaHistOpen[it.id];
        const srTxt = it.sets && it.reps ? `${it.sets}×${it.reps}` : (it.reps || (it.sets ? `${it.sets} serie` : ''));
        const wTxt = it.weightKg != null ? `${String(it.weightKg).replace('.', ',')} kg` : '';
        let wInput = null, srInput = null;
        return h('div', {
          class: 'item',
          style: `flex-direction:column;align-items:stretch;gap:6px;padding:8px;border-radius:8px;border:1px solid ${current ? 'rgba(57,255,20,.45)' : 'rgba(255,255,255,.08)'};background:${current ? 'rgba(57,255,20,.06)' : 'rgba(255,255,255,.02)'}`,
        },
          h('div', { class: 'row', style: 'align-items:center;gap:8px' },
            h('input', { type: 'checkbox', checked: !!it.done, onchange: guard(() => schedaPost({ type: 'scheda_toggle', topicId: a.topicId, cardId: a.cardId, itemId: it.id })) }),
            h('div', { class: 'grow' },
              h('div', { style: it.done ? 'text-decoration:line-through;color:var(--muted)' : 'font-weight:600' }, it.name),
              h('div', { class: 'muted small' }, [srTxt, wTxt ? `Ultimo carico: ${wTxt}` : '', it.note].filter(Boolean).join(' · ') || 'Nessun dettaglio')),
            hist.length ? h('button', {
              class: 'btn ghost small',
              title: 'Storico carichi e progressioni',
              onclick: () => { store.schedaHistOpen[it.id] = !store.schedaHistOpen[it.id]; render(); },
            }, `📈 ${hist.length}`) : null),
          isWorkout ? h('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap;align-items:center' },
            (wInput = h('input', { type: 'text', inputmode: 'decimal', placeholder: 'kg', value: it.weightKg != null ? String(it.weightKg) : '', style: 'width:74px;padding:4px 6px' })),
            (srInput = h('input', { type: 'text', placeholder: 'es. 4x8', value: it.sets && it.reps ? `${it.sets}x${it.reps}` : (it.reps || ''), style: 'width:84px;padding:4px 6px' })),
            h('button', {
              class: 'btn small',
              onclick: guard(() => {
                const rawSr = (srInput.value || '').trim();
                const m = /^(\d+)\s*[x*×]\s*(.+)$/i.exec(rawSr);
                return schedaPost({
                  type: 'scheda_log',
                  topic: a.topicName,
                  card: a.cardName,
                  exercise: it.name,
                  weightKg: wInput.value.trim() || undefined,
                  sets: m ? Number(m[1]) : it.sets,
                  reps: m ? m[2].trim() : (rawSr || it.reps),
                  done: true,
                }, `Segnato ${it.name}`);
              }),
            }, 'Salva serie')) : null,
          histOpen && hist.length ? h('div', { class: 'small', style: 'border-top:1px solid rgba(255,255,255,.08);padding-top:6px;display:flex;flex-direction:column;gap:3px' },
            h('b', { class: 'muted' }, 'Progressione recente:'),
            hist.slice(-6).reverse().map((e, k, arr) => {
              const prev = arr[k + 1];
              const delta = (prev && prev.weightKg != null && e.weightKg != null && e.weightKg !== prev.weightKg)
                ? Math.round((e.weightKg - prev.weightKg) * 100) / 100 : null;
              return h('div', { class: 'row', style: 'justify-content:space-between;gap:8px' },
                h('span', { class: 'muted' }, e.date),
                h('span', { class: 'num' },
                  (e.weightKg != null ? `${String(e.weightKg).replace('.', ',')} kg` : '—'),
                  e.sets && e.reps ? ` · ${e.sets}×${e.reps}` : '',
                  delta != null ? h('span', { style: `margin-left:6px;color:${delta > 0 ? '#39ff14' : '#f5a524'}` }, `${delta > 0 ? '+' : ''}${String(delta).replace('.', ',')} kg`) : null));
            })) : null);
      }) : h('p', { class: 'muted small' }, 'Scheda vuota.')),
    h('div', { class: 'muted small', style: 'margin-top:8px' },
      isWorkout
        ? 'A voce: "quanto devo caricare?", "ho fatto 62,5 kg 4x8", "scheda completata".'
        : 'A voce: "cambia X nella scheda Y", "scheda completata".'));
}

/** Vista completa delle Schede salvate (statiche e sequenze cicliche A/B/C). */
function viewSchede() {
  const sc = store.state?.schede || { topics: [], active: null };
  const topics = sc.topics || [];
  let inTopic = null, inCard = null, inCyclic = null, inItems = null;
  return [
    renderActiveScheda(),
    topics.length ? h('div', { class: 'card' },
      h('h2', {}, '📑 Schede e Sequenze salvate'),
      h('div', { class: 'list', style: 'display:flex;flex-direction:column;gap:12px' },
        topics.map(t => h('div', { style: 'border:1px solid rgba(255,255,255,.1);border-radius:10px;padding:10px;display:flex;flex-direction:column;gap:8px' },
          h('div', { class: 'row', style: 'justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap' },
            h('div', {},
              h('b', {}, t.name),
              h('div', { class: 'muted small' },
                t.cyclic
                  ? `Ciclica · Prossima: ${t.nextCardName || '—'}${t.lastDoneAt ? ` · Ultima: ${t.lastDoneAt}` : ''}`
                  : 'Schede statiche')),
            h('div', { class: 'row', style: 'gap:6px' },
              t.cyclic && t.nextCardName ? h('button', { class: 'btn primary small', onclick: guard(() => schedaPost({ type: 'scheda_open', topic: t.name })) }, `Apri prossima (${t.nextCardName})`) : null,
              h('button', { class: 'btn ghost danger small', title: 'Elimina argomento ' + t.name, onclick: guard(() => schedaPost({ type: 'scheda_delete', topic: t.name }, `Argomento ${t.name} eliminato`)) }, 'Elimina'))),
          h('div', { class: 'list', style: 'display:flex;flex-direction:column;gap:6px' },
            (t.cards || []).map(c => {
              const isNext = t.cyclic && t.nextCardId === c.id;
              return h('div', { class: 'item', style: isNext ? 'border-left:3px solid #39ff14;padding-left:8px' : '' },
                h('div', { class: 'grow' },
                  h('div', {}, c.name, isNext ? h('span', { class: 'tag ok', style: 'margin-left:6px' }, 'Prossima') : null),
                  h('div', { class: 'muted small' }, `${(c.items || []).length} voci` + ((c.items || []).length ? ' · ' + c.items.slice(0, 3).map(x => x.name).join(', ') + (c.items.length > 3 ? '…' : '') : ''))),
                h('button', { class: 'btn small', onclick: guard(() => schedaPost({ type: 'scheda_open', topic: t.name, card: c.name })) }, 'Apri'),
                t.cyclic && !isNext ? h('button', { class: 'btn ghost small', onclick: guard(() => schedaPost({ type: 'scheda_set_next', topic: t.name, card: c.name }, `Prossima impostata: ${c.name}`)) }, 'Imposta prossima') : null,
                h('button', { class: 'btn icon ghost danger', 'aria-label': 'Elimina scheda ' + c.name, onclick: guard(() => schedaPost({ type: 'scheda_delete', topic: t.name, card: c.name })) }, icon(ICONS.trash)));
            })))))) : h('div', { class: 'card' },
      h('h2', {}, '📑 Nessuna scheda salvata'),
      h('p', { class: 'muted' }, 'Salva qui le tue liste fisse o le sequenze cicliche (es. Allenamento A / B / C): Kestra le riapre sempre uguali senza rigenerarle e ricorda il turno e i carichi.')),
    h('div', { class: 'card' },
      h('h2', {}, 'Nuova scheda'),
      h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap;margin-bottom:8px' },
        (inTopic = h('input', { type: 'text', placeholder: 'Argomento (es. Allenamento)', class: 'grow' })),
        (inCard = h('input', { type: 'text', placeholder: 'Nome scheda (es. Scheda A)', class: 'grow' }))),
      h('label', { class: 'check small', style: 'margin-bottom:8px;cursor:pointer' },
        (inCyclic = h('input', { type: 'checkbox', checked: true })),
        h('span', {}, 'Sequenza ciclica (A → B → C → A)')),
      (inItems = h('textarea', { rows: 5, placeholder: 'Una voce per riga, es:\nPanca piana 4x8 60kg\nSpinte manubri 3x10 22kg\nDip 3x12', style: 'width:100%;margin-bottom:8px' })),
      h('button', {
        class: 'btn primary',
        onclick: guard(() => {
          const topic = inTopic.value.trim();
          const card = inCard.value.trim();
          const items = inItems.value.split(/\n+/).map(x => x.trim()).filter(Boolean);
          if (!topic || !card || !items.length) { toast('Compila argomento, nome scheda e almeno una voce.'); return; }
          return schedaPost({ type: 'scheda_save', topic, card, cyclic: inCyclic.checked, items, open: true }, `Scheda "${card}" salvata!`);
        }),
      }, 'Salva scheda')),
  ].filter(Boolean);
}

/** Ricette salvate: si riaprono come sessione di cucina. */
function viewRecipesCard() {
  const list = store.state?.recipes || [];
  if (!list.length) return null;
  return h('div', { class: 'card' }, h('h2', {}, 'Ricette salvate'),
    h('div', { class: 'list' }, list.map(r => h('div', { class: 'item' },
      h('div', { class: 'grow' }, h('div', {}, r.title), h('div', { class: 'muted small' }, [r.kcal ? `${r.kcal} kcal` : '', r.minutes ? `${r.minutes} min` : ''].filter(Boolean).join(' · '))),
      h('button', { class: 'btn', onclick: guard(() => act({ type: 'recipe_open', id: r.id })) }, 'Cucina'),
      h('button', { class: 'btn icon ghost danger', 'aria-label': 'Elimina ricetta ' + r.title, onclick: guard(() => act({ type: 'recipe_delete', id: r.id })) }, icon(ICONS.trash))))));
}

/** Renderer modulare per tutte le attività vive (timer, cronometri, contatori, barre, checklist, dispositivi). */
function renderLiveCards(compact = false) {
  const cards = store.state?.liveCards || [];
  if (!cards.length) return null;
  const now = Date.now();
  return h('div', { class: 'live-cards' + (compact ? ' compact' : '') }, cards.map(c => {
    let body = null;
    if (c.kind === 'countdown' && c.targetMs) {
      body = h('b', { class: 'num live-big', 'data-countdown': String(c.targetMs) }, fmtClock(c.targetMs - now));
    } else if (c.kind === 'stopwatch' && c.startMs) {
      body = h('b', { class: 'num live-big', 'data-stopwatch': String(c.startMs) }, fmtClock(now - c.startMs));
    } else if (c.kind === 'progress') {
      const pct = c.max ? Math.min(100, Math.max(0, Math.round((Number(c.value || 0) / c.max) * 100))) : 0;
      body = h('div', { style: 'display:flex;flex-direction:column;gap:4px' },
        h('div', { class: 'row' }, h('b', { class: 'num' }, `${c.value ?? 0}${c.unit ? ' ' + c.unit : ''}`), c.max ? h('span', { class: 'muted small grow', style: 'text-align:right' }, `/ ${c.max}`) : null),
        h('div', { class: 'bar' }, h('i', { style: `width:${pct}%` })));
    } else if (c.kind === 'counter') {
      body = h('div', { class: 'row', style: 'gap:6px' },
        h('button', { class: 'btn', style: 'min-height:30px;padding:2px 10px', onclick: guard(() => act({ type: 'live_card', op: 'bump', id: c.id, delta: -1 })) }, '−'),
        h('b', { class: 'num live-big grow', style: 'text-align:center' }, `${c.value ?? 0}${c.unit ? ' ' + c.unit : ''}`),
        h('button', { class: 'btn primary', style: 'min-height:30px;padding:2px 10px', onclick: guard(() => act({ type: 'live_card', op: 'bump', id: c.id, delta: 1 })) }, '+'));
    } else if (c.kind === 'checklist' && Array.isArray(c.items)) {
      body = h('div', { style: 'display:flex;flex-direction:column;gap:4px' }, c.items.map((it, idx) =>
        h('label', { class: 'check small', style: 'cursor:pointer' },
          h('input', { type: 'checkbox', checked: !!it.done, onchange: guard(() => act({ type: 'live_card', op: 'toggle', id: c.id, index: idx })) }),
          h('span', { style: it.done ? 'text-decoration:line-through;color:var(--muted)' : '' }, it.label))));
    } else {
      body = h('b', { class: 'num live-big' }, `${c.value ?? '—'}${c.unit ? ' ' + c.unit : ''}`);
    }
    return h('div', { class: 'live-card' },
      h('div', { class: 'row', style: 'gap:6px' },
        h('span', { class: 'wt grow clip' }, c.title),
        c.badge ? h('span', { class: 'tag ok' }, c.badge) : null,
        !c.system ? h('button', { class: 'wx', style: 'position:static;width:20px;height:20px', 'aria-label': 'Chiudi ' + c.title, onclick: guard(() => act({ type: 'live_card', op: 'remove', id: c.id })) }, '×') : null),
      body,
      c.subtitle ? h('span', { class: 'muted small clip' }, c.subtitle) : null);
  }));
}

function widgets(place) {
  const list = (store.state?.layout?.[place] || []).map(w => [w, widgetData(w)]).filter(([, d]) => d);
  if (!list.length) return null;
  return h('div', { class: 'widgets ' + place }, list.map(([w, [title, value, line]]) => h('div', { class: 'widget' },
    h('span', { class: 'wt' }, title),
    value ? h('b', { class: 'num' }, value) : null,
    line ? h('span', { class: 'muted small' }, line) : null,
    h('button', { class: 'wx', 'aria-label': 'Togli ' + title, onclick: guard(() => act({ type: 'ui_unpin', widget: w.type === 'nota' ? w.id : w.type, where: place })) }, '×'))));
}

/** Modifiche all'app preparate da Jarvis: si guardano in anteprima e si approvano o scartano. */
function codeBanner() {
  const items = store.state?.code || [];
  if (!items.length) return null;
  // Mentre Jarvis lavora, ricontrolla ogni 10 secondi finché l'anteprima è pronta.
  if (items.some(c => c.status === 'working' || c.status === 'testing') && !store.codePoll) {
    store.codePoll = setTimeout(async () => { store.codePoll = 0; try { await refresh(); render(); } catch { /* riprova al prossimo giro */ } }, 10000);
  }
  const op = (id, what) => guard(async () => {
    store.state = (await api('POST', `/code/${id}/${what}`)).state;
    render();
    toast(what === 'approve' ? 'Approvata: sarà online tra un paio di minuti.' : 'Modifica scartata.');
  });
  // Modifiche al server: niente anteprima visiva, si vedono i file cambiati e l'esito dei test.
  const server = (c) => c.area === 'server';
  return h('div', { class: 'codebar' }, items.map(c => c.status === 'working'
    ? h('div', { class: 'banner' }, h('b', {}, 'Sto preparando la modifica'), h('p', { class: 'muted small' }, c.request))
    : c.status === 'testing'
      ? h('div', { class: 'banner' }, h('b', {}, 'Sto provando la modifica con i test'), h('p', { class: 'small' }, c.summary || c.request),
        h('p', { class: 'muted small' }, `Cambia: ${(c.files || []).join(', ')}${c.attempts ? ` · ${c.attempts} correzioni dopo i test` : ''}`),
        h('div', { class: 'row wrap' }, h('button', { class: 'btn ghost danger', onclick: op(c.id, 'discard') }, 'Scarta')))
    : h('div', { class: 'banner' }, h('b', {}, server(c) ? 'Modifica pronta: test superati' : 'Modifica pronta'), h('p', { class: 'small' }, c.summary || c.request),
      server(c) ? h('p', { class: 'muted small' }, `Cambia come lavora Kestra: ${(c.files || []).join(', ')}`) : null,
      h('div', { class: 'row wrap' },
        server(c)
          ? h('button', { class: 'btn', onclick: () => window.open(`https://github.com/${store.state?.repo || 'AlexxCast/Jarvis-Cast'}/pull/${c.pr}/files`, '_blank') }, 'Vedi le modifiche')
          : h('button', { class: 'btn primary', onclick: () => { location.href = `/preview/${c.id}/`; } }, 'Anteprima'),
        h('button', { class: 'btn', onclick: op(c.id, 'approve') }, 'Approva'),
        h('button', { class: 'btn ghost danger', onclick: op(c.id, 'discard') }, 'Scarta')))));
}

/** Crea una finestra olografica HUD trascinabile, riducibile a pillola e chiudibile liberamente. */
function createHudWindow({ id, title, badge, badgeKind = 'ok', wing = 'left', body, subtitle, onClose, video = false }) {
  // Una finestra spostata vive sopra tutta la pagina (position: fixed, coordinate dello schermo): si può portare
  // ovunque, anche fuori dalla colonna e sopra la sfera, ma la sua barra resta sempre dentro lo schermo.
  const pos = store.hudPos[id] || {};
  const isMin = !!store.hudMin[id];
  // Ingrandita (Alessio, 24/11/2026: "se voglio ingrandire una di queste finestre devo poterlo fare, anche sul
  // telefono"): occupa tutto lo schermo dell'app. 'video' = schermo intero solo col video.
  const max = isMin ? null : store.hudMax[id] || null;
  const hasMoved = !!pos.fixed;
  const place = (x, y, w) => {
    const vw = window.innerWidth, vh = window.innerHeight;
    return [Math.round(Math.max(60 - w, Math.min(vw - 60, x))), Math.round(Math.max(0, Math.min(vh - 40, y)))];
  };
  if (hasMoved) [pos.x, pos.y] = place(pos.x, pos.y, pos.w || 300);

  const win = h('section', {
    class: `hud-win hud-${wing}` + (isMin ? ' minimized' : '') + (hasMoved && !max ? ' floating' : '')
      + (max ? ' maximized' + (max === 'video' ? ' video-only' : '') : '') + (!isMin && !max && pos.h ? ' sized' : ''),
    'data-hud-id': id,
    style: max ? '' : hasMoved ? `position:fixed;left:${pos.x}px;top:${pos.y}px;${isMin ? '' : `width:${pos.w}px;${pos.h ? `height:${pos.h}px;` : ''}`}z-index:${pos.z || 20}` : '',
    onpointerdown: () => {
      store.hudZ = (store.hudZ || 20) + 1;
      if (store.hudPos[id]) store.hudPos[id].z = store.hudZ;
      win.style.zIndex = String(store.hudZ);
    },
  });

  const bar = h('header', {
    class: 'hud-win-bar',
    title: 'Trascina per spostare la finestra · Doppio tocco per ridurre',
    ondblclick: (e) => {
      if (e.target.closest('button')) return;
      store.hudMin[id] = !store.hudMin[id];
      render();
    },
    onpointerdown: (e) => {
      if (e.target.closest('button') || max) return;
      e.preventDefault();
      bar.setPointerCapture?.(e.pointerId);
      const startX = e.clientX, startY = e.clientY;
      const r = win.getBoundingClientRect();
      const z = store.hudPos[id]?.z || (store.hudZ = (store.hudZ || 20) + 1);
      const base = { x: r.left, y: r.top, w: store.hudPos[id]?.w || Math.round(r.width), h: store.hudPos[id]?.h };
      win.classList.add('dragging', 'floating');
      Object.assign(win.style, { position: 'fixed', left: base.x + 'px', top: base.y + 'px', zIndex: String(z), transform: 'none' });
      if (!isMin) win.style.width = base.w + 'px';
      const onMove = (ev) => {
        const [nx, ny] = place(base.x + (ev.clientX - startX), base.y + (ev.clientY - startY), base.w);
        store.hudPos[id] = { fixed: true, x: nx, y: ny, w: base.w, h: base.h, z };
        win.style.left = nx + 'px'; win.style.top = ny + 'px';
      };
      const onUp = (ev) => {
        bar.releasePointerCapture?.(ev.pointerId);
        win.classList.remove('dragging');
        bar.removeEventListener('pointermove', onMove);
        bar.removeEventListener('pointerup', onUp);
        bar.removeEventListener('pointercancel', onUp);
      };
      bar.addEventListener('pointermove', onMove);
      bar.addEventListener('pointerup', onUp);
      bar.addEventListener('pointercancel', onUp);
    },
  },
  h('span', { class: 'hud-dot' }),
  h('span', { class: 'hud-win-title grow clip' }, title),
  badge ? h('span', { class: `tag ${badgeKind}` }, badge) : null,
  video && !isMin ? h('button', {
    type: 'button', class: 'hud-ctl', title: max === 'video' ? 'Esci da schermo intero' : 'Video a schermo intero',
    onclick: (e) => { e.stopPropagation(); toggleMax(id, max === 'video' ? null : 'video'); },
  }, max === 'video' ? '🗗' : '⛶') : null,
  !isMin ? h('button', {
    type: 'button', class: 'hud-ctl', title: max ? 'Rimpicciolisci' : 'Ingrandisci finestra',
    onclick: (e) => { e.stopPropagation(); toggleMax(id, max ? null : 'win'); },
  }, max ? '❐' : '⤢') : null,
  hasMoved && !max ? h('button', {
    type: 'button', class: 'hud-ctl', title: 'Riporta in posizione',
    onclick: (e) => { e.stopPropagation(); delete store.hudPos[id]; render(); },
  }, '⌖') : null,
  h('button', {
    type: 'button', class: 'hud-ctl', title: isMin ? 'Espandi finestra' : 'Riduci finestra',
    'aria-label': isMin ? 'Espandi ' + title : 'Riduci ' + title,
    onclick: (e) => { e.stopPropagation(); store.hudMin[id] = !store.hudMin[id]; render(); },
  }, isMin ? '+' : '−'),
  onClose ? h('button', {
    type: 'button', class: 'hud-ctl close', title: 'Chiudi finestra',
    'aria-label': 'Chiudi ' + title,
    onclick: (e) => { e.stopPropagation(); onClose(); },
  }, '×') : null);

  win.append(bar);
  if (!isMin) {
    win.append(h('div', { class: 'hud-win-body' }, body, subtitle ? h('div', { class: 'muted small clip', style: 'margin-top:4px' }, subtitle) : null));
    if (!max) win.append(resizeHandle(win, id));
  }
  return win;
}

/** Ingrandisce una finestra HUD a tutto lo schermo dell'app (e, per il video, anche a schermo intero vero se si può). */
function toggleMax(id, mode) {
  if (mode) store.hudMax[id] = mode; else delete store.hudMax[id];
  try {
    if (mode === 'video' && !native && document.fullscreenEnabled && !document.fullscreenElement) document.documentElement.requestFullscreen?.();
    else if (!mode && document.fullscreenElement) document.exitFullscreen?.();
  } catch { /* lo schermo intero vero è un di più: la finestra resta comunque ingrandita */ }
  render();
}

/** Angolo in basso a destra: trascinandolo (mouse o dito) la finestra si allarga o si stringe. */
function resizeHandle(win, id) {
  const grip = h('div', { class: 'hud-resize', title: 'Trascina per ridimensionare', 'aria-hidden': 'true' });
  grip.addEventListener('pointerdown', (e) => {
    e.preventDefault(); e.stopPropagation();
    grip.setPointerCapture?.(e.pointerId);
    const r = win.getBoundingClientRect(), sx = e.clientX, sy = e.clientY;
    const z = store.hudPos[id]?.z || (store.hudZ = (store.hudZ || 20) + 1);
    win.classList.add('dragging', 'floating', 'sized');
    Object.assign(win.style, { position: 'fixed', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px', zIndex: String(z) });
    const onMove = (ev) => {
      const w = Math.round(Math.max(220, Math.min(innerWidth - r.left - 4, r.width + ev.clientX - sx)));
      const hh = Math.round(Math.max(140, Math.min(innerHeight - r.top - 4, r.height + ev.clientY - sy)));
      win.style.width = w + 'px'; win.style.height = hh + 'px';
      store.hudPos[id] = { fixed: true, x: Math.round(r.left), y: Math.round(r.top), w, h: hh, z };
    };
    const onUp = (ev) => {
      grip.releasePointerCapture?.(ev.pointerId);
      win.classList.remove('dragging');
      grip.removeEventListener('pointermove', onMove);
      grip.removeEventListener('pointerup', onUp);
      grip.removeEventListener('pointercancel', onUp);
    };
    grip.addEventListener('pointermove', onMove);
    grip.addEventListener('pointerup', onUp);
    grip.addEventListener('pointercancel', onUp);
  });
  return grip;
}

/** Costruisce il corpo di una singola scheda viva dentro una finestra HUD. */
function buildLiveCardBody(c, now = Date.now()) {
  if (c.kind === 'countdown' && c.targetMs) {
    return h('b', { class: 'num live-big', 'data-countdown': String(c.targetMs) }, fmtClock(c.targetMs - now));
  }
  if (c.kind === 'stopwatch' && c.startMs) {
    return h('b', { class: 'num live-big', 'data-stopwatch': String(c.startMs) }, fmtClock(now - c.startMs));
  }
  if (c.kind === 'progress') {
    const pct = c.max ? Math.min(100, Math.max(0, Math.round((Number(c.value || 0) / c.max) * 100))) : 0;
    return h('div', { style: 'display:flex;flex-direction:column;gap:4px' },
      h('div', { class: 'row' }, h('b', { class: 'num' }, `${c.value ?? 0}${c.unit ? ' ' + c.unit : ''}`), c.max ? h('span', { class: 'muted small grow', style: 'text-align:right' }, `/ ${c.max}`) : null),
      h('div', { class: 'bar' }, h('i', { style: `width:${pct}%` })));
  }
  if (c.kind === 'counter') {
    return h('div', { class: 'row', style: 'gap:6px' },
      h('button', { class: 'btn', style: 'min-height:30px;padding:2px 10px', onclick: guard(() => act({ type: 'live_card', op: 'bump', id: c.id, delta: -1 })) }, '−'),
      h('b', { class: 'num live-big grow', style: 'text-align:center' }, `${c.value ?? 0}${c.unit ? ' ' + c.unit : ''}`),
      h('button', { class: 'btn primary', style: 'min-height:30px;padding:2px 10px', onclick: guard(() => act({ type: 'live_card', op: 'bump', id: c.id, delta: 1 })) }, '+'));
  }
  if (c.kind === 'checklist' && Array.isArray(c.items)) {
    const doneCnt = c.items.filter(it => it.done).length;
    const pct = c.items.length ? Math.round((doneCnt / c.items.length) * 100) : 0;
    return h('div', { style: 'display:flex;flex-direction:column;gap:5px' },
      c.items.length > 1 ? h('div', { class: 'bar', style: 'height:5px;margin-bottom:2px' }, h('i', { style: `width:${pct}%` })) : null,
      c.items.map((it, idx) =>
        h('label', { class: 'check small hud-check', style: 'cursor:pointer' },
          h('input', { type: 'checkbox', checked: !!it.done, onchange: guard(() => act({ type: 'live_card', op: 'toggle', id: c.id, index: idx })) }),
          h('span', { style: it.done ? 'text-decoration:line-through;color:var(--muted)' : '' }, it.label))));
  }
  return h('b', { class: 'num live-big' }, `${c.value ?? '—'}${c.unit ? ' ' + c.unit : ''}`);
}

/** Finestra HUD flottante per il Diario Alimentare e i Pasti di oggi. */
function renderHudDietWindow() {
  const s = store.state;
  if (!s?.today) return null;
  const t = s.today, d = s.diary || { meals: [] };
  const pct = Math.min(100, Math.round((t.eaten / Math.max(t.target || 1, 1)) * 100));
  const meals = (d.meals || []).filter(m => m.date === t.date);
  const kcalOf = (m) => Math.round((m.items || []).reduce((x, i) => x + (Number(i.kcal) || 0), 0));
  const body = h('div', { style: 'display:flex;flex-direction:column;gap:6px' },
    h('div', { class: 'row' },
      h('b', { class: 'num', style: 'font-size:1.05rem;color:var(--primary)' }, `${fmt(t.eaten)} / ${fmt(t.target)} kcal`),
      h('span', { class: 'muted small grow', style: 'text-align:right' }, t.remaining >= 0 ? `-${fmt(t.remaining)} kcal` : `+${fmt(-t.remaining)} oltre`)),
    h('div', { class: 'bar' + (t.remaining < 0 ? ' over' : ''), style: 'height:6px' }, h('i', { style: `width:${pct}%` })),
    h('div', { class: 'row small muted num', style: 'justify-content:space-between' },
      h('span', {}, `P ${t.protein}/${t.proteinTarget}g`),
      h('span', {}, `C ${t.carbs}g`),
      h('span', {}, `G ${t.fat}g`)),
    meals.length ? h('div', { class: 'hud-list' }, meals.map(m =>
      h('div', { class: 'hud-item' },
        h('div', { class: 'grow', style: 'min-width:0' },
          h('div', { class: 'row' }, h('b', { class: 'small' }, m.meal || 'Pasto'), h('span', { class: 'num small', style: 'margin-left:auto;color:var(--primary)' }, `${kcalOf(m)} kcal`)),
          h('div', { class: 'muted small clip' }, (m.items || []).map(i => `${i.name}${i.grams ? ` ${i.grams}g` : ''}`).join(', '))),
        h('button', { type: 'button', class: 'hud-ctl close', title: 'Elimina pasto', onclick: guard(() => act({ type: 'delete_meal', id: m.id })) }, '×'))))
      : h('div', { class: 'muted small' }, 'Nessun pasto registrato oggi.'),
    h('div', { class: 'row', style: 'justify-content:flex-end;margin-top:2px' },
      h('button', { type: 'button', class: 'btn ghost', style: 'min-height:26px;padding:2px 8px;font-size:.76rem', onclick: () => go('oggi') }, 'Apri Diario completo →')));
  return createHudWindow({
    id: 'hud-diet',
    title: '🍽️ Dieta & Pasti Oggi',
    badge: `${fmt(t.eaten)} kcal`,
    badgeKind: t.remaining < 0 ? 'warn' : 'ok',
    wing: 'left',
    body,
    onClose: () => { store.hudOpen.diet = false; render(); },
  });
}

/** Finestra HUD flottante per Allenamento, Calorie Bruciate e Passi di oggi. */
function renderHudSportWindow() {
  const s = store.state;
  if (!s?.today) return null;
  const t = s.today, d = s.diary || { activities: [] };
  const acts = (d.activities || []).filter(a => a.date === t.date);
  const body = h('div', { style: 'display:flex;flex-direction:column;gap:6px' },
    h('div', { class: 'row small num', style: 'justify-content:space-between' },
      h('b', { style: 'color:var(--primary)' }, `🔥 ${fmt(t.burned || 0)} kcal bruciate`),
      h('span', { class: 'muted' }, `👟 ${fmt(t.steps || 0)} passi`)),
    acts.length ? h('div', { class: 'hud-list' }, acts.map(a =>
      h('div', { class: 'hud-item' },
        h('div', { class: 'grow', style: 'min-width:0' },
          h('div', { class: 'row' },
            h('b', { class: 'small clip' }, a.type || 'Allenamento'),
            h('span', { class: 'num small', style: 'margin-left:auto;color:var(--primary)' }, `${a.kcal_burned || 0} kcal`)),
          h('div', { class: 'muted small clip' }, [a.duration_min ? `${a.duration_min} min` : '', a.notes || ''].filter(Boolean).join(' · '))),
        h('button', { type: 'button', class: 'hud-ctl close', title: 'Elimina attività', onclick: guard(() => act({ type: 'delete_activity', id: a.id })) }, '×'))))
      : h('div', { class: 'muted small' }, 'Nessun allenamento registrato oggi.'),
    h('div', { class: 'row', style: 'justify-content:flex-end;margin-top:2px' },
      h('button', { type: 'button', class: 'btn ghost', style: 'min-height:26px;padding:2px 8px;font-size:.76rem', onclick: () => send('Dimmi la scheda di oggi e aprimi la finestra con tutti gli esercizi') }, 'Chiedi Scheda'),
      h('button', { type: 'button', class: 'btn ghost', style: 'min-height:26px;padding:2px 8px;font-size:.76rem', onclick: () => go('oggi') }, 'Diario →')));
  return createHudWindow({
    id: 'hud-sport',
    title: '🏋️ Allenamento & Calorie',
    badge: `${fmt(t.burned || 0)} kcal`,
    wing: 'right',
    body,
    onClose: () => { store.hudOpen.sport = false; render(); },
  });
}

/** Finestre HUD flottanti con il Player Video dentro Kestra (zero navigazione, più video insieme). */
function renderHudVideoWindows() {
  const s = store.state;
  // Aperto dal dock senza video: una finestra con l'ultimo video (o vuota, per cercare).
  if (!store.videos.length) store.videos.push({ key: String(++store.videoSeq), v: s?.latestVideo || null });
  return store.videos.map((w, i) => renderHudVideoWindow(w, i));
}

function renderHudVideoWindow(w, i) {
  const v = w.v;
  const qInput = h('input', {
    placeholder: 'Cerca video o musica in Kestra…',
    value: v?.query && !/^https?:/.test(v.query) ? v.query : '',
    style: 'min-height:32px;padding:4px 10px;font-size:.82rem',
    onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); doSearch(); } },
  });
  if (!v?.videoId && v?.open) setTimeout(() => qInput.isConnected && qInput.focus(), 50);
  const doSearch = guard(async () => {
    const q = qInput.value.trim();
    if (!q) return;
    toast(`Cerco video "${q}"…`);
    const res = await api('POST', '/video/search', { query: q, clientId: store.clientId });
    w.v = res.video;
    store.hudOpen.video = true;
    render();
  });
  const embedSrc = v?.embedUrl || (v?.videoId ? `https://www.youtube-nocookie.com/embed/${v.videoId}?autoplay=1&playsinline=1&rel=0` : '');
  const body = h('div', { style: 'display:flex;flex-direction:column;gap:8px' },
    h('div', { class: 'row', style: 'gap:6px' },
      qInput,
      h('button', { type: 'button', class: 'btn primary', style: 'min-height:32px;padding:4px 12px;font-size:.82rem', onclick: doSearch }, '▶'),
      h('button', {
        type: 'button', class: 'btn', title: 'Apri un altro player accanto', style: 'min-height:32px;padding:4px 10px;font-size:.82rem',
        onclick: () => { addVideo({ open: true }); render(); },
      }, '＋')),
    // Il player vero sta in uno strato fisso sopra la pagina (syncVideoFrames): così non riparte a ogni aggiornamento.
    embedSrc ? h('div', { class: 'hud-video-wrap' + (v?.vertical ? ' vertical' : ''), 'data-vkey': w.key, 'data-src': embedSrc, title: v?.title || 'Player Video Kestra' })
      : h('div', { class: 'muted small' }, v?.notFound ? `Nessun video trovato per "${v.query || ''}".${v.why ? ' Dettagli: ' + v.why : ' Prova con altre parole.'}` : 'Scrivi qui sopra cosa vuoi vedere, o di\' "Kestra, fammi vedere un video di…".'),
    v?.videoId ? h('div', { class: 'muted small clip' }, `${v.related ? 'Video collegato · ' : ''}${v.title || v.query}${v.channel ? ' · ' + v.channel : ''}`) : null,
    // Risultati della ricerca dentro Kestra: si sceglie qui, senza aprire YouTube o altri siti.
    (v?.results || []).length > 1 ? h('div', { class: 'hud-video-results' },
      ...v.results.map(r => h('button', {
        type: 'button', class: 'hud-video-result' + (r.videoId === v.videoId ? ' on' : ''),
        onclick: () => { w.v = { ...r, query: v.query, results: v.results, related: v.related }; render(); },
      },
      r.thumb || !String(r.videoId).includes(':') ? h('img', { src: r.thumb || `https://i.ytimg.com/vi/${r.videoId}/mqdefault.jpg`, alt: '', loading: 'lazy' }) : h('span', { class: 'hud-video-noimg' }, '▶'),
      h('span', { class: 'hud-video-rtext' }, h('b', {}, r.title || v.query), r.channel ? h('small', {}, r.channel) : null)))) : null);

  return createHudWindow({
    id: 'hud-video-' + w.key,
    title: store.videos.length > 1 ? `🎬 Player Video ${i + 1}` : '🎬 Player Video Kestra',
    badge: v?.videoId ? 'In Riproduzione' : 'Video',
    wing: 'left',
    video: !!embedSrc,
    body,
    onClose: () => {
      store.videos = store.videos.filter(x => x !== w);
      if (!store.videos.length) store.hudOpen.video = false;
      render();
    },
  });
}

/**
 * I player video vivono in uno strato fisso fuori dalla pagina: la pagina si ridisegna spesso
 * (replaceChildren) e un iframe ricreato farebbe ripartire il video da capo. Qui ogni player resta
 * lo stesso e si sposta sopra il suo riquadro; si toglie solo quando chiudi la sua finestra.
 */
const videoFrames = new Map();
let videoFramesLoop = 0;
function syncVideoFrames() {
  let layer = document.getElementById('video-layer');
  if (!layer) { layer = document.createElement('div'); layer.id = 'video-layer'; document.body.append(layer); }
  const open = new Set(store.hudOpen.video ? store.videos.map(w => w.key) : []);
  for (const ph of document.querySelectorAll('.hud-video-wrap[data-vkey]')) {
    const key = ph.dataset.vkey, src = ph.dataset.src;
    let f = videoFrames.get(key);
    if (!f || f.src !== src) {
      f?.iframe.remove();
      const iframe = document.createElement('iframe');
      iframe.className = 'hud-video-frame';
      iframe.src = src;
      iframe.title = ph.title || 'Player Video Kestra';
      iframe.allow = 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share';
      iframe.allowFullscreen = true;
      layer.append(iframe);
      f = { iframe, src };
      videoFrames.set(key, f);
    }
    f.ph = ph;
    // I contenitori che tagliano (colonne che scorrono): il player non deve uscire sopra la barra della chat.
    f.clips = [];
    for (let el = ph.parentElement; el && el !== document.body; el = el.parentElement) {
      const cs = getComputedStyle(el);
      if (cs.overflowY !== 'visible' || cs.overflowX !== 'visible') f.clips.push(el);
    }
  }
  for (const [key, f] of videoFrames) if (!open.has(key)) { f.iframe.remove(); videoFrames.delete(key); }
  placeVideoFrames(true);
  if (videoFrames.size && !videoFramesLoop) {
    let n = 0;
    const tick = () => {
      if (!videoFrames.size) { videoFramesLoop = 0; return; }
      placeVideoFrames(++n % 15 === 0);
      videoFramesLoop = requestAnimationFrame(tick);
    };
    videoFramesLoop = requestAnimationFrame(tick);
  }
}
function placeVideoFrames(checkCover) {
  for (const f of videoFrames.values()) {
    const ph = f.ph, st = f.iframe.style;
    const win = ph?.closest('.hud-win');
    const r = ph?.isConnected ? ph.getBoundingClientRect() : null;
    if (!r || !r.width || !r.height || win?.classList.contains('minimized')) { st.display = 'none'; continue; }
    let top = 0, left = 0, bottom = innerHeight, right = innerWidth;
    // Una finestra spostata o ingrandita sta sopra tutto (position: fixed): la colonna da cui viene non la taglia più.
    // Prima il video spariva quando si spostava la finestra fuori dalla colonna (Alessio, 24/11/2026).
    const free = win && /\b(floating|maximized)\b/.test(win.className);
    for (const el of free ? [] : f.clips || []) {
      const c = el.getBoundingClientRect();
      top = Math.max(top, c.top); left = Math.max(left, c.left); bottom = Math.min(bottom, c.bottom); right = Math.min(right, c.right);
    }
    const vt = Math.max(top, r.top), vb = Math.min(bottom, r.bottom), vl = Math.max(left, r.left), vr = Math.min(right, r.right);
    if (vb - vt < 20 || vr - vl < 20) { st.display = 'none'; continue; }
    // Coperto da altro (chat aperta, un'altra finestra davanti): il player non deve stare sopra.
    if (checkCover) {
      const hit = document.elementsFromPoint((vl + vr) / 2, (vt + vb) / 2).find(el => !el.closest('#video-layer'));
      f.covered = !!hit && !(win ? win.contains(hit) : ph.contains(hit));
    }
    if (f.covered) { st.display = 'none'; continue; }
    st.display = 'block';
    st.left = r.left + 'px'; st.top = r.top + 'px'; st.width = r.width + 'px'; st.height = r.height + 'px';
    st.clipPath = `inset(${vt - r.top}px ${r.right - vr}px ${r.bottom - vb}px ${vl - r.left}px)`;
  }
}

/**
 * Finestra HUD dinamica di Analisi a 360° (Profilo, Dieta, Sport, Progressi) + Ponte Diretto Claude:
 * invia il dossier a Claude e trasforma la risposta di Claude direttamente in grafica + voce (zero altri modelli per riformulare).
 */
function renderHudAnalysisWindow() {
  const s = store.state;
  const cr = s?.credits;
  const a = store.localAnalysis || (s?.latestAnalysis?.clientId === store.clientId ? s.latestAnalysis : null) || s?.latestAnalysis || null;
  const refreshAnalysis = guard(async () => {
    toast('Analizzo profilo, dieta e allenamenti…');
    const res = await api('POST', '/analysis/profile', { clientId: store.clientId });
    store.state = res.state;
    store.localAnalysis = res.analysis;
    if (res.visual) { store.localVisual = res.visual; store.hudOpen.visual = true; }
    store.hudOpen.analysis = true;
    render();
    speakBilingual(res.reply);
  });
  const srcSelect = h('select', { style: 'min-height:30px;padding:3px 8px;font-size:.78rem;width:auto' },
    h('option', { value: 'claude' }, '🧠 Claude'),
    h('option', { value: 'antigravity' }, '🚀 Antigravity'));
  const claudeInput = h('textarea', {
    rows: 3,
    placeholder: 'Incolla qui la risposta di Claude o Antigravity: Kestra la leggerà a voce così com\'è (0 crediti LLM) e la trasformerà subito in grafica e checklist…',
    style: 'font-size:.8rem;min-height:68px',
  });
  const ingestExternal = guard(async () => {
    const txt = claudeInput.value.trim();
    if (!txt) return toast('Incolla prima la risposta di Claude o Antigravity.');
    const source = srcSelect.value || 'claude';
    const title = source === 'antigravity' ? 'Analisi di Antigravity' : 'Analisi di Claude';
    const res = await api('POST', '/ai/ingest', { text: txt, source, title, clientId: store.clientId });
    store.state = res.state;
    store.localAnalysis = res.analysis;
    if (res.visual) { store.localVisual = res.visual; store.hudOpen.visual = true; }
    store.messages.push({ role: 'assistant', text: res.reply, model: `${source}-bridge`, visual: res.visual || null });
    claudeInput.value = '';
    render();
    speakBilingual(res.reply);
    toast(`${title} trasformata in grafica e letta a voce (0 crediti)!`);
  });
  const ensurePrompt = async () => {
    let promptTxt = a?.claudePrompt || '';
    if (!promptTxt) {
      const res = await api('POST', '/analysis/profile', { clientId: store.clientId });
      store.state = res.state;
      store.localAnalysis = res.analysis;
      promptTxt = res.analysis?.claudePrompt || '';
    }
    return promptTxt;
  };
  const sendToClaude = async () => {
    const promptTxt = await ensurePrompt();
    try { await navigator.clipboard.writeText(promptTxt); toast('Dossier copiato negli appunti per Claude!'); } catch { toast('Dossier pronto per Claude.'); }
    if (native) {
      if (nativeCall('openApp', 'Claude') !== true) nativeCall('openUrl', 'https://claude.ai/new');
    } else {
      window.open('https://claude.ai/new', '_blank', 'noopener');
    }
    render();
  };
  const sendToAntigravity = async () => {
    const promptTxt = await ensurePrompt();
    try { await navigator.clipboard.writeText(promptTxt); } catch {}
    const res = await api('POST', '/antigravity/send', { project: 'Jarvis-Cast', prompt: promptTxt, clientId: store.clientId });
    toast(res.pcOnline
      ? 'Dossier inviato ad Antigravity sul PC e copiato negli appunti!'
      : 'Dossier copiato negli appunti (PC offline: verrà eseguito su Antigravity appena online).');
    render();
  };

  const body = h('div', { style: 'display:flex;flex-direction:column;gap:8px' },
    cr ? h('div', { class: 'hud-item small', style: 'justify-content:space-between' },
      h('span', { class: 'muted' }, `⚡ Modelli gratis: ${cr.healthy}/${cr.total} (${cr.remainingPct}% libero)`),
      h('span', { class: 'tag ' + (cr.recommendExternal ? 'warn' : 'ok') }, cr.recommendExternal ? 'Usa Claude / Antigravity' : 'Crediti OK')) : null,
    h('div', { class: 'row wrap', style: 'gap:6px' },
      h('button', { type: 'button', class: 'btn primary', style: 'min-height:30px;padding:4px 10px;font-size:.78rem', onclick: refreshAnalysis }, '🔄 Analizza 360°'),
      h('button', { type: 'button', class: 'btn', style: 'min-height:30px;padding:4px 10px;font-size:.78rem', onclick: guard(sendToClaude) }, '🧠 Manda a Claude'),
      h('button', { type: 'button', class: 'btn', style: 'min-height:30px;padding:4px 10px;font-size:.78rem', onclick: guard(sendToAntigravity) }, '🚀 Manda ad Antigravity')),
    a ? h('div', { style: 'display:flex;flex-direction:column;gap:6px' },
      (a.metrics || []).length ? h('div', { class: 'hud-metrics-grid' }, a.metrics.map(m =>
        h('div', { class: 'hud-metric-box' },
          h('span', { class: 'muted small' }, m.label),
          h('b', { class: 'num', style: 'color:var(--accent);font-size:.92rem' }, m.value),
          m.sub ? h('span', { class: 'muted', style: 'font-size:.72rem' }, m.sub) : null))) : null,
      (a.notes || []).length ? h('div', { class: 'hud-list' }, a.notes.map(n =>
        h('div', { class: 'hud-item small' }, h('span', { style: 'color:var(--accent)' }, '▸'), h('span', { class: 'grow item-desc' }, n)))) : null)
      : h('div', { class: 'muted small' }, 'Premi "Analizza 360°" o chiedi a voce "Kestra, analizza il mio profilo".'),
    h('details', { style: 'border-top:1px solid rgba(168,85,247,.2);padding-top:6px' },
      h('summary', { class: 'small', style: 'color:var(--accent);font-weight:600' }, '📥 Ricevi da Claude / Antigravity → Grafica + Voce (0 crediti)'),
      h('div', { style: 'display:flex;flex-direction:column;gap:6px;margin-top:6px' },
        h('div', { class: 'row', style: 'gap:6px' }, h('span', { class: 'muted small' }, 'Fonte:'), srcSelect),
        claudeInput,
        h('button', { type: 'button', class: 'btn primary', style: 'min-height:32px;padding:4px 10px;font-size:.8rem', onclick: ingestExternal }, '⚡ Trasforma in Grafica e Leggi a Voce'))));

  return createHudWindow({
    id: 'hud-analysis',
    title: a?.title || '📈 Analisi 360° • Claude & Antigravity',
    badge: a?.source === 'antigravity' ? 'Antigravity' : (a?.source === 'claude' ? 'Claude' : '360°'),
    wing: 'right',
    body,
    onClose: () => { store.hudOpen.analysis = false; render(); },
  });
}

/** Finestra FUI Topologia & Ispettore Rami della Sfera 3D: cliccando un ramo fa zoom sulla sfera in tempo reale. */
function renderHudTopoWindow() {
  const list = (store.graph || []).filter(b => (b.children || []).length || b.kind !== 'core');
  const focusedId = orb.focused;
  const focused = focusedId ? list.find(b => b.id === focusedId) : null;
  const totalLeaves = list.reduce((n, b) => n + (b.children?.length || 0), 0);
  const lvl = focused ? (Number.isFinite(focused.level) ? focused.level.toFixed(2) : '0.60') : '0.00';

  const body = h('div', { style: 'display:flex;flex-direction:column;gap:8px' },
    h('div', { class: 'fui-brackets fui-insp' },
      h('div', { class: 'row small', style: 'justify-content:space-between;border-bottom:1px solid rgba(57,255,20,.18);padding-bottom:4px;margin-bottom:4px' },
        h('b', { class: 'num', style: 'color:var(--accent);letter-spacing:.06em' }, focused ? focused.label.toUpperCase() : 'KESTRA // CORE'),
        h('span', { class: 'tag ' + (focused?.auto ? 'warn' : 'ok') }, focused ? (focused.auto ? 'AUTO' : 'ATTIVO') : 'PARENT')),
      h('div', { class: 'fui-kv' }, h('span', { class: 'muted' }, 'GUSCIO'), h('span', { class: 'num' }, lvl)),
      h('div', { class: 'fui-kv' }, h('span', { class: 'muted' }, 'NODI'), h('span', { class: 'num' }, focused ? `${focused.children?.length || 0} FOGLIE` : `${list.length} RAMI · ${totalLeaves} FOGLIE`)),
      h('div', { class: 'fui-kv' }, h('span', { class: 'muted' }, 'PISTA'), h('span', { class: 'num' }, focused ? 'PCB 3D' : 'RADIALE'))),
    list.length ? h('div', { class: 'fui-topo-list' },
      list.map(b => {
        const isFoc = b.id === focusedId;
        const isAuto = !!(b.auto || b.kind === 'flow');
        const cnt = b.children?.length || 0;
        return h('button', {
          type: 'button',
          class: 'fui-topo-row' + (isFoc ? ' active' : ''),
          onclick: () => {
            const next = isFoc ? null : b.id;
            orb.focus(next);
            if (next) orb.highlight([next]);
            syncCompact();
            render();
          },
        },
        h('span', { class: 'clip' }, `${isAuto ? '◎' : '◉'} ${String(b.label || b.id).toUpperCase()}`),
        h('span', { class: 'num fui-topo-meta' + (isAuto ? ' auto' : '') }, isAuto ? `AUTO · ${cnt}` : String(cnt)));
      })) : h('div', { class: 'muted small' }, 'Nessun ramo caricato.'),
    h('div', { class: 'fui-dormant-bar' },
      h('span', {}, `◌ SYNC.D1: ${store.offline ? 'CACHE' : 'OK'}`),
      h('span', {}, '◌ HEARTBEAT: 90s')),
    focused ? h('button', {
      type: 'button',
      class: 'btn',
      style: 'min-height:28px;padding:3px 10px;font-size:.74rem;font-family:var(--mono);letter-spacing:.08em',
      onclick: () => { orb.focus(null); syncCompact(); render(); },
    }, '[ VISTA INTERA ]') : null);

  return createHudWindow({
    id: 'hud-topo',
    title: '🕸️ Topologia & Rami Sfera',
    badge: focused ? 'ZOOM' : `${list.length} rami`,
    wing: 'right',
    body,
    onClose: () => { store.hudOpen.topo = false; render(); },
  });
}

// Scorciatoia da tastiera su PC: Esc pulisce o ripristina le finestre HUD.
if (!window.__kestraHudKeys) {
  window.__kestraHudKeys = true;
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && store.tab === 'chat' && !store.chatOpen && document.activeElement?.tagName !== 'TEXTAREA' && document.activeElement?.tagName !== 'INPUT') {
      store.hudSwept = !store.hudSwept;
      render();
    }
  });
}

/** Palcoscenico HUD dinamico intorno alla sfera 3D di Kestra: finestre flottanti, dock rapido e gesto "Pulisci HUD". */
function renderHudStage(lastReply, caption, composer = null) {
  const s = store.state;
  const t = s?.today;
  const now = Date.now();
  const allLive = s?.liveCards || [];
  const userLive = allLive.filter(c => !c.system);
  const sysLive = allLive.filter(c => c.system);
  const activeProj = (s?.jobs || []).find(j => j.status === 'planning' || j.status === 'running');
  const nextRem = (s?.reminders || [])[0];
  const nextTimed = (s?.timedActions || [])[0];
  const nextItem = nextTimed
    ? { title: nextTimed.command, when: new Date(nextTimed.dueMs).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' }) }
    : (nextRem && (!nextRem.dueMs || (nextRem.dueMs - now) < 36 * 3600_000) ? { title: nextRem.text, when: reminderWhen(nextRem) } : null);
  const pinnedWidgets = (s?.layout?.jarvis || []).map(w => [w, widgetData(w)]).filter(([, d]) => d);

  const leftWins = [];
  const rightWins = [];

  if (!store.hudSwept) {
    // 1. Finestra Dieta (se aperta dal dock o appena aggiornata)
    if (store.hudOpen.diet) {
      const w = renderHudDietWindow();
      if (w) leftWins.push(w);
    }
    // 2. Finestra Sport (se aperta dal dock o appena aggiornata)
    if (store.hudOpen.sport) {
      const w = renderHudSportWindow();
      if (w) rightWins.push(w);
    }
    // 3. Schede Vive dell'utente (checklist esercizi Scheda A/B/C, timer, cronometri, contatori)
    userLive.forEach((c, idx) => {
      const wing = idx % 2 === 0 ? 'left' : 'right';
      const w = createHudWindow({
        id: `live-${c.id}`,
        title: c.title,
        badge: c.badge || (c.kind === 'checklist' && Array.isArray(c.items) ? `${c.items.filter(i => i.done).length}/${c.items.length}` : ''),
        wing,
        body: buildLiveCardBody(c, now),
        subtitle: c.subtitle,
        onClose: () => guard(() => act({ type: 'live_card', op: 'remove', id: c.id }))(),
      });
      (wing === 'left' ? leftWins : rightWins).push(w);
    });
    // 4. Sessione di Cucina attiva
    if (s?.cooking) {
      const cookEl = renderCooking();
      if (cookEl) {
        leftWins.push(createHudWindow({
          id: 'hud-cooking',
          title: `🍳 ${s.cooking.title}`,
          badge: s.cooking.kcal ? `${s.cooking.kcal} kcal` : 'Cucina',
          wing: 'left',
          body: cookEl,
          onClose: () => guard(() => act({ type: 'recipe_close' }))(),
        }));
      }
    }
    // 4a. Finestra Scheda attiva (statica / ciclica / allenamento con storico carichi)
    if (s?.schede?.active) {
      const scEl = renderActiveScheda();
      if (scEl) {
        leftWins.push(createHudWindow({
          id: 'hud-scheda-active',
          title: `${s.schede.active.kind === 'allenamento' ? '🏋️' : '📑'} ${s.schede.active.cardName}`,
          badge: s.schede.active.topicName,
          wing: 'left',
          body: scEl,
          onClose: () => guard(() => schedaPost({ type: 'scheda_close' }))(),
        }));
      }
    }
    // 4b. Finestra Player Video in-app (aperta sul dispositivo corrente o dal dock)
    if (store.hudOpen.video) {
      leftWins.push(...renderHudVideoWindows());
    }
    // 4c. Finestra Dinamica di Analisi 360° & Ponte Claude (aperta sul dispositivo corrente o dal dock)
    if (store.hudOpen.analysis) {
      rightWins.push(renderHudAnalysisWindow());
    }
    // 4d. Finestra FUI Topologia & Ispettore Rami della Sfera 3D
    if (store.hudOpen.topo) {
      rightWins.push(renderHudTopoWindow());
    }
    // 5. Grafica / Visual in sovraimpressione (isolata sul dispositivo esatto in cui è stata fatta la richiesta)
    const activeVisualOwner = store.localVisual ? { visual: store.localVisual } : lastReply;
    const visNode = activeVisualOwner?.visual && store.hudOpen.visual ? visualOf(activeVisualOwner) : null;
    if (visNode) {
      rightWins.push(createHudWindow({
        id: 'hud-visual',
        title: activeVisualOwner.visual.title || '📊 Analisi in Sovraimpressione',
        badge: 'Live',
        wing: 'right',
        body: visNode,
        onClose: () => { store.hudOpen.visual = false; render(); },
      }));
    }
    // 6. Compito in background o promemoria imminente
    if (activeProj) {
      rightWins.push(createHudWindow({
        id: `job-${activeProj.id}`,
        title: `⚙️ ${activeProj.title}`,
        badge: `${activeProj.stats?.pct || 0}%`,
        badgeKind: 'warn',
        wing: 'right',
        body: h('div', { style: 'cursor:pointer', onclick: () => go('attivita') },
          h('div', { class: 'bar' }, h('i', { style: `width:${activeProj.stats?.pct || 8}%` })),
          h('span', { class: 'muted small' }, `${activeProj.stats?.done || 0}/${activeProj.stats?.total || '?'} nodi completati · tocca per aprire`)),
      }));
    } else if (nextItem) {
      rightWins.push(createHudWindow({
        id: 'hud-upcoming',
        title: `⏰ ${nextItem.title}`,
        badge: nextItem.when,
        wing: 'right',
        body: h('span', { class: 'muted small', style: 'cursor:pointer', onclick: () => go('attivita') }, 'Tocca per gestire promemoria e timer'),
      }));
    }
    // 7. Dispositivi online (PC Ghideon, ecc.) se abilitati dal dock
    if (store.hudOpen.devices && sysLive.length) {
      sysLive.forEach((c) => {
        rightWins.push(createHudWindow({
          id: `sys-${c.id}`,
          title: `🖥️ ${c.title}`,
          badge: c.badge || 'Online',
          wing: 'right',
          body: buildLiveCardBody(c, now),
          subtitle: c.subtitle,
          onClose: () => { store.hudOpen.devices = false; render(); },
        }));
      });
    }
    // 8. Riquadri fissati dall'utente (widgets 'jarvis') convertiti in finestrella HUD compatta
    if (pinnedWidgets.length) {
      leftWins.push(createHudWindow({
        id: 'hud-widgets',
        title: '📌 Metriche Fissate',
        badge: String(pinnedWidgets.length),
        wing: 'left',
        body: h('div', { class: 'hud-list' }, pinnedWidgets.map(([w, [wTitle, val, line]]) =>
          h('div', { class: 'hud-item' },
            h('div', { class: 'grow' }, h('span', { class: 'muted small' }, wTitle), val ? h('b', { class: 'num', style: 'display:block' }, val) : null, line ? h('span', { class: 'muted small' }, line) : null),
            h('button', { type: 'button', class: 'hud-ctl close', onclick: guard(() => act({ type: 'ui_unpin', widget: w.type === 'nota' ? w.id : w.type, where: 'jarvis' })) }, '×')))),
      }));
    }
  }

  const totalOpenWins = leftWins.length + rightWins.length;
  const hasAnyRestorable = userLive.length > 0 || !!s?.cooking || !!(store.localVisual || lastReply?.visual) || store.hudOpen.diet || store.hudOpen.sport || store.hudOpen.video || store.hudOpen.analysis || store.hudOpen.topo || store.hudOpen.devices || pinnedWidgets.length > 0;

  // Dock rapido olografico sopra la sfera: pillole interattive per aprire/chiudere finestre al volo o spazzare via tutto.
  const dock = t ? h('div', { class: 'hud-dock', role: 'toolbar', 'aria-label': 'Controlli rapidi HUD' },
    mobileOS.dockButton(h),
    sleepButton(),
    h('button', {
      type: 'button',
      class: 'hud-pill kos-dup' + (store.hudOpen.diet && !store.hudSwept ? ' active' : ''),
      title: 'Apri/chiudi finestra Dieta e Pasti di oggi',
      onclick: () => { store.hudSwept = false; store.hudOpen.diet = !store.hudOpen.diet; delete store.hudMin['hud-diet']; render(); },
    }, `🍽️ ${fmt(t.eaten)}/${fmt(t.target)} kcal`),
    h('button', {
      type: 'button',
      class: 'hud-pill kos-dup' + (store.hudOpen.sport && !store.hudSwept ? ' active' : ''),
      title: 'Apri/chiudi finestra Allenamento e Calorie bruciate',
      onclick: () => { store.hudSwept = false; store.hudOpen.sport = !store.hudOpen.sport; delete store.hudMin['hud-sport']; render(); },
    }, `🏋️ ${fmt(t.burned || 0)} kcal · ${fmt(t.steps || 0)} passi`),
    h('button', {
      type: 'button',
      class: 'hud-pill' + (store.hudOpen.video && !store.hudSwept ? ' active' : ''),
      title: 'Apri/chiudi Player Video dentro Kestra',
      onclick: () => { store.hudSwept = false; store.hudOpen.video = !store.hudOpen.video; for (const w of store.videos) delete store.hudMin['hud-video-' + w.key]; render(); },
    }, '🎬 Video'),
    h('button', {
      type: 'button',
      class: 'hud-pill' + (store.hudOpen.analysis && !store.hudSwept ? ' active' : ''),
      title: 'Apri/chiudi Finestra Analisi 360° & Ponte Claude',
      onclick: () => { store.hudSwept = false; store.hudOpen.analysis = !store.hudOpen.analysis; delete store.hudMin['hud-analysis']; render(); },
    }, '📈 Analisi'),
    h('button', {
      type: 'button',
      class: 'hud-pill kos-dup' + (store.hudOpen.topo && !store.hudSwept ? ' active' : ''),
      title: 'Apri/chiudi Topologia & Rami della Sfera 3D',
      onclick: () => { store.hudSwept = false; store.hudOpen.topo = !store.hudOpen.topo; delete store.hudMin['hud-topo']; render(); },
    }, '🕸️ Rami'),
    sysLive.length ? h('button', {
      type: 'button',
      class: 'hud-pill' + (store.hudOpen.devices && !store.hudSwept ? ' active' : ''),
      title: 'Mostra/nascondi stato PC e dispositivi',
      onclick: () => { store.hudSwept = false; store.hudOpen.devices = !store.hudOpen.devices; render(); },
    }, `🖥️ ${sysLive[0].title.split(' ')[0]}`) : null,
    (store.localVisual || lastReply?.visual) ? h('button', {
      type: 'button',
      class: 'hud-pill' + (store.hudOpen.visual && !store.hudSwept ? ' active' : ''),
      title: 'Mostra/nascondi grafica in sovraimpressione',
      onclick: () => { store.hudSwept = false; store.hudOpen.visual = !store.hudOpen.visual; delete store.hudMin['hud-visual']; render(); },
    }, '📊 Grafica') : null,
    !native ? h('button', {
      type: 'button',
      class: 'hud-pill' + (store.webSpeak ? ' active' : ''),
      title: store.webSpeak ? 'Voce web attiva: clicca per silenziare' : 'Voce web spenta: clicca per attivare',
      onclick: () => {
        store.webSpeak = !store.webSpeak;
        try { localStorage.setItem('kestra_web_speak', store.webSpeak ? '1' : '0'); } catch {}
        if (!store.webSpeak && window.speechSynthesis) try { window.speechSynthesis.cancel(); } catch {}
        render();
      },
    }, store.webSpeak ? '🔊 Voce' : '🔇 Muto') : null,
    !native && document.fullscreenEnabled ? h('button', {
      type: 'button',
      class: 'hud-pill',
      title: 'Schermo intero HUD su PC',
      onclick: () => { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen?.(); },
    }, '⛶') : null,
    (totalOpenWins > 0 || (store.hudSwept && hasAnyRestorable)) ? h('button', {
      type: 'button',
      class: 'hud-pill sweep' + (store.hudSwept ? ' active' : ''),
      title: store.hudSwept ? 'Ripristina le finestre HUD sullo schermo (Esc)' : 'Spazza via tutte le finestre per lasciare solo la sfera 3D (oppure premi Esc o fai doppio tocco sullo sfondo)',
      onclick: () => {
        store.hudSwept = !store.hudSwept;
        if (!store.hudSwept) store.hudPos = {};
        render();
      },
    }, store.hudSwept ? '✦ Mostra HUD' : '✦ Pulisci HUD') : null,
  ) : null;

  // Kestra OS Mobile come Home di Android (Alessio, 26/11/2026): cervello in alto con le informazioni agli angoli,
  // riga per scrivere, poi la griglia delle app; le schede chieste ("fammi vedere…") entrano nella griglia e le app si spostano.
  if (composer && mobileOS.homeMode()) {
    const toggle = (k, id) => () => { store.hudSwept = false; store.hudOpen[k] = !store.hudOpen[k]; delete store.hudMin[id]; render(); };
    const nextDue = nextTimed ? nextTimed.dueMs : nextRem?.dueMs;
    // Alessio 28/11: "aggiungi alle OS l'avatar olografico" → in alto c'è Kestra (il busto), come nell'app; il
    // pulsante ◎ SFERA la scambia con la sfera dei ricordi (stessa scelta di Impostazioni, kestra_volto).
    const brain = h('div', { class: 'kos-brain2 face-' + store.face }, h('div', { class: 'hud-core fui-core-frame' },
      h('button', { class: 'face-switch', title: 'Cambia volto di Kestra', 'aria-label': store.face === 'sfera' ? 'Mostra Kestra' : 'Mostra la sfera dei ricordi',
        onclick: (e) => { e.stopPropagation(); setFace(store.face === 'sfera' ? 'busto' : 'sfera'); } }, store.face === 'sfera' ? '◇ KESTRA' : '◎ SFERA'),
      faceEl()));
    return mobileOS.home(h, {
      brain, caption, composer, banner: codeBanner(),
      // Il prossimo impegno ha già il suo cerchio: niente finestra doppia.
      widgets: store.hudSwept ? [] : [...leftWins, ...rightWins].filter(w => w?.dataset?.hudId !== 'hud-upcoming'),
      dash: {
        t: t || {}, days: s?.days || [], listening: !!nativeJson('getConfig')?.listening,
        nextItem: nextItem ? { ...nextItem, inMs: nextDue ? nextDue - now : null } : null,
        onCal: toggle('diet', 'hud-diet'), onAct: toggle('sport', 'hud-sport'),
        onNext: () => { store.tab = 'oggi'; render(); }, onWeek: toggle('analysis', 'hud-analysis'),
      },
    });
  }

  return h('div', {
    class: 'hud-stage' + (totalOpenWins > 0 ? ' has-wins' : ''),
    ondblclick: (e) => {
      // Doppio tocco sullo sfondo libero intorno alla sfera: spazza via o richiama tutte le finestre HUD.
      if (e.target.closest('.hud-win, .hud-dock, .caption, button, input, label, a')) return;
      if (totalOpenWins > 0 || store.hudSwept) {
        store.hudSwept = !store.hudSwept;
        render();
      }
    },
  },
  dock || (mobileOS.supported ? h('div', { class: 'hud-dock', role: 'toolbar', 'aria-label': 'Kestra OS' }, mobileOS.dockButton(h)) : null),
  codeBanner(),
  h('div', { class: 'hud-workspace' },
    leftWins.length ? h('div', { class: 'hud-wing left' }, leftWins) : null,
    h('div', { class: 'hud-core fui-core-frame' },
      h('div', { class: 'fui-corner-bar top', 'aria-hidden': 'true' },
        h('span', {}, `SYS // ${store.offline ? 'CACHE' : 'ONLINE'}`),
        h('span', {}, `CH:${store.deviceKind.toUpperCase()}`)),
      h('button', { class: 'face-switch', title: 'Cambia volto di Kestra', 'aria-label': store.face === 'sfera' ? 'Mostra Kestra' : 'Mostra la sfera dei ricordi',
        onclick: () => setFace(store.face === 'sfera' ? 'busto' : 'sfera') }, store.face === 'sfera' ? '◇ KESTRA' : '◎ SFERA'),
      faceEl(),
      caption),
    rightWins.length ? h('div', { class: 'hud-wing right' }, rightWins) : null));
}

function viewChat() {
  syncCompact();
  // La conversazione completa si apre solo se richiesta; altrimenti sotto la sfera c'è solo l'ultima risposta.
  const lastReply = [...store.messages].reverse().find(m => m.role === 'assistant');
  const lastUser = [...store.messages].reverse().find(m => m.role === 'user');
  const caption = store.sending
    ? h('div', { class: 'caption pending' }, lastUser ? h('span', { class: 'you' }, lastUser.text) : null, 'Sto pensando…')
    : h('div', { class: 'caption', 'aria-live': 'polite' }, lastReply ? lastReply.text : (native ? 'Di\' "Kestra" oppure scrivi qui sotto.' : 'Scrivi a Kestra qui sotto.'),
      lastReply?.card ? h('span', { class: 'cardline' }, lastReply.card) : null);
  const list = h('div', { class: 'chat' },
    store.messages.length ? null : h('p', { class: 'empty' }, 'Scrivi o parla a Kestra: pasti, allenamenti, promemoria, progetti, cose da ricordare.'),
    store.messages.map(m => h('div', { class: 'msg ' + (m.role === 'user' ? 'user' : 'assistant') },
      (m.image ? '📷 ' : '') + m.text,
      m.card ? h('span', { class: 'cardline' }, m.card) : null,
      visualOf(m),
      m.role === 'assistant' ? h('button', { type: 'button', class: 'btn icon ghost', style: 'padding:2px 6px;margin-left:6px;vertical-align:middle', title: 'Ascolta (IT/EN)', onclick: () => speakBilingual(m.text) }, '🔊') : null,
      m.model ? h('span', { class: 'meta' }, m.model.split(':').pop()) : null)),
    store.sending ? h('div', { class: 'msg assistant pending' }, 'Sto pensando…') : null);
  const ta = h('textarea', {
    rows: 1,
    value: store.draftText || '',
    placeholder: 'Scrivi a Kestra…',
    'aria-label': 'Messaggio',
    oninput: () => { store.draftText = ta.value; },
    onkeydown: (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        if (store.recording) stopDraftRecording();
        const v = ta.value || store.draftText || '';
        ta.value = ''; store.draftText = '';
        send(v);
      }
    },
  });
  const attachBar = (store.pendingFiles && store.pendingFiles.length)
    ? h('div', { class: 'attachments' },
      store.pendingFiles.map((f, idx) =>
        h('span', { class: 'chip attach-chip' },
          `📎 ${f.name} (${Math.max(1, Math.round((f.size || f.content.length) / 1024))} KB) `,
          h('button', { type: 'button', class: 'attach-rm', 'aria-label': 'Rimuovi ' + f.name, onclick: () => { store.pendingFiles.splice(idx, 1); render(); } }, '×'))),
      h('button', { type: 'button', class: 'btn primary', style: 'padding:4px 10px;font-size:.82rem', onclick: guard(async () => {
        const files = store.pendingFiles.splice(0);
        const text = ta.value.trim(); ta.value = '';
        toast('Creo il progetto dal file…');
        const out = await api('POST', '/workspace/enter', { text, files });
        store.state = out.state;
        store.chatOpen = true;
        await loadHistory();
        render();
        toast(`Progetto creato: ${out.activeWorkspace.title}`);
      }) }, 'Crea un progetto da questi file'))
    : null;
  const isTutor = store.state?.activeWorkspace?.kind === 'tutor';
  if (!store.recLang) store.recLang = isTutor ? 'en-US' : 'it-IT';
  const recBar = (isTutor || store.recording)
    ? h('div', { class: 'attachments', style: 'justify-content:space-between' },
      h('span', { class: 'muted small' }, store.recording ? `🔴 Sto registrando in ${store.recLang === 'en-US' ? '🇬🇧 Inglese' : '🇮🇹 Italiano'}… premi 🎙️ per fermare e invia con → quando sei pronto` : '🎙️ Modalità esercizio: registra e invia quando ti senti pronto'),
      h('button', { type: 'button', class: 'btn', style: 'padding:3px 8px;font-size:.78rem', onclick: () => { store.recLang = store.recLang === 'en-US' ? 'it-IT' : 'en-US'; render(); } }, store.recLang === 'en-US' ? '🇬🇧 EN' : '🇮🇹 IT'))
    : null;
  const composer = h('div', { class: 'composer' },
    store.pendingImage ? h('img', { class: 'thumb', alt: 'Foto allegata', src: 'data:image/jpeg;base64,' + store.pendingImage, onclick: () => { store.pendingImage = null; render(); } }) : null,
    h('button', { class: 'btn icon', title: 'Allega file', 'aria-label': 'Allega file', onclick: () => pickFile() }, icon(ICONS.file)),
    h('button', { class: 'btn icon', 'aria-label': native ? 'Scatta una foto' : 'Allega una foto', onclick: () => pickPhoto(!!native) }, icon(ICONS.photo)),
    h('button', { class: 'btn icon', title: 'Videochiamata con Kestra', 'aria-label': 'Video Call Live', onclick: () => openLiveCall() }, icon(ICONS.video)),
    native ? h('button', { class: 'btn icon', 'aria-label': 'Scegli dalla galleria', onclick: () => pickPhoto(false) }, icon(ICONS.gallery)) : null,
    h('button', { class: 'btn icon' + (store.recording ? ' danger' : ''), title: 'Registra bozza vocale (invii tu quando sei pronto)', 'aria-label': 'Registra bozza vocale', onclick: () => toggleDraftRecording(ta) }, icon(ICONS.mic)),
    h('button', { class: 'btn icon' + (store.chatOpen ? ' on' : ''), 'aria-label': store.chatOpen ? 'Chiudi la chat' : 'Apri la chat', 'aria-pressed': store.chatOpen ? 'true' : 'false', onclick: () => { store.chatOpen = !store.chatOpen; render(); if (store.chatOpen) scrollChat(); } }, icon(ICONS.chat)),
    ta,
    h('button', { class: 'btn primary icon', 'aria-label': 'Invia', disabled: store.sending, onclick: () => { if (store.recording) stopDraftRecording(); const v = ta.value || store.draftText || ''; ta.value = ''; store.draftText = ''; send(v); } }, icon(ICONS.send)));
  const ws = store.state?.activeWorkspace;
  const wsPanel = ws ? renderAdaptiveWorkspace(ws) : null;
  document.getElementById('app')?.classList.toggle('hud-mode', !store.chatOpen);
  document.getElementById('app')?.classList.toggle('kos-home-on', !store.chatOpen && mobileOS.homeMode());
  return store.chatOpen
    ? [wsPanel, faceEl(), list, attachBar, recBar, composer]
    : mobileOS.homeMode()
      ? [wsPanel, attachBar, recBar, renderHudStage(lastReply, caption, composer)]
      : [wsPanel, renderHudStage(lastReply, caption), mobileOS.favStrip(h), attachBar, recBar, composer];
}

// ------------------------------------------------------------------ Sintesi bilingue IT/EN & Registrazione bozza vocale manuale

const EN_TTS_RE = /\b(i'm|you're|we're|they're|it's|didn't|doesn't|don't|wasn't|weren't|won't|i'd|i've|can't|would|could|should|going\s+to|have\s+you|the|was|were|with|from|this|that|there|here|what|where|when|why|how|yesterday|tomorrow|last\s+week|please|sorry|hello|thanks|amazing|wallet|movie|weekend|question|walk)\b/i;
const IT_TTS_RE = /\b(che|per|con|non|sono|hai|abbiamo|signore|esercizio|frase|regola|errore|ripeti|lezione|domani|stasera|oggi|bene|bravo|giusto|sbagliato|risposta|prova|adesso|ora|questo|questa|quello|quella|anche|perch[eé]|come|quando|dove|quindi|allora|molto|poco|tutto|tutti)\b/i;

function speakBilingual(text, onDone) {
  const clean = String(text || '').replace(/[*_`#]/g, ' ').trim();
  if (!clean) { onDone?.(); return; }
  if (native) {
    nativeCall('speak', clean);
    setTimeout(() => onDone?.(), Math.min(18000, 1200 + clean.length * 60));
    return;
  }
  if (!window.speechSynthesis) { onDone?.(); return; }
  window.speechSynthesis.cancel();
  const parts = clean.split(/(?<=[.!?;:\n])\s+|(?="[^"]+")|(?<=")\s+/).map(s => s.replace(/"/g, '').trim()).filter(Boolean);
  const segs = [];
  for (const p of parts) {
    const lang = (EN_TTS_RE.test(p) && !IT_TTS_RE.test(p)) ? 'en-US' : 'it-IT';
    if (segs.length && segs[segs.length - 1].lang === lang) segs[segs.length - 1].text += ' ' + p;
    else segs.push({ text: p, lang });
  }
  if (!segs.length) { onDone?.(); return; }
  const voices = window.speechSynthesis.getVoices?.() || [];
  const pickFemaleWebVoice = (langPrefix) => {
    const pool = voices.filter(v => String(v.lang || '').toLowerCase().startsWith(langPrefix));
    const femaleRe = /\b(female|elsa|alice|federica|paola|zira|samantha|victoria|jenny|aria|susan|isabella|sara|emma|olivia)\b/i;
    const maleRe = /\b(male|cosimo|luca|marco|diego|giorgio|david|daniel|george|guy|ryan|andrew|mark|brian|christopher)\b/i;
    const natRe = /\b(natural|neural|online|google|premium|enhanced|wavenet)\b/i;
    const score = (v) => (maleRe.test(v.name) && !femaleRe.test(v.name) ? -100 : 0) + (femaleRe.test(v.name) ? 30 : 0) + (natRe.test(v.name) ? 20 : 0) + (!v.localService ? 5 : 0);
    return pool.slice().sort((a, b) => score(b) - score(a))[0] || null;
  };
  segs.forEach((sg, idx) => {
    const u = new SpeechSynthesisUtterance(sg.text);
    u.lang = sg.lang;
    const fv = pickFemaleWebVoice(sg.lang.slice(0, 2));
    if (fv) u.voice = fv;
    u.pitch = 1.02;
    u.rate = sg.lang === 'en-US' ? 0.94 : 1.0;
    if (idx === segs.length - 1) { u.onend = () => onDone?.(); u.onerror = () => onDone?.(); }
    window.speechSynthesis.speak(u);
  });
}

let draftRecog = null;
function stopDraftRecording() {
  store.recording = false;
  try { draftRecog?.stop(); } catch {}
  draftRecog = null;
  render();
}
function toggleDraftRecording(ta) {
  if (store.recording) { stopDraftRecording(); return; }
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) {
    if (native) nativeCall('listenNow');
    else toast('Riconoscimento vocale non supportato su questo browser.');
    return;
  }
  try {
    draftRecog = new SR();
    draftRecog.lang = store.recLang || (store.state?.activeWorkspace?.kind === 'tutor' ? 'en-US' : 'it-IT');
    draftRecog.continuous = true;
    draftRecog.interimResults = true;
    let baseText = ta.value ? ta.value.trim() + ' ' : '';
    store.recording = true;
    render();
    draftRecog.onresult = (ev) => {
      let finalChunk = '';
      let interim = '';
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const t = ev.results[i][0]?.transcript || '';
        if (ev.results[i].isFinal) finalChunk += t + ' ';
        else interim += t;
      }
      if (finalChunk) baseText += finalChunk;
      const merged = (baseText + interim).trim();
      store.draftText = merged;
      ta.value = merged;
    };
    draftRecog.onerror = () => {};
    draftRecog.onend = () => {
      if (store.recording) {
        try { draftRecog.start(); } catch { stopDraftRecording(); }
      }
    };
    draftRecog.start();
  } catch (e) {
    store.recording = false;
    toast('Impossibile avviare la registrazione: ' + e.message);
  }
}

function renderAdaptiveWorkspace(ws) {
  const timerState = store.wsTimer || { running: false, endMs: 0, label: '' };
  const tickTxt = timerState.running ? (() => {
    const rem = Math.max(0, Math.round((timerState.endMs - Date.now()) / 1000));
    const m = Math.floor(rem / 60), s = rem % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  })() : '';

  return h('div', { class: 'ws-panel' },
    h('div', { class: 'row' },
      h('div', { class: 'grow', style: 'min-width:0' },
        h('div', { class: 'muted small' }, `Progetto · ${ws.chat?.title || 'nuova chat'}`),
        h('b', { class: 'clip', style: 'font-size:1.02rem;color:var(--primary);display:block' }, ws.title)),
      h('button', { class: 'btn', style: 'padding:5px 10px;font-size:.82rem', title: 'Nuova chat nel progetto', onclick: guard(async () => {
        store.state = (await api('POST', `/projects/${ws.id}/enter`, { newChat: true })).state;
        await loadHistory(); render();
      }) }, '+ Chat'),
      h('button', { class: 'btn', style: 'padding:5px 10px;font-size:.82rem', onclick: () => { store.projectOpen = ws.id; store.projectDetail = null; go('progetti'); } }, 'Apri'),
      h('button', { class: 'btn', style: 'padding:5px 10px;font-size:.82rem', onclick: guard(async () => {
        const out = await api('POST', '/projects/exit');
        store.state = out.state;
        store.wsTimer = null;
        await loadHistory();
        render();
        toast('Sei tornato alla chat principale.');
      }) }, 'Esci')),
    h('div', { class: 'ws-grid' }, (ws.widgets || []).map((w, wIdx) => {
      if (w.type === 'timer') {
        const mins = Number(w.minutes) || 25;
        return h('div', { class: 'ws-card' },
          h('div', { class: 'muted small' }, `⏱ ${w.title || 'Timer'}`),
          h('div', { class: 'row', style: 'margin-top:4px' },
            h('b', { class: 'num', style: 'font-size:1.1rem;color:#39ff14' }, timerState.running ? tickTxt : `${mins}:00`),
            h('button', { class: 'btn', style: 'padding:3px 9px;font-size:.8rem', onclick: () => {
              if (timerState.running) { store.wsTimer = { running: false, endMs: 0 }; clearInterval(store.wsTick); render(); return; }
              store.wsTimer = { running: true, endMs: Date.now() + mins * 60_000 };
              clearInterval(store.wsTick);
              store.wsTick = setInterval(() => { if (!store.wsTimer?.running) return clearInterval(store.wsTick); render(); }, 1000);
              render();
            } }, timerState.running ? 'Ferma' : 'Avvia')));
      }
      if (w.type === 'progress') {
        const pct = Math.min(100, Math.round(((Number(w.value) || 0) / Math.max(1, Number(w.max) || 100)) * 100));
        return h('div', { class: 'ws-card' },
          h('div', { class: 'muted small' }, w.title || 'Avanzamento'),
          w.label ? h('div', { class: 'small', style: 'margin:2px 0' }, w.label) : null,
          h('div', { class: 'bar' }, h('i', { style: `width:${pct}%` })));
      }
      if (w.type === 'checklist') {
        return h('div', { class: 'ws-card ws-wide' },
          h('div', { class: 'muted small', style: 'margin-bottom:4px' }, `☑ ${w.title || 'Fasi'}`),
          (w.items || []).map((it, iIdx) => h('label', { class: 'ws-check' },
            h('input', { type: 'checkbox', checked: !!it.done, onchange: guard(async () => {
              const res = await api('POST', '/workspace/toggle', { widgetIdx: wIdx, itemIdx: iIdx });
              store.state.activeWorkspace = res.activeWorkspace;
              render();
            }) }),
            h('span', { style: it.done ? 'text-decoration:line-through;opacity:.6' : '' }, it.label))));
      }
      if (w.type === 'table' && Array.isArray(w.rows)) {
        return h('div', { class: 'ws-card ws-wide' },
          h('div', { class: 'muted small', style: 'margin-bottom:4px' }, `📋 ${w.title || 'Riferimento'}`),
          w.rows.slice(0, 6).map(r => h('div', { class: 'ws-row-tbl small' }, Array.isArray(r) ? r.join(' → ') : String(r))));
      }
      if (w.type === 'actions' && Array.isArray(w.buttons)) {
        return h('div', { class: 'ws-card ws-wide' },
          h('div', { class: 'row wrap' }, w.buttons.slice(0, 5).map(btnTxt =>
            h('button', { class: 'btn', style: 'padding:5px 9px;font-size:.8rem', onclick: () => { store.chatOpen = true; send(btnTxt); } }, btnTxt))));
      }
      return null;
    })));
}

// ------------------------------------------------------------------ oggi

function viewOggi() {
  const s = store.state, t = s.today, d = s.diary;
  const subBar = h('div', { class: 'subtabs' },
    [['diario', '📋 Diario Oggi'], ['schede', '📑 Schede'], ['cucina', '🍳 Cucina & Dispensa'], ['attivita', '⏰ Attività & Timer']].map(([id, label]) =>
      h('button', {
        class: 'btn' + ((store.oggiSub || 'diario') === id ? ' primary' : ''),
        onclick: () => { store.oggiSub = id; render(); },
      }, label)),
    // Notizie: pagina a sé (web/notizie.html) con il racconto del giorno e i video brevi.
    h('button', { class: 'btn', onclick: () => { location.href = '/notizie.html'; } }, '📰 Notizie'));
  if (store.oggiSub === 'schede') return [subBar, ...viewSchede()];
  if (store.oggiSub === 'cucina') return [subBar, ...viewCucina()];
  if (store.oggiSub === 'attivita') return [subBar, ...viewAttivita()];
  if (!t.profileComplete) {
    return [subBar, h('div', { class: 'card' }, h('h2', {}, 'Completa il profilo'), h('p', { class: 'muted' }, 'Servono data di nascita, altezza e peso per calcolare il target calorico.'),
      h('button', { class: 'btn primary', onclick: () => go('altro', 'profilo') }, 'Apri il profilo'))];
  }
  const pct = Math.min(100, Math.round((t.eaten / Math.max(t.target, 1)) * 100));
  const meals = d.meals.filter(m => m.date === t.date);
  const acts = d.activities.filter(a => a.date === t.date);
  const kcalOf = (m) => (m.items || []).reduce((x, i) => x + (Number(i.kcal) || 0), 0);
  return [
    subBar,
    widgets('oggi'),
    renderCooking(),
    !store.state.cooking && d.activeRecipeSession ? h('div', { class: 'banner' }, h('h2', {}, '🍳 In cucina: ' + d.activeRecipeSession.title),
      h('p', { class: 'pre' }, d.activeRecipeSession.currentStep || d.activeRecipeSession.ingredientsNeeded),
      h('div', { class: 'row', style: 'margin-top:8px' }, h('button', { class: 'btn', onclick: guard(() => act({ type: 'clear_recipe_session' })) }, 'Ho finito'))) : null,
    h('div', { class: 'card' },
      h('div', { class: 'row' }, h('div', { class: 'grow' }, h('h3', {}, t.remaining >= 0 ? 'Calorie rimanenti' : 'Calorie oltre il target'), h('div', { class: 'big' }, fmt(Math.abs(t.remaining)))),
        h('div', { class: 'muted num', style: 'text-align:right' }, `${fmt(t.eaten)} / ${fmt(t.target)} kcal`, h('br'), `domani ~${fmt(t.tomorrowTarget)}`)),
      h('div', { class: 'bar' + (t.remaining < 0 ? ' over' : '') }, h('i', { style: `width:${pct}%` })),
      h('div', { class: 'stats' },
        h('div', { class: 'stat' }, h('span', { class: 'muted small' }, 'Proteine'), h('b', {}, `${t.protein} / ${t.proteinTarget} g`)),
        h('div', { class: 'stat' }, h('span', { class: 'muted small' }, 'Carboidrati'), h('b', {}, `${t.carbs} g`)),
        h('div', { class: 'stat' }, h('span', { class: 'muted small' }, 'Grassi'), h('b', {}, `${t.fat} g`)),
        h('div', { class: 'stat' }, h('span', { class: 'muted small' }, 'Passi'), h('b', {}, fmt(t.steps))),
        h('div', { class: 'stat' }, h('span', { class: 'muted small' }, 'Bonus passi'), h('b', {}, `+${fmt(t.stepBonus)} kcal`)),
        h('div', { class: 'stat' }, h('span', { class: 'muted small' }, 'Allenamenti'), h('b', {}, `${fmt(t.burned)} kcal`)))),
    h('div', { class: 'card' },
      h('div', { class: 'row' },
        h('h2', { class: 'grow', style: 'margin:0' }, 'Pasti di oggi'),
        h('button', { type: 'button', class: 'btn', onclick: () => { store.addMealOpen = !store.addMealOpen; render(); } }, store.addMealOpen ? 'Chiudi' : '+ Aggiungi')),
      store.addMealOpen ? manualMealForm(t.date) : null,
      meals.length ? h('div', { class: 'list' }, meals.map(m => h('div', { class: 'item' },
        h('div', { class: 'grow' },
          h('div', { style: 'font-weight:600;text-transform:capitalize' }, m.meal),
          h('div', { class: 'muted small item-desc' }, (m.items || []).map(i => `${i.name}${i.grams ? ` (${i.grams}g)` : ''}`).join(', ') || m.description)),
        h('span', { class: 'num item-kcal' }, fmt(kcalOf(m)) + ' kcal'),
        h('button', { class: 'btn icon ghost danger', 'aria-label': 'Elimina ' + m.meal, onclick: guard(() => act({ type: 'delete_meal', id: m.id })) }, icon(ICONS.trash)))))
        : h('p', { class: 'empty' }, 'Nessun pasto registrato. Puoi aggiungerlo a mano qui sopra o dirlo a Kestra.')),
    h('div', { class: 'card' },
      h('div', { class: 'row' },
        h('h2', { class: 'grow', style: 'margin:0' }, 'Attività di oggi'),
        h('button', { type: 'button', class: 'btn', onclick: () => { store.addActOpen = !store.addActOpen; render(); } }, store.addActOpen ? 'Chiudi' : '+ Aggiungi')),
      store.addActOpen ? manualActivityForm(t.date) : null,
      acts.length ? h('div', { class: 'list' }, acts.map(a => h('div', { class: 'item' },
        h('div', { class: 'grow' },
          h('div', { style: 'font-weight:600' }, a.type),
          h('div', { class: 'muted small item-desc' }, `${fmt(a.durationMin)} min · ${a.description}`)),
        h('span', { class: 'num item-kcal' }, fmt(a.kcalBurned) + ' kcal'),
        h('button', { class: 'btn icon ghost danger', 'aria-label': 'Elimina attività', onclick: guard(() => act({ type: 'delete_activity', id: a.id })) }, icon(ICONS.trash)))))
        : h('p', { class: 'empty' }, 'Nessuna attività registrata oggi.')),
    weightCard(t),
  ];
}

function manualMealForm(date) {
  const mealSel = h('select', { 'aria-label': 'Tipo di pasto' },
    [['colazione', 'Colazione'], ['pranzo', 'Pranzo'], ['cena', 'Cena'], ['spuntino', 'Spuntino']]
      .map(([v, l]) => h('option', { value: v }, l)));
  const nameIn = h('input', { placeholder: 'Alimento o piatto (es. Pollo, Pasta…)', 'aria-label': 'Alimento o descrizione' });
  const gramsIn = h('input', { type: 'number', inputmode: 'numeric', placeholder: 'Grammi', 'aria-label': 'Grammi', style: 'max-width:96px' });
  const kcalIn = h('input', { type: 'number', inputmode: 'numeric', placeholder: 'kcal (auto)', 'aria-label': 'Calorie', style: 'max-width:104px' });
  const pIn = h('input', { type: 'number', step: '0.1', inputmode: 'decimal', placeholder: 'Prot g', 'aria-label': 'Proteine grammi', style: 'max-width:80px' });
  const cIn = h('input', { type: 'number', step: '0.1', inputmode: 'decimal', placeholder: 'Carb g', 'aria-label': 'Carboidrati grammi', style: 'max-width:80px' });
  const fIn = h('input', { type: 'number', step: '0.1', inputmode: 'decimal', placeholder: 'Grassi g', 'aria-label': 'Grassi grammi', style: 'max-width:80px' });
  const save = guard(async () => {
    const name = nameIn.value.trim();
    if (!name) return toast('Scrivi almeno il nome dell\'alimento.');
    const grams = Number(gramsIn.value) || 0;
    const kcal = Number(kcalIn.value) || 0;
    const protein = Number(pIn.value) || 0;
    const carbs = Number(cIn.value) || 0;
    const fat = Number(fIn.value) || 0;
    const online = await act({
      type: 'add_meal',
      date,
      meal: mealSel.value,
      description: name,
      items: [{ name, grams, kcal, protein, carbs, fat, manual: kcal > 0 }],
    });
    store.addMealOpen = false;
    render();
    if (online) toast('Pasto salvato (senza modelli).');
  });
  return h('div', { style: 'display:flex;flex-direction:column;gap:8px;margin:10px 0 6px;padding:10px;border:1px solid rgba(57,255,20,.22);border-radius:10px' },
    h('div', { class: 'row wrap' }, mealSel, nameIn),
    h('div', { class: 'row wrap' }, gramsIn, kcalIn, pIn, cIn, fIn),
    h('div', { class: 'row' },
      h('span', { class: 'muted small grow' }, 'Se lasci kcal/macro vuote, vengono stimate dal server senza AI.'),
      h('button', { type: 'button', class: 'btn primary', onclick: save }, 'Salva pasto')));
}

function manualActivityForm(date) {
  const typeSel = h('select', { 'aria-label': 'Tipo di attività' },
    ['Allenamento', 'Palestra', 'Corsa', 'Camminata', 'Bici', 'Nuoto', 'Altro']
      .map(v => h('option', { value: v.toLowerCase() }, v)));
  const descIn = h('input', { placeholder: 'Descrizione (es. Petto e spalle)', 'aria-label': 'Descrizione attività' });
  const minIn = h('input', { type: 'number', inputmode: 'numeric', placeholder: 'Minuti', 'aria-label': 'Durata in minuti', style: 'max-width:96px' });
  const kcalIn = h('input', { type: 'number', inputmode: 'numeric', placeholder: 'kcal (auto)', 'aria-label': 'Calorie bruciate', style: 'max-width:108px' });
  const save = guard(async () => {
    const duration_min = Number(minIn.value) || 0;
    const kcal_burned = Number(kcalIn.value) || 0;
    const description = descIn.value.trim() || typeSel.value;
    if (!duration_min && !kcal_burned && !descIn.value.trim()) return toast('Inserisci almeno durata o descrizione.');
    const online = await act({ type: 'add_activity', date, activity_type: typeSel.value, description, duration_min, kcal_burned });
    store.addActOpen = false;
    render();
    if (online) toast('Attività salvata (senza modelli).');
  });
  return h('div', { style: 'display:flex;flex-direction:column;gap:8px;margin:10px 0 6px;padding:10px;border:1px solid rgba(57,255,20,.22);border-radius:10px' },
    h('div', { class: 'row wrap' }, typeSel, descIn),
    h('div', { class: 'row wrap' }, minIn, kcalIn,
      h('button', { type: 'button', class: 'btn primary', onclick: save }, 'Salva attività')));
}

function weightCard(t) {
  const wInput = h('input', { type: 'number', step: '0.1', inputmode: 'decimal', placeholder: 'Peso in kg', 'aria-label': 'Peso in kg' });
  const sInput = h('input', { type: 'number', inputmode: 'numeric', placeholder: t?.steps ? `Passi (${fmt(t.steps)})` : 'Passi di oggi', 'aria-label': 'Passi di oggi' });
  return h('div', { class: 'card' }, h('h2', {}, 'Peso e Passi'),
    h('div', { class: 'row', style: 'margin-bottom:8px' }, wInput,
      h('button', { class: 'btn', onclick: guard(async () => { const kg = Number(wInput.value); if (!(kg > 20)) return toast('Inserisci un peso valido.'); if (await act({ type: 'add_weight', kg, date: store.state.today.date })) toast('Peso registrato.'); }) }, 'Salva peso')),
    h('div', { class: 'row' }, sInput,
      h('button', { class: 'btn', onclick: guard(async () => { const steps = Math.trunc(Number(sInput.value)); if (!(steps >= 0 && steps < 200000)) return toast('Inserisci un numero di passi valido.'); if (await act({ type: 'set_steps', steps, date: store.state.today.date })) toast('Passi aggiornati.'); }) }, 'Salva passi')));
}

// ------------------------------------------------------------------ cucina

function viewCucina() {
  const d = store.state.diary;
  const name = h('input', { placeholder: 'Ingrediente', 'aria-label': 'Ingrediente' });
  const qty = h('input', { placeholder: 'Quantità', 'aria-label': 'Quantità', style: 'max-width:120px' });
  const add = guard(async () => { if (!name.value.trim()) return; await act({ type: 'add_pantry_item', name: name.value, quantity: qty.value }); });
  return [
    h('div', { class: 'card' }, h('h2', {}, 'Dispensa'),
      h('div', { class: 'row' }, name, qty, h('button', { class: 'btn primary', onclick: add }, 'Aggiungi')),
      d.pantry.length ? h('div', { class: 'list' }, d.pantry.map(i => h('div', { class: 'item' },
        h('div', { class: 'grow clip' }, i.name, i.quantity ? h('span', { class: 'muted' }, ' · ' + i.quantity) : null),
        h('span', { class: 'tag' }, i.category),
        h('button', { class: 'btn icon ghost danger', 'aria-label': 'Rimuovi ' + i.name, onclick: guard(() => act({ type: 'remove_pantry_item', id: i.id })) }, icon(ICONS.trash)))))
        : h('p', { class: 'empty' }, 'Dispensa vuota. Puoi mandare a Kestra una foto del frigo o della spesa.'),
      h('button', { class: 'btn', onclick: () => { go('chat'); send('Cosa posso cucinare con quello che ho in dispensa, restando nel mio target di oggi?'); } }, 'Chiedi a Kestra cosa cucinare')),
    h('div', { class: 'card' }, h('h2', {}, 'Ricettario'),
      d.savedRecipes.length ? d.savedRecipes.map(r => h('details', {},
        h('summary', {}, h('span', { style: 'color:var(--text)' }, r.title), ` · ${fmt(r.totalKcal)} kcal (P${fmt(r.totalProtein)} C${fmt(r.totalCarbs)} G${fmt(r.totalFat)})`),
        h('p', { class: 'muted pre', style: 'margin:8px 0' }, (r.ingredients || []).map(i => `${i.name} ${fmt(i.grams)} g`).join(', ') + (r.instructions ? '\n\n' + r.instructions : '')),
        h('div', { class: 'row' },
          h('button', { class: 'btn', onclick: () => { go('chat'); send(`Voglio cucinare la ricetta salvata "${r.title}": adatta le dosi al mio target di oggi e guidami passo passo.`); } }, 'Cucina ora'),
          h('button', { class: 'btn ghost danger', onclick: guard(() => act({ type: 'delete_recipe', id: r.id })) }, 'Elimina'))))
        : h('p', { class: 'empty' }, 'Nessuna ricetta salvata. Quando una proposta le piace, dica "salva la ricetta".')),
  ];
}

// ------------------------------------------------------------------ attività (promemoria e compiti)

function reminderWhen(r) {
  if (r.place) return `${r.when === 'uscita' ? 'Quando esce da' : 'Quando arriva a'} ${r.placeName}${r.repeat ? ' · ogni volta' : ''}${r.placeKnown ? '' : ' · luogo da salvare'}`;
  return new Date(r.dueMs).toLocaleString('it-IT', { dateStyle: 'medium', timeStyle: 'short' }) + ({ giorno: ' · ogni giorno', feriali: ' · dal lunedì al venerdì', settimana: ' · ogni settimana', mese: ' · ogni mese' }[r.repeat] || '');
}

function viewLuoghi(s) {
  const places = s.places || [];
  const name = h('input', { placeholder: 'Es. Casa, Palestra, Lavoro', 'aria-label': 'Nome del luogo' });
  const perm = native ? nativeCall('locationStatus') : 'always';
  return h('div', { class: 'card' }, h('h2', {}, 'Luoghi'),
    h('p', { class: 'muted' }, 'Per i promemoria "quando arrivo a casa". Si salva la posizione in cui si trova adesso.'),
    native && perm !== 'always' ? h('div', { class: 'row wrap' },
      h('p', { class: 'grow' }, perm === 'foreground' ? 'Per avvisarla anche ad app chiusa scelga "Consenti sempre" nella posizione.' : 'Kestra non ha ancora il permesso della posizione.'),
      h('button', { class: 'btn', onclick: () => { nativeCall('requestLocation'); setTimeout(render, 1500); } }, 'Concedi posizione')) : null,
    h('div', { class: 'row wrap' }, name, h('button', { class: 'btn primary', onclick: () => {
      if (!name.value.trim()) return toast('Dia un nome al luogo.');
      savePlaceHere(name.value);
    } }, 'Salva dove sono ora')),
    places.length ? h('div', { class: 'list' }, places.map(p => h('div', { class: 'item' },
      h('div', { class: 'grow' }, h('div', {}, p.name), h('div', { class: 'muted num' }, `raggio ${p.radius} m`)),
      h('button', { class: 'btn icon ghost danger', 'aria-label': 'Elimina luogo', onclick: guard(async () => { s.places = (await api('DELETE', '/places/' + encodeURIComponent(p.key))).places; syncPlaces(s.places); render(); }) }, icon(ICONS.trash)))))
      : h('p', { class: 'empty' }, 'Nessun luogo. Quando sei a casa puoi dire: "Kestra, salva questo posto come casa".'));
}

function formatWait(ms) {
  const diff = Math.max(0, Math.round((ms - Date.now()) / 60_000));
  if (diff < 60) return `tra ${diff} min`;
  const h = Math.floor(diff / 60), m = diff % 60;
  return h >= 24 ? `tra ${Math.floor(h / 24)}g ${h % 24}h` : `tra ${h}h ${m}m`;
}

function viewUpcomingCard(s) {
  const items = [
    ...(s.timedActions || []).map(t => ({ id: t.id, kind: 'Azione programmata', title: t.command, when: new Date(t.dueMs).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' }), wait: formatWait(t.dueMs), dueMs: Number(t.dueMs) })),
    ...(s.reminders || []).map(r => ({ id: r.id, kind: 'Promemoria', title: r.text, when: reminderWhen(r), wait: r.dueMs ? formatWait(r.dueMs) : '', dueMs: Number(r.dueMs || 0), isRem: true })),
  ].sort((a, b) => (a.dueMs || 0) - (b.dueMs || 0));

  return h('div', { class: 'card' },
    h('div', { class: 'row' }, h('h2', { class: 'grow' }, '📅 Attività Programmate (In anticipo)'), h('span', { class: 'tag ok num' }, String(items.length))),
    h('p', { class: 'muted small' }, 'Finestra dedicata alle attività future, lezioni, sveglie e azioni automatiche in arrivo.'),
    items.length ? h('div', { class: 'list' }, items.map(it => h('div', { class: 'item' },
      h('div', { class: 'grow' },
        h('div', {}, h('b', {}, it.title)),
        h('div', { class: 'muted small num' }, `${it.kind} · ${it.when}${it.wait ? ` (${it.wait})` : ''}`)),
      it.isRem ? h('button', { class: 'btn icon ghost danger', 'aria-label': 'Elimina', onclick: guard(async () => { s.reminders = (await api('DELETE', '/reminders/' + it.id)).reminders; render(); }) }, icon(ICONS.trash)) : null)))
      : h('p', { class: 'empty' }, 'Nessuna attività programmata in anticipo. Puoi chiedere es. "ricordami stasera alle 21..." o "tra 10 minuti apri YouTube sul PC".'));
}

function openDocViewer(title, html) {
  document.getElementById('doc-viewer-modal')?.remove();
  const iframe = h('iframe', { class: 'doc-frame', srcdoc: html, title: title || 'Documento' });
  const close = () => overlay.remove();
  const download = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
    a.download = (String(title || 'documento').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40) || 'documento') + '.html';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  const printDoc = () => {
    try { iframe.contentWindow?.focus(); iframe.contentWindow?.print(); } catch { download(); }
  };
  const overlay = h('div', { id: 'doc-viewer-modal', class: 'live-overlay' },
    h('div', { class: 'live-top' },
      h('b', { class: 'grow clip', style: 'color:#39ff14' }, `📄 ${title || 'Documento'}`),
      h('button', { class: 'btn primary', onclick: printDoc }, '🖨️ Stampa / PDF'),
      h('button', { class: 'btn', onclick: download }, '⬇ Scarica'),
      h('button', { class: 'btn danger', onclick: close }, '✕ Chiudi')),
    h('div', { class: 'doc-stage' }, iframe));
  document.body.append(overlay);
}

function viewManualAutomationCard(s) {
  const skills = s.skills || [];
  const forcePc = guard(async (kind, target, label) => {
    await api('POST', '/devices/command', { targetDevice: 'desktop', kind, target });
    toast(`Forzato sul PC: ${label || target}`);
  });
  const accIn = h('input', { placeholder: 'Profilo/account (opz. es. Ale)', style: 'max-width:170px' });
  const mediaIn = h('input', { placeholder: 'Titolo/ricerca (opz.)', style: 'max-width:170px' });
  return h('div', { class: 'card' },
    h('div', { class: 'row' }, h('h2', { class: 'grow' }, '⚡ Automatismi & Forza Esecuzione'), h('span', { class: 'tag ok num' }, String(skills.length))),
    h('p', { class: 'muted small' }, 'Accesso manuale per forzare subito gli automatismi salvati o le azioni dirette sul PC senza passare dalla voce.'),
    h('div', { class: 'row wrap', style: 'margin-bottom:8px' },
      [['Chrome', 'open_app', 'chrome'], ['YouTube', 'open_url', 'https://www.youtube.com'], ['Prime Video', 'open_url', 'https://www.primevideo.com'], ['Chiudi Scheda', 'hotkey', 'ctrl+w'], ['Chiudi Chrome', 'close_app', 'chrome'], ['Play/Pausa', 'system', 'play_pause'], ['Screenshot PC', 'capture_screen', 'screen']].map(([lbl, k, t]) =>
        h('button', { class: 'btn', onclick: () => forcePc(k, t, lbl) }, lbl))),
    skills.length ? h('div', { class: 'row wrap', style: 'margin-bottom:6px' }, accIn, mediaIn) : null,
    skills.length ? h('div', { class: 'list' }, skills.map(sk => h('div', { class: 'item' },
      h('div', { class: 'grow' },
        h('div', {}, h('b', {}, sk.name), ' ', h('span', { class: 'tag' }, sk.device)),
        h('div', { class: 'muted small' }, (sk.steps || []).map(st => st.optional ? `[opz: ${st.param}]` : `${st.kind}:${st.target}`).join(' → '))),
      h('button', { class: 'btn primary', onclick: guard(async () => {
        const out = await api('POST', '/skills/run', { id: sk.id, account: accIn.value.trim(), media: mediaIn.value.trim() });
        runDeviceActions(out.device);
        toast(`Forzato: ${sk.name} (${out.executed} step)`);
      }) }, '▶ Forza'),
      h('button', { class: 'btn icon ghost danger', 'aria-label': 'Elimina automatismo', onclick: guard(async () => {
        s.skills = (await api('DELETE', '/skills/' + encodeURIComponent(sk.id))).skills; render();
      }) }, icon(ICONS.trash)))))
      : h('p', { class: 'empty' }, 'Nessun automatismo modulare salvato ancora. Quando confermi "ha funzionato", apparirà qui.'));
}

/** Calendario di Kestra: gli impegni che hai detto a voce o in chat, segnati da sola. */
function viewCalendario(s) {
  const list = s.calendar || [];
  const title = h('input', { placeholder: 'Es. Dentista', 'aria-label': 'Impegno' });
  const when = h('input', { type: 'datetime-local', 'aria-label': 'Data e ora', value: s.now, style: 'max-width:220px' });
  const day = (e) => {
    const d = new Date(e.date + 'T12:00:00');
    return d.toLocaleDateString('it-IT', { weekday: 'short', day: 'numeric', month: 'short' }) + (e.time ? ' · ' + e.time : '');
  };
  return h('div', { class: 'card' }, h('h2', {}, '📅 Calendario'),
    h('p', { class: 'muted small' }, 'Si riempie da solo: basta dire "domani alle 10 ho il dentista". Ogni impegno ha il suo promemoria.'),
    list.length ? h('div', { class: 'list' }, list.map(e => h('div', { class: 'item' },
      h('div', { class: 'grow' }, h('div', {}, e.title), h('div', { class: 'muted num small' }, day(e) + (e.source === 'riflesso' || e.source === 'pensiero' ? ' · segnato da Kestra' : ''))),
      h('button', { class: 'btn icon ghost danger', 'aria-label': 'Elimina impegno', onclick: guard(async () => { const r = await api('DELETE', '/calendario/' + e.id); s.calendar = r.calendar; s.reminders = r.reminders; render(); }) }, icon(ICONS.trash)))))
      : h('p', { class: 'empty' }, 'Nessun impegno nei prossimi giorni.'),
    h('details', {}, h('summary', { class: 'small' }, 'Aggiungi a mano'),
      h('div', { class: 'row wrap' }, title, when, h('button', { class: 'btn', onclick: guard(async () => {
        if (!title.value.trim() || !when.value) return toast('Servono impegno e data.');
        const [date, time] = when.value.split('T');
        const r = await api('POST', '/calendario', { title: title.value, date, time });
        s.calendar = r.calendar; s.reminders = r.reminders; title.value = ''; render();
      }) }, 'Aggiungi'))));
}

/** Lista della spesa: "mi manca il latte" la riempie, vicino a un supermercato esce da sola. */
function viewSpesa(s) {
  const list = s.shopping || [];
  const item = h('input', { placeholder: 'Es. latte, uova', 'aria-label': 'Cosa comprare' });
  const add = guard(async () => {
    const items = item.value.split(/,|\se\s/).map(x => x.trim()).filter(Boolean);
    if (!items.length) return;
    s.shopping = (await api('POST', '/spesa', { add: items })).shopping; item.value = ''; render();
  });
  return h('div', { class: 'card' },
    h('div', { class: 'row' }, h('h2', { class: 'grow' }, '🛒 Lista della spesa'), list.length ? h('span', { class: 'tag' }, String(list.length)) : null),
    h('p', { class: 'muted small' }, (s.shops || []).length
      ? `Te la tiro fuori quando passi vicino a uno dei ${s.shops.length} supermercati attorno a casa.`
      : 'Salva "casa" nei Luoghi e cercherò i supermercati vicini: passandoci accanto la lista esce da sola.'),
    list.length ? h('div', { class: 'list' }, list.map(x => h('div', { class: 'item' },
      h('div', { class: 'grow' }, x.name),
      h('button', { class: 'btn icon ghost', 'aria-label': 'Comprato', title: 'Comprato', onclick: guard(async () => { s.shopping = (await api('POST', '/spesa', { done: [x.name] })).shopping; render(); }) }, '✓'))))
      : h('p', { class: 'empty' }, 'Vuota. Dimmi pure "è finito il latte" o "devo comprare le uova".'),
    h('div', { class: 'row wrap' }, item, h('button', { class: 'btn', onclick: add }, 'Aggiungi')));
}

/** Pensiero di fondo: le domande che Kestra si è fatta da sola e cosa ha deciso. */
function viewPensieri() {
  const list = store.state?.thoughts || [];
  return h('div', { class: 'card' }, h('h2', {}, '💭 Cosa sta pensando'),
    h('p', { class: 'muted small' }, 'Ogni 15 minuti, e un paio di minuti dopo ogni conversazione, Kestra si guarda attorno e si fa domande da sola: prima con regole a costo zero, poi con un modello piccolo di Cloudflare (senza i tuoi crediti). I modelli grandi restano per le domande vere.'),
    list.length ? h('div', { class: 'list' }, list.map(t => h('div', { class: 'item small', style: 'display:block' },
      h('div', { class: 'muted num' }, ago(t.at) + (t.modello ? ' · ' + t.modello.split('/').pop() : ' · regole')),
      ...(t.domande || []).map(q => h('div', {}, '❓ ', q.d, q.r ? h('span', { class: 'muted' }, ' → ' + q.r) : null)),
      ...(t.segnati || []).map(x => h('div', {}, '✓ Segnato: ', x)),
      ...(t.proposte || []).filter(x => x !== 'segnati').map(x => h('div', {}, '💬 ', x)))))
      : h('p', { class: 'empty' }, 'Ancora nessun pensiero registrato: compare qui quando Kestra decide qualcosa da sola.'),
    h('button', { class: 'btn ghost', onclick: guard(async () => { const r = await api('POST', '/pensiero'); store.state.thoughts = r.thoughts; render(); toast(r.result?.domande?.length ? 'Ci ho pensato.' : 'Niente di nuovo da pensare.'); }) }, 'Pensaci adesso'));
}

function viewAttivita() {
  const s = store.state;
  const text = h('input', { placeholder: 'Cosa devo ricordarti?', 'aria-label': 'Testo del promemoria' });
  const due = h('input', { type: 'datetime-local', 'aria-label': 'Data e ora', value: s.now, style: 'max-width:220px' });
  const goal = h('textarea', { rows: 2, placeholder: 'Es. Pianifica i pasti della settimana con lista della spesa', 'aria-label': 'Compito' });
  return [
    viewCalendario(s),
    viewSpesa(s),
    viewUpcomingCard(s),
    viewManualAutomationCard(s),
    renderCooking(),
    viewRecipesCard(),
    (store.state?.liveCards || []).length ? h('div', { class: 'card' }, h('h2', {}, 'Attività vive in diretta'), renderLiveCards(false)) : null,
    h('div', { class: 'card' }, h('h2', {}, 'Promemoria'),
      h('div', { class: 'row wrap' }, text, due, h('button', { class: 'btn primary', onclick: guard(async () => {
        if (!text.value.trim() || !due.value) return toast('Servono testo e orario.');
        s.reminders = (await api('POST', '/reminders', { text: text.value, due: due.value })).reminders; render();
      }) }, 'Aggiungi')),
      s.reminders.length ? h('div', { class: 'list' }, s.reminders.map(r => h('div', { class: 'item' },
        h('div', { class: 'grow' }, h('div', {}, r.text), h('div', { class: 'muted num' }, reminderWhen(r))),
        h('button', { class: 'btn icon ghost danger', 'aria-label': 'Elimina promemoria', onclick: guard(async () => { s.reminders = (await api('DELETE', '/reminders/' + r.id)).reminders; render(); }) }, icon(ICONS.trash)))))
        : h('p', { class: 'empty' }, 'Nessun promemoria. Puoi anche dire: "Kestra, ricordami alle 18 di chiamare il dentista".')),
    viewLuoghi(s),
    h('div', { class: 'card' },
      h('div', { class: 'row' }, h('h2', { class: 'grow' }, 'Compiti in background'),
        s.jobs.some(j => j.status === 'planning' || j.status === 'running') ? h('span', { class: 'tag warn' }, '● In esecuzione') : null),
      h('p', { class: 'muted' }, 'Kestra divide i lavori lunghi in passi, li esegue in autonomia e mostra qui avanzamento e risultati.'),
      goal, h('button', { class: 'btn primary', onclick: guard(async () => {
        if (!goal.value.trim()) return;
        s.jobs = (await api('POST', '/jobs', { goal: goal.value })).jobs; goal.value = ''; render(); toast('Compito avviato.');
      }) }, 'Avvia compito')),
    ...(s.jobs.length ? s.jobs.map(j => {
      const st = j.stats || { total: j.steps.length, done: j.steps.filter(x => x.status === 'done').length, pct: 0, files: [], models: [] };
      const pct = st.pct ?? (st.total ? Math.round((st.done / st.total) * 100) : 0);
      if ((j.status === 'planning' || j.status === 'running') && !store.jobPoll) {
        store.jobPoll = setTimeout(async () => { store.jobPoll = 0; try { await refresh(); render(); } catch {} }, 6000);
      }
      return h('div', { class: 'card project-card' },
        h('div', { class: 'row' }, h('h3', { class: 'grow clip', style: 'color:var(--text)' }, j.title), jobTag(j)),
        h('div', { class: 'row', style: 'gap:8px' },
          h('div', { class: 'bar grow' }, h('i', { style: `width:${pct}%` })),
          h('span', { class: 'num small', style: 'color:var(--primary);font-weight:700' }, `${pct}%`)),
        h('div', { class: 'stats' },
          h('div', { class: 'stat' }, h('span', { class: 'muted small' }, 'Nodi'), h('b', {}, `${st.done} / ${st.total || '—'}`)),
          h('div', { class: 'stat' }, h('span', { class: 'muted small' }, 'File creati'), h('b', {}, st.files?.length ? String(st.files.length) : '0')),
          h('div', { class: 'stat' }, h('span', { class: 'muted small' }, 'Aggiornato'), h('b', { class: 'small' }, (j.updated || j.created || '').slice(11, 16) || '—'))),
        st.models?.length ? h('div', { class: 'chips' }, st.models.map(m => h('span', { class: 'chip' }, m))) : null,
        st.files?.length ? h('div', { class: 'muted small' }, `File: ${st.files.join(', ')}`) : null,
        j.steps.length ? h('div', { class: 'list' }, j.steps.map(x => h('div', { class: 'item', style: 'padding:5px 0' },
          h('span', { style: `color:${x.status === 'done' ? 'var(--primary)' : 'var(--muted)'}` }, x.status === 'done' ? '✓' : '○'),
          h('span', { class: 'grow small' }, (x.role ? `[${x.role}] ` : '') + x.title),
          x.model ? h('span', { class: 'tag' }, x.model) : null))) : null,
        store.openJob === j.id && j.result ? h('p', { class: 'pre small', style: 'margin-top:6px;border-top:1px solid var(--line);padding-top:8px' }, j.result) : null,
        h('div', { class: 'row wrap', style: 'margin-top:4px' },
          h('button', { class: 'btn primary', onclick: guard(async () => {
            toast('Preparo il progetto…');
            const out = await api('POST', '/workspace/enter', { jobId: j.id });
            store.state = out.state;
            store.chatOpen = true;
            await loadHistory();
            go('chat');
          }) }, 'Apri come progetto'),
          j.result ? h('button', { class: 'btn', onclick: () => { store.openJob = store.openJob === j.id ? null : j.id; render(); } }, store.openJob === j.id ? 'Chiudi risultato' : 'Leggi risultato') : null,
          j.status === 'done' ? h('button', { class: 'btn primary', onclick: guard(async () => {
            const res = await fetch('/api/jobs/' + j.id + '/document', { headers: { authorization: 'Bearer ' + store.token } });
            if (!res.ok) throw new Error('Impossibile caricare il documento (' + res.status + ')');
            const html = await res.text();
            openDocViewer(j.title, html);
          }) }, 'Apri Documento / PDF') : null,
          h('button', { class: 'btn ghost danger', onclick: guard(async () => { s.jobs = (await api('DELETE', '/jobs/' + j.id)).jobs; render(); }) }, 'Elimina')));
    }) : [h('p', { class: 'empty' }, 'Nessun compito ancora. Chiedilo a Kestra in chat o avvialo qui sopra.')]),
  ];
}
const jobTag = (j) => h('span', { class: 'tag ' + ({ done: 'ok', failed: 'bad' }[j.status] || 'warn') }, { planning: 'pianifico', running: 'in corso', done: 'completato', failed: 'non riuscito' }[j.status] || j.status);

// ------------------------------------------------------------------ progetti (come i progetti di Claude)

const ago = (iso) => (iso || '').slice(0, 16).replace('T', ' ');

async function readFileForProject(file) {
  if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') {
    // Prima si legge il testo sul telefono (come per gli allegati in chat): niente quota Gemini, niente attese.
    // Solo un PDF scansionato o illeggibile qui va al server, che lo fa leggere a Gemini.
    const pdf = await extractPdfContent(file).catch(() => ({}));
    if (pdf.text) return { name: file.name, content: pdf.text };
    return new Promise((ok, ko) => { const r = new FileReader(); r.onload = () => ok({ name: file.name, encoding: 'base64', content: String(r.result).replace(/^data:[^,]+,/, '') }); r.onerror = () => ko(new Error('Lettura del file non riuscita')); r.readAsDataURL(file); });
  }
  return file.text().then(content => ({ name: file.name, content }));
}

async function enterProject(id, body = {}) {
  store.state = (await api('POST', `/projects/${id}/enter`, body)).state;
  await loadHistory();
  store.chatOpen = true;
  go('chat');
}

/**
 * Scheda "Progetti": i progetti vivono in Kestra e funzionano sempre (telefono bloccato, PC, un domani il robot).
 * L'app di Claude sul telefono è un aiuto in più: la modalità Claude e "Apri Claude" restano in fondo.
 */
function viewProgetti() {
  if (store.projectOpen) return viewProgetto(store.projectOpen);
  return [...viewProgettiKestra(), viewClaudeExtra()];
}

function viewClaudeExtra() {
  const name = h('input', { placeholder: 'Progetto su Claude (facoltativo, es. Monomitos)', 'aria-label': 'Progetto di Claude' });
  const can = native && typeof native.claudeMode === 'function';
  return h('details', { class: 'card' }, h('summary', {}, 'Anche su Claude (facoltativo)'),
    h('p', { class: 'muted small' }, 'Kestra non ha bisogno dell\'app di Claude: i progetti qui sopra lavorano da soli. Se nomini Claude ("chiedilo a Claude"), Kestra prova anche l\'app sul telefono; se non risponde entro 10 minuti fa lei. "Kestra, informati sul progetto X su Claude" copia quello che vede nel progetto di Kestra.'),
    name,
    h('div', { class: 'row wrap' },
      h('button', { class: 'btn', onclick: () => {
        if (can) { native.claudeMode(name.value || ''); toast('Modalità Claude attiva.'); }
        else toast('Serve l\'app Kestra 2.48 o più recente.');
      } }, 'Modalità Claude'),
      h('button', { class: 'btn ghost', onclick: () => { if (!native?.openApp?.('Claude')) toast('Non trovo l\'app di Claude.'); } }, 'Apri Claude')));
}

function viewProgettiKestra() {
  if (!store.projects) { api('GET', '/projects').then(r => { store.projects = r.projects; render(); }).catch(e => toast(e.message)); return [h('p', { class: 'empty' }, 'Carico i progetti…')]; }
  const name = h('input', { placeholder: 'Nome del progetto (es. Tesi, Inglese B2, Viaggio)', 'aria-label': 'Nome del progetto' });
  const instr = h('textarea', { rows: 3, placeholder: 'Istruzioni per Kestra in questo progetto: ruolo, tono, regole, obiettivo. Puoi cambiarle quando vuoi.', 'aria-label': 'Istruzioni' });
  const active = store.state?.activeProject;
  return [
    h('div', { class: 'card' }, h('h2', {}, 'Nuovo progetto'),
      h('p', { class: 'muted small' }, 'Ogni progetto ha istruzioni sue, file che Kestra consulta, più chat e una memoria tutta sua. Puoi anche dire "Kestra, crea un progetto chiamato…".'),
      name, instr,
      h('button', { class: 'btn primary', onclick: guard(async () => {
        if (!name.value.trim()) return toast('Serve un nome.');
        const r = await api('POST', '/projects', { name: name.value, instructions: instr.value });
        store.projects = r.projects; store.projectOpen = r.id; store.projectDetail = null; render();
      }) }, 'Crea progetto')),
    ...(store.projects.length ? store.projects.map(p => h('div', { class: 'card project-card', style: 'cursor:pointer', onclick: () => { store.projectOpen = p.id; store.projectDetail = null; render(); } },
      h('div', { class: 'row' }, h('h3', { class: 'grow clip', style: 'color:var(--text)' }, p.name), active?.id === p.id ? h('span', { class: 'tag ok' }, 'aperto') : null),
      h('div', { class: 'muted small' }, `${p.chats} chat · ${p.files} file · ${p.memories} ricordi · aggiornato ${ago(p.updated)}`)))
      : [h('p', { class: 'empty' }, 'Nessun progetto ancora.')]),
  ];
}

/** Registro dei progressi del progetto: livello, lezioni, media dei quiz, errori che tornano, ultime voci. */
function viewProgressi(id, pr, set) {
  if (!pr) return h('div', { class: 'card' }, h('h2', {}, 'Progressi'),
    h('p', { class: 'muted small' }, 'Kestra scrive qui lezioni, esercizi, quiz ed errori mentre lavorate nel progetto, e riparte da qui ogni volta.'),
    h('p', { class: 'empty' }, 'Ancora niente: apri il progetto in chat e di\' "iniziamo".'));
  const stat = (label, value) => h('div', { class: 'stat' }, h('div', { class: 'num', style: 'font-size:1.3em;color:var(--text)' }, value), h('div', { class: 'muted small' }, label));
  const del = store.confirmProgress === id;
  return h('div', { class: 'card' },
    h('h2', {}, 'Progressi'),
    h('div', { class: 'row wrap', style: 'gap:18px' },
      stat('livello', pr.level || '—'), stat('lezioni', String(pr.lessons)), stat('esercizi e quiz', String(pr.exercises)), stat('media', pr.avg != null ? pr.avg + '%' : '—')),
    pr.next ? h('p', {}, h('strong', {}, 'Prossimo passo: '), pr.next) : null,
    pr.recurring.length ? h('div', {}, h('p', { class: 'muted small' }, 'Errori da ripassare'),
      h('div', { class: 'row wrap' }, pr.recurring.map(r => h('span', { class: 'tag' }, `${r.text} ×${r.n}`)))) : null,
    pr.recent.length ? h('div', { class: 'list' }, [...pr.recent].reverse().map(x => h('div', { class: 'item' },
      h('span', { class: 'muted small num' }, String(x.at).slice(5, 10).split('-').reverse().join('/')),
      h('span', { class: 'tag' }, x.kind),
      h('span', { class: 'grow' }, [x.topic, x.text].filter(Boolean).join(': ')),
      x.score != null && x.max ? h('span', { class: 'num' }, `${x.score}/${x.max}`) : null))) : null,
    h('button', { class: 'btn ' + (del ? 'danger' : 'ghost danger'), onclick: guard(async () => {
      if (!del) { store.confirmProgress = id; render(); return; }
      store.confirmProgress = null; set(await api('DELETE', `/projects/${id}/progress`)); toast('Registro azzerato.');
    }) }, del ? 'Conferma: azzera il registro' : 'Azzera registro'));
}

function viewProgetto(id) {
  const back = h('button', { class: 'btn ghost', onclick: () => { store.projectOpen = null; store.projects = null; render(); } }, '‹ Tutti i progetti');
  if (!store.projectDetail || store.projectDetail.project?.id !== id) {
    api('GET', '/projects/' + id).then(r => { store.projectDetail = r; render(); }).catch(e => { toast(e.message); store.projectOpen = null; render(); });
    return [back, h('p', { class: 'empty' }, 'Carico il progetto…')];
  }
  const d = store.projectDetail, p = d.project;
  const set = (r) => { store.projectDetail = r; render(); };
  const instr = h('textarea', { rows: 6, 'aria-label': 'Istruzioni del progetto', placeholder: 'Come deve lavorare Kestra in questo progetto?' });
  instr.value = p.instructions || '';
  const memText = h('input', { placeholder: 'Cosa deve ricordare in questo progetto?', 'aria-label': 'Nuovo ricordo del progetto' });
  const goal = h('textarea', { rows: 2, placeholder: 'Un lavoro lungo da fare in background con il contesto del progetto', 'aria-label': 'Compito del progetto' });
  const fileInput = h('input', { type: 'file', multiple: true, style: 'display:none', accept: '.txt,.md,.csv,.json,.pdf,.html,.js,.py,.kt,.java,text/*,application/pdf' });
  fileInput.addEventListener('change', guard(async () => {
    for (const f of [...(fileInput.files || [])].slice(0, 6)) {
      toast(`Carico ${f.name}…`);
      set(await api('POST', `/projects/${id}/files`, await readFileForProject(f)));
    }
  }));
  const del = store.confirmDelete === id;
  return [
    h('div', { class: 'row' }, back),
    h('div', { class: 'card' },
      h('div', { class: 'row' }, h('h2', { class: 'grow clip' }, p.name),
        h('button', { class: 'btn primary', onclick: guard(() => enterProject(id)) }, d.active?.id === id ? 'Torna alla chat' : 'Apri in chat')),
      h('p', { class: 'muted small' }, `${d.chats.length} chat · ${d.files.length} file · ${d.memories.length} ricordi · ${d.jobs.length} compiti`)),
    h('div', { class: 'card' }, h('h2', {}, 'Istruzioni'),
      h('p', { class: 'muted small' }, 'Valgono in ogni chat del progetto, come le istruzioni di un progetto Claude.'),
      instr, h('button', { class: 'btn primary', onclick: guard(async () => { set(await api('POST', '/projects/' + id, { instructions: instr.value })); toast('Istruzioni salvate.'); }) }, 'Salva istruzioni')),
    viewProgressi(id, d.progress, set),
    h('div', { class: 'card' },
      h('div', { class: 'row' }, h('h2', { class: 'grow' }, 'File'), h('button', { class: 'btn', onclick: () => fileInput.click() }, '+ Aggiungi file'), fileInput),
      h('p', { class: 'muted small' }, 'Kestra li consulta da sola: interi se sono piccoli, altrimenti solo le parti che servono alla domanda. I PDF vengono letti una volta e salvati come testo.'),
      d.files.length ? h('div', { class: 'list' }, d.files.map(f => h('div', { class: 'item' },
        h('span', { class: 'grow clip' }, f.name), h('span', { class: 'muted small num' }, `${Math.max(1, Math.round(f.size / 1024))} KB`),
        h('button', { class: 'btn ghost small', title: 'Il file diventa le istruzioni del progetto', onclick: guard(async () => { toast('Leggo il file…'); set(await api('POST', `/projects/${id}/files/${f.id}`)); toast('Istruzioni prese dal file.'); }) }, 'Usa come istruzioni'),
        h('button', { class: 'btn icon ghost danger', 'aria-label': 'Elimina ' + f.name, onclick: guard(async () => set(await api('DELETE', `/projects/${id}/files/${f.id}`))) }, icon(ICONS.trash)))))
        : h('p', { class: 'empty' }, 'Nessun file.')),
    h('div', { class: 'card' },
      h('div', { class: 'row' }, h('h2', { class: 'grow' }, 'Chat'), h('button', { class: 'btn', onclick: guard(() => enterProject(id, { newChat: true })) }, '+ Nuova chat')),
      d.chats.length ? h('div', { class: 'list' }, d.chats.map(c => h('div', { class: 'item' },
        h('button', { class: 'btn ghost grow', style: 'text-align:left;justify-content:flex-start;min-width:0', onclick: guard(() => enterProject(id, { chatId: c.id })) },
          h('span', { class: 'clip' }, c.title || 'Nuova chat')),
        h('span', { class: 'muted small num' }, `${c.messages} msg · ${ago(c.updated).slice(5)}`),
        h('button', { class: 'btn icon ghost danger', 'aria-label': 'Elimina chat', onclick: guard(async () => { set(await api('DELETE', `/projects/${id}/chats/${c.id}`)); await refresh(); }) }, icon(ICONS.trash)))))
        : h('p', { class: 'empty' }, 'Ancora nessuna chat: aprila e scrivi o parla.')),
    h('div', { class: 'card' }, h('h2', {}, 'Memoria del progetto'),
      h('p', { class: 'muted small' }, 'Quello che Kestra impara qui resta qui: non entra nelle altre conversazioni.'),
      h('div', { class: 'row wrap' }, memText, h('button', { class: 'btn primary', onclick: guard(async () => { if (!memText.value.trim()) return; set(await api('POST', `/projects/${id}/memory`, { text: memText.value })); }) }, 'Salva')),
      d.memories.length ? h('div', { class: 'list' }, d.memories.map(m => h('div', { class: 'item' }, h('span', { class: 'grow' }, m.text),
        h('button', { class: 'btn icon ghost danger', 'aria-label': 'Dimentica', onclick: guard(async () => set(await api('DELETE', `/projects/${id}/memory/${m.id}`))) }, icon(ICONS.trash)))))
        : h('p', { class: 'empty' }, 'Ancora nessun ricordo.')),
    h('div', { class: 'card' }, h('h2', {}, 'Compiti del progetto'),
      goal, h('button', { class: 'btn primary', onclick: guard(async () => { if (!goal.value.trim()) return; set(await api('POST', `/projects/${id}/jobs`, { goal: goal.value })); toast('Compito avviato: ti avviso a lavoro finito.'); }) }, 'Avvia compito'),
      d.jobs.length ? h('div', { class: 'list' }, d.jobs.map(j => h('div', { class: 'item' }, h('span', { class: 'grow clip' }, j.title), jobTag(j)))) : null),
    h('div', { class: 'card' },
      h('button', { class: 'btn ' + (del ? 'danger' : 'ghost danger'), onclick: guard(async () => {
        if (!del) { store.confirmDelete = id; render(); return; }
        const r = await api('DELETE', '/projects/' + id);
        store.confirmDelete = null; store.projectOpen = null; store.projects = r.projects; store.state = r.state; await loadHistory(); render();
        toast('Progetto eliminato.');
      }) }, del ? 'Conferma: elimina progetto, file, chat e memoria' : 'Elimina progetto')),
  ];
}

// ------------------------------------------------------------------ altro

const SUBS = [['storico', 'Storico'], ['mente', 'Mente'], ['dispositivi', 'Dispositivi'], ['memoria', 'Memoria'], ['modelli', 'Modelli'], ['profilo', 'Profilo'], ['impostazioni', 'Impostazioni']];

function viewAltro() {
  const bar = h('div', { class: 'subtabs' }, SUBS.map(([id, label]) => h('button', { class: 'btn' + (store.sub === id ? ' primary' : ''), 'aria-pressed': String(store.sub === id), onclick: () => go('altro', id) }, label)));
  const body = { storico: viewStorico, mente: viewMente, dispositivi: viewDispositivi, memoria: viewMemoria, modelli: viewModelli, profilo: viewProfilo, impostazioni: viewImpostazioni }[store.sub]();
  return [bar, ...body];
}

function viewDispositivi() {
  if (!store.devices) { api('GET', '/devices').then(d => { store.devices = d; render(); }).catch(e => toast(e.message)); return [h('p', { class: 'empty' }, 'Carico i dispositivi connessi…')]; }
  const devs = store.devices.devices || [];
  const hist = store.devices.history || [];
  const reload = async () => { store.devices = await api('GET', '/devices'); render(); };
  const sendPc = guard(async (kind, target) => {
    await api('POST', '/devices/command', { targetDevice: 'desktop', kind, target });
    toast(`Comando inviato al PC: ${target}`);
    await reload();
  });
  const customApp = h('input', { placeholder: 'Programma o URL da aprire sul PC (es. Chrome, code, https://...)', style: 'flex:1;min-width:190px' });
  return [
    h('div', { class: 'card' },
      h('div', { class: 'row' }, h('h2', { class: 'grow' }, 'Dispositivi collegati'), h('button', { class: 'btn', onclick: guard(reload) }, 'Aggiorna')),
      h('p', { class: 'muted small' }, 'Controlla da qui o con la voce ("Kestra, apri Chrome sul PC", "metti in pausa sul PC") sia lo smartphone sia il computer desktop.'),
      devs.length ? h('div', { class: 'list' }, devs.map(d => {
        const m = d.metrics || {};
        return h('div', { class: 'item' },
          h('div', { class: 'grow' },
            h('div', {}, h('b', {}, d.name), ' · ', h('span', { class: 'muted small' }, d.platform || d.kind)),
            h('div', { class: 'muted small num' }, [
              m.cpu ? `CPU ${Math.round(m.cpu)}%` : '',
              m.ram ? `RAM ${Math.round(m.ram)}%` : '',
              m.battery != null ? `Batteria ${Math.round(m.battery)}%` : '',
              m.activeWindow ? `Attivo: ${m.activeWindow}` : '',
            ].filter(Boolean).join(' · ') || 'Pronto')),
          h('span', { class: 'tag ' + (d.online ? 'ok' : 'warn') }, d.online ? '● Online' : '○ Offline'));
      })) : h('p', { class: 'empty' }, 'Nessun PC Desktop ancora connesso. Avvia desktop/Avvia_Jarvis_PC.bat sul computer per collegarlo.')),
    h('div', { class: 'card' }, h('h2', {}, 'Controllo rapido PC Desktop'),
      h('div', { class: 'row wrap' },
        [['Apri Chrome', 'open_app', 'chrome'], ['Apri VS Code', 'open_app', 'code'], ['Esplora File', 'open_app', 'explorer'], ['Terminale', 'open_app', 'powershell'], ['Play / Pausa', 'system', 'play_pause'], ['Volume +', 'system', 'vol_up'], ['Volume -', 'system', 'vol_down'], ['Blocca PC', 'system', 'lock']].map(([lbl, k, t]) =>
          h('button', { class: 'btn', onclick: () => sendPc(k, t) }, lbl))),
      h('div', { class: 'row wrap', style: 'margin-top:8px' },
        customApp,
        h('button', { class: 'btn primary', onclick: () => {
          const v = customApp.value.trim();
          if (!v) return;
          sendPc(/^https?:\/\//i.test(v) ? 'open_url' : 'open_app', v);
          customApp.value = '';
        } }, 'Esegui su PC'))),
    hist.length ? h('div', { class: 'card' }, h('h2', {}, 'Ultimi comandi multi-dispositivo'),
      h('div', { class: 'list' }, hist.slice(0, 8).map(c => h('div', { class: 'item' },
        h('span', { class: 'tag' }, c.targetDevice),
        h('span', { class: 'grow small' }, `${c.kind}: ${c.target}`))))) : null,
  ];
}

function viewStorico() {
  const s = store.state, b = s.balance;
  return [
    b ? h('div', { class: 'card' }, h('h2', {}, `Dal ${dateLabel(b.startDate)}`),
      h('div', { class: 'stats' },
        h('div', { class: 'stat' }, h('span', { class: 'muted small' }, 'Deficit totale'), h('b', {}, fmt(b.cumulativeDeficitVsMaintenance) + ' kcal')),
        h('div', { class: 'stat' }, h('span', { class: 'muted small' }, 'Perdita stimata'), h('b', {}, b.estimatedWeightLossKg.toFixed(2) + ' kg')),
        h('div', { class: 'stat' }, h('span', { class: 'muted small' }, 'Sulla bilancia'), h('b', {}, b.actualWeightLossKg == null ? '—' : (b.actualWeightLossKg >= 0 ? '-' : '+') + Math.abs(b.actualWeightLossKg).toFixed(1) + ' kg')),
        h('div', { class: 'stat' }, h('span', { class: 'muted small' }, 'Media netta'), h('b', {}, fmt(b.avgNetKcalPerDay) + ' kcal')),
        h('div', { class: 'stat' }, h('span', { class: 'muted small' }, 'Deficit medio'), h('b', {}, fmt(b.avgDeficitPerDay) + ' kcal')),
        h('div', { class: 'stat' }, h('span', { class: 'muted small' }, 'Passi medi'), h('b', {}, fmt(b.avgStepsPerDay))))) : null,
    h('div', { class: 'card' }, h('h2', {}, 'Ultimi 30 giorni'),
      h('div', { class: 'list' }, s.days.map(d => h('div', { class: 'item' },
        h('div', { class: 'grow' }, h('div', {}, dateLabel(d.date)), h('div', { class: 'muted small num' }, `P${d.protein} C${d.carbs} G${d.fat} · ${fmt(d.steps)} passi${d.burned ? ` · ${fmt(d.burned)} kcal attività` : ''}`)),
        h('span', { class: 'num' }, fmt(d.kcal) + ' kcal'))))),
    s.diary.weights.length ? h('div', { class: 'card' }, h('h2', {}, 'Pesate'),
      h('div', { class: 'list' }, [...s.diary.weights].sort((a, b2) => (a.date < b2.date ? 1 : -1)).slice(0, 20).map(w => h('div', { class: 'item' }, h('span', { class: 'grow' }, dateLabel(w.date)), h('span', { class: 'num' }, w.kg + ' kg'))))) : null,
  ];
}

const RING_NAMES = ['interno', 'medio', 'esterno'];
const ringName = (r) => RING_NAMES[r] || `livello ${r + 1}`;

/** Come Jarvis archivia e usa i contesti: blocchi piccoli, uno per dipartimento, argomento o riassunto. */
function viewMente() {
  if (!store.mind) { api('GET', '/mind').then(m => { store.mind = m; render(); }).catch(e => toast(e.message)); return [h('p', { class: 'empty' }, 'Carico la mente di Kestra…')]; }
  const m = store.mind;
  const chip = (text, cls = '') => h('span', { class: 'tag ' + cls }, text);
  const topicTree = (topics) => {
    const top = topics.filter(t => !t.parent || !topics.some(p => p.name === t.parent));
    return h('div', { class: 'chips' }, top.map(t => {
      const subs = topics.filter(s => s.parent === t.name);
      return h('span', { class: 'chip' }, t.label, subs.length ? h('span', { class: 'muted' }, ' › ' + subs.map(s => s.label).join(', ')) : null);
    }));
  };
  return [
    viewPensieri(),
    h('div', { class: 'card' }, h('h2', {}, 'Come lavora'),
      h('div', { class: 'blocks' },
        h('div', { class: 'block' }, h('b', {}, 'Nucleo'), h('span', { class: 'muted small' }, 'Personalità, umore e il tuo profilo: sempre presenti.')),
        h('div', { class: 'block' }, h('b', {}, 'Dipartimenti'), h('span', { class: 'muted small' }, 'Un cassetto per area. Entra nel contesto solo se ne parli.')),
        h('div', { class: 'block' }, h('b', {}, 'Riassunti'), h('span', { class: 'muted small' }, 'Le conversazioni lunghe diventano un riassunto breve.')),
        h('div', { class: 'block' }, h('b', {}, 'Compiti'), h('span', { class: 'muted small' }, 'Lavori lunghi a passi, ognuno con un contesto pulito.')),
        h('div', { class: 'block' }, h('b', {}, 'Progetti'), h('span', { class: 'muted small' }, 'Istruzioni, file, chat e memoria propri: entrano solo quando ci sei dentro.')),
        h('div', { class: 'block' }, h('b', {}, 'Pulizia'), h('span', { class: 'muted small' }, 'Ogni giorno i ricordi doppi diventano uno. I ricordi entrano per pertinenza.')))),
    h('div', { class: 'card' }, h('h2', {}, 'Nel contesto adesso'),
      m.active.length ? h('div', { class: 'chips' }, m.active.map(a => chip(a, 'ok'))) : h('p', { class: 'muted small' }, 'Solo il nucleo: nessun dipartimento aperto.')),
    contextCard(m),
    h('div', { class: 'card' }, h('h2', {}, 'Cosa ho imparato dalle tue correzioni'),
      (m.lessons || []).length ? h('div', { class: 'list' }, m.lessons.map(l => h('div', { class: 'item' }, h('span', { class: 'grow small' }, l.rule),
        h('button', { class: 'btn icon ghost danger', 'aria-label': 'Dimentica questa regola', onclick: guard(async () => { await api('DELETE', '/lessons/' + l.id); store.mind = null; render(); }) }, icon(ICONS.trash)))))
        : h('p', { class: 'muted small' }, 'Ancora niente. Quando mi correggi ("no, intendevo…") ricavo una regola e la uso le volte dopo.')),
    h('div', { class: 'card' }, h('h2', {}, 'Automazioni sul telefono'),
      h('p', { class: 'muted small' }, 'Percorsi autonomi generati in automatico quando chiedi a Kestra di usare un\'app (nodi verdi/viola sulla sfera).'),
      (m.automations && m.automations.length)
        ? h('div', { class: 'chips' }, m.automations.map(a => chip(a.label, 'ok')))
        : h('p', { class: 'muted small' }, 'Nessuna automazione attiva.')),
    h('div', { class: 'card' }, h('h2', {}, 'Dipartimenti'),
      h('p', { class: 'muted small' }, 'Dal più interno (personale, leggero, usato spesso) al più esterno (pesante, accessorio, raro).'),
      m.departments.length ? h('div', { class: 'blocks' }, m.departments.map(d => h('div', { class: 'block' },
        h('b', { style: 'overflow-wrap:anywhere' }, d.label), chip(ringName(d.ring)),
        h('span', { class: 'muted small' }, `${d.entries} ${d.entries === 1 ? 'ricordo' : 'ricordi'} · ${d.topics.length} ${d.topics.length === 1 ? 'argomento' : 'argomenti'} · usato ${d.uses}`),
        d.description ? h('span', { class: 'muted small clip' }, d.description) : null,
        d.topics.length ? topicTree(d.topics) : null)))
        : h('p', { class: 'empty' }, 'Nessun dipartimento ancora.'),
      m.core.length ? h('div', { class: 'chips', style: 'margin-top:8px' }, m.core.map(c => chip(`${c.label} · ${c.count} · ${ringName(c.ring)}`))) : null),
    h('div', { class: 'card' }, h('h2', {}, 'Riassunti delle conversazioni'),
      m.summaries.length ? h('div', { class: 'blocks' }, m.summaries.map(s => h('details', { class: 'block' },
        h('summary', {}, h('span', { class: 'muted small num' }, (s.updated || '').slice(0, 16).replace('T', ' ')), ' ', s.summary.slice(0, 90) + (s.summary.length > 90 ? '…' : '')),
        h('p', { class: 'small' }, s.summary))))
        : h('p', { class: 'muted small' }, 'Ancora nessuna conversazione abbastanza lunga da riassumere.')),
    m.jobs.length ? h('div', { class: 'card' }, h('h2', {}, 'Progetti e compiti'),
      h('div', { class: 'chips' }, m.jobs.map(j => chip(`${j.title} · ${j.status} · ${j.steps} passi`, j.status === 'done' ? 'ok' : j.status === 'failed' ? 'bad' : '')))) : null,
  ];
}

/** Cosa è entrato nel contesto dell'ultima risposta: sezioni con il loro peso, ricordi, file del progetto, cosa è rimasto fuori. */
function contextCard(m) {
  const c = m.context;
  if (!c) return h('div', { class: 'card' }, h('h2', {}, 'Ultima risposta'), h('p', { class: 'muted small' }, 'Ancora nessuna risposta del modello da mostrare.'));
  const total = Math.max(1, (c.sections || []).reduce((n, s) => n + s.tokens, 0));
  const pct = Math.min(100, Math.round(((c.used || total) / Math.max(1, c.budget || total)) * 100));
  return h('div', { class: 'card' },
    h('div', { class: 'row' }, h('h2', { class: 'grow' }, 'Ultima risposta: cosa ho usato'), h('span', { class: 'tag' }, String(c.model || '').split(':').pop() || '—')),
    h('p', { class: 'muted small' }, `${ago(c.at)} · ${c.project ? 'progetto "' + c.project.project + '"' : 'chat principale'} · ${c.history || 0} messaggi recenti · ${c.recalled || 0} ricordi pertinenti trovati`),
    h('div', { class: 'row', style: 'gap:8px' }, h('div', { class: 'bar grow' }, h('i', { style: `width:${pct}%` })), h('span', { class: 'num small' }, `${fmt(c.used)} / ${fmt(c.budget)} token`)),
    h('div', { class: 'list', style: 'margin-top:6px' }, (c.sections || []).map(s => h('div', { class: 'item', style: 'padding:4px 0' },
      h('span', { class: 'grow small clip' }, s.name),
      h('div', { class: 'bar', style: 'width:70px' }, h('i', { style: `width:${Math.max(3, Math.round(s.tokens / total * 100))}%` })),
      h('span', { class: 'muted small num', style: 'width:52px;text-align:right' }, fmt(s.tokens))))),
    c.project?.files?.length ? h('p', { class: 'small' }, 'File del progetto: ' + c.project.files.join(', ')) : null,
    c.dropped?.length ? h('p', { class: 'muted small' }, 'Rimasto fuori per spazio: ' + c.dropped.join(', ')) : null,
    c.memories?.length ? h('details', {}, h('summary', { class: 'small' }, `Ricordi entrati (${c.memories.length})`), h('div', { class: 'list' }, c.memories.map(x => h('div', { class: 'item small' }, x)))) : null,
    (m.consolidation || []).length ? h('p', { class: 'muted small' }, 'Pulizia della memoria: ' + m.consolidation.map(x => `${x.day.slice(5)} ${x.merged ? x.merged + ' uniti' : 'niente da unire'}`).join(' · ')) : null,
    (m.improvements || []).length ? h('details', {}, h('summary', { class: 'small' }, `Migliorie richieste (${m.improvements.length})`), h('div', { class: 'list' }, m.improvements.map(x => h('div', { class: 'item small' }, x.text)))) : null,
    (m.ignoredHeard || []).length ? h('details', {}, h('summary', { class: 'small' }, 'Frasi ignorate (TV, altre persone)'), h('div', { class: 'list' }, m.ignoredHeard.map(x => h('div', { class: 'item small muted' }, x.text)))) : null);
}

function viewMemoria() {
  if (!store.memory) { api('GET', '/memory').then(m => { store.memory = m; render(); }).catch(e => toast(e.message)); return [h('p', { class: 'empty' }, 'Carico la memoria…')]; }
  const mod = h('input', { placeholder: 'Modulo (es. lavoro)', 'aria-label': 'Modulo', style: 'max-width:170px', list: 'mods' });
  const text = h('input', { placeholder: 'Cosa deve ricordare Kestra?', 'aria-label': 'Ricordo' });
  const reload = async () => { store.memory = await api('GET', '/memory'); render(); };
  return [
    h('div', { class: 'card' }, h('h2', {}, 'Memoria a moduli'),
      h('p', { class: 'muted' }, 'Kestra crea un modulo per ogni attività o argomento e lo riapre solo quando serve. Qui puoi aggiungere o cancellare ricordi a mano.'),
      h('datalist', { id: 'mods' }, store.memory.modules.map(m => h('option', { value: m.name }))),
      h('div', { class: 'row wrap' }, mod, text, h('button', { class: 'btn primary', onclick: guard(async () => { if (!text.value.trim()) return; await api('POST', '/memory', { module: mod.value || 'generale', text: text.value }); await reload(); }) }, 'Salva'))),
    store.memory.modules.length ? store.memory.modules.map(m => h('div', { class: 'card' },
      h('div', { class: 'row' }, h('h2', { class: 'grow' }, m.name), h('span', { class: 'tag' }, m.entries + ' ricordi')),
      m.description ? h('p', { class: 'muted' }, m.description) : null,
      h('div', { class: 'list' }, store.memory.entries.filter(e => e.module === m.name).map(e => h('div', { class: 'item' },
        h('span', { class: 'grow' }, e.text),
        h('button', { class: 'btn icon ghost danger', 'aria-label': 'Dimentica', onclick: guard(async () => { await api('DELETE', '/memory/' + e.id); await reload(); }) }, icon(ICONS.trash)))))))
      : [h('p', { class: 'empty' }, 'Ancora nessun ricordo. Prova a dire: "Kestra, ricordati che…".')],
  ];
}

function viewModelli() {
  if (!store.models) { api('GET', '/models').then(m => { store.models = m; render(); }).catch(e => toast(e.message)); return [h('p', { class: 'empty' }, 'Carico i modelli…')]; }
  const m = store.models;
  const reload = async () => { store.models = await api('GET', '/models'); render(); };
  const editor = h('textarea', { rows: 8, 'aria-label': 'Elenco modelli in JSON', spellcheck: 'false', style: 'font-family:ui-monospace,monospace;font-size:.8rem' });
  editor.value = JSON.stringify(m.models.map(x => ({ provider: x.provider, model: x.model, tiers: x.tiers, ctx: x.ctx, ...x.limits, free: x.free, prio: x.prio, ...(x.q ? { q: x.q } : {}) })), null, 1);
  const L = m.local || {};
  const localCard = h('div', { class: 'card' },
    h('div', { class: 'row' }, h('h2', { class: 'grow' }, 'Server locale'),
      h('span', { class: 'tag ' + (L.up ? 'ok' : (L.configured ? 'warn' : '')) }, L.up ? '● acceso' : (L.configured ? '○ spento' : '○ non configurato'))),
    h('p', { class: 'muted' }, !L.configured
      ? 'Aggiungi su Cloudflare il segreto LOCAL_BRAIN_URL (indirizzo https del tunnel verso il tuo PC): quando il server locale è acceso, risponde solo lui.'
      : L.up ? `Risponde SOLO il modello locale (${L.model}${L.mode ? ' · ' + L.mode : ''}). I modelli cloud qui sotto restano di riserva.`
        : `Server locale non raggiungibile${L.lastError ? ' (' + L.lastError + ')' : ''}: per ora rispondono i modelli cloud.`));
  return [
    localCard,
    h('div', { class: 'card' }, h('h2', {}, 'Provider'),
      h('p', { class: 'muted' }, 'Le chiavi si impostano come segreti su Cloudflare. Kestra usa solo i provider con la chiave e cambia modello all\'80% del limite.'),
      h('div', { class: 'row wrap' }, m.providers.map(p => h('span', { class: 'tag ' + (p.configured ? 'ok' : '') , title: p.env }, (p.configured ? '● ' : '○ ') + p.name)))),
    h('div', { class: 'card' }, h('div', { class: 'row' }, h('h2', { class: 'grow' }, 'Modelli'), h('button', { class: 'btn', onclick: guard(async () => { await api('POST', '/models/unblock'); await reload(); toast('Pause azzerate.'); }) }, 'Riattiva tutti')),
      h('div', { class: 'list' }, m.models.filter(x => x.configured).map(x => h('div', { class: 'item' },
        h('div', { class: 'grow' }, h('div', { class: 'clip' }, x.model), h('div', { class: 'muted small' }, `${x.provider} · ${x.tiers.map(t => t === 'deep' ? 'deep (solo compiti)' : t).join(', ')}${x.q ? ' · qualità ' + x.q : ''} · oggi ${x.requestsToday} richieste${x.lastError ? ' · ' + x.lastError.slice(0, 60) : ''}`)),
        x.blockedForSec ? h('span', { class: 'tag bad' }, 'in pausa ' + (x.blockedForSec > 3600 ? Math.round(x.blockedForSec / 3600) + ' h' : Math.ceil(x.blockedForSec / 60) + ' min'))
          : h('span', { class: 'tag ' + (x.load >= 80 ? 'warn' : 'ok') }, x.load + '%'))),
        m.models.some(x => x.configured) ? null : h('p', { class: 'empty' }, 'Nessuna chiave API configurata sul server.'))),
    m.events.length ? h('div', { class: 'card' }, h('h2', {}, 'Registro'), h('div', { class: 'list' }, m.events.slice(0, 15).map(e => h('div', { class: 'item' },
      h('span', { class: 'tag ' + (e.kind === 'error' ? 'bad' : '') }, e.kind), h('span', { class: 'grow small pre' }, e.text), h('span', { class: 'muted small num' }, e.at.slice(5).replace('T', ' ')))))) : null,
    h('div', { class: 'card' }, h('details', {}, h('summary', {}, 'Modifica l\'elenco dei modelli (avanzato)'),
      h('p', { class: 'muted', style: 'margin:8px 0' }, 'Se un provider cambia nome a un modello, lo corregga qui: vale subito, senza aggiornare nulla.'),
      editor,
      h('div', { class: 'row', style: 'margin-top:8px' },
        h('button', { class: 'btn primary', onclick: guard(async () => { let list; try { list = JSON.parse(editor.value); } catch { return toast('JSON non valido.'); } await api('PUT', '/models', { models: list }); await reload(); toast('Elenco salvato.'); }) }, 'Salva'),
        h('button', { class: 'btn', onclick: guard(async () => { await api('PUT', '/models', { reset: true }); await reload(); toast('Elenco predefinito ripristinato.'); }) }, 'Ripristina predefiniti')))),
  ];
}

function viewProfilo() {
  const p = store.state.diary.profile;
  const t = store.state.today || {};
  const f = {};
  let nowKg = null;
  const field = (key, label, attrs = {}) => h('label', { class: 'field' }, label, f[key] = h('input', { value: p[key] ?? '', ...attrs }));
  const select = (key, label, options) => h('label', { class: 'field' }, label, f[key] = h('select', {}, options.map(([v, l]) => { const o = h('option', { value: v }, l); o.selected = String(p[key]) === String(v); return o; })));
  return [h('div', { class: 'card' }, h('h2', {}, 'Profilo'),
    h('div', { class: 'row wrap' }, field('name', 'Nome'), field('birthDate', 'Data di nascita', { type: 'date' }), select('sex', 'Sesso', [['M', 'Maschio'], ['F', 'Femmina']])),
    h('div', { class: 'row wrap' }, field('heightCm', 'Altezza (cm)', { type: 'number', inputmode: 'decimal' }), field('weightKg', 'Peso iniziale (kg)', { type: 'number', step: '0.1', inputmode: 'decimal' }), field('targetWeightKg', 'Peso obiettivo (kg)', { type: 'number', step: '0.1', inputmode: 'decimal' })),
    // Il basale si ricalcola con l'ultima pesata, non col peso iniziale: qui si vede quale peso usa e si aggiorna.
    h('div', { class: 'row wrap' }, h('label', { class: 'field' }, 'Peso di oggi (kg)', nowKg = h('input', { type: 'number', step: '0.1', inputmode: 'decimal', placeholder: t.weightKg ? String(t.weightKg) : 'kg' }))),
    t.bmr ? h('p', { class: 'muted' }, `Metabolismo basale ${fmt(t.bmr)} kcal · mantenimento ~${fmt(t.maintenance)} kcal, calcolati su ${String(t.weightKg).replace('.', ',')} kg${t.weightDate ? ` (pesata del ${t.weightDate.split('-').reverse().join('/')})` : ''}.`) : null,
    h('div', { class: 'row wrap' }, select('goal', 'Obiettivo', [['dimagrire', 'Dimagrire'], ['mantenere', 'Mantenere'], ['massa', 'Massa']]),
      select('weeklyChangeKg', 'Ritmo (kg a settimana)', [[0.25, '0,25'], [0.5, '0,5'], [0.75, '0,75'], [1, '1']]),
      select('activityLevel', 'Attività', [['sedentario', 'Sedentario'], ['leggero', 'Leggero'], ['moderato', 'Moderato'], ['attivo', 'Attivo'], ['molto attivo', 'Molto attivo']])),
    field('foodLikes', 'Cibi che ama'), field('foodDislikes', 'Cibi da evitare'), field('dietNotes', 'Note (es. vegetariano, orari, budget)'),
    h('button', { class: 'btn primary', onclick: guard(async () => {
      const profile = Object.fromEntries(Object.entries(f).map(([k, el]) => [k, el.value]));
      const currentWeightKg = Number(String(nowKg?.value || '').replace(',', '.')) || undefined;
      store.state = (await api('PUT', '/profile', { profile, currentWeightKg })).state; render(); toast(currentWeightKg ? 'Profilo e pesata di oggi salvati.' : 'Profilo salvato.');
    }) }, 'Salva'))];
}

/** Prova completa con i modelli veri, in un database a parte: come si comporta Kestra su progetti, lezioni, memoria, ricerca. */
function viewAutotest() {
  const t = store.autotest || (store.autotest = { running: false, results: [], step: 0, total: 0, loaded: false });
  if (!t.loaded) {
    t.loaded = true;
    api('GET', '/autotest').then(r => { if (!t.running && r.report) { t.results = r.report.results || []; t.at = r.report.at; } t.total = (r.scenarios || []).length; render(); }).catch(() => {});
  }
  const run = guard(async () => {
    t.running = true; t.results = []; t.at = new Date().toISOString(); render();
    try {
      for (let i = 0; ; i++) {
        t.step = i; render();
        const r = await api('POST', '/autotest', { step: i });
        t.total = r.total;
        if (r.done || !r.result) break;
        t.results.push(r.result); render();
      }
    } finally { t.running = false; render(); }
  });
  const passed = t.results.reduce((n, r) => n + r.passed, 0), total = t.results.reduce((n, r) => n + r.total, 0);
  return h('div', { class: 'card' }, h('h2', {}, '🧪 Prova Kestra'),
    h('p', { class: 'muted small' }, 'Prova completa con i modelli veri: calendario e spesa dalla conversazione, impegni detti in mezzo a un discorso, un progetto complesso, una lezione di inglese B2, memoria tra le chat, ricerca su internet, onestà e pensiero di fondo. Gira in un database a parte: i tuoi dati non si toccano. Ci vogliono 2-4 minuti e qualche richiesta ai modelli gratuiti.'),
    h('button', { class: 'btn primary', disabled: t.running, onclick: run }, t.running ? `Prova ${t.step + 1} di ${t.total || '…'} in corso…` : 'Avvia la prova'),
    t.results.length ? h('p', {}, h('b', {}, `${passed} controlli su ${total} superati`), t.at ? h('span', { class: 'muted small' }, ' · ' + ago(t.at)) : null) : null,
    ...t.results.map(r => h('details', { open: r.passed < r.total },
      h('summary', {}, `${r.passed === r.total ? '✅' : '⚠️'} ${r.title} (${r.passed}/${r.total}, ${Math.round(r.ms / 1000)} s)`),
      h('div', { class: 'list' }, r.checks.map(c => h('div', { class: 'item small', style: 'display:block' }, (c.ok ? '✅ ' : '❌ ') + c.label, c.detail ? h('div', { class: 'muted' }, c.detail) : null))),
      h('details', {}, h('summary', { class: 'small muted' }, 'Conversazione'),
        h('div', { class: 'list' }, r.turns.map(x => h('div', { class: 'item small', style: 'display:block' },
          h('div', {}, '👤 ', x.user), h('div', {}, '🤖 ', x.reply), h('div', { class: 'muted' }, `${x.model || '—'} · ${(x.ms / 1000).toFixed(1)} s${x.actions?.length ? ' · ' + x.actions.join(', ') : ''}`))))))));
}

/** Iniziativa: quanto Kestra può avvisarti da sola, ore di silenzio, notifiche del telefono. */
function viewIniziativa() {
  if (!store.initiative) { api('GET', '/initiative').then(r => { store.initiative = r; render(); }).catch(() => {}); return h('div', { class: 'card' }, h('h2', {}, 'Iniziativa'), h('p', { class: 'empty' }, 'Carico…')); }
  const st = store.initiative.settings;
  const save = guard(async (patch) => { store.initiative.settings = (await api('POST', '/initiative', patch)).settings; render(); });
  const hours = Array.from({ length: 24 }, (_, i) => i);
  const sel = (value, onchange, label) => h('select', { 'aria-label': label, style: 'width:auto;flex:none', onchange: (e) => onchange(Number(e.target.value)) }, hours.map(x => h('option', { value: x, selected: x === value }, `${String(x).padStart(2, '0')}:00`)));
  const notifOk = native && nativeCall('notificationAccess') === true;
  return h('div', { class: 'card' }, h('h2', {}, 'Iniziativa'),
    h('p', { class: 'muted small' }, 'Kestra controlla da sola errori che si ripetono, compiti falliti, scadenze nei ricordi, obiettivi e notifiche urgenti, e ti avvisa senza che tu chieda.'),
    h('div', { class: 'row wrap' }, [['off', 'Spenta'], ['bassa', 'Bassa'], ['normale', 'Normale']].map(([v, label]) =>
      h('button', { class: 'btn' + (st.level === v ? ' primary' : ''), 'aria-pressed': String(st.level === v), onclick: () => save({ level: v }) }, label))),
    h('div', { class: 'muted small' }, st.level === 'off' ? 'Spenta: solo i messaggi urgenti arrivano lo stesso.' : st.level === 'bassa' ? 'Bassa: al massimo 3 avvisi al giorno.' : 'Normale: al massimo 8 avvisi al giorno.'),
    h('div', { class: 'row wrap', style: 'margin-top:8px' }, h('span', { class: 'small' }, 'Silenzio dalle'), sel(st.quietFrom, v => save({ quietFrom: v }), 'Inizio silenzio'), h('span', { class: 'small' }, 'alle'), sel(st.quietTo, v => save({ quietTo: v }), 'Fine silenzio')),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: st.notifications, onchange: (e) => save({ notifications: e.target.checked }) }), 'Usa le notifiche del telefono ("chi mi ha scritto?", messaggi urgenti)'),
    st.notifications ? h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: st.autoReplies !== 'mai', onchange: (e) => save({ autoReplies: e.target.checked ? 'semplici' : 'mai' }) }), 'Rispondi da sola ai messaggi semplici di persone che conosco (saluti, grazie, conferme). Lavoro, tirocinio, università, soldi, impegni e mail: sempre prima a me.') : null,
    native && typeof native.healthStatus === 'function' ? (() => {
      const hs = native.healthStatus();
      const msg = { assente: 'Battito dall\'orologio: serve l\'app Health Connect (e un orologio o braccialetto collegato a Samsung Health, Fitbit, Mi Fitness, Garmin…).', 'da-autorizzare': 'Battito dall\'orologio: Health Connect c\'è, manca il permesso.', attivo: 'Battito dall\'orologio: attivo. Se resta troppo alto o troppo basso a riposo ti avviso subito, anche di notte.' }[hs] || '';
      return h('div', { class: 'row wrap' }, h('span', { class: 'small grow' }, msg),
        hs !== 'attivo' ? h('button', { class: 'btn', onclick: () => { native.requestHealth(); setTimeout(render, 4000); } }, hs === 'assente' ? 'Installa Health Connect' : 'Consenti battito') : null);
    })() : null,
    native && typeof native.openNotificationAccess === 'function' && st.notifications ? h('div', { class: 'row wrap' },
      h('p', { class: 'grow small' }, notifOk ? 'Accesso alle notifiche attivo. I codici di verifica e le pubblicità non vengono mai salvati.' : 'Per leggere le notifiche attiva "Kestra: legge le notifiche" nelle impostazioni di Android.'),
      notifOk ? null : h('button', { class: 'btn', onclick: () => { nativeCall('openNotificationAccess'); setTimeout(render, 4000); } }, 'Attiva')) : null,
    (store.initiative.history || []).length ? h('details', {}, h('summary', { class: 'small' }, 'Ultimi avvisi'),
      h('div', { class: 'list' }, store.initiative.history.map(x => h('div', { class: 'item small' }, h('span', { class: 'muted num' }, ago(x.at).slice(5)), ' ', x.text)))) : null);
}

/** Monomythos: i post che Centro social non pubblica da solo li pubblica Kestra sul telefono. */
function viewMonomythos() {
  if (!store.social) { api('GET', '/social').then(r => { store.social = r; render(); }).catch(() => {}); return h('div', { class: 'card' }, h('h2', {}, 'Monomythos'), h('p', { class: 'empty' }, 'Carico…')); }
  const st = store.social.settings;
  const save = guard(async (patch) => { store.social.settings = (await api('POST', '/social/settings', patch)).settings; render(); });
  const check = guard(async () => { const r = await api('POST', '/social/check'); store.social = r.status; render(); toast(r.error ? 'Non riesco a leggere Centro social: ' + r.error : r.found ? `Post da pubblicare: ${r.found}.` : 'Nessun post nuovo nelle ultime 6 ore.'); });
  const name = { tiktok: 'TikTok', instagram: 'Instagram' };
  const lc = store.social.lastCheck;
  return h('div', { class: 'card' }, h('h2', {}, 'Monomythos'),
    h('p', { class: 'muted small' }, 'Quando Centro social prepara un post che non riesce a pubblicare da solo (TikTok nella posta, Instagram), Kestra lo pubblica dal telefono: video in galleria, testo giusto copiato e incollato, poi gli screenshot delle statistiche di Instagram in Centro social. Controlla alla notifica di Centro social e ogni ora, guardando le ultime 6 ore.'),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: st.enabled, onchange: (e) => save({ enabled: e.target.checked }) }), 'Controlla i post di Centro social'),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: st.auto, onchange: (e) => save({ auto: e.target.checked }) }), 'Pubblica senza chiedere (altrimenti una notifica con "Pubblica")'),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: st.pcFirst !== false, disabled: !st.auto, onchange: (e) => save({ pcFirst: e.target.checked }) }), 'Prima dal browser del PC (Chrome con Kestra Bridge), se fallisce o il PC è spento dal telefono'),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: st.stats, onchange: (e) => save({ stats: e.target.checked }) }), 'Dopo Instagram carica gli screenshot delle statistiche'),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: st.statsDaily !== false, disabled: !st.stats, onchange: (e) => save({ statsDaily: e.target.checked }) }), 'Screenshot delle statistiche anche ogni giorno, alle'),
    h('input', { type: 'time', value: st.statsAt || '21:30', disabled: !st.stats || st.statsDaily === false, 'aria-label': 'Ora delle statistiche', onchange: (e) => save({ statsAt: e.target.value }) }),
    store.social.stats?.today ? h('div', { class: 'muted small' }, `Statistiche di oggi caricate${store.social.stats.last ? ` (${store.social.stats.last.files} screenshot)` : ''}.`) : null,
    store.social.api ? h('p', { class: 'small' },
      `API ufficiali di Centro social: Instagram ${store.social.api.instagram === 'ok' ? 'collegata (pubblica da sola, Kestra non serve)' : 'non collegata (pubblica Kestra dal telefono)'} · TikTok ${store.social.api.tiktok === 'ok' ? 'collegata (il video arriva in bozza, lo finisce Kestra)' : 'non collegata'}.`) : null,
    h('p', { class: 'muted small' }, 'Se non riesce riprova da sola dopo 20 minuti, al massimo 3 volte; col telefono bloccato aspetta. Dopo la pubblicazione controlla nelle statistiche ufficiali che il video sia davvero online e ti avvisa se non lo trova.'),
    store.social.token ? null : h('p', { class: 'small' }, 'Per segnare i post come fatti e caricare le statistiche serve il Secret MONOMYTOS_TOKEN nel Worker Cloudflare (la stessa chiave GitHub di Centro social).'),
    h('div', { class: 'row wrap' }, h('button', { class: 'btn', onclick: check }, 'Controlla ora'),
      h('span', { class: 'muted small grow' }, lc ? `Ultimo controllo: ${new Date(lc.ms).toLocaleString('it-IT', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : '')),
    (store.social.pending || []).length ? h('div', { class: 'list' }, store.social.pending.map(p => h('div', { class: 'item small' }, `${name[p.platform] || p.platform}: «${p.title}»${p.tries ? ` · tentativi ${p.tries}/${store.social.maxTries || 3}${p.why ? ` (${p.why})` : ''}` : ''}`))) : null,
    (store.social.log || []).length ? h('details', {}, h('summary', { class: 'small' }, 'Ultime pubblicazioni'),
      h('div', { class: 'list' }, store.social.log.map(x => h('div', { class: 'item small' }, h('span', { class: 'muted num' }, x.at.slice(5, 16).replace('T', ' ')), ' ', x.text)))) : null);
}

/** Compiti ripetuti: Kestra li fa da sola sul telefono all'ora scelta, riprova se non riesce e dice sempre com'è andata. */
function viewRoutines() {
  if (!store.routines) { api('GET', '/routines').then(r => { store.routines = r.routines || []; render(); }).catch(() => {}); return h('div', { class: 'card' }, h('h2', {}, 'Compiti ripetuti'), h('p', { class: 'empty' }, 'Carico…')); }
  const set = (r) => { store.routines = r.routines || []; render(); };
  const form = { goal: '', time: '21:00', repeat: 'giorno', kind: 'telefono' };
  const add = guard(async () => {
    if (form.kind === 'telefono' && !form.goal.trim()) { toast('Scrivi cosa deve fare.'); return; }
    set(await api('POST', '/routines', form)); toast('Compito programmato.');
  });
  const rep = { giorno: 'ogni giorno', feriali: 'lun–ven', settimana: 'ogni settimana' };
  return h('div', { class: 'card' }, h('h2', {}, 'Compiti ripetuti'),
    h('p', { class: 'muted small' }, 'Kestra li fa da sola sul telefono all\'ora scelta (anche "ogni giorno alle 21 fai…" a voce). Se non riesce riprova fino a 3 volte e ti dice sempre com\'è andata.'),
    store.routines.length ? h('div', { class: 'list' }, store.routines.map(r => h('div', { class: 'item small row wrap' },
      h('span', { class: 'grow' }, `${rep[r.repeat] || r.repeat} alle ${r.time} — ${r.kind === 'statistiche_instagram' ? 'statistiche di Instagram in Centro social' : r.goal}`,
        r.last ? h('div', { class: 'muted' }, `Ultima volta: ${r.last.ok ? 'riuscito' : 'non riuscito'}${r.last.say ? ' · ' + r.last.say : ''}`) : null),
      h('button', { class: 'btn', onclick: guard(async () => set(await api('PATCH', '/routines/' + r.id, { enabled: !r.enabled }))) }, r.enabled ? 'Pausa' : 'Riprendi'),
      h('button', { class: 'btn', onclick: guard(async () => set(await api('DELETE', '/routines/' + r.id))) }, 'Togli')))) : h('p', { class: 'empty' }, 'Nessun compito ripetuto.'),
    h('div', { class: 'row wrap', style: 'margin-top:8px' },
      h('select', { 'aria-label': 'Tipo di compito', onchange: (e) => { form.kind = e.target.value; } },
        h('option', { value: 'telefono' }, 'Sul telefono'), h('option', { value: 'statistiche_instagram' }, 'Statistiche Instagram')),
      h('input', { class: 'grow', placeholder: 'Cosa deve fare (es. apri Joytify e metti la playlist Relax)', oninput: (e) => { form.goal = e.target.value; } }),
      h('input', { type: 'time', value: form.time, 'aria-label': 'Ora', onchange: (e) => { form.time = e.target.value; } }),
      h('select', { 'aria-label': 'Quando', onchange: (e) => { form.repeat = e.target.value; } }, Object.entries(rep).map(([v, l]) => h('option', { value: v }, l))),
      h('button', { class: 'btn primary', onclick: add }, 'Aggiungi')));
}

/** Account collegati: Gmail, agenda Google (anche quella di famiglia), Outlook delle università, documenti. */
function viewAccounts() {
  if (!store.accounts) { api('GET', '/accounts').then(r => { store.accounts = r; render(); }).catch(() => {}); return h('div', { class: 'card' }, h('h2', {}, 'Account'), h('p', { class: 'empty' }, 'Carico…')); }
  const { accounts = [], ready = {} } = store.accounts;
  const reload = async () => { store.accounts = await api('GET', '/accounts'); render(); };
  const openOut = (url) => { if (native) nativeCall('openUrl', url); else window.open(url, '_blank', 'noopener'); };
  const connect = (provider) => guard(async () => {
    const r = await api('POST', '/accounts/connect', { provider });
    openOut(r.url);
    toast('Accedi nel browser, poi torna qui: l\'account comparirà da solo.');
    let n = 0; const t = setInterval(async () => { if (++n > 20) return clearInterval(t); const before = accounts.length; await reload(); if ((store.accounts.accounts || []).length > before) { clearInterval(t); toast('Account collegato.'); } }, 6000);
  });
  const icsUrl = h('input', { type: 'url', placeholder: 'Link .ics del calendario (https o webcal)', 'aria-label': 'Link del calendario .ics' });
  const icsLabel = h('input', { type: 'text', placeholder: 'Nome (es. Lezioni Klagenfurt)', 'aria-label': 'Nome del calendario' });
  const icon = { google: 'G', microsoft: 'M', ics: '📅' };
  return h('div', { class: 'card' }, h('h2', {}, 'Account'),
    h('p', { class: 'muted small' }, 'Kestra legge posta, agende e documenti degli account collegati. Prima di inviare una mail o mettere un evento ti chiede sempre conferma. I codici di verifica non vengono mai letti ad alta voce.'),
    accounts.length ? h('div', { class: 'list' }, accounts.map(a => h('div', { class: 'item row' },
      h('span', { class: 'num' }, icon[a.provider] || '•'),
      h('div', { class: 'grow' }, h('div', {}, a.label), h('div', { class: 'muted small' }, `${a.email}${a.status === 'reconnect' ? ' · da ricollegare' : ''}`)),
      a.status === 'reconnect' && a.provider !== 'ics' ? h('button', { class: 'btn', onclick: connect(a.provider) }, 'Ricollega') : null,
      h('button', { class: 'btn ghost danger', onclick: guard(async () => { await api('DELETE', `/accounts/${encodeURIComponent(a.id)}`); await reload(); }) }, 'Scollega')))) : h('p', { class: 'empty' }, 'Nessun account collegato.'),
    h('div', { class: 'row wrap', style: 'margin-top:8px' },
      h('button', { class: 'btn primary', disabled: !ready.google || !ready.key, onclick: connect('google') }, 'Collega Google (Gmail, Calendar, Drive)'),
      h('button', { class: 'btn primary', disabled: !ready.microsoft || !ready.key, onclick: connect('microsoft') }, 'Collega Microsoft (Outlook, OneDrive)')),
    (!ready.google || !ready.microsoft || !ready.key) ? h('p', { class: 'muted small' }, `Per attivare i pulsanti mancano su Cloudflare: ${[!ready.key && 'ACCOUNTS_KEY', !ready.google && 'GOOGLE_CLIENT_ID e GOOGLE_CLIENT_SECRET', !ready.microsoft && 'MS_CLIENT_ID e MS_CLIENT_SECRET'].filter(Boolean).join(', ')}. Le istruzioni sono in docs/ACCOUNT.md.`) : null,
    h('details', {}, h('summary', { class: 'small' }, 'L\'università non permette il collegamento? Aggiungi il calendario con un link'),
      h('p', { class: 'muted small' }, 'In Outlook sul web: Impostazioni › Calendario › Calendari condivisi › Pubblica un calendario › copia il link ICS. Kestra lo legge soltanto.'),
      icsUrl, icsLabel,
      h('button', { class: 'btn', disabled: !ready.key, onclick: guard(async () => { await api('POST', '/accounts/ics', { url: icsUrl.value.trim(), label: icsLabel.value.trim() }); await reload(); toast('Calendario aggiunto.'); }) }, 'Aggiungi calendario')));
}

function viewImpostazioni() {
  const cfg = nativeJson('getConfig');
  const toggle = (label, key, method) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: cfg[key], onchange: (e) => { nativeCall(method, e.target.checked); setTimeout(render, 300); } }), label);
  return [
    native && cfg ? h('div', { class: 'card' }, h('h2', {}, 'Telefono'),
      toggle('Ascolto continuo di "Kestra" (anche a schermo spento)', 'listening', 'setListening'),
      toggle('Leggi le risposte ad alta voce', 'speakReplies', 'setSpeakReplies'),
      toggle('Lascia il microfono alle altre app (Gemini, vocali, chiamate)', 'micGuard', 'setMicGuard'),
      cfg.batterySaver === undefined ? null : toggle('Risparmio batteria (pausa microfono a schermo spento)', 'batterySaver', 'setBatterySaver'),
      cfg.strongWake === undefined ? null : h('div', {},
        toggle('Riconoscimento forte di "Kestra" (offline, ascolta solo il suo nome)', 'strongWake', 'setStrongWake'),
        h('div', { class: 'muted small' }, cfg.strongWakeReady
          ? 'Sente il nome anche da lontano e con la musica accesa; dopo il bip di\' la richiesta.'
          : 'Non disponibile su questo telefono: uso il riconoscimento di Android.'),
        cfg.strongWakeInfo ? h('div', { class: 'muted small' }, 'Stato: ' + cfg.strongWakeInfo) : null),
      h('div', {}, h('div', { class: 'small' }, 'Sensibilità quando lo chiama'),
        h('div', { class: 'row wrap' }, [['Bassa', 0.2, 'solo "Ehi Kestra" all\'inizio'], ['Media', 0.5, 'consigliata'], ['Alta', 0.85, 'risponde anche a nomi simili']].map(([label, v, hint]) =>
          h('button', { class: 'btn' + (Math.abs((cfg.sensitivity ?? 0.5) - v) < 0.2 ? ' primary' : ''), title: hint, onclick: () => { nativeCall('setSensitivity', v); setTimeout(render, 200); } }, label))),
        h('div', { class: 'muted small' }, (cfg.sensitivity ?? 0.5) < 0.35 ? 'Bassa: risponde solo se inizi con "Kestra" o "Ehi Kestra".' : (cfg.sensitivity ?? 0.5) > 0.7 ? 'Alta: capisce anche "Jervis", "Giarvis" e il nome in mezzo alla frase.' : 'Media: il nome all\'inizio o alla fine; in mezzo al discorso decide dal contesto.')),
      h('div', { class: 'row wrap' },
        h('p', { class: 'grow' }, nativeCall('phoneControlStatus') === true
          ? 'Kestra può usare il telefono al posto tuo (tocca, scrive, legge). Si ferma prima di inviare, pagare o eliminare cose non richieste.'
          : 'Per far usare il telefono a Kestra ("scrivi a Marco che arrivo") attiva "Kestra: usa il telefono" in Accessibilità.'),
        nativeCall('phoneControlStatus') === true ? null : h('button', { class: 'btn', onclick: () => nativeCall('openPhoneControlSettings') }, 'Apri Accessibilità')),
      typeof native.openOverlaySettings === 'function' ? h('div', {},
        cfg.overlayAllowed
          ? toggle('Mostra Kestra sopra le altre app (sfera, frasi e grafiche) quando la chiamo', 'overlay', 'setOverlay')
          : h('div', { class: 'row wrap' },
            h('p', { class: 'grow' }, 'Per vedere Kestra e le sue grafiche sopra le altre app, senza aprire l\'app, attiva "Mostra sopra altre app".'),
            h('button', { class: 'btn', onclick: () => { nativeCall('openOverlaySettings'); setTimeout(render, 3000); } }, 'Attiva'))) : null,
      mobileOS.settingsBlock(h),
      typeof native.setPhonePassword === 'function' || typeof native.enrollVoice === 'function' ? h('div', {},
        h('div', { class: 'small' }, 'Parola d\'ordine opzionale ("niente più fili")'),
        toggle('Attiva richiesta parola d\'ordine ("niente più fili") per le attività sul telefono (disattivata di default)', 'voiceLock', 'setVoiceLock'),
        cfg.voiceLock ? h('div', { class: 'row wrap', style: 'margin-top:6px' },
          h('input', { id: 'phonePwdInput', type: 'text', placeholder: 'Parola d\'ordine (predefinita: niente più fili)', style: 'flex:1;min-width:180px' }),
          h('button', { class: 'btn primary', onclick: () => {
            const el = document.getElementById('phonePwdInput');
            const val = (el && el.value || '').trim() || 'niente più fili';
            nativeCall('setPhonePassword', val);
            if (el) el.value = '';
            toast(`Parola d'ordine impostata: "${val}"`);
            setTimeout(render, 200);
          } }, 'Salva parola d\'ordine')) : null) : null,
      typeof native.callPermission === 'function' ? h('div', { class: 'row wrap' },
        h('p', { class: 'grow' }, nativeCall('callPermission') === true ? 'Kestra può telefonare ai contatti della rubrica ("chiama Marco").' : 'Per le telefonate ("chiama Marco") Kestra ha bisogno dei permessi Contatti e Telefono.'),
        nativeCall('callPermission') === true ? null : h('button', { class: 'btn', onclick: () => { nativeCall('requestCallPermission'); setTimeout(render, 2500); } }, 'Concedi')) : null,
      h('p', { class: 'muted' }, `App ${cfg.version || ''}. Quando un'altra app registra, Kestra si mette in pausa e riprende da sola.`),
      h('div', { class: 'row wrap' },
        h('button', { class: 'btn', onclick: guard(async () => { store.state.legacyImported = null; await importLegacyIfNeeded(); render(); }) }, 'Reimporta i dati del telefono'),
        // Due tocchi: un tocco per sbaglio non deve buttare fuori da Kestra nella vecchia app verde.
        h('button', { class: 'btn ghost danger', onclick: (e) => {
          const b = e.currentTarget;
          if (b.dataset.sure) { nativeCall('disconnectCloud'); return; }
          b.dataset.sure = '1'; b.textContent = 'Sicuro? Tocca di nuovo per la vecchia app';
          setTimeout(() => { delete b.dataset.sure; b.textContent = 'Torna all\'app classica'; }, 4000);
        } }, 'Torna all\'app classica'))) : null,
    viewAccounts(),
    viewIniziativa(),
    viewAutotest(),
    viewMonomythos(),
    h('div', { class: 'card' }, h('h2', {}, 'Volto di Kestra'),
      h('div', { class: 'row wrap' }, Object.entries(FACES).map(([id, label]) =>
        h('button', { class: 'btn' + (store.face === id ? ' primary' : ''), onclick: () => setFace(id) }, label))),
      h('div', { class: 'muted small' }, store.face === 'sfera'
        ? 'Sfera: la rete dei tuoi argomenti e ricordi. Tocca un ramo per aprirlo.'
        : 'Kestra: il disegno di Alessio a mezzo busto, reso con linee di luce, col volto che si accende da dentro. Respira, sbatte le palpebre e ti segue con gli occhi (sul PC con la webcam di Kestra OS, altrove il dito o il mouse), inclina appena la testa quando ascolta, i capelli si agitano quando pensa, muove la bocca quando parla e prende il colore del suo umore. Toccala per farti salutare; resta sempre frontale.')),
    viewRoutines(),
    h('div', { class: 'card' }, h('h2', {}, 'Dati'),
      h('p', { class: 'muted' }, store.state.legacyImported ? `Dati della vecchia app importati il ${store.state.legacyImported.replace('T', ' alle ')}.` : 'I dati vivono sul tuo server Cloudflare.'),
      store.writes ? h('p', { class: 'small' }, `Scritture di oggi su Cloudflare: ${store.writes.total.toLocaleString('it-IT')} su ${store.writes.limit.toLocaleString('it-IT')}` +
        (store.writes.sources?.length ? ` (di più: ${store.writes.sources.slice(0, 3).map(x => `${x.name} ${x.rows}`).join(', ')})` : '') + '.') :
        h('button', { class: 'btn ghost small', onclick: guard(async () => { store.writes = await api('GET', '/writes'); render(); }) }, 'Quante scritture oggi?'),
      h('div', { class: 'row wrap' },
        h('button', { class: 'btn', onclick: guard(async () => {
          const data = await api('GET', '/export');
          const name = `jarvis-backup-${data.exportedAt.slice(0, 10)}.json`;
          // Dentro l'app Android il download del browser non parte: il file lo salva l'app nella cartella Download.
          if (native?.saveDownload) {
            const where = native.saveDownload(name, JSON.stringify(data, null, 1));
            toast(where ? `Backup salvato in ${where}` : 'Non sono riuscita a salvare il backup sul telefono.');
            return;
          }
          const a = h('a', { href: URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' })), download: name });
          a.click(); URL.revokeObjectURL(a.href);
        }) }, 'Scarica un backup'),
        h('button', { class: 'btn', onclick: importBackupFile }, 'Importa un backup'),
        native ? null : h('button', { class: 'btn ghost danger', onclick: () => logout() }, 'Esci'))),
  ];
}

// ------------------------------------------------------------------ struttura

function viewLogin() {
  const input = h('input', { type: 'password', placeholder: 'Token di accesso', 'aria-label': 'Token di accesso', autocomplete: 'current-password' });
  const submit = guard(async () => {
    store.token = input.value.trim();
    if (!store.token) return;
    try { await refresh(); } catch (e) { store.token = ''; throw e; }
    localStorage.setItem('jarvis_token', store.token);
    syncNativeToken(store.token);
    await Promise.all([loadHistory(), loadGraph(false)]); render(); scrollChat();
  });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
  return h('div', { class: 'card login' }, h('img', { src: '/logo.png', alt: '' }), h('h1', { style: 'text-align:center' }, 'Kestra Assistente'),
    h('p', { class: 'muted', style: 'text-align:center' }, 'Inserisci il token scelto durante l\'installazione (JARVIS_TOKEN).'), input, h('button', { class: 'btn primary', onclick: submit }, 'Entra'),
    native ? h('p', { class: 'muted small', style: 'text-align:center' }, 'Token cambiato? Per salvarlo anche nell\'app (voce in background, riavvii) tocca qui sotto e poi in Profilo › "Collega Jarvis Cloud".') : null,
    native ? h('button', { class: 'btn ghost', onclick: () => nativeCall('disconnectCloud') }, 'Cambia il token nell\'app') : null);
}

const TABS = [['chat', 'Kestra'], ['oggi', 'Oggi'], ['progetti', 'Progetti'], ['altro', 'Altro']];
function go(tab, sub) {
  if (tab === 'cucina' || tab === 'attivita') {
    store.tab = 'oggi';
    store.oggiSub = tab;
  } else {
    store.tab = tab;
    if (tab === 'oggi' && !sub) store.oggiSub = 'diario';
    else if (tab === 'oggi' && sub) store.oggiSub = sub;
  }
  if (sub && tab !== 'oggi') {
    if (sub !== store.sub) { store.mind = null; store.memory = null; }
    store.sub = sub;
  }
  render();
  if (store.tab === 'chat') scrollChat();
}

function render() {
  const app = document.getElementById('app');
  const keep = document.querySelector('.composer textarea')?.value;
  const scroll = document.querySelector('main')?.scrollTop;
  app.replaceChildren();
  app.classList.remove('kos-home-on');
  app.classList.toggle('phone-nav-top', !!native || mobileOS.homeMode());
  // Le animazioni che girano sempre ripartono dallo stesso punto del tempo a ogni ridisegno: niente scatti.
  document.documentElement.style.setProperty('--kt', -(performance.now() / 1000).toFixed(2) + 's');
  // Cambiando scheda i riquadri entrano uno dopo l'altro; nei ridisegni normali restano fermi.
  app.classList.toggle('kx-enter', store.tab !== lastTabDrawn);
  lastTabDrawn = store.tab;
  if (!store.token) return app.append(viewLogin());
  if (!store.state) {
    return app.append(h('div', { class: 'card login' }, h('p', { class: 'empty' }, store.error ? 'Non riesco a contattare il server: ' + store.error : 'Carico…'),
      store.error ? h('button', { class: 'btn primary', onclick: boot }, 'Riprova') : null));
  }
  if (window.parent && window.parent !== window && store.state !== render._lastState) {
    render._lastState = store.state;
    try { window.parent.postMessage({ kestraOS: 'state', state: store.state }, '*'); } catch (e) {}
  }
  const listening = !!(nativeJson('getConfig') || {}).listening;
  const title = { chat: 'Kestra', progetti: 'Progetti', oggi: 'Oggi', cucina: 'Cucina', attivita: 'Attività', altro: 'Altro' }[store.tab];
  app.append(h('header', { class: 'top' },
    h('img', { src: '/logo.png', alt: '', class: 'brand-logo' }),
    h('h1', { class: 'brand-title' }, title),
    mobileOS.headerMeta(h),
    native ? h('span', { class: 'muted small' }, listening ? 'in ascolto' : 'ascolto spento') : null, native ? h('span', { class: 'dot' + (listening ? ' on' : '') }) : null));
  const banner = offlineBanner();
  if (banner) app.append(banner);
  app.classList.toggle('hud-mode', store.tab === 'chat' && !store.chatOpen);
  if (store.tab === 'chat') app.append(...viewChat().filter(Boolean));
  else app.append(h('main', {}, { progetti: viewProgetti, oggi: viewOggi, cucina: viewCucina, attivita: viewAttivita, altro: viewAltro }[store.tab]()));
  app.append(h('nav', { class: 'tabs', 'aria-label': 'Sezioni' }, TABS.map(([id, label]) =>
    h('button', { 'aria-current': store.tab === id ? 'page' : null, onclick: () => go(id) },
      icon(ICONS[id]),
      (id === 'chat' && native) ? h('i', { class: 'tab-listen-dot' + (listening ? ' on' : ''), 'aria-hidden': 'true' }) : null,
      label))));
  if (keep) { const ta = document.querySelector('.composer textarea'); if (ta) ta.value = keep; }
  if (scroll) { const m = document.querySelector('main'); if (m) m.scrollTop = scroll; }
  updateOrb(); orb.sync(); busto.sync();
  syncVideoFrames();
}

/** Etichetta leggibile per una modifica salvata in coda sul telefono. */
function describeQueuedOp(op) {
  if (op.kind === 'chat') return `Chat: ${(op.text || '').slice(0, 60)}`;
  if (op.kind === 'history') return `Cronologia (${(op.messages || []).length} msg)`;
  if (op.kind === 'actions') {
    return (op.actions || []).map(a => {
      if (a.type === 'add_meal') {
        const desc = (a.items || []).map(i => `${i.name}${i.grams ? ` ${i.grams}g` : ''}${i.kcal ? ` (${i.kcal} kcal)` : ''}`).join(', ') || a.description || 'pasto';
        return `Pasto (${a.meal || 'spuntino'}): ${desc}`;
      }
      if (a.type === 'delete_meal') return 'Elimina pasto';
      if (a.type === 'add_activity') return `Attività: ${a.activity_type || ''} ${a.description || ''}`.trim();
      if (a.type === 'delete_activity') return 'Elimina attività';
      if (a.type === 'add_weight') return `Peso: ${a.kg} kg`;
      if (a.type === 'set_steps') return `Passi: ${a.steps}`;
      return a.type;
    }).join(' · ');
  }
  return op.kind || 'modifica';
}

/** Striscia in alto quando il server è bloccato: cosa succede e quante modifiche aspettano sul telefono. */
function offlineBanner() {
  const reason = store.offline?.reason || (store.state?.server?.writesBlocked ? 'scritture' : '');
  const ops = queue();
  const waiting = ops.length;
  if (!reason && !waiting) return null;
  const saved = cacheGet('/state')?.at;
  const when = saved ? new Date(saved).toLocaleString('it-IT', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
  const until = store.state?.server?.until ? new Date(store.state.server.until).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' }) : '';
  const empty = !!store.state?.offlineEmpty;
  const text = empty && reason !== 'scritture' ? `${reason === 'rete' ? 'Sei senza connessione' : 'Il server non risponde'}: telefono e app funzionano lo stesso, i dati di Kestra arrivano appena torna la rete.` : {
    rete: `Sei senza connessione: vedi i dati salvati sul telefono${when ? ` (${when})` : ''}.`,
    server: `Il server non risponde: vedi i dati salvati sul telefono${when ? ` (${when})` : ''}.`,
    scritture: `Scritture gratuite di Cloudflare finite${until ? ` fino alle ${until}` : ''}: leggo tutto, le modifiche le tiene il telefono.`,
  }[reason] || 'Server di nuovo raggiungibile.';
  return h('div', { class: 'offline-banner', role: 'status', style: 'flex-direction:column;align-items:stretch;gap:6px' },
    h('div', { class: 'row wrap', style: 'gap:6px;align-items:center' },
      h('span', { class: 'grow' }, text, waiting ? ` ${waiting === 1 ? 'Una modifica' : waiting + ' modifiche'} in attesa.` : ''),
      waiting ? h('button', { type: 'button', class: 'btn ghost', onclick: () => { store.queueOpen = !store.queueOpen; render(); } }, store.queueOpen ? 'Nascondi coda' : `Coda (${waiting})`) : null,
      reason && reason !== 'scritture' ? h('button', { class: 'btn ghost', onclick: guard(async () => { await window.jarvisRefresh(); flushQueue(); }) }, 'Riprova') : null,
      !reason && waiting ? h('button', { class: 'btn ghost', onclick: () => flushQueue() }, 'Invia ora') : null),
    store.queueOpen && waiting ? h('div', { class: 'list', style: 'margin-top:2px' }, ops.map(op => {
      const at = op.at ? new Date(op.at).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' }) : '';
      return h('div', { class: 'item', style: 'padding:6px 8px;background:rgba(0,0,0,.35);border-radius:8px' },
        h('div', { class: 'grow small' }, describeQueuedOp(op), at ? h('span', { class: 'muted' }, ` · ${at}`) : null),
        h('button', { type: 'button', class: 'btn icon ghost danger', 'aria-label': 'Rimuovi dalla coda', onclick: () => { dequeue([op.id]); toast('Rimossa dalla coda.'); render(); } }, icon(ICONS.trash)));
    })) : null);
}

// ------------------------------------------------------------------ Video Call Live (Visione dal vivo)

function openLiveCall() {
  if (document.getElementById('live-call-modal')) return;
  if (!navigator.mediaDevices?.getUserMedia) {
    toast('La fotocamera live non è supportata su questo dispositivo/browser.');
    return;
  }

  let facing = 'environment';
  let stream = null;
  let closed = false;
  let busy = false;
  let speaking = false;
  let autoMode = false;
  let autoTimer = null;
  let recog = null;

  const video = h('video', { autoplay: true, playsinline: true, muted: true, class: 'live-video' });
  const statusEl = h('span', { class: 'live-pill' }, '● AVVIO CAMERA…');
  const subEl = h('div', { class: 'live-sub' }, 'Inquadra ciò che vuoi mostrarmi e parla pure, oppure tocca "Guarda ora".');
  const autoBtn = h('button', { class: 'btn', onclick: toggleAuto }, 'Auto-osserva: OFF');

  const overlay = h('div', { id: 'live-call-modal', class: 'live-overlay' },
    h('div', { class: 'live-top' },
      h('b', { style: 'color:#39ff14' }, '◉ JARVIS LIVE CALL'),
      statusEl,
      h('button', { class: 'btn', onclick: switchCam }, '🔄 Camera')),
    h('div', { class: 'live-stage' }, video, subEl),
    h('div', { class: 'live-controls' },
      h('button', { class: 'btn primary', onclick: () => askLive('Guarda cosa ti sto mostrando dal vivo e rispondimi in modo diretto e conciso.') }, '👁️ Guarda ora'),
      autoBtn,
      h('button', { class: 'btn danger', onclick: closeCall }, '✕ Chiudi Call')));
  document.body.append(overlay);

  async function startCamera() {
    if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; }
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
      video.srcObject = stream;
      statusEl.textContent = recog ? '● IN ASCOLTO LIVE' : '● LIVE PRONTO';
    } catch (e) {
      statusEl.textContent = '○ CAMERA NON DISPONIBILE';
      subEl.textContent = 'Permesso fotocamera negato o non disponibile (' + (e.message || 'errore') + ').';
    }
  }

  function switchCam() {
    facing = facing === 'environment' ? 'user' : 'environment';
    startCamera();
  }

  function captureFrameB64() {
    if (!video.videoWidth || !video.videoHeight) return null;
    const scale = Math.min(1, 800 / Math.max(video.videoWidth, video.videoHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(video.videoWidth * scale);
    c.height = Math.round(video.videoHeight * scale);
    c.getContext('2d').drawImage(video, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.78).split(',')[1];
  }

  function speakLive(text) {
    const clean = String(text || '').trim();
    if (!clean || closed) return;
    speaking = true;
    statusEl.textContent = '◉ JARVIS PARLA';
    const doneSpeak = () => {
      speaking = false;
      if (!closed) statusEl.textContent = recog ? '● IN ASCOLTO LIVE' : '● LIVE PRONTO';
    };
    if (native) {
      nativeCall('speak', clean);
      setTimeout(doneSpeak, Math.min(14000, 1200 + clean.length * 60));
    } else if (window.speechSynthesis) {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(clean);
      u.lang = 'it-IT';
      u.onend = doneSpeak;
      u.onerror = doneSpeak;
      window.speechSynthesis.speak(u);
    } else {
      doneSpeak();
    }
  }

  async function askLive(promptText) {
    if (closed || busy) return;
    const image = captureFrameB64();
    if (!image) return;
    busy = true;
    statusEl.textContent = '◌ ANALIZZO LIVE…';
    subEl.textContent = `Tu: ${promptText}`;
    try {
      const out = await api('POST', '/chat', {
        text: `[MODALITÀ VIDEO CALL LIVE] Rispondi breve e naturale (max 2-3 frasi, tono da conversazione dal vivo). Richiesta: ${promptText}`,
        image,
      });
      if (closed) return;
      const reply = out.reply || 'Ho visto, Capo.';
      subEl.textContent = reply;
      store.messages.push({ role: 'user', text: `📹 [Live] ${promptText}`, image: true });
      store.messages.push({ role: 'assistant', text: reply, model: out.model });
      speakLive(reply);
    } catch (e) {
      if (!closed) subEl.textContent = 'Errore analisi live: ' + e.message;
    } finally {
      busy = false;
      if (!closed && !speaking) statusEl.textContent = recog ? '● IN ASCOLTO LIVE' : '● LIVE PRONTO';
    }
  }

  function toggleAuto() {
    autoMode = !autoMode;
    autoBtn.textContent = autoMode ? 'Auto-osserva: ON' : 'Auto-osserva: OFF';
    autoBtn.classList.toggle('primary', autoMode);
    clearInterval(autoTimer);
    if (autoMode) {
      autoTimer = setInterval(() => {
        if (!closed && !busy && !speaking) {
          askLive('Osserva la scena attuale e dimmi brevemente cosa vedi o se c\'è qualcosa di nuovo.');
        }
      }, 6500);
    }
  }

  function startVoiceLoop() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return;
    try {
      recog = new SR();
      recog.lang = 'it-IT';
      recog.continuous = true;
      recog.interimResults = true;
      recog.onresult = (ev) => {
        if (closed || speaking) return;
        const last = ev.results[ev.results.length - 1];
        const transcript = (last[0]?.transcript || '').trim();
        if (!transcript) return;
        subEl.textContent = `🎤 ${transcript}`;
        if (last.isFinal && transcript.length >= 2) {
          if (/^(chiudi|esci|termina|stop)\s+(?:la\s+)?(?:video\s*)?call/i.test(transcript)) {
            closeCall();
            return;
          }
          askLive(transcript);
        }
      };
      recog.onend = () => { if (!closed) { try { recog.start(); } catch {} } };
      recog.onerror = () => {};
      recog.start();
    } catch { recog = null; }
  }

  function closeCall() {
    if (closed) return;
    closed = true;
    clearInterval(autoTimer);
    try { recog?.stop(); } catch {}
    if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; }
    if (window.speechSynthesis) try { window.speechSynthesis.cancel(); } catch {}
    overlay.remove();
    render();
  }

  startCamera();
  startVoiceLoop();
}

boot();
