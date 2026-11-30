// HUD del PC: Kestra sempre in sovraimpressione sullo schermo di Windows (desktop/kestra_hud.py).
// Quando chiedi qualcosa dal PC, la risposta arriva come "finestrella" (testo, fonti, immagini, grafici)
// e la musica parte in sottofondo nel mini-lettore dell'HUD, senza coprire quello su cui stai lavorando.
//
// Gli eventi stanno solo in memoria (niente scritture nel database: il limite giornaliero di Cloudflare
// si consuma in fretta con un HUD che chiede ogni 2 secondi). Se il server si riavvia si perdono solo
// le finestrelle non ancora mostrate.

import { pickDesktop, isActive } from './devices.js';

const feeds = new Map();   // radice db → Map(dispositivo → { seq, events, seen, lastPush })
const KEEP = 30;
export const ONLINE_MS = 45_000;
export const HUD_FAST_MS = 1500;
export const HUD_IDLE_MS = 8000;
const HUD_ACTIVE_MS = 2 * 60_000;

function slot(db, device) {
  const root = db.root || db;
  if (!feeds.has(root)) feeds.set(root, new Map());
  const m = feeds.get(root);
  const key = String(device || 'pc');
  if (!m.has(key)) m.set(key, { seq: 0, events: [], seen: 0, lastPush: 0 });
  return m.get(key);
}

/** Aggiunge un evento: { type: 'card'|'music'|'video'|'say', ... }. */
export function push(db, device, ev, nowMs = Date.now()) {
  const s = slot(db, device);
  const e = { ...ev, id: ++s.seq, at: nowMs };
  s.events = [...s.events.slice(-(KEEP - 1)), e];
  s.lastPush = nowMs;
  return e;
}

/** Eventi dopo l'id dato; segna l'HUD come acceso. Polling adattivo (1,5s attivo, 8s a riposo) per il free tier Cloudflare. */
export function feed(db, device, after = 0, nowMs = Date.now()) {
  const s = slot(db, device);
  s.seen = nowMs;
  const events = s.events.filter(e => e.id > Number(after || 0));
  const fast = events.length > 0 || (s.lastPush > 0 && nowMs - s.lastPush < HUD_ACTIVE_MS) || isActive(db, nowMs);
  return { events, last: s.seq, nextInMs: fast ? HUD_FAST_MS : HUD_IDLE_MS };
}

/** L'HUD di quel dispositivo ha chiesto eventi negli ultimi 30 secondi. */
export function online(db, device = 'pc', nowMs = Date.now()) {
  return nowMs - slot(db, device).seen < ONLINE_MS;
}

/**
 * Dove mandare finestrelle e musica "per il PC": l'HUD acceso del PC scelto (con più PC, quello nominato
 * o in uso: devices.pickDesktop), altrimenti un HUD acceso qualsiasi, poi il canale comune 'pc' dei vecchi HUD.
 * null se nessun HUD è acceso.
 */
export function pcFeed(db, nowMs = Date.now(), preferred = '') {
  const root = db.root || db;
  const m = feeds.get(root);
  if (!m) return null;
  const want = preferred || pickDesktop(db, nowMs);
  if (want && want !== 'desktop' && online(db, want, nowMs)) return want;
  const on = [...m.entries()].filter(([k, s]) => k !== 'pc' && nowMs - s.seen < ONLINE_MS).sort((a, b) => b[1].seen - a[1].seen);
  if (want === 'desktop' && on.length) return on[0][0];
  if (online(db, 'pc', nowMs)) return 'pc';
  return on.length ? on[0][0] : null;
}

export const MUSIC_RE = /\b(?:metti(?:mi)?|fai\s+partire|fammi\s+sentire|riproduci|suona|avvia|voglio\s+(?:sentire|ascoltare)|ascoltiamo)\b[^.?!]*\b(?:musica|canzon\w*|playlist|brano|brani|album|dubstep|rock|jazz|lo-?fi|rap|techno|pop|colonna\s+sonora)\b/i;

