// Kestra assistente autonomo (24/11/2026): impegni, spesa e note si segnano da soli mentre il Capo parla
// (riflessi a zero token), la lista della spesa esce vicino al supermercato, il pensiero di fondo si fa domande
// da solo con un modello piccolo gratuito, e la prova completa gira in un database a parte.
import test from 'node:test';
import assert from 'node:assert/strict';
import { handleChat } from '../src/brain.js';
import { handleApi } from '../src/api.js';
import * as riflessi from '../src/riflessi.js';
import * as spesa from '../src/spesa.js';
import * as calendario from '../src/calendario.js';
import * as agenda from '../src/agenda.js';
import * as pensiero from '../src/pensiero.js';
import * as projects from '../src/projects.js';
import * as autotest from '../src/autotest.js';
import { kvGet, kvSet } from '../src/db.js';
import { loadDiary } from '../src/diet.js';
import { makeDb, fakeFetch, deps, reply } from './helpers.js';

const ENV = { GEMINI_API_KEY: 'g', GROQ_API_KEY: 'q', JARVIS_TOKEN: 't' };
const TZ = 'Europe/Rome';
const T = Date.UTC(2026, 10, 24, 11, 0); // martedì 24 novembre 2026, 12:00 a Roma
const scan = (t, ms = T) => riflessi.scan(t, ms, TZ);
const systemOf = (call) => call.body.messages.find(m => m.role === 'system').content;
const noModel = () => fakeFetch(() => { throw new Error('nessun modello doveva servire'); });

test('riflessi: impegni detti a voce con giorno e ora, anche con le lettere accentate', () => {
  const cases = [
    ['domani alle 10 ho il dentista', 'Dentista', '2026-11-25', '10:00'],
    ['giovedì devo portare la macchina dal meccanico verso le tre', 'Portare la macchina dal meccanico', '2026-11-26', '15:00'],
    ["venerdì sera c'è la cena di compleanno di Marta alle 20", 'Cena di compleanno di Marta', '2026-11-27', '20:00'],
    ["il 3 dicembre ho l'esame di analisi", 'Esame di analisi', '2026-12-03', ''],
    ['lunedì prossimo ho lezione alle 8:30', 'Lezione', '2026-11-30', '08:30'],
    ['ah, e il 12 dicembre parto per Vienna con mia sorella, il treno è alle 7 e mezza', 'Parto per Vienna con mia sorella', '2026-12-12', '07:30'],
    ['venerdì alle 8 ho la cena da Luca', 'Cena da Luca', '2026-11-27', '20:00'],
    ['ok allora domani alle 9 ho la riunione e poi vado in palestra', 'Riunione', '2026-11-25', '09:00'],
  ];
  for (const [text, title, date, time] of cases) {
    const ev = scan(text).events[0];
    assert.ok(ev, `nessun impegno in: ${text}`);
    assert.deepEqual([ev.title, ev.date, ev.time], [title, date, time], text);
  }
});

test('riflessi: niente impegni da domande, passato, negazioni, richieste di promemoria e frasi senza un impegno', () => {
  for (const text of ['cosa ho domani?', 'ieri ho avuto il dentista', 'domani non ho niente', 'domani ho fame',
    'ricordami domani alle 9 di chiamare Luca', 'e invece domani a che ora mi devo svegliare per la palestra', 'se domani ho tempo vado in palestra']) {
    assert.equal(scan(text).events.length, 0, text);
  }
});

test('riflessi: lista della spesa da "manca", "finito", "devo comprare", e "mi manca mia madre" resta fuori', () => {
  assert.deepEqual(scan('mi manca il latte in frigo').shopAdd, ['latte']);
  assert.deepEqual(scan('è finito il pane e anche le uova').shopAdd, ['pane', 'uova']);
  assert.deepEqual(scan("non c'è più caffè").shopAdd, ['caffè']);
  assert.deepEqual(scan('devo comprare batterie e carta igienica').shopAdd, ['batterie', 'carta igienica']);
  assert.deepEqual(scan('aggiungi il parmigiano alla lista della spesa').shopAdd, ['parmigiano']);
  assert.deepEqual(scan('il latte è finito, quindi domani devo andare a fare la spesa').shopAdd, ['latte']);
  for (const text of ['mi manca mia madre', 'mi manca poco per finire la tesi', 'mi mancano 3 kg per arrivare al peso', 'ho finito di studiare', 'ho finito il lavoro']) {
    assert.equal(scan(text).shopAdd.length, 0, text);
  }
  assert.deepEqual(scan('ho comprato il latte').shopDone, ['latte']);
  assert.equal(scan('ho fatto la spesa').shopAll, true);
  for (const text of ['cosa devo comprare?', 'sono al Billa', 'leggimi la lista della spesa']) assert.equal(scan(text).showList, true, text);
});

