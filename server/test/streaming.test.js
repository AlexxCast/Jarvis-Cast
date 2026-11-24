// Film e serie sulle piattaforme (chat reali 18-19/11 e 24/11): "apri prime video su helluva boss" apriva solo
// la home, e il microfono capisce "l'uva boss".
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeDb, fakeFetch, deps } from './helpers.js';
import * as devices from '../src/devices.js';
import { parseStreamingAsk, fixSpokenTitle } from '../src/jarvis_core.js';
import { handleChat } from '../src/brain.js';

const ENV = { GEMINI_API_KEY: 'k' };
const noModel = () => fakeFetch(() => { throw new Error('nessun modello: lo fa Kestra da sola'); });

test('servizio e titolo in qualunque ordine', () => {
  assert.deepEqual(parseStreamingAsk('apri prime video su helluva boss'), { svc: 'prime', title: 'helluva boss' });
  assert.deepEqual(parseStreamingAsk('Apri prime video e vai su helluvaBoss'), { svc: 'prime', title: 'helluvaBoss' });
  assert.deepEqual(parseStreamingAsk("apri l'uva boss su prime video"), { svc: 'prime', title: "l'uva boss" });
  assert.deepEqual(parseStreamingAsk('metti la serie stranger things su netflix'), { svc: 'netflix', title: 'stranger things' });
  assert.equal(parseStreamingAsk('apri prime video'), null);
  assert.equal(parseStreamingAsk('apri chrome'), null);
});

test('titoli storpiati dal microfono', () => {
  for (const t of ["l'uva boss", 'e l’uva boss', 'El uva boss', 'uva boss', 'helluvaboss', 'Helluva Boss']) assert.equal(fixSpokenTitle(t), 'Helluva Boss', t);
  assert.equal(fixSpokenTitle('as bin hotel'), 'Hazbin Hotel');
  assert.equal(fixSpokenTitle('The Boys'), 'The Boys');
});

test('"apri prime video su l\'uva boss sul pc" con l\'agente: compito che cerca e apre Helluva Boss', async () => {
  const db = makeDb();
  devices.heartbeat(db, { id: 'desktop', name: 'PC', kind: 'desktop', agent: true });
  const out = await handleChat(db, ENV, deps(noModel()), { text: "apri prime video su l'uva boss sul pc" });
  const cmd = devices.listCommandHistory(db)[0];
  assert.equal(cmd.kind, 'task');
  assert.match(cmd.target, /primevideo\.com\/search.*phrase=Helluva%20Boss/);
  assert.match(cmd.target, /trova "Helluva Boss"/);
  assert.match(out.reply, /Helluva Boss su Prime Video/);
});

test('detto dal microfono del PC senza "sul pc": va comunque al PC; senza agente apre la ricerca giusta', async () => {
  const db = makeDb();
  devices.heartbeat(db, { id: 'desktop', name: 'PC', kind: 'desktop' });
  await handleChat(db, ENV, deps(noModel()), { text: 'Kestra apri prime video e vai su helluva boss', deviceKind: 'pc', clientId: 'desktop-voice' });
  const cmd = devices.listCommandHistory(db)[0];
  assert.equal(cmd.kind, 'open_url');
  assert.equal(cmd.target, 'https://www.primevideo.com/search/ref=atv_nb_sbox?phrase=Helluva%20Boss');
});
