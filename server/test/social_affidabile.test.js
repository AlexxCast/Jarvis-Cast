// Pubblicazione social affidabile: ricetta fissa per TikTok/Instagram, ritentativi, esito onesto,
// conferma dalle statistiche delle API ufficiali, statistiche ogni giorno e compiti ripetuti.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as social from '../src/social.js';
import * as phone from '../src/phone.js';
import * as routines from '../src/routines.js';
import { recipeMove, captionIn } from '../src/social_recipe.js';
import { kvGet } from '../src/db.js';
import { makeDb } from './helpers.js';

const at = (iso) => Date.parse(iso);
const inbox = (db) => db.all('SELECT kind, text FROM inbox ORDER BY id').map(x => x.text);
const CAP = 'Vi presento Aegis d\'Acciaio: il primo eroe di Monomythos 🎨 #monomythos';
const post = (id, iso, piattaforme) => ({ id, data: iso, prova: false, video: `https://example.test/${id}.mp4`, didascalia_instagram: CAP, piattaforme });
function fakeGithub(files) {
  const writes = [];
  const fn = async (url, init = {}) => {
    const u = String(url);
    const raw = /raw\.githubusercontent\.com\/AlexxCast\/Monomytos\/hub-dati\/([\w.]+)/.exec(u);
    if (raw) return files[raw[1]] === undefined ? new Response('', { status: 404 }) : new Response(JSON.stringify(files[raw[1]]));
    const api = /api\.github\.com\/repos\/AlexxCast\/Monomytos\/contents\/([^?]+)/.exec(u);
    if (api) {
      if ((init.method || 'GET') === 'PUT') { writes.push({ path: api[1], body: JSON.parse(init.body) }); return new Response('{}', { status: 201 }); }
      return new Response('{"message":"Not Found"}', { status: 404 });
    }
    return new Response('', { status: 500 });
  };
  fn.writes = writes;
  return fn;
}
const depsAt = (fetchFn, clock) => ({ now: () => clock.ms, tz: 'Europe/Rome', fetchFn });
const scr = (...items) => ({ app: 'com.zhiliaoapp.musically', items: items.map((x, i) => ({ n: i + 1, kind: x[0], text: x[1] })) });

test('ricetta TikTok: Avanti → incolla la descrizione → Pubblica → fatto, senza modello', () => {
  const editor = scr(['pulsante', 'Suoni'], ['pulsante', 'Testo'], ['pulsante', 'Avanti']);
  assert.deepEqual(recipeMove({ platform: 'tiktok', screen: editor, history: [], expect: CAP }), { do: 'tap', n: 3, say: 'Avanti.' });
  const post1 = scr(['campo', 'Aggiungi una descrizione...'], ['pulsante', 'Bozze'], ['pulsante', 'Pubblica']);
  const h = ['tap 3 Avanti'];
  assert.equal(recipeMove({ platform: 'tiktok', screen: post1, history: h, expect: CAP }).do, 'paste');
  const pasted = scr(['campo', CAP + ' [cursore qui]'], ['pulsante', 'Bozze'], ['pulsante', 'Pubblica']);
  assert.deepEqual(recipeMove({ platform: 'tiktok', screen: pasted, history: [...h, 'paste 1 Aggiungi una descrizione'], expect: CAP }), { do: 'tap', n: 3, say: 'Pubblico su TikTok.' });
  const feed = scr(['testo', 'Pubblicazione in corso 34%'], ['pulsante', 'Per te']);
  const end = recipeMove({ platform: 'tiktok', screen: feed, history: [...h, 'paste 1 x', 'tap 3 Pubblica'], expect: CAP });
  assert.equal(end.do, 'done');
  assert.equal(end.verified, 'schermo');
});