// "Metti la musica" senza dire cosa (debug del 25/11: "ha la mania di aprire sempre questa canzone"): si gira fra
// generi diversi e si salta quello che è già passato da poco (brain.js, kv recentMusic).
export const GENERIC_MUSIC = ['musica rilassante mix', 'lofi hip hop mix', 'chill music playlist', 'musica per concentrarsi',
  'indie pop mix', 'synthwave mix', 'jazz rilassante', 'acoustic chill mix', 'deep house mix', 'colonne sonore epiche'];

/** La richiesta non dice cosa mettere ("metti la musica", "un po' di musica"). */
export function isGenericMusic(text) {
  return /^(?:musica|canzoni?|brani|playlist|qualcosa|musica in sottofondo)$/i.test(musicQueryRaw(text));
}

function musicQueryRaw(text) {
  return String(text || '')
    .replace(/^\W*(?:ehi|ciao|ok)?\W*(?:kestra|chestra|jarvis)\W*/i, '')
    .replace(/\b(?:metti(?:mi)?|fai\s+partire|fammi\s+sentire|riproduci|suona|avvia|voglio\s+(?:sentire|ascoltare)|ascoltiamo|in\s+sottofondo|sottofondo|sul\s+pc|sul\s+computer|per\s+favore|un\s+po['’]?\s+di|un\s+po['’]?|della|delle|dei|degli|del|di|una|un|la|le|il|lo|qualche|altra|un['’]altra|nuova|diversa)\b/gi, ' ')
    .replace(/[.!?,]+/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Testo di una richiesta di musica → cosa cercare. */
export function musicQuery(text, nowMs = null) {
  if (nowMs !== null && (isGenericMusic(text) || !musicQueryRaw(text))) {
    return GENERIC_MUSIC[Math.floor(nowMs / 1000) % GENERIC_MUSIC.length];
  }
  const q = String(text || '')
    .replace(/^\W*(?:ehi|ciao|ok)?\W*(?:kestra|chestra|jarvis)\W*/i, '')
    .replace(/\b(?:metti(?:mi)?|fai\s+partire|fammi\s+sentire|riproduci|suona|avvia|voglio\s+(?:sentire|ascoltare)|ascoltiamo|in\s+sottofondo|sottofondo|sul\s+pc|sul\s+computer|per\s+favore|un\s+po['’]?\s+di|un\s+po['’]?|della|delle|dei|degli|del|di|una|un|la|le|il|lo|qualche)\b/gi, ' ')
    .replace(/\s+/g, ' ').trim();
  return !q || /^(?:musica|canzoni?|brani|playlist)$/i.test(q) ? 'musica rilassante mix' : q;
}

/** Una risposta di chat fatta dal PC diventa una finestrella dell'HUD. */
export function cardFromChat(question, out) {
  if (!out || !out.reply) return null;
  const visual = out.visual || null;
  const sources = Array.isArray(out.sources) ? out.sources.slice(0, 4) : [];
  // Le risposte di una riga senza grafica né fonti (es. "Fatto, Capo") restano solo a voce.
  if (!visual && !sources.length && !out.video && String(out.reply).length < 90) return { type: 'say', text: out.reply };
  return { type: 'card', title: String(question || '').slice(0, 80), text: String(out.reply).slice(0, 1200), visual, sources, seconds: visual ? (['page', 'gallery', 'diagram'].includes(visual.kind) ? 120 : 45) : 25 };
}

/** Regola per il modello quando la richiesta arriva dal PC. */
export const PC_HUD_RULE = 'LA RICHIESTA ARRIVA DAL PC: la tua risposta compare in una finestrella HUD sopra lo schermo mentre il Capo lavora. Tienila breve (2-4 frasi). Per ricerche, confronti, numeri o andamenti aggiungi SEMPRE un\'azione show (list, bars, line, pie o timeline con i dati veri; diagram per schemi e guasti; image con un url https di un\'immagine presa dalle fonti). Per musica o video NON aprire app: partono nel lettore dell\'HUD.';