test('frase che è solo un impegno: calendario + promemoria un\'ora prima, risposta immediata senza modelli', async () => {
  const db = makeDb();
  const out = await handleChat(db, ENV, deps(noModel(), { ms: T }), { text: 'domani alle 10 ho il dentista', source: 'voice' });
  assert.equal(out.model, 'kestra-riflessi');
  assert.match(out.reply, /calendario: Dentista, domani alle 10:00/);
  assert.deepEqual(calendario.all(db).map(e => [e.title, e.date, e.time]), [['Dentista', '2026-11-25', '10:00']]);
  assert.deepEqual(agenda.listReminders(db, TZ).map(r => [r.due, r.text]), [['2026-11-25T09:00', 'Alle 10:00: Dentista']]);
  // Detto di nuovo: niente doppioni.
  const again = await handleChat(db, ENV, deps(noModel(), { ms: T + 60_000 }), { text: 'domani alle 10 ho il dentista' });
  assert.match(again.reply, /già in calendario/);
  assert.equal(calendario.all(db).length, 1);
  assert.equal(agenda.listReminders(db, TZ).length, 1);
});

test('spesa a voce, zero token: aggiunge, legge, toglie; il riflesso non scatta su "mi manca mia madre"', async () => {
  const db = makeDb();
  const d = deps(noModel(), { ms: T });
  await handleChat(db, ENV, d, { text: 'mi manca il latte e sono finite anche le uova' });
  assert.deepEqual(spesa.list(db).map(x => x.name), ['latte', 'uova']);
  assert.match((await handleChat(db, ENV, d, { text: 'cosa devo comprare?' })).reply, /latte e uova/);
  const out = await handleChat(db, ENV, d, { text: 'ho comprato il latte' });
  assert.match(out.reply, /Tolto dalla lista: latte\. Restano uova/);
  const f = fakeFetch(() => reply({ reply: 'Ti capisco, Capo.' }));
  await handleChat(db, ENV, deps(f, { ms: T }), { text: 'mi manca mia madre' });
  assert.equal(f.calls.length, 1);
  assert.deepEqual(spesa.list(db).map(x => x.name), ['uova']);
});

test('impegno detto in mezzo a un discorso: il riflesso lo segna, il modello risponde al resto e non lo raddoppia', async () => {
  const db = makeDb();
  const f = fakeFetch(() => reply({ reply: 'Ho segnato il colloquio: stasera ripassiamo?', actions: [
    { type: 'add_reminder', text: 'Colloquio per il tirocinio', due: '2026-11-26T14:00' },
    { type: 'calendar_add', title: 'Colloquio tirocinio', date: '2026-11-26', time: '15:00' }] }));
  const out = await handleChat(db, ENV, deps(f, { ms: T }), { text: 'sono stanco, comunque giovedì alle 15 ho il colloquio per il tirocinio e vorrei prepararmi' });
  assert.equal(f.calls.length, 1, 'una sola chiamata: niente riparazione per "ho segnato"');
  assert.match(systemOf(f.calls[0]), /RIFLESSI GIÀ FATTI DA KESTRA[\s\S]*Colloquio per il tirocinio/);
  assert.equal(out.reply, 'Ho segnato il colloquio: stasera ripassiamo?');
  assert.equal(calendario.all(db).length, 1);
  assert.equal(agenda.listReminders(db, TZ).length, 1, 'niente promemoria doppio');
});

