// Notiziario (Alessio, 21/12): fatti del giorno per categoria, raccontati a voce, più i video brevi.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as N from '../src/notiziario.js';
import { handleChat } from '../src/brain.js';
import { makeDb, deps, T0 } from './helpers.js';

const ENV = { GEMINI_API_KEY: 'g', GROQ_API_KEY: 'q' };
const pub = (h) => new Date(T0 - h * 3_600_000).toUTCString();
const rss = (items) => `<?xml version="1.0"?><rss><channel>${items.map(([t, s, h], i) =>
  `<item><title>${t} - ${s}</title><link>https://news.google.com/rss/articles/${i}</link><pubDate>${pub(h)}</pubDate><source url="https://x">${s}</source></item>`).join('')}</channel></rss>`;

const FEED = rss([
  ['Nuovo chip quantistico presentato da Google a Zurigo', 'ANSA', 2],
  ['Google presenta il chip quantistico a Zurigo: cosa cambia', 'HDblog', 3],
  ['Chip quantistico Google Zurigo, la presentazione ufficiale', 'Wired', 4],
  ['Una startup di Milano lancia un robot per la cucina', 'Corriere', 1],
]);

test('fattiRilevanti: lo stesso fatto da più fonti sale in cima e tiene le fonti', () => {
  const items = [
    { title: 'Una startup di Milano lancia un robot per la cucina', source: 'Corriere', link: 'a', publishedAt: T0 - 3_600_000 },
    { title: 'Nuovo chip quantistico presentato da Google a Zurigo', source: 'ANSA', link: 'b', publishedAt: T0 - 7_200_000 },
    { title: 'Google presenta il chip quantistico a Zurigo: cosa cambia', source: 'HDblog', link: 'c', publishedAt: T0 - 10_800_000 },
  ];
  const out = N.fattiRilevanti(items, { now: T0 });
  assert.equal(out.length, 2);
  assert.match(out[0].title, /chip quantistico/);
  assert.deepEqual(out[0].sources, ['ANSA', 'HDblog']);
});

test('richiesta: riconosce il notiziario e la categoria, lascia i temi precisi alla ricerca', () => {
  assert.deepEqual(N.richiesta('Kestra raccontami le notizie'), { cat: '' });
  assert.deepEqual(N.richiesta('dimmi le notizie di oggi'), { cat: '' });
  assert.deepEqual(N.richiesta('novità sulla moda'), { cat: 'moda' });
  assert.deepEqual(N.richiesta('che notizie ci sono sui videogiochi?'), { cat: 'videogiochi' });
  assert.deepEqual(N.richiesta('cosa succede nel mondo'), { cat: 'mondo' });
  assert.deepEqual(N.richiesta('raccontami le news di finanza'), { cat: 'finanza' });
  assert.equal(N.richiesta('dammi le notizie su Trump e i dazi'), null);
  assert.equal(N.richiesta('cercami le notizie sulla Carinzia'), null);
  assert.equal(N.richiesta('ho ricevuto buone notizie da mia madre stamattina'), null);
  assert.equal(N.richiesta('metti un video con le notizie'), null);
  assert.equal(N.richiesta('quante calorie ho mangiato'), null);
});

test('leggiShorts: tiene solo i video completi e collega le fonti vere', () => {
  const categorie = [{ id: 'tecnologia', items: [{ title: 'Chip quantistico', link: 'L1', source: 'ANSA', sources: ['ANSA'] }] }];
  const text = 'Ecco:\n[{"cat":"tecnologia","titolo":"Il chip che cambia tutto","scene":["Google ha un chip nuovo","Lavora a Zurigo"],"consiglio":"Aggiorna il telefono","voce":"Oggi...","fonti":[1]},'
    + '{"cat":"moda","titolo":"Senza fonti","scene":["a","b"],"fonti":[9]},{"cat":"boh","titolo":"Una scena","scene":["a"],"fonti":[1]}]';
  const out = N.leggiShorts(text, categorie);
  assert.equal(out.length, 1);
  assert.equal(out[0].fonti[0].link, 'L1');
  assert.equal(out[0].emoji, '💡');
  assert.deepEqual(N.leggiShorts('niente json', categorie), []);
});

test('racconto: senza modelli resta la versione semplice con i titoli veri', async () => {
  N._resetCache();
  const fetchFn = async (url) => {
    const u = String(url);
    if (u.includes('news.google.com')) return new Response(FEED);
    return new Response('{}', { status: 503 });
  };
  const r = await N.racconto(makeDb(), ENV, { cat: 'tecnologia', fetchFn, now: () => T0 });
  assert.match(r.testo, /^Ecco i fatti di oggi, Capo\. Tecnologia: .*chip quantistico/i);
  assert.equal(r.model, '');
});

test('shorts: senza modelli un video per categoria con fonte e info utile', async () => {
  N._resetCache();
  const fetchFn = async (url) => String(url).includes('news.google.com') ? new Response(FEED) : new Response('{}', { status: 503 });
  const r = await N.shorts(makeDb(), ENV, { fetchFn, now: () => T0 });
  assert.equal(r.shorts.length, N.CATEGORIE.length);
  for (const s of r.shorts) {
    assert.ok(s.scene.length >= 2);
    assert.ok(s.consiglio.length > 10);
    assert.ok(s.fonti[0].link.startsWith('https://news.google.com/'));
  }
});

