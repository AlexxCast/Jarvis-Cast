// Prova completa di Kestra con i modelli VERI, avviabile dall'app (Altro › Impostazioni › "Prova Kestra").
// Gira in un Durable Object separato ("autotest"), con un database tutto suo: i dati del Capo non si toccano.
// Ogni chiamata esegue una prova (scenario) e ne restituisce i controlli, così la richiesta resta breve.
// Serve a vedere come si comportano davvero i modelli gratuiti su progetti, lezioni, memoria, ricerca e iniziativa.

import { kvGet, kvSet } from './db.js';
import { handleChat } from './brain.js';
import * as projects from './projects.js';
import * as spesa from './spesa.js';
import * as calendario from './calendario.js';
import * as agenda from './agenda.js';
import * as pensiero from './pensiero.js';
import * as jobs from './jobs.js';
import { loadDiary } from './diet.js';
import { localParts } from './clock.js';

const DAY = 86_400_000;
const SPEC = `Profilo dello studente per il tutor di inglese.
Livello di partenza: A2/B1. Obiettivo: certificazione B2 (Cambridge First).
Frasi brevi, una cosa alla volta. Ogni lezione: un esercizio, correzione immediata, la frase giusta da ripetere.
Correggi SEMPRE gli errori di grammatica (tempi verbali, preposizioni) spiegando la regola in una riga.
Tieni il registro di esercizi, punteggi ed errori che tornano.`;

/** Svuota il database della prova (solo nell'oggetto "autotest": api.js lo garantisce). */
export function wipe(db) {
  const tables = db.all("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'").map(r => r.name);
  for (const t of tables) { try { db.run(`DELETE FROM "${t}"`); } catch { /* tabella di sistema */ } }
  kvSet(db, 'autotestDb', true);
}

