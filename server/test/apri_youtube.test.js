// Alessio (24/11): "Kestra apri YouTube" non apre l'app YouTube: apre il player dentro Kestra, e i player possono essere più di uno.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeDb, deps } from './helpers.js';
import * as devices from '../src/devices.js';
import * as hud from '../src/hud.js';
import { handleChat } from '../src/brain.js';

const ENV = { GEMINI_API_KEY: 'k' };
const vr = (id, title) => ({ videoRenderer: { videoId: id, title: { runs: [{ text: title }] } } });

function world() {
  const seen = { yt: [], llm: 0 };
  const fn = async (url, init) => {
    const u = String(url);
    if (/youtubei/.test(u)) { seen.yt.push(JSON.parse(init.body).query); return new Response(JSON.stringify({ contents: [vr('DOOMvideo01', 'DOOM Trailer')] })); }
    if (/youtube|duckduckgo|bing\.com|:generateContent|:batchEmbedContents/.test(u)) return new Response('', { status: 404 });
    seen.llm++;
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ reply: 'Apro YouTube.', actions: [{ type: 'open_app', name: 'YouTube' }] }) } }] }));
  };
  return { fn, seen };
}

test('"Kestra apri YouTube" sul telefono: player di Kestra aperto e pronto, niente app esterna, niente video a caso', async () => {
  const db = makeDb();
  const w = world();
  const out = await handleChat(db, ENV, deps(w.fn), { text: 'Kestra apri YouTube' });
  assert.equal(out.video.open, true);
  assert.equal(out.video.videoId, null);
  assert.equal(out.expectReply, true);
  assert.ok(!(out.device || []).some(d => d.type === 'open_app'));
  assert.deepEqual(w.seen.yt, []);
  assert.match(out.reply, /player di Kestra/);
  // La risposta dopo è cosa vedere: parte nel player.
  const next = await handleChat(db, ENV, deps(w.fn), { text: 'DOOM' });
  assert.equal(next.video.videoId, 'DOOMvideo01');
  assert.deepEqual(w.seen.yt, ['DOOM']);
  assert.equal(w.seen.llm, 0);
});

test('"apri YouTube sul PC": player vuoto sull\'HUD, nessuna pagina di YouTube nel browser', async () => {
  const db = makeDb();
  const w = world();
  const d = deps(w.fn);
  devices.heartbeat(db, { id: 'desktop', name: 'PC', kind: 'desktop' }, d.now());
  const out = await handleChat(db, ENV, d, { text: 'apri youtube sul pc' });
  assert.match(out.reply, /player di Kestra/);
  assert.ok(!devices.listCommandHistory(db).some(h => /youtube/i.test(h.target)));
  const ev = hud.feed(db, 'pc', 0, d.now()).events.at(-1);
  assert.equal(ev.type, 'video');
  assert.equal(ev.query, '');
  // Anche se lo chiede il modello (app o pagina iniziale).
  assert.equal(devices.videoQueryOf('open_app', 'YouTube'), '');
  assert.equal(devices.videoQueryOf('open_url', 'https://www.youtube.com/'), '');
  assert.equal(devices.videoQueryOf('open_app', 'Spotify'), null);
});
