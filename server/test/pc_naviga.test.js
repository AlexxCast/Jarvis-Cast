// Navigazione sul PC (Alessio, 23/11: "la navigazione sul PC non funziona bene"):
// clic guardando lo screenshot, compiti dentro la pagina all'agente vero, esito del compito in chat e nell'HUD.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeDb, fakeFetch, deps } from './helpers.js';
import * as pcAgent from '../src/pc_agent.js';
import * as devices from '../src/devices.js';
import * as hud from '../src/hud.js';
import { handleChat } from '../src/brain.js';
import { handleApi } from '../src/api.js';

const ENV = { GEMINI_API_KEY: 'k' };
const move = (o) => JSON.stringify(o);
const screen = { app: 'chrome', title: 'YouTube - Google Chrome', items: [{ n: 1, kind: 'campo', text: 'Barra degli indirizzi' }], windows: ['YouTube - Google Chrome'] };

test('pc.step: con lo screenshot il modello vede l\'immagine e può cliccare un punto', async () => {
  const db = makeDb();
  const f = fakeFetch(() => move({ do: 'click_xy', x: 312.4, y: 455, say: 'Apro il primo video' }));
  const out = await pcAgent.step(db, ENV, deps(f), { goal: 'apri il primo video', screen: { ...screen, image: 'A'.repeat(500) }, history: [] });
  assert.deepEqual({ do: out.do, x: out.x, y: out.y }, { do: 'click_xy', x: 312, y: 455 });
  const user = f.calls[0].body.messages[1].content;
  assert.ok(Array.isArray(user), 'messaggio con testo + immagine');
  assert.match(user[0].text, /SCREENSHOT: allegato/);
  assert.match(user[1].image_url.url, /^data:image\/jpeg;base64,AAAA/);
});

test('pc.step: senza screenshot niente clic alla cieca su un punto, si chiede di guardare', async () => {
  const db = makeDb();
  const out = await pcAgent.step(db, ENV, deps(fakeFetch(() => move({ do: 'click_xy', x: 10, y: 10 }))), { goal: 'apri il primo video', screen, history: [] });
  assert.equal(out.do, 'look');
  const bad = pcAgent.parseMove(move({ do: 'click_xy', x: 2000, y: 5 }));
  assert.equal(bad.do, 'look');
  // Due look di fila con lo screenshot già davanti: si ferma e chiede.
  const twice = await pcAgent.step(db, ENV, deps(fakeFetch(() => move({ do: 'look' }))), { goal: 'x', screen: { ...screen, image: 'A'.repeat(500) }, history: ['look'] });
  assert.equal(twice.do, 'ask');
});

test('le regole del PC insegnano le ricerche dirette e a dire cosa ha trovato', () => {
  const s = pcAgent.systemFor(false);
  assert.match(s, /youtube\.com\/results\?search_query/);
  assert.match(s, /in say metti le informazioni trovate/);
  assert.match(s, /click_xy/);
});

test('"clicca sul primo video sul PC": con l\'agente lo fa lui guardando la finestra, senza Ctrl+F alla cieca', async () => {
  const db = makeDb();
  devices.heartbeat(db, { id: 'desktop', name: 'PC', kind: 'desktop', agent: true });
  let llm = 0;
  const out = await handleChat(db, ENV, deps(fakeFetch(() => { llm++; return move({ reply: 'ok', actions: [] }); })), { text: 'clicca sul primo video sul pc' });
  const cmd = devices.listCommandHistory(db)[0];
  assert.equal(cmd.kind, 'task');
  assert.match(cmd.target, /Nella finestra già aperta sul PC: clicca sul primo video/);
  assert.equal(llm, 0);
  assert.ok(out.actions.includes('pc_action'));
});

test('"apri il secondo risultato sul pc" non diventa più "apri l\'app il secondo risultato"', async () => {
  const db = makeDb();
  devices.heartbeat(db, { id: 'desktop', name: 'PC', kind: 'desktop', agent: true });
  await handleChat(db, ENV, deps(fakeFetch(() => move({ reply: 'ok', actions: [] }))), { text: 'apri il secondo risultato sul pc' });
  const cmd = devices.listCommandHistory(db)[0];
  assert.equal(cmd.kind, 'task');
});

test('senza agente sul PC resta la vecchia ricerca nella pagina', async () => {
  const db = makeDb();
  devices.heartbeat(db, { id: 'desktop', name: 'PC', kind: 'desktop' });
  await handleChat(db, ENV, deps(fakeFetch(() => move({ reply: 'ok', actions: [] }))), { text: 'clicca su Iscriviti sul pc' });
  assert.equal(devices.listCommandHistory(db)[0].kind, 'find_on_page');
});

test('compito del PC finito: quello che ha trovato arriva in chat e nell\'HUD', async () => {
  const db = makeDb();
  const env = { ...ENV, JARVIS_TOKEN: 't' };
  const d = deps(fakeFetch(() => move({ reply: 'ok' })));
  devices.heartbeat(db, { id: 'desktop', name: 'PC', kind: 'desktop', agent: true });
  hud.feed(db, 'pc', 0, d.now()); // HUD acceso
  const cmd = devices.enqueueCommand(db, 'desktop', { kind: 'task', target: 'leggimi lo schermo' }, d.now());
  const req = (path, body) => new Request('https://x' + path, { method: 'POST', headers: { authorization: 'Bearer t', 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const said = 'Sullo schermo c\'è la mail di Marco: chiede se domani alle 10 va bene per la riunione del progetto.';
  const r = await (await handleApi(db, env, d, req('/api/devices/result', { id: cmd.id, ok: true, end: 'done', say: said }))).json();
  assert.equal(r.ok, true);
  const last = db.get("SELECT text, meta FROM messages WHERE role = 'assistant' ORDER BY id DESC LIMIT 1");
  assert.equal(last.text, said);
  const ev = hud.feed(db, 'pc', 0, d.now()).events.at(-1);
  assert.equal(ev.type, 'card');
  assert.match(ev.text, /mail di Marco/);
});
