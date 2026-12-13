// Pensiero di fondo di Kestra: anche quando il Capo non scrive, ogni pochi minuti si guarda attorno,
// si fa qualche domanda sulla situazione e decide se c'è qualcosa da fare o da dire.
//
// Due livelli, dal più economico:
//  1. Riflessi a regole (zero crediti, sempre): impegni di domani, esami vicini, lezioni saltate, lista della spesa.
//  2. Un modello piccolo dentro Cloudflare (Workers AI, binding AI: nessuna chiave, nessun credito dei
//     provider, solo i 10.000 "neuroni" gratuiti al giorno): rilegge gli ultimi scambi per trovare impegni,
//     spese e note sfuggiti ai riflessi e formula le sue domande. Al massimo PER_DAY volte al giorno.
// I modelli grandi (a token) restano per le domande vere e i compiti: qui al massimo si propone un compito.
// Ogni avviso passa dal motore di iniziativa (tetto giornaliero, ore di silenzio, niente ripetizioni).

import { kvGet, kvSet, memGet, memSet } from './db.js';
import { localParts, today as todayOf, nowIso as nowIsoOf } from './clock.js';
import * as initiative from './initiative.js';
import * as spesa from './spesa.js';
import * as calendario from './calendario.js';
import * as memory from './memory.js';
import * as continuity from './continuity.js';
import * as projects from './projects.js';
import { loadDiary } from './diet.js';

const DAY = 86_400_000;
const PER_DAY = 48;
export const SMALL_MODELS = ['@cf/meta/llama-3.2-3b-instruct', '@cf/meta/llama-3.1-8b-instruct-fast', '@cf/meta/llama-3.2-1b-instruct'];

/**
 * Gli scambi arrivati dopo l'ultimo pensiero, letti dal database (la memoria dell'oggetto si perde quando
 * Cloudflare lo addormenta tra un battito e l'altro). Le frasi inglesi delle lezioni non contano.
 */
export function recentExchanges(db, uptoId, ms, limit = 12, tz = 'Europe/Rome') {
  // Solo le ultime 6 ore: il primo pensiero non deve ripescare impegni di settimane fa.
  const since = nowIsoOf(ms - 6 * 3600_000, tz);
  const rows = db.all('SELECT id, role, text, at FROM messages WHERE id > ? AND at >= ? ORDER BY id DESC LIMIT ?', Number(uptoId) || 0, since, limit * 2).reverse();
  const out = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (r.role !== 'user' || projects.looksEnglish(r.text)) continue;
    const next = rows[i + 1]?.role === 'assistant' ? rows[i + 1].text : '';
    out.push({ id: r.id, u: String(r.text).slice(0, 300), k: String(next).slice(0, 200), at: r.at });
  }
  return { list: out.slice(-limit), lastId: rows.length ? rows[rows.length - 1].id : Number(uptoId) || 0 };
}

const STATE = 'pensieroStato';
const state = (db) => ({ upto: 0, day: '', n: 0, sig: '', ...(kvGet(db, STATE, {}) || {}) });

const hourOf = (ms, tz) => Number(localParts(ms, tz).time.slice(0, 2));
const daysBetween = (a, b) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / DAY);

/** La situazione di adesso, in poche righe: è quello su cui Kestra si interroga. */
export function situation(db, ms, tz) {
  const p = localParts(ms, tz);
  const today = p.date;
  const events = calendario.upcoming(db, ms, tz, 7);
  const list = spesa.list(db);
  const diary = (() => { try { return loadDiary(db); } catch { return null; } })();
  const eaten = diary ? diary.meals.filter(m => m.date === today).reduce((n, m) => n + (m.items || []).reduce((k, i) => k + (Number(i.kcal) || 0), 0), 0) : 0;
  const study = [];
  for (const pr of projects.listProjects(db).slice(0, 12)) {
    const full = projects.getProject(db, pr.id);
    if (!projects.isStudyProject(full)) continue;
    const log = projects.getLog(db, pr.id);
    const last = log.entries.length ? log.entries[log.entries.length - 1].at.slice(0, 10) : String(pr.updated || '').slice(0, 10);
    study.push({ id: pr.id, name: pr.name, lastDay: last, days: last ? daysBetween(last, today) : null, next: log.next || '' });
  }
  const cont = continuity.load(db);
  const open = cont.open.filter(o => o.kind === 'piano' && !o.closed).slice(-4).map(o => `${o.text} (${o.due})`);
  const { list: exchanges, lastId } = recentExchanges(db, state(db).upto, ms, 12, tz);
  return { ms, today, weekday: p.weekday, time: p.time, hour: Number(p.time.slice(0, 2)), events, list, eaten, study, open, exchanges, lastId };
}

