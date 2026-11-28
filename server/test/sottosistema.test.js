// Kestra sotto-sistema: agente del PC (stesse regole del telefono) e correzioni alla navigazione del telefono.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeDb, fakeFetch, deps } from './helpers.js';
import * as pcAgent from '../src/pc_agent.js';
import * as phone from '../src/phone.js';
import * as devices from '../src/devices.js';
import { handleChat } from '../src/brain.js';
import { searchYoutubeVideo } from '../src/web.js';

const ENV = { GEMINI_API_KEY: 'k' };
const move = (o) => JSON.stringify(o);
const screen = {
  app: 'chrome', title: 'Nuova scheda - Google Chrome',
  items: [{ n: 1, kind: 'campo', text: 'Barra degli indirizzi' }, { n: 2, kind: 'pulsante', text: 'Ricarica' }, { n: 3, kind: 'campo', text: 'Password', password: true }],
  windows: ['Nuova scheda - Google Chrome', 'Documento1 - Word'],
};

test('pc.step: una mossa valida passa, quella su un elemento inventato si ferma', async () => {
  const db = makeDb();
  const ok = await pcAgent.step(db, ENV, deps(fakeFetch(() => move({ do: 'click', n: 2, say: 'Ricarico' }))), { goal: 'ricarica la pagina', screen, history: [] });
  assert.equal(ok.do, 'click');
  assert.equal(ok.n, 2);
  const bad = await pcAgent.step(db, ENV, deps(fakeFetch(() => move({ do: 'click', n: 42 }))), { goal: 'ricarica la pagina', screen, history: [] });
  assert.equal(bad.do, 'ask');
});

test('pc.step: mai scrivere in un campo password, mai tasti pericolosi', async () => {
  const db = makeDb();
  const pw = await pcAgent.step(db, ENV, deps(fakeFetch(() => move({ do: 'type', n: 3, text: 'segreto' }))), { goal: 'accedi', screen, history: [] });
  assert.equal(pw.do, 'ask');
  assert.match(pw.say, /password/i);
  const k = await pcAgent.step(db, ENV, deps(fakeFetch(() => move({ do: 'key', text: 'alt+f4' }))), { goal: 'chiudi', screen, history: ['click 2 Ricarica'] });
  assert.equal(k.do, 'ask');
  const ok = await pcAgent.step(db, ENV, deps(fakeFetch(() => move({ do: 'key', text: 'Ctrl + L' }))), { goal: 'vai su un sito', screen, history: ['click 2 Ricarica'] });
  assert.equal(ok.do, 'key');
  assert.equal(ok.text, 'ctrl+l');
});

test('pc.step: si ferma da sola su errori ripetuti, troppi passi, e non riapre un programma già aperto', async () => {
  const db = makeDb();
  let calls = 0;
  const f = fakeFetch(() => { calls++; return move({ do: 'open_app', text: 'word' }); });
  const rep = await pcAgent.step(db, ENV, deps(f), { goal: 'scrivi', screen, history: ['click 2 → ERRORE: x', 'click 1 → ERRORE: y'] });
  assert.equal(rep.do, 'ask');
  const many = await pcAgent.step(db, ENV, deps(f), { goal: 'scrivi', screen, step: pcAgent.MAX_STEPS, history: [] });
  assert.equal(many.do, 'ask');
  assert.equal(calls, 0, 'nessuna chiamata al modello quando si ferma da sola');
  const again = await pcAgent.step(db, ENV, deps(f), { goal: 'scrivi in word', screen, history: ['open_app word', 'click 1 Barra'] });
  assert.equal(again.do, 'focus', 'una seconda open_app diventa focus sulla finestra già aperta');
});

test('pc.step: un indirizzo senza https viene completato, uno non valido no', () => {
  assert.equal(pcAgent.parseMove(move({ do: 'open_url', text: 'github.com/AlexxCast' })).text, 'https://github.com/AlexxCast');
  assert.equal(pcAgent.parseMove(move({ do: 'open_url', text: 'apri il sito' })).do, 'ask');
});

