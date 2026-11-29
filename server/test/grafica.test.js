// Livello grafico (Alessio, 27/11): per qualsiasi richiesta Kestra sceglie la grafica giusta e la costruisce dai dati veri.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as grafica from '../src/grafica.js';
import { handleChat, cleanVisual } from '../src/brain.js';
import { loadDiary, saveDiary } from '../src/diet.js';
import * as hud from '../src/hud.js';
import { makeDb, deps, reply, T0 } from './helpers.js';

const ENV = { GEMINI_API_KEY: 'g', GROQ_API_KEY: 'q' };
const J = (x) => new Response(JSON.stringify(x), { status: 200, headers: { 'content-type': 'application/json' } });

// Wikipedia / Wikidata / Commons finti, con la stessa forma delle API vere.
const EXTRACT = 'The Thundermans è una sitcom statunitense creata da Jed Spingarn.\n\n\nPersonaggi e interpreti\nPhoebe Thunderman, interpretata da Kira Kosarin.\nMax Thunderman, interpretato da Jack Griffo.\nHank Thunderman, interpretato da Chris Tallman.\nBarb Thunderman, interpretata da Rosa Blasi.';
const ENTITY = {
  descriptions: { it: { value: 'serie televisiva statunitense' } },
  claims: {
    P18: [], P449: [{ mainsnak: { snaktype: 'value', datavalue: { type: 'wikibase-entityid', value: { id: 'Q100' } } } }],
    P580: [{ mainsnak: { snaktype: 'value', datavalue: { type: 'time', value: { time: '+2013-10-14T00:00:00Z', precision: 11 } } } }],
    P2437: [{ mainsnak: { snaktype: 'value', datavalue: { type: 'quantity', value: { amount: '+4' } } } }],
    P161: [
      { mainsnak: { snaktype: 'value', datavalue: { type: 'wikibase-entityid', value: { id: 'Q1' } } }, qualifiers: { P453: [{ datavalue: { value: { id: 'Q11' } } }] } },
      { mainsnak: { snaktype: 'value', datavalue: { type: 'wikibase-entityid', value: { id: 'Q2' } } } },
    ],
  },
};
const RELATED = {
  Q1: { labels: { it: { value: 'Kira Kosarin' } }, sitelinks: { itwiki: { title: 'Kira Kosarin' } } },
  Q2: { labels: { en: { value: 'Jack Griffo' } }, sitelinks: { enwiki: { title: 'Jack Griffo' } } },
  Q11: { labels: { it: { value: 'Phoebe Thunderman' } } },
  Q100: { labels: { it: { value: 'Nickelodeon' } } },
};
function wikiFetch(log = []) {
  return async (url) => {
    const u = decodeURIComponent(String(url));
    log.push(u);
    if (u.includes('wikipedia.org') && u.includes('titles=') && u.includes('extracts')) return J({ query: { pages: { '-1': { title: 'x', missing: '' } } } });
    if (u.includes('it.wikipedia.org') && u.includes('generator=search')) {
      if (/gsrsearch=thunderman/i.test(u)) return J({ query: { pages: { 5: { title: 'The Thundermans', extract: EXTRACT, pageprops: { wikibase_item: 'Q42' }, thumbnail: { source: 'https://upload.wikimedia.org/thundermans.jpg' } } } } });
      return J({ query: { pages: { 7: { title: 'Termodinamica', extract: 'x', pageprops: {} } } } });
    }
    if (u.includes('en.wikipedia.org') && u.includes('generator=search')) return J({ query: {} });
    if (u.includes('wikidata.org') && u.includes('ids=Q42&')) return J({ entities: { Q42: ENTITY } });
    if (u.includes('wikidata.org')) {
      const ids = /ids=([^&]+)/.exec(u)[1].split('|');
      return J({ entities: Object.fromEntries(ids.filter(i => RELATED[i]).map(i => [i, RELATED[i]])) });
    }
    if (u.includes('wikipedia.org') && u.includes('prop=pageimages')) {
      const titles = /titles=([^&]+)/.exec(u)[1].split('|');
      return J({ query: { pages: Object.fromEntries(titles.map((t, k) => [k, { title: t, ...(/Kira|Jack|Chris/.test(t) ? { thumbnail: { source: `https://upload.wikimedia.org/${t.replace(/ /g, '_')}.jpg` } } : {}) }])) } });
    }
    if (u.includes('commons.wikimedia.org')) return J({ query: { pages: { 1: { index: 1, title: 'File:Klagenfurt Lindwurm.jpg', imageinfo: [{ thumburl: 'https://upload.wikimedia.org/k.jpg', descriptionurl: 'https://commons.wikimedia.org/wiki/File:K.jpg' }] } } } });
    if (u.includes(':batchEmbedContents')) return new Response('{}', { status: 404 });
    return null;
  };
}

