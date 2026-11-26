// Compiti ripetuti: "ogni giorno alle 21 fai X sul telefono". Il server sa quando tocca, lo manda al
// telefono (avviso [ROUTINE:id] nell'inbox), il telefono lo esegue con l'agente e dice com'è andata.
// Se non riesce si riprova (al massimo 3 volte, a 10 minuti), se il telefono è bloccato si aspetta;
// alla fine il Capo sa sempre l'esito vero: mai un "fatto" senza prova, mai un fallimento in silenzio.

import { kvGet, kvSet, pushInbox } from './db.js';
import { localToMs, nowIso, localParts } from './clock.js';
import { nextOccurrence, REPEATS } from './agenda.js';

const KEY = 'routines';
export const MAX_TRIES = 3;
const RETRY_MS = 10 * 60_000;
/** Il telefono non ha risposto: dopo 30 minuti si rimanda l'avviso (conta come tentativo). */
const SILENT_MS = 30 * 60_000;
/** Telefono bloccato o occupato: si riprova ogni 20 minuti, per al massimo 4 ore. */
const DEFER_MS = 20 * 60_000;
const DEFER_MAX_MS = 4 * 3600_000;
const MAX_ROUTINES = 30;
/** Tipi: un obiettivo qualsiasi sul telefono, oppure gli screenshot delle statistiche di Instagram. */
export const KINDS = { telefono: 'sul telefono', statistiche_instagram: 'statistiche di Instagram in Centro social' };
const ROUTINE_REPEATS = new Set(['giorno', 'feriali', 'settimana']);

export const list = (db) => (kvGet(db, KEY, []) || []).filter(r => r && r.id);
const save = (db, all) => kvSet(db, KEY, all.slice(0, MAX_ROUTINES));

const cleanTime = (t) => {
  const m = /^(\d{1,2})[:.](\d{2})$/.exec(String(t || '').trim());
  return m && Number(m[1]) < 24 && Number(m[2]) < 60 ? `${m[1].padStart(2, '0')}:${m[2]}` : '';
};

/** Prima esecuzione: oggi a quell'ora se non è passata, altrimenti la prossima volta. */
function firstDue(time, repeat, ms, tz) {
  const today = localParts(ms, tz).date;
  const t = localToMs(`${today}T${time}`, tz);
  if (t == null) return null;
  if (t > ms && (repeat !== 'feriali' || ![0, 6].includes(new Date(`${today}T12:00:00Z`).getUTCDay()))) return t;
  return nextOccurrence(t, repeat, ms, tz);
}

/** Nuovo compito ripetuto: { goal, time "HH:MM", repeat giorno|feriali|settimana, kind }. Ritorna l'id o null. */
export function add(db, { goal, time, repeat, kind }, ms, tz) {
  const k = KINDS[kind] ? kind : 'telefono';
  const g = String(goal || '').trim().slice(0, 600) || (k === 'statistiche_instagram' ? 'Screenshot delle statistiche di Instagram in Centro social' : '');
  const hhmm = cleanTime(time);
  const rep = ROUTINE_REPEATS.has(String(repeat || '').toLowerCase()) ? String(repeat).toLowerCase() : 'giorno';
  if (!g || !hhmm) return null;
  const all = list(db);
  // Lo stesso compito alla stessa ora non si raddoppia.
  const same = all.find(r => r.kind === k && r.time === hhmm && r.goal.toLowerCase() === g.toLowerCase());
  if (same) return same.id;
  const nextMs = firstDue(hhmm, rep, ms, tz);
  if (nextMs == null) return null;
  const id = 'rt' + ms.toString(36) + Math.random().toString(36).slice(2, 5);
  all.push({ id, goal: g, kind: k, time: hhmm, repeat: rep, nextMs, enabled: true, created: nowIso(ms, tz), run: null, last: null, history: [] });
  save(db, all);
  return id;
}

export function remove(db, id) {
  const all = list(db), rest = all.filter(r => r.id !== String(id));
  if (rest.length === all.length) return false;
  save(db, rest);
  return true;
}

export function setEnabled(db, id, enabled) {
  const all = list(db), r = all.find(x => x.id === String(id));
  if (!r) return false;
  r.enabled = !!enabled;
  save(db, all);
  return true;
}

const marker = (r) => `[ROUTINE:${r.id}|${r.kind}]`;

/**
 * Battito: manda al telefono i compiti scaduti e quelli da riprovare; dice al Capo quelli falliti.
 * Scrive solo quando succede qualcosa. Ritorna la prossima scadenza (ms) o null.
 */
