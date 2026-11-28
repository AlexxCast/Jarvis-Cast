// Agente del PC più affidabile (28/11): mosse scritte "a modo loro" dai modelli, un secondo tentativo prima di
// arrendersi, Gestione attività per vedere la GPU. Chat 27/11: "fammi vedere come lavora la gpu" → due volte
// "Non ho capito come proseguire su questa finestra" e "Il tasto ctrl+shift+esc non lo premo da sola".
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeDb, fakeFetch, deps } from './helpers.js';
import * as pcAgent from '../src/pc_agent.js';

const ENV = { GEMINI_API_KEY: 'k' };
const screen = { app: 'explorer', title: 'Kestra OS', items: [{ n: 1, kind: 'pulsante', text: 'Start' }, { n: 4, kind: 'scheda', text: 'Prestazioni' }], windows: ['Kestra OS'] };

test('parseMove: capisce le mosse scritte con altre parole e dentro ```json```', () => {
  const fence = '```json\n{"action": "press", "keys": "Ctrl+L"}\n```';
  assert.deepEqual(pcAgent.parseMove(fence), { do: 'key', say: '', text: 'ctrl+l' });
  assert.deepEqual(pcAgent.parseMove('Va bene. {"do":"apri","app":"chrome"}'), { do: 'open_app', say: '', text: 'chrome' });
  assert.deepEqual(pcAgent.parseMove('{"azione":"click","element":"[4]"}'), { do: 'click', say: '', n: 4 });
  assert.equal(pcAgent.parseMove('{"do":"scroll","direction":"up"}').dir, 'su');
  assert.equal(pcAgent.parseMove('{"pensiero":"..."} {"do":"done","say":"Fatto"}').do, 'done', 'il primo oggetto con una mossa vale');
  assert.equal(pcAgent.parseMove('boh').unparsed, true);
  assert.equal(pcAgent.parseMove('{"do":"rm -rf /"}').do, 'ask', 'le mosse inventate restano vietate');
});

test('ctrl+shift+esc diventa "apri Gestione attività", gli altri tasti di sistema restano vietati', () => {
  assert.deepEqual(pcAgent.parseMove('{"do":"key","text":"ctrl+shift+esc"}'), { do: 'open_app', text: 'task manager', say: '' });
  assert.equal(pcAgent.parseMove('{"do":"key","text":"ctrl+alt+delete"}').do, 'ask');
  assert.match(pcAgent.systemFor(false), /task manager/);
});

test('pc.step: risposta illeggibile → secondo tentativo con il promemoria del formato, poi la mossa vera', async () => {
  const db = makeDb();
  const seen = [];
  const f = fakeFetch((url, body) => { seen.push(JSON.stringify(body)); return seen.length === 1 ? 'Apro il task manager per te!' : '{"do":"open_app","text":"task manager"}'; });
  const out = await pcAgent.step(db, ENV, deps(f), { goal: 'fammi vedere come lavora la gpu', screen, history: [] });
  assert.equal(out.do, 'open_app');
  assert.equal(out.text, 'task manager');
  assert.equal(out.unparsed, undefined);
  assert.equal(seen.length, 2);
  assert.match(seen[1], /non era valida/);
});

test('pc.step: due risposte illeggibili → prima guarda lo schermo, non si arrende subito', async () => {
  const db = makeDb();
  const out = await pcAgent.step(db, ENV, deps(fakeFetch(() => 'non so')), { goal: 'apri il monitor della gpu', screen, history: [] });
  assert.equal(out.do, 'look');
  const after = await pcAgent.step(db, ENV, deps(fakeFetch(() => 'non so')), { goal: 'apri il monitor della gpu', screen: { ...screen, image: 'A'.repeat(500) }, history: ['look'] });
  assert.equal(after.do, 'ask', 'con lo screenshot già visto si ferma e chiede');
});