test('che grafica serve: si decide dalla frase, per qualsiasi argomento', () => {
  const cases = {
    'cercami personaggi di thunderman': ['entity', 'thunderman'],
    'fammi vedere tutti gli attori che appaiono in thunderman': ['entity', 'thunderman'],
    'chi è Napoleone': ['entity', 'Napoleone'],
    "cos'è un buco nero": ['entity', 'buco nero'],
    'parlami della Torre Eiffel': ['entity', 'Torre Eiffel'],
    'dimmi i membri dei Måneskin': ['entity', 'Måneskin'],
    'come sono andato questo mese con le calorie': ['data'],
    "fammi vedere l'andamento del peso": ['data'],
    'il robottino che problemi ha': ['diagram'],
    'come funziona un motore a scoppio': ['diagram'],
  };
  for (const [t, [type, subject]] of Object.entries(cases)) {
    const i = grafica.visualIntent(t);
    assert.equal(i?.type, type, t);
    if (subject) assert.equal(i.subject, subject, t);
  }
  for (const t of ['Aggiungi 60 gr di milka', 'apri prime video', 'fammi vedere come lavora la gpu adesso', 'fammi vedere il video di doom', 'ok', 'sì'])
    assert.equal(grafica.visualIntent(t), null, t);
  assert.equal(grafica.visualIntent('foto di Klagenfurt').photos, true);
  assert.equal(grafica.visualIntent("che cos'è la fotosintesi").photos, false);
  assert.equal(grafica.visualIntent('come sono andato questo mese con le calorie').period, 30);
  assert.equal(grafica.visualIntent("fammi vedere l'andamento del peso").metric, 'weight');
});

test('cast dal testo di Wikipedia e controllo che la voce trovata sia quella giusta', () => {
  assert.deepEqual(grafica.rolesFromText(EXTRACT).slice(0, 2), [{ name: 'Kira Kosarin', role: 'Phoebe Thunderman' }, { name: 'Jack Griffo', role: 'Max Thunderman' }]);
  assert.deepEqual(grafica.rolesFromText('Cast\nKira Kosarin as Phoebe Thunderman\nJack Griffo as Max'), [{ name: 'Kira Kosarin', role: 'Phoebe Thunderman' }, { name: 'Jack Griffo', role: 'Max' }]);
  assert.ok(grafica.relevant('thunderman', 'The Thundermans'));
  assert.ok(grafica.relevant('bob thunderman', 'The Thundermans'));
  assert.ok(!grafica.relevant('termo ancora', 'Termodinamica'));
  const long = 'Prima frase lunga abbastanza da contare davvero qualcosa nella sintesi della voce. '.repeat(8);
  assert.ok(grafica.shortIntro(long).length <= 380 && grafica.shortIntro(long).endsWith('.'));
});

