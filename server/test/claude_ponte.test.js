// Kestra intermediaria con Claude (24/11/2026): il modello decide da solo quando passare una richiesta a Claude
// (azione claude), il telefono riporta la risposta e Kestra la ricorda nelle sue chat.
import test from 'node:test';
import assert from 'node:assert/strict';
import { handleChat } from '../src/brain.js';
import { handleApi } from '../src/api.js';
import * as claudePonte from '../src/claude_ponte.js';
import * as projects from '../src/projects.js';
import { kvGet } from '../src/db.js';
import { makeDb, fakeFetch, deps, reply } from './helpers.js';

const ENV = { GEMINI_API_KEY: 'g', GROQ_API_KEY: 'q', JARVIS_TOKEN: 't' };
const T = Date.UTC(2026, 10, 24, 11, 0);
const systemOf = (call) => call.body.messages.find(m => m.role === 'system').content;

test('azione claude: modo scelto bene, richiesta vuota scartata', () => {
  assert.deepEqual(claudePonte.deviceAction({ project: 'Inglese B2', mode: 'lezione' }), { type: 'claude', project: 'Inglese B2', message: '', mode: 'lezione' });
  assert.equal(claudePonte.deviceAction({ project: 'X', message: 'spiegami il present perfect' }).mode, 'chiedi');
  assert.equal(claudePonte.deviceAction({ project: 'X', mode: 'boh' }).mode, 'continua');
  assert.equal(claudePonte.deviceAction({ mode: 'chiedi' }), null);
});

test('lezione B2 senza Claude: Kestra entra nel suo progetto (che nasce se manca), niente telefono', async () => {
  const db = makeDb();
  const f = fakeFetch(() => reply({ reply: 'Apro Inglese B2: iniziamo.', actions: [{ type: 'progetto', project: 'Inglese B2', mode: 'lezione' }] }));
  const out = await handleChat(db, ENV, deps(f, { ms: T }), { text: 'facciamo una lezione di inglese B2' });
  assert.match(systemOf(f.calls[0]), /PROGETTI: vivono in Kestra/);
  assert.ok(!(out.device || []).some(x => x.type === 'claude'), 'nessun bisogno dell\'app di Claude');
  assert.equal(projects.getActive(db).project.name, 'Inglese B2');
  assert.equal(projects.listenMode(db) !== null, true);
});

test('lavoro lungo in un progetto: compito con i modelli forti legato al progetto, anche con la vecchia azione claude', async () => {
  const db = makeDb();
  const pid = projects.createProject(db, { name: 'Monomitos', instructions: 'Saga fantasy' }, '2026-11-24T12:00', 1);
  const jobs = [];
  const d = { ...deps(fakeFetch(() => reply({ reply: 'Ci lavoro nel progetto Monomitos, ti avviso.', actions: [{ type: 'claude', project: 'monomitos', mode: 'chiedi', message: 'Scrivi la scaletta del capitolo 3' }] })), { ms: T }), startJob: (j) => jobs.push(j) };
  const out = await handleChat(db, ENV, d, { text: 'prepara la scaletta del capitolo 3 di Monomitos' });
  assert.deepEqual(jobs.map(j => [j.goal, j.project]), [['Scrivi la scaletta del capitolo 3', pid]]);
  assert.ok(!(out.device || []).some(x => x.type === 'claude'));
});

test('se il Capo nomina Claude si prova anche l\'app; senza risposta entro 10 minuti lo fa Kestra', async () => {
  const db = makeDb();
  const jobs = [];
  const d = { ...deps(fakeFetch(() => reply({ reply: 'Lo chiedo a Claude.', actions: [{ type: 'progetto', project: 'Inglese B2', mode: 'chiedi', message: 'Spiegami il present perfect' }] })), { ms: T }), startJob: (j) => jobs.push(j) };
  const out = await handleChat(db, ENV, d, { text: 'chiedi a Claude di spiegarmi il present perfect nel progetto inglese' });
  assert.deepEqual(out.device.find(x => x.type === 'claude'), { type: 'claude', project: 'Inglese B2', message: 'Spiegami il present perfect', mode: 'chiedi' });
  assert.equal(jobs.length, 0, 'prima si aspetta Claude');
  const late = [];
  assert.equal(claudePonte.checkPending(db, T + 60_000, (j) => late.push(j)), T + claudePonte.FALLBACK_MS);
  assert.equal(late.length, 0);
  claudePonte.checkPending(db, T + claudePonte.FALLBACK_MS + 1, (j) => late.push(j));
  assert.equal(late.length, 1);
  assert.match(late[0].goal, /present perfect[\s\S]*non ha risposto/);
  assert.equal(late[0].project, projects.findByName(db, 'Inglese B2').id);
  assert.equal(claudePonte.checkPending(db, T + 99 * 60_000, (j) => late.push(j)), null, 'una volta sola');
});

