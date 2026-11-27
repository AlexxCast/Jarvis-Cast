// Regola di Alessio (26/11/2026): quando il suo server locale è acceso risponde SOLO quello.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as router from '../src/router.js';
import * as local from '../src/local_llm.js';
import { kvSet } from '../src/db.js';
import { makeDb, T0 } from './helpers.js';

const MODELS = [
  { provider: 'gemini', model: 'a-flash', tiers: ['fast', 'smart', 'vision'], ctx: 100000, rpm: 10, free: true, prio: 10 },
  { provider: 'groq', model: 'b-llama', tiers: ['fast', 'smart'], ctx: 100000, rpm: 30, free: true, prio: 20 },
];
const BRAIN = 'https://brain.example.com';
const ENV = { GEMINI_API_KEY: 'g', GROQ_API_KEY: 'q', LOCAL_BRAIN_URL: BRAIN, JARVIS_TOKEN: 'tok' };
const build = () => [{ role: 'system', content: 'sys' }, { role: 'user', content: 'ciao' }];
const ok = (body) => ({ ok: true, status: 200, headers: new Map(), text: async () => JSON.stringify(body), json: async () => body });
const fail = (status) => ({ ok: false, status, headers: new Map(), text: async () => '{"error":{"message":"no"}}', json: async () => ({}) });
const cloudReply = ok({ choices: [{ message: { content: 'dal cloud' } }], usage: { total_tokens: 5 } });

function fetcher({ health = { ok: true, mode: 'vision', llm_ready: true, model_id: 'Qwen/Qwen2.5-VL-7B-Instruct' }, chat = null, down = false } = {}) {
  const calls = [];
  const f = async (url, opts = {}) => {
    calls.push({ url, body: opts.body ? JSON.parse(opts.body) : null, headers: opts.headers || {} });
    if (url.startsWith(BRAIN)) {
      if (down) throw new Error('fetch failed');
      if (url.endsWith('/health')) return ok(health);
      if (url.endsWith('/v1/chat/completions')) return chat || ok({ choices: [{ message: { content: 'dalla RTX 5070' } }], usage: { total_tokens: 9 } });
    }
    return cloudReply;
  };
  f.calls = calls;
  return f;
}
const setup = () => { local.resetLocalCache(); const db = makeDb(); kvSet(db, 'models', MODELS); return db; };
const run = (db, fetchFn, over = {}) => router.chat(db, over.env || ENV, { tier: 'fast', build, fetchFn, now: () => over.ms ?? T0, tz: 'Europe/Rome', ...over });

