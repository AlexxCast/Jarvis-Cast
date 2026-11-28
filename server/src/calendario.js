// Calendario di Kestra: gli impegni detti a voce o in chat ("domani alle 10 ho il dentista").
// Ogni impegno ha anche un promemoria vero (agenda.js): un'ora prima se c'è l'ora, alle 8 del giorno se manca.
// Vive in una riga di kv (niente tabelle nuove: con le scritture finite una migrazione fallirebbe).

import { kvGet, kvSet } from './db.js';
import { localToMs, localParts } from './clock.js';
import { addReminder, deleteReminder } from './agenda.js';
import { newId } from './diet.js';

const KEY = 'calendario';
const MAX = 120;
const DAY = 86_400_000;

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
const words = (s) => new Set(norm(s).split(' ').filter(w => w.length > 2 && !/^(con|del|della|dal|dalla|per|alle|il|la|lo|gli|le|una|uno)$/.test(w)));

export function all(db) {
  const l = kvGet(db, KEY, []);
  return Array.isArray(l) ? l : [];
}

/** Impegni da oggi in avanti (quelli passati da più di un giorno spariscono dalla vista ma restano 30 giorni). */
export function upcoming(db, ms, tz, days = 14) {
  const today = localParts(ms, tz).date;
  const last = localParts(ms + days * DAY, tz).date;
  return all(db).filter(e => e.date >= today && e.date <= last).sort((a, b) => (a.date + (a.time || '99')).localeCompare(b.date + (b.time || '99')));
}

const similar = (a, b) => {
  const A = words(a), B = words(b);
  if (!A.size || !B.size) return norm(a) === norm(b);
  let n = 0; for (const w of A) if (B.has(w)) n++;
  return n / Math.min(A.size, B.size) >= 0.5;
};

/**
 * Aggiunge un impegno {title, date: yyyy-mm-dd, time?: HH:mm, place?}. Ritorna l'impegno, oppure
 * {dup: impegno} se c'è già lo stesso quel giorno, oppure null se i dati non bastano.
 */
export function add(db, { title, date, time = '', place = '', source = 'chat', hint = '' }, ms, tz) {
  const t = String(title || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!t || !/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) return null;
  const hhmm = /^\d{1,2}:\d{2}$/.test(String(time || '')) ? String(time).padStart(5, '0') : '';
  const list = all(db);
  const dup = list.find(e => e.date === date && similar(e.title, t) && (!hhmm || !e.time || e.time === hhmm));
  if (dup) {
    // Stesso impegno detto di nuovo con l'ora: si completa invece di duplicarlo.
    if (hhmm && !dup.time) { dup.time = hhmm; kvSet(db, KEY, list); }
    return { dup };
  }
  const ev = { id: newId('e', ms), title: t, date, time: hhmm, place: String(place || '').slice(0, 60), source, created: ms };
  // Promemoria vero: un'ora prima (o subito prima se manca meno di un'ora), alle 8 del giorno se l'ora non c'è.
  // hint: ora del promemoria quando l'ora manca ("stasera" → 17:00, "stamattina" → 7:30).
  const startMs = localToMs(`${date}T${hhmm || (/^\d{2}:\d{2}$/.test(hint) ? hint : '08:00')}`, tz);
  let remindMs = hhmm ? startMs - 3600_000 : startMs;
  if (remindMs <= ms) remindMs = hhmm && startMs - 10 * 60_000 > ms ? startMs - 10 * 60_000 : null;
  if (remindMs) {
    const p = localParts(remindMs, tz);
    ev.reminder = addReminder(db, { text: hhmm ? `Alle ${hhmm}: ${t}` : `Oggi: ${t}`, due: `${p.date}T${p.time}` }, ms, tz) || '';
  }
  // Si tengono gli ultimi 30 giorni passati e tutti quelli futuri.
  const keepFrom = localParts(ms - 30 * DAY, tz).date;
  kvSet(db, KEY, [...list.filter(e => e.date >= keepFrom), ev].slice(-MAX));
  return ev;
}

export function remove(db, id) {
  const list = all(db);
  const ev = list.find(e => e.id === String(id));
  if (!ev) return false;
  if (ev.reminder) deleteReminder(db, ev.reminder);
  kvSet(db, KEY, list.filter(e => e !== ev));
  return true;
}

const GIORNI = ['domenica', 'lunedì', 'martedì', 'mercoledì', 'giovedì', 'venerdì', 'sabato'];
export function whenLabel(ev, ms, tz) {
  const today = localParts(ms, tz).date, tomorrow = localParts(ms + DAY, tz).date;
  const d = ev.date === today ? 'oggi' : ev.date === tomorrow ? 'domani' : `${GIORNI[new Date(ev.date + 'T12:00:00Z').getUTCDay()]} ${Number(ev.date.slice(8))}`;
  return ev.time ? `${d} alle ${ev.time}` : d;
}

export function context(db, ms, tz) {
  const l = upcoming(db, ms, tz, 14);
  return l.length ? 'CALENDARIO (prossimi 14 giorni)\n' + l.slice(0, 20).map(e => `- [${e.id}] ${e.date}${e.time ? ' ' + e.time : ''} — ${e.title}${e.place ? ' @ ' + e.place : ''}`).join('\n') : 'CALENDARIO: nessun impegno nei prossimi 14 giorni';
}
