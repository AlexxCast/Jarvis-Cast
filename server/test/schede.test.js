import test from 'node:test';
import assert from 'node:assert/strict';
import { makeDb, fakeFetch, deps, T0 } from './helpers.js';
import * as schede from '../src/schede.js';
import { handleChat } from '../src/brain.js';
import { handleApi } from '../src/api.js';

const TZ = 'Europe/Rome';
const DAY_MS = 24 * 3600_000;

test('sequenza ciclica A -> B -> C -> A ricorda il turno anche dopo giorni', () => {
  const db = makeDb();
  schede.saveCard(db, {
    topic: 'Allenamento',
    card: 'Scheda A',
    cyclic: true,
    items: ['Panca piana 4x8 60kg', 'Spinte manubri 3x10 22kg'],
  }, T0, TZ);
  schede.saveCard(db, {
    topic: 'Allenamento',
    card: 'Scheda B',
    cyclic: true,
    items: ['Trazioni 4x8', 'Rematore bilanciere 4x8 55kg'],
  }, T0 + 1000, TZ);
  schede.saveCard(db, {
    topic: 'Allenamento',
    card: 'Scheda C',
    cyclic: true,
    items: ['Squat 4x6 80kg', 'Affondi 3x10 16kg'],
  }, T0 + 2000, TZ);

  // Prima apertura senza specificare la scheda -> apre la A
  let op = schede.openCard(db, { topic: 'Allenamento' }, T0 + 3000);
  assert.equal(op.ok, true);
  assert.equal(op.card.name, 'Scheda A');

  // Completa la A -> passa alla B
  let comp = schede.completeCard(db, {}, T0 + 4000, TZ);
  assert.equal(comp.ok, true);
  assert.equal(comp.nextCard.name, 'Scheda B');

  // Passano 4 giorni: chiede "apri allenamento" -> apre automaticamente la B
  op = schede.openCard(db, { topic: 'Allenamento' }, T0 + 4 * DAY_MS);
  assert.equal(op.ok, true);
  assert.equal(op.card.name, 'Scheda B');

  // Completa B -> C, poi completa C -> torna ad A
  comp = schede.completeCard(db, {}, T0 + 4 * DAY_MS + 1000, TZ);
  assert.equal(comp.nextCard.name, 'Scheda C');
  schede.openCard(db, { topic: 'Allenamento' }, T0 + 7 * DAY_MS);
  comp = schede.completeCard(db, {}, T0 + 7 * DAY_MS + 1000, TZ);
  assert.equal(comp.nextCard.name, 'Scheda A');
});

test('modifica singola voce e conservazione storico carichi al salvataggio', () => {
  const db = makeDb();
  schede.saveCard(db, {
    topic: 'Allenamento',
    card: 'Scheda A',
    items: ['Panca piana 4x8 60kg', 'Croci manubri 3x12 12kg'],
  }, T0, TZ);

  // Registra due sedute su Panca piana
  const l1 = schede.logExercise(db, { exercise: 'Panca piana', weightKg: 60, sets: 4, reps: '8' }, T0, TZ);
  assert.equal(l1.ok, true);
  const l2 = schede.logExercise(db, { exercise: 'Panca piana', weightKg: 62.5, sets: 4, reps: '8' }, T0 + 3 * DAY_MS, TZ);
  assert.equal(l2.ok, true);
  assert.equal(l2.deltaKg, 2.5);

  // Modifica solo "Croci manubri" -> "Pectoral machine"
  const ed = schede.editItem(db, {
    topic: 'Allenamento',
    card: 'Scheda A',
    mode: 'replace',
    old_name: 'Croci manubri',
    new_name: 'Pectoral machine',
    sets: 3,
    reps: '12',
    weightKg: 40,
  }, T0 + 4 * DAY_MS, TZ);
  assert.equal(ed.ok, true);
  assert.equal(ed.item.name, 'Pectoral machine');

  // Risalva la scheda includendo Panca piana: lo storico di Panca piana resta intatto
  schede.saveCard(db, {
    topic: 'Allenamento',
    card: 'Scheda A',
    items: ['Panca piana 4x8', 'Pectoral machine 3x12 40kg', 'Dip 3x10'],
  }, T0 + 5 * DAY_MS, TZ);

  const q = schede.queryLoad(db, { exercise: 'Panca piana' });
  assert.ok(q);
  assert.equal(q.weight, 62.5);
  assert.equal(q.history.length, 2);
});