test('ricetta: mai Pubblica senza la descrizione giusta; Instagram sceglie Reel; schermo strano → decide il modello', () => {
  // Pubblica c'è ma non c'è nessun campo: la ricetta non pubblica alla cieca.
  assert.equal(recipeMove({ platform: 'tiktok', screen: scr(['pulsante', 'Pubblica'], ['testo', 'Chi può vederlo']), history: [], expect: CAP }), null);
  // Incollato due volte e il testo non c'è: decide il modello.
  const stuck = scr(['campo', 'Aggiungi una descrizione'], ['pulsante', 'Pubblica']);
  assert.equal(recipeMove({ platform: 'tiktok', screen: stuck, history: ['paste 1 a', 'paste 1 a'], expect: CAP }), null);
  const share = { app: 'com.instagram.android', items: [{ n: 1, kind: 'pulsante', text: 'Storia' }, { n: 2, kind: 'pulsante', text: 'Reel' }, { n: 3, kind: 'pulsante', text: 'Post' }] };
  assert.deepEqual(recipeMove({ platform: 'instagram', screen: share, history: [], expect: CAP }), { do: 'tap', n: 2, say: 'Scelgo Reel.' });
  const igCaption = { app: 'com.instagram.android', items: [{ n: 1, kind: 'campo', text: 'Scrivi una didascalia...' }, { n: 2, kind: 'pulsante', text: 'Condividi' }] };
  assert.equal(recipeMove({ platform: 'instagram', screen: igCaption, history: ['tap 2 Reel', 'tap 5 Avanti'], expect: CAP }).do, 'paste');
  assert.equal(recipeMove({ platform: 'tiktok', screen: scr(['campo', 'Password'], ['pulsante', 'Accedi']), history: [], expect: CAP }), null, 'accesso: niente ricetta');
  assert.equal(recipeMove({ platform: 'tiktok', screen: scr(['pulsante', 'Ho capito'], ['testo', 'Novità: modelli']), history: [], expect: CAP }).say, 'Chiudo il suggerimento.');
  assert.ok(captionIn({ text: CAP.replace('🎨', '') }, CAP), 'emoji tolte dall\'app: il testo è lo stesso');
});

test('telefono: con la ricetta la mossa non chiama il modello; "Avanti" ripetuto non ferma il compito', async () => {
  const db = makeDb();
  let calls = 0;
  const deps = { now: () => at('2026-11-26T18:30:00+01:00'), tz: 'Europe/Rome', fetchFn: async () => { calls++; return new Response('{}', { status: 500 }); } };
  const screen = scr(['pulsante', 'Suoni'], ['pulsante', 'Avanti']);
  const m = await phone.step(db, {}, deps, { goal: 'Pubblica su TikTok', step: 2, recipe: 'tiktok', expect: CAP, confirmed: true, history: ['tap 1 Avanti', 'tap 1 Avanti'], screen });
  assert.equal(m.do, 'tap');
  assert.equal(calls, 0);
});

test('telefono: JSON del modello rotto o modello giù → si rilegge lo schermo invece di arrendersi', async () => {
  const db = makeDb();
  const deps = { now: () => at('2026-11-26T18:30:00+01:00'), tz: 'Europe/Rome', fetchFn: async () => new Response('{}', { status: 500 }) };
  const screen = scr(['pulsante', 'Qualcosa'], ['testo', 'Altro']);
  const m = await phone.step(db, { GROQ_API_KEY: 'x' }, deps, { goal: 'Pubblica su TikTok', step: 1, history: ['tap 1 Qualcosa'], screen });
  assert.equal(m.do, 'wait');
  const m2 = await phone.step(db, { GROQ_API_KEY: 'x' }, deps, { goal: 'Pubblica su TikTok', step: 3, history: ['tap 1 Qualcosa', 'wait', 'wait'], screen });
  assert.equal(m2.do, 'ask', 'dopo due attese si dice onestamente che non si riesce');
  assert.equal(phone.readMove('{"do":"tap","n":2'), null);
});

test('Monomythos: fallito → riprova dopo 20 minuti (3 tentativi), poi lo dice chiaro; telefono bloccato non conta', async () => {
  const db = makeDb();
  const clock = { ms: at('2026-11-26T17:30:00+01:00') };
  const p = post('tt_votate', '2026-11-26T17:24:00+01:00', { tiktok: { esito: 'ok', stato: 'SEND_TO_USER_INBOX' } });
  const d = depsAt(fakeGithub({ 'pubblicazioni.json': [p], 'decisioni.json': {} }), clock);
  social.saveSettings(db, { auto: true, statsDaily: false });
  await social.check(db, {}, d, { force: true });
  const key = social.keyOf(p);
  assert.equal(inbox(db).length, 1);
  await social.done(db, {}, d, { key, platform: 'tiktok', ok: false, note: 'telefono bloccato', deferred: true });
  clock.ms += 21 * 60_000;
  await social.check(db, {}, d, { force: true });
  assert.match(inbox(db).at(-1), /Riprovo a pubblicare «votate» su TikTok\.$/, 'rimandato: nessun tentativo consumato');
  for (let i = 1; i <= 3; i++) {
    await social.done(db, {}, d, { key, platform: 'tiktok', ok: false, note: 'non trovo Pubblica' });
    clock.ms += 10 * 60_000;
    await social.check(db, {}, d, { force: true });
    clock.ms += 11 * 60_000;
    await social.check(db, {}, d, { force: true });
  }
  const texts = inbox(db);
  assert.ok(texts.some(t => /tentativo 2 di 3/.test(t)) && texts.some(t => /tentativo 3 di 3/.test(t)));
  assert.ok(!texts.some(t => /tentativo 4/.test(t)), 'mai più di 3 tentativi');
  assert.match(texts.at(-1), /Non sono riuscita a pubblicare «votate» su TikTok dopo 3 tentativi \(ultimo motivo: non trovo Pubblica\)/);
  assert.equal(social.status(db, {}).pending[0].tries, 3);
});