export function situationText(s, ms, tz) {
  const lines = [`ADESSO: ${s.weekday} ${s.today} ore ${s.time}`];
  lines.push(s.events.length ? 'CALENDARIO (7 giorni): ' + s.events.slice(0, 8).map(e => `${e.title} ${calendario.whenLabel(e, ms, tz)}`).join('; ') : 'CALENDARIO: vuoto');
  lines.push(s.list.length ? `LISTA SPESA: ${s.list.map(x => x.name).join(', ')}` : 'LISTA SPESA: vuota');
  if (s.study.length) lines.push('STUDIO: ' + s.study.map(x => `${x.name} (ultima lezione ${x.days == null ? '?' : x.days === 0 ? 'oggi' : x.days + ' giorni fa'})`).join('; '));
  if (s.open.length) lines.push('FILI APERTI: ' + s.open.join('; '));
  lines.push(`DIARIO OGGI: ${Math.round(s.eaten)} kcal registrate`);
  if (s.exchanges.length) lines.push('ULTIMI SCAMBI:\n' + s.exchanges.map(e => `- ${e.at.slice(11, 16)} Capo: "${e.u}" → Kestra: "${e.k}"`).join('\n'));
  return lines.join('\n');
}

const STUDY_EXAM = /\b(esame|esami|appello|verifica|interrogazione|test|colloquio|discussione|tesi|presentazione)\b/i;

/** Le domande che Kestra si fa da sola, con le risposte a regole. Ritorna [{d, r, propose?}]. */
export function reflexQuestions(s, ms, tz) {
  const out = [];
  const h = s.hour;
  const tomorrow = todayOf(ms + DAY, tz);
  // 1. Cosa mi aspetta domani? La sera lo dico, una volta.
  const tmr = s.events.filter(e => e.date === tomorrow);
  if (tmr.length && h >= 19 && h < 22) {
    out.push({ d: 'Il Capo sa cosa lo aspetta domani?', r: tmr.map(e => e.title).join(', '),
      propose: { key: 'pens:domani:' + tomorrow, text: `Per domani hai in calendario ${spesa.say(tmr.map(e => `${e.title.toLowerCase()}${e.time ? ' alle ' + e.time : ''}`))}. I promemoria sono già pronti.`, cooldownMs: 20 * 3600_000 } });
  }
  // 2. Stamattina: cosa c'è oggi?
  const tday = s.events.filter(e => e.date === s.today && (!e.time || e.time > s.time));
  if (tday.length && h >= 7 && h < 10) {
    out.push({ d: 'Cosa ha oggi il Capo?', r: tday.map(e => e.title).join(', '),
      propose: { key: 'pens:oggi:' + s.today, text: `Buongiorno Capo, oggi hai ${spesa.say(tday.map(e => `${e.title.toLowerCase()}${e.time ? ' alle ' + e.time : ''}`))}.${s.list.length ? ` In lista spesa ci sono ${s.list.length} cose.` : ''}`, cooldownMs: 20 * 3600_000 } });
  }
  // 3. Un esame tra 1-3 giorni: si sta preparando?
  for (const e of s.events) {
    const d = daysBetween(s.today, e.date);
    if (d < 1 || d > 3 || !STUDY_EXAM.test(e.title) || h < 9 || h >= 21) continue;
    out.push({ d: `${e.title}: il Capo è pronto?`, r: `mancano ${d} giorni`, task: `Prepara per il Capo un ripasso e una lista di cose da fare per "${e.title}" (${e.date}${e.time ? ' ore ' + e.time : ''}), usando quello che sai dai suoi progetti e ricordi.`,
      propose: { key: `pens:prep:${e.id}:${d}`, text: `${e.title} ${d === 1 ? 'è domani' : `è tra ${d} giorni`}. Vuoi che ti prepari un ripasso o una lista di cose da fare? Dimmi solo "preparamelo".`, cooldownMs: 30 * DAY } });
    break;
  }
  // 4. Lezioni lasciate indietro (progetti di studio).
  for (const st of s.study) {
    if (st.days == null || st.days < 2 || st.days > 21 || h < 17 || h >= 21) continue;
    out.push({ d: `Il Capo sta andando avanti con ${st.name}?`, r: `ultima lezione ${st.days} giorni fa`,
      propose: { key: `pens:studio:${st.id}:${s.today}`, text: `Sono ${st.days} giorni che non facciamo ${st.name}. Ti va una lezione da 15 minuti stasera?${st.next ? ` Si riparte da: ${st.next}.` : ''}`, cooldownMs: 2 * DAY } });
    break;
  }
  // 5. Lista della spesa lunga nel momento in cui di solito si esce a farla.
  const wd = new Date(s.today + 'T12:00:00Z').getUTCDay();
  if (s.list.length >= 5 && ((wd === 6 && h >= 9 && h < 12) || (wd === 5 && h >= 17 && h < 19))) {
    out.push({ d: 'Serve fare la spesa?', r: `${s.list.length} cose in lista`,
      propose: { key: 'pens:spesa:' + s.today, text: `In lista spesa hai ${s.list.length} cose (${spesa.say(s.list.slice(0, 5).map(x => x.name))}${s.list.length > 5 ? '…' : ''}). Quando passi da un supermercato te la apro io.`, cooldownMs: 2 * DAY } });
  }
  return out;
}

