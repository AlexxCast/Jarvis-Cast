// Test sul polling adattivo di HUD e heartbeat PC per restare sotto il limite gratuito Cloudflare (100.000 req/giorno).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as hud from '../src/hud.js';
import * as devices from '../src/devices.js';
import { makeDb } from './helpers.js';

const T = Date.UTC(2026, 10, 29, 22, 0);

test('HUD feed usa polling lento a riposo (8s) e veloce (1,5s) subito dopo un evento o attività', () => {
  const db = makeDb();
  const idle = hud.feed(db, 'desktop-pc1', 0, T);
  assert.equal(idle.nextInMs, hud.HUD_IDLE_MS);
  assert.equal(hud.online(db, 'desktop-pc1', T + 10_000), true);

  hud.push(db, 'desktop-pc1', { type: 'say', text: 'Ciao' }, T + 10_000);
  const active = hud.feed(db, 'desktop-pc1', 0, T + 11_000);
  assert.equal(active.events.length, 1);
  assert.equal(active.nextInMs, hud.HUD_FAST_MS);

  // Dopo 3 minuti senza eventi torna a riposo (8s).
  const backIdle = hud.feed(db, 'desktop-pc1', active.last, T + 4 * 60_000);
  assert.equal(backIdle.nextInMs, hud.HUD_IDLE_MS);
});

test('devices.pollDelay: 20s a riposo, 2s durante attività (3 min) e PC resta online', () => {
  const db = makeDb();
  const hbIdle = devices.heartbeat(db, { id: 'desktop-pc1', kind: 'desktop', poll: true }, T);
  assert.equal(hbIdle.nextPollMs, 20_000);
  assert.equal(devices.listDevices(db, T + 25_000)[0].online, true);

  devices.markActive(db, T + 30_000);
  assert.equal(devices.pollDelay(db, T + 60_000, { poll: true }), 2000);
  assert.equal(devices.pollDelay(db, T + 5 * 60_000, { poll: true }), 20_000);
});
