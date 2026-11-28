// Ricerca video dentro Kestra (chat reale 23/11: "DOOM" → "Nessun video trovato"): più strade di fila,
// sempre id veri, e l'elenco dei risultati per sceglierne un altro dentro il player.
import test from 'node:test';
import assert from 'node:assert/strict';
import { searchYoutubeVideo, collectVideos } from '../src/web.js';

const vr = (id, title, ch = 'Canale') => ({ videoRenderer: { videoId: id, title: { runs: [{ text: title }] }, ownerText: { runs: [{ text: ch }] } } });

test('video: l\'API di YouTube dà il primo video e l\'elenco dei risultati', async () => {
  const json = { contents: { a: [vr('DOOMtrail01', 'DOOM: The Dark Ages - Trailer'), { x: vr('DOOMgame002', 'DOOM gameplay') }, vr('DOOMtrail01', 'doppione')] } };
  const v = await searchYoutubeVideo(async (url) => /youtubei/.test(String(url)) ? new Response(JSON.stringify(json)) : new Response('', { status: 500 }), 'DOOM');
  assert.equal(v.videoId, 'DOOMtrail01');
  assert.equal(v.title, 'DOOM: The Dark Ages - Trailer');
  assert.deepEqual(v.results.map(r => r.videoId), ['DOOMtrail01', 'DOOMgame002']);
  assert.match(v.results[1].thumb, /i\.ytimg\.com\/vi\/DOOMgame002/);
  assert.match(v.embedUrl, /youtube-nocookie\.com\/embed\/DOOMtrail01/);
});

test('video: se YouTube non risponde ai server, si trova con un motore di ricerca', async () => {
  const duck = '<a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3DabcDEF12345&amp;rut=x">DOOM Eternal &#x27;Trailer&#x27; - YouTube</a>';
  const v = await searchYoutubeVideo(async (url) => {
    if (/duckduckgo/.test(String(url))) return new Response(duck);
    return new Response('<html>consent</html>');
  }, 'DOOM');
  assert.equal(v.videoId, 'abcDEF12345');
  assert.equal(v.title, "DOOM Eternal 'Trailer'");
});

test('video: ultima strada Google (Gemini), ma solo id che esistono davvero (oEmbed)', async () => {
  const env = { GEMINI_API_KEY: 'k' };
  const v = await searchYoutubeVideo(async (url) => {
    const u = String(url);
    if (u.includes(':generateContent')) return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'https://www.youtube.com/watch?v=REALid00001\nhttps://www.youtube.com/watch?v=FAKEid00002' }] } }] }));
    if (u.includes('oembed') && u.includes('REALid00001')) return new Response(JSON.stringify({ title: 'DOOM trailer', author_name: 'Bethesda' }));
    if (u.includes('oembed')) return new Response('Not Found', { status: 404 });
    return new Response('', { status: 503 });
  }, 'DOOM', env);
  assert.deepEqual(v.results.map(r => r.videoId), ['REALid00001']);
  assert.equal(v.channel, 'Bethesda');
});

test('video: un link incollato si apre direttamente; niente trovato = niente player finto', async () => {
  const link = await searchYoutubeVideo(async () => { throw new Error('nessuna rete'); }, 'https://youtu.be/dQw4w9WgXcQ');
  assert.equal(link.videoId, 'dQw4w9WgXcQ');
  const none = await searchYoutubeVideo(async () => new Response('', { status: 500 }), 'xyz');
  assert.equal(none.videoId, null);
  assert.equal(none.notFound, true);
  assert.deepEqual(none.results, []);
  assert.deepEqual(collectVideos(null), []);
});

test('video: Bing come altra strada, e se nessuna funziona il motivo si vede', async () => {
  const bing = '<div m="{&quot;murl&quot;:&quot;https://www.youtube.com/watch?v=BINGvid0001&quot;,&quot;vt&quot;:&quot;DOOM Trailer&quot;}"></div>';
  const v = await searchYoutubeVideo(async (url) => /bing\.com/.test(String(url)) ? new Response(bing) : new Response('no', { status: 403 }), 'DOOM');
  assert.equal(v.videoId, 'BINGvid0001');
  assert.equal(v.title, 'DOOM Trailer');
  const none = await searchYoutubeVideo(async () => new Response('no', { status: 429 }), 'DOOM');
  assert.match(none.why, /youtube\.com HTTP 429/);
  assert.match(none.why, /google: manca la chiave/);
});

test('video: i link di Google (reindirizzamenti) portano al video vero', async () => {
  const env = { GEMINI_API_KEY: 'k' };
  const v = await searchYoutubeVideo(async (url, init) => {
    const u = String(url);
    if (u.includes(':generateContent')) return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Ecco i video.' }] }, groundingMetadata: { groundingChunks: [{ web: { uri: 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/abc', title: 'youtube.com' } }] } }] }));
    if (u.includes('grounding-api-redirect')) { assert.equal(init.redirect, 'manual'); return new Response(null, { status: 302, headers: { location: 'https://www.youtube.com/watch?v=GROUND00001' } }); }
    if (u.includes('oembed')) return new Response(JSON.stringify({ title: 'DOOM ufficiale', author_name: 'id Software' }));
    return new Response('', { status: 403 });
  }, 'DOOM', env);
  assert.equal(v.videoId, 'GROUND00001');
});
