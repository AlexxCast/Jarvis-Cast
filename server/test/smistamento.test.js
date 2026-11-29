// Messaggi e mail in arrivo (28/11): riassunto + risposta proposta per le cose importanti, risposta da sola solo
// per le cose semplici di persone note; battito del cuore da qualunque sorgente; salute del PC.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeDb, fakeFetch, deps, T0 } from './helpers.js';
import * as initiative from '../src/initiative.js';
import * as smistamento from '../src/smistamento.js';
import * as phone from '../src/phone.js';
import * as salute from '../src/salute.js';
import * as pcSalute from '../src/pc_salute.js';
import { kvGet } from '../src/db.js';

const ENV = { GEMINI_API_KEY: 'k' };
const MIN = 60_000;
// Le 10 del mattino: niente ore di silenzio.
const DAY_MS = Date.parse('2026-11-28T09:00:00Z');
const clockAt = (ms) => ({ ms });
const notif = (title, text, app = 'com.whatsapp', label = 'WhatsApp') => ({ app, label, title, text, at: DAY_MS });

function feed(db, items, ms = DAY_MS) {
  const got = initiative.ingestNotifications(db, items, ms, 'Europe/Rome');
  return smistamento.enqueue(db, got.fresh, ms);
}

test('mail di un\'azienda per il tirocinio: riassunto e risposta proposta, mai da sola', async () => {
  const db = makeDb();
  feed(db, [notif('Studio Rossi Srl', 'Gentile Alessio, possiamo fare il colloquio per il tirocinio giovedì alle 10?', 'com.google.android.gm', 'Gmail')]);
  const tasks = [];
  const f = fakeFetch(() => JSON.stringify({ importanza: 'alta', riassunto: 'Lo Studio Rossi propone il colloquio per il tirocinio giovedì alle 10.', serve_risposta: true, risposta: 'Buongiorno, giovedì alle 10 va benissimo. Grazie, Alessio', da_sola: true }));
  const d = { ...deps(f, clockAt(DAY_MS)), pushTask: (g, s) => tasks.push([g, s]) };
  await smistamento.run(db, ENV, d);
  assert.equal(tasks.length, 0, 'tirocinio e mail: mai da sola anche se il modello dice di sì');
  const inbox = db.all('SELECT text FROM inbox');
  assert.match(inbox.at(-1).text, /Studio Rossi.*colloquio.*Ti propongo di rispondere/);
  assert.match(smistamento.pendingContext(db, DAY_MS), /MESSAGGIO IN ATTESA DI RISPOSTA/);
  // Il Capo dice "rispondi": il phone_task nato dalla chat è già approvato, il telefono non richiede conferma.
  const goal = 'Apri Gmail, apri la mail di Studio Rossi Srl, rispondi: giovedì alle 10 va benissimo';
  assert.equal(smistamento.approveFromChat(db, 'sì rispondi', [goal], DAY_MS + MIN), true);
  assert.equal(smistamento.isAuthorized(db, goal, DAY_MS + 2 * MIN), true);
  assert.equal(smistamento.isAuthorized(db, goal, DAY_MS + 40 * MIN), false, 'l\'approvazione scade');
});

