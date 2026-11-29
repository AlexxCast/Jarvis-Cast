// Una frase, una risposta (29/11): "i piani di oggi" del 28/11 alle 11:08 aveva avuto 4 risposte.

import test from 'node:test';
import assert from 'node:assert/strict';
import { sameAsk, once } from '../src/doppioni.js';
import { handleApi } from '../src/api.js';
import { makeDb, fakeFetch, deps, reply } from './helpers.js';

const ENV = { GEMINI_API_KEY: 'g', GROQ_API_KEY: 'q' };
const callOf = (db, d) => async (method, path, payload) => {
  const res = await handleApi(db, ENV, d, new Request('https://x' + path, { method, body: payload ? JSON.stringify(payload) : undefined }));
  return { status: res.status, body: await res.json() };
};

test('sameAsk: ripetuta, con "dimmi" davanti o accorciata è la stessa frase; una parola in più no', () => {
  assert.equal(sameAsk('i piani di oggi', 'i piani di oggi'), true);
  assert.equal(sameAsk('i piani di oggi', 'Dimmi i piani di oggi'), true);
  assert.equal(sameAsk('Kestra che tempo fa a Klagenfurt', 'che tempo fa'), true);
  assert.equal(sameAsk('apri la chat di Marco su WhatsApp', 'apri la chat di Mirco su WhatsApp'), true);
  assert.equal(sameAsk('aggiungi pasta', 'aggiungi pasta e pollo'), false);
  assert.equal(sameAsk('i piani di oggi', 'i piani di domani'), false);
  assert.equal(sameAsk('metti musica', 'spegni la luce'), false);
});

test('once: le copie arrivate mentre la prima pensa restano in silenzio, una sola chiamata al lavoro vero', async () => {
  const db = makeDb();
  let t = 1000, runs = 0, release;
  const gate = new Promise(r => { release = r; });
  const now = () => t;
  const first = once(db, { text: 'i piani di oggi', device: 'telefono', now }, async () => { runs++; await gate; return { reply: 'Niente in agenda.' }; });
  t += 2000;
  const copyPc = await once(db, { text: 'i piani di oggi', device: 'pc', now }, async () => { runs++; return { reply: 'doppia' }; });
  const copyRepeat = await once(db, { text: 'Dimmi i piani di oggi', device: 'telefono', now }, async () => { runs++; return { reply: 'doppia' }; });
  release();
  assert.equal((await first).reply, 'Niente in agenda.');
  assert.equal(copyPc.ignored, true);
  assert.equal(copyPc.duplicate, true);
  assert.equal(copyRepeat.ignored, true);
  assert.equal(runs, 1);
  // Appena risposto: un altro dispositivo che l'ha sentita tace, lo stesso dispositivo che la ripete riceve risposta.
  t += 3000;
  assert.equal((await once(db, { text: 'i piani di oggi', device: 'pc', now }, async () => { runs++; return { reply: 'x' }; })).duplicate, true);
  assert.equal((await once(db, { text: 'i piani di oggi', device: 'telefono', now }, async () => { runs++; return { reply: 'di nuovo' }; })).reply, 'di nuovo');
  assert.equal(runs, 2);
  // Una frase diversa passa sempre; dalla chat scritta non si filtra mai.
  assert.equal((await once(db, { text: 'metti musica', device: 'pc', now }, async () => ({ reply: 'ok' }))).reply, 'ok');
  assert.equal((await once(db, { text: 'metti musica', device: 'telefono', source: 'app', now }, async () => ({ reply: 'scritta' }))).reply, 'scritta');
});

test('/api/chat: la stessa frase da telefono e PC insieme riceve una sola risposta', async () => {
  const db = makeDb();
  let release;
  const gate = new Promise(r => { release = r; });
  const f = fakeFetch(async () => { await gate; return reply({ reply: 'Oggi niente impegni, Capo.' }); });
  const d = { ...deps(f), schedule: () => {} };
  const call = callOf(db, d);
  const a = call('POST', '/api/chat', { text: 'i piani di oggi', source: 'voice', deviceId: 'telefono', deviceKind: 'phone' });
  await new Promise(r => setTimeout(r, 20));
  const b = await call('POST', '/api/chat', { text: 'i piani di oggi', source: 'voice', deviceId: 'ghideon', deviceKind: 'pc' });
  release();
  const ra = await a;
  assert.equal(b.body.ignored, true);
  assert.equal(b.body.reply, '');
  assert.match(ra.body.reply, /niente impegni/);
  const hist = (await call('GET', '/api/history')).body.messages;
  assert.equal(hist.filter(m => m.role === 'user').length, 1);
  assert.equal(hist.filter(m => m.role === 'assistant').length, 1);
});

test('/api/sync: un messaggio rimandato che il server aveva già ricevuto non si rifà', async () => {
  const db = makeDb();
  const f = fakeFetch(() => reply({ reply: 'Segnato il waffle.' }));
  const d = { ...deps(f), schedule: () => {} };
  const call = callOf(db, d);
  const first = await call('POST', '/api/chat', { text: "Ho mangiato un piccolo waffle con un po' di marmellata" });
  const calls = f.calls.length;
  const r = await call('POST', '/api/sync', { ops: [{ id: 'op1', kind: 'chat', text: "Ho mangiato un piccolo waffle con un po' di marmellata", at: d.now() - 30_000 }] });
  assert.deepEqual(r.body.done, ['op1']);
  assert.equal(r.body.replies[0].already, true);
  assert.equal(r.body.replies[0].reply, first.body.reply);
  assert.equal(f.calls.length, calls);
  const users = (await call('GET', '/api/history')).body.messages.filter(m => m.role === 'user');
  assert.equal(users.length, 1);
});
