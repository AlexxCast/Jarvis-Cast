// Notizie e studio (Alessio, 24/11): i video allegati alle fonti, o i più pertinenti, si aprono da soli nel player di Kestra.
import test from 'node:test';
import assert from 'node:assert/strict';
import { handleChat, RELATED_VIDEO_RE, relatedVideoQuery } from '../src/brain.js';
import { videoIdsIn } from '../src/web.js';
import { makeDb, deps, reply } from './helpers.js';

const ENV = { GEMINI_API_KEY: 'g', GROQ_API_KEY: 'q' };
const vr = (id, title) => ({ videoRenderer: { videoId: id, title: { runs: [{ text: title }] }, ownerText: { runs: [{ text: 'TG' }] } } });

test('video collegati: quali domande e cosa cercare', () => {
  for (const t of ['dammi le notizie su Trump e i dazi', 'studiamo le derivate', 'spiegami la fotosintesi', 'cosa è successo oggi in Carinzia'])
    assert.ok(RELATED_VIDEO_RE.test(t), t);
  for (const t of ['quante calorie ho mangiato oggi?', 'come stai?', 'segna 100 g di pasta'])
    assert.ok(!RELATED_VIDEO_RE.test(t), t);
  assert.equal(relatedVideoQuery('dammi le notizie su Trump e i dazi'), 'Trump e dazi notizie');
  assert.equal(relatedVideoQuery('studiamo le derivate'), 'derivate spiegazione');
  assert.equal(relatedVideoQuery('le notizie'), 'notizie di oggi telegiornale');
});

test('video collegati: gli id si leggono da link e pagine', () => {
  const html = '<iframe src="https://www.youtube.com/embed/AAAAAAAAAA1"></iframe> <a href="https://www.youtube.com/watch?feature=x&amp;v=BBBBBBBBBB2">v</a> https://youtu.be/AAAAAAAAAA1 https://youtube.com/shorts/CCCCCCCCCC3';
  assert.deepEqual(videoIdsIn(html), ['AAAAAAAAAA1', 'BBBBBBBBBB2', 'CCCCCCCCCC3']);
  assert.deepEqual(videoIdsIn('niente video qui'), []);
});

test('chiedo le notizie: il player si apre da solo con un video sul tema', async () => {
  const db = makeDb();
  const queries = [];
  const fetchFn = async (url, init) => {
    const u = String(url);
    if (u.includes(':batchEmbedContents')) return new Response('{}', { status: 404 });
    if (u.includes(':generateContent')) return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Oggi i dazi sono saliti.' }] } }] }));
    if (/youtubei/.test(u)) { queries.push(JSON.parse(init.body).query); return new Response(JSON.stringify({ contents: [vr('NEWSvideo01', 'TG: dazi'), vr('NEWSvideo02', 'Dazi spiegati')] })); }
    if (/youtube|duckduckgo|bing\.com/.test(u)) return new Response('', { status: 404 });
    return new Response(JSON.stringify({ choices: [{ message: { content: reply({ reply: 'Oggi i dazi sono saliti, Capo.' }) } }] }));
  };
  const out = await handleChat(db, ENV, deps(fetchFn), { text: 'dammi le notizie su Trump e i dazi' });
  assert.equal(out.video?.videoId, 'NEWSvideo01');
  assert.equal(out.video.related, true);
  assert.deepEqual(out.video.results.map(r => r.videoId), ['NEWSvideo01', 'NEWSvideo02']);
  assert.match(queries[0], /Trump e dazi notizie/);
  assert.ok(out.actions.includes('play_video'));
});

test('una domanda normale non cerca video (niente latenza in più)', async () => {
  const db = makeDb();
  let yt = 0;
  const fetchFn = async (url) => {
    const u = String(url);
    if (/youtube|duckduckgo|bing\.com/.test(u)) { yt++; return new Response('', { status: 404 }); }
    if (u.includes(':batchEmbedContents')) return new Response('{}', { status: 404 });
    return new Response(JSON.stringify({ choices: [{ message: { content: reply({ reply: 'Tutto bene, Capo.' }) } }] }));
  };
  const out = await handleChat(db, ENV, deps(fetchFn), { text: 'come stai?' });
  assert.equal(yt, 0);
  assert.equal(out.video, null);
});
