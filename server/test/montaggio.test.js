// Montaggio video con più agenti (28/11/2026): richiesta a zero token, piano del regista ripulito, revisore con la
// vista, fine lavoro con domanda di pubblicazione, "pubblicalo su TikTok" all'agente del PC.
import test from 'node:test';
import assert from 'node:assert/strict';
import { handleChat } from '../src/brain.js';
import * as montaggio from '../src/montaggio.js';
import { kvGet } from '../src/db.js';
import { makeDb, fakeFetch, deps } from './helpers.js';

const ENV = { GEMINI_API_KEY: 'g', GROQ_API_KEY: 'q', JARVIS_TOKEN: 't' };
const T = Date.UTC(2026, 10, 28, 10, 0);
const comandi = (db) => kvGet(db, 'devicesQueue', []) || [];

test('richiesta: le frasi di montaggio passano, le domande e i discorsi di altro no', () => {
  assert.ok(montaggio.richiesta('Kestra, montami un video per TikTok di 30 secondi con le riprese di oggi'));
  assert.ok(montaggio.richiesta('fammi il montaggio del video della palestra'));
  assert.ok(montaggio.richiesta('ho dei video da montare in E:\\Riprese\\Gita, falli diventare un reel'));
  assert.ok(montaggio.richiesta('monta le clip di ieri in un video orizzontale per YouTube'));
  assert.equal(montaggio.richiesta('come si monta un video su CapCut?'), null);
  assert.equal(montaggio.richiesta('domani vado in montagna'), null);
  assert.equal(montaggio.richiesta('metti un video di musica'), null);
  assert.equal(montaggio.richiesta('montami la tenda'), null);
});

test('cleanPiano: tempi e indici validi, campi sconosciuti via, niente clip troppo corte', () => {
  const p = montaggio.cleanPiano({ clip: [{ src: '0', da: '1.2', a: 4 }, { src: 1, da: 3, a: 3.1 }, { src: -1, da: 0, a: 5 }],
    broll: [{ file: 'sfera.mp4', a_secondo: 2, durata: 1.5 }, { file: '', a_secondo: 1, durata: 1 }],
    musica: { file: 'epica.mp3', volume: 3 }, sottotitoli: { stile: 'strano', posizione: 'alto' }, gancio: 'CIAO {\\b1}', extra: 'x' });
  assert.deepEqual(p.clip, [{ src: 0, da: 1.2, a: 4 }]);
  assert.equal(p.broll.length, 1);
  assert.equal(p.musica.volume, 1);
  assert.deepEqual(p.sottotitoli, { stile: 'parola', posizione: 'alto' });
  assert.equal(p.gancio, 'CIAO b1');
  assert.equal(p.extra, undefined);
  assert.equal(montaggio.cleanPiano({ clip: [] }), null);
  assert.equal(montaggio.cleanPiano(null), null);
});

test('jsonOf: JSON in mezzo al testo o nel blocco ```json', () => {
  assert.deepEqual(montaggio.jsonOf('ecco il piano:\n```json\n{"clip":[{"src":0,"da":0,"a":2}]}\n```\nfatto'), { clip: [{ src: 0, da: 0, a: 2 }] });
  assert.equal(montaggio.jsonOf('niente'), null);
});

test('agente regista: modello forte solo cloud, riceve trascrizione e proposta, restituisce il piano pulito', async () => {
  const db = makeDb();
  const f = fakeFetch((url, body) => {
    assert.match(body.messages[0].content, /REGISTA/);
    assert.match(body.messages[1].content, /Questa è Kestra/);
    assert.match(body.messages[1].content, /PROPOSTA AUTOMATICA/);
    return JSON.stringify({ titolo: 'Kestra', gancio: 'KESTRA MONTA DA SOLA', clip: [{ src: 0, da: 1.1, a: 4.3 }, { src: 1, da: 0.8, a: 3.9 }], descrizione: 'Prova #kestra' });
  });
  const out = await montaggio.agente(db, ENV, deps(f, { ms: T }), {
    ruolo: 'regista', brief: 'TikTok 30 secondi', formato: '9:16', durataMax: 30,
    sorgenti: [{ src: 0, nome: 'a.mp4', durata: 20, frasi: [{ t: 'Questa è Kestra', s: 1.1, e: 3 }] }],
    proposta: { clip: [{ src: 0, da: 1, a: 4 }] },
  });
  assert.equal(out.ok, true);
  assert.equal(out.piano.clip.length, 2);
  assert.equal(out.piano.gancio, 'KESTRA MONTA DA SOLA');
  assert.equal(typeof out.model, 'string', 'il nome del modello, non l\'oggetto del catalogo (prova vera del 28/11)');
  assert.match(out.model, /^[a-z]+:/);
});

