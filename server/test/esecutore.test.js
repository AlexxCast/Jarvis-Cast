// Esecutore affidabile (28/11/2026): le frasi vere della sera del 27/11, quando Kestra diceva "aggiunto" senza
// salvare, metteva il cioccolato nella lista della spesa e leggeva ad alta voce il JSON del pasto.
// Regola: quello che il Capo chiede si fa; se un modello non lo fa, Kestra riprova da sola, non chiede scusa.
import test from 'node:test';
import assert from 'node:assert/strict';
import { handleChat } from '../src/brain.js';
import { parseReply } from '../src/context.js';
import { loadDiary, saveDiary, EMPTY_DIARY } from '../src/diet.js';
import * as spesa from '../src/spesa.js';
import * as local from '../src/local_llm.js';
import * as ex from '../src/esecutore.js';
import { kvGet } from '../src/db.js';
import { makeDb, deps, reply } from './helpers.js';

const BRAIN = 'https://brain.example.com';
const ENV = { GEMINI_API_KEY: 'g', GROQ_API_KEY: 'q' };
const ENV_LOCAL = { ...ENV, LOCAL_BRAIN_URL: BRAIN, JARVIS_TOKEN: 'tok' };
const T = Date.UTC(2026, 10, 27, 22, 30); // 27/11 23:30 a Vienna, come la sera vera

function seeded() {
  local.resetLocalCache();
  const db = makeDb();
  const d = EMPTY_DIARY();
  d.profile = { ...d.profile, name: 'Alessio', birthDate: '1996-01-01', heightCm: 180, weightKg: 80 };
  saveDiary(db, d);
  return db;
}

/** Server locale acceso che risponde come la sera vera (a parole, senza azioni); cloud dal gestore. */
function fetcher(cloud, { localText = '{"reply":"Aggiunta 150 g di stracotto di manzo alla cena di oggi.","actions":[]}' } = {}) {
  const calls = { local: 0, tunnel: 0, cloud: 0, cloudBodies: [] };
  const f = async (url, init = {}) => {
    const u = String(url);
    if (/:batchEmbedContents/.test(u)) return new Response('{}', { status: 404 });
    if (u.startsWith(BRAIN)) {
      if (u.endsWith('/health')) return new Response(JSON.stringify({ ok: true, mode: 'vision', llm_ready: true, model_id: 'Qwen/Qwen2.5-VL-7B-Instruct' }));
      if (u.endsWith('/api/core/chat')) { calls.tunnel++; return new Response(JSON.stringify({ ok: true, reply: 'Certamente, signore. Inserisco 150 g nel menu.' })); }
      calls.local++;
      return new Response(JSON.stringify({ choices: [{ message: { content: localText } }] }));
    }
    const body = init.body ? JSON.parse(init.body) : {};
    calls.cloud++;
    calls.cloudBodies.push(body);
    const out = await cloud(body, calls.cloud);
    return new Response(JSON.stringify({ choices: [{ message: { content: out } }], usage: { total_tokens: 50 } }));
  };
  f.calls = calls;
  return f;
}
const dep = (f) => ({ ...deps(f, { ms: T }), tz: 'Europe/Vienna' });
const meal = (name, grams, kcal, p = 0, c = 0, g = 0) => ({ type: 'add_meal', meal: 'cena', description: `${grams} g di ${name}`, items: [{ name, grams, kcal, protein: p, carbs: c, fat: g }] });
const lastPrompt = (body) => String(body.messages?.[body.messages.length - 1]?.content || '');

test('intentOf: le richieste di fare sono azioni, le domande no', () => {
  const yes = ['Aggiungi 60 gr di milka', '150gr di stracetti di manzo marinati', 'aggiungi 150 gr di stracetti di manzo alla diario di oggi',
    'Aggiungi 150 di stracetti di manzo', 'ho mangiato 2 uova', 'ricordami domani alle 9 di chiamare Marco', 'aggiungi il latte alla spesa',
    '530 cal ogni 100 ri calcola tutte le calorie di oggi per il cioccolato', 'segna 30 minuti di corsa'];
  for (const t of yes) assert.ok(ex.intentOf(t), t);
  const no = ['quanto cioccolato posso ancora mangiare', 'ma quanti grammi di milk', 'apri prime video', 'cos è il termo ancora', 'ok', 'sì',
    'fammi vedere tutti gli attori che appaiono in thunderman', 'chi interpreta bob thunderman'];
  for (const t of no) assert.equal(ex.intentOf(t), null, t);
  assert.equal(ex.intentOf('Aggiungi 60 gr di milka').domain, 'diario');
  assert.equal(ex.intentOf('aggiungi il latte alla spesa').domain, 'spesa');
  assert.equal(ex.intentOf('segna 30 minuti di corsa').domain, 'sport');
  // "fallo" da solo vale solo se c'è una richiesta aperta; le lamentele riprendono l'ultima frase.
  assert.equal(ex.intentOf('Fallo', { lastUser: 'ciao' }), null);
  assert.equal(ex.intentOf('perché non lo fai?', { lastUser: 'aggiungi 150 gr di manzo' }).text, 'aggiungi 150 gr di manzo');
  assert.equal(ex.intentOf('Fallo', { open: { text: 'aggiungi 150 gr di manzo', domain: 'diario' } }).text, 'aggiungi 150 gr di manzo');
  assert.match(ex.intentOf('No al cibo di oggi', { lastUser: 'Aggiungi 60 gr di milka' }).text, /milka/);
  assert.match(ex.intentOf('Aggiungi al diario di oggi', { lastUser: '150gr di stracetti di manzo marinati' }).text, /stracetti/);
});

