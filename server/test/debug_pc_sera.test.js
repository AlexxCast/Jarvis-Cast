// Debug del PC del 26/11 sera (zip 23:26): Kestra che "si ammutolisce", risposte inventate del modello locale,
// automatismo "apri su PC" che partiva a ogni "apri", "PC Gideon" non riconosciuto.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeDb } from './helpers.js';
import { followupVerdict, shouldUseLocalBrainTunnel, localReplyLooksWrong } from '../src/brain.js';
import * as flows from '../src/flows.js';
import * as devices from '../src/devices.js';
import { kvSet } from '../src/db.js';

test('a conversazione aperta le domande a Kestra in seconda persona passano', () => {
  assert.equal(followupVerdict('no non ho capito che cosa stai facendo però comunque come ti senti ora'), 'yes');
  assert.equal(followupVerdict('e tu come stai oggi'), 'yes');
  // i commenti restano al modello che decide
  assert.equal(followupVerdict('vedi si ammutolisce subito non so il perché'), 'ask');
  // in call no
  assert.equal(followupVerdict('ragazzi come state come va'), 'no');
});

test('le domande sui dati veri non vanno al modello locale (che non ha data né diario)', () => {
  const env = { LOCAL_BRAIN_URL: 'https://brain.example.com' };
  assert.equal(shouldUseLocalBrainTunnel(env, { userText: 'dammi informazioni su oggi' }), false);
  assert.equal(shouldUseLocalBrainTunnel(env, { userText: 'aprimi chrome su pc gideon' }), false);
  assert.equal(shouldUseLocalBrainTunnel(env, { userText: 'come va' }), true);
});

test('risposta locale inventata: data di un altro anno o elenco lunghissimo → risponde il cloud', () => {
  assert.equal(localReplyLooksWrong('Informazioni sul giorno di oggi: Giorno 2023-12-21, Calorie 2110 kcal', 'dammi informazioni su oggi', 2026), true);
  assert.equal(localReplyLooksWrong('Ci stiamo muovendo, signore. Aggiornamento dei processi: Chrome, Microsoft Teams, Discord, Steam, Vivaldi, Visual Studio Code, OBS Studio, Notion, Spotify, Adobe Acrobat Reader, TeamViewer, Skype, Zoom, Telegram, VLC', 'come va', 2026), true);
  assert.equal(localReplyLooksWrong('Bene Capo, tutto tranquillo. Tu?', 'come va', 2026), false);
  assert.equal(localReplyLooksWrong('Nel 2023 hai iniziato la dieta.', 'cosa è successo nel 2023', 2026), false);
  assert.equal(localReplyLooksWrong('', 'ciao', 2026), true);
});

test('un automatismo col servizio "apri" non parte più a ogni "apri ..."', () => {
  const db = makeDb();
  kvSet(db, 'modularSkills', [
    { id: 'skill-pc-apri', name: 'apri su PC', service: 'apri', device: 'pc', verified: true, steps: [{ kind: 'task', target: "Apri l'app Orologio di Windows e avvia il cronometro" }] },
    { id: 'skill-pc-chrome', name: 'chrome su PC', service: 'chrome', device: 'pc', verified: true, steps: [{ kind: 'open_app', target: 'Chrome' }] },
  ]);
  assert.equal(flows.findMatchingSkill(db, 'apri per invidio'), null);
  assert.equal(flows.findMatchingSkill(db, 'aprimi chrome su pc gideon')?.id, 'skill-pc-chrome');
  assert.equal(flows.canonicalService("apri l'app orologio"), 'orologio');
  assert.equal(flows.canonicalService('Prime Video'), 'prime');
});

test('"PC Gideon" detto al microfono trova il PC Ghideon', () => {
  const db = makeDb();
  const T = 1_800_000_000_000;
  devices.heartbeat(db, { id: 'desktop-ghideon', kind: 'desktop', name: 'Ghideon', form: 'fisso', metrics: {} }, T);
  devices.heartbeat(db, { id: 'desktop-msi', kind: 'desktop', name: 'MSI', form: 'portatile', metrics: {} }, T + 10);
  assert.equal(devices.namedDesktop(db, 'aprimi chrome su pc gideon', T + 20)?.id, 'desktop-ghideon');
  assert.equal(devices.namedDesktop(db, 'aprimi chrome', T + 20), null);
});