test('agente revisore: manda il foglio dei fotogrammi al modello con la vista e tiene solo correzioni note', async () => {
  const db = makeDb();
  const img = 'A'.repeat(400);
  const f = fakeFetch((url, body) => {
    const user = body.messages[1].content;
    assert.ok(Array.isArray(user) && user.some(p => p.type === 'image_url' && p.image_url.url.includes(img)));
    assert.ok(user.some(p => p.type === 'text' && /PROBLEMI DEL GIRO PRIMA.*gancio copre/.test(p.text)));
    return JSON.stringify({ voto: 6, problemi: ['sottotitoli sul volto'], correzioni: [{ tipo: 'sottotitoli', posizione: 'alto' }, { tipo: 'cancella_tutto' }] });
  });
  const out = await montaggio.agente(db, ENV, deps(f, { ms: T }), { ruolo: 'revisore', immagine: img, brief: 'reel', giro: 2, problemiPrima: ['gancio copre lo schermo'], piano: { gancio: 'X' } });
  assert.equal(out.ok, true);
  assert.equal(out.verdetto.voto, 6);
  assert.deepEqual(out.verdetto.correzioni, [{ tipo: 'sottotitoli', posizione: 'alto' }]);
  const vuota = await montaggio.agente(db, ENV, deps(f, { ms: T }), { ruolo: 'revisore', immagine: '' });
  assert.equal(vuota.ok, false);
});

test('trascrivi: chiede a Groq le parole con i tempi e le restituisce', async () => {
  let form = null;
  const fetchFn = async (url, init) => {
    form = init.body;
    return new Response(JSON.stringify({ text: 'ciao capo', duration: 2, segments: [{ text: 'ciao capo', start: 0.1, end: 1.2, avg_logprob: -0.2, no_speech_prob: 0.01 }],
      words: [{ word: 'ciao', start: 0.1, end: 0.5 }, { word: 'capo', start: 0.6, end: 1.2 }] }), { status: 200 });
  };
  const out = await montaggio.trascrivi(ENV, { fetchFn }, { audioBase64: btoa('x'.repeat(200)), mimeType: 'audio/mpeg' });
  assert.equal(out.ok, true);
  assert.deepEqual(form.getAll('timestamp_granularities[]'), ['word', 'segment']);
  assert.deepEqual(out.words.map(w => w.word), ['ciao', 'capo']);
  assert.equal(out.segments[0].end, 1.2);
});

test('chat: "montami un video" va al PC a zero token; fine → domanda nella posta; "pubblicalo su TikTok" → agente del PC', async () => {
  const db = makeDb();
  const f = fakeFetch(() => { throw new Error('nessun modello deve servire'); });
  const d = deps(f, { ms: T });
  const r = await handleChat(db, ENV, d, { text: 'Kestra montami un video per TikTok di 30 secondi con le riprese di oggi' });
  assert.match(r.reply, /tavolo di montaggio/);
  assert.equal(f.calls.length, 0);
  const cmd = comandi(db).find(c => c.kind === 'montaggio');
  assert.ok(cmd, 'comando di montaggio in coda');
  assert.match(cmd.target, /TikTok di 30 secondi/);

  // Prima che il video sia pronto "pubblicalo" non fa niente qui.
  assert.equal(montaggio.pubblica(db, 'pubblicalo su tiktok', T), null);

  montaggio.stato(db, { fase: 'render' }, T + 1000);
  assert.equal(montaggio.status(db).fase, 'render');
  montaggio.fine(db, { ok: true, video: 'E:\\kestra_data\\montaggio\\lavori\\x\\finale.mp4', durata: 24.6, titolo: 'Kestra monta', revisioni: 2 }, T + 60_000, 'Europe/Rome');
  const posta = db.all("SELECT text FROM inbox WHERE kind = 'montaggio'");
  assert.match(posta.at(-1).text, /è pronto.*Vuoi che lo pubblichi/);

  const dove = await handleChat(db, ENV, deps(f, { ms: T + 120_000 }), { text: 'pubblicalo' });
  assert.match(dove.reply, /Dove lo pubblico/);
  const ok = await handleChat(db, ENV, deps(f, { ms: T + 150_000 }), { text: 'su TikTok' });
  assert.match(ok.reply, /TikTok.*conferma/);
  const pub = comandi(db).find(c => c.kind === 'montaggio_pubblica');
  assert.equal(pub.target, 'tiktok');
  assert.match(pub.args, /finale\.mp4$/);
  assert.equal(montaggio.status(db).stato, 'in pubblicazione');
  assert.equal(f.calls.length, 0);
});

test('fine con errore: lo dice nella posta, senza far finta', () => {
  const db = makeDb();
  montaggio.fine(db, { ok: false, errore: 'Non trovo video da montare' }, T, 'Europe/Rome');
  assert.match(db.all("SELECT text FROM inbox WHERE kind = 'montaggio'")[0].text, /non è riuscito: Non trovo video/);
  assert.equal(montaggio.status(db).stato, 'errore');
  assert.equal(comandi(db).length, 0);
});
