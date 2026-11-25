// Kestra sa su quale dispositivo stai lavorando (Alessio, 24/11): detto al PC si fa sul PC, detto al telefono sul
// telefono, a meno che nomini l'altro dispositivo. "apri steam" dal PC va subito, senza modello.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeDb, fakeFetch, deps, reply } from './helpers.js';
import * as devices from '../src/devices.js';
import * as dispositivo from '../src/dispositivo.js';
import { handleChat } from '../src/brain.js';

const ENV = { GEMINI_API_KEY: 'k' };
const noModel = () => fakeFetch(() => { throw new Error('nessun modello: lo fa Kestra da sola'); });
const PC = { deviceKind: 'pc', clientId: 'desktop-voice', deviceId: 'desktop' };
const PHONE = { source: 'voice', deviceId: 'android' };

test('da dove arriva la frase', () => {
  assert.equal(dispositivo.originOf(PC), 'pc');
  assert.equal(dispositivo.originOf({ clientId: 'desktop-hud' }), 'pc');
  assert.equal(dispositivo.originOf(PHONE), 'phone');
  assert.equal(dispositivo.originOf({ deviceKind: 'phone' }), 'phone');
  assert.equal(dispositivo.originOf({}), '');
});

test('"apri X" è un\'app del PC; le cose di Kestra no', () => {
  for (const t of ['apri steam', 'Kestra, avvia Word', "apri l'app di Discord", 'lancia il programma OBS', 'chiudi spotify'])
    assert.equal(dispositivo.isPcAppAsk(t), true, t);
  for (const t of ['apri youtube', 'apri il progetto B2', 'apri la lista della spesa', 'apri le impostazioni', 'che ore sono', 'apri la cartella giochi'])
    assert.equal(dispositivo.isPcAppAsk(t), false, t);
});

test('dal PC "apri steam" si apre subito sul PC, senza modello', async () => {
  const db = makeDb();
  devices.heartbeat(db, { id: 'desktop', name: 'PC', kind: 'desktop' });
  const out = await handleChat(db, ENV, deps(noModel()), { text: 'Kestra apri steam', ...PC });
  assert.equal(out.model, 'jarvis-core');
  const cmd = devices.listCommandHistory(db)[0];
  assert.equal(cmd.kind, 'open_app');
  assert.match(cmd.target, /steam/i);
});

test('dal PC ma "sul telefono": resta al telefono', async () => {
  const db = makeDb();
  devices.heartbeat(db, { id: 'desktop', name: 'PC', kind: 'desktop' });
  const text = 'apri whatsapp sul telefono';
  assert.equal(dispositivo.coreText(text, 'pc', { isPcTarget: () => false, parseStreamingAsk: () => null }), text);
  const r = dispositivo.routeDeviceToPc(db, [{ type: 'open_app', name: 'WhatsApp' }], 'pc', text);
  assert.equal(r.moved, 0);
  assert.equal(r.device.length, 1);
});

test('dal PC le azioni del modello per il telefono vanno al PC', () => {
  const db = makeDb();
  devices.heartbeat(db, { id: 'desktop', name: 'PC', kind: 'desktop' });
  const r = dispositivo.routeDeviceToPc(db, [{ type: 'open_app', name: 'Telegram' }, { type: 'visual', data: {} }], 'pc', 'mi apri telegram per favore');
  assert.equal(r.moved, 1);
  assert.deepEqual(r.device.map(d => d.type), ['visual']);
  assert.equal(devices.listCommandHistory(db)[0].target, 'Telegram');
});

test('dal telefono le azioni del modello per il PC tornano al telefono, se il PC non è nominato', () => {
  const acts = [{ type: 'pc_action', kind: 'open_app', target: 'Chrome' }, { type: 'pc_action', kind: 'task', target: 'scrivi a Marco' }, { type: 'remember', module: 'x' }];
  const out = dispositivo.routeModelActions(acts, 'phone', 'apri chrome', () => false);
  assert.deepEqual(out.slice(0, 2), [{ type: 'open_app', name: 'Chrome' }, { type: 'phone_task', goal: 'scrivi a Marco' }]);
  assert.equal(out[2].type, 'remember');
  assert.equal(dispositivo.routeModelActions(acts, 'phone', 'apri chrome sul pc', () => true), acts);
});

test('dal telefono "apri chrome" non finisce sul PC', async () => {
  const db = makeDb();
  devices.heartbeat(db, { id: 'desktop', name: 'PC', kind: 'desktop' });
  const fetchFn = fakeFetch(() => reply({ reply: 'Apro Chrome.', actions: [{ type: 'pc_action', kind: 'open_app', target: 'Chrome' }] }));
  const out = await handleChat(db, ENV, deps(fetchFn), { text: 'apri chrome', ...PHONE });
  assert.equal(devices.listCommandHistory(db).length, 0);
  assert.ok((out.device || []).some(d => d.type === 'open_app' && /chrome/i.test(d.name)));
});

test('"metti la musica" senza titolo: non sempre la stessa (debug del 25/11)', async () => {
  const hud = await import('../src/hud.js');
  assert.equal(hud.isGenericMusic('Kestra, metti la musica'), true);
  assert.equal(hud.isGenericMusic("metti un po' di musica"), true);
  assert.equal(hud.isGenericMusic('metti musica dei Coldplay'), false);
  const qs = new Set([0, 1, 2, 3].map(i => hud.musicQuery('metti la musica', i * 1000)));
  assert.ok(qs.size >= 3);
  assert.equal(hud.musicQuery('metti un po di musica dubstep'), 'musica dubstep');
});
