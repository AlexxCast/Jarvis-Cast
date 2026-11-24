// Kestra intermediaria con Claude (Alessio, 24/11/2026): "io comunico con Kestra, ma dietro c'è Kestra che parla
// con Claude e mi risponde con lui". Il modello di Kestra decide da solo quando una richiesta va a Claude
// (azione `claude`); il telefono usa l'app di Claude come farebbe lui (device/ClaudeBridge.kt), aspetta anche a
// lungo mentre Claude pensa, legge la risposta e la rimanda qui, così Kestra sa cosa ha detto Claude.

import { kvGet, kvSet } from './db.js';
import * as continuity from './continuity.js';

// Come brain.addMessage (senza importare brain.js, che importa questo file).
const addMessage = (db, session, role, text, at, meta = null) =>
  db.run('INSERT INTO messages (session, role, text, at, meta) VALUES (?, ?, ?, ?, ?)', session, role, text, at, meta ? JSON.stringify(meta) : null);

const MODES = new Set(['chiedi', 'continua', 'lezione', 'leggi']);
const KNOWN = 'claudeProjects';
const LAST = 'claudeLast';

/** Azione del modello → azione per il telefono. null se non è valida. */
export function deviceAction(a) {
  const project = String(a?.project || '').trim().slice(0, 60);
  const message = String(a?.message || a?.text || a?.question || '').trim().slice(0, 4000);
  let mode = String(a?.mode || '').toLowerCase().trim();
  if (!MODES.has(mode)) mode = message ? 'chiedi' : 'continua';
  if (mode === 'chiedi' && !message) return null;
  return { type: 'claude', project, message, mode };
}

export function knownProjects(db) {
  const l = kvGet(db, KNOWN, []);
  return Array.isArray(l) ? l : [];
}

function noteProject(db, name) {
  const n = String(name || '').trim().slice(0, 60);
  if (!n) return;
  const l = knownProjects(db);
  if (l.some(x => x.toLowerCase() === n.toLowerCase())) return;
  kvSet(db, KNOWN, [...l, n].slice(-20));
}

/** Il telefono riporta una risposta di Claude: entra nelle chat di Kestra e nel filo di continuità. */
export function saveReply(db, { project = '', question = '', reply = '', files = [] }, ms, tz, nowIso) {
  const text = String(reply || '').trim().slice(0, 12000);
  if (!text) return null;
  const p = String(project || '').trim().slice(0, 60);
  const f = (Array.isArray(files) ? files : []).map(x => String(x).slice(0, 120)).filter(Boolean).slice(0, 10);
  const session = 'claude:' + (p || 'app').toLowerCase().replace(/[^a-z0-9]+/g, '-');
  if (question) addMessage(db, session, 'user', String(question).slice(0, 4000), nowIso, { via: 'kestra' });
  addMessage(db, session, 'assistant', text, nowIso, { model: 'claude-app', files: f.length ? f : undefined });
  noteProject(db, p);
  const last = { at: nowIso, project: p, question: String(question || '').slice(0, 600), reply: text.slice(0, 3000), files: f };
  kvSet(db, LAST, last);
  continuity.record(db, { ms, tz, sessionId: session, chatTitle: `Claude${p ? ' › ' + p : ''}`, userText: last.question || '(conversazione con Claude)', reply: text.slice(0, 300), applied: [], device: [], touched: ['progetti'] });
  return last;
}

/** Riga per il contesto del modello: progetti Claude conosciuti e ultima risposta (solo se se ne parla). */
export function contextBlock(db, userText) {
  const known = knownProjects(db);
  const last = kvGet(db, LAST, null);
  const lines = [`PROGETTI SU CLAUDE (app sul telefono): ${known.length ? known.join(', ') : 'nessuno conosciuto ancora (Inglese B2 e Monomitos esistono)'}`];
  if (last && /claude|cosa (?:ha|mi ha) (?:detto|risposto)|risposta|file|pdf|documento|lezione|progetto/i.test(String(userText))) {
    lines.push(`ULTIMA RISPOSTA DI CLAUDE (${last.at}${last.project ? ', progetto ' + last.project : ''}): domanda "${last.question}" → "${last.reply.slice(0, 1500)}"${last.files.length ? ` · file: ${last.files.join(', ')}` : ''}`);
  }
  return lines.join('\n');
}

export const CLAUDE_RULE = `SEI L'INTERMEDIARIA TRA IL CAPO E CLAUDE. Il Capo parla solo con te; dietro, quando serve, parli tu con Claude (l'app sul suo telefono, con i suoi progetti) usando l'azione claude {project, message, mode}:
- mode "lezione": lezioni e studio guidato (es. inglese B2 → progetto "Inglese B2" su Claude): apri il progetto e il Capo continua la conversazione con Claude a voce, tramite te.
- mode "chiedi": una domanda o un lavoro da far fare a Claude (spiegazioni lunghe, documenti, PDF, ragionamenti difficili, cose dei suoi progetti Claude). message = la richiesta completa e autosufficiente, scritta come la scriverebbe il Capo.
- mode "continua": riapre la chat più recente del progetto per proseguire. mode "leggi": leggi il progetto e riassumilo.
Usala da sola quando la richiesta è da Claude (studio, progetti su Claude, lavori lunghi di testo); per le cose veloci (calendario, spesa, telefono, PC, dieta, domande brevi) fai tu. Nella reply di' in mezza frase che lo chiedi a Claude e che lo avviserai quando risponde (Claude può metterci minuti: non dire che la risposta è pronta).`;
