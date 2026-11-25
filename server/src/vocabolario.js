// Vocabolario che Kestra impara da sola (Alessio, 25/11/2026): "mappare gli errori frequenti così da aggiornare il
// vocabolario e accettare anche questi termini, tipo 'Abre croma', 'Apricromo': in maniera automatica, anche su Android".
//
// Come impara: un comando che non è andato ("abre croma") seguito entro poco da quello giusto ("apri chrome") dà la
// coppia sbagliato → giusto, se le parole si somigliano (non "apri spotify" → "apri chrome", che è un altro comando).
// Il PC impara dai suoi comandi locali e manda la coppia qui; il telefono impara qui dalle sue frasi a voce.
// Poi ogni frase che arriva (PC o telefono) viene corretta prima di capirla. kv 'vocab' = { sbagliato: {to, n, at} }.
import { kvGet, kvSet } from './db.js';

const MAX = 200;
export const MISS_MS = 30_000;
// Parole comuni da non toccare mai: correggerle cambierebbe il senso di frasi normali.
const KEEP = new Set(['il', 'lo', 'la', 'le', 'li', 'gli', 'i', 'un', 'una', 'di', 'da', 'a', 'in', 'su', 'per', 'con', 'e', 'o',
  'che', 'non', 'mi', 'ti', 'si', 'sì', 'no', 'ok', 'dai', 'poi', 'ora', 'kestra', 'capo', 'questo', 'quello', 'grazie']);
export const COMMAND_RE = /^(?:ehi |ok |kestra |ehi kestra )*(?:apri|aprimi|avvia|lancia|chiudi|chiama|metti|accendi|spegni|cartella|passa a|vai su|abre|apre|abri|a pre|a pri)\b|^(?:apri|abre|apre|abri)\w{3,}$/;

export function norm(s) {
  return String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9' ]+/g, ' ').replace(/'/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Somiglianza 0..1 (1 - distanza di Levenshtein / lunghezza). */
export function similar(a, b) {
  a = String(a); b = String(b);
  if (!a.length || !b.length) return 0;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return 1 - prev[b.length] / Math.max(a.length, b.length);
}

/** Coppie sbagliato → giusto da un comando fallito e da quello riuscito subito dopo. [] se non si somigliano. */
export function learnPairs(wrong, right) {
  const w = norm(wrong).split(' ').filter(Boolean);
  const r = norm(right).split(' ').filter(Boolean);
  if (!w.length || !r.length || w.length > 8 || r.length > 8 || w.join(' ') === r.join(' ')) return [];
  let i = 0;
  while (i < w.length && i < r.length && w[i] === r[i]) i++;
  let j = 0;
  while (j < w.length - i && j < r.length - i && w[w.length - 1 - j] === r[r.length - 1 - j]) j++;
  const wd = w.slice(i, w.length - j), rd = r.slice(i, r.length - j);
  if (!wd.length || !rd.length || wd.length > 3 || rd.length > 3) return [];
  const ok = (a, b) => a !== b && !KEEP.has(a) && similar(a.replace(/ /g, ''), b.replace(/ /g, '')) >= 0.5;
  // Stesso numero di parole: parola per parola ("abre croma" → "abre"→"apri", "croma"→"chrome")
  if (wd.length === rd.length) {
    const pairs = wd.map((a, k) => [a, rd[k]]).filter(([a, b]) => a !== b);
    if (pairs.length && pairs.every(([a, b]) => ok(a, b))) return pairs.map(([a, b]) => ({ wrong: a, right: b }));
  }
  const a = wd.join(' '), b = rd.join(' ');
  return ok(a, b) ? [{ wrong: a, right: b }] : [];
}

// Insegnare a mano, anche dal telefono (Alessio 25/11 sera): "quando dico cloud intendo Claude",
// "impara che breve vuol dire Brave". Solo queste forme esplicite: "X vuol dire Y" da solo è una frase normale.
const TEACH_RE = /^(?:kestra )?(?:quando dico|se dico|quando senti|se senti)\s+(.{2,40}?)\s+(?:intendo|vuol dire|significa|cioe|voglio dire)\s+(.{2,40})$/;
const TEACH2_RE = /^(?:kestra )?(?:impara che)\s+(.{2,40}?)\s+(?:vuol dire|significa|sta per|si dice|si scrive)\s+(.{2,40})$/;
const NOT_WRONG = /^(?:che|cosa|come|cos|chi|quale|perche|dove|questo|quello|non)\b/;

/** { wrong, right } se la frase insegna una parola, altrimenti null. strict = solo le forme esplicite. */
export function parseTeach(text, strict = false) {
  const t = norm(text);
  const m = TEACH_RE.exec(t) || TEACH2_RE.exec(t) || null;
  if (!m) return null;
  const wrong = m[1].trim().replace(/^(?:apri |la parola |il nome )/, '');
  const right = m[2].trim().replace(/^(?:apri |l app |l applicazione |il programma |la parola )/, '');
  if (NOT_WRONG.test(wrong) || wrong === right || wrong.split(' ').length > 3 || right.split(' ').length > 4 || KEEP.has(wrong)) return null;
  return { wrong, right };
}

function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

/** Corregge una frase col vocabolario imparato. vocab = { sbagliato: {to} } */
export function fixText(text, vocab) {
  let out = String(text || '');
  const entries = Object.entries(vocab || {}).filter(([k, v]) => k && v?.to).sort((x, y) => y[0].length - x[0].length);
  for (const [k, v] of entries) {
    const re = new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRe(k).replace(/ /g, '[\\s,]+')}(?=$|[^\\p{L}\\p{N}])`, 'giu');
    out = out.replace(re, (_, pre) => pre + v.to);
  }
  return out;
}

export function getVocab(db) {
  const v = kvGet(db, 'vocab', {});
  return v && typeof v === 'object' ? v : {};
}

/** Salva le coppie (una scrittura sola). Ritorna le coppie nuove o rafforzate. */
export function addPairs(db, pairs, ms = Date.now()) {
  const list = (Array.isArray(pairs) ? pairs : []).map(p => ({ wrong: norm(p?.wrong).slice(0, 40), right: norm(p?.right).slice(0, 40) }))
    .filter(p => p.wrong && p.right && p.wrong !== p.right && !KEEP.has(p.wrong));
  if (!list.length) return [];
  const v = { ...getVocab(db) };
  for (const p of list) {
    const old = v[p.wrong];
    v[p.wrong] = { to: p.right, n: old && old.to === p.right ? (old.n || 1) + 1 : 1, at: ms };
  }
  const keys = Object.keys(v);
  if (keys.length > MAX) {
    keys.sort((a, b) => (v[a].n - v[b].n) || (v[a].at - v[b].at)).slice(0, keys.length - MAX).forEach(k => delete v[k]);
  }
  kvSet(db, 'vocab', v);
  return list;
}

/**
 * Dopo una frase a voce (telefono): ricorda il comando che non ha fatto niente; se quello dopo, entro 30 s,
 * ha fatto qualcosa, impara la coppia. didAct = la risposta ha portato azioni o comandi al dispositivo.
 */
export function noteOutcome(db, text, didAct, ms = Date.now()) {
  const t = norm(text);
  if (!COMMAND_RE.test(t)) return [];
  const miss = kvGet(db, 'vocabMiss', null);
  if (!didAct) {
    if (!miss || miss.text !== t) kvSet(db, 'vocabMiss', { text: t, at: ms });
    return [];
  }
  if (!miss || ms - (miss.at || 0) > MISS_MS) return [];
  kvSet(db, 'vocabMiss', null);
  return addPairs(db, learnPairs(miss.text, t), ms);
}
