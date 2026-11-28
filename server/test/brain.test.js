import test from 'node:test';
import assert from 'node:assert/strict';
import { handleChat, isAddressed, cleanVisual } from '../src/brain.js';
import { buildMessages, parseReply, CORE_PROMPT } from '../src/context.js';
import { messagesTokens } from '../src/router.js';
import { loadDiary, saveDiary, EMPTY_DIARY, mergeLegacy } from '../src/diet.js';
import * as memory from '../src/memory.js';
import * as agenda from '../src/agenda.js';
import * as jobs from '../src/jobs.js';
import * as ui from '../src/ui.js';
import * as mood from '../src/mood.js';
import * as phone from '../src/phone.js';
import * as web from '../src/web.js';
import { handleApi } from '../src/api.js';
import { localToMs, nowIso } from '../src/clock.js';
import { makeDb, fakeFetch, deps, reply, T0 } from './helpers.js';

const ENV = { GEMINI_API_KEY: 'g', GROQ_API_KEY: 'q' };
const systemOf = (call) => call.body.messages[0].content;
function seeded() {
  const db = makeDb();
  const d = EMPTY_DIARY();
  d.profile = { ...d.profile, name: 'Alessio', birthDate: '1996-01-01', heightCm: 180, weightKg: 80 };
  saveDiary(db, d);
  return db;
}

test('parseReply: JSON puro, con blocco di codice, con testo attorno, o testo semplice', () => {
  assert.equal(parseReply('{"reply":"ciao","expect_reply":true,"actions":[{"type":"add_weight","kg":80}]}').actions.length, 1);
  assert.equal(parseReply('```json\n{"reply":"ciao"}\n```').reply, 'ciao');
  assert.equal(parseReply('Ecco: {"reply":"ok","actions":"x"} fine').actions.length, 0);
  const plain = parseReply('Buongiorno signore');
  assert.equal(plain.reply, 'Buongiorno signore');
  assert.equal(plain.parsed, false);
  assert.equal(parseReply('{"reply":"Vuole altro, signore?","expect_reply":false}').expectReply, true);
});

test('pasto registrato: azione applicata al diario e messaggi salvati', async () => {
  const db = seeded();
  const f = fakeFetch(() => reply({ reply: 'Registrato, signore.', card: 'Pranzo: 520 kcal', actions: [
    { type: 'add_meal', date: '2026-11-12', meal: 'pranzo', items: [{ name: 'Pasta', grams: 100, kcal: 520, protein: 20, carbs: 80, fat: 10 }] },
  ] }));
  const out = await handleChat(db, ENV, deps(f), { text: 'ho mangiato 100 grammi di pasta a pranzo' });
  // Dopo un pasto chiesto dal Capo i totali veri del diario si dicono sempre (esecutore, 28/11).
  assert.equal(out.reply, 'Registrato, Capo. Oggi sei a 520 kcal, te ne restano 1689.');
  assert.equal(out.card, 'Pranzo: 520 kcal');
  const d = loadDiary(db);
  assert.equal(d.meals.length, 1);
  assert.equal(d.meals[0].items[0].kcal, 520);
  assert.equal(db.all('SELECT role FROM messages').map(m => m.role).join(','), 'user,assistant');
  // Il modulo dieta era nel contesto, con data e ora nel fuso dell'utente.
  assert.match(systemOf(f.calls[0]), /REGOLE DIETA/);
  assert.match(systemOf(f.calls[0]), /giovedì 2026-11-12 ore 12:00/);
});

test('contesto modulare: la dieta completa entra solo quando serve, poi resta "calda" per qualche turno', async () => {
  const db = seeded();
  const f = fakeFetch(() => reply({ reply: 'ok' }));
  const d = deps(f);
  await handleChat(db, ENV, d, { text: 'che tempo fa su Marte?' });
  assert.doesNotMatch(systemOf(f.calls[0]), /REGOLE DIETA/);
  assert.match(systemOf(f.calls[0]), /DIETA OGGI/); // il riepilogo breve c'è sempre
  await handleChat(db, ENV, d, { text: 'quante calorie mi restano?' });
  assert.match(systemOf(f.calls[1]), /REGOLE DIETA/);
  await handleChat(db, ENV, d, { text: 'e domani?' });
  assert.match(systemOf(f.calls[2]), /REGOLE DIETA/); // sticky
});

test('memoria: remember crea il modulo, il ricordo torna solo quando è pertinente', async () => {
  const db = seeded();
  const f = fakeFetch((url, body, n) => n === 1
    ? reply({ reply: 'Me lo segno.', actions: [{ type: 'remember', module: 'Auto', text: 'La Panda fa il tagliando ogni 15000 km, ultimo a 45000.', description: 'manutenzione auto' }] })
    : reply({ reply: 'ok' }));
  const d = deps(f);
  await handleChat(db, ENV, d, { text: 'segnati che la Panda fa il tagliando ogni 15000 km' });
  assert.deepEqual(memory.listModules(db).map(m => [m.name, m.entries]), [['auto', 1]]);
  await handleChat(db, ENV, d, { text: 'raccontami una barzelletta', sessionId: 's2' });
  assert.doesNotMatch(systemOf(f.calls[1]), /tagliando/);
  assert.match(systemOf(f.calls[1]), /MODULI DI MEMORIA ESISTENTI: auto \(manutenzione auto\)/);
  await handleChat(db, ENV, d, { text: 'quando devo fare il prossimo tagliando?', sessionId: 's3' });
  assert.match(systemOf(f.calls[2]), /MEMORIA RILEVANTE[\s\S]*tagliando ogni 15000/);
  assert.equal(db.get('SELECT uses FROM memories').uses, 1);
});

test('memoria: niente doppioni, forget elimina anche il modulo vuoto', () => {
  const db = makeDb();
  const a = memory.remember(db, { module: 'lavoro', text: 'Riunione fissa il lunedì.' }, 'x');
  const b = memory.remember(db, { module: 'Lavoro', text: 'riunione fissa il lunedì.' }, 'x');
  assert.equal(a, b);
  memory.forget(db, a);
  assert.equal(memory.listModules(db).length, 0);
});

test('la sessione sopravvive al cambio di modello: stessa cronologia al nuovo provider', async () => {
  const db = seeded();
  let geminiDown = false;
  const f = fakeFetch((url) => (geminiDown && /generativelanguage/.test(url)) ? { status: 429, json: { error: { message: 'quota' } } } : reply({ reply: /groq/.test(url) ? 'da groq' : 'da gemini' }));
  const d = deps(f);
  const first = await handleChat(db, ENV, d, { text: 'mi chiamo Alessio e domani parto per Roma' });
  assert.equal(first.model, 'gemini:gemini-flash-latest');
  geminiDown = true;
  const second = await handleChat(db, ENV, d, { text: 'dove vado domani?' });
  assert.equal(second.reply, 'Da groq');
  assert.equal(second.switched, true);
  assert.match(second.model, /^groq:/);
  const sent = f.calls.at(-1).body.messages;
  assert.match(JSON.stringify(sent), /domani parto per Roma/);
  assert.equal(sent.at(-1).role, 'user');
  assert.match(sent.at(-1).content, /dove vado domani\?/);
});

