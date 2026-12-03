// Analisi del backup del 03/12/2026 (chat dal 28/11 al 03/12): le frasi vere che Kestra ha sbagliato.
// - correzioni delle sole kcal ("No sono 120 cal") che aggiungevano un pasto o cambiavano i grammi;
// - JSON letto al Capo ('{"mood": ...}', '{"action": "add_meal", ...}}');
// - latiao stimati 40 kcal quando il Capo il giorno prima aveva detto 120;
// - spuntini notturni segnati come "colazione";
// - pensiero di fondo che salvava le frasi di Kestra come note e lo scontrino nella lista della spesa;
// - righe dei grafici di Meta Business Suite salvate come video.
import test from 'node:test';
import assert from 'node:assert/strict';
import { handleChat } from '../src/brain.js';
import { parseReply } from '../src/context.js';
import { loadDiary, saveDiary, EMPTY_DIARY, applyDietAction, kcalCorrectionTarget, applyKcalCorrection, foodMathPrompt, mealSlotFor } from '../src/diet.js';
import * as memory from '../src/memory.js';
import * as spesa from '../src/spesa.js';
import * as pensiero from '../src/pensiero.js';
import * as passi from '../src/passi.js';
import * as missioni from '../src/missioni.js';
import { makeDb, deps, fakeFetch, reply } from './helpers.js';

const ENV = { GEMINI_API_KEY: 'g', GROQ_API_KEY: 'q' };
const TZ = 'Europe/Vienna';
const T = Date.UTC(2026, 11, 3, 9, 54); // 03/12 10:54 a Klagenfurt

function seeded(meals = []) {
  const db = makeDb();
  const d = EMPTY_DIARY();
  d.profile = { ...d.profile, name: 'Alessio', birthDate: '2003-05-23', heightCm: 185, weightKg: 88, targetWeightKg: 83 };
  d.meals = meals;
  saveDiary(db, d);
  return db;
}
const latiao40 = { id: 'mL', date: '2026-12-03', meal: 'colazione', description: 'Latiao', items: [{ name: 'Latiao', grams: 30, kcal: 40, protein: 1, carbs: 5, fat: 2 }], loggedAt: '2026-12-03T10:52', hasPhoto: false };
const patatine = { id: 'mP', date: '2026-12-03', meal: 'spuntino', description: 'Patatine al tartufo', items: [{ name: 'Patatine al tartufo', grams: 10, kcal: 55, protein: 1, carbs: 6, fat: 3 }], loggedAt: '2026-12-03T00:16', hasPhoto: false };

test('"No sono 120 cal": corregge il latiao appena segnato, senza modello e senza un pasto nuovo', async () => {
  const db = seeded([patatine, latiao40]);
  const f = fakeFetch(() => { throw new Error('nessun modello deve servire'); });
  const out = await handleChat(db, ENV, { ...deps(f, { ms: T }), tz: TZ }, { text: 'No sono 120 cal' });
  const d = loadDiary(db);
  assert.equal(f.calls.length, 0);
  assert.equal(d.meals.length, 2);
  assert.equal(d.meals[1].items[0].kcal, 120);
  assert.equal(d.meals[1].items[0].grams, 30, 'i grammi restano quelli detti');
  // Il totale vero (55 + 120), non 135 come il 03/12.
  assert.match(out.reply, /Oggi sei a 175 kcal/);
});

test('correzioni delle kcal: quali frasi lo sono e quali no', () => {
  const d = { meals: [patatine, latiao40] };
  const at = { nowIso: '2026-12-03T10:54' };
  for (const t of ['No sono 120 cal', 'Calorie: ~120 kcal', '120 kcal', 'sono 120 calorie']) assert.equal(kcalCorrectionTarget(d, t, at)?.meal.id, 'mL', t);
  for (const t of ['Non fa solo 7 calorie', 'Aggiungi altri 35 gr', '30 gr di latiao', '530 kcal per 100 g', 'quante calorie ha?', 'altri 30 gr di latiao aggiungi alle calorie di oggi'])
    assert.equal(kcalCorrectionTarget(d, t, at), null, t);
  // "Le patatine sono 150 cal" un minuto dopo averle segnate: le patatine, grammi uguali (prima diventavano 75 g).
  const d2 = { meals: [{ id: 'p', date: '2026-12-02', meal: 'pranzo', items: [{ name: 'Patatine', grams: 30, kcal: 160, protein: 2, carbs: 16, fat: 10 }], loggedAt: '2026-12-02T19:47' }] };
  const tg = kcalCorrectionTarget(d2, 'Le patatine sono 150 cal', { nowIso: '2026-12-02T19:48' });
  assert.ok(applyKcalCorrection(tg));
  assert.deepEqual([d2.meals[0].items[0].grams, d2.meals[0].items[0].kcal], [30, 150]);
  // "Per la mela caramellata e il vino ~460 kcal": il totale dei due, non solo la mela.
  const d3 = { meals: [{ id: 'm', date: '2026-11-28', meal: 'spuntino', items: [{ name: 'mela caramellata', grams: 180, kcal: 260 }, { name: 'vin brulé', grams: 150, kcal: 100 }], loggedAt: '2026-11-28T17:12' }] };
  applyKcalCorrection(kcalCorrectionTarget(d3, 'Per la mela caramellata e il vino ~460 kcal', { nowIso: '2026-11-28T18:58' }));
  assert.equal(d3.meals[0].items.reduce((a, i) => a + i.kcal, 0), 460);
});