test('lezione di inglese: la frase inglese non diventa impegno, spesa, nota o pasto, nemmeno se il modello ci prova', async () => {
  const db = makeDb();
  const id = projects.createProject(db, { name: 'Inglese B2', instructions: 'Tutor di inglese B2' }, '2026-11-24T12:00', 1);
  projects.enterProject(db, id, {}, '2026-11-24T12:00', 2);
  const f = fakeFetch(() => reply({ reply: 'Almost: "we ate popcorn".', actions: [
    { type: 'add_meal', date: '2026-11-24', meal: 'cena', description: 'popcorn', items: [{ name: 'popcorn', grams: 100, kcal: 400 }] },
    { type: 'calendar_add', title: 'Meet teacher', date: '2026-11-25', time: '10:00' }, { type: 'shopping_add', items: ['popcorn'] }, { type: 'note_add', text: 'teacher' }] }));
  await handleChat(db, ENV, deps(f, { ms: T }), { text: 'Yesterday I go to the cinema and we eat popcorn, tomorrow I will meet my teacher at 10' });
  assert.equal(loadDiary(db).meals.length, 0);
  assert.equal(calendario.all(db).length, 0);
  assert.equal(spesa.list(db).length, 0);
  assert.equal(db.all("SELECT id FROM memories WHERE module = 'note'").length, 0);
});

test('il modello può segnare da solo impegni, spesa e note con le azioni nuove', async () => {
  const db = makeDb();
  const f = fakeFetch(() => reply({ reply: 'Segnato tutto.', actions: [
    { type: 'calendar_add', title: 'Partita di calcetto', date: '2026-11-28', time: '18:00' }, { type: 'shopping_add', items: ['acqua', 'banane'] }, { type: 'note_add', text: 'Il codice del garage è nel cassetto' }] }));
  const out = await handleChat(db, ENV, deps(f, { ms: T }), { text: 'sabato gioco a calcetto con gli amici, prendiamo da bere e qualcosa da mangiare' });
  assert.ok(out.actions.includes('calendar_add') && out.actions.includes('shopping_add') && out.actions.includes('note_add'));
  assert.deepEqual(spesa.list(db).map(x => x.name), ['acqua', 'banane']);
  assert.equal(calendario.all(db)[0].title, 'Partita di calcetto');
});

