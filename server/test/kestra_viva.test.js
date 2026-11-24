import test from 'node:test';
import assert from 'node:assert/strict';
import { handleChat, shouldLoadDiet, isAmbiguousFragment } from '../src/brain.js';
import * as devices from '../src/devices.js';
import { handleApi } from '../src/api.js';
import { makeDb, fakeFetch, deps, reply, T0 } from './helpers.js';

const ENV = { GROQ_API_KEY: 'test-key' };

test('shouldLoadDiet: non carica dieta su "corpo fisico" per Kestra anche con modulo dieta sticky', () => {
  const recent = 'Ho mangiato 150g di pollo e riso a pranzo. Oggi sei a 1100 kcal.';
  assert.equal(
    shouldLoadDiet('se io ti costruirò un corpo fisico', recent, { stickyDieta: true }),
    false,
  );
  assert.equal(
    shouldLoadDiet('voglio costruire un robot con esp32 e microfono', recent, { stickyDieta: true }),
    false,
  );
});

test('shouldLoadDiet: continua a caricare dieta sui follow-up brevi o espliciti', () => {
  const recent = 'Ho mangiato 150g di pollo e riso a pranzo.';
  assert.equal(shouldLoadDiet('e quanto mi rimane?', recent, { stickyDieta: true }), true);
  assert.equal(shouldLoadDiet('aggiungi anche una mela', recent, { stickyDieta: true }), true);
  assert.equal(shouldLoadDiet('ho mangiato 200g di yogurt greco', '', { stickyDieta: false }), true);
  assert.equal(shouldLoadDiet('che faccio oggi in palestra?', '', { stickyDieta: false }), true);
});

test('isAmbiguousFragment: riconosce frammenti vocali di 1-2 parole senza verbo d\'azione', () => {
  assert.equal(isAmbiguousFragment('fisico'), true);
  assert.equal(isAmbiguousFragment('Kestra fisico'), true);
  assert.equal(isAmbiguousFragment('corpo fisico'), true);
  assert.equal(isAmbiguousFragment('iniziamo'), false);
  assert.equal(isAmbiguousFragment('apri WhatsApp'), false);
  assert.equal(isAmbiguousFragment('fallo'), false);
  assert.equal(isAmbiguousFragment('ok'), false);
  assert.equal(isAmbiguousFragment('se io ti costruirò un corpo fisico'), false);
});

test('handleChat: un frammento ambiguo ("fisico") non avvia MAI start_job', async () => {
  const db = makeDb();
  const fetchFn = fakeFetch(() =>
    reply({
      reply: 'Inizio la lezione B2 di fisico, Capo.',
      actions: [{ type: 'start_job', title: 'Lezione B2 fisico', goal: 'Prepara una lezione di fisico' }],
    }),
  );
  const d = deps(fetchFn, { ms: T0 });
  const res = await handleChat(db, ENV, d, { text: 'fisico', source: 'voice' });
  assert.equal(d.jobs.length, 0, 'non deve partire alcun job su un frammento di 1 parola');
  assert.equal(res.actions.includes('start_job'), false);
  const sys = fetchFn.calls[0].body.messages[0].content;
  assert.match(sys, /FRAMMENTO BREVE O AMBIGUO/i);
});

test('handleChat: "se io ti costruirò un corpo fisico" dopo un pasto non inietta Dispensa e Diario nel prompt', async () => {
  const db = makeDb();
  const fetchFn = fakeFetch((_url, _body, n) => {
    if (n === 1) {
      return reply({
        reply: 'Registrato il pranzo, Capo.',
        actions: [{ type: 'add_meal', date: '2026-11-12', meal: 'pranzo', description: 'Pollo', items: [{ name: 'pollo', grams: 150, kcal: 240, protein: 45, carbs: 0, fat: 5 }] }],
      });
    }
    return reply({ reply: 'Un corpo fisico tutto mio? Dimmi subito che sensori vuoi mettermi, Capo!', expect_reply: true });
  });
  const d = deps(fetchFn, { ms: T0 });
  await handleChat(db, ENV, d, { text: 'ho mangiato 150g di pollo a pranzo' });
  const r2 = await handleChat(db, ENV, d, { text: 'se io ti costruirò un corpo fisico' });
  assert.match(r2.reply, /corpo fisico/i);
  const sys2 = fetchFn.calls[1].body.messages[0].content;
  assert.equal(sys2.includes('REGOLE DIETA E ALLENAMENTO'), false);
  assert.equal(sys2.includes('DIARIO ULTIMI 3 GIORNI'), false);
  assert.equal(sys2.includes('DISPENSA'), false);
});