test('gatekeeper a zero token: apertura scheda, quanto devo caricare, log rapido e completamento', async () => {
  const db = makeDb();
  const ff = fakeFetch(() => { throw new Error('non deve chiamare il modello LLM'); });
  const env = { GEMINI_API_KEY: 'test-key' };

  schede.saveCard(db, {
    topic: 'Allenamento',
    card: 'Scheda A',
    cyclic: true,
    items: ['Panca piana 4x8 60kg', 'Dip 3x10'],
  }, T0, TZ);
  schede.saveCard(db, {
    topic: 'Allenamento',
    card: 'Scheda B',
    cyclic: true,
    items: ['Squat 4x6 80kg'],
  }, T0 + 1000, TZ);
  schede.logExercise(db, { exercise: 'Panca piana', weightKg: 60, sets: 4, reps: '8' }, T0, TZ);
  // Resetta la spunta come a inizio nuova seduta
  schede.completeCard(db, { topic: 'Allenamento', card: 'Scheda A' }, T0 + 2000, TZ);
  schede.setNextCard(db, { topic: 'Allenamento', card: 'Scheda A' });

  // 1. Chiede che scheda tocca oggi -> risponde subito senza chiamare LLM
  const r1 = await handleChat(db, env, deps(ff, { ms: T0 + 3 * DAY_MS }), { text: 'Che scheda tocca oggi?' });
  assert.equal(ff.calls.length, 0);
  assert.match(r1.reply, /Scheda A/);
  assert.match(r1.reply, /Panca piana/);

  // 2. Chiede "quanto devo caricare?" senza dire il nome dell'esercizio -> usa l'esercizio corrente (Panca piana)
  const r2 = await handleChat(db, env, deps(ff, { ms: T0 + 3 * DAY_MS + 1000 }), { text: 'quanto devo caricare?' });
  assert.equal(ff.calls.length, 0);
  assert.match(r2.reply, /Panca piana/);
  assert.match(r2.reply, /60 kg/);

  // 3. Registra il nuovo carico a voce
  const r3 = await handleChat(db, env, deps(ff, { ms: T0 + 3 * DAY_MS + 2000 }), { text: 'ho fatto 62,5 kg 4x8' });
  assert.equal(ff.calls.length, 0);
  assert.match(r3.reply, /62,5 kg/);
  assert.match(r3.reply, /\+2,5 kg/);

  // 4. Completa la scheda -> passa alla Scheda B
  const r4 = await handleChat(db, env, deps(ff, { ms: T0 + 3 * DAY_MS + 3000 }), { text: 'ho completato la scheda' });
  assert.equal(ff.calls.length, 0);
  assert.match(r4.reply, /Scheda B/);
});

test('API /api/schede e /api/export funzionano correttamente', async () => {
  const db = makeDb();
  const ff = fakeFetch(() => '{}');
  const d = deps(ff);

  const postReq = new Request('https://kestra.local/api/schede', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      type: 'scheda_save',
      topic: 'Valigia',
      card: 'Weekend',
      cyclic: false,
      items: ['Caricatore', 'Spazzolino', 'Cuffie'],
      open: true,
    }),
  });
  const resPost = await handleApi(db, {}, d, postReq);
  assert.equal(resPost.status, 200);
  const bodyPost = await resPost.json();
  assert.equal(bodyPost.ok, true);
  assert.equal(bodyPost.schede.topics.length, 1);
  assert.equal(bodyPost.schede.active.cardName, 'Weekend');

  const resExport = await handleApi(db, {}, d, new Request('https://kestra.local/api/export'));
  const exp = await resExport.json();
  assert.ok(exp.schede);
  assert.equal(exp.schede.topics.length, 1);
});