export function fire(db, ms, tz) {
  const all = list(db);
  if (!all.length) return null;
  let dirty = false;
  const at = nowIso(ms, tz);
  for (const r of all) {
    if (!r.enabled) continue;
    const run = r.run;
    if (run) {
      const silent = !run.waitUntil && ms - run.sentAt > SILENT_MS;
      if (run.waitUntil && ms < run.waitUntil) continue;
      if (!run.waitUntil && !silent) continue;
      const tooLong = ms - run.startedAt > DEFER_MAX_MS;
      if (silent) { run.n += 1; run.deferred = false; run.why = run.why || 'il telefono non ha risposto'; }
      if (run.n >= MAX_TRIES || tooLong) {
        const why = run.why || 'il telefono non ha risposto';
        finish(r, { ok: false, say: why }, ms, tz);
        pushInbox(db, at, 'routine', `Il compito di ogni giorno «${r.goal}» oggi non è riuscito: ${why}. Riprovo alla prossima volta (${r.time}).`);
      } else {
        run.sentAt = ms; run.waitUntil = 0;
        pushInbox(db, at, 'routine', `${marker(r)} Riprovo il compito «${r.goal}»${run.deferred ? '' : ` (tentativo ${run.n + 1} di ${MAX_TRIES})`}.`);
      }
      dirty = true;
      continue;
    }
    if (Number(r.nextMs) <= ms) {
      // Una sola esecuzione anche se il server era fermo da giorni.
      r.nextMs = nextOccurrence(Number(r.nextMs), r.repeat, ms, tz) ?? ms + 24 * 3600_000;
      r.run = { startedAt: ms, sentAt: ms, n: 0, waitUntil: 0, why: '', deferred: false };
      pushInbox(db, at, 'routine', `${marker(r)} Compito di ogni giorno: «${r.goal}».`);
      dirty = true;
    }
  }
  if (dirty) save(db, all);
  return next(all);
}

function next(all) {
  const times = all.filter(r => r.enabled).map(r => r.run ? (r.run.waitUntil || r.run.sentAt + SILENT_MS) : Number(r.nextMs)).filter(Number.isFinite);
  return times.length ? Math.min(...times) : null;
}

function finish(r, { ok, say }, ms, tz) {
  r.last = { at: nowIso(ms, tz), ok: !!ok, say: String(say || '').slice(0, 200) };
  r.history = [...(r.history || []), r.last].slice(-10);
  r.run = null;
}

/** Esito dal telefono: { id, ok, say, deferred } (deferred = telefono bloccato o occupato: non conta come tentativo). */
export function done(db, b, ms, tz) {
  const all = list(db), r = all.find(x => x.id === String(b.id || ''));
  if (!r) return { error: 'compito sconosciuto' };
  const say = String(b.say || '').slice(0, 200);
  if (b.ok) {
    finish(r, { ok: true, say: say || 'fatto' }, ms, tz);
  } else {
    const run = r.run || (r.run = { startedAt: ms, sentAt: ms, n: 0, waitUntil: 0, why: '', deferred: false });
    run.why = say || 'motivo sconosciuto';
    run.deferred = !!b.deferred;
    if (!b.deferred) run.n += 1;
    run.waitUntil = ms + (b.deferred ? DEFER_MS : RETRY_MS);
    if (run.n >= MAX_TRIES) {
      finish(r, { ok: false, say: run.why }, ms, tz);
      pushInbox(db, nowIso(ms, tz), 'routine', `Il compito di ogni giorno «${r.goal}» oggi non è riuscito dopo ${MAX_TRIES} tentativi: ${run.why}. Riprovo alla prossima volta (${r.time}).`);
    }
  }
  save(db, all);
  return { ok: true, routine: view(r, tz) };
}

const view = (r) => ({ id: r.id, goal: r.goal, kind: r.kind, time: r.time, repeat: r.repeat, enabled: r.enabled, nextMs: r.nextMs, running: !!r.run, tries: r.run?.n || 0, last: r.last, history: (r.history || []).slice().reverse() });
export const views = (db) => list(db).map(r => view(r));

/** Per la chat: i compiti ripetuti attivi (così Kestra può cambiarli o toglierli). */
export function context(db) {
  const all = list(db);
  if (!all.length) return '';
  return 'COMPITI RIPETUTI SUL TELEFONO\n' + all.map(r => `- [${r.id}] ${REPEATS[r.repeat] || r.repeat} alle ${r.time}${r.enabled ? '' : ' (in pausa)'} — ${KINDS[r.kind] === KINDS.telefono ? r.goal : KINDS[r.kind]}${r.last ? ` · ultima volta: ${r.last.ok ? 'riuscito' : 'non riuscito (' + r.last.say + ')'}` : ''}`).join('\n');
}