test('Monomythos: dopo la pubblicazione il video si cerca nelle statistiche ufficiali: confermato o avviso onesto', async () => {
  const db = makeDb();
  const clock = { ms: at('2026-11-26T17:40:00+01:00') };
  const p = post('pg_aegis', '2026-11-26T17:25:00+01:00', { tiktok: { esito: 'ok', stato: 'SEND_TO_USER_INBOX' } });
  const p2 = post('ig_statua', '2026-11-26T17:26:00+01:00', { instagram: { esito: 'saltata' } });
  p2.didascalia_instagram = 'La statua che guarda Ataca';
  const files = { 'pubblicazioni.json': [p, p2], 'decisioni.json': {}, 'statistiche.json': { aggiornato: '2026-11-26T16:00:00Z', piattaforme: { tiktok: { stato: 'ok', video: [] }, instagram: { stato: 'ok', video: [] } } } };
  const d = depsAt(fakeGithub(files), clock);
  social.saveSettings(db, { statsDaily: false });
  await social.check(db, {}, d, { force: true });
  await social.done(db, {}, d, { key: social.keyOf(p), platform: 'tiktok', ok: true, verified: 'schermo' });
  await social.done(db, {}, d, { key: social.keyOf(p2), platform: 'instagram', ok: true });
  clock.ms = at('2026-11-27T00:30:00+01:00');
  files['statistiche.json'] = { aggiornato: '2026-11-26T23:15:00Z', piattaforme: {
    tiktok: { stato: 'ok', video: [{ titolo: "Vi presento Aegis d'Acciaio: il primo eroe di Monomythos #monomythos", data: '2026-11-26T16:50:00Z', link: 'https://tiktok.test/v/1' }] },
    instagram: { stato: 'ok', video: [] },
  } };
  await social.check(db, {}, d, { force: true });
  const st = kvGet(db, 'socialState');
  assert.equal(st.verified[social.keyOf(p) + '|tiktok'], 'https://tiktok.test/v/1');
  assert.match(inbox(db).at(-1), /avevo pubblicato «statua» su Instagram, ma non lo trovo/);
});

test('Monomythos: un post che esce dalla finestra senza essere pubblicato si dice, non sparisce in silenzio', async () => {
  const db = makeDb();
  const clock = { ms: at('2026-11-26T17:30:00+01:00') };
  const p = post('tt_votate', '2026-11-26T17:24:00+01:00', { tiktok: { esito: 'ok', stato: 'SEND_TO_USER_INBOX' } });
  const d = depsAt(fakeGithub({ 'pubblicazioni.json': [p], 'decisioni.json': {} }), clock);
  social.saveSettings(db, { statsDaily: false });
  await social.check(db, {}, d, { force: true });
  clock.ms = at('2026-11-27T00:00:00+01:00');
  await social.check(db, {}, d, { force: true });
  assert.match(inbox(db).at(-1), /«votate» per TikTok non è stato pubblicato da me/);
});