test('conversazioni lunghe: i messaggi vecchi diventano un riassunto', async () => {
  const db = seeded();
  const f = fakeFetch((url, body) => /Riassumi conversazioni/.test(body.messages[0].content) ? 'RIASSUNTO: l\'utente ha parlato di molte cose.' : reply({ reply: 'ok' }));
  const d = deps(f);
  for (let i = 0; i < 13; i++) await handleChat(db, ENV, d, { text: `messaggio numero ${i}` });
  const s = db.get("SELECT summary, summarized_upto FROM sessions WHERE id = 'main'");
  assert.match(s.summary, /RIASSUNTO/);
  assert.ok(s.summarized_upto > 0);
  await handleChat(db, ENV, d, { text: 'ultimo' });
  const call = f.calls.at(-1);
  assert.match(systemOf(call), /RIASSUNTO DELLA CONVERSAZIONE FINORA/);
  assert.doesNotMatch(JSON.stringify(call.body.messages.slice(1)), /messaggio numero 0\b/);
});

test('buildMessages: rispetta la finestra dei modelli piccoli tenendo il nucleo e il messaggio', () => {
  const parts = {
    core: CORE_PROMPT('Alessio', 'oggi'), brief: 'DIETA OGGI: x', rules: 'R'.repeat(2000),
    blocks: [{ prio: 1, text: 'P1 ' + 'a'.repeat(3000) }, { prio: 4, text: 'P4 ' + 'b'.repeat(40000) }],
    memories: ['- ricordo'], history: Array.from({ length: 14 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', text: `turno ${i} ` + 'c'.repeat(600) })),
    summary: 'riassunto', userText: 'domanda finale',
  };
  const small = buildMessages({ ctx: 8000 }, parts);
  const big = buildMessages({ ctx: 1000000 }, parts);
  assert.ok(messagesTokens(small) <= 8000 * 0.6);
  assert.match(small[0].content, /Sei KESTRA/);
  assert.doesNotMatch(small[0].content, /P4 /);
  assert.equal(small.at(-1).content, 'domanda finale');
  assert.match(big[0].content, /P4 /);
  assert.ok(big.length > small.length);
  assert.equal(big[1].role, 'user');
});

test('errore dei provider: risposta gentile, nessuna eccezione', async () => {
  const db = seeded();
  const out = await handleChat(db, ENV, deps(fakeFetch(() => ({ status: 500, json: {} }))), { text: 'ciao' });
  assert.equal(out.error, true);
  assert.match(out.reply, /esauriti|non raggiungibili/);
});

test('isAddressed: SI/NO dal modello veloce', async () => {
  const db = makeDb();
  assert.equal(await isAddressed(db, ENV, deps(fakeFetch(() => 'SI')), 'senti jarvis che ore sono'), true);
  assert.equal(await isAddressed(db, ENV, deps(fakeFetch(() => 'NO.')), 'ieri ho visto il film con jarvis'), false);
});

test('promemoria: orario locale, scadenza nella posta in arrivo', () => {
  const db = makeDb();
  assert.equal(nowIso(localToMs('2026-11-12T18:30', 'Europe/Rome'), 'Europe/Rome'), '2026-11-12T18:30');
  assert.equal(nowIso(localToMs('2026-07-01T09:00', 'Europe/Rome'), 'Europe/Rome'), '2026-07-01T09:00');
  const id = agenda.addReminder(db, { text: 'Chiamare il dentista', due: '2026-11-12T18:30' }, T0, 'Europe/Rome');
  assert.ok(id);
  assert.equal(agenda.addReminder(db, { text: 'x', due: 'boh' }, T0, 'Europe/Rome'), null);
  assert.equal(agenda.fireDue(db, T0, 'Europe/Rome'), localToMs('2026-11-12T18:30', 'Europe/Rome'));
  assert.equal(db.all('SELECT * FROM inbox').length, 0);
  assert.equal(agenda.fireDue(db, T0 + 7 * 3600_000, 'Europe/Rome'), null);
  assert.deepEqual(db.all('SELECT kind, text FROM inbox'), [{ kind: 'reminder', text: 'Chiamare il dentista' }]);
});

test('compito in background: piano, passi con contesto pulito, sintesi e avviso', async () => {
  const db = seeded();
  const f = fakeFetch((url, body) => {
    const sys = body.messages[0].content;
    if (/pianificatore/.test(sys)) return JSON.stringify({ reply: 'ok', steps: [{ title: 'Menu', instruction: 'Scrivi il menu', tier: 'fast' }, { title: 'Spesa', instruction: 'Scrivi la lista della spesa', tier: 'fast' }] });
    if (/Unisci i risultati/.test(sys)) return 'PIANO FINALE';
    return /Spesa/.test(body.messages[1].content.split('PASSO DA SVOLGERE ORA')[1]) ? 'lista spesa' : 'menu settimanale';
  });
  const d = deps(f);
  jobs.createJob(db, { title: 'Piano pasti', goal: 'Pianifica i pasti della settimana e la spesa' }, T0, d.tz);
  const delays = [];
  for (let i = 0; i < 6; i++) { const x = await jobs.advance(db, ENV, d); delays.push(x); if (x == null) break; }
  assert.deepEqual(delays, [1000, 1000, 1000, null]);
  const job = jobs.listJobs(db)[0];
  assert.equal(job.status, 'done');
  assert.equal(job.result, 'PIANO FINALE');
  assert.deepEqual(job.steps.map(s => s.status), ['done', 'done']);
  // Il secondo passo ha ricevuto il risultato del primo, non tutta la conversazione.
  assert.match(f.calls[2].body.messages[1].content, /RISULTATI DEI PASSI PRECEDENTI[\s\S]*menu settimanale/);
  assert.match(db.get('SELECT text FROM inbox').text, /Ho completato "Piano pasti"/);
});

test('start_job dalla chat avvia il compito', async () => {
  const db = seeded();
  const d = deps(fakeFetch(() => reply({ reply: 'Ci penso io.', actions: [{ type: 'start_job', title: 'Piano', goal: 'Fai un piano di allenamento di 4 settimane' }] })));
  await handleChat(db, ENV, d, { text: 'preparami un piano di allenamento' });
  assert.equal(d.jobs.length, 1);
  assert.equal(d.jobs[0].title, 'Piano');
});

test('import dal vecchio diario: unisce senza duplicare e non cancella', () => {
  const cur = EMPTY_DIARY();
  cur.meals.push({ id: 'm1', date: '2026-11-10', meal: 'cena', items: [] });
  cur.steps['2026-11-10'] = 9000;
  const legacy = { profile: { name: 'Alessio', birthDate: '1996-01-01', heightCm: 180, weightKg: 82, sex: 'M', goal: 'dimagrire' },
    meals: [{ id: 'm1', date: '2026-11-10', meal: 'cena', items: [] }, { id: 'm0', date: '2026-11-01', meal: 'pranzo', items: [] }],
    weights: [{ date: '2026-11-01', kg: 82 }], steps: { '2026-11-10': 4000, '2026-11-01': 7000 }, pantry: [{ id: 'p1', name: 'Riso' }], savedRecipes: [], activities: [] };
  const merged = mergeLegacy(mergeLegacy(cur, legacy), legacy); // due volte: deve restare uguale
  assert.equal(merged.meals.length, 2);
  assert.equal(merged.weights.length, 1);
  assert.deepEqual(merged.steps, { '2026-11-10': 9000, '2026-11-01': 7000 });
  assert.equal(merged.profile.name, 'Alessio');
  assert.equal(merged.pantry.length, 1);
});

test('API: stato, azioni manuali, import, passi, posta in arrivo', async () => {
  const db = makeDb();
  const d = { ...deps(fakeFetch(() => reply({}))), schedule: () => {} };
  const call = async (method, path, payload) => {
    const res = await handleApi(db, ENV, d, new Request('https://x' + path, { method, body: payload ? JSON.stringify(payload) : undefined }));
    return { status: res.status, body: await res.json() };
  };
  assert.equal((await call('GET', '/api/state')).body.today.profileComplete, false);
  const imp = await call('POST', '/api/import/legacy', { diary: { profile: { birthDate: '1996-01-01', heightCm: 180, weightKg: 80 }, meals: [{ id: 'a', date: '2026-11-12', meal: 'pranzo', items: [{ name: 'x', kcal: 500 }] }], chat: [{ role: 'user', text: 'ciao', at: '2026-11-01T10:00' }] } });
  assert.equal(imp.body.meals, 1);
  assert.equal(imp.body.state.today.eaten, 500);
  assert.equal((await call('GET', '/api/history')).body.messages.length, 1);
  assert.equal((await call('POST', '/api/import/legacy', { diary: {} })).status, 400);
  await call('POST', '/api/steps', { date: '2026-11-12', steps: 6000 });
  const st = await call('POST', '/api/actions', { actions: [{ type: 'delete_meal', id: 'a' }, { type: 'start_job', goal: 'x' }, { type: 'add_pantry_item', name: 'Uova', quantity: '6' }] });
  assert.deepEqual(st.body.applied, ['delete_meal', 'add_pantry_item']);
  assert.equal(st.body.state.today.eaten, 0);
  assert.equal(st.body.state.today.steps, 6000);
  await call('POST', '/api/reminders', { text: 'Prova', due: '2026-11-12T10:00' }); // già scaduto
  assert.equal((await call('POST', '/api/inbox/consume')).body.items.length, 1);
  assert.equal((await call('POST', '/api/inbox/consume')).body.items.length, 0);
  assert.equal((await call('GET', '/api/inbox')).body.items.length, 1);
  assert.equal((await call('PUT', '/api/models', { models: [{ provider: 'boh', model: 'x' }] })).status, 400);
  assert.equal((await call('PUT', '/api/models', { models: [{ provider: 'groq', model: 'nuovo', tiers: ['fast'] }] })).body.count, 1);
  assert.equal((await call('GET', '/api/models')).body.models.length, 1);
  assert.equal((await call('GET', '/api/boh')).status, 404);
  assert.equal((await call('POST', '/api/chat', undefined)).status, 200);
});

test('aprire app e indirizzi: le azioni vengono inoltrate al telefono, quelle non valide scartate', async () => {
  const db = makeDb();
  const out = await handleChat(db, ENV, deps(fakeFetch(() => reply({ reply: 'Apro Spotify, signore.', actions: [
    { type: 'open_app', name: 'Spotify' }, { type: 'open_app', name: '  ' },
    { type: 'open_url', url: 'https://example.com/a' }, { type: 'open_url', url: 'javascript:alert(1)' }, { type: 'open_url', url: 'http://example.com' },
  ] }))), { text: 'aprimi Spotify' });
  assert.deepEqual(out.device, [{ type: 'open_app', name: 'Spotify' }, { type: 'open_url', url: 'https://example.com/a' }]);
  assert.deepEqual(out.actions, ['open_app', 'open_url']);
});

test('sfera: la mappa ha un ramo per modulo e ogni risposta dice quali rami ha acceso', async () => {
  const db = seeded();
  const f = fakeFetch((url, body, n) => n === 1
    ? reply({ reply: 'Me lo segno.', actions: [{ type: 'remember', module: 'Auto', text: 'La Panda fa il tagliando ogni 15000 km.' }] })
    : reply({ reply: 'ok' }));
  const d = deps(f);
  const first = await handleChat(db, ENV, d, { text: 'segnati che la Panda fa il tagliando ogni 15000 km' });
  assert.ok(first.touched.includes('auto'), 'il modulo appena creato si accende');
  const g = memory.graph(db);
  const auto = g.branches.find(b => b.id === 'auto');
  assert.equal(auto.kind, 'module');
  assert.match(auto.children[0].label, /tagliando/);
  assert.ok(g.branches.some(b => b.id === 'dieta'));

  const second = await handleChat(db, ENV, d, { text: 'quando devo fare il prossimo tagliando?', sessionId: 's2' });
  assert.deepEqual(second.touched, ['auto']);
  assert.deepEqual(second.touchedLeaves, [auto.children[0].id]);
  assert.equal(second.tier, 'fast');

  const res = await handleApi(db, ENV, d, new Request('https://x/api/graph'));
  assert.equal((await res.json()).branches.length, g.branches.length);
});

test('sfera: ogni argomento di cui si parla diventa un nodo, sotto la sua area', async () => {
  const db = seeded();
  const f = fakeFetch(() => reply({ reply: 'Certo.', topics: [{ area: 'Programmazione', topic: 'Programmazione a oggetti' }, { area: 'programmazione', topic: 'ereditarietà' }] }));
  const d = deps(f);
  const out = await handleChat(db, ENV, d, { text: 'spiegami la programmazione orientata agli oggetti' });
  assert.deepEqual(out.touched, ['programmazione']);
  assert.deepEqual(out.touchedLeaves, ['t:programmazione/programmazione-a-oggetti', 't:programmazione/ereditarieta']);
  await handleChat(db, ENV, d, { text: 'e il polimorfismo?' });
  const prog = memory.graph(db).branches.find(b => b.id === 'programmazione');
  assert.deepEqual(prog.children.map(c => c.label).sort(), ['Programmazione a oggetti', 'ereditarietà']);
  // L'area resta anche senza ricordi salvati, e forget di altri ricordi non la cancella.
  memory.remember(db, { module: 'auto', text: 'Tagliando a 60000 km' }, '2026-11-13T10:00');
  memory.forget(db, db.get('SELECT id FROM memories').id);
  assert.ok(memory.graph(db).branches.some(b => b.id === 'programmazione'));
  assert.ok(!memory.graph(db).branches.some(b => b.id === 'auto'));
  assert.match(systemOf(f.calls[0]), /"topics"/);
});

test('parseReply: argomenti ripuliti e al massimo tre', () => {
  const r = parseReply(JSON.stringify({ reply: 'ok', topics: [{ area: 'a', topic: 'x' }, { area: '' }, 'no', { area: 'b' }, { area: 'c' }, { area: 'd' }] }));
  assert.deepEqual(r.topics, [{ area: 'a', topic: 'x', parent: '' }, { area: 'b', topic: '', parent: '' }, { area: 'c', topic: '', parent: '' }]);
  assert.deepEqual(parseReply('testo semplice').topics, []);
});

test('sfera: Sport è un ramo a parte, con un nodo per tipo di attività', async () => {
  const db = seeded();
  const d0 = loadDiary(db);
  d0.activities = [
    { id: 'a1', date: '2026-11-10', type: 'corsa', description: '', durationMin: 30, kcalBurned: 300 },
    { id: 'a2', date: '2026-11-12', type: 'Corsa', description: '', durationMin: 25, kcalBurned: 250 },
    { id: 'a3', date: '2026-11-11', type: 'palestra', description: '', durationMin: 60, kcalBurned: 400 },
  ];
  saveDiary(db, d0);
  const f = fakeFetch(() => reply({ reply: 'Bene.', topics: [{ area: 'sport', topic: 'tecnica di corsa' }] }));
  const d = deps(f);
  const out = await handleChat(db, ENV, d, { text: 'come miglioro la corsa?' });
  assert.ok(out.touched.includes('sport'));
  const g = await (await handleApi(db, ENV, d, new Request('https://x/api/graph'))).json();
  const sport = g.branches.find(b => b.id === 'sport');
  assert.deepEqual(sport.children.map(c => c.label), ['tecnica di corsa', 'corsa · 2 volte, ultima 11-12', 'palestra · una volta, ultima 11-11']);
  assert.equal(g.branches.filter(b => b.id === 'sport').length, 1);
});

test('personalizzare l\'app: "voglio vedere sempre il deficit" fissa il riquadro, e si può togliere', async () => {
  const db = seeded();
  const f = fakeFetch((url, body, n) => n === 1
    ? reply({ reply: 'Fatto, signore: lo vedrà sempre nella schermata principale.', actions: [{ type: 'ui_pin', widget: 'deficit_cumulativo', where: 'jarvis' }, { type: 'ui_note', text: 'Niente dolci dopo cena', where: 'oggi' }] })
    : reply({ reply: 'ok' }));
  const d = deps(f);
  const out = await handleChat(db, ENV, d, { text: 'voglio vedere sempre il deficit accumulato' });
  assert.equal(out.layoutChanged, true);
  assert.match(systemOf(f.calls[0]), /PERSONALIZZARE L'APP[\s\S]*deficit_cumulativo/);
  const state = await (await handleApi(db, ENV, d, new Request('https://x/api/state'))).json();
  assert.deepEqual(state.layout.jarvis, [{ type: 'deficit_cumulativo' }]);
  assert.equal(state.layout.oggi[0].text, 'Niente dolci dopo cena');
  // Le istruzioni per l'interfaccia entrano solo quando servono.
  await handleChat(db, ENV, d, { text: 'ho mangiato una mela', sessionId: 's2' });
  assert.doesNotMatch(systemOf(f.calls[1]), /PERSONALIZZARE L'APP/);
  // Togliere a mano dalla schermata, con la ✕.
  const noteId = state.layout.oggi[0].id;
  const res = await (await handleApi(db, ENV, d, new Request('https://x/api/actions', { method: 'POST', body: JSON.stringify({ actions: [{ type: 'ui_unpin', widget: 'deficit_cumulativo', where: 'jarvis' }, { type: 'ui_unpin', widget: noteId, where: 'oggi' }] }) }))).json();
  assert.deepEqual(res.state.layout, { jarvis: [], oggi: [] });
  // Riquadri inventati vengono ignorati.
  assert.equal(ui.applyUiAction(db, { type: 'ui_pin', widget: 'grafico_magico' }), false);
});

test('promemoria che si ripetono: "ogni sera butta la spazzatura" torna ogni giorno alla stessa ora', () => {
  const db = makeDb();
  const tz = 'Europe/Rome';
  const id = agenda.addReminder(db, { text: 'Butta la spazzatura', due: '2026-11-12T21:00', repeat: 'giorno' }, T0, tz);
  assert.ok(id);
  // Scatta alle 21 del 12: notifica e passa al 13 alle 21.
  let next = agenda.fireDue(db, localToMs('2026-11-12T21:01', tz), tz);
  assert.equal(next, localToMs('2026-11-13T21:00', tz));
  assert.equal(db.all("SELECT * FROM inbox WHERE kind = 'reminder'").length, 1);
  // Server fermo per tre giorni: una sola notifica, poi la prossima sera.
  next = agenda.fireDue(db, localToMs('2026-11-16T10:00', tz), tz);
  assert.equal(next, localToMs('2026-11-16T21:00', tz));
  assert.equal(db.all("SELECT * FROM inbox WHERE kind = 'reminder'").length, 2);
  // Attraverso il cambio d'ora resta alle 21 locali; feriali salta il fine settimana; mese tiene il giorno.
  assert.equal(agenda.nextOccurrence(localToMs('2027-03-27T21:00', tz), 'giorno', localToMs('2027-03-27T21:01', tz), tz), localToMs('2027-03-28T21:00', tz));
  assert.equal(agenda.nextOccurrence(localToMs('2026-11-13T08:00', tz), 'feriali', localToMs('2026-11-13T09:00', tz), tz), localToMs('2026-11-16T08:00', tz));
  assert.equal(agenda.nextOccurrence(localToMs('2026-01-31T09:00', tz), 'mese', localToMs('2026-01-31T10:00', tz), tz), localToMs('2026-02-28T09:00', tz));
  assert.equal(agenda.listReminders(db, tz)[0].repeat, 'giorno');
  // done_reminder lo ferma per sempre.
  agenda.doneReminder(db, id);
  assert.equal(agenda.listReminders(db, tz).length, 0);
});

test('umore: le emozioni spostano gli ormoni, che tornano piano alla quiete; entrano nel contesto', async () => {
  const db = seeded();
  const H = 3600_000;
  assert.equal(mood.current(db, T0).dominant, 'quiete');
  mood.feel(db, 'entusiasmo', 1, T0);
  const hot = mood.current(db, T0);
  assert.equal(hot.dominant, 'gioia');
  assert.ok(hot.gioia > 0.7 && hot.calma < 0.55);
  const later = mood.current(db, T0 + 12 * H);
  assert.ok(later.gioia < 0.5 && later.dominant === 'quiete', 'dopo 12 ore è quasi tornato alla quiete');
  mood.feel(db, 'parola-sconosciuta', 1, T0);
  const f = fakeFetch(() => reply({ reply: 'Mi spiace, signore.', mood: { emozione: 'preoccupazione', intensita: 0.8 } }));
  await handleChat(db, ENV, deps(f), { text: 'ho perso le chiavi' });
  assert.match(systemOf(f.calls[0]), /STATO D'ANIMO/);
  const state = await (await handleApi(db, ENV, deps(f), new Request('https://x/api/state'))).json();
  assert.ok(state.mood.tensione > 0.3);
  // La confusione è un ormone suo (colora i raggi di arancione rosato).
  mood.feel(db, 'dubbio', 1, T0 + 24 * H);
  const lost = mood.current(db, T0 + 24 * H);
  assert.equal(lost.dominant, 'confusione');
  assert.ok(lost.confusione > 0.35);
});

test('promemoria legati a un luogo: salvati da telefono, consegnati all\'arrivo e mai dal timer', async () => {
  const db = makeDb();
  const d = { ...deps(fakeFetch(() => reply({ reply: 'Va bene, signore.', actions: [
    { type: 'add_reminder', text: 'Butta la spazzatura', place: 'a casa', when: 'arrivo', repeat: 'sempre' },
    { type: 'add_reminder', text: 'Compra il latte', place: 'Casa', when: 'uscita' },
    { type: 'save_place', name: 'Casa' },
  ] }))), schedule: () => {} };
  const call = async (method, path, payload) => {
    const res = await handleApi(db, ENV, d, new Request('https://x' + path, { method, body: payload ? JSON.stringify(payload) : undefined }));
    return { status: res.status, body: await res.json() };
  };
  const out = await handleChat(db, ENV, d, { text: 'quando arrivo a casa ricordami di buttare la spazzatura' });
  assert.deepEqual(out.device, [{ type: 'save_place', name: 'Casa' }], 'la posizione la prende il telefono');
  let list = agenda.listReminders(db, 'Europe/Rome');
  assert.equal(list.length, 2);
  assert.equal(list[0].place, 'casa');
  assert.equal(list[0].placeKnown, false);
  assert.match(agenda.agendaContext(db, 'Europe/Rome'), /luogo non ancora salvato/);
  // Il timer non li tocca.
  assert.equal(agenda.fireDue(db, T0 + 86_400_000, 'Europe/Rome'), null);
  assert.equal((await call('POST', '/api/places', { name: 'Casa', lat: 'x', lon: 9 })).status, 400);
  const saved = await call('POST', '/api/places', { name: 'Casa', lat: 45.46, lon: 9.19 });
  assert.deepEqual(saved.body.places.map(p => [p.key, p.radius]), [['casa', 150]]);
  assert.equal(saved.body.reminders[0].placeKnown, true);
  assert.equal((await call('GET', '/api/state')).body.places.length, 1);
  // Arrivo: solo quello di arrivo; si ripete, quindi resta attivo.
  assert.deepEqual((await call('POST', '/api/place-event', { place: 'casa', event: 'arrivo' })).body.items, ['Butta la spazzatura']);
  assert.deepEqual((await call('POST', '/api/place-event', { place: 'casa', event: 'arrivo' })).body.items, [], 'GPS che balla: niente doppioni');
  assert.deepEqual((await call('POST', '/api/place-event', { place: 'casa', event: 'uscita' })).body.items, ['Compra il latte']);
  list = agenda.listReminders(db, 'Europe/Rome');
  assert.deepEqual(list.map(r => r.text), ['Butta la spazzatura'], 'quello senza ripetizione è fatto');
  assert.equal((await call('POST', '/api/inbox/consume')).body.items.length, 0, 'già notificati dal telefono');
  await call('DELETE', '/api/places/casa');
  assert.equal((await call('GET', '/api/places')).body.places.length, 0);
});

test('controllo del telefono: una mossa alla volta, mosse non valide diventano una domanda', async () => {
  const db = makeDb();
  let seen = '';
  const d = deps(fakeFetch((url, body) => { seen = JSON.stringify(body); return reply({ do: 'tap', n: 3, say: 'Apro la chat' }); }));
  const move = await phone.step(db, ENV, d, { goal: 'scrivi a Marco', step: 1, history: ['open_app WhatsApp'], screen: { app: 'WhatsApp', items: [{ n: 3, kind: 'pulsante', text: 'Marco' }] } });
  assert.deepEqual(move, { do: 'tap', n: 3, say: 'Apro la chat' });
  assert.match(seen, /\[3\] pulsante: Marco/);
  assert.equal(phone.parseMove('boh').do, 'ask');
  assert.equal(phone.parseMove('{"do":"rm -rf"}').do, 'ask');
  assert.equal(phone.parseMove('{"do":"tap"}').do, 'ask', 'tap senza elemento');
  assert.deepEqual(phone.parseMove('{"do":"scroll","dir":"x"}'), { do: 'scroll', say: '', dir: 'giu' });
  assert.equal((await phone.step(db, ENV, d, { goal: 'x', step: phone.MAX_STEPS })).do, 'ask', 'troppi passi');
  assert.equal((await phone.step(db, ENV, d, { goal: ' ' })).do, 'done');
  const out = await handleChat(db, ENV, deps(fakeFetch(() => reply({ reply: 'Ci penso io.', actions: [{ type: 'phone_task', goal: 'Apri WhatsApp e scrivi a Marco "arrivo"' }, { type: 'phone_task', goal: '' }] }))), { text: 'scrivi a Marco che arrivo' });
  assert.deepEqual(out.device, [{ type: 'phone_task', goal: 'Apri WhatsApp e scrivi a Marco "arrivo"' }]);
});

test('sfera a livelli: dentro i rami personali, leggeri e usati spesso; fuori quelli pesanti e accessori', () => {
  const db = makeDb();
  const light = memory.levelOf({ size: 3, use: 8, personal: 1 });
  const heavy = memory.levelOf({ size: 400, use: 0, personal: 0.3 });
  assert.ok(light < 0.25 && heavy > 0.75, `${light} ${heavy}`);
  assert.equal(memory.personalOf({ id: 'preferenze', label: 'preferenze' }), 1);
  assert.equal(memory.personalOf({ id: 'auto', label: 'auto' }), 0.3);
  memory.noteUse(db, ['valori', 'valori'], T0);
  memory.noteUse(db, ['valori'], T0 + 1000);
  const b = memory.addLevels(db, [{ id: 'valori', label: 'valori', kind: 'module', children: [{}] }, { id: 'manuali-auto', label: 'manuali auto', kind: 'module' }], { 'manuali-auto': 300 }, T0 + 2000);
  assert.equal(b[0].ring, 0);
  assert.ok(b[1].ring >= 2);
  // Nessun tetto: più informazioni = gusci sempre più esterni.
  assert.ok(memory.ringOf(memory.levelOf({ size: 50000, use: 0, personal: 0.3 })) > memory.ringOf(heavy));
});

test('app del telefono: elenco salvato, nomi storpiati risolti dal modello, phone_task senza open_app doppio', async () => {
  const db = makeDb();
  const d = { ...deps(fakeFetch(() => reply({}))), schedule: () => {} };
  const res = await handleApi(db, ENV, d, new Request('https://x/api/apps', { method: 'POST', body: JSON.stringify({ apps: ['WhatsApp', 'Spotify', 'Spotify', '', 'Maps'] }) }));
  assert.equal((await res.json()).count, 3);
  let seen = '';
  const out = await handleChat(db, ENV, deps(fakeFetch((url, body) => { seen = JSON.stringify(body); return reply({ reply: 'Metto la musica.', actions: [{ type: 'open_app', name: 'Spotify' }, { type: 'phone_task', goal: 'Apri Spotify e avvia la playlist Preferiti' }] }); })), { text: 'metti la mia playlist su spotifai' });
  assert.match(seen, /APP INSTALLATE SUL TELEFONO.*: Maps, Spotify, WhatsApp/);
  assert.deepEqual(out.device, [{ type: 'phone_task', goal: 'Apri Spotify e avvia la playlist Preferiti' }]);
});

test('nodi senza doppioni: nomi simili diventano un nodo solo, i sotto-argomenti vanno sotto il loro argomento', () => {
  const db = makeDb();
  const at = '2026-11-13T18:00';
  for (const topic of ['joy-tyfi', 'Joy Tifi', 'app Joy-TyFi', 'pronuncia joytifi']) memory.touchTopics(db, [{ area: 'intrattenimento', topic, parent: 'musica' }], at);
  memory.touchTopics(db, [{ area: 'intrattenimento', topic: 'instagram' }], at);
  const rows = db.all('SELECT name, label, parent, uses FROM topics ORDER BY name');
  assert.deepEqual(rows.map(r => r.label).sort(), ['instagram', 'joy-tyfi', 'musica'].sort());
  assert.equal(rows.find(r => r.label === 'joy-tyfi').parent, 'musica');
  assert.equal(rows.find(r => r.label === 'joy-tyfi').uses, 4);
  assert.ok(!memory.sameTopic('instagram', 'telegram'));
  assert.ok(!memory.sameTopic('python', 'java'));
  // Doppioni già salvati prima: li riunisce.
  db.run("INSERT INTO topics (module, name, label, last_used) VALUES ('intrattenimento', 'joy-thieve', 'Joy Tyfy', ?)", at);
  assert.equal(memory.tidyTopics(db), 1);
  const g = memory.graph(db).branches.find(b => b.id === 'intrattenimento');
  assert.equal(g.children.find(c => c.label === 'joy-tyfi').parent, 't:intrattenimento/musica');
  assert.match(memory.topicsIndex(db, ['intrattenimento']), /intrattenimento: .*joy-tyfi/);
});

test('nomi di app storpiati dal riconoscimento vocale finiscono nel nodo dell\'app vera', () => {
  const db = makeDb();
  const at = '2026-11-13T19:00';
  db.run("INSERT INTO kv (key, value) VALUES ('apps', ?)", JSON.stringify(['Instagram', 'Joytify', 'WhatsApp']));
  // Doppioni salvati prima che Jarvis conoscesse le app.
  for (const [name, label] of [['joy-tyfi', 'joy-tyfi'], ['joy-tifi', 'Joy Tifi'], ['app-joy-tyfiche', 'app joy-tyfiche'], ['musica', 'musica']]) {
    db.run('INSERT INTO topics (module, name, label, last_used) VALUES (\'intrattenimento\', ?, ?, ?)', name, label, at);
  }
  memory.tidyTopics(db);
  const labels = db.all("SELECT label FROM topics WHERE module = 'intrattenimento'").map(r => r.label).sort();
  assert.deepEqual(labels, ['Joytify', 'musica']);
  // Quelli nuovi entrano già col nome giusto.
  memory.touchTopics(db, [{ area: 'intrattenimento', topic: 'pronuncia joy tify', parent: 'musica' }], at);
  assert.equal(db.all("SELECT label FROM topics WHERE module = 'intrattenimento'").length, 2);
  assert.equal(memory.appLabel(db, 'musica'), 'musica');
  assert.equal(memory.appLabel(db, 'instagram'), 'Instagram');
  // Parole vere che somigliano a un'app restano come sono.
  db.run("UPDATE kv SET value = ? WHERE key = 'apps'", JSON.stringify(['Strava', 'Telegram', 'Calendario', 'Joytify']));
  for (const w of ['strada', 'telegrafo', 'calendario esami']) assert.equal(memory.appLabel(db, w), w);
  assert.equal(memory.appLabel(db, 'app joy thieve'), 'Joytify');
});

test('meteo: con una città nella frase Jarvis riceve i dati veri di Open-Meteo', async () => {
  const db = makeDb();
  const seen = [];
  let system = '';
  const fetchFn = async (url, init) => {
    if (String(url).includes(':batchEmbedContents')) return new Response('{}', { status: 404 }); // niente impronte in questo test
    seen.push(String(url));
    if (String(url).includes('geocoding-api')) return new Response(JSON.stringify({ results: [{ name: 'Klagenfurt', country: 'Austria', latitude: 46.62, longitude: 14.3 }] }));
    if (String(url).includes('api.open-meteo.com')) return new Response(JSON.stringify({
      current: { temperature_2m: 4.2, apparent_temperature: 1.1, weather_code: 61, wind_speed_10m: 9, relative_humidity_2m: 88 },
      daily: { time: ['2026-11-12', '2026-11-13', '2026-11-14'], weather_code: [61, 3, 0], temperature_2m_min: [1, 0, -2], temperature_2m_max: [6, 5, 7], precipitation_probability_max: [80, 20, 0] },
    }));
    system = JSON.parse(init.body).messages[0].content;
    return new Response(JSON.stringify({ choices: [{ message: { content: reply({ reply: 'A Klagenfurt piove, 4 gradi.' }) } }] }));
  };
  const out = await handleChat(db, ENV, deps(fetchFn), { text: 'che tempo fa a Klagenfurt domani?' });
  assert.match(seen[0], /name=Klagenfurt/);
  assert.match(system, /METEO REALE ADESSO A KLAGENFURT, AUSTRIA.*pioggia leggera, 4°C/);
  assert.match(system, /domani: coperto, 0–5°C, pioggia 20%/);
  assert.equal(out.reply, 'A Klagenfurt piove, 4 gradi.');
  // La volta dopo, senza città, usa l'ultima chiesta senza rifare la ricerca.
  seen.length = 0;
  await handleChat(db, ENV, deps(fetchFn), { text: 'e domani piove?' });
  assert.ok(!seen.some(u => u.includes('geocoding-api')));
  assert.match(system, /KLAGENFURT/);
});

test('meteo: senza luogo noto chiede la città, e i messaggi senza meteo non chiamano il servizio', async () => {
  const db = makeDb();
  const calls = [];
  const fetchFn = async (url, init) => { calls.push(String(url)); return new Response(JSON.stringify({ choices: [{ message: { content: reply({}) } }] })); };
  await handleChat(db, ENV, deps(fetchFn), { text: 'ciao come va' });
  assert.ok(calls.every(u => !u.includes('open-meteo')));
  let system = '';
  const f2 = async (url, init) => { system = JSON.parse(init.body).messages[0].content; return new Response(JSON.stringify({ choices: [{ message: { content: reply({}) } }] })); };
  await handleChat(db, ENV, deps(f2), { text: 'che tempo fa?' });
  assert.match(system, /METEO: non so ancora dove/);
});

test('telefono: se promette di farlo senza azione, o apre solo l\'app, parte comunque il compito sul telefono', async () => {
  const db = makeDb();
  let out = await handleChat(db, ENV, deps(fakeFetch(() => reply({ reply: 'Certo signore, mando subito il messaggio a Marco.' }))), { text: 'Jarvis manda un messaggio a Marco su WhatsApp che arrivo' });
  assert.deepEqual(out.device, [{ type: 'phone_task', goal: 'manda un messaggio a Marco su WhatsApp che arrivo' }]);
  out = await handleChat(db, ENV, deps(fakeFetch(() => reply({ reply: 'Apro Joytify.', actions: [{ type: 'open_app', name: 'Joytify' }] }))), { text: 'metti la playlist preferiti su joytify' });
  assert.deepEqual(out.device, [{ type: 'phone_task', goal: 'metti la playlist preferiti su joytify (app: Joytify)' }]);
  // Aprire e basta resta aprire.
  out = await handleChat(db, ENV, deps(fakeFetch(() => reply({ reply: 'Apro Instagram.', actions: [{ type: 'open_app', name: 'Instagram' }] }))), { text: 'apri instagram' });
  assert.deepEqual(out.device, [{ type: 'open_app', name: 'Instagram' }]);
  // Una chiacchiera non diventa un compito.
  out = await handleChat(db, ENV, deps(fakeFetch(() => reply({ reply: 'Faccio del mio meglio, signore.' }))), { text: 'come stai oggi?' });
  assert.deepEqual(out.device, []);
});

test('telefono: una domanda di conferma resta in sospeso e la chat la riprende', async () => {
  const db = makeDb();
  const d = deps(fakeFetch(() => JSON.stringify({ do: 'ask', say: 'Invio "arrivo" a Marco?' })));
  const move = await phone.step(db, ENV, d, { goal: 'Scrivi a Marco su WhatsApp che arrivo', step: 3, history: ['open_app WhatsApp', 'tap 4 Marco', 'type 9 "arrivo"'], screen: { app: 'com.whatsapp', items: [] } });
  assert.equal(move.do, 'ask');
  let system = '';
  const out = await handleChat(db, ENV, deps(fakeFetch((url, body) => { system = body.messages[0].content; return reply({ reply: 'Invio.', actions: [{ type: 'phone_task', goal: 'Scrivi a Marco su WhatsApp che arrivo e invialo: l\'utente ha confermato' }] }); })), { text: 'sì invialo' });
  assert.match(system, /COMPITO SUL TELEFONO IN SOSPESO: obiettivo "Scrivi a Marco su WhatsApp che arrivo".*Invio "arrivo" a Marco\?/s);
  assert.equal(out.device[0].type, 'phone_task');
  // Ripreso: non è più in sospeso.
  await handleChat(db, ENV, deps(fakeFetch((url, body) => { system = body.messages[0].content; return reply({}); })), { text: 'grazie' });
  assert.doesNotMatch(system, /IN SOSPESO/);
});

test('onestà: se dice "ho registrato" senza azione, una seconda richiesta recupera l\'azione vera', async () => {
  const db = makeDb();
  let n = 0, repairAsk = '';
  const out = await handleChat(db, ENV, deps(fakeFetch((url, body) => {
    n++;
    if (n === 1) return reply({ reply: 'Ho registrato la pizza, signore.' });
    repairAsk = body.messages[body.messages.length - 1].content;
    return reply({ reply: 'Ho registrato la pizza: 800 kcal.', actions: [{ type: 'add_meal', meal: 'cena', description: 'pizza margherita', items: [{ name: 'pizza', grams: 300, kcal: 800, protein: 30, carbs: 100, fat: 25 }] }] });
  })), { text: 'ho mangiato una pizza margherita' });
  assert.equal(n, 2);
  assert.match(repairAsk, /CONTROLLO AUTOMATICO/);
  assert.equal(loadDiary(db).meals.length, 1);
  assert.match(out.reply, /^Ho registrato la pizza: 800 kcal\. Oggi sei a 800 kcal/);
});

test('onestà: se nemmeno al secondo tentativo salva, lo ammette invece di far finta', async () => {
  const db = makeDb();
  const out = await handleChat(db, ENV, deps(fakeFetch(() => reply({ reply: 'Ho aggiornato il piano, signore.', actions: [{ type: 'add_meal', meal: 'cena' }] }))), { text: 'ho mangiato una pizza' });
  assert.equal(loadDiary(db).meals.length, 0);
  // Prima di arrendersi riprova da sola con altri modelli; senza grammi chiede solo quelli, dicendo che non ha salvato.
  assert.match(out.reply, /non l'ho ancora segnato/i);
  assert.equal(out.expectReply, true);
  // Una risposta che parla solo dei dati, senza dichiarare azioni, non fa partire controlli.
  let calls = 0;
  const ok = await handleChat(db, ENV, deps(fakeFetch(() => { calls++; return reply({ reply: 'Oggi ha registrato 1200 kcal.' }); })), { text: 'quante calorie ho mangiato oggi?' });
  assert.equal(calls, 1);
  assert.equal(ok.reply, 'Oggi ha registrato 1200 kcal.');
});

test('onestà: azioni riuscite a metà vengono dichiarate, e un JSON tagliato salva comunque le azioni intere', async () => {
  const db = makeDb();
  const out = await handleChat(db, ENV, deps(fakeFetch(() => reply({ reply: 'Ho registrato il peso e corretto il pranzo.', actions: [{ type: 'add_weight', kg: 80 }, { type: 'update_meal', id: 'inesistente', description: 'x' }] }))), { text: 'peso 80 kg e correggi il pranzo' });
  assert.equal(loadDiary(db).weights.length, 1);
  assert.match(out.reply, /Attenzione però: non sono riuscito a modificare il pasto/);
  const cut = parseReply('{"reply": "Ho registrato la colazione.", "expect_reply": false, "card": "", "actions": [{"type": "add_meal", "meal": "colazione", "description": "latte {e} biscotti", "items": [{"name": "latte", "grams": 200, "kcal": 90, "protein": 6, "carbs": 10, "fat": 3}]}, {"type": "add_me');
  assert.equal(cut.truncated, true);
  assert.equal(cut.reply, 'Ho registrato la colazione.');
  assert.equal(cut.actions.length, 1);
  assert.equal(cut.actions[0].items[0].name, 'latte');
});

test('chiamate: "chiama Marcolino" diventa una telefonata vera, anche se il modello la promette soltanto', async () => {
  const db = makeDb();
  let out = await handleChat(db, ENV, deps(fakeFetch(() => reply({ reply: 'Chiamo Marcolino.', actions: [{ type: 'call', name: 'Marcolino' }] }))), { text: 'chiama Marcolino' });
  assert.deepEqual(out.device, [{ type: 'call', name: 'Marcolino' }]);
  out = await handleChat(db, ENV, deps(fakeFetch(() => reply({ reply: 'Certo signore, chiamo subito Marcolino.' }))), { text: 'Jarvis chiama Marcolino per favore' });
  assert.deepEqual(out.device, [{ type: 'call', name: 'Marcolino' }]);
  assert.equal(phone.calleeOf('chiama mamma'), 'mamma');
  assert.equal(phone.calleeOf('telefona a Luca Rossi adesso'), 'Luca Rossi');
  assert.equal(phone.calleeOf('chiama Marco su WhatsApp'), '');
  assert.equal(phone.calleeOf('come si chiama il mio medico'), '');
});

test('internet: le domande su fatti recenti partono con una ricerca Google e le fonti finiscono nel contesto', async () => {
  const db = makeDb();
  let system = '', searched = '';
  const fetchFn = async (url, init) => {
    if (String(url).includes(':generateContent')) {
      searched = JSON.parse(init.body).contents[0].parts[0].text;
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Ieri il Napoli ha vinto 2-1 contro la Roma.' }] }, groundingMetadata: { groundingChunks: [{ web: { uri: 'https://example.com/partita', title: 'Sport' } }] } }] }));
    }
    system = JSON.parse(init.body).messages[0].content;
    return new Response(JSON.stringify({ choices: [{ message: { content: reply({ reply: 'Il Napoli ha vinto 2 a 1.' }) } }] }));
  };
  const out = await handleChat(db, ENV, deps(fetchFn), { text: 'chi ha vinto ieri tra Napoli e Roma?' });
  assert.match(searched, /chi ha vinto ieri tra Napoli e Roma/);
  assert.match(system, /RISULTATI DA INTERNET.*\n.*Napoli ha vinto 2-1[\s\S]*FONTI: Sport \(https:\/\/example.com\/partita\)/);
  assert.equal(out.reply, 'Il Napoli ha vinto 2 a 1.');
});

test('internet: il modello può chiedere una ricerca, che viene fatta e poi risponde di nuovo con i risultati', async () => {
  const db = makeDb();
  let n = 0, second = '';
  const fetchFn = async (url, init) => {
    if (String(url).includes(':batchEmbedContents')) return new Response('{}', { status: 404 }); // niente impronte in questo test
    if (String(url).includes(':generateContent')) return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'La nuova versione è uscita il 3 novembre.' }] } }] }));
    n++;
    if (n === 1) return new Response(JSON.stringify({ choices: [{ message: { content: reply({ reply: 'Controllo.', actions: [{ type: 'web_search', query: 'ultima versione Android' }] }) } }] }));
    second = JSON.parse(init.body).messages[0].content;
    return new Response(JSON.stringify({ choices: [{ message: { content: reply({ reply: 'È uscita il 3 novembre.' }) } }] }));
  };
  const out = await handleChat(db, ENV, deps(fetchFn), { text: 'sai niente del telefono nuovo?' });
  assert.equal(n, 2);
  assert.match(second, /RISULTATI DA INTERNET \(ricerca per "ultima versione Android"/);
  assert.equal(out.reply, 'È uscita il 3 novembre.');
  assert.ok(!out.actions.includes('web_search'));
  // Le calorie "di oggi" non sono una domanda per internet.
  assert.ok(!web.WEB_WORDS.test('quante calorie ho mangiato oggi?'));
});

