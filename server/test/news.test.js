import test from 'node:test';
import assert from 'node:assert/strict';
import { parseGoogleNewsRss, fetchGoogleNews } from '../src/news.js';

const SAMPLE_RSS = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
  <item>
    <title><![CDATA[Nuova scoperta in Italia &amp; Europa - ANSA]]></title>
    <link>https://news.google.com/rss/articles/abc123</link>
    <pubDate>Mon, 30 Nov 2026 10:15:00 GMT</pubDate>
    <source url="https://www.ansa.it">ANSA</source>
  </item>
  <item>
    <title>Aggiornamento Tech 2026 - HDblog</title>
    <link>https://news.google.com/rss/articles/def456</link>
    <pubDate>Mon, 30 Nov 2026 09:00:00 GMT</pubDate>
    <source url="https://www.hdblog.it">HDblog</source>
  </item>
</channel></rss>`;

test('parseGoogleNewsRss: estrae titolo pulito, fonte, link e timestamp', () => {
  const items = parseGoogleNewsRss(SAMPLE_RSS, 10);
  assert.equal(items.length, 2);
  assert.equal(items[0].title, 'Nuova scoperta in Italia & Europa');
  assert.equal(items[0].source, 'ANSA');
  assert.equal(items[0].link, 'https://news.google.com/rss/articles/abc123');
  assert.ok(items[0].publishedAt > 0);
  assert.equal(items[1].title, 'Aggiornamento Tech 2026');
  assert.equal(items[1].source, 'HDblog');
});

test('fetchGoogleNews: usa il feed RSS per categoria e cache in memoria', async () => {
  let calls = 0;
  const fakeFetch = async (url) => {
    calls++;
    assert.ok(url.includes('news.google.com/rss'));
    return { ok: true, status: 200, text: async () => SAMPLE_RSS };
  };
  const first = await fetchGoogleNews({ topic: 'tech', fetchFn: fakeFetch });
  assert.equal(first.items.length, 2);
  assert.equal(first.cached, false);
  const second = await fetchGoogleNews({ topic: 'tech', fetchFn: fakeFetch });
  assert.equal(second.cached, true);
  assert.equal(calls, 1);
});
