// Alessio (24/11): "ogni volta che chiedo di far partire un video deve essere dentro Kestra,
// togli gli automatismi che aprono direttamente le pagine web".
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeDb, fakeFetch, deps } from './helpers.js';
import * as devices from '../src/devices.js';
import * as hud from '../src/hud.js';
import * as flows from '../src/flows.js';
import { handleChat } from '../src/brain.js';

const ENV = { GEMINI_API_KEY: 'k' };

test('"metti il video del trailer di thunderbolts sul pc": nel player di Kestra, nessuna pagina di YouTube in coda per il PC', async () => {
  const db = makeDb();
  const d = deps(fakeFetch(() => { throw new Error('niente modelli'); }));
  devices.heartbeat(db, { id: 'desktop', name: 'PC', kind: 'desktop' }, d.now());
  const out = await handleChat(db, ENV, d, { text: 'metti il video del trailer di thunderbolts sul pc' });
  assert.match(out.reply, /player di Kestra/);
  assert.ok(!devices.listCommandHistory(db).some(h => h.kind === 'play_youtube' || /youtube/.test(h.target)));
  const ev = hud.feed(db, 'pc', 0, d.now()).events.at(-1);
  assert.equal(ev.type, 'video');
  assert.match(ev.query, /thunderbolts/i);
});

test('anche se il modello chiede di aprire YouTube nel browser del PC, il video va nel player di Kestra', () => {
  const db = makeDb();
  devices.heartbeat(db, { id: 'desktop', name: 'PC', kind: 'desktop' });
  const a = devices.enqueueCommand(db, 'desktop', { kind: 'open_url', target: 'https://www.youtube.com/results?search_query=doom+trailer' });
  const b = devices.enqueueCommand(db, 'desktop', { kind: 'play_youtube', target: 'thunderbolts' });
  const c = devices.enqueueCommand(db, 'desktop', { kind: 'open_url', target: 'https://youtu.be/dQw4w9WgXcQ' });
  assert.deepEqual([a.kind, b.kind, c.kind], ['hud_video', 'hud_video', 'hud_video']);
  assert.deepEqual(hud.feed(db, 'pc', 0).events.map(e => e.query), ['doom trailer', 'thunderbolts', 'https://youtu.be/dQw4w9WgXcQ']);
  assert.equal(devices.listCommandHistory(db).length, 0);
  // Gli altri siti si aprono come prima.
  assert.equal(devices.enqueueCommand(db, 'desktop', { kind: 'open_url', target: 'https://www.primevideo.com' }).kind, 'open_url');
});

test('gli automatismi imparati che aprivano YouTube nel browser non partono più', () => {
  assert.equal(flows.isSaneSkill({ service: 'youtube', steps: [{ kind: 'open_url', target: 'https://www.youtube.com' }] }), false);
  assert.equal(flows.isSaneSkill({ service: 'pc', steps: [{ kind: 'play_youtube', target: 'x' }] }), false);
  assert.equal(flows.isSaneSkill({ service: 'gmail', steps: [{ kind: 'open_url', target: 'https://mail.google.com' }] }), true);
});