test('chat "sul PC scrivi..." diventa un compito per l\'agente del PC', async () => {
  const db = makeDb();
  devices.heartbeat(db, { id: 'desktop', name: 'PC', kind: 'desktop' });
  const f = fakeFetch(() => JSON.stringify({ reply: 'Ci penso io sul PC, Capo.', expect_reply: false, card: '', actions: [] }));
  await handleChat(db, ENV, deps(f), { text: 'Kestra sul PC scrivi in Word una lista della spesa' });
  const hist = devices.listCommandHistory(db);
  assert.ok(hist.some(h => h.kind === 'task' && /lista della spesa/.test(h.target)), JSON.stringify(hist));
});

test('phone.step: se l\'app non si è ancora aperta aspetta, poi lo dice; due "back" di fila sono permessi', async () => {
  const db = makeDb();
  let calls = 0;
  const f = fakeFetch(() => { calls++; return move({ do: 'back' }); });
  const kestraScreen = { app: 'com.jarvisfit.app', items: [{ n: 1, kind: 'testo', text: 'Kestra' }] };
  const w = await phone.step(db, ENV, deps(f), { goal: 'manda un messaggio su WhatsApp', step: 1, history: ['open_app "WhatsApp"'], screen: kestraScreen });
  assert.equal(w.do, 'wait');
  const a = await phone.step(db, ENV, deps(f), { goal: 'manda un messaggio su WhatsApp', step: 2, history: ['open_app "WhatsApp"', 'wait'], screen: kestraScreen });
  assert.equal(a.do, 'ask');
  assert.match(a.say, /non si è aperta/);
  const b = await phone.step(db, ENV, deps(f), {
    goal: 'torna alla lista chat', step: 3, history: ['open_app "WhatsApp"', 'back', 'back'],
    screen: { app: 'com.whatsapp', items: [{ n: 1, kind: 'pulsante', text: 'Chat' }] },
  });
  assert.notEqual(b.say, 'La schermata non risponde come previsto, Capo: mi fermo qui.');
  assert.equal(calls, 1);
});

test('video: dall\'Europa si mandano i cookie di scelta fatta; senza risultati niente player finto', async () => {
  let sentCookie = '';
  const v = await searchYoutubeVideo(async (url, init) => { if (/youtube\.com\/results/.test(String(url))) sentCookie = init.headers.cookie; return new Response('<html>consent</html>', { status: 200 }); }, 'stacchi sumo');
  assert.match(sentCookie, /SOCS=/);
  assert.equal(v.videoId, null);
  assert.equal(v.embedUrl, '');
  assert.equal(v.notFound, true);
});

const ytPage = '<html>{"videoRenderer":{"videoId":"abc123XYZ01","title":{"runs":[{"text":"Thunderbolts Trailer"}]}}}</html>';

test('video (chat reali 23/11): "video di thunderbolts" senza verbo si apre nel player di Kestra, zero crediti', async () => {
  const db = makeDb();
  let llm = 0;
  const f = async (url) => { if (/youtube\.com\/results/.test(String(url))) return new Response(ytPage); if (/youtubei|duckduckgo/.test(String(url))) return new Response('{}'); llm++; return new Response('{}'); };
  const out = await handleChat(db, ENV, deps(f), { text: 'video di thunderbolts', clientId: 'tel', deviceKind: 'phone' });
  assert.equal(llm, 0);
  assert.equal(out.video?.videoId, 'abc123XYZ01');
  assert.equal(out.device.length, 0);
});