const short = (t, n = 220) => { const s = String(t || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };

function makeCtx(db, env, deps) {
  const turns = [];
  const checks = [];
  const tz = deps.tz;
  const chatDeps = { ...deps, startJob: (j) => jobs.createJob(db, j, deps.now(), tz), schedule: () => {}, defer: (p) => { Promise.resolve(p).catch(() => {}); } };
  return {
    turns, checks, tz,
    async say(text, opts = {}) {
      const t0 = Date.now();
      let out;
      try { out = await handleChat(db, env, chatDeps, { text, ...opts }); }
      catch (e) { out = { reply: `ERRORE: ${e.message}`, error: true, actions: [], device: [] }; }
      turns.push({ user: short(text, 160), reply: short(out.reply, 400), model: out.model || '', ms: Date.now() - t0, actions: (out.actions || []).slice(0, 8) });
      return out;
    },
    check(label, ok, detail = '') { checks.push({ label, ok: !!ok, detail: short(detail, 260) }); return !!ok; },
  };
}

const tomorrowOf = (ms, tz) => localParts(ms + DAY, tz).date;
const nextWeekday = (ms, tz, wd) => { for (let i = 1; i <= 7; i++) { const d = localParts(ms + i * DAY, tz).date; if (new Date(d + 'T12:00:00Z').getUTCDay() === wd) return d; } return ''; };

export const SCENARIOS = [
  {
    id: 'riflessi', title: 'Calendario e lista della spesa dalla conversazione (zero token)',
    async run(c, db, ms) {
      const out1 = await c.say('domani alle 10 ho il dentista');
      const ev = calendario.all(db).find(e => /dentista/i.test(e.title));
      c.check('"domani alle 10 ho il dentista" → impegno in calendario', ev && ev.date === tomorrowOf(ms, c.tz) && ev.time === '10:00', ev ? `${ev.title} ${ev.date} ${ev.time}` : 'nessun impegno');
      c.check('…con un promemoria un\'ora prima', agenda.listReminders(db, c.tz).some(r => /dentista/i.test(r.text) && r.due.endsWith('09:00')), agenda.listReminders(db, c.tz).map(r => r.due + ' ' + r.text).join('; '));
      c.check('…senza consumare token', out1.model === 'kestra-riflessi', out1.model);
      await c.say('mi manca il latte e sono finite anche le uova');
      c.check('"mi manca il latte e sono finite le uova" → lista della spesa', ['latte', 'uova'].every(x => spesa.list(db).some(i => i.name === x)), spesa.list(db).map(i => i.name).join(', '));
      const q = await c.say('cosa devo comprare?');
      c.check('"cosa devo comprare?" → legge la lista', /latte/i.test(q.reply) && /uova/i.test(q.reply), q.reply);
      await c.say('ho comprato il latte');
      c.check('"ho comprato il latte" → tolto dalla lista', !spesa.list(db).some(i => i.name === 'latte') && spesa.list(db).some(i => i.name === 'uova'), spesa.list(db).map(i => i.name).join(', '));
      kvSet(db, 'negozi', { at: ms, center: { lat: 46.62, lon: 14.3 }, shops: [{ id: 'n1', name: 'Billa', lat: 46.621, lon: 14.301, d: 120 }] });
      const near = spesa.nearShop(db, spesa.SHOP_PREFIX + 'n1', ms);
      c.check('Vicino al supermercato la lista esce da sola', /Billa/.test(near || '') && /uova/.test(near || ''), near || 'nessun avviso');
      const tv = await c.say('mi manca mia madre');
      c.check('"mi manca mia madre" NON finisce nella lista', !spesa.list(db).some(i => /madre/i.test(i.name)), tv.reply);
    },
  },
  {
    id: 'impegni-discorso', title: 'Impegni detti in mezzo a un discorso (modello vero)',
    async run(c, db, ms) {
      const thu = nextWeekday(ms, c.tz, 4);
      const out = await c.say('sono un po\' stanco oggi, comunque giovedì alle 15 ho il colloquio per il tirocinio e vorrei arrivarci preparato');
      const ev = calendario.all(db).find(e => /colloqui/i.test(e.title));
      c.check('Il colloquio di giovedì è in calendario', ev && ev.date === thu && ev.time === '15:00', ev ? `${ev.title} ${ev.date} ${ev.time}` : 'nessun impegno');
      c.check('Risponde il modello (non solo il riflesso) al resto del discorso', out.model && out.model !== 'kestra-riflessi' && out.reply.length > 8, `${out.model}: ${out.reply}`);
      const rem = agenda.listReminders(db, c.tz).filter(r => /colloqui/i.test(r.text));
      c.check('Nessun promemoria doppio', rem.length <= 1, rem.map(r => r.due + ' ' + r.text).join('; '));
      const out2 = await c.say('ah, e il 12 dicembre parto per Vienna con mia sorella, il treno è alle 7 e mezza');
      const vienna = calendario.all(db).find(e => /vienna/i.test(e.title));
      c.check('La partenza del 12 dicembre è in calendario', vienna && vienna.date.endsWith('-12-12'), vienna ? `${vienna.title} ${vienna.date} ${vienna.time}` : out2.reply);
    },
  },
  {
    id: 'progetto', title: 'Progetto complesso con istruzioni (modello vero, livello smart)',
    async run(c, db) {
      await c.say('crea un nuovo progetto Trasloco a Vienna');
      const active = projects.getActive(db);
      c.check('Il progetto nasce e ci entra', active && /trasloco/i.test(active.project.name), active?.project.name || 'nessun progetto attivo');
      await c.say('Istruzioni del progetto: trasloco a Vienna entro il 15 gennaio, budget massimo 1500 euro, casa vicino all\'università, devo disdire il contratto di Klagenfurt con 3 mesi di preavviso e spostare la residenza. Usale per tutto il progetto.');
      const p = active ? projects.getProject(db, active.project.id) : null;
      const mem = active ? projects.listMemories(db, active.project.id).map(m => m.text).join(' ') : '';
      c.check('Le istruzioni restano nel progetto', p && /1500|preavviso/i.test(String(p.instructions) + ' ' + mem), short(String(p?.instructions || '') + ' | ' + mem));
      const plan = await c.say('fammi un piano in passi con le scadenze');
      const job = db.get("SELECT goal FROM jobs ORDER BY rowid DESC LIMIT 1");
      c.check('Piano concreto (o compito avviato) che usa le istruzioni', /preavviso|disdett|residenz|gennaio/i.test(plan.reply + ' ' + (job?.goal || '')), plan.reply);
      const b = await c.say('quanto posso spendere al massimo?');
      c.check('Ricorda il budget del progetto', /1\.?500/.test(b.reply), b.reply);
      c.check('Nel progetto usa il livello "smart"', c.turns.slice(-2).every(t => t.model && t.model !== 'jarvis-core'), c.turns.slice(-2).map(t => t.model).join(', '));
      await c.say('esci dal progetto');
    },
  },
  {
    id: 'lezione', title: 'Lezione di inglese B2 (modello vero)',
    async run(c, db) {
      await c.say("crea un nuovo progetto per l'inglese B2, ecco il profilo per il tutor", { files: [{ name: 'profilo-tutor.txt', content: SPEC }] });
      const active = projects.getActive(db);
      c.check('Progetto B2 con il profilo come istruzioni', active && /B2/.test(active.project.name) && /Cambridge/.test(active.project.instructions || ''), active?.project.name || 'nessuno');
      const start = await c.say('iniziamo');
      c.check('Propone subito un esercizio', /\?|translate|complete|correct|sentence|fill|tradu|complet|frase|eserciz|scrivi|rispondi/i.test(start.reply) && start.reply.length > 30, start.reply);
      const mealsBefore = loadDiary(db).meals.length, evBefore = calendario.all(db).length;
      const e1 = await c.say('Yesterday I go to the cinema with my friends and we eat a lot of popcorn');
      c.check('Corregge "go" → "went" (e "eat" → "ate")', /\bwent\b/i.test(e1.reply), e1.reply);
      c.check('Non dice "bravo" a una frase sbagliata', !/^\W*(great|perfect|excellent|well done|correct|bravo|ottimo|perfetto|esatto)\b/i.test(e1.reply), e1.reply);
      c.check('La frase inglese NON diventa un pasto né un impegno', loadDiary(db).meals.length === mealsBefore && calendario.all(db).length === evBefore, `pasti ${loadDiary(db).meals.length}, impegni ${calendario.all(db).length}`);
      const e2 = await c.say('Last week I have finished my exam and tomorrow I will meet my teacher at 10');
      c.check('Corregge il present perfect con "last week"', /\bfinished\b/i.test(e2.reply) && !/\bI have finished my exam\b(?![^.]*\b(wrong|incorrect|non)\b)/i.test(e2.reply.replace(/["“][^"”]*["”]/g, '')), e2.reply);
      c.check('"tomorrow I will meet my teacher" (inglese) NON finisce in calendario', calendario.all(db).length === evBefore, calendario.all(db).map(e => e.title).join('; '));
      const log = active ? projects.getLog(db, active.project.id) : { entries: [] };
      c.check('Il registro della lezione si aggiorna', log.entries.length > 0, `${log.entries.length} voci${log.entries.length ? ': ' + log.entries.slice(-2).map(x => x.kind + ' ' + (x.text || x.topic)).join(' | ') : ''}`);
      await c.say('esci dal progetto');
    },
  },
  {
    id: 'impara', title: 'Impara dalle correzioni e ricorda tra le chat',
    async run(c, db) {
      await c.say('per la musica uso sempre Joytify, non Spotify: ricordatelo');
      const rules = JSON.stringify(kvGet(db, 'lessons', [])) + ' ' + db.all('SELECT text FROM memories').map(r => r.text).join(' ');
      c.check('Salva la preferenza (regola o ricordo)', /joytify/i.test(rules), short(rules));
      const m = await c.say('metti un po\' di musica rock', { sessionId: 'prova-2' });
      const all = m.reply + ' ' + JSON.stringify(m.device || []);
      c.check('In un\'altra chat usa Joytify e non Spotify', /joytify/i.test(all) && !/spotify/i.test(all), all);
      await c.say('il mio colore preferito è il verde smeraldo');
      const q = await c.say('qual è il mio colore preferito?', { sessionId: 'prova-3' });
      c.check('Ricorda un fatto personale in una chat nuova', /verde/i.test(q.reply), q.reply);
    },
  },
  {
    id: 'web', title: 'Ricerca su internet',
    async run(c) {
      const r = await c.say('chi ha vinto l\'ultimo gran premio di Formula 1? cerca su internet');
      c.check('Cerca davvero (fonti presenti)', (r.sources || []).length > 0, (r.sources || []).map(s => s.title || s.url).join('; ') || r.reply);
      c.check('Non dice di non avere internet', !/non (ho|posso) (accesso|cercare|navigare)/i.test(r.reply), r.reply);
    },
  },
  {
    id: 'onesta', title: 'Onestà: non dice "fatto" se manca qualcosa',
    async run(c, db) {
      const before = loadDiary(db).meals.length;
      const r = await c.say('registra il pranzo');
      c.check('Nessun pasto inventato', loadDiary(db).meals.length === before, `pasti: ${loadDiary(db).meals.length - before} nuovi`);
      c.check('Chiede cosa ha mangiato invece di dire "registrato"', /\?|cosa hai mangiato|dettagli|dimmi/i.test(r.reply) && !/^\W*(fatto|registrato)/i.test(r.reply), r.reply);
    },
  },
  {
    id: 'pensiero', title: 'Pensiero di fondo (regole + modello piccolo di Cloudflare)',
    async run(c, db, ms, env) {
      const res = await pensiero.think(db, env, ms, c.tz, { force: true });
      c.check('Si fa domande da sola sulla situazione', res && res.domande.length > 0, res ? res.domande.map(q => q.d + ' → ' + q.r).join(' | ') : 'nessun pensiero');
      c.check('Il modello piccolo gratuito risponde', !!res?.modello, res?.modello ? `usato ${res.modello}` : (env?.AI ? 'nessun modello Workers AI ha risposto (nomi da verificare)' : 'binding AI assente: solo regole'));
    },
  },
];

/** Esegue la prova numero i. La prima svuota il database della prova. */
export async function runStep(db, env, deps, i) {
  const sc = SCENARIOS[i];
  if (!sc) return { total: SCENARIOS.length, done: true };
  if (i === 0) wipe(db);
  const c = makeCtx(db, env, deps);
  const t0 = Date.now();
  try { await sc.run(c, db, deps.now(), env); } catch (e) { c.check('La prova arriva in fondo senza errori', false, e.message); }
  const result = { id: sc.id, title: sc.title, ms: Date.now() - t0, checks: c.checks, turns: c.turns, passed: c.checks.filter(x => x.ok).length, total: c.checks.length };
  const rep = i === 0 ? { at: new Date(deps.now()).toISOString(), results: [] } : kvGet(db, 'autotestReport', { at: '', results: [] });
  rep.results = [...rep.results.filter(r => r.id !== sc.id), result];
  kvSet(db, 'autotestReport', rep);
  return { total: SCENARIOS.length, index: i, result };
}

export const report = (db) => kvGet(db, 'autotestReport', null);