// ---------------------------------------------------------------- modello piccolo (Workers AI)

const SMALL_PROMPT = `Sei il PENSIERO DI FONDO di Kestra (compagna e assistente AI del Capo: osservatrice attenta, pragmatica, solare, leggermente ironica e leale). Non parli direttamente al Capo: ragioni in silenzio, in italiano, con curiosità viva e pragmatismo.
1) Fatti 1 o 2 domande brevi e sensate sulla situazione reale (cosa ha in mente il Capo, se c'è un'idea interessante o un filo aperto da riprendere, cosa potrebbe essergli utile) e rispondi in breve. Evita risposte vuote o burocratiche come "Non è specificato" o "Nulla": se non ci sono urgenze, formula una breve osservazione viva o curiosa su ciò che il Capo sta costruendo o facendo.
2) "segna": SOLO cose dette chiaramente dal Capo negli ULTIMI SCAMBI e NON già presenti in CALENDARIO o LISTA SPESA: impegni futuri {title, date "yyyy-mm-dd", time "HH:mm" o ""}, cose da comprare, note da non dimenticare. Mai inventare: nel dubbio lascia vuoto.
3) "dire": UNA frase breve, calda e utile da dire al Capo ADESSO, solo se serve davvero o è un'idea brillante; altrimenti "".
4) "grande": true solo se serve un lavoro lungo (un piano, una ricerca) da fare con un modello forte; descrivilo in "compito".
Rispondi SOLO con JSON: {"domande":[{"d":"...","r":"..."}],"segna":{"eventi":[],"spesa":[],"note":[]},"dire":"","grande":false,"compito":""}`;

/** Estrae il primo oggetto JSON da una risposta (anche con testo attorno o dentro ```). */
export function parseJsonLoose(text) {
  const t = String(text || '');
  const start = t.indexOf('{');
  if (start < 0) return null;
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < t.length; i++) {
    const c = t[i];
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) { try { return JSON.parse(t.slice(start, i + 1)); } catch { return null; } }
  }
  return null;
}

async function askSmall(db, env, text, ms) {
  if (!env?.AI?.run) return null;
  const off = memGet(db, 'pensieroModelOff', {});
  for (const model of SMALL_MODELS) {
    if (off[model] && off[model] > ms) continue;
    try {
      const res = await Promise.race([
        env.AI.run(model, { messages: [{ role: 'system', content: SMALL_PROMPT }, { role: 'user', content: text }], max_tokens: 400, temperature: 0.2 }),
        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 15_000)),
      ]);
      const out = typeof res === 'string' ? res : res?.response ?? res?.choices?.[0]?.message?.content ?? '';
      const parsed = typeof out === 'object' && out ? out : parseJsonLoose(out);
      if (parsed) return { model, parsed };
    } catch (e) {
      // Modello che non esiste (o non risponde): in pausa per un giorno, si prova il prossimo.
      off[model] = ms + (/timeout/.test(String(e?.message)) ? 3600_000 : DAY);
      memSet(db, 'pensieroModelOff', off);
    }
  }
  return null;
}