test('parseReply: {"add_meal":{...}} senza reply diventa un\'azione, non una frase letta ad alta voce', () => {
  const p = parseReply('{"add_meal":{"date":"2026-11-27","meal":"pranzo","description":"150 gr di stracetti di manzo","items":[{"name":"stracetti di manzo","grams":150,"kcal":120}]}}');
  assert.equal(p.parsed, true);
  assert.equal(p.reply, '');
  assert.equal(p.actions[0].type, 'add_meal');
  assert.equal(p.actions[0].items[0].grams, 150);
});

test('con il PC acceso le azioni vanno ai modelli cloud, mai al locale né al ponte', async () => {
  const db = seeded();
  const f = fetcher(() => reply({ reply: 'Segnati 60 g di Milka.', actions: [meal('Milka', 60, 318, 4, 35, 18)] }));
  const out = await handleChat(db, ENV_LOCAL, dep(f), { text: 'Aggiungi 60 gr di milka' });
  assert.equal(f.calls.local, 0);
  assert.equal(f.calls.tunnel, 0);
  assert.equal(loadDiary(db).meals.length, 1);
  assert.match(out.reply, /Oggi sei a 318 kcal/);
  assert.notEqual(out.model.startsWith('local/'), true);
});

test('domande sul cibo con il PC acceso: niente ponte locale che risponde senza diario', async () => {
  const db = seeded();
  const f = fetcher(() => reply({ reply: 'Ti restano 380 kcal: circa 70 g di Milka.' }));
  await handleChat(db, ENV_LOCAL, dep(f), { text: 'quanto cioccolato posso ancora mangiare penso che le tisane no' });
  assert.equal(f.calls.tunnel, 0);
});

test('"Aggiunta…" senza azione: riprova da sola con un altro modello e salva, senza scuse', async () => {
  const db = seeded();
  const f = fetcher((body, n) => n === 1
    ? reply({ reply: 'Aggiunta 150 g di stracotto di manzo alla cena di oggi, Capo.' })
    : reply({ reply: 'Ci sono: 150 g di stracetti di manzo, 285 kcal.', actions: [meal('stracetti di manzo', 150, 285, 31.5, 0, 18)] }));
  const out = await handleChat(db, ENV_LOCAL, dep(f), { text: 'aggiungi 150 gr di stracetti di manzo alla diario di oggi' });
  assert.equal(loadDiary(db).meals.length, 1);
  assert.doesNotMatch(out.reply, /non sono riuscit|scusa/i);
  assert.match(out.reply, /285 kcal/);
  assert.ok(f.calls.cloudBodies.some(b => /CONTROLLO AUTOMATICO|ESECUZIONE OBBLIGATORIA/.test(lastPrompt(b))));
  assert.equal(kvGet(db, 'intentoAperto', null), null);
});

test('nessun modello lo fa: il server segna il pasto da solo con le kcal della tabella', async () => {
  const db = seeded();
  const f = fetcher(() => reply({ reply: 'Certamente, signore. Inserisco 150 g di straccetti di manzo nel menu per oggi.' }));
  const out = await handleChat(db, ENV_LOCAL, dep(f), { text: '150gr di stracetti di manzo marinati' });
  const d = loadDiary(db);
  assert.equal(d.meals.length, 1);
  assert.equal(d.meals[0].items[0].grams, 150);
  assert.equal(d.meals[0].items[0].kcal, 285);
  assert.equal(d.meals[0].meal, 'cena');
  assert.match(out.reply, /^Segnato, Capo: 150 g di stracetti di manzo marinati, 285 kcal\. Oggi sei a 285 kcal/);
});

test('JSON grezzo del pasto: si salva e la frase la scrive il server', async () => {
  const db = seeded();
  const f = fetcher(() => '{"add_meal":{"date":"2026-11-27","meal":"cena","description":"150 gr di stracetti di manzo","items":[{"name":"stracetti di manzo","grams":150,"kcal":285,"protein":31.5,"carbs":0,"fat":18}],"total_kcal":285}}');
  const out = await handleChat(db, ENV, dep(f), { text: 'Aggiungi 150 di stracetti di manzo' });
  assert.equal(loadDiary(db).meals.length, 1);
  assert.doesNotMatch(out.reply, /[{}]/);
  assert.match(out.reply, /Segnato, Capo/);
});