test('"informati sul progetto su Claude": quello che il telefono vede diventa un file del progetto di Kestra', async () => {
  const db = makeDb();
  const f = fakeFetch(() => reply({ reply: 'Ho copiato il progetto Monomitos in Kestra.' }));
  const seen = 'Monomitos\nIstruzioni: sei lo scrittore della saga, tono epico, capitoli brevi.\nChat recenti: capitolo 2';
  await handleChat(db, ENV, deps(f, { ms: T }), { text: `Ho letto sullo schermo dell'app di Claude il progetto "Monomitos". Ecco il testo visto (ci sono anche pulsanti):\n<<<\n${seen}\n>>>\nRiassumimi a voce.` });
  const p = projects.findByName(db, 'Monomitos');
  assert.ok(p);
  assert.match(projects.listFiles(db, p.id).map(x => x.name).join(), /Visto su Claude\.txt/);
  assert.match(systemOf(f.calls[0]), /salvato nel progetto di Kestra "Monomitos"/);
});

test('dentro una lezione di inglese l\'azione claude non parte', async () => {
  const db = makeDb();
  const id = projects.createProject(db, { name: 'Inglese B2', instructions: 'Tutor di inglese B2' }, '2026-11-24T12:00', 1);
  projects.enterProject(db, id, {}, '2026-11-24T12:00', 2);
  const f = fakeFetch(() => reply({ reply: 'Good!', actions: [{ type: 'claude', message: 'ask Claude', mode: 'chiedi' }] }));
  const out = await handleChat(db, ENV, deps(f, { ms: T }), { text: 'Yesterday I went to the cinema with my friends' });
  assert.ok(!(out.device || []).some(x => x.type === 'claude'));
});

test('risposta di Claude dal telefono: salvata in chat, progetto ricordato, usata quando se ne parla', async () => {
  const db = makeDb();
  const d = deps(fakeFetch(() => reply({})), { ms: T });
  const res = await handleApi(db, ENV, d, new Request('https://x/api/claude/reply', { method: 'POST', headers: { authorization: 'Bearer t', 'content-type': 'application/json' },
    body: JSON.stringify({ project: 'Inglese B2', question: 'spiegami il present perfect', reply: 'Il present perfect si usa per...', files: ['schema.pdf'] }) }));
  assert.equal(res.status, 200);
  const msgs = db.all("SELECT role, text FROM messages WHERE session = 'claude:inglese-b2' ORDER BY id"); // nessun progetto di Kestra con quel nome
  assert.deepEqual(msgs.map(m => m.role), ['user', 'assistant']);
  assert.deepEqual(claudePonte.knownProjects(db), ['Inglese B2']);
  assert.equal(kvGet(db, 'claudeLast', null).files[0], 'schema.pdf');
  assert.match(claudePonte.contextBlock(db, 'cosa ha detto Claude?'), /ULTIMA RISPOSTA DI CLAUDE[\s\S]*schema\.pdf/);
  assert.doesNotMatch(claudePonte.contextBlock(db, 'che tempo fa'), /ULTIMA RISPOSTA/);
  const empty = await handleApi(db, ENV, d, new Request('https://x/api/claude/reply', { method: 'POST', headers: { authorization: 'Bearer t', 'content-type': 'application/json' }, body: '{"reply":"  "}' }));
  assert.equal(empty.status, 400);
});

test('risposta di Claude per un progetto che esiste in Kestra: finisce nella chat del progetto', async () => {
  const db = makeDb();
  const pid = projects.createProject(db, { name: 'Inglese B2' }, '2026-11-24T12:00', 1);
  claudePonte.saveReply(db, { project: 'Inglese B2', question: 'present perfect?', reply: 'Si usa per esperienze.' }, T, 'Europe/Rome', '2026-11-24T12:00');
  const chat = projects.listChats(db, pid)[0];
  assert.equal(chat.messages, 2);
});
