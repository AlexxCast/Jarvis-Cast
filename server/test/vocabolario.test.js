// Vocabolario imparato da solo (Alessio, 25/11): "Abre croma", "Apricromo" → "apri chrome", su PC e telefono.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeDb, fakeFetch, deps, reply, T0 } from './helpers.js';
import { handleApi } from '../src/api.js';
import * as voc from '../src/vocabolario.js';

const ENV = { GEMINI_API_KEY: 'k' };
const post = (path, b) => new Request(`https://kestra.local${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });

test('impara solo da parole che si somigliano', () => {
  assert.deepEqual(voc.learnPairs('Abre croma.', 'apri chrome'), [{ wrong: 'abre', right: 'apri' }, { wrong: 'croma', right: 'chrome' }]);
  assert.deepEqual(voc.learnPairs('Apricromo.', 'apri chrome'), [{ wrong: 'apricromo', right: 'apri chrome' }]);
  assert.deepEqual(voc.learnPairs('apri spotify', 'apri chrome'), []); // un altro comando, non un errore
  assert.deepEqual(voc.learnPairs('apri la cartella', 'apri le cartella'), []); // parole comuni mai toccate
  assert.deepEqual(voc.learnPairs('che ore sono', 'che ore sono'), []);
});

test('corregge le frasi con le parole intere', () => {
  const v = { abre: { to: 'apri' }, croma: { to: 'chrome' }, apricromo: { to: 'apri chrome' } };
  assert.equal(voc.fixText('Abre croma.', v), 'apri chrome.');
  assert.equal(voc.fixText('Kestra, apricromo!', v), 'Kestra, apri chrome!');
  assert.equal(voc.fixText('un colore cromatico', v), 'un colore cromatico');
});

test('il PC manda le coppie, il telefono le scarica', async () => {
  const db = makeDb();
  const d = deps(fakeFetch(() => reply({})), { ms: T0 });
  let res = await handleApi(db, ENV, d, post('/api/vocab/learn', { wrong: 'Abre croma', right: 'apri chrome' }));
  assert.equal((await res.json()).learned.length, 2);
  res = await handleApi(db, ENV, d, new Request('https://kestra.local/api/vocab'));
  assert.equal((await res.json()).vocab.croma.to, 'chrome');
  await handleApi(db, ENV, d, post('/api/vocab/forget', { wrong: 'croma' }));
  assert.equal(voc.getVocab(db).croma, undefined);
});

test('telefono: comando a voce che non fa niente, poi quello giusto → impara e la volta dopo capisce', async () => {
  const db = makeDb();
  const clock = { ms: T0 };
  const seen = [];
  const f = fakeFetch((url, body) => {
    const last = body.messages?.[body.messages.length - 1]?.content || '';
    seen.push(String(typeof last === 'string' ? last : JSON.stringify(last)));
    return reply({ reply: 'Non ho capito, Capo.' });
  });
  const d = deps(f, clock);
  const phone = { source: 'voice', deviceId: 'android', deviceKind: 'phone' };
  await handleApi(db, ENV, d, post('/api/chat', { text: 'abre uotsap', ...phone }));
  assert.equal(db.get("SELECT value FROM kv WHERE key='vocabMiss'") !== undefined, true);
  clock.ms += 8000;
  voc.noteOutcome(db, 'apri whatsapp', true, clock.ms);  // la seconda volta il telefono ha aperto l'app
  assert.equal(voc.getVocab(db).abre.to, 'apri');
  assert.equal(voc.getVocab(db).uotsap.to, 'whatsapp');
  await handleApi(db, ENV, d, post('/api/chat', { text: 'abre uotsap', ...phone }));
  assert.ok(seen.some(s => /apri whatsapp/i.test(s)), 'la frase arriva già corretta');
});

test('troppo tempo tra i due comandi: niente', () => {
  const db = makeDb();
  voc.noteOutcome(db, 'abre croma', false, T0);
  assert.deepEqual(voc.noteOutcome(db, 'apri chrome', true, T0 + 60_000), []);
  assert.deepEqual(voc.getVocab(db), {});
});

test('insegnare a mano: "quando dico cloud intendo Claude" (anche dal telefono)', async () => {
  assert.deepEqual(voc.parseTeach('Kestra, quando dico cloud intendo Claude'), { wrong: 'cloud', right: 'claude' });
  assert.deepEqual(voc.parseTeach('impara che breve vuol dire Brave'), { wrong: 'breve', right: 'brave' });
  assert.equal(voc.parseTeach('ricorda che Marco è mio cugino'), null);
  assert.equal(voc.parseTeach('impara che Marco è mio cugino'), null);
  assert.equal(voc.parseTeach('cosa vuol dire resilienza'), null);
  assert.equal(voc.parseTeach('la vita vuol dire amore'), null); // solo le forme esplicite
  const db = makeDb();
  const d = deps(fakeFetch(() => { throw new Error('nessun modello'); }), { ms: T0 });
  const res = await handleApi(db, ENV, d, post('/api/chat', { text: 'quando dico cloud intendo Claude', source: 'voice', deviceId: 'android' }));
  const out = await res.json();
  assert.match(out.reply, /claude/);
  assert.equal(voc.getVocab(db).cloud.to, 'claude');
});
