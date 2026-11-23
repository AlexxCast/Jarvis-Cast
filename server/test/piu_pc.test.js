// Più PC con Kestra: ogni PC è un dispositivo a sé, i comandi vanno al PC nominato o a quello in uso,
// le finestrelle e la musica dell'HUD solo sul PC giusto.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeDb } from './helpers.js';
import * as devices from '../src/devices.js';
import * as hud from '../src/hud.js';

const T = 1_800_000_000_000;
const beat = (db, id, name, form, idle, at, poll = false) =>
  devices.heartbeat(db, { id, kind: 'desktop', name, form, poll, metrics: { ram: 40, idle } }, at);

test('due PC restano due dispositivi distinti; il vecchio record unico viene assorbito', () => {
  const db = makeDb();
  devices.heartbeat(db, { id: 'desktop-main', kind: 'desktop', name: 'PC Desktop' }, T);
  beat(db, 'desktop-fisso1', 'PC FISSO1', 'fisso', 5, T + 1000);
  beat(db, 'desktop-lap', 'PC LAP', 'portatile', 300, T + 2000);
  const pcs = devices.listDevices(db, T + 3000).filter(d => d.kind === 'desktop');
  assert.deepEqual(pcs.map(d => d.id).sort(), ['desktop-fisso1', 'desktop-lap']);
});

test('con un solo PC il comando resta per "desktop", come prima', () => {
  const db = makeDb();
  beat(db, 'desktop-solo', 'PC SOLO', 'fisso', 1, T);
  const cmd = devices.enqueueCommand(db, 'desktop', { kind: 'open_app', target: 'Chrome' }, T + 100);
  assert.equal(cmd.targetDevice, 'desktop');
  const hb = beat(db, 'desktop-solo', 'PC SOLO', 'fisso', 1, T + 200, true);
  assert.equal(hb.commands.length, 1);
});

test('senza nome il comando va al PC che stai usando; l\'altro PC non lo ritira', () => {
  const db = makeDb();
  beat(db, 'desktop-fisso1', 'PC FISSO1', 'fisso', 600, T);      // fermo da 10 minuti
  beat(db, 'desktop-lap', 'PC LAP', 'portatile', 2, T + 500);     // usato adesso
  const cmd = devices.enqueueCommand(db, 'desktop', { kind: 'open_app', target: 'Chrome' }, T + 1000);
  assert.equal(cmd.targetDevice, 'desktop-lap');
  assert.equal(beat(db, 'desktop-fisso1', 'PC FISSO1', 'fisso', 600, T + 1500, true).commands.length, 0);
  assert.equal(beat(db, 'desktop-lap', 'PC LAP', 'portatile', 3, T + 1600, true).commands.length, 1);
});

test('"sul fisso" / "sul portatile" / il nome del PC scelgono quel PC', () => {
  const db = makeDb();
  beat(db, 'desktop-ufficio', 'PC UFFICIO', 'fisso', 600, T);
  beat(db, 'desktop-lap', 'PC LAP', 'portatile', 2, T + 500);
  devices.noteRequest(db, 'apri chrome sul fisso', '', T + 900);
  assert.equal(devices.enqueueCommand(db, 'desktop', { kind: 'open_app', target: 'Chrome' }, T + 1000).targetDevice, 'desktop-ufficio');
  devices.noteRequest(db, 'apri word sul portatile', 'desktop-ufficio', T + 2000);
  assert.equal(devices.enqueueCommand(db, 'desktop', { kind: 'open_app', target: 'Word' }, T + 2100).targetDevice, 'desktop-lap');
  devices.noteRequest(db, 'blocca il pc ufficio', '', T + 3000);
  assert.equal(devices.enqueueCommand(db, 'desktop', { kind: 'system', target: 'lock' }, T + 3100).targetDevice, 'desktop-ufficio');
  // il modello può anche indicare il PC con device: "portatile" o l'id esatto
  assert.equal(devices.enqueueCommand(db, 'portatile', { kind: 'open_app', target: 'Edge' }, T + 3200).targetDevice, 'desktop-lap');
  assert.equal(devices.enqueueCommand(db, 'desktop-ufficio', { kind: 'open_app', target: 'Edge' }, T + 3300).targetDevice, 'desktop-ufficio');
});

test('richiesta fatta da un PC senza nominarne un altro → i comandi restano su quel PC', () => {
  const db = makeDb();
  beat(db, 'desktop-ufficio', 'PC UFFICIO', 'fisso', 600, T);
  beat(db, 'desktop-lap', 'PC LAP', 'portatile', 1, T + 500);
  devices.noteRequest(db, 'apri chrome', 'desktop-ufficio', T + 900);
  assert.equal(devices.enqueueCommand(db, 'desktop', { kind: 'open_app', target: 'Chrome' }, T + 1000).targetDevice, 'desktop-ufficio');
});

test('il prompt elenca i PC con id e dice al modello come sceglierne uno', () => {
  const db = makeDb();
  beat(db, 'desktop-ufficio', 'PC UFFICIO', 'fisso', 600, T);
  beat(db, 'desktop-lap', 'PC LAP', 'portatile', 1, T + 500);
  const p = devices.devicesPrompt(db, T + 1000);
  assert.match(p, /id "desktop-lap", portatile/);
  assert.match(p, /CI SONO PIÙ PC/);
});

test('HUD: finestrelle e musica vanno solo all\'HUD del PC giusto, con ripiego sul canale comune', () => {
  const db = makeDb();
  beat(db, 'desktop-ufficio', 'PC UFFICIO', 'fisso', 600, T);
  beat(db, 'desktop-lap', 'PC LAP', 'portatile', 1, T + 500);
  assert.equal(hud.pcFeed(db, T + 600), null); // nessun HUD acceso
  hud.feed(db, 'desktop-ufficio', 0, T + 700);
  hud.feed(db, 'desktop-lap', 0, T + 700);
  assert.equal(hud.pcFeed(db, T + 800), 'desktop-lap');           // quello in uso
  devices.noteRequest(db, 'metti musica sul fisso', '', T + 900);
  assert.equal(hud.pcFeed(db, T + 1000), 'desktop-ufficio');      // quello nominato
  const e = hud.push(db, hud.pcFeed(db, T + 1000), { type: 'music', video: { videoId: 'x' } }, T + 1000);
  assert.equal(hud.feed(db, 'desktop-ufficio', 0, T + 1100).events.at(-1).id, e.id);
  assert.equal(hud.feed(db, 'desktop-lap', 0, T + 1100).events.length, 0);
  // vecchio HUD senza id (canale 'pc') con un solo PC: continua a funzionare
  const db2 = makeDb();
  beat(db2, 'desktop-solo', 'PC SOLO', 'fisso', 1, T);
  hud.feed(db2, 'pc', 0, T + 100);
  assert.equal(hud.pcFeed(db2, T + 200), 'pc');
});

test('un PC appena collegato compare anche se il salvataggio nel database non è riuscito', () => {
  const db = makeDb();
  beat(db, 'desktop-fisso1', 'PC FISSO1', 'fisso', 5, T);
  // scritture finite: il registro salvato non cambia, il secondo PC resta solo in memoria
  const run = db.run.bind(db);
  db.run = (sql, ...a) => (/INSERT INTO kv/.test(sql) ? { changes: 0 } : run(sql, ...a));
  beat(db, 'desktop-lap', 'PC LAP', 'portatile', 1, T + 1000);
  db.run = run;
  assert.equal(devices.listDevices(db, T + 2000).filter(d => d.kind === 'desktop').length, 2);
});