test('video: se il modello prova ad aprire YouTube sul telefono, si apre invece il player di Kestra', async () => {
  const db = makeDb();
  const f = async (url, init) => {
    if (/youtube\.com\/results/.test(String(url))) return new Response(ytPage);
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ reply: 'Apro YouTube e cerco il trailer, Capo.', expect_reply: false, card: '', actions: [{ type: 'phone_task', goal: 'Apri YouTube, cerca "Avengers Doomsday trailer" e avvia il primo risultato' }] }) } }] }));
  };
  const out = await handleChat(db, ENV, deps(f), { text: 'doomsday', clientId: 'tel', deviceKind: 'phone' });
  assert.equal(out.video?.videoId, 'abc123XYZ01');
  assert.ok(!out.device.some(d => d.type === 'phone_task'));
  assert.match(out.reply, /player di Kestra/);
});

test('risposta in forma di dizionario Python: si leggono la frase e le azioni, non le parentesi', async () => {
  const { parseReply } = await import('../src/context.js');
  const r = parseReply("{'reply': 'Registrate le trazioni, Capo.', 'expect_reply': True, 'card': '', 'actions': [{'type': 'add_activity', 'name': 'Trazioni', 'kcal_burned': 60, 'note': None}]}");
  assert.equal(r.parsed, true);
  assert.equal(r.reply, 'Registrate le trazioni, Capo.');
  assert.equal(r.actions[0].type, 'add_activity');
  const ap = parseReply(`{'reply': "Fatto, l'ho segnato.", 'actions': []}`);
  assert.equal(ap.reply, "Fatto, l'ho segnato.");
});

test('totali del giorno: le cifre inventate dal modello vengono sostituite da quelle del diario', async () => {
  const { realTotalsReply } = await import('../src/brain.js');
  const out = realTotalsReply('Registrata la cena, Capo. Ora hai consumato 2202 kcal, ti restano 9999 calorie.', { eaten: 1452, remaining: 402, burned: 300 });
  assert.equal(out, 'Registrata la cena, Capo. Oggi sei a 1452 kcal, te ne restano 402.');
  assert.equal(realTotalsReply('Registrato, Capo.', { eaten: 1, remaining: 2 }), 'Registrato, Capo.');
  assert.match(realTotalsReply('Fatto. In totale oggi 2500 kcal.', { eaten: 2100, remaining: -150 }), /150 sopra il tuo obiettivo/);
  const db = makeDb();
  const f = fakeFetch(() => JSON.stringify({ reply: 'Segnata la colazione, Capo. Ti restano 5000 calorie.', expect_reply: false, card: '', actions: [{ type: 'add_meal', meal: 'colazione', items: [{ name: 'yogurt', grams: 200, kcal: 120, protein: 20, carbs: 8, fat: 0 }] }] }));
  const r = await handleChat(db, ENV, deps(f), { text: 'ho mangiato 200 g di yogurt greco' });
  assert.doesNotMatch(r.reply, /5000/);
  assert.match(r.reply, /Oggi sei a \d+ kcal/);
});

test('domanda dell\'agente del PC: "sì procedi" fa ripartire il compito confermato, "no" lo chiude', async () => {
  const db = makeDb();
  const cmd = devices.enqueueCommand(db, 'desktop', { kind: 'task', target: 'manda la mail a Marco su Outlook' });
  devices.reportResult(db, { id: cmd.id, ok: true, end: 'ask', say: 'Invio la mail a Marco. Procedo?' });
  assert.ok(devices.pendingPcQuestion(db));
  let llm = 0;
  const out = await handleChat(db, ENV, deps(fakeFetch(() => { llm++; return '{}'; })), { text: 'sì procedi' });
  assert.equal(llm, 0);
  assert.match(out.reply, /Procedo sul PC/);
  const again = devices.listCommandHistory(db).find(h => h.kind === 'task' && h.args === 'confirmed');
  assert.ok(again, 'il compito riparte con la conferma');
  assert.equal(devices.pendingPcQuestion(db), null);
});

test('domanda dell\'agente del PC: "no" la chiude senza ripartire', async () => {
  const db = makeDb();
  const cmd = devices.enqueueCommand(db, 'desktop', { kind: 'task', target: 'paga la bolletta' });
  devices.reportResult(db, { id: cmd.id, ok: true, end: 'ask', say: 'Pago 40 euro. Procedo?' });
  const out = await handleChat(db, ENV, deps(fakeFetch(() => '{}')), { text: 'no lascia stare' });
  assert.match(out.reply, /mi fermo/);
  assert.ok(!devices.listCommandHistory(db).some(h => h.args === 'confirmed'));
});