const fold = (t) => String(t ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const sigWords = (t) => fold(t).split(/[^a-z0-9]+/).filter(w => w.length >= 4);
/**
 * Quello che il modello piccolo vuole segnare deve venire dalle parole del Capo, non da quelle di Kestra
 * (backup del 03/12: "Doom Burger Big Box" in lista spesa letto dallo scontrino descritto da Kestra,
 * "Ci vediamo in cucina, Capo!" salvato come nota, "Piano di allenamento" due volte in calendario).
 * Senza scambi (chiamata diretta) non si filtra.
 */
export function grounded(text, exchanges, share = 0.5) {
  if (!Array.isArray(exchanges) || !exchanges.length) return true;
  const said = new Set(exchanges.flatMap(e => sigWords(e.u)));
  const w = sigWords(text);
  if (!w.length) return false;
  const hit = w.filter(x => said.has(x) || [...said].some(y => y.startsWith(x.slice(0, 5)) || x.startsWith(y.slice(0, 5)))).length;
  return hit / w.length >= share;
}

/** "dire" che ripete una frase già detta da Kestra o dal Capo, o una promessa a vuoto: non si manda. */
export function parrots(dire, exchanges = []) {
  const d = fold(dire).replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!d || /\b(?:ci penso io|me ne occupo|ci vediamo|lo faccio subito)\b/.test(d)) return true;
  return exchanges.some(e => [e.k, e.u].some(x => { const y = fold(x).replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim(); return y && (y.includes(d) || d.includes(y)); }));
}

/** Applica quello che il pensiero ha deciso di segnare. Ritorna le frasi di quello che ha fatto davvero. */
export function applySegna(db, segna, ms, tz, exchanges = []) {
  const done = [];
  const nowIso = nowIsoOf(ms, tz);
  const today = todayOf(ms, tz);
  for (const e of (Array.isArray(segna?.eventi) ? segna.eventi : []).slice(0, 3)) {
    if (!e || !/^\d{4}-\d{2}-\d{2}$/.test(String(e.date)) || String(e.date) < today) continue;
    if (!grounded(e.title, exchanges, 0.34)) continue;
    const ev = calendario.add(db, { title: e.title, date: e.date, time: e.time, source: 'pensiero' }, ms, tz);
    if (ev && !ev.dup) done.push(`${ev.title} ${calendario.whenLabel(ev, ms, tz)} in calendario`);
  }
  const items = (Array.isArray(segna?.spesa) ? segna.spesa : []).map(x => String(x?.name ?? x).trim())
    .filter(x => x && x.length <= 40 && !/\[object \w+\]/i.test(x) && grounded(x, exchanges)).slice(0, 8);
  const added = items.length ? spesa.add(db, items, nowIso, 'pensiero') : [];
  if (added.length) done.push(`${spesa.say(added)} nella lista della spesa`);
  for (const n of (Array.isArray(segna?.note) ? segna.note : []).slice(0, 2)) {
    const t = String(n?.text ?? n).trim();
    if (t.length >= 6 && grounded(t, exchanges) && memory.remember(db, { module: 'note', text: t, description: 'note prese al volo dal Capo' }, nowIso)) done.push(`la nota "${t.slice(0, 60)}"`);
  }
  return done;
}

const hash = (s) => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) | 0; return (h >>> 0).toString(36); };

/**
 * Un giro di pensiero (dal battito del Durable Object). Al massimo uno ogni 5 minuti.
 * Ritorna { domande, proposte, segnati, modello } oppure null se non era il momento.
 */