test('devices: arbiter microfoni multi-dispositivo (Pin > Bot > PC > Telefono) e API /api/voice/*', async () => {
  const db = makeDb();
  let now = T0;
  // 1. Telefono chiede il microfono → concesso (nessun PC in uso)
  const c1 = devices.claimVoice(db, { deviceId: 'android-1', kind: 'android', rms: 0.4 }, now);
  assert.equal(c1.granted, true);
  assert.equal(c1.winner, 'android-1');

  // 2. Il PC sente lo stesso "Kestra" un attimo dopo (Whisper è più lento): il telefono sta già rispondendo → il PC tace
  const c2 = devices.claimVoice(db, { deviceId: 'pc-casa', kind: 'desktop', rms: 0.3 }, now + 1500);
  assert.equal(c2.granted, false);
  assert.equal(c2.winner, 'android-1');
  assert.equal(c2.reason, 'busy');

  // 3. Il telefono rinnova (frase successiva della stessa conversazione) → resta suo
  assert.equal(devices.claimVoice(db, { deviceId: 'android-1', kind: 'android' }, now + 2000).reason, 'renewed');

  // 4. Rilascio a fine conversazione → canale libero; il rilascio di un altro dispositivo non lo toglie
  assert.equal(devices.releaseVoice(db, 'pc-casa', now + 2100).released, false);
  assert.equal(devices.releaseVoice(db, 'android-1', now + 2200).released, true);
  assert.equal(devices.voiceStatus(db, now + 2300).active, false);

  // 5. Il Capo sta usando il PC (tasto premuto 20 s fa, ascolto acceso): il telefono cede, il PC risponde
  devices.heartbeat(db, { id: 'pc-casa', kind: 'desktop', listening: true, metrics: { idle: 20 } }, now + 3000);
  const c5 = devices.claimVoice(db, { deviceId: 'android-1', kind: 'android' }, now + 3100);
  assert.equal(c5.granted, false);
  assert.equal(c5.reason, 'pc_in_uso');
  assert.equal(devices.claimVoice(db, { deviceId: 'pc-casa', kind: 'desktop' }, now + 4000).granted, true);
  devices.releaseVoice(db, 'pc-casa', now + 5000);

  // 6. La finestra di Kestra Desktop (senza "listening") non spegne l'ascolto segnato dal demone;
  //    dopo 3 minuti senza tastiera/mouse il PC non conta più come "in uso"
  devices.heartbeat(db, { id: 'pc-casa', kind: 'desktop', poll: false, metrics: { idle: 0 } }, now + 6000);
  assert.equal(devices.voiceStatus(db, now + 6100).pcPresent, true);
  devices.heartbeat(db, { id: 'pc-casa', kind: 'desktop', listening: true, metrics: { idle: 400 } }, now + 7000);
  assert.equal(devices.claimVoice(db, { deviceId: 'android-1', kind: 'android' }, now + 7100).granted, true);
  devices.releaseVoice(db, 'android-1', now + 7200);
  // PC con il microfono spento: il telefono non cede mai
  devices.heartbeat(db, { id: 'pc-casa', kind: 'desktop', listening: false, metrics: { idle: 0 } }, now + 8000);
  assert.equal(devices.claimVoice(db, { deviceId: 'android-1', kind: 'android' }, now + 8100).granted, true);
  devices.releaseVoice(db, 'android-1', now + 8200);
  now += 10_000;

  // 7. Verifica endpoint HTTP /api/voice/claim, /status, /release
  const clock = { ms: now };
  const d = deps(fakeFetch(() => reply({})), clock);
  const req = (path, method = 'GET', bodyObj = null) => new Request(`https://kestra.local${path}`, {
    method,
    headers: bodyObj ? { 'content-type': 'application/json' } : {},
    body: bodyObj ? JSON.stringify(bodyObj) : undefined,
  });
  const resClaim = await (await handleApi(db, ENV, d, req('/api/voice/claim', 'POST', { deviceId: 'kestra-bot-1', kind: 'bot', rms: 0.6 }))).json();
  assert.equal(resClaim.granted, true);
  const resStatus = await (await handleApi(db, ENV, d, req('/api/voice/status'))).json();
  assert.equal(resStatus.active, true);
  assert.equal(resStatus.winner, 'kestra-bot-1');
  const resRel = await (await handleApi(db, ENV, d, req('/api/voice/release', 'POST', { deviceId: 'kestra-bot-1' }))).json();
  assert.equal(resRel.released, true);
});

test('devices.heartbeat riconosce i nuovi dispositivi hardware bot e pin', () => {
  const db = makeDb();
  devices.heartbeat(db, { id: 'kestra-bot-1', kind: 'bot', platform: 'ESP32' }, T0);
  devices.heartbeat(db, { id: 'kestra-pin-1', kind: 'pin', platform: 'ESP32-S3' }, T0);
  const list = devices.listDevices(db, T0);
  assert.equal(list.some(d => d.id === 'kestra-bot-1' && d.kind === 'bot' && d.name === 'Kestra Bot'), true);
  assert.equal(list.some(d => d.id === 'kestra-pin-1' && d.kind === 'pin' && d.name === 'Kestra Pin'), true);
});