test('parseReply: niente JSON letto al Capo (solo mood, o "action" con una graffa in più)', () => {
  const mood = parseReply('{"mood": {"emozione": "curiosità", "intensità": 0.7}}');
  assert.equal(mood.reply, '');
  assert.equal(mood.parsed, true);
  assert.equal(mood.mood.emozione, 'curiosità');
  const act = parseReply('{"action": "add_meal", "meal": "pranzo", "description": "[2026-12-02 18:59] 30 gr di latiao, 30 gr di patatine in busta al tartufo", "timestamp": 1675586341, "tags": ["pranzo"], "kcal": -110, "grams": -50}}');
  assert.equal(act.reply, '');
  assert.equal(act.actions[0].type, 'add_meal');
});

test('"Chrome" con una risposta di solo mood: una domanda, non il JSON', async () => {
  const db = seeded();
  const f = fakeFetch(() => '{"mood": {"emozione": "curiosità", "intensità": 0.7}}');
  const out = await handleChat(db, ENV, { ...deps(f, { ms: T }), tz: TZ }, { text: 'Chrome' });
  assert.doesNotMatch(out.reply, /[{}]/);
});

test('add_meal senza alimenti e con kcal negative non crea un pasto vuoto', () => {
  const d = EMPTY_DIARY();
  applyDietAction(d, { type: 'add_meal', meal: 'pranzo', description: '30 gr di latiao', kcal: -110, grams: -50 }, { today: '2026-12-02', nowIso: '2026-12-02T18:59', ms: T });
  assert.equal(d.meals.length, 0);
});

test('un cibo già segnato dal Capo vale il suo valore, non la stima del modello', () => {
  const d = EMPTY_DIARY();
  d.meals = [{ id: 'x', date: '2026-12-02', meal: 'spuntino', items: [{ name: 'latiao', grams: 30, kcal: 120, protein: 2, carbs: 14, fat: 6 }], loggedAt: '2026-12-02T23:18' }];
  applyDietAction(d, { type: 'add_meal', meal: 'colazione', description: '30 g di latiao', items: [{ name: 'Latiao', grams: 30, kcal: 40, protein: 1, carbs: 5, fat: 2 }] },
    { today: '2026-12-03', nowIso: '2026-12-03T10:52', ms: T, userText: '30 gr di latiao' });
  assert.equal(d.meals[1].items[0].kcal, 120);
  // Se il Capo dice le kcal, valgono le sue.
  applyDietAction(d, { type: 'add_meal', meal: 'colazione', description: 'latiao', items: [{ name: 'latiao', grams: 30, kcal: 90, protein: 1.5, carbs: 10.5, fat: 4.5 }] },
    { today: '2026-12-03', nowIso: '2026-12-03T11:00', ms: T, userText: '30 gr di latiao sono 90 kcal' });
  assert.equal(d.meals[2].items[0].kcal, 90);
  // Anche il calcolo dato al modello lo usa (latiao non è nella tabella dei cibi).
  assert.match(foodMathPrompt('30 gr di latiao', d), /latiao \(30g\) = \d+ kcal/);
});

