import test from 'node:test';
import assert from 'node:assert/strict';
import { handleChat } from '../src/brain.js';
import { buildMessages, CORE_PROMPT } from '../src/context.js';
import * as router from '../src/router.js';
import { DEFAULT_MODELS } from '../src/models.js';
import { EMPTY_DIARY, loadDiary, saveDiary, applyDietAction, findActivity, dietContext, normalizeMealItem, estimateActivity, foodMathPrompt, DIET_ACTIONS } from '../src/diet.js';
import * as phone from '../src/phone.js';
import * as jarvisCore from '../src/jarvis_core.js';
import * as memory from '../src/memory.js';
import * as web from '../src/web.js';
import * as lessons from '../src/lessons.js';
import { handleApi } from '../src/api.js';
import { addDays } from '../src/nutrition.js';
import { makeDb, fakeFetch, deps, reply, T0 } from './helpers.js';

const ENV = { GEMINI_API_KEY: 'g', GROQ_API_KEY: 'q', CEREBRAS_API_KEY: 'c' };

function seededDiary(today = '2026-11-12') {
  const db = makeDb();
  const d = EMPTY_DIARY();
  d.profile = { ...d.profile, name: 'Alessio', birthDate: '1996-01-01', heightCm: 180, weightKg: 80 };
  d.pantry = [{ id: 'p1', name: 'Yogurt greco', quantity: '2 vasetti', category: 'frigo', addedAt: today }];
  d.savedRecipes = [{ id: 'r1', title: 'Pollo e riso', ingredients: [{ name: 'Pollo', grams: 200 }], totalKcal: 450, totalProtein: 45, totalCarbs: 50, totalFat: 6, createdAt: today }];
  d.meals = [
    { id: 'm1', date: today, meal: 'colazione', description: 'yogurt', items: [{ name: 'Yogurt greco', grams: 200, kcal: 114, protein: 20, carbs: 8, fat: 0.4 }] },
    { id: 'm_old', date: addDays(today, -6), meal: 'cena', description: 'pizza vecchia', items: [{ name: 'Pizza', grams: 300, kcal: 800, protein: 30, carbs: 100, fat: 25 }] },
  ];
  saveDiary(db, d);
  return db;
}

test('update_activity e findActivity aggiornano per id, parole chiave e ultima attività; delete_activity per descrizione', () => {
  const today = '2026-11-21';
  const yesterday = '2026-11-20';
  const d = EMPTY_DIARY();
  d.activities = [
    { id: 'a_prev', date: yesterday, type: 'corsa', description: 'Corsa al parco', durationMin: 30, kcalBurned: 280 },
    { id: 'a1', date: today, type: 'palestra', description: 'Stacchi sumo con 30 kg di dischi + bilanciere', durationMin: 15, kcalBurned: 0 },
    { id: 'a2', date: today, type: 'palestra', description: 'Piegamenti sulle braccia 3x10', durationMin: 10, kcalBurned: 0 },
  ];

  assert.ok(DIET_ACTIONS.has('update_activity'));

  // 1. Aggiornamento per ID esatto
  applyDietAction(d, { type: 'update_activity', id: 'a1', description: 'Stacchi sumo con 60 kg + bilanciere', kcal_burned: 50 }, { today, nowIso: `${today}T11:48`, ms: T0 });
  assert.equal(d.activities.find(x => x.id === 'a1').description, 'Stacchi sumo con 60 kg + bilanciere');
  assert.equal(d.activities.find(x => x.id === 'a1').kcalBurned, 50);

  // 2. Aggiornamento senza ID tramite parole chiave nello stesso giorno
  applyDietAction(d, { type: 'update_activity', description: 'Piegamenti inclinati sulle braccia 3x10', kcal_burned: 45 }, { today, nowIso: `${today}T12:10`, ms: T0 + 1000 });
  assert.equal(d.activities.find(x => x.id === 'a2').description, 'Piegamenti inclinati sulle braccia 3x10');
  assert.equal(d.activities.find(x => x.id === 'a2').kcalBurned, 45);

  // 3. Fallback sull'ultima attività di oggi quando mancano id e parole ("conta anche le calorie")
  assert.equal(findActivity(d, { kcal_burned: 60 }, today, { fallbackLast: true }).id, 'a2');
  applyDietAction(d, { type: 'update_activity', kcal_burned: 60 }, { today, nowIso: `${today}T12:11`, ms: T0 + 2000 });
  assert.equal(d.activities.find(x => x.id === 'a2').kcalBurned, 60);

  // 4. delete_activity funziona anche per descrizione senza conoscere l'ID
  applyDietAction(d, { type: 'delete_activity', description: 'Stacchi sumo' }, { today, nowIso: `${today}T12:12`, ms: T0 + 3000 });
  assert.equal(d.activities.some(x => x.id === 'a1'), false);
  assert.equal(d.activities.some(x => x.id === 'a2'), true);
});