test('saluto semplice di un amico già noto: risponde da sola, e il telefono non chiede conferma', async () => {
  const db = makeDb();
  feed(db, [notif('Marco', 'ciao!')], DAY_MS - 30 * MIN);
  smistamento.run(db, ENV, { ...deps(fakeFetch(() => '{}'), clockAt(DAY_MS)), pushTask: () => {} });
  feed(db, [notif('Marco', 'grazie ancora per ieri sera')]);
  const tasks = [];
  const f = fakeFetch(() => JSON.stringify({ importanza: 'bassa', riassunto: 'Marco ti ringrazia per ieri sera.', serve_risposta: true, risposta: 'Figurati, è stato un piacere!', da_sola: true }));
  await smistamento.run(db, ENV, { ...deps(f, clockAt(DAY_MS)), pushTask: (g, s) => tasks.push([g, s]) });
  assert.equal(tasks.length, 1);
  assert.match(tasks[0][0], /WhatsApp.*Marco.*Figurati/);
  assert.match(tasks[0][1], /rispondo io a Marco/);
  assert.equal(smistamento.isAuthorized(db, tasks[0][0], DAY_MS + MIN), true);
  // phone.step riceve il compito con la conferma già data: il prompt è quello "confermato".
  let sys = '';
  const pf = fakeFetch((url, body) => { sys = body.messages[0].content; return '{"do":"open_app","text":"WhatsApp"}'; });
  await phone.step(db, ENV, deps(pf, clockAt(DAY_MS + MIN)), { goal: tasks[0][0], step: 0, history: [], screen: { app: 'launcher', items: [] } });
  assert.doesNotMatch(sys, /fermati con ask dicendo cosa stai per fare/i);
});

test('sconosciuto, gruppi, soldi: mai risposte da sole; promo e codici non arrivano al modello', async () => {
  const db = makeDb();
  assert.equal(feed(db, [notif('Numero nuovo', 'ciao sono Luca')]), 1);
  const tasks = [];
  const f = fakeFetch(() => JSON.stringify({ importanza: 'bassa', riassunto: 'Luca saluta.', serve_risposta: true, risposta: 'Ciao Luca!', da_sola: true }));
  await smistamento.run(db, ENV, { ...deps(f, clockAt(DAY_MS)), pushTask: (g) => tasks.push(g) });
  assert.equal(tasks.length, 0, 'prima volta che scrive: niente risposta automatica');
  assert.equal(feed(db, [notif('Banca', 'Il tuo codice di verifica è 123456', 'com.android.messaging', 'Messaggi')]), 0);
  assert.equal(feed(db, [notif('Shop', '50% di sconto solo oggi')]), 0);
});

test('battito alto da fermo per 10 minuti: Kestra si attiva anche di notte; durante lo sport no', () => {
  const db = makeDb();
  const night = Date.parse('2026-11-28T02:00:00Z');
  const samples = Array.from({ length: 11 }, (_, i) => ({ at: night - (10 - i) * MIN, bpm: 128 + (i % 3) }));
  const out = salute.ingest(db, { source: 'health-connect', samples }, night, 'Europe/Rome');
  assert.equal(out.alert, 'alto');
  assert.match(db.all('SELECT text FROM inbox').at(-1).text, /battito è alto.*112/);
  const db2 = makeDb();
  assert.equal(salute.ingest(db2, { source: 'wear', samples, activity: true }, night, 'Europe/Rome').alert, null);
  assert.equal(salute.ingest(makeDb(), { source: 'wear', samples: [{ at: night, bpm: 160 }] }, night, 'Europe/Rome').alert, null, 'un picco solo non basta');
  assert.match(salute.context(makeDb(), night), /nessun orologio/);
});

test('salute del PC: disco C: quasi pieno, motivo dello spegnimento al riavvio, PC muto mentre lavorava', () => {
  const db = makeDb();
  const hb = { id: 'desktop-ghideon', kind: 'desktop', name: 'Ghideon', metrics: { health: { diskFreeGb: 2.1, crash: { kind: '41', at: '2026-11-28T10:02:11', why: 'spento di colpo' } } } };
  const sent = pcSalute.onHeartbeat(db, hb, DAY_MS, 'Europe/Rome');
  assert.equal(sent.length, 2);
  const texts = db.all('SELECT text FROM inbox').map(r => r.text).join('\n');
  assert.match(texts, /disco C: è quasi pieno.*2\.1 GB.*D: o E:/);
  assert.match(texts, /si è riacceso.*spento di colpo/);
  assert.equal(pcSalute.onHeartbeat(db, hb, DAY_MS + MIN, 'Europe/Rome').length, 0, 'niente doppioni');
});