test('spuntino notturno: non è "colazione"; se il Capo dice il pasto, vale il suo', () => {
  const d = EMPTY_DIARY();
  const it = [{ name: 'latiao', grams: 30, kcal: 120 }];
  applyDietAction(d, { type: 'add_meal', meal: 'colazione', description: 'latiao', items: it }, { today: '2026-12-02', nowIso: '2026-12-02T23:18', ms: T, userText: 'altri 30 gr di la tiao' });
  assert.equal(d.meals[0].meal, 'spuntino');
  applyDietAction(d, { type: 'add_meal', meal: 'pranzo', description: 'patatine', items: [{ name: 'patatine', grams: 30, kcal: 160 }] }, { today: '2026-12-02', nowIso: '2026-12-02T19:47', ms: T, userText: '30gr di patatine' });
  assert.equal(d.meals[1].meal, 'cena');
  applyDietAction(d, { type: 'add_meal', meal: 'pranzo', description: 'pasta', items: [{ name: 'pasta', grams: 80, kcal: 290 }] }, { today: '2026-12-02', nowIso: '2026-12-02T20:00', ms: T, userText: 'a pranzo ho mangiato 80 g di pasta' });
  assert.equal(d.meals[2].meal, 'pranzo');
  assert.equal(mealSlotFor(8), 'colazione');
});

test('update_meal: cambiano i grammi, le kcal si riproporzionano', () => {
  const d = EMPTY_DIARY();
  d.meals = [{ id: 'k', date: '2026-11-28', meal: 'cena', items: [{ name: 'Kaiserschmarrn', grams: 120, kcal: 300, protein: 6, carbs: 36, fat: 12 }], loggedAt: '2026-11-28T18:50' }];
  applyDietAction(d, { type: 'update_meal', id: 'k', items: [{ name: 'Kaiserschmarrn', grams: 200, kcal: 300, protein: 6, carbs: 36, fat: 12 }] }, { today: '2026-11-28', nowIso: '2026-11-28T20:26', ms: T });
  assert.equal(d.meals[0].items[0].kcal, 500);
});

test('foto chiesta e mai arrivata: dopo 3 ore non tiene acceso il diario', async () => {
  const db = seeded();
  const d = loadDiary(db);
  d.pendingPhotoRequest = 'per capire la quantità di patatine al tartufo';
  saveDiary(db, d);
  const f = fakeFetch(() => reply({ reply: 'Dimmi pure, Capo.' }));
  await handleChat(db, ENV, { ...deps(f, { ms: T }), tz: TZ }, { text: 'Mastodonte' });
  assert.equal(loadDiary(db).pendingPhotoRequest, '');
});

test('note e spesa: niente frasi di Kestra, niente [object Object]', () => {
  const db = makeDb();
  for (const t of ['Ci vediamo in cucina, Capo!', 'Fatto, Capo. Ho aggiunto il tè della macchinetta ai frutti rossi come spuntino.', 'Ho aggiunto 30 g di Milka come spuntino a pranzo di oggi: 165 kcal.', '[object Object]', 'Aggiungi al diario oggi'])
    assert.equal(memory.remember(db, { module: 'note', text: t }, '2026-12-02T11:26'), null, t);
  assert.ok(memory.remember(db, { module: 'note', text: 'Raddrizzare il pin storto con delicatezza' }, '2026-12-02T11:26'));
  assert.deepEqual(spesa.add(db, ['[object Object]', 'latte'], '2026-12-02T11:00', 'pensiero'), ['latte']);
});

test('pensiero di fondo: segna solo quello che ha detto il Capo, e non ripete Kestra', () => {
  const ex = [{ u: 'Diviso 2', k: 'Capo, lo scontrino dice tutto: due Doom Burger Big Box, patatine e strips.' }];
  assert.equal(pensiero.grounded('Doom Burger Big Box', ex), false);
  assert.equal(pensiero.grounded('pile', [{ u: 'devo comprare le pile', k: 'Ok' }]), true);
  assert.equal(pensiero.parrots('Ci penso io, Capo.', []), true);
  assert.equal(pensiero.parrots('Ci vediamo in cucina, Capo!', [{ u: 'vado', k: 'Ci vediamo in cucina, Capo!' }]), true);
  assert.equal(pensiero.parrots('Domani c\'è il dentista alle 10: ti preparo il promemoria.', [{ u: 'vado', k: 'ok' }]), false);
});

test('"Ci penso io, Capo." a "Quanto costa amazon prime?" è un annuncio: si cerca davvero', () => {
  assert.equal(passi.isAnnounceOnly('Ci penso io, Capo.', []), true);
  assert.equal(passi.wantsWeb('Ci penso io, Capo.', 'Quanto costa amazon prime?'), true);
});