test('pagina di una serie: foto vere, personaggio, link sotto ogni persona, dati e fonti', async () => {
  const v = cleanVisual(await grafica.entityPage(wikiFetch(), { subject: 'thunderman', people: true }));
  assert.equal(v.kind, 'page');
  assert.equal(v.title, 'The Thundermans');
  assert.equal(v.image, 'https://upload.wikimedia.org/thundermans.jpg');
  assert.equal(v.url, 'https://it.wikipedia.org/wiki/The_Thundermans');
  const cast = v.sections[0];
  assert.equal(cast.kind, 'people');
  assert.deepEqual(cast.items[0], { name: 'Kira Kosarin', role: 'Phoebe Thunderman', image: 'https://upload.wikimedia.org/Kira_Kosarin.jpg', url: 'https://it.wikipedia.org/wiki/Kira_Kosarin', date: '', value: '' });
  // Jack Griffo: ruolo preso dal testo della voce, link alla Wikipedia inglese.
  assert.equal(cast.items[1].role, 'Max Thunderman');
  assert.equal(cast.items[1].url, 'https://en.wikipedia.org/wiki/Jack_Griffo');
  // Chi c'è solo nel testo si aggiunge con il suo personaggio (foto solo se la sua voce ce l'ha).
  const tallman = cast.items.find(i => i.name === 'Chris Tallman');
  assert.equal(tallman.role, 'Hank Thunderman');
  assert.match(tallman.image, /Chris_Tallman/);
  assert.equal(cast.items.find(i => i.name === 'Rosa Blasi').image, '');
  assert.ok(v.facts.some(f => f.label === 'Rete' && f.value === 'Nickelodeon'));
  assert.ok(v.facts.some(f => f.label === 'Stagioni' && f.value === '4'));
  assert.ok(v.facts.some(f => f.label === 'Prima uscita' && f.value === '14/10/2013'));
  assert.ok(v.sources.some(s => /wikidata\.org\/wiki\/Q42/.test(s.url)));
  const block = grafica.pageBlock(v);
  assert.match(block, /Kira Kosarin \(Phoebe Thunderman\)/);
  assert.match(block, /NON aggiungere un'altra azione show/);
});

test('niente voce affidabile: niente pagina inventata', async () => {
  assert.equal(await grafica.entityPage(wikiFetch(), { subject: 'termo ancora' }), null);
  const g = await grafica.entityPage(wikiFetch(), { subject: 'xyz sconosciuto', photos: true });
  assert.equal(g.kind, 'gallery');
  assert.equal(g.items[0].image, 'https://upload.wikimedia.org/k.jpg');
});

test('grafici dai numeri veri del diario: istogramma del mese, andamento del peso, torta di oggi', () => {
  const today = '2026-11-12';
  const d = { ...loadDiary(makeDb()), meals: [], weights: [] };
  d.profile = { ...d.profile, birthDate: '1999-01-01', heightCm: 180, weightKg: 85, sex: 'M' };
  for (let i = 0; i < 20; i++) d.meals.push({ id: 'm' + i, date: `2026-11-${String(12 - (i % 12)).padStart(2, '0')}`, meal: 'pranzo', items: [{ name: 'pasta', grams: 100, kcal: 1000 + i, protein: 30, carbs: 100, fat: 10 }] });
  d.weights.push({ date: '2026-11-01', kg: 86 }, { date: '2026-11-10', kg: 84.5 });
  const month = grafica.dataVisual(d, grafica.visualIntent('come sono andato questo mese con le calorie'), today);
  assert.equal(month.kind, 'bars');
  assert.ok(month.items.length <= 5, 'il mese si raggruppa per settimana');
  assert.match(month.text, /Media \d+ kcal/);
  const w = grafica.dataVisual(d, grafica.visualIntent("fammi vedere l'andamento del peso"), today);
  assert.equal(w.kind, 'line');
  assert.deepEqual(w.items.map(i => i.value), [86, 84.5]);
  const pie = grafica.dataVisual(d, grafica.visualIntent('quanto ho mangiato oggi'), today);
  assert.equal(pie.kind, 'pie');
  assert.equal(grafica.dataVisual({ ...d, meals: [] }, grafica.visualIntent('come sono andato questo mese con le calorie'), today), null);
});

test('schema disegnato: parti pulite, link solo tra parti vere, stato sconosciuto = info', () => {
  const v = cleanVisual({ kind: 'diagram', title: 'Robottino', shape: 'robot', parts: [
    { id: 'testa', label: 'Testa', x: 50, y: 10, status: 'ok' }, { id: 'ruota', label: 'Ruota sinistra', x: 30, y: 200, status: 'bad', note: 'motore bloccato' }, { label: 'Busto', status: 'boh' }],
  links: [['testa', 'ruota'], ['testa', 'inesistente']] });
  assert.equal(v.parts.length, 3);
  assert.equal(v.parts[1].y, 95);
  assert.equal(v.parts[2].status, 'info');
  assert.deepEqual(v.links, [['testa', 'ruota']]);
  assert.equal(cleanVisual({ kind: 'diagram', parts: [{ label: 'sola' }] }), null);
  // Pagine e gallerie dal modello: solo url https, niente immagini finte in javascript: o http.
  const p = cleanVisual({ kind: 'page', title: 'X', text: 'y', image: 'javascript:alert(1)', sections: [{ kind: 'gallery', items: [{ name: 'a', image: 'http://x/a.jpg' }] }] });
  assert.equal(p.image, '');
  assert.equal(p.sections[0].items[0].image, '');
});

test('onestà: "ecco la scheda con le foto" senza scheda o senza foto non passa', () => {
  assert.match(grafica.honestVisualReply('Ecco la scheda completa di The Thundermans con foto e cast.', null), /non sono riuscita a mostrarti niente/);
  assert.match(grafica.honestVisualReply('Ecco la scheda con le foto.', { kind: 'page', title: 'x', sections: [] }), /foto però non le ho trovate/);
  assert.equal(grafica.honestVisualReply('Bob è interpretato da Chris Tallman.', null), 'Bob è interpretato da Chris Tallman.');
});

test('in chat: "cercami personaggi di thunderman" mostra la pagina vera e il modello non può inventare il cast', async () => {
  const db = makeDb();
  let prompt = '';
  const wf = wikiFetch();
  const fetchFn = async (url, init) => {
    const w = await wf(url);
    if (w) return w;
    if (String(url).includes(':generateContent')) return new Response('{}', { status: 404 });
    prompt = JSON.stringify(JSON.parse(init.body).messages || '');
    return new Response(JSON.stringify({ choices: [{ message: { content: reply({ reply: 'Ecco la scheda con foto: Kira Kosarin è Phoebe.', actions: [{ type: 'show', kind: 'list', title: 'Cast inventato', items: [{ label: 'John Doe' }] }] }) } }] }));
  };
  const out = await handleChat(db, ENV, deps(fetchFn), { text: 'cercami personaggi di thunderman' });
  assert.match(prompt, /SCHEDA GIÀ A SCHERMO/);
  assert.match(prompt, /Kira Kosarin \(Phoebe Thunderman\)/);
  assert.equal(out.visual.kind, 'page');
  assert.ok(!JSON.stringify(out.visual).includes('John Doe'));
  assert.deepEqual(out.device.filter(d => d.type === 'visual').length, 1);
  assert.ok(out.sources.some(s => /wikipedia/.test(s.url)));
  assert.doesNotMatch(out.reply, /non sono riuscit/);
  assert.equal(hud.cardFromChat('cercami personaggi di thunderman', out).seconds, 120);
});

test('in chat: il grafico del mese arriva dai dati veri anche se il modello non mette show', async () => {
  const db = makeDb();
  const d = loadDiary(db);
  d.profile = { ...d.profile, birthDate: '1999-01-01', heightCm: 180, weightKg: 85, sex: 'M' };
  d.meals = [{ id: 'a', date: '2026-11-11', meal: 'cena', items: [{ name: 'riso', grams: 100, kcal: 1800, protein: 20, carbs: 150, fat: 5 }] }];
  saveDiary(db, d);
  const fetchFn = async (url) => {
    if (String(url).includes(':batchEmbedContents') || String(url).includes(':generateContent')) return new Response('{}', { status: 404 });
    return new Response(JSON.stringify({ choices: [{ message: { content: reply({ reply: 'Questa settimana sei andato bene, Capo.' }) } }] }));
  };
  const out = await handleChat(db, ENV, deps(fetchFn, { ms: T0 }), { text: 'come sono andato questa settimana con le calorie?' });
  assert.equal(out.visual.kind, 'bars');
  assert.equal(out.visual.items.find(i => i.label === '11/11').value, 1800);
  assert.ok(out.actions.includes('show'));
});

test('Wikimedia dice "troppe richieste" (429): si aspetta e si riprova una volta', async () => {
  let n = 0;
  const wf = wikiFetch();
  const fetchFn = async (url) => {
    if (decodeURIComponent(String(url)).includes('generator=search') && n++ === 0) return new Response('', { status: 429, headers: { 'retry-after': '0' } });
    return wf(url);
  };
  const v = await grafica.entityPage(fetchFn, { subject: 'thunderman', people: true });
  assert.equal(v?.title, 'The Thundermans');
});

test('voce col titolo esatto: niente ricerca (più veloce e meno limiti di Wikimedia)', async () => {
  const urls = [];
  const fetchFn = async (url) => {
    const u = decodeURIComponent(String(url)); urls.push(u);
    if (u.includes('titles=Måneskin') && u.includes('extracts')) return J({ query: { pages: { 9: { title: 'Måneskin', extract: 'I Måneskin sono un gruppo musicale italiano.', pageprops: {} } } } });
    return J({});
  };
  const v = await grafica.entityPage(fetchFn, { subject: 'måneskin', people: true });
  assert.equal(v.title, 'Måneskin');
  assert.ok(!urls.some(u => u.includes('wikipedia.org') && u.includes('generator=search')));
});

test('API classica bloccata (429): basta il riassunto REST di Wikipedia', async () => {
  const fetchFn = async (url) => {
    const u = decodeURIComponent(String(url));
    if (u.includes('/api/rest_v1/page/summary/Buco_nero')) return J({ type: 'standard', title: 'Buco nero', extract: 'Un buco nero è una regione dello spaziotempo.', wikibase_item: '', thumbnail: { source: 'https://upload.wikimedia.org/bh.jpg' }, content_urls: { desktop: { page: 'https://it.wikipedia.org/wiki/Buco_nero' } } });
    if (u.includes('wikipedia.org/w/api.php')) return new Response('', { status: 429, headers: { 'retry-after': '0' } });
    return J({});
  };
  const v = await grafica.entityPage(fetchFn, { subject: 'buco nero' });
  assert.equal(v.title, 'Buco nero');
  assert.equal(v.image, 'https://upload.wikimedia.org/bh.jpg');
  assert.match(v.text, /spaziotempo/);
});