// ---- verifica 24/11 (modifiche fatte fuori da Claude): risposte brevi a una domanda di Kestra non sono frammenti
test('isAmbiguousFragment: conferme e risposte brevi non sono frammenti ("sì", "certo", "va bene", "il primo" dopo una domanda)', () => {
  for (const t of ['sì', 'Sì.', 'certo', 'va bene', 'procedi', 'perfetto', "d'accordo", 'Kestra sì']) assert.equal(isAmbiguousFragment(t), false, t);
  assert.equal(isAmbiguousFragment('il primo'), true);
  assert.equal(isAmbiguousFragment('il primo', { afterQuestion: true }), false);
  assert.equal(isAmbiguousFragment('domani', { afterQuestion: true }), false);
});

test('handleChat: "il primo" in risposta a una domanda di Kestra avvia il compito proposto', async () => {
  const db = makeDb();
  const fetchFn = fakeFetch((_url, _body, n) => n === 1
    ? reply({ reply: 'Preferisci il piano A o il piano B, Capo?', expect_reply: true, actions: [] })
    : reply({ reply: 'Preparo il piano A, ti avviso a lavoro finito.', actions: [{ type: 'start_job', title: 'Piano A', goal: 'Prepara il piano A settimanale' }] }));
  const d = deps(fetchFn, { ms: T0 });
  await handleChat(db, ENV, d, { text: 'mi prepari un piano di studio per la settimana?' });
  await handleChat(db, ENV, d, { text: 'il primo', source: 'voice' });
  assert.equal(d.jobs.length, 1);
});

test('handleChat: frammento ambiguo con start_job → domanda di chiarimento, nessuna promessa', async () => {
  const db = makeDb();
  const fetchFn = fakeFetch(() => reply({ reply: 'Ci lavoro subito, Capo.', actions: [{ type: 'start_job', title: 'x', goal: 'fai x' }] }));
  const d = deps(fetchFn, { ms: T0 });
  const res = await handleChat(db, ENV, d, { text: 'fisico', source: 'voice' });
  assert.equal(d.jobs.length, 0);
  assert.match(res.reply, /ho sentito solo/);
});

test('shouldLoadDiet: serie ed esercizi restano allenamento anche con il modulo dieta acceso', () => {
  const recent = 'Ho mangiato 150g di pollo e riso a pranzo.';
  assert.equal(shouldLoadDiet('quante serie mi mancano?', recent, { stickyDieta: true }), true);
  assert.equal(shouldLoadDiet('metti anche 3 serie di panca piana con 60 chili e poi segna tutto', recent, { stickyDieta: true }), true);
  assert.equal(shouldLoadDiet('stasera guardiamo una serie tv al pc, che ne dici?', recent, { stickyDieta: true }), false);
});

test('temperature: 0.65 solo per la chat dal vivo, 0.4 per gli altri usi', async () => {
  const db = makeDb();
  const fetchFn = fakeFetch(() => reply({ reply: 'Ciao Capo!', actions: [] }));
  await handleChat(db, ENV, deps(fetchFn, { ms: T0 }), { text: 'ciao Kestra, come va oggi?' });
  assert.equal(fetchFn.calls[0].body.temperature, 0.65);
  const { chat } = await import('../src/router.js');
  const f2 = fakeFetch(() => reply({ reply: 'ok' }));
  await chat(makeDb(), ENV, { tier: 'smart', maxTokens: 800, fetchFn: f2, now: () => T0, build: () => [{ role: 'user', content: 'x' }] });
  assert.equal(f2.calls[0].body.temperature, 0.4);
});

test('/api/chat a voce rinnova il microfono di chi lo tiene e copre il minuto minimo di ascolto', async () => {
  const db = makeDb();
  const clock = { ms: T0 };
  const d = deps(fakeFetch(() => reply({ reply: 'Fatto, Capo.' })), clock);
  assert.equal(devices.claimVoice(db, { deviceId: 'android', kind: 'android' }, T0).granted, true);
  // Resta bloccato per almeno 60 secondi di ascolto continuo prima di scadere da solo.
  assert.equal(devices.voiceStatus(db, T0 + 55_000).winner, 'android');
  assert.equal(devices.voiceStatus(db, T0 + 66_000).active, false);
  // Rinnovo tramite /api/chat a voce
  assert.equal(devices.claimVoice(db, { deviceId: 'android', kind: 'android' }, T0).granted, true);
  clock.ms = T0 + 30_000;
  await handleApi(db, ENV, d, new Request('https://kestra.local/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'che ore sono', source: 'voice', deviceId: 'android' }) }));
  assert.equal(devices.voiceStatus(db, T0 + 85_000).winner, 'android');
});