// --- HUD del PC ---
import * as hudMod from '../src/hud.js';
import { handleApi } from '../src/api.js';

test('HUD del PC: "metti musica dubstep" dal PC parte nel lettore dell\'HUD, senza modelli né telefono', async () => {
  const db = makeDb();
  let llm = 0;
  const f = async (url) => { if (/youtube\.com\/results/.test(String(url))) return new Response(ytPage); if (/youtubei|duckduckgo/.test(String(url))) return new Response('{}'); llm++; return new Response('{}'); };
  const out = await handleChat(db, ENV, deps(f), { text: 'Kestra metti un po di musica dubstep', clientId: 'desktop-voice', deviceKind: 'pc' });
  assert.equal(llm, 0);
  assert.equal(out.video?.background, true);
  assert.equal(out.device.length, 0);
  assert.match(out.reply, /sottofondo sul PC/);
  assert.equal(hudMod.musicQuery('metti un po di musica dubstep'), 'musica dubstep');
});

test('HUD del PC: con l\'HUD acceso "metti musica sul PC" dal telefono va nel lettore dell\'HUD, non in Chrome', async () => {
  const db = makeDb();
  const d = deps(fakeFetch(() => '{}'));
  hudMod.feed(db, 'pc', 0, d.now());
  assert.ok(hudMod.online(db, 'pc', d.now()));
  await handleChat(db, ENV, d, { text: 'metti musica rock sul pc', clientId: 'tel', deviceKind: 'phone' });
  const ev = hudMod.feed(db, 'pc', 0, d.now()).events;
  assert.ok(ev.some(e => e.type === 'music'), JSON.stringify(ev));
  assert.ok(!devices.listCommandHistory(db).some(h => h.kind === 'play_youtube'));
});

test('HUD del PC: una risposta chiesta dal PC diventa una finestrella con testo, grafico e fonti', async () => {
  const c = hudMod.cardFromChat('quanto costa il bitcoin', { reply: 'Oggi il bitcoin vale circa 90.000 dollari, in calo del 2% rispetto a ieri secondo le quotazioni.', visual: { kind: 'line', items: [{ label: 'lun', value: 1 }] }, sources: [{ title: 'CoinDesk', url: 'https://coindesk.com' }] });
  assert.equal(c.type, 'card');
  assert.equal(c.sources.length, 1);
  assert.equal(hudMod.cardFromChat('ok', { reply: 'Fatto, Capo.' }).type, 'say');
});

test('HUD del PC: /api/chat dal programma del PC manda la finestrella all\'HUD, /api/hud/feed la restituisce', async () => {
  const db = makeDb();
  const env = { ...ENV, JARVIS_TOKEN: 't' };
  const d = deps(fakeFetch(() => JSON.stringify({ reply: 'Roma ha circa 2,7 milioni di abitanti, Milano 1,4 milioni: Roma è quasi il doppio.', expect_reply: false, card: '', actions: [{ type: 'show', kind: 'bars', title: 'Abitanti', items: [{ label: 'Roma', value: 2.7 }, { label: 'Milano', value: 1.4 }] }] })));
  const req = (path, method = 'GET', body) => new Request('https://x' + path, { method, headers: { authorization: 'Bearer t', 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  await (await handleApi(db, env, d, req('/api/chat', 'POST', { text: 'confronta abitanti di Roma e Milano', deviceKind: 'pc', clientId: 'desktop-voice' }))).json();
  const feed = await (await handleApi(db, env, d, req('/api/hud/feed?device=pc&after=0'))).json();
  const card = feed.events.find(e => e.type === 'card');
  assert.ok(card, JSON.stringify(feed));
  assert.equal(card.visual?.kind, 'bars');
});