test('grafiche: "show" arriva all\'app e al telefono solo con dati puliti, e resta nella cronologia', async () => {
  const db = makeDb();
  const out = await handleChat(db, ENV, deps(fakeFetch(() => reply({ reply: 'Ecco le calorie della settimana.', actions: [{ type: 'show', kind: 'bars', title: 'Calorie', unit: 'kcal', items: [{ label: 'Lun', value: 1850 }, { label: 'Mar', value: '2100' }, { label: '', value: 5 }, { label: 'X', value: 'tanto' }], html: '<script>x</script>' }] }))), { text: 'mostrami le calorie della settimana' });
  assert.deepEqual(out.visual, { kind: 'bars', title: 'Calorie', seconds: 12, unit: 'kcal', items: [{ label: 'Lun', value: 1850 }, { label: 'Mar', value: 2100 }] });
  assert.deepEqual(out.device, [{ type: 'visual', data: out.visual }]);
  const hist = db.get("SELECT meta FROM messages WHERE role = 'assistant' ORDER BY id DESC LIMIT 1");
  assert.equal(JSON.parse(hist.meta).visual.kind, 'bars');
  assert.equal(cleanVisual({ kind: 'svg', svg: '<div>no</div>' }), null);
  assert.equal(cleanVisual({ kind: 'image', url: 'http://x' }), null);
  assert.equal(cleanVisual({ kind: 'nope' }), null);
  assert.equal(cleanVisual({ kind: 'svg', svg: '<svg viewBox="0 0 1 1"></svg>', seconds: 999 }).seconds, 60);
});
