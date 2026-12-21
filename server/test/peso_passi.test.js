import test from 'node:test';
import assert from 'node:assert/strict';
import { EMPTY_DIARY, applyDietAction, weighInNote } from '../src/diet.js';
import * as N from '../src/nutrition.js';
import { handleApi } from '../src/api.js';
import { makeDb, deps, fakeFetch, reply } from './helpers.js';

const ENV = { GEMINI_API_KEY: 'g', GROQ_API_KEY: 'q' };

const TODAY = '2026-12-19';
const ctx = { today: TODAY, nowIso: TODAY + 'T09:00', ms: Date.parse(TODAY + 'T08:00:00Z') };
const diario = () => ({ ...EMPTY_DIARY(), profile: { ...EMPTY_DIARY().profile, birthDate: '2003-05-23', sex: 'M', heightCm: 185, weightKg: 88, activityLevel: 'sedentario' },
  weights: [{ date: '2026-10-10', kg: 88 }, { date: '2026-11-13', kg: 86 }] });

test('il basale usa l\'ultima pesata e scende quando si registra il peso nuovo', () => {
  const d = diario();
  const prima = N.bmr(d, TODAY);
  applyDietAction(d, { type: 'add_weight', kg: 83 }, ctx);
  assert.equal(N.currentWeight(d), 83);
  assert.equal(Math.round(prima - N.bmr(d, TODAY)), 30); // 10 kcal per kg (Mifflin-St Jeor)
});

test('"peso 83" come update_profile diventa una pesata di oggi e il peso iniziale resta', () => {
  const d = diario();
  applyDietAction(d, { type: 'update_profile', field: 'weightKg', value: 83 }, ctx);
  assert.equal(N.currentWeight(d), 83);
  assert.deepEqual(d.weights.at(-1), { date: TODAY, kg: 83 });
  assert.equal(d.profile.weightKg, 88);
});

test('il contesto dice quando l\'ultima pesata è vecchia', () => {
  assert.match(weighInNote(diario(), TODAY), /36 giorni fa/);
  assert.equal(weighInNote({ weights: [] }, TODAY), null);
});

test('API: peso di oggi dal profilo e passi automatici che non abbassano quelli a mano', async () => {
  const db = makeDb();
  const d = { ...deps(fakeFetch(() => reply({}))), schedule: () => {} };
  const call = async (method, path, payload) => {
    const res = await handleApi(db, ENV, d, new Request('https://x' + path, { method, body: payload ? JSON.stringify(payload) : undefined }));
    return { status: res.status, body: await res.json() };
  };
  await call('PUT', '/api/profile', { profile: { birthDate: '2003-05-23', heightCm: 185, weightKg: 88 } });
  const prima = (await call('GET', '/api/state')).body.today;
  assert.equal(prima.weightKg, 88);
  const dopo = (await call('PUT', '/api/profile', { profile: { weightKg: 88 }, currentWeightKg: 84.5 })).body.state.today;
  assert.equal(dopo.weightKg, 84.5);
  assert.ok(dopo.bmr < prima.bmr);

  const oggi = prima.date;
  await call('POST', '/api/actions', { actions: [{ type: 'set_steps', date: oggi, steps: 6000 }] });
  await call('POST', '/api/steps', { date: oggi, steps: 2500 });
  assert.equal((await call('GET', '/api/state')).body.today.steps, 6000);
  await call('POST', '/api/steps', { date: oggi, steps: 7200 });
  assert.equal((await call('GET', '/api/state')).body.today.steps, 7200);
});
