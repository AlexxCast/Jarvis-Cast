// Prova del 24/11: un fatto appena detto deve tornare anche in un'altra chat, pure se salvato con parole diverse.
import test from 'node:test';
import assert from 'node:assert/strict';
import { handleChat } from '../src/brain.js';
import * as memory from '../src/memory.js';
import { makeDb, fakeFetch, deps, reply } from './helpers.js';

const ENV = { GEMINI_API_KEY: 'g', GROQ_API_KEY: 'q', JARVIS_TOKEN: 't' };
const T = Date.UTC(2026, 10, 24, 13, 0);
const sysOf = (c) => c.body.messages.find(m => m.role === 'system').content;

test('fatto appena salvato con parole diverse dalla domanda: entra nel contesto di una chat nuova', async () => {
  const db = makeDb();
  const f = fakeFetch(() => reply({ reply: 'Segnato.', actions: [{ type: 'remember', module: 'gusti', text: 'Ama il verde smeraldo' }] }));
  await handleChat(db, ENV, deps(f, { ms: T }), { text: 'il mio colore preferito è il verde smeraldo' });
  const g = fakeFetch(() => reply({ reply: 'Verde smeraldo.' }));
  await handleChat(db, ENV, deps(g, { ms: T + 60_000 }), { text: 'qual è il mio colore preferito?', sessionId: 'prova-3' });
  assert.match(sysOf(g.calls.at(-1)), /Ama il verde smeraldo/);
});

test('un ricordo vecchio e non pertinente non entra solo perché recente nell\'elenco', () => {
  const db = makeDb();
  memory.remember(db, { module: 'gusti', text: 'Ama il verde smeraldo' }, '2026-11-20T10:00');
  const r = memory.recall(db, 'qual è il mio colore preferito?', { recentSince: '2026-11-24T11:00' });
  assert.equal(r.entries.length, 0);
});
