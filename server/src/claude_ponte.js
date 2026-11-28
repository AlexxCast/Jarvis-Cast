// Progetti sempre attivi (Alessio, 24/11/2026): "Kestra deve comunicare coi progetti direttamente e funzionare
// sempre, non può dipendere da Claude aperto sul telefono" (un domani anche dal robot).
// I progetti vivono in Kestra, sul server: aprirli, farci lezione o farci lavorare i modelli forti funziona dal
// telefono bloccato, dal PC o da qualunque corpo. L'app di Claude sul telefono resta un aiuto in più: la si usa
// solo se il Capo nomina Claude, e se Claude non risponde entro 10 minuti il lavoro lo fa Kestra nel progetto.

import { kvGet, kvSet } from './db.js';
import * as projects from './projects.js';
import * as continuity from './continuity.js';

// Come brain.addMessage (senza importare brain.js, che importa questo file).
const addMessage = (db, session, role, text, at, meta = null) =>
  db.run('INSERT INTO messages (session, role, text, at, meta) VALUES (?, ?, ?, ?, ?)', session, role, text, at, meta ? JSON.stringify(meta) : null);

const MODES = new Set(['chiedi', 'continua', 'lezione', 'leggi']);
const KNOWN = 'claudeProjects';
const LAST = 'claudeLast';
const PENDING = 'claudePending';
export const FALLBACK_MS = 10 * 60_000;

/** Il Capo ha nominato Claude: solo allora si passa anche dall'app di Claude sul telefono. */
export const WANTS_CLAUDE_RE = /\bclaude\b/i;

const clip = (v, n) => String(v || '').trim().slice(0, n);

/** Azione del modello → azione per il telefono (app di Claude). null se non è valida. */
export function deviceAction(a) {
  const project = clip(a?.project || a?.name, 60);
  const message = clip(a?.message || a?.text || a?.question || a?.goal, 4000);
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
  const n = clip(name, 60);
  if (!n) return;
  const l = knownProjects(db);
  if (l.some(x => x.toLowerCase() === n.toLowerCase())) return;
  kvSet(db, KNOWN, [...l, n].slice(-20));
}

/** Il progetto di Kestra con quel nome; se non c'è e create è vero, nasce (vuoto, da riempire con istruzioni e file). */
export function kestraProject(db, name, nowIso, ms, { create = false } = {}) {
  const n = clip(name, 60);
  if (!n) return null;
  const found = projects.findByName(db, n);
  if (found) return projects.getProject(db, found.id);
  if (!create) return null;
  return projects.getProject(db, projects.createProject(db, { name: n }, nowIso, ms));
}

/**
 * Azione `progetto` (e la vecchia `claude`): il lavoro si fa nel progetto di Kestra, sempre.
 * - lezione / continua / apri: Kestra entra nel progetto e la conversazione prosegue lì;
 * - chiedi / lavora: un compito con i modelli forti, con istruzioni e file del progetto, avvisa a lavoro finito;
 * - leggi: entra nel progetto (il riassunto lo fa il modello con il contesto del progetto).
 * Se il Capo ha nominato Claude e c'è una richiesta, la si manda anche all'app di Claude: il compito di Kestra
 * parte solo se Claude non risponde entro 10 minuti.
 * Ritorna { project, enter, job, device } oppure null se non c'è niente da fare.
 */
export function projectAction(db, a, { userText = '', activeProject = null, nowIso, ms }) {
  const name = clip(a?.project || a?.name, 60);
  const message = clip(a?.message || a?.text || a?.question || a?.goal, 2000);
  let mode = String(a?.mode || '').toLowerCase().trim();
  if (mode === 'lavora' || mode === 'compito') mode = 'chiedi';
  if (mode === 'apri') mode = 'continua';
  if (!MODES.has(mode)) mode = message ? 'chiedi' : 'continua';
  if (mode === 'chiedi' && !message) return null;
  const p = name ? kestraProject(db, name, nowIso, ms, { create: true }) : activeProject;
  if (!p) return null;
  noteProject(db, p.name);
  const viaClaude = WANTS_CLAUDE_RE.test(userText);
  const out = { project: p, enter: false, job: null, device: null };
  if (mode !== 'chiedi') {
    out.enter = !!projects.enterProject(db, p.id, { newChat: a?.new === true || a?.nuova === true }, nowIso, ms);
    if (viaClaude && a?.type === 'claude') out.device = deviceAction({ ...a, project: p.name });
    return out;
  }
  const job = { title: `${p.name}: ${message}`.slice(0, 80), goal: message, project: p.id };
  if (viaClaude) {
    out.device = deviceAction({ ...a, project: p.name, message, mode: 'chiedi' });
    kvSet(db, PENDING, { at: ms, project: p.name, pid: p.id, message, title: job.title });
  } else out.job = job;
  return out;
}