test('dietContext: modalità compact/sportOnly riduce i blocchi pesanti mantenendo gli ultimi 3 giorni', () => {
  const today = '2026-11-12';
  const db = seededDiary(today);
  const d = loadDiary(db);

  const compactSport = dietContext(d, today, { compact: true, sportOnly: true }).map(b => b.text).join('\n\n');
  assert.match(compactSport, /DIARIO ULTIMI 3 GIORNI/);
  assert.doesNotMatch(compactSport, /DIARIO GIORNI 4-31/);
  assert.doesNotMatch(compactSport, /STORICO GIORNO PER GIORNO/);
  assert.doesNotMatch(compactSport, /DISPENSA/);
  assert.doesNotMatch(compactSport, /RICETTARIO/);

  const fullDefault = dietContext(d, today).map(b => b.text).join('\n\n');
  assert.match(fullDefault, /DIARIO GIORNI 4-31/);
  assert.match(fullDefault, /STORICO GIORNO PER GIORNO/);
  assert.match(fullDefault, /DISPENSA/);
  assert.match(fullDefault, /RICETTARIO/);
});

test('buildMessages rispetta tpmCap per i modelli Groq e conta sempre CORE_PROMPT', () => {
  const partsBase = () => ({
    core: CORE_PROMPT('Alessio', 'giovedì 2026-11-12 ore 12:00'),
    brief: 'DIETA OGGI: target 1400 kcal, mangiato 169, rimanenti 1231 kcal.',
    continuity: 'FILO: allenamento Giorno C.',
    rules: 'REGOLE EXTRA '.repeat(60),
    blocks: [
      { prio: 1, text: 'DIARIO ULTIMI 3 GIORNI\n- [a1] stacchi sumo 60kg' },
      { prio: 4, text: 'DIARIO GIORNI 4-31\n' + 'giorno passato 1200 kcal\n'.repeat(250) },
    ],
    memories: Array.from({ length: 12 }, (_, i) => `- [m${i}] (sport) ricordo lungo ${i} ` + 'nota '.repeat(25)),
    moduleIndex: 'MODULI: dieta, sport, lavoro '.repeat(40),
    history: Array.from({ length: 10 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', text: `Messaggio ${i} ` + 'parola '.repeat(35) })),
    userText: '[giovedì 2026-11-12 ore 12:00, a voce] aggiungi 3x10 piegamenti',
    report: {},
  });

  const groq120 = { provider: 'groq', model: 'openai/gpt-oss-120b', ctx: 131072, tpm: 7500 };
  const p7500 = partsBase();
  const msgs7500 = buildMessages(groq120, p7500);
  assert.equal(p7500.report.budget, 6000);
  assert.ok(p7500.report.dropped.length > 0, 'i blocchi secondari in eccesso vanno scartati');
  assert.ok(router.messagesTokens(msgs7500) <= 7500 * 0.85, `atteso <= ${7500 * 0.85}, avuto ${router.messagesTokens(msgs7500)}`);

  const groqQwen = { provider: 'groq', model: 'qwen/qwen3.8-27b', ctx: 131072, tpm: 6000 };
  const p6000 = partsBase();
  const msgs6000 = buildMessages(groqQwen, p6000);
  assert.equal(p6000.report.budget, 4800);
  assert.ok(p6000.report.used >= router.estimateTokens(p6000.core));
  assert.ok(router.messagesTokens(msgs6000) <= 6000 * 0.85, `atteso <= ${6000 * 0.85}, avuto ${router.messagesTokens(msgs6000)}`);
});

test('onestà reale: topics compilati o dict Python non aggirano il controllo sulle azioni mancanti', async () => {
  // 1. topics presenti ma actions vuote e CLAIM_WORDS presente → deve partire la riparazione
  const db1 = seededDiary('2026-11-12');
  const d0 = loadDiary(db1);
  d0.activities.push({ id: 'a1', date: '2026-11-12', type: 'palestra', description: 'Piegamenti inclinati 3x10', durationMin: 10, kcalBurned: 0 });
  saveDiary(db1, d0);

  let n1 = 0;
  const out1 = await handleChat(db1, ENV, deps(fakeFetch(() => {
    n1++;
    if (n1 === 1) return reply({ reply: "Ho corretto l'attività di oggi, Capo.", topics: [{ area: 'sport', topic: 'Piegamenti' }], actions: [] });
    return reply({ reply: 'Ho aggiornato i piegamenti con 45 kcal.', actions: [{ type: 'update_activity', id: 'a1', kcal_burned: 45 }] });
  })), { text: 'correggi piegamenti aggiungendo le calorie' });

  assert.equal(n1, 2);
  assert.equal(loadDiary(db1).activities.find(x => x.id === 'a1').kcalBurned, 45);
  assert.match(out1.reply, /45 kcal/);

  // 2. Dict stile Python non valido come JSON → scatta la riparazione invece di stampare {'reply': ...}
  const db2 = seededDiary('2026-11-12');
  let n2 = 0;
  const out2 = await handleChat(db2, ENV, deps(fakeFetch(() => {
    n2++;
    if (n2 === 1) return "{'reply': 'Fatto, Capo. Ho salvato il peso.', 'actions': []}";
    return reply({ reply: 'Peso salvato: 79 kg.', actions: [{ type: 'add_weight', kg: 79 }] });
  })), { text: 'segna peso 79 kg' });

  assert.equal(n2, 2);
  assert.equal(loadDiary(db2).weights.at(-1).kg, 79);
  assert.doesNotMatch(out2.reply, /^\{'/);
});

test('models.js pulito e router.rank evita il ping-pong verso modelli lite', () => {
  const keys = DEFAULT_MODELS.map(m => `${m.provider}:${m.model}`);
  for (const dead of [
    'gemini:gemini-2.5-pro', 'gemini:gemini-2.5-flash',
    'groq:llama-3.3-70b-versatile', 'groq:minimaxai/minimax-m2.7', 'groq:llama-3.1-8b-instant',
    'nvidia:z-ai/glm-5.3', 'nvidia:nvidia/nemotron-3-super-120b-a12b', 'nvidia:moonshotai/kimi-k3', 'nvidia:deepseek-ai/deepseek-v4.1-flash',
    'workersai:@cf/zai-org/glm-5.3',
    // 28/11/2026: alias con la stessa quota, Pro non gratuito, modelli che chiedono pagamento o non esistono più, Mistral senza API gratis.
    'gemini:gemini-flash-latest', 'gemini:gemini-flash-lite-latest', 'gemini:gemini-3.1-pro-preview', 'groq:meta-models/muse-spark-open',
    'sambanova:Meta-Llama-3.3-70B-Instruct', 'deepseek:deepseek-chat', 'deepseek:deepseek-reasoner', 'mistral:mistral-small-latest',
  ]) {
    assert.equal(keys.includes(dead), false, `modello morto ancora presente: ${dead}`);
  }
  for (const keep of ['gemini:gemini-3.8-flash', 'gemini:gemini-3.5-flash-lite', 'nvidia:moonshotai/kimi-k3.1-pro']) {
    assert.ok(keys.includes(keep), `modello atteso mancante: ${keep}`);
  }

  const db = makeDb();
  // Coerenza tra modelli vicini (gemini-3.8-flash prio 11 resta preferito rispetto a prio 10),
  // ma senza restare intrappolati su un modello di ripiego lontano (gpt-oss-120b prio 21) quando Gemini è sano.
  const rankedClose = router.rank(db, { GEMINI_API_KEY: 'g', CEREBRAS_API_KEY: 'c' }, { tier: 'fast', preferKey: 'gemini:gemini-3.8-flash', needsActions: false, ms: T0 });
  assert.equal(rankedClose[0].key, 'gemini:gemini-3.8-flash');
  const rankedRecover = router.rank(db, { GEMINI_API_KEY: 'g', CEREBRAS_API_KEY: 'c' }, { tier: 'fast', preferKey: 'cerebras:gpt-oss-120b', needsActions: false, ms: T0 });
  assert.equal(rankedRecover[0].key, 'gemini:gemini-3.8-flash');
});

test('lessons: scarta auto-correzioni e filtra vecchie lezioni rumorose da ASR', () => {
  const db = makeDb();
  assert.equal(lessons.learnFromCorrection(db, { previousUser: 'trovami il file', previousReply: 'Cerco subito.', correction: 'No no va bene giusto Ho sbagliato io' }, '2026-11-21T11:28'), null);
  assert.equal(lessons.learnFromCorrection(db, { previousUser: 'sono il suo uomo', previousReply: 'Sei il re!', correction: 'ho detto come funziona' }, '2026-11-21T11:31'), null);
  assert.equal(lessons.list(db).length, 0);

  lessons.learn(db, 'Quando il Capo ha chiesto "aggiungi alla partita di oggi 27:10" non andava bene "Aggiunta partita": ha precisato "No no no legamenti sulle braccia inclinato 3 x 10".', '2026-11-21T12:08', 'correzione');
  lessons.learn(db, 'Per la musica il Capo usa Joytify, non Spotify.', '2026-11-21T12:10', 'model');

  const rel = lessons.relevant(db, 'partita di oggi musica Joytify');
  assert.equal(rel.length, 1);
  assert.match(rel[0].rule, /Joytify/);
});

test('POST /api/sync scarta OFFLINE_HELP e deduplica messaggi user identici entro 2 minuti', async () => {
  const db = makeDb();
  const d = { ...deps(fakeFetch(() => reply({}))), schedule: () => {} };
  const call = async (method, path, payload) => {
    const res = await handleApi(db, ENV, d, new Request('https://x' + path, { method, body: payload ? JSON.stringify(payload) : undefined }));
    return { status: res.status, body: await res.json() };
  };

  const helpText = 'Il server non risponde. Da sola posso: timer ("timer 10 minuti"), aprire app, chiamare un contatto.';
  const res = await call('POST', '/api/sync', {
    ops: [
      { id: 'op_help', kind: 'history', at: T0, messages: [{ role: 'user', text: '3 *sfinimento ab roller', at: T0 }, { role: 'assistant', text: helpText, at: T0 }] },
      { id: 'op_ok1', kind: 'history', at: T0 + 10_000, messages: [{ role: 'user', text: 'ciao Kestra', at: T0 + 10_000 }] },
      { id: 'op_dup', kind: 'history', at: T0 + 40_000, messages: [{ role: 'user', text: 'ciao Kestra', at: T0 + 40_000 }] },
    ],
  });

  assert.equal(res.status, 200);
  assert.deepEqual(res.body.done, ['op_help', 'op_ok1', 'op_dup']);
  const msgs = (await call('GET', '/api/history')).body.messages;
  assert.equal(msgs.length, 1);
  assert.equal(msgs[0].text, 'ciao Kestra');
});

test('file locali richiesti in chat non fanno partire un start_job cloud impossibile', async () => {
  const db = seededDiary('2026-11-12');
  const d = { ...deps(fakeFetch(() => reply({ reply: 'Cerco subito in background, ti avviso appena pronto.' }))), schedule: () => {} };
  const out = await handleChat(db, ENV, d, { text: 'trovami il documento file con gli esercizi di oggi' });

  assert.equal(d.jobs.length, 0);
  assert.equal(out.actions.includes('start_job'), false);
  assert.match(out.reply, /file locali/i);
});

test('phone.step: si ferma subito se il Capo chiude la finestra/app o se due mosse si ripetono a vuoto, e vieta una seconda open_app', async () => {
  const db = makeDb();

  // 1. Se l'app era aperta (opened=true) e l'utente la chiude tornando alla Home/Launcher/Kestra, si ferma subito con done senza riaprirla
  let llmCalled = 0;
  const s1 = await phone.step(db, ENV, deps(fakeFetch(() => { llmCalled++; return reply({ do: 'open_app', app: 'YouTube' }); })), {
    goal: 'cerca musica su YouTube',
    opened: true,
    steps: ['Apro YouTube', 'Tocco Cerca'],
    screen: { app: 'com.sec.android.app.launcher', nodes: [{ id: 1, text: 'Home', click: true }] },
  });
  assert.equal(s1.do, 'done');
  assert.equal(llmCalled, 0, 'non deve nemmeno chiamare il modello quando l\'utente ha chiuso l\'app');

  // 2. Se due mosse consecutive falliscono ("non riuscito"), si ferma subito senza continuare in loop
  const s2 = await phone.step(db, ENV, deps(fakeFetch(() => { llmCalled++; return reply({ do: 'tap', node: 1 }); })), {
    goal: 'metti una canzone',
    opened: true,
    steps: ['Tocco Cerca (non riuscito)', 'Tocco Cerca (non riuscito)'],
    screen: { app: 'com.google.android.youtube', nodes: [{ id: 1, text: 'Cerca', click: true }] },
  });
  assert.equal(s2.do, 'ask');
  assert.equal(llmCalled, 0);

  // 3. Se il modello prova comunque a fare open_app quando opened è già true, viene bloccato con done (non riapre l'app)
  const s3 = await phone.step(db, ENV, deps(fakeFetch(() => JSON.stringify({ do: 'open_app', text: 'YouTube' }))), {
    goal: 'metti una canzone su YouTube',
    opened: true,
    step: 1,
    history: ['open_app YouTube'],
    screen: { app: 'com.google.android.youtube', items: [{ n: 1, kind: 'testo', text: 'Home' }] },
  });
  assert.equal(s3.do, 'done');
});

test('calcolo matematico pasti (normalizeMealItem + foodMathPrompt) e calorie bruciate automatiche (estimateActivity)', () => {
  const today = '2026-11-23';
  const d = EMPTY_DIARY();
  d.profile = { ...d.profile, weightKg: 80 };

  // 1. foodMathPrompt pre-calcola al grammo calorie e macro dal testo dell'utente
  const mathBlock = foodMathPrompt('A pranzo ho mangiato 100g di pasta, 150g di petto di pollo e 10g di olio d\'oliva', d);
  assert.match(mathBlock, /CALCOLO NUTRIZIONALE CERTIFICATO DAL SERVER/);
  assert.match(mathBlock, /355 kcal/); // 100g pasta cruda
  assert.match(mathBlock, /TOTALE: \d+ kcal/);

  // 2. normalizeMealItem corregge automaticamente un pasto con calorie/macro mancanti o incoerenti
  applyDietAction(d, {
    type: 'add_meal',
    meal: 'pranzo',
    items: [
      { name: 'Petto di pollo', grams: 200, kcal: 0, protein: 0, carbs: 0, fat: 0 },
      { name: 'Riso basmati', grams: 100, kcal: 900, protein: 2, carbs: 20, fat: 1 }, // 900 kcal incoerente con 2P/20C/1F -> ricalcolato da foods.js (355 kcal)
    ],
  }, { today, nowIso: `${today}T13:00`, ms: T0 });

  const meal = d.meals[0];
  assert.equal(meal.items[0].kcal, 220); // 200g petto di pollo (110 kcal/100g)
  assert.equal(meal.items[0].protein, 46); // 23g * 2
  assert.equal(meal.items[1].kcal, 360); // 100g riso crudo (360 kcal/100g)

  // 3. add_activity senza kcal_burned calcola automaticamente durata e calorie bruciate da serie/ripetizioni e kg
  applyDietAction(d, {
    type: 'add_activity',
    kind: 'palestra',
    description: 'Stacchi sumo 60 kg 3x6 e piegamenti inclinati 3x10',
  }, { today, nowIso: `${today}T18:00`, ms: T0 });

  assert.equal(d.activities.length, 1);
  assert.ok(d.activities[0].durationMin >= 10, `durata stimata attesa >= 10, avuta ${d.activities[0].durationMin}`);
  assert.ok(d.activities[0].kcalBurned >= 50, `kcal bruciate attese >= 50, avute ${d.activities[0].kcalBurned}`);
});

test('Scheda C di allenamento: carica tutti gli esercizi dalla memoria, completa la risposta e apre sempre la finestra checklist live_card', async () => {
  const db = seededDiary('2026-11-23');
  memory.remember(db, {
    module: 'sport',
    text: 'Scheda palestra - Giorno C: Stacchi sumo 60 kg 3x6; Affondi indietro manubri 12.5 kg 3x10; Piegamenti inclinati 3x10; Ab roller 3xsfinimento',
  }, '2026-11-20T10:00');

  // Anche se il modello dimentica degli esercizi nella risposta e non emette live_card, brain.js completa la scheda e apre la finestra
  const out = await handleChat(db, ENV, deps(fakeFetch(() =>
    reply({ reply: 'Oggi per la scheda C hai gli stacchi sumo 60 kg 3x6.', actions: [] })
  )), { text: 'dimmi la scheda C cosa c\'è da fare oggi' });

  assert.ok(out.actions.includes('live_card'), 'deve aprire automaticamente la finestra live_card con la checklist');
  const cards = jarvisCore.listLiveCards(db, T0);
  const workoutCard = cards.find(c => c.id === 'workout-today');
  assert.ok(workoutCard, 'la scheda workout-today deve esistere');
  assert.equal(workoutCard.kind, 'checklist');
  assert.equal(workoutCard.items.length, 4);
  assert.match(workoutCard.items.map(i => i.label).join(' | '), /Affondi indietro/i);
  assert.match(workoutCard.items.map(i => i.label).join(' | '), /Ab roller/i);
  assert.match(out.reply, /Affondi indietro/i, 'la risposta testuale deve includere anche gli esercizi dimenticati dal modello');
});

test('Player Video in-app (searchYoutubeVideo), Analisi 360° Profilo, Ponte Claude senza LLM e isolamento grafica per dispositivo', async () => {
  const db = seededDiary('2026-11-12');

  // 1. Ricerca video diretta via HTTP (zero navigazione schermo)
  const ytFetch = async () => new Response('<html>{"videoRenderer":{"videoId":"dQw4w9WgXcQ","title":{"runs":[{"text":"Esercizi Stacchi Sumo Tutorial"}]}}}</html>', { status: 200 });
  const vid = await web.searchYoutubeVideo(ytFetch, 'tutorial stacchi sumo');
  assert.equal(vid.videoId, 'dQw4w9WgXcQ');
  assert.equal(vid.title, 'Esercizi Stacchi Sumo Tutorial');
  assert.match(vid.embedUrl, /youtube-nocookie\.com\/embed\/dQw4w9WgXcQ/);

  // 2. "analizza il mio profilo" su PC (deviceKind: 'pc') apre la finestra analisi 360° a zero crediti LLM
  // e NON invia visual overlay al telefono (out.device vuoto)
  let llmCalls = 0;
  const noLlmFetch = fakeFetch(() => { llmCalls++; return reply({}); });
  const profOut = await handleChat(db, ENV, deps(noLlmFetch), {
    text: 'Kestra analizza il mio profilo',
    clientId: 'dev-pc-1',
    deviceKind: 'pc',
  });
  assert.equal(llmCalls, 0, 'l\'analisi profilo 360° deve essere istantanea a zero chiamate LLM');
  assert.equal(profOut.clientId, 'dev-pc-1');
  assert.ok(profOut.visual && profOut.visual.kind === 'bars');
  assert.ok(profOut.analysis && profOut.analysis.claudePrompt.includes('Analizza in profondità'));
  assert.equal(profOut.device.length, 0, 'richiesta fatta da PC non deve aprire overlay sul telefono');

  // 3. Ponte Claude -> Kestra: riceve l'analisi di Claude, NON chiama altri modelli per riformulare,
  // mantiene la risposta esatta per la lettura vocale e genera grafica + checklist
  const claudeText = `[CLAUDE] Ottimo andamento settimanale.
- Deficit calorico: 82%
- Quota proteica: 95%
- Aumentare acqua a 2.5 litri nei giorni di Scheda C
- Mantenere 60 kg sugli stacchi sumo per altre 2 sessioni`;
  const claudeOut = await handleChat(db, ENV, deps(noLlmFetch), {
    text: claudeText,
    clientId: 'dev-phone-1',
    deviceKind: 'phone',
  });
  assert.equal(llmCalls, 0, 'la risposta di Claude non deve MAI scomodare altri modelli per essere riformulata');
  assert.match(claudeOut.reply, /Ottimo andamento settimanale/);
  assert.ok(claudeOut.visual && claudeOut.visual.kind === 'bars');
  assert.ok(claudeOut.actions.includes('claude_analysis'));
  assert.ok(claudeOut.actions.includes('live_card'));
  const claudeCard = jarvisCore.listLiveCards(db, T0).find(c => c.id === 'claude-plan');
  assert.ok(claudeCard && claudeCard.items.length >= 2);
});

test('Video locale in-app prima del gatekeeper (0 crediti, mai YouTube esterno), Ponte Antigravity e convalida nodi phone.step', async () => {
  const db = seededDiary('2026-11-12');

  // 1. "metti un video di stacchi sumo su YouTube" apre il player locale in-app senza chiamare LLM né lanciare phone_task/open_app
  let llmCalls = 0;
  const videoFetch = async (url) => {
    if (/youtube\.com\/results/.test(String(url))) {
      return new Response('<html>{"videoRenderer":{"videoId":"abc123XYZ01","title":{"runs":[{"text":"Stacchi Sumo Tecnica Perfetta"}]}}}</html>', { status: 200 });
    }
    if (/youtubei|duckduckgo/.test(String(url))) return new Response('{}', { status: 200 }); // altre strade della ricerca video, non modelli
    llmCalls++;
    return new Response('{}', { status: 200 });
  };
  const vOut = await handleChat(db, ENV, deps(videoFetch), {
    text: 'Kestra metti un video di stacchi sumo su YouTube',
    clientId: 'dev-phone-1',
    deviceKind: 'phone',
  });
  assert.equal(llmCalls, 0, 'la ricerca video locale non deve spendere crediti LLM');
  assert.equal(vOut.device.length, 0, 'non deve aprire l\'app YouTube esterna né avviare phone_task');
  assert.equal(vOut.video?.videoId, 'abc123XYZ01');
  assert.equal(vOut.video?.title, 'Stacchi Sumo Tecnica Perfetta');
  assert.ok(vOut.actions.includes('play_video'));

  // 2. Ponte Antigravity [ANTIGRAVITY] -> 0 crediti LLM, grafica + checklist antigravity-plan + creditsSummary
  const agyOut = await handleChat(db, ENV, deps(fakeFetch(() => { llmCalls++; return reply({}); })), {
    text: '[ANTIGRAVITY] Refactoring completato.\n- Copertura test: 98%\n- Riduzione latenza: 65%\n- Aggiornare cache sw.js\n- Verificare CI su GitHub',
    clientId: 'dev-pc-1',
    deviceKind: 'pc',
  });
  assert.equal(llmCalls, 0);
  assert.ok(agyOut.actions.includes('antigravity_analysis'));
  assert.ok(jarvisCore.listLiveCards(db, T0).find(c => c.id === 'antigravity-plan'));
  const cr = jarvisCore.creditsSummary(db, ENV, T0);
  assert.ok(cr.total >= 1 && cr.remainingPct >= 0);

  // 3. phone.step convalida gli ID dei nodi: rifiuta tap su nodo inesistente (99) e aggancia type al campo reale (2)
  const badTap = await phone.step(db, ENV, deps(fakeFetch(() => JSON.stringify({ do: 'tap', n: 99, say: 'tocco' }))), {
    goal: 'apri chat Marco su WhatsApp',
    step: 1,
    history: ['open_app WhatsApp'],
    screen: { app: 'com.whatsapp', items: [{ n: 1, kind: 'testo', text: 'Chat' }, { n: 2, kind: 'campo', text: 'Cerca' }] },
  });
  assert.equal(badTap.do, 'ask', 'un tap su nodo inventato [99] deve fermarsi con ask invece di toccare a vuoto');

  const fixedType = await phone.step(db, ENV, deps(fakeFetch(() => JSON.stringify({ do: 'type', n: 88, text: 'Marco' }))), {
    goal: 'cerca Marco su WhatsApp',
    step: 1,
    history: ['open_app WhatsApp'],
    screen: { app: 'com.whatsapp', items: [{ n: 1, kind: 'testo', text: 'Chat' }, { n: 2, kind: 'campo', text: 'Cerca' }] },
  });
  assert.equal(fixedType.do, 'type');
  assert.equal(fixedType.n, 2, 'type su nodo inesistente deve agganciarsi automaticamente al campo reale [2]');
});
