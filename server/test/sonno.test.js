// Modalità sonno con un pulsante, uguale su telefono e PC (Alessio, 27/11/2026).
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeDb, fakeFetch, deps, reply, T0 } from './helpers.js';
import { handleApi } from '../src/api.js';
import * as sonno from '../src/sonno.js';

const ENV = { GEMINI_API_KEY: 'k' };
const post = (path, b) => new Request(`https://kestra.local${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
const get = (path) => new Request(`https://kestra.local${path}`);

test('frasi di sonno e di risveglio, intere', () => {
  assert.equal(sonno.parse('Kestra, vai a dormire.'), true);
  assert.equal(sonno.parse('dormi'), true);
  assert.equal(sonno.parse('Modalità sonno'), true);
  assert.equal(sonno.parse('Kestra svegliati!'), false);
  assert.equal(sonno.parse('torna al lavoro, Kestra'), false);
  assert.equal(sonno.parse('come si dorme meglio la notte?'), null);
  assert.equal(sonno.parse('ho dormito male'), null);
  assert.equal(sonno.parse(''), null);
});

test('il pulsante addormenta Kestra per tutti: il telefono non prende il microfono, il PC lo sa dal battito', async () => {
  const db = makeDb();
  const fetchFn = fakeFetch(() => reply({}));
  const d = deps(fetchFn, { ms: T0 });
  let res = await handleApi(db, ENV, d, post('/api/sonno', { on: true, by: 'android' }));
  let out = await res.json();
  assert.equal(out.sonno.on, true);
  assert.equal(out.changed, true);

  res = await handleApi(db, ENV, d, post('/api/voice/claim', { deviceId: 'android', kind: 'android' }));
  out = await res.json();
  assert.equal(out.granted, false);
  assert.equal(out.reason, 'dorme');

  res = await handleApi(db, ENV, d, post('/api/devices/heartbeat', { id: 'desktop-casa', kind: 'desktop' }));
  out = await res.json();
  assert.equal(out.sonno.on, true);
  assert.equal(out.nextPollMs <= 2000, true); // subito dopo il pulsante il PC chiede spesso

  res = await handleApi(db, ENV, d, get('/api/state'));
  assert.equal((await res.json()).sonno.on, true);

  res = await handleApi(db, ENV, d, post('/api/sonno', { on: false, by: 'desktop-casa' }));
  assert.equal((await res.json()).sonno.on, false);
  res = await handleApi(db, ENV, d, post('/api/voice/claim', { deviceId: 'android', kind: 'android' }));
  assert.equal((await res.json()).granted, true);
  assert.equal(fetchFn.calls.length, 0); // niente modello
});

test('ripremere non riscrive', async () => {
  const db = makeDb();
  const a = sonno.set(db, true, 'x', T0);
  const b = sonno.set(db, true, 'y', T0 + 1000);
  assert.equal(a.changed, true);
  assert.equal(b.changed, false);
  assert.equal(sonno.get(db).at, T0);
});

test('"Kestra, vai a dormire" in chat addormenta senza modello; "svegliati" sveglia solo se dorme', async () => {
  const db = makeDb();
  const fetchFn = fakeFetch(() => reply({ reply: 'Ciao.' }));
  const d = deps(fetchFn, { ms: T0 });
  let res = await handleApi(db, ENV, d, post('/api/chat', { text: 'Kestra, vai a dormire', source: 'voice', deviceId: 'android' }));
  let out = await res.json();
  assert.match(out.reply, /dormire/);
  assert.equal(sonno.get(db).on, true);
  assert.equal(fetchFn.calls.length, 0);

  res = await handleApi(db, ENV, d, post('/api/chat', { text: 'svegliati' }));
  out = await res.json();
  assert.match(out.reply, /lavoro/);
  assert.equal(sonno.get(db).on, false);

  assert.equal(sonno.get(db).on, false);
  res = await handleApi(db, ENV, d, post('/api/sonno', { on: 'boh' }));
  assert.equal(res.status, 400);
});
