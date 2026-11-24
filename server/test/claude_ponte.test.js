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

test('il modello passa da solo una richiesta a Claude: va al telefono e la regola è nel contesto', async () => {
  const db = makeDb();
  const f = fakeFetch(() => reply({ reply: 'Lo chiedo a Claude, ti avviso quando risponde.', actions: [{ type: 'claude', project: 'Inglese B2', mode: 'lezione' }] }));
  const out = await handleChat(db, ENV, deps(f, { ms: T }), { text: 'facciamo una lezione di inglese B2 con Claude' });
  assert.match(systemOf(f.calls[0]), /INTERMEDIARIA TRA IL CAPO E CLAUDE/);
  const dev = out.device.find(x => x.type === 'claude');
  assert.deepEqual(dev, { type: 'claude', project: 'Inglese B2', message: '', mode: 'lezione' });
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
  const msgs = db.all("SELECT role, text FROM messages WHERE session = 'claude:inglese-b2' ORDER BY id");
  assert.deepEqual(msgs.map(m => m.role), ['user', 'assistant']);
  assert.deepEqual(claudePonte.knownProjects(db), ['Inglese B2']);
  assert.equal(kvGet(db, 'claudeLast', null).files[0], 'schema.pdf');
  assert.match(claudePonte.contextBlock(db, 'cosa ha detto Claude?'), /ULTIMA RISPOSTA DI CLAUDE[\s\S]*schema\.pdf/);
  assert.doesNotMatch(claudePonte.contextBlock(db, 'che tempo fa'), /ULTIMA RISPOSTA/);
  const empty = await handleApi(db, ENV, d, new Request('https://x/api/claude/reply', { method: 'POST', headers: { authorization: 'Bearer t', 'content-type': 'application/json' }, body: '{"reply":"  "}' }));
  assert.equal(empty.status, 400);
});