test('missione Monomythos: le righe "Primary\\t0\\t0…" di Meta Suite non sono video', () => {
  const db = makeDb();
  missioni.ensureMonomythos(db, T, TZ);
  missioni.recordMetrics(db, 'monomythos', [
    { id: 'ig-2-Primary0004413560', titolo: 'Primary\t0\t0\t0\t44\t135', piattaforma: 'instagram', numeri: { views: 0, salvataggi: 44, condivisioni: 135 } },
    { id: '7712906046943137057', titolo: 'Il Viadotto di Ataca', piattaforma: 'tiktok', numeri: { views: 675, like: 4 } },
  ], T, TZ);
  const m = missioni.get(db, 'monomythos');
  assert.deepEqual(m.metriche.map(x => x.id), ['7712906046943137057']);
  assert.equal(missioni.isJunkMetric({ titolo: 'Vi presento Aegis d\'Acciaio' }), false);
});

// ---------------------------------------------------------------- modello locale (Alessio 03/12: "anche come risponde il modello locale non va bene")
import { shouldUseLocalBrainTunnel, localReplyLooksWrong, voicedFaithful, isFollowUp } from '../src/brain.js';
import { buildMessages, LOCAL_CORE_PROMPT, CORE_PROMPT } from '../src/context.js';

test('locale: i seguiti e le risposte a una domanda non vanno al ponte, che non ha la conversazione', () => {
  const env = { LOCAL_BRAIN_URL: 'https://brain.example.com' };
  for (const t of ['Non e vero', 'no avete', 'è blinks che bello chi dovrebbe essere', 'Fit', 'Unisci', 'In realtà non ho mangiato una porzione intera'])
    assert.equal(shouldUseLocalBrainTunnel(env, { userText: t }), false, t);
  assert.equal(shouldUseLocalBrainTunnel(env, { userText: 'raccontami qualcosa di curioso sui gatti', afterQuestion: true }), false);
  assert.equal(shouldUseLocalBrainTunnel(env, { userText: 'come va' }), true);
  assert.equal(isFollowUp('raccontami qualcosa di curioso sui gatti'), false);
});

test('locale: "Non capisco… signore" e "come posso assisterti" non si dicono, risponde il cloud', () => {
  assert.equal(localReplyLooksWrong('Non capisco completamente la tua richiesta, signore. Puoi chiarirmi meglio?', 'è blinks', 2026), true);
  assert.equal(localReplyLooksWrong('Dimmi pure come posso assisterti oggi!', 'Non e vero', 2026), true);
  assert.equal(localReplyLooksWrong('Tutto bene, Capo: oggi sei carico!', 'come va', 2026), false);
});

test('Unica Voce: la riformulazione locale deve tenere numeri e sostanza dell\'esito', () => {
  const op = 'Ho registrato 326 g di filetti di pollo Hütthaler, circa 554 kcal con 65 g di proteine.';
  assert.equal(voicedFaithful('Ho registrato 326 g di filetti di pollo Hütthaler, circa 554 kcal con 65 g di proteine, Capo. Ogni passo fa parte dei nostri obietti.', op), true);
  assert.equal(voicedFaithful('Segnato il pollo, Capo! Ogni passo fa parte dei nostri obiettivi.', op), false, 'numeri persi');
  assert.equal(voicedFaithful('Ecco la seconda parte del pomodoro, circa 30 minuti di lavoro intenso. Hai fatto un ottimo lavoro!', 'Aggiunta l\'altra metà del pomodoro, 10 kcal.'), false);
  assert.equal(voicedFaithful('Ricevuto, parto subito verso il centro sportivo.', 'Buon allenamento, Capo! Quando hai finito dimmi cosa hai fatto e lo segno.'), false);
  assert.equal(voicedFaithful('Va bene signore, segnato.', 'Segnato.'), false);
});

test('locale: nucleo corto, così entrano gli ultimi scambi', () => {
  const history = [{ role: 'user', text: 'Ho fatto 3*10 stacchi sumo' }, { role: 'assistant', text: 'Aggiornamento allenamento, Capo:' }];
  const parts = { core: CORE_PROMPT('Alessio', 'giovedì 3 dicembre 2026, 14:50'), coreLocal: LOCAL_CORE_PROMPT('Alessio', 'giovedì 3 dicembre 2026, 14:50'), history, userText: 'Non e vero', memories: ['- [1] (alessio) Ha IBS'] };
  const local = buildMessages({ provider: 'local', model: 'kestra-local', ctx: 4000 }, { ...parts, report: {} });
  assert.match(local[0].content, /mai "signore"/);
  assert.ok(local.some(m => m.role === 'assistant' && /Aggiornamento allenamento/.test(m.content)), 'gli scambi entrano');
  assert.match(local[0].content, /Ha IBS/);
  const cloud = buildMessages({ provider: 'groq', model: 'x', ctx: 128000 }, { ...parts, report: {} });
  assert.match(cloud[0].content, /AZIONI DISPONIBILI/);
});