test('chat: "raccontami le notizie di tecnologia" risponde col notiziario raccontato dal modello', async () => {
  N._resetCache();
  const db = makeDb();
  let prompt = '';
  const fetchFn = async (url, init) => {
    const u = String(url);
    if (u.includes('news.google.com')) return new Response(FEED);
    if (u.includes(':batchEmbedContents')) return new Response('{}', { status: 404 });
    if (u.includes(':generateContent')) {
      prompt = JSON.stringify(JSON.parse(init.body));
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Oggi la notizia più forte è il chip quantistico di Google presentato a Zurigo, Capo.' }] } }] }));
    }
    return new Response(JSON.stringify({ choices: [{ message: { content: 'Oggi la notizia più forte è il chip quantistico di Google presentato a Zurigo, Capo.' } }] }));
  };
  const out = await handleChat(db, ENV, deps(fetchFn), { text: 'Kestra raccontami le notizie di tecnologia' });
  assert.match(out.reply, /chip quantistico/);
  assert.deepEqual(out.actions, ['notiziario']);
  assert.deepEqual(out.notiziario, { cat: 'tecnologia' });
  if (prompt) assert.match(prompt, /chip quantistico/i);
});

test('fonti di riserva: Google manda la pagina di consenso, le notizie arrivano da Bing', async () => {
  N._resetCache();
  const seen = [];
  const fetchFn = async (url) => {
    const u = String(url);
    seen.push(new URL(u).hostname);
    if (u.includes('news.google.com')) return new Response('<html><body>Prima di continuare: consent cookie</body></html>');
    if (u.includes('bing.com')) return new Response(FEED.replace(/<source url="https:\/\/x">([^<]+)<\/source>/g, '<News:Source>$1</News:Source>'));
    return new Response('{}', { status: 503 });
  };
  const r = await N.raccogli({ fetchFn, now: T0 });
  assert.ok(r.categorie.every(c => c.items.length > 0 && c.fonte === 'Bing News'));
  assert.equal(r.categorie[0].items[0].sources.length, 3);
  // Google in pausa dopo il primo errore: le altre categorie non lo riprovano.
  assert.ok(seen.filter(h => h === 'news.google.com').length <= 4);
});

test('nessuna fonte raggiungibile: il racconto dice il motivo', async () => {
  N._resetCache();
  const fetchFn = async () => new Response('down', { status: 503 });
  const r = await N.racconto(makeDb(), ENV, { fetchFn, now: () => T0 });
  assert.match(r.testo, /non riesco a raggiungere le notizie.*Motivo: .*HTTP 503/);
});

test('prepara: notizie, racconti e video salvati in anticipo e dati subito, senza rete', async () => {
  N._resetCache();
  const db = makeDb();
  let calls = 0;
  const fetchFn = async (url) => {
    const u = String(url);
    calls++;
    if (u.includes('news.google.com')) return new Response(FEED);
    const testo = '{"tutte":"Capo, la notizia del giorno è il chip quantistico di Google presentato a Zurigo, ne parlano tre testate.","tecnologia":"In tecnologia Google ha presentato a Zurigo un chip quantistico, Capo."}';
    if (u.includes(':batchEmbedContents')) return new Response('{}', { status: 404 });
    if (u.includes(':generateContent')) return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: testo }] } }] }));
    return new Response(JSON.stringify({ choices: [{ message: { content: testo } }] }));
  };
  const p = await N.prepara(db, ENV, { fetchFn, now: () => T0 });
  assert.match(p.racconti.tutte, /chip quantistico/);
  assert.match(p.racconti.tecnologia, /In tecnologia/);
  assert.match(p.racconti.moda, /^Ecco i fatti di oggi/); // categoria non scritta dal modello: versione semplice
  assert.ok(p.shorts.length >= 3);

  // Dopo un riavvio (memoria persa) resta nel database, e nessuna richiesta parte.
  N._resetPronto();
  calls = 0;
  const offline = async () => { calls++; throw new Error('niente rete'); };
  const r = await N.racconto(db, ENV, { cat: 'tecnologia', fetchFn: offline, now: () => T0 + 60_000 });
  assert.match(r.testo, /In tecnologia/);
  const sh = await N.shorts(db, ENV, { fetchFn: offline, now: () => T0 + 60_000 });
  assert.equal(sh.shorts.length, p.shorts.length);
  const n = await N.notizie(db, { cat: 'tecnologia', fetchFn: offline, now: T0 });
  assert.equal(n.categorie.length, 1);
  // Entro 30 minuti non si rifà nulla.
  await N.prepara(db, ENV, { fetchFn: offline, now: () => T0 + 20 * 60_000 });
  assert.equal(calls, 0);
});

test('prepara: se le fonti sono giù non cancella il notiziario buono', async () => {
  N._resetCache();
  const db = makeDb();
  const ok = async (url) => String(url).includes('news.google.com') ? new Response(FEED) : new Response('{}', { status: 503 });
  await N.prepara(db, ENV, { fetchFn: ok, now: () => T0 });
  N._resetCache();
  const down = async () => new Response('down', { status: 503 });
  const p = await N.prepara(db, ENV, { fetchFn: down, now: () => T0 + 40 * 60_000 });
  assert.equal(p.at, T0);
  assert.ok(N.pronto(db).categorie.some(c => c.items.length));
});