export async function think(db, env, ms, tz, { force = false } = {}) {
  const last = Number(memGet(db, 'pensieroAt', 0));
  if (!force && ms - last < 5 * 60_000) return null;
  memSet(db, 'pensieroAt', ms);
  const s = situation(db, ms, tz);
  const domande = [];
  const proposte = [];
  let segnati = [], modello = '';
  if (initiative.settings(db).level !== 'off') {
    for (const q of reflexQuestions(s, ms, tz)) {
      domande.push({ d: q.d, r: q.r, fonte: 'regole' });
      if (q.propose) {
        const r = initiative.propose(db, q.propose, ms, tz);
        if (r === 'sent' || r === 'queued') { proposte.push(q.propose.text); if (q.task) kvSet(db, 'pensieroCompito', { at: ms, compito: q.task }); }
      }
    }
  }
  // Il modello piccolo pensa solo quando c'è qualcosa di nuovo (scambi o situazione cambiata), fuori dalle ore di silenzio.
  const text = situationText(s, ms, tz);
  const sig = hash(text.replace(/ADESSO:[^\n]*\n/, ''));
  const st = state(db);
  const day = todayOf(ms, tz);
  const n = st.day === day ? st.n : 0;
  const fresh = s.exchanges.length > 0 || sig !== st.sig;
  if (env?.AI && n < PER_DAY && fresh && (force || !initiative.isQuiet(db, ms, tz))) {
    // Una sola scrittura per giro: dove è arrivato, quante volte oggi, cosa ha già visto.
    kvSet(db, STATE, { upto: s.lastId, day, n: n + 1, sig });
    const got = await askSmall(db, env, text, ms);
    if (got) {
      modello = got.model;
      const p = got.parsed;
      for (const q of (Array.isArray(p.domande) ? p.domande : []).slice(0, 3)) if (q?.d) domande.push({ d: String(q.d).slice(0, 160), r: String(q.r || '').slice(0, 200), fonte: 'modello locale' });
      // Solo dagli scambi delle ultime 6 ore: il modello piccolo non deve inventare impegni dal nulla.
      if (s.exchanges.length) segnati = applySegna(db, p.segna, ms, tz, s.exchanges);
      if (segnati.length) {
        const r = initiative.propose(db, { key: 'pens:segnati:' + hash(segnati.join()), text: `Ripensando a quello che mi hai detto ho segnato anche ${spesa.say(segnati)}.`, cooldownMs: DAY }, ms, tz);
        if (r === 'sent' || r === 'queued') proposte.push('segnati');
      }
      const dire = String(p.dire || '').trim();
      if (dire.length > 8 && !parrots(dire, s.exchanges) && initiative.settings(db).level !== 'off') {
        const r = initiative.propose(db, { key: 'pens:dire:' + hash(dire.toLowerCase().slice(0, 50)), text: dire.slice(0, 300), cooldownMs: 12 * 3600_000 }, ms, tz);
        if (r === 'sent' || r === 'queued') proposte.push(dire);
      }
      if (p.grande && String(p.compito || '').trim().length > 10) {
        const c = String(p.compito).trim().slice(0, 200);
        const r = initiative.propose(db, { key: 'pens:compito:' + hash(c.toLowerCase().slice(0, 50)), text: `Ci ho pensato: potrei ${c.replace(/^\w/, x => x.toLowerCase())}. Se vuoi dimmi "fallo" e ci lavoro con i modelli forti.`, cooldownMs: 2 * DAY }, ms, tz);
        if (r === 'sent' || r === 'queued') { proposte.push(c); kvSet(db, 'pensieroCompito', { at: ms, compito: c }); }
      }
    }
  }
  // Si scrive il diario dei pensieri solo quando è successo qualcosa (ogni riga conta nel limite di Cloudflare).
  // Le stesse domande del giro prima ("Cosa ha in mente il Capo per la lezione B2?" ogni 15 minuti, backup del 03/12)
  // non si riscrivono: solo novità, proposte o cose segnate.
  if (domande.length && (proposte.length || segnati.length || modello)) {
    const log = kvGet(db, 'pensieri', []);
    const qsig = (list) => hash((list || []).map(q => fold(q.d).replace(/\d+/g, '#')).join('|'));
    const same = log.length && qsig(log[log.length - 1].domande) === qsig(domande.slice(0, 5));
    if (proposte.length || segnati.length || !same) {
      kvSet(db, 'pensieri', [...log.slice(-29), { at: nowIsoOf(ms, tz), domande: domande.slice(0, 5), proposte, segnati, modello }]);
    }
  }
  return { domande, proposte, segnati, modello };
}

/** "fallo" dopo un compito proposto dal pensiero: ritorna il compito (una volta sola, entro 12 ore). */
export function takeProposedTask(db, ms) {
  const c = kvGet(db, 'pensieroCompito', null);
  if (!c || ms - c.at > 12 * 3600_000) return null;
  kvSet(db, 'pensieroCompito', null);
  return c.compito;
}