test('statistiche di Instagram ogni giorno all\'ora scelta: una richiesta, ritenta, si ferma dopo il caricamento', async () => {
  const db = makeDb();
  const clock = { ms: at('2026-11-26T21:00:00+01:00') };
  const d = depsAt(fakeGithub({ 'pubblicazioni.json': [], 'decisioni.json': {} }), clock);
  social.saveSettings(db, { statsAt: '21:30' });
  assert.equal(social.statsDue(db, d, social.settings(db), clock.ms), null, 'non è ancora ora');
  clock.ms = at('2026-11-26T21:31:00+01:00');
  await social.check(db, { MONOMYTOS_TOKEN: 'tok' }, d);
  assert.match(inbox(db).at(-1), /^\[SOCIAL_STATS:2026-11-26\] Statistiche di Instagram/);
  social.statsFailed(db, d, { why: 'telefono bloccato', deferred: true });
  clock.ms += 41 * 60_000;
  social.statsDue(db, d, social.settings(db), clock.ms);
  assert.doesNotMatch(inbox(db).at(-1), /tentativo/, 'telefono bloccato: non conta');
  const png = 'iVBORw0KGgo' + 'A'.repeat(200);
  const r = await social.uploadStats(db, { MONOMYTOS_TOKEN: 'tok' }, d, { images: [png, png] });
  assert.deepEqual(r.files, ['instagram_screen/2026-11-26-22-12_1.png', 'instagram_screen/2026-11-26-22-12_2.png']);
  const before = inbox(db).length;
  clock.ms += 3 * 3600_000;
  social.statsDue(db, d, social.settings(db), clock.ms);
  assert.equal(inbox(db).length, before, 'già caricate oggi: niente doppioni');
});

test('compiti ripetuti: partono all\'ora, si riprovano, l\'esito vero arriva sempre', () => {
  const db = makeDb();
  const tz = 'Europe/Rome';
  let ms = at('2026-11-26T19:00:00+01:00');
  const id = routines.add(db, { goal: 'Apri Joytify e metti la playlist Relax', time: '20:00', repeat: 'giorno' }, ms, tz);
  assert.ok(id);
  assert.equal(routines.add(db, { goal: 'Apri Joytify e metti la playlist Relax', time: '20:00' }, ms, tz), id, 'niente doppioni');
  assert.equal(routines.add(db, { goal: 'x', time: '25:00' }, ms, tz), null);
  assert.equal(routines.fire(db, ms, tz), at('2026-11-26T20:00:00+01:00'));
  ms = at('2026-11-26T20:00:30+01:00');
  routines.fire(db, ms, tz);
  assert.match(inbox(db).at(-1), new RegExp(`^\\[ROUTINE:${id}\\|telefono\\] Compito di ogni giorno: «Apri Joytify`));
  routines.done(db, { id, ok: false, say: 'Joytify non si apre' }, ms, tz);
  ms += 11 * 60_000;
  routines.fire(db, ms, tz);
  assert.match(inbox(db).at(-1), /Riprovo il compito .* \(tentativo 2 di 3\)/);
  routines.done(db, { id, ok: false, say: 'Joytify non si apre' }, ms, tz);
  ms += 11 * 60_000;
  routines.fire(db, ms, tz);
  routines.done(db, { id, ok: false, say: 'Joytify non si apre' }, ms, tz);
  assert.match(inbox(db).at(-1), /oggi non è riuscito dopo 3 tentativi: Joytify non si apre/);
  const v = routines.views(db)[0];
  assert.equal(v.last.ok, false);
  assert.equal(v.running, false);
  assert.equal(v.nextMs, at('2026-11-27T20:00:00+01:00'), 'domani si riparte');
  // Il giorno dopo va bene.
  ms = at('2026-11-27T20:01:00+01:00');
  routines.fire(db, ms, tz);
  routines.done(db, { id, ok: true, say: 'Playlist avviata' }, ms, tz);
  assert.equal(routines.views(db)[0].last.say, 'Playlist avviata');
  assert.match(routines.context(db), /ogni giorno alle 20:00 — Apri Joytify .* riuscito/);
});

test('compiti ripetuti: il telefono che non risponde conta come tentativo, quello bloccato aspetta', () => {
  const db = makeDb();
  const tz = 'Europe/Rome';
  let ms = at('2026-11-26T08:59:00+01:00');
  const id = routines.add(db, { kind: 'statistiche_instagram', time: '09:00' }, ms, tz);
  ms = at('2026-11-26T09:00:00+01:00');
  routines.fire(db, ms, tz);
  assert.match(inbox(db).at(-1), /\[ROUTINE:\w+\|statistiche_instagram\]/);
  routines.done(db, { id, ok: false, say: 'telefono bloccato', deferred: true }, ms, tz);
  ms += 21 * 60_000;
  routines.fire(db, ms, tz);
  assert.match(inbox(db).at(-1), /Riprovo il compito «Screenshot delle statistiche di Instagram in Centro social»\.$/);
  ms += 31 * 60_000; // nessuna risposta
  routines.fire(db, ms, tz);
  assert.match(inbox(db).at(-1), /tentativo 2 di 3/);
  assert.equal(routines.remove(db, id), true);
  assert.equal(routines.views(db).length, 0);
});

