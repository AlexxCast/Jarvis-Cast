// Telefono 21/12: all'avvio chiedeva "Token non valido" e poi faceva entrare lo stesso.
// Più richieste partono insieme col token vecchio dell'app nativa: la prima passava al token salvato,
// le altre trovavano store.token già cambiato e facevano logout. Si prova la vera funzione api() di web/app.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../../web/app.js', import.meta.url), 'utf8');
const body = src.slice(src.indexOf('async function api('), src.indexOf('\nconst guard'));

function setup() {
  const env = { logouts: 0, synced: [], store: { token: 'VECCHIO' }, saved: 'GIUSTO', native: {}, fail401: 0, calls: 0 };
  const fetch = async (_url, init) => {
    await new Promise(r => setTimeout(r, 5)); // tutte in volo insieme
    env.calls++;
    const ok = init.headers.authorization === 'Bearer GIUSTO' && !(env.fail401 > 0 && env.fail401--);
    return { status: ok ? 200 : 401, ok, json: async () => (ok ? { fine: true } : { error: 'Token non valido' }) };
  };
  const localStorage = { getItem: () => env.saved, setItem: (_k, v) => { env.saved = v; } };
  const make = new Function('store', 'fetch', 'localStorage', 'logout', 'syncNativeToken', 'setOffline', 'cacheGet', 'cacheSet', 'navigator', 'AbortController', 'nativeJson',
    `${body}\nreturn api;`);
  env.api = make(env.store, fetch, localStorage, () => { env.logouts++; env.store.token = ''; }, (t) => env.synced.push(t), () => {}, () => null, () => {}, { onLine: true }, AbortController, () => env.native);
  return env;
}

test('tre richieste insieme col token vecchio: nessun login, tutte riescono col token salvato', async () => {
  const env = setup();
  const out = await Promise.all([env.api('GET', '/state'), env.api('GET', '/history'), env.api('GET', '/graph')]);
  assert.deepEqual(out.map(o => o.fine), [true, true, true]);
  assert.equal(env.logouts, 0);
  assert.equal(env.store.token, 'GIUSTO');
  assert.ok(env.synced.includes('GIUSTO'));
});

test('token salvato sbagliato anche lui: si torna al login', async () => {
  const env = setup();
  env.saved = 'ALTRO';
  await assert.rejects(env.api('GET', '/state'), /Token non valido/);
  assert.equal(env.logouts, 1);
});

// Telefono 24/12: "mi chiede il token anche se c'è già". Pagina e app con token vecchi diversi: ora si provano tutti.
test("token giusto solo come ultimo dell'app: nessun login, e pagina e app si riallineano", async () => {
  const env = setup();
  env.saved = 'ALTRO';
  env.native = { token: 'VECCHIO', lastToken: 'GIUSTO' };
  const out = await env.api('GET', '/state');
  assert.equal(out.fine, true);
  assert.equal(env.logouts, 0);
  assert.equal(env.saved, 'GIUSTO');
  assert.ok(env.synced.includes('GIUSTO'));
});

test('un 401 isolato col token giusto non fa comparire il login', async () => {
  const env = setup();
  env.store.token = 'GIUSTO';
  env.fail401 = 1;
  const out = await env.api('GET', '/state');
  assert.equal(out.fine, true);
  assert.equal(env.logouts, 0);
});

test('token giusto nell\'app ma vecchio nella pagina: alla prima risposta buona si salva anche nella pagina', async () => {
  const env = setup();
  env.store.token = 'GIUSTO';
  env.saved = 'VECCHIO';
  await env.api('GET', '/state');
  assert.equal(env.saved, 'GIUSTO');
});
