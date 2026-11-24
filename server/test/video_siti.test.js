// Alessio (24/11): non solo YouTube, anche video di TikTok, Instagram e altri siti gratuiti nel player di Kestra.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as vs from '../src/video_siti.js';
import { handleChat } from '../src/brain.js';
import { makeDb, deps } from './helpers.js';

const ENV = { GEMINI_API_KEY: 'g' };

test('link dei siti → player ufficiale da incorporare', () => {
  const tt = vs.embedOf('https://www.tiktok.com/@gattini/video/7301234567890123456?is_from_webapp=1');
  assert.equal(tt.source, 'tiktok');
  assert.match(tt.embedUrl, /tiktok\.com\/player\/v1\/7301234567890123456/);
  assert.equal(tt.vertical, true);
  assert.match(vs.embedOf('https://www.instagram.com/reels/C1aBcD2eF3g/').embedUrl, /instagram\.com\/reel\/C1aBcD2eF3g\/embed\//);
  assert.match(vs.embedOf('https://vimeo.com/76979871').embedUrl, /player\.vimeo\.com\/video\/76979871/);
  assert.match(vs.embedOf('https://dai.ly/x8abc12').embedUrl, /dailymotion\.com\/embed\/video\/x8abc12/);
  assert.match(vs.embedOf('https://archive.org/details/night_of_the_living_dead').embedUrl, /archive\.org\/embed\//);
  assert.equal(vs.embedOf('https://youtu.be/dQw4w9WgXcQ').videoId, 'dQw4w9WgXcQ');
  assert.equal(vs.embedOf('https://www.netflix.com/title/123'), null);
  assert.equal(vs.embedOf('https://example.com/video/1'), null);
});

test('sito chiesto a voce e cosa cercare', () => {
  assert.equal(vs.siteOf('metti un video di gatti su tiktok'), 'tiktok');
  assert.equal(vs.siteOf('fammi vedere un reel di ricette'), 'instagram');
  assert.equal(vs.siteOf('video di gatti'), null);
  assert.equal(vs.stripSite('gatti su tik tok'), 'gatti');
  assert.equal(vs.stripSite('ricette veloci su instagram'), 'ricette veloci');
});

test('"video di gatti su TikTok": cerca su TikTok e apre il player di Kestra', async () => {
  const db = makeDb();
  const asked = [];
  const duck = '<a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fwww.tiktok.com%2F%40micio%2Fvideo%2F7301234567890123456&amp;rut=x">Gattini buffi | TikTok</a>';
  const fetchFn = async (url) => {
    const u = String(url);
    if (/duckduckgo/.test(u)) { asked.push(decodeURIComponent(u)); return new Response(duck); }
    if (/youtube|bing\.com|:generateContent|:batchEmbedContents/.test(u)) return new Response('', { status: 404 });
    throw new Error('nessun modello: deve bastare il percorso diretto');
  };
  const out = await handleChat(db, ENV, deps(fetchFn), { text: 'metti un video di gatti su tiktok' });
  assert.equal(out.video.source, 'tiktok');
  assert.match(out.video.embedUrl, /player\/v1\/7301234567890123456/);
  assert.equal(out.video.title, 'Gattini buffi');
  assert.match(asked[0], /gatti site:tiktok\.com/);
  assert.match(out.reply, /player video dentro Kestra/);
});

test('un link di Instagram incollato si apre subito nel player', async () => {
  const db = makeDb();
  const fetchFn = async () => { throw new Error('niente rete: basta il link'); };
  const out = await handleChat(db, ENV, deps(fetchFn), { text: 'guarda questo https://www.instagram.com/reel/C1aBcD2eF3g/?igsh=abc' });
  assert.equal(out.video.source, 'instagram');
  assert.equal(out.video.vertical, true);
});

test('"apri TikTok" da solo non apre un player vuoto (il feed non si incorpora)', async () => {
  const db = makeDb();
  const fetchFn = async (url) => {
    if (/youtube|duckduckgo|bing\.com|:generateContent|:batchEmbedContents/.test(String(url))) return new Response('', { status: 404 });
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ reply: 'Apro TikTok.', actions: [{ type: 'open_app', name: 'TikTok' }] }) } }] }));
  };
  const out = await handleChat(db, ENV, deps(fetchFn), { text: 'apri tiktok' });
  assert.ok(!out.video?.open);
  assert.ok((out.device || []).some(d => d.type === 'open_app'));
});