/** Battito: Claude non ha risposto in tempo (app chiusa, telefono bloccato, niente rete) → lo fa Kestra. */
export function checkPending(db, ms, startJob) {
  const p = kvGet(db, PENDING, null);
  if (!p || !p.at) return null;
  if (ms - p.at < FALLBACK_MS) return p.at + FALLBACK_MS;
  kvSet(db, PENDING, null);
  startJob({ title: p.title || p.message.slice(0, 60), project: p.pid || '',
    goal: `${p.message}\n\n(Era stato chiesto a Claude sul telefono, ma non ha risposto: fallo tu, bene e completo, in italiano.)` });
  return null;
}

/** Il telefono riporta una risposta di Claude: entra nel progetto di Kestra (o in una chat a parte) e nel filo di continuità. */
export function saveReply(db, { project = '', question = '', reply = '', files = [] }, ms, tz, nowIso) {
  const text = clip(reply, 12000);
  if (!text) return null;
  const p = clip(project, 60);
  const f = (Array.isArray(files) ? files : []).map(x => String(x).slice(0, 120)).filter(Boolean).slice(0, 10);
  const pending = kvGet(db, PENDING, null);
  if (pending && (!p || !pending.project || pending.project.toLowerCase() === p.toLowerCase())) kvSet(db, PENDING, null);
  const kp = kestraProject(db, p, nowIso, ms);
  let session = 'claude:' + (p || 'app').toLowerCase().replace(/[^a-z0-9]+/g, '-');
  if (kp) {
    const chat = projects.listChats(db, kp.id)[0] || projects.createChat(db, kp.id, 'Da Claude', nowIso, ms);
    session = chat.session;
    projects.touchChat(db, session, question || 'Risposta di Claude', nowIso);
  }
  if (question) addMessage(db, session, 'user', String(question).slice(0, 4000), nowIso, { via: 'kestra' });
  addMessage(db, session, 'assistant', text, nowIso, { model: 'claude-app', files: f.length ? f : undefined });
  noteProject(db, p);
  const last = { at: nowIso, project: p, question: String(question || '').slice(0, 600), reply: text.slice(0, 3000), files: f };
  kvSet(db, LAST, last);
  continuity.record(db, { ms, tz, sessionId: session, chatTitle: `Claude${p ? ' › ' + p : ''}`, userText: last.question || '(conversazione con Claude)', reply: text.slice(0, 300), applied: [], device: [], touched: ['progetti'] });
  return last;
}

// "Informati sul progetto X su Claude": il telefono legge lo schermo dell'app di Claude e lo manda in chat con questa frase.
const SEEN_RE = /^Ho letto sullo schermo dell'app di Claude (?:il progetto "([^"]{1,60})"|il progetto aperto|la lista dei miei progetti)[^\n]*\n<<<\n([\s\S]*?)\n>>>/;

/** Quello che il telefono ha visto di un progetto su Claude diventa un file del progetto di Kestra (che nasce se manca). */
export function importSeen(db, text, nowIso, ms) {
  const m = SEEN_RE.exec(String(text || ''));
  if (!m || !m[1] || m[2].trim().length < 40) return null;
  const p = kestraProject(db, m[1], nowIso, ms, { create: true });
  if (!p) return null;
  projects.upsertFile(db, p.id, { name: 'Visto su Claude.txt', content: m[2].trim().slice(0, 30000) }, nowIso);
  noteProject(db, p.name);
  return p;
}

/** Righe per il contesto del modello: i progetti di Kestra e, se se ne parla, l'ultima risposta di Claude. */
export function contextBlock(db, userText) {
  const list = projects.listProjects(db).slice(0, 12).map(p => p.name);
  const lines = [`PROGETTI DI KESTRA: ${list.length ? list.join(', ') : 'nessuno ancora'}`];
  const last = kvGet(db, LAST, null);
  if (last && /claude|cosa (?:ha|mi ha) (?:detto|risposto)|risposta|file|pdf|documento|lezione|progetto/i.test(String(userText))) {
    lines.push(`ULTIMA RISPOSTA DI CLAUDE (${last.at}${last.project ? ', progetto ' + last.project : ''}): domanda "${last.question}" → "${last.reply.slice(0, 1500)}"${last.files.length ? ` · file: ${last.files.join(', ')}` : ''}`);
  }
  return lines.join('\n');
}

export const PROJECT_RULE = `PROGETTI: vivono in Kestra e funzionano sempre (telefono bloccato, PC, qualunque dispositivo). Per aprirli o farci lavorare usa da sola l'azione progetto {project, mode, message}:
- mode "lezione" o "continua": entri nel progetto (es. "Inglese B2") e la conversazione prosegue lì, con le sue istruzioni, file e progressi. Se non esiste, nasce.
- mode "chiedi": un lavoro lungo dentro il progetto (spiegazioni, documenti, piani, ragionamenti difficili) con i modelli forti; message = richiesta completa e autosufficiente. Di' che avviserai a lavoro finito.
Claude (l'app sul telefono) è solo un aiuto in più: passa di lì solo se il Capo nomina Claude, e se Claude non risponde il lavoro lo fai tu. Le cose veloci falle subito senza azione progetto.`;
// Nome di prima, per chi lo importa ancora.
export const CLAUDE_RULE = PROJECT_RULE;