test('browser del PC prima: con Chrome e Kestra Bridge accesi il post va al PC; se fallisce passa subito al telefono', async () => {
  const { heartbeat } = await import('../src/devices.js');
  const db = makeDb();
  const clock = { ms: at('2026-12-02T20:15:00+01:00') };
  const p = post('tt_fonderia', '2026-12-02T20:09:00+01:00', { tiktok: { esito: 'ok', stato: 'PROCESSING_UPLOAD' } });
  const d = depsAt(fakeGithub({ 'pubblicazioni.json': [p], 'decisioni.json': {} }), clock);
  social.saveSettings(db, { auto: true, statsDaily: false });
  heartbeat(db, { id: 'desktop-ghideon', kind: 'desktop', bridge: true, poll: false }, clock.ms);
  await social.check(db, {}, d, { force: true });
  assert.equal(inbox(db).length, 0, 'niente telefono finché prova il PC');
  const cmds = heartbeat(db, { id: 'desktop-ghideon', kind: 'desktop', bridge: true }, clock.ms).commands;
  assert.deepEqual(cmds.map(c => [c.kind, c.target, c.args]), [['social_publish', 'tiktok', social.keyOf(p)]]);
  await social.done(db, {}, d, { key: social.keyOf(p), platform: 'tiktok', ok: false, via: 'pc', note: 'Campo descrizione non trovato' });
  await social.check(db, {}, d, { force: true });
  assert.match(inbox(db).at(-1), /^\[SOCIAL_POST:tt_fonderia@.*\|tiktok\] Nuovo post/, 'subito al telefono');
  assert.equal(social.status(db, {}).pending[0].tries, 0, 'il fallimento del PC non consuma i tentativi del telefono');
});

test('browser del PC: se non risponde in 25 minuti tocca al telefono; senza Bridge acceso si va diretti al telefono', async () => {
  const { heartbeat } = await import('../src/devices.js');
  const db = makeDb();
  const clock = { ms: at('2026-12-02T20:15:00+01:00') };
  const p = post('ig_visione', '2026-12-02T20:10:00+01:00', { instagram: { esito: 'saltata' } });
  const d = depsAt(fakeGithub({ 'pubblicazioni.json': [p], 'decisioni.json': {} }), clock);
  social.saveSettings(db, { auto: true, statsDaily: false });
  heartbeat(db, { id: 'desktop-ghideon', kind: 'desktop', bridge: true, poll: false }, clock.ms);
  await social.check(db, {}, d, { force: true });
  clock.ms += 26 * 60_000;
  await social.check(db, {}, d, { force: true });
  assert.match(inbox(db).at(-1), /\|instagram\] Nuovo post/);
  const db2 = makeDb();
  social.saveSettings(db2, { auto: true, statsDaily: false });
  heartbeat(db2, { id: 'desktop-ghideon', kind: 'desktop', bridge: false, poll: false }, clock.ms);
  await social.check(db2, {}, d, { force: true });
  assert.equal(inbox(db2).length, 1, 'Chrome chiuso: subito il telefono');
});

test('browser del PC: Pubblica premuto ma senza conferma → niente telefono (doppione), il Capo viene avvisato', async () => {
  const { heartbeat } = await import('../src/devices.js');
  const db = makeDb();
  const clock = { ms: at('2026-12-02T20:15:00+01:00') };
  const p = post('tt_fonderia', '2026-12-02T20:09:00+01:00', { tiktok: { esito: 'ok', stato: 'PROCESSING_UPLOAD' } });
  const d = depsAt(fakeGithub({ 'pubblicazioni.json': [p], 'decisioni.json': {} }), clock);
  social.saveSettings(db, { auto: true, statsDaily: false });
  heartbeat(db, { id: 'desktop-ghideon', kind: 'desktop', bridge: true, poll: false }, clock.ms);
  await social.check(db, {}, d, { force: true });
  await social.done(db, {}, d, { key: social.keyOf(p), platform: 'tiktok', ok: false, via: 'pc', clicked: true, note: 'Cliccato "Pubblica" ma nessuna conferma' });
  assert.match(inbox(db).at(-1), /non ha confermato/);
  const before = inbox(db).length;
  clock.ms += 30 * 60_000;
  await social.check(db, {}, d, { force: true });
  clock.ms += 4 * 3600_000;
  await social.check(db, {}, d, { force: true });
  assert.ok(!inbox(db).slice(before).some(t => /\[SOCIAL_POST:/.test(t)), 'mai mandato al telefono');
});