test('server locale acceso: risponde solo il modello locale, nessuna chiamata ai cloud', async () => {
  const db = setup();
  const f = fetcher();
  for (const tier of ['fast', 'smart']) {
    const res = await run(db, f, { tier, needsActions: true });
    assert.equal(res.text, 'dalla RTX 5070');
    assert.equal(res.local, true);
    assert.match(res.key, /^local\//);
  }
  assert.equal(f.calls.filter(c => !c.url.startsWith(BRAIN)).length, 0, 'nessun modello cloud chiamato');
  const chat = f.calls.find(c => c.url === `${BRAIN}/v1/chat/completions`);
  assert.equal(chat.headers.authorization, 'Bearer tok');
  assert.deepEqual(chat.body.messages, build());
  // Il controllo di salute vale 30 secondi: una sola chiamata a /health per due richieste.
  assert.equal(f.calls.filter(c => c.url.endsWith('/health')).length, 1);
});

test('anche i compiti in background e le foto vanno al locale quando ha la visione', async () => {
  const db = setup();
  const f = fetcher();
  assert.equal((await run(db, f, { tier: 'smart', best: true })).text, 'dalla RTX 5070');
  assert.equal((await run(db, f, { needsVision: true })).text, 'dalla RTX 5070');
  assert.equal(f.calls.filter(c => !c.url.startsWith(BRAIN)).length, 0);
});

test('server locale spento: ripiega sui cloud e non lo riprova a ogni messaggio', async () => {
  const db = setup();
  const f = fetcher({ down: true });
  const a = await run(db, f);
  assert.equal(a.text, 'dal cloud');
  assert.equal(a.key, 'gemini:a-flash');
  await run(db, f, { ms: T0 + 5_000 });
  assert.equal(f.calls.filter(c => c.url.startsWith(BRAIN)).length, 1, 'health ricontrollato solo dopo 20 s');
  await run(db, f, { ms: T0 + 25_000 });
  assert.equal(f.calls.filter(c => c.url.startsWith(BRAIN)).length, 2);
});

test('acceso ma in modalità mock (nessun modello): usa i cloud', async () => {
  const db = setup();
  const f = fetcher({ health: { ok: true, mode: 'mock', llm_ready: false } });
  assert.equal((await run(db, f)).text, 'dal cloud');
  assert.match(local.localStatus(ENV, T0).lastError, /mock/);
});

test('il locale fallisce una risposta: cloud per un minuto, poi torna al locale', async () => {
  const db = setup();
  const f = fetcher({ chat: fail(500) });
  assert.equal((await run(db, f)).text, 'dal cloud');
  assert.equal((await run(db, f, { ms: T0 + 30_000 })).text, 'dal cloud');
  assert.equal(f.calls.filter(c => c.url.endsWith('/v1/chat/completions')).length, 1);
  const g = fetcher();
  assert.equal((await run(db, g, { ms: T0 + 61_000 })).text, 'dalla RTX 5070');
});

test('il PC rifiuta il token (401): niente giri a vuoto per 10 minuti, motivo chiaro', async () => {
  const db = setup();
  const f = fetcher({ chat: fail(401) });
  assert.equal((await run(db, f)).text, 'dal cloud');
  assert.equal((await run(db, f, { ms: T0 + 5 * 60_000 })).text, 'dal cloud');
  assert.equal(f.calls.filter(c => c.url.endsWith('/v1/chat/completions')).length, 1);
  assert.match(local.localStatus(ENV, T0 + 1000).lastError, /token/);
  const g = fetcher();
  assert.equal((await run(db, g, { ms: T0 + 11 * 60_000 })).text, 'dalla RTX 5070');
});

test('foto con un modello locale senza visione: quella foto ai cloud, il resto resta locale', async () => {
  const db = setup();
  const f = fetcher({ health: { ok: true, mode: 'gpu', llm_ready: true } });
  assert.equal((await run(db, f, { needsVision: true })).text, 'dal cloud');
  assert.equal((await run(db, f)).text, 'dalla RTX 5070');
});

test('LOCAL_LLM_URL (Ollama/LM Studio via tunnel) ha la precedenza e usa /models come controllo', async () => {
  const db = setup();
  const env = { GEMINI_API_KEY: 'g', LOCAL_LLM_URL: 'https://ollama.example.com/v1', LOCAL_LLM_MODEL: 'qwen2.5:14b', LOCAL_LLM_TOKEN: 'x' };
  const calls = [];
  const f = async (url, opts = {}) => {
    calls.push(url);
    if (url.endsWith('/models')) return ok({ data: [{ id: 'qwen2.5:14b' }] });
    if (url === 'https://ollama.example.com/v1/chat/completions') {
      assert.equal(JSON.parse(opts.body).model, 'qwen2.5:14b');
      assert.equal(opts.headers.authorization, 'Bearer x');
      return ok({ choices: [{ message: { content: 'da ollama' } }] });
    }
    return cloudReply;
  };
  const res = await run(db, f, { env });
  assert.equal(res.text, 'da ollama');
  assert.equal(res.key, 'local/qwen2.5:14b');
});

test('indirizzi di casa non raggiungibili dal Worker e LOCAL_ONLY=0 spengono la regola', () => {
  assert.equal(local.localEnabled({ LOCAL_LLM_URL: 'http://192.168.1.20:11434/v1' }), false);
  assert.equal(local.localEnabled({ LOCAL_BRAIN_URL: 'http://127.0.0.1:47850' }), false);
  assert.equal(local.localEnabled({ LOCAL_BRAIN_URL: BRAIN }), true);
  assert.equal(local.localEnabled({ LOCAL_BRAIN_URL: BRAIN, LOCAL_ONLY: '0' }), false);
  assert.equal(local.localBase({ LOCAL_BRAIN_URL: BRAIN + '/' }), BRAIN + '/v1');
});

test('il PC comunica il nuovo indirizzo del tunnel e da lì risponde solo il locale', async () => {
  const { handleApi } = await import('../src/api.js');
  const db = setup();
  const TUN = 'https://grape-river-tall-moon.trycloudflare.com';
  const calls = [];
  const f = async (url, opts = {}) => {
    calls.push(url);
    if (url === `${TUN}/health`) return ok({ ok: true, mode: 'vision', llm_ready: true });
    if (url === `${TUN}/v1/chat/completions`) return ok({ choices: [{ message: { content: 'dal tunnel nuovo' } }] });
    return cloudReply;
  };
  const env = { GEMINI_API_KEY: 'g', JARVIS_TOKEN: 'tok', LOCAL_BRAIN_URL: 'https://vecchio.trycloudflare.com' };
  const d = { now: () => T0, tz: 'Europe/Rome', fetchFn: f };
  const call = (method, b) => handleApi(db, env, d, new Request('https://x/api/local-brain', { method, headers: { 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined }));
  assert.equal((await call('POST', { url: 'http://192.168.1.5:47850' })).status, 400);
  const res = await (await call('POST', { url: TUN })).json();
  assert.equal(res.ok, true);
  assert.equal(res.up, true);
  // L'indirizzo registrato vince sul secret vecchio.
  const eff = local.withLocalUrl(db, env, T0);
  assert.equal(eff.LOCAL_BRAIN_URL, TUN);
  const r = await router.chat(db, eff, { tier: 'fast', build, fetchFn: f, now: () => T0, tz: 'Europe/Rome' });
  assert.equal(r.text, 'dal tunnel nuovo');
  assert.ok(!calls.some(u => u.includes('vecchio')));
  // Dopo 30 giorni senza conferme l'indirizzo non vale più.
  assert.equal(local.withLocalUrl(db, env, T0 + 31 * 86400_000).LOCAL_BRAIN_URL, env.LOCAL_BRAIN_URL);
});

test('cervello di supporto (cloudOnly): anche col server locale acceso rispondono solo i cloud', async () => {
  const db = setup();
  const f = fetcher();
  const res = await run(db, f, { tier: 'smart', cloudOnly: true });
  assert.equal(res.text, 'dal cloud');
  assert.ok(!res.local);
  assert.ok(!f.calls.some(c => c.url.startsWith(BRAIN)), 'nessuna chiamata al server locale');
});