test('supermercati: Overpass → luoghi per il telefono; vicino al Billa esce la lista (una volta ogni 2 ore)', async () => {
  const db = makeDb();
  kvSet(db, 'places', { casa: { name: 'Casa', lat: 46.62, lon: 14.30, radius: 150 } });
  const calls = [];
  const fetchFn = async (url, init) => { calls.push({ url, body: init.body }); return new Response(JSON.stringify({ elements: [
    { type: 'node', id: 1, lat: 46.6205, lon: 14.3005, tags: { name: 'Billa', shop: 'supermarket' } },
    { type: 'way', id: 2, center: { lat: 46.63, lon: 14.31 }, tags: { brand: 'Hofer', shop: 'supermarket' } }] })); };
  const got = await spesa.refreshShops(db, fetchFn, T);
  assert.match(calls[0].url, /overpass/);
  assert.deepEqual(got.shops.map(s => s.name), ['Billa', 'Hofer']);
  assert.deepEqual(await spesa.refreshShops(db, fetchFn, T + 3600_000), got, 'non si ricerca prima di 14 giorni');
  assert.equal(calls.length, 1);
  spesa.add(db, ['latte', 'uova'], '2026-11-24T12:00');
  const d = deps(fakeFetch(() => reply({})), { ms: T });
  const call = async (method, path, b) => (await handleApi(db, ENV, d, new Request('https://x/api' + path, { method, headers: { authorization: 'Bearer t', 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined }))).json();
  const st = await call('GET', '/state');
  assert.deepEqual(st.shops.map(s => s.key), ['spesa-n1', 'spesa-w2']);
  assert.deepEqual(st.shopping.map(x => x.name), ['latte', 'uova']);
  const ev = await call('POST', '/place-event', { place: 'spesa-n1', event: 'arrivo' });
  assert.deepEqual(ev.items, ['Sei vicino a Billa: nella lista della spesa hai latte e uova.']);
  assert.deepEqual((await call('POST', '/place-event', { place: 'spesa-w2', event: 'arrivo' })).items, [], 'non due volte di fila');
});

test('pensiero di fondo: la sera ricorda gli impegni di domani, e il modello piccolo ritrova uno sfuggito ai riflessi', async () => {
  const db = makeDb();
  const evening = Date.UTC(2026, 10, 24, 19, 0); // 20:00 a Roma
  calendario.add(db, { title: 'Dentista', date: '2026-11-25', time: '10:00' }, evening - 3600_000, TZ);
  const qs = pensiero.reflexQuestions(pensiero.situation(db, evening, TZ), evening, TZ);
  assert.match(qs[0].propose.text, /Per domani hai in calendario dentista alle 10:00/);
  // Uno scambio con un impegno detto in modo strano: lo ritrova il modello piccolo (Workers AI).
  db.run('INSERT INTO messages (session, role, text, at) VALUES (?, ?, ?, ?)', 'main', 'user', 'tra le cose della settimana, giovedì mattina ritiro il pacco in posta e devo comprare le pile', '2026-11-24T19:55');
  db.run('INSERT INTO messages (session, role, text, at) VALUES (?, ?, ?, ?)', 'main', 'assistant', 'Va bene.', '2026-11-24T19:55');
  const seen = [];
  const env = { AI: { run: async (model, input) => { seen.push({ model, input }); return { response: 'Ecco: {"domande":[{"d":"Cosa deve fare giovedì?","r":"ritirare un pacco"}],"segna":{"eventi":[{"title":"Ritiro pacco in posta","date":"2026-11-26","time":""}],"spesa":["pile"],"note":[]},"dire":"","grande":false}' }; } } };
  const res = await pensiero.think(db, env, evening, TZ, { force: true });
  assert.equal(seen[0].model, pensiero.SMALL_MODELS[0]);
  assert.match(seen[0].input.messages[1].content, /ritiro il pacco in posta/);
  assert.ok(calendario.all(db).some(e => e.title === 'Ritiro pacco in posta'));
  assert.deepEqual(spesa.list(db).map(x => x.name), ['pile']);
  assert.ok(res.domande.some(q => q.fonte === 'modello locale'));
  assert.ok(kvGet(db, 'pensieri', []).length === 1);
  // Lo stesso scambio non si rilegge al giro dopo.
  await pensiero.think(db, env, evening + 6 * 60_000, TZ, { force: true });
  assert.ok(!/ritiro il pacco/.test(seen[1]?.input.messages[1].content || ''));
});

test('pensiero di fondo: se il modello piccolo non esiste si passa al prossimo, poi restano le regole', async () => {
  const db = makeDb();
  const tried = [];
  const env = { AI: { run: async (model) => { tried.push(model); throw new Error('No such model'); } } };
  const res = await pensiero.think(db, env, T, TZ, { force: true });
  assert.deepEqual(tried, pensiero.SMALL_MODELS);
  assert.equal(res.modello, '');
  await pensiero.think(db, env, T + 10 * 60_000, TZ, { force: true });
  assert.equal(tried.length, pensiero.SMALL_MODELS.length, 'in pausa per un giorno dopo l\'errore');
});

test('"preparamelo" dopo un esame proposto dal pensiero: parte un compito vero', async () => {
  const db = makeDb();
  const morning = Date.UTC(2026, 10, 24, 9, 0);
  calendario.add(db, { title: 'Esame di analisi', date: '2026-11-26', time: '09:00' }, morning, TZ);
  const res = await pensiero.think(db, {}, morning, TZ, { force: true });
  assert.ok(res.proposte.some(p => /Esame di analisi è tra 2 giorni/.test(p)));
  const d = deps(noModel(), { ms: morning + 60_000 });
  const out = await handleChat(db, ENV, d, { text: 'sì preparamelo' });
  assert.match(out.reply, /Ci lavoro/);
  assert.match(d.jobs[0].goal, /Esame di analisi/);
});

test('prova completa: gira solo nell\'oggetto "autotest" e la prima prova (zero token) passa tutta', async () => {
  const db = makeDb();
  db.run('INSERT INTO messages (session, role, text, at) VALUES (?, ?, ?, ?)', 'main', 'user', 'dato vero del Capo', '2026-11-24T10:00');
  const d = deps(fakeFetch(() => reply({ reply: 'Ti capisco.' })), { ms: T });
  const res = await handleApi(db, ENV, d, new Request('https://x/api/autotest', { method: 'POST', headers: { authorization: 'Bearer t', 'content-type': 'application/json' }, body: '{"step":0}' }));
  assert.equal(res.status, 404, 'senza l\'intestazione dell\'oggetto di prova non parte');
  assert.equal(db.all('SELECT id FROM messages').length, 1, 'i dati del Capo restano');
  const r = await autotest.runStep(db, ENV, d, 0);
  assert.equal(r.total, autotest.SCENARIOS.length);
  assert.equal(r.result.passed, r.result.total, JSON.stringify(r.result.checks.filter(c => !c.ok)));
  assert.equal(kvGet(db, 'autotestDb', false), true);
});
