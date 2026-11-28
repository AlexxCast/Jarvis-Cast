// Diagnosi del 28/11/2026 (schermate di AI Studio): i Flash gratis hanno 5 richieste al minuto e 20 al giorno.
// Kestra credeva 10 e 250 e prendeva un 429 dopo l'altro; la quota del giorno finita va aspettata fino all'azzeramento.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as router from '../src/router.js';
import { DEFAULT_MODELS } from '../src/models.js';
import { makeDb, T0 } from './helpers.js';

const ENV = { GEMINI_API_KEY: 'g', CEREBRAS_API_KEY: 'c', GROQ_API_KEY: 'q' };

test('i Flash hanno i limiti veri e dopo 16 richieste nel giorno il router passa ad altri', async () => {
  const flash = DEFAULT_MODELS.find(m => m.model === 'gemini-3.8-flash');
  assert.equal(flash.rpm, 5);
  assert.equal(flash.rpd, 20);
  const db = makeDb();
  const used = [];
  const f = async () => new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }));
  for (let i = 0; i < 20; i++) {
    const r = await router.chat(db, ENV, { tier: 'fast', fetchFn: f, now: () => T0 + i * 10 * 60_000, tz: 'Europe/Rome', build: () => [{ role: 'user', content: 'ciao' }] });
    used.push(r.key);
  }
  const suFlash = used.filter(k => k === 'gemini:gemini-3.8-flash').length;
  assert.ok(suFlash <= 16, `Flash usato ${suFlash} volte`);
  assert.ok(used.slice(-3).every(k => k !== 'gemini:gemini-3.8-flash'));
});

test('quota del giorno finita: il modello resta fermo fino all\'azzeramento di Google, non pochi minuti', async () => {
  const db = makeDb();
  let n = 0;
  const f = async (url, init) => {
    const b = JSON.parse(init.body);
    if (b.model === 'gemini-3.8-flash') { n++; return new Response(JSON.stringify({ error: { message: 'Quota exceeded for metric: generate_content_free_tier_requests, limit: 20, GenerateRequestsPerDayPerProjectPerModel-FreeTier' } }), { status: 429 }); }
    return new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }));
  };
  const run = (ms) => router.chat(db, ENV, { tier: 'fast', fetchFn: f, now: () => ms, tz: 'Europe/Rome', build: () => [{ role: 'user', content: 'ciao' }] });
  await run(T0);
  await run(T0 + 60 * 60_000);
  await run(T0 + 5 * 3600_000);
  assert.equal(n, 1, 'dopo il 429 del giorno non lo si riprova nelle ore dopo');
  const st = router.status(db, ENV, T0).find(m => m.key === 'gemini:gemini-3.8-flash');
  assert.ok(st.blockedForSec > 6 * 3600, `fermo per ${st.blockedForSec}s`);
  assert.equal(router.untilDailyReset(Date.UTC(2026, 10, 28, 7, 0)), 65 * 60_000);
});

test('modelli morti fuori dal catalogo e Groq (TPM piccolo) non è la prima scelta', () => {
  const keys = DEFAULT_MODELS.map(m => `${m.provider}:${m.model}`);
  for (const k of ['groq:meta-models/muse-spark-open', 'sambanova:Meta-Llama-3.3-70B-Instruct', 'deepseek:deepseek-chat', 'gemini:gemini-3.1-pro-preview', 'mistral:mistral-large-latest']) {
    assert.ok(!keys.includes(k), k);
  }
  const db = makeDb();
  const smart = router.rank(db, ENV, { tier: 'smart', ms: T0 });
  assert.ok(!smart[0].key.startsWith('groq:'), smart[0].key);
});

test('elenco personalizzato salvato prima: limiti veri del catalogo e modelli ritirati tolti', async () => {
  const { kvSet } = await import('../src/db.js');
  const db = makeDb();
  kvSet(db, 'models', [
    { provider: 'gemini', model: 'gemini-3.8-flash', tiers: ['fast'], rpm: 10, rpd: 250, prio: 1 },
    { provider: 'sambanova', model: 'Meta-Llama-3.3-70B-Instruct', tiers: ['fast'], prio: 2 },
    { provider: 'groq', model: 'mio/modello', tiers: ['fast'], rpm: 9, prio: 3 },
  ]);
  const list = router.loadModels(db);
  const flash = list.find(m => m.model === 'gemini-3.8-flash');
  assert.equal(flash.rpd, 20);
  assert.equal(flash.prio, 1, 'le scelte del Capo (ordine, livelli) restano');
  assert.ok(!list.some(m => m.provider === 'sambanova'));
  assert.equal(list.find(m => m.model === 'mio/modello').rpm, 9);
});
