// Revisore delle lezioni (Alessio, 24/11/2026): "deve capire veramente quando sbaglio e non dirmi bravo anche se
// quello che ho scritto è sbagliato". Mentre la tutor prepara la risposta, un secondo modello controlla SOLO la
// frase inglese del Capo e restituisce gli errori. Se la tutor ne ha saltato qualcuno o lo ha lodato, la correzione
// si aggiunge alla risposta; gli errori finiscono comunque nel registro dei progressi (così si ripassano dopo).

import * as router from './router.js';

const SYSTEM = `Sei un revisore severo di inglese (livello B2). Ricevi l'ultima domanda della tutor e la risposta dello studente.
Trova TUTTI gli errori reali dello studente: grammatica, tempi verbali, preposizioni, articoli, ordine delle parole, lessico sbagliato o innaturale, risposta che non segue la consegna. Non contare maiuscole, punteggiatura e, se la risposta è a voce, parole storpiate dalla trascrizione. Una forma corretta alternativa NON è un errore.
Rispondi SOLO con JSON: {"errors":[{"wrong":"parte sbagliata","right":"forma corretta","why":"perché, in italiano, max 12 parole"}]}. Se è tutto giusto: {"errors":[]}.`;

/** Gli errori dal testo del modello; null se la risposta non è leggibile (il controllo allora non conta). */
export function parseErrors(text) {
  const raw = String(text || '');
  const m = raw.match(/\{[\s\S]*\}/);
  if (!m) return null;
  let obj;
  try { obj = JSON.parse(m[0]); } catch { return null; }
  if (!obj || !Array.isArray(obj.errors)) return null;
  return obj.errors
    .map(e => ({ wrong: String(e?.wrong || '').trim().slice(0, 120), right: String(e?.right || '').trim().slice(0, 120), why: String(e?.why || '').trim().slice(0, 120) }))
    .filter(e => e.wrong && e.right && e.wrong.toLowerCase() !== e.right.toLowerCase())
    .slice(0, 6);
}

/** Controlla la frase del Capo. Mai più di 14 secondi: se il revisore non risponde la lezione va avanti lo stesso. */
export async function check(db, env, { text, lastTutor = '', voice = false, fetchFn, now, tz }) {
  const user = `${lastTutor ? `DOMANDA DELLA TUTOR:\n${String(lastTutor).slice(-1200)}\n\n` : ''}RISPOSTA DELLO STUDENTE${voice ? ' (a voce, trascritta)' : ''}:\n${String(text).slice(0, 1500)}`;
  const run = router.chat(db, env, { tier: 'smart', maxTokens: 500, fetchFn, now, tz, timeoutMs: 12_000,
    build: () => [{ role: 'system', content: SYSTEM }, { role: 'user', content: user }] })
    .then(r => parseErrors(r?.text)).catch(() => null);
  let timer;
  const limit = new Promise(ok => { timer = setTimeout(() => ok(null), 14_000); });
  try { return await Promise.race([run, limit]); } finally { clearTimeout(timer); }
}

const norm = (s) => String(s || '').toLowerCase().replace(/[’']/g, "'").replace(/[^\p{L}\p{N}' ]+/gu, ' ').replace(/\s+/g, ' ').trim();
const PRAISE_RE = /^\s*(?:(?:molto\s+)?bene|bravo|bravissimo|ottimo|perfetto|esatto|giusto|corretto|great|perfect|excellent|well\s+done|good(?:\s+job)?|correct|exactly|nice|right)\b[^.!?\n]{0,40}[.!?]+\s*/i;

/**
 * Mette insieme risposta della tutor e revisione: gli errori che la tutor non ha corretto si aggiungono in fondo,
 * e se la tutor ha aperto con un complimento nonostante gli errori, il complimento sparisce.
 */
export function merge(reply, errors) {
  let out = String(reply || '');
  if (!errors?.length) return { reply: out, added: [] };
  const seen = norm(out);
  const missed = errors.filter(e => !seen.includes(norm(e.right)));
  if (!missed.length) return { reply: out, added: [] };
  out = out.replace(PRAISE_RE, '');
  const lines = missed.map(e => `• "${e.wrong}" → "${e.right}"${e.why ? ` (${e.why})` : ''}`);
  out = `${out.trim()}\n\n${missed.length === 1 ? 'Attenzione, c\'è un errore da correggere' : 'Attenzione, ci sono errori da correggere'}:\n${lines.join('\n')}`.trim();
  return { reply: out, added: missed };
}
