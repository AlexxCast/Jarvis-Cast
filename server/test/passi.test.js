// Kestra porta a termine le domande che chiedono più passi (chat reale 23/11: "ti preparo la ricerca"
// e poi niente; una sola azione e poi nessuna informazione o proposta).
import test from 'node:test';
import assert from 'node:assert/strict';
import { handleChat } from '../src/brain.js';
import * as passi from '../src/passi.js';
import { loadDiary } from '../src/diet.js';
import { makeDb, deps, reply } from './helpers.js';

const ENV = { GEMINI_API_KEY: 'g', GROQ_API_KEY: 'q' };

/** Finto mondo: Google (generateContent) risponde con `web`, il modello con le risposte in ordine. */
function world(replies, web = 'Risultato dal web.') {
  const seen = [];
  let n = 0, searches = 0;
  const fn = async (url, init) => {
    if (String(url).includes(':batchEmbedContents')) return new Response('{}', { status: 404 });
    // Ricerca dei video collegati (YouTube, motori): non sono modelli.
    if (/youtube|duckduckgo|bing\.com/.test(String(url))) return new Response('', { status: 404 });
    if (String(url).includes(':generateContent')) {
      searches++;
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: web }] } }] }));
    }
    const body = JSON.parse(init.body);
    seen.push(body.messages);
    const r = replies[Math.min(n, replies.length - 1)];
    n++;
    return new Response(JSON.stringify({ choices: [{ message: { content: typeof r === 'function' ? r(body.messages) : r } }] }));
  };
  fn.seen = seen;
  fn.count = () => n;
  fn.searches = () => searches;
  return fn;
}

test('passi: riconosce le frasi che annunciano soltanto', () => {
  for (const r of ['Ti preparo la ricerca, Capo.', 'Controllo subito e ti dico.', 'Un attimo, Capo, verifico.', 'Sto cercando le offerte migliori.', 'Ora ti elenco le opzioni, Capo.'])
    assert.ok(passi.isAnnounceOnly(r, []), r);
  for (const r of ['Oggi sei a 1200 kcal, Capo.', 'Controllo il diario: hai mangiato 3 pasti.', 'Vuoi che cerchi su internet?', 'Ricevuto, Capo.', 'Il Napoli ha vinto 2 a 1.'])
    assert.ok(!passi.isAnnounceOnly(r, []), r);
  // Con un'azione vera sul dispositivo l'annuncio è la conferma, non una promessa vuota.
  assert.ok(!passi.isAnnounceOnly('Apro YouTube e cerco un video di dubstep, Capo.', [{ type: 'open_app', name: 'YouTube' }]));
});

test('passi: le azioni dei giri prima non si perdono e non si raddoppiano', () => {
  const meal = { type: 'add_meal', meal: 'pranzo', items: [{ name: 'pasta', kcal: 400 }] };
  const fixed = { type: 'add_meal', meal: 'pranzo', items: [{ name: 'pasta', kcal: 360 }] };
  assert.deepEqual(passi.mergeActions([meal], []), [meal]);
  assert.deepEqual(passi.mergeActions([meal], [fixed]), [fixed]);
  assert.deepEqual(passi.mergeActions([meal, { type: 'web_search', query: 'x' }], [{ type: 'remember', module: 'a', text: 'b' }]).map(a => a.type), ['add_meal', 'remember']);
});

test('ricerca annunciata senza azione: Kestra la fa da sola e consegna la risposta vera', async () => {
  const db = makeDb();
  const fetchFn = world([
    reply({ reply: 'Ti preparo la ricerca sui migliori ristoranti, Capo.' }),
    reply({ reply: 'Ecco tre proposte: Da Mario, La Pergola e Il Faro, Capo.' }),
  ], 'Da Mario, La Pergola e Il Faro sono i più votati.');
  const out = await handleChat(db, ENV, deps(fetchFn), { text: 'trovami dei ristoranti buoni a Klagenfurt' });
  assert.equal(fetchFn.count(), 2);
  assert.equal(fetchFn.searches(), 1);
  assert.match(out.reply, /tre proposte/);
  // Il secondo giro vede la sua frase di prima e l'ordine di finire, con i risultati nel contesto.
  const second = fetchFn.seen[1];
  assert.match(second[0].content, /RISULTATI DA INTERNET[\s\S]*La Pergola/);
  assert.match(second.at(-1).content, /ORA COMPLETA LA RISPOSTA/);
  assert.match(second.at(-2).content, /Ti preparo la ricerca/);
});

test('più ricerche di fila: ogni passo viene eseguito e alla fine arriva la risposta completa', async () => {
  const db = makeDb();
  const fetchFn = world([
    reply({ reply: 'Cerco i prezzi.', actions: [{ type: 'web_search', query: 'prezzo iPhone 17' }] }),
    reply({ reply: 'Ora cerco anche il Pixel.', actions: [{ type: 'web_search', query: 'prezzo Pixel 11' }] }),
    reply({ reply: 'iPhone 17 costa 979 euro, Pixel 11 costa 899: ti conviene il Pixel, Capo.' }),
  ]);
  const out = await handleChat(db, ENV, deps(fetchFn), { text: 'confronta il prezzo di iPhone 17 e Pixel 11 e dimmi quale conviene' });
  assert.equal(fetchFn.count(), 3);
  assert.match(out.reply, /ti conviene il Pixel/);
  assert.ok(!out.actions.includes('web_search'));
  // La stessa ricerca due volte non si ripete: il terzo giro vede entrambi i risultati.
  assert.match(fetchFn.seen[2][0].content, /prezzo iPhone 17[\s\S]*prezzo Pixel 11/);
});

test('un pasto chiesto insieme a una ricerca resta registrato anche dopo il secondo giro', async () => {
  const db = makeDb();
  const fetchFn = world([
    reply({ reply: 'Segno il pranzo e cerco le calorie del Käsekrainer.', actions: [
      { type: 'add_meal', meal: 'pranzo', items: [{ name: 'pane', grams: 50, kcal: 130 }] },
      { type: 'web_search', query: 'calorie käsekrainer' }] }),
    reply({ reply: 'Il Käsekrainer ha circa 300 kcal ogni 100 g, Capo. Pranzo segnato.' }),
  ], 'Käsekrainer: 300 kcal per 100 g.');
  const out = await handleChat(db, ENV, deps(fetchFn), { text: 'segna 50 g di pane a pranzo e dimmi quante calorie ha il käsekrainer' });
  assert.equal(fetchFn.count(), 2);
  assert.ok(out.actions.includes('add_meal'), out.actions.join(','));
  const meals = loadDiary(db).meals || [];
  assert.equal(meals.length, 1);
  assert.match(out.reply, /300 kcal/);
});

test('se dopo tutti i passi resta un annuncio, Kestra lo dice invece di lasciare il Capo ad aspettare', async () => {
  const db = makeDb();
  const fetchFn = world([reply({ reply: 'Ti preparo la ricerca, Capo.' })]);
  const out = await handleChat(db, ENV, deps(fetchFn), { text: 'cercami le notizie sulla Carinzia' });
  assert.ok(fetchFn.count() <= passi.MAX_ROUNDS + 1);
  assert.doesNotMatch(out.reply, /ti preparo la ricerca/i);
  assert.match(out.reply, /Non sono riuscita a completare/);
});

test('una risposta normale non fa giri in più (niente latenza inutile)', async () => {
  const db = makeDb();
  const fetchFn = world([reply({ reply: 'Ciao Capo, tutto bene.' })]);
  await handleChat(db, ENV, deps(fetchFn), { text: 'come stai?' });
  assert.equal(fetchFn.count(), 1);
});
