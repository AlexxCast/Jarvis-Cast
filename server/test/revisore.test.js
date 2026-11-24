// Revisore delle lezioni (24/11/2026): non dire "bravo" a una frase sbagliata, e salvare comunque gli errori.
import test from 'node:test';
import assert from 'node:assert/strict';
import { handleChat } from '../src/brain.js';
import * as projects from '../src/projects.js';
import * as revisore from '../src/revisore.js';
import { makeDb, fakeFetch, deps, reply } from './helpers.js';

const ENV = { GEMINI_API_KEY: 'g', GROQ_API_KEY: 'q', JARVIS_TOKEN: 't' };
const T = Date.UTC(2026, 10, 24, 11, 0);
const sysOf = (body) => body.messages.find(m => m.role === 'system').content;

test('merge: il complimento sparisce e gli errori non corretti si aggiungono; quelli già corretti no', () => {
  const errs = [{ wrong: 'I go', right: 'I went', why: 'past simple' }, { wrong: 'the breakfast', right: 'breakfast', why: 'niente articolo' }];
  const m = revisore.merge('Great job! Next question: what did you do on Sunday?', errs);
  assert.doesNotMatch(m.reply, /^Great/);
  assert.match(m.reply, /"I go" → "I went" \(past simple\)/);
  assert.equal(m.added.length, 2);
  const ok = revisore.merge('Almost: "I went", not "I go". And just "breakfast".', errs);
  assert.equal(ok.added.length, 0);
  assert.equal(revisore.merge('Perfect!', []).reply, 'Perfect!');
});

test('parseErrors: JSON anche in mezzo al testo, scarta voci vuote o identiche', () => {
  assert.deepEqual(revisore.parseErrors('ecco: {"errors":[{"wrong":"he go","right":"he goes","why":"terza persona"},{"wrong":"x","right":"X"}]}'), [{ wrong: 'he go', right: 'he goes', why: 'terza persona' }]);
  assert.deepEqual(revisore.parseErrors('{"errors":[]}'), []);
  assert.equal(revisore.parseErrors('non so'), null);
});

test('lezione: la tutor dice "bravo" a una frase sbagliata → la correzione arriva lo stesso e va nel registro', async () => {
  const db = makeDb();
  const id = projects.createProject(db, { name: 'Inglese B2', instructions: 'Tutor di inglese B2' }, '2026-11-24T12:00', 1);
  projects.enterProject(db, id, {}, '2026-11-24T12:00', 2);
  const f = fakeFetch((url, body) => /revisore severo/.test(sysOf(body))
    ? JSON.stringify({ errors: [{ wrong: 'I have went', right: 'I went', why: 'past simple con yesterday' }] })
    : reply({ reply: 'Bravo! Now tell me about your weekend.' }));
  const out = await handleChat(db, ENV, deps(f, { ms: T }), { text: 'Yesterday I have went to the cinema with my friends', source: 'voice' });
  assert.doesNotMatch(out.reply, /^Bravo/);
  assert.match(out.reply, /"I have went" → "I went"/);
  const e = projects.getLog(db, id).entries.at(-1);
  assert.equal(e.kind, 'errore');
  assert.deepEqual(e.errors, ['I have went → I went']);
});

test('lezione: frase giusta → nessuna aggiunta; revisore che non risponde → la lezione va avanti', async () => {
  const db = makeDb();
  const id = projects.createProject(db, { name: 'Inglese B2' }, '2026-11-24T12:00', 1);
  projects.enterProject(db, id, {}, '2026-11-24T12:00', 2);
  const good = fakeFetch((url, body) => /revisore severo/.test(sysOf(body)) ? '{"errors":[]}' : reply({ reply: 'Correct! Next one.' }));
  assert.equal((await handleChat(db, ENV, deps(good, { ms: T }), { text: 'Yesterday I went to the cinema with my friends' })).reply, 'Correct! Next one.');
  const broken = fakeFetch((url, body) => { if (/revisore severo/.test(sysOf(body))) throw new Error('giù'); return reply({ reply: 'Good. Next one.' }); });
  assert.equal((await handleChat(db, ENV, deps(broken, { ms: T }), { text: 'Last summer we travelled to Spain by car' })).reply, 'Good. Next one.');
  assert.equal(projects.getLog(db, id).entries.length, 0);
});

test('prova del 24/11: niente asterischi Markdown nelle risposte, azioni scritte nella reply diventano azioni', async () => {
  const { tidyReply } = await import('../src/brain.js');
  const { parseReply } = await import('../src/context.js');
  assert.equal(tidyReply('**Correzioni:** 1. *go* → **went** (passato)\n* punto due\n## Titolo'), 'Correzioni: 1. go → went (passato)\n- punto due\nTitolo');
  assert.equal(tidyReply('2 * 3 = 6'), '2 * 3 = 6');
  const p = parseReply(JSON.stringify({ reply: 'Rock in arrivo, Capo. [{"type":"phone_task","goal":"Apri Joytify, cerca playlist rock e avviala"}]', actions: [] }));
  assert.equal(p.reply, 'Rock in arrivo, Capo.');
  assert.deepEqual(p.actions, [{ type: 'phone_task', goal: 'Apri Joytify, cerca playlist rock e avviala' }]);
  assert.equal(parseReply(JSON.stringify({ reply: 'Le parentesi [così] restano.' })).reply, 'Le parentesi [così] restano.');
});

test('lezione: la tutor deve variare gli esercizi, non solo traduzioni (richiesta del 24/11)', async () => {
  const db = makeDb();
  const id = projects.createProject(db, { name: 'Inglese B2' }, '2026-11-24T12:00', 1);
  projects.enterProject(db, id, {}, '2026-11-24T12:00', 2);
  const f = fakeFetch(() => reply({ reply: 'Let\'s start.' }));
  await handleChat(db, ENV, deps(f, { ms: T }), { text: 'iniziamo la lezione' });
  assert.match(sysOf(f.calls[0].body), /VARIA gli esercizi[\s\S]*dall'inglese all'italiano solo se il Capo la chiede/);
});