test('kcal impossibili per quei grammi (150 g di manzo a 120 kcal) vengono rifatte dalla tabella', async () => {
  const db = seeded();
  const f = fetcher(() => reply({ reply: 'Segnato.', actions: [meal('stracetti di manzo', 150, 120, 12, 2, 8)] }));
  await handleChat(db, ENV, dep(f), { text: 'aggiungi 150 gr di stracetti di manzo' });
  assert.equal(loadDiary(db).meals[0].items[0].kcal, 285);
});

test('pasto messo nella lista della spesa: tolto da lì e segnato nel diario', async () => {
  const db = seeded();
  const f = fetcher((body, n) => n === 1
    ? reply({ reply: 'Aggiunta 60 g di Milka al carrello della spesa.', actions: [{ type: 'shopping_add', items: ['Milka'] }] })
    : reply({ reply: 'Milka 60 g: 318 kcal.', actions: [meal('Milka', 60, 318, 4, 35, 18)] }));
  await handleChat(db, ENV, dep(f), { text: 'Aggiungi 60 gr di milka' });
  assert.equal(spesa.list(db).length, 0);
  assert.equal(loadDiary(db).meals.length, 1);
});

test('"No al cibo di oggi" dopo la spesa sbagliata: sposta la Milka dalla spesa al diario', async () => {
  const db = seeded();
  // Turno 1: un modello vecchio stile la mette nella spesa e la richiesta di diario non si vede (frase già passata).
  spesa.add(db, ['Milka'], '2026-11-27T23:25:00', 'modello');
  const f = fetcher(() => reply({ reply: 'Ho aggiunto 60 g di Milka al cibo di oggi.', actions: [meal('Milka', 60, 318, 4, 35, 18)] }));
  const d = dep(f);
  // il messaggio di prima del Capo
  const { addMessage } = await import('../src/brain.js');
  addMessage(db, 'main', 'user', 'Aggiungi 60 gr di milka', '2026-11-27T23:25:00', null);
  addMessage(db, 'main', 'assistant', 'Aggiunta 60 g di Milka al carrello della spesa.', '2026-11-27T23:25:00', null);
  await handleChat(db, ENV, d, { text: 'No al cibo di oggi' });
  assert.equal(spesa.list(db).length, 0);
  assert.equal(loadDiary(db).meals.length, 1);
});

test('cibo sconosciuto e modelli muti: una sola domanda precisa, poi "530 per 100" lo segna', async () => {
  const db = seeded();
  const f = fetcher(() => reply({ reply: 'Aggiunti 80 g di zorbik, Capo.' }));
  const out = await handleChat(db, ENV, dep(f), { text: 'aggiungi 80 gr di zorbik' });
  assert.equal(loadDiary(db).meals.length, 0);
  assert.match(out.reply, /non l'ho ancora segnato.*kcal ha per 100 g/i);
  assert.equal(out.expectReply, true);
  assert.ok(kvGet(db, 'intentoAperto', null));
  const out2 = await handleChat(db, ENV, dep(f), { text: '450 kcal per 100 g' });
  const d = loadDiary(db);
  assert.equal(d.meals.length, 1);
  assert.equal(d.meals[0].items[0].kcal, 360);
  assert.match(out2.reply, /Segnato/);
  assert.equal(kvGet(db, 'intentoAperto', null), null);
});

test('non solo pasti: "segna 30 minuti di corsa" detto senza azione viene rifatto finché c\'è', async () => {
  const db = seeded();
  const f = fetcher((body, n) => n === 1
    ? reply({ reply: 'Registrata la corsa, Capo!' })
    : reply({ reply: 'Corsa di 30 minuti segnata.', actions: [{ type: 'add_activity', activity_type: 'corsa', description: 'corsa', duration_min: 30, kcal_burned: 300 }] }));
  const out = await handleChat(db, ENV, dep(f), { text: 'segna 30 minuti di corsa' });
  assert.equal(loadDiary(db).activities.length, 1);
  assert.doesNotMatch(out.reply, /non sono riuscit/i);
});

test('lista della spesa: il modello dice "fatto" senza azione, al secondo giro la lista c\'è', async () => {
  const db = seeded();
  const f = fetcher((body, n) => n === 1 ? reply({ reply: 'Fatto, Capo!' }) : reply({ reply: 'Messo il parmigiano nella spesa.', actions: [{ type: 'shopping_add', items: ['parmigiano'] }] }));
  await handleChat(db, ENV, dep(f), { text: 'aggiungi il parmigiano alla lista della spesa' });
  assert.deepEqual(spesa.list(db).map(x => x.name), ['parmigiano']);
});

test('una domanda non fa partire tentativi in più', async () => {
  const db = seeded();
  const f = fetcher(() => reply({ reply: 'Oggi sei a 1626 kcal.' }));
  await handleChat(db, ENV, dep(f), { text: 'quante calorie ho mangiato oggi?' });
  assert.equal(f.calls.cloud, 1);
});
