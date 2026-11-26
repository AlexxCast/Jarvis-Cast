import test from 'node:test';
import assert from 'node:assert/strict';
import { shouldUseLocalBrainTunnel, tryLocalBrainTunnel, voiceThroughLocalBrain } from '../src/brain.js';

test('shouldUseLocalBrainTunnel si attiva solo con LOCAL_BRAIN_URL https e chat normale', () => {
  assert.equal(shouldUseLocalBrainTunnel({}, { userText: 'ciao' }), false);
  assert.equal(shouldUseLocalBrainTunnel({ LOCAL_BRAIN_URL: 'http://127.0.0.1:47850' }, { userText: 'ciao' }), false);
  assert.equal(
    shouldUseLocalBrainTunnel({ LOCAL_BRAIN_URL: 'https://brain.example.com' }, { userText: 'ciao come stai?' }),
    true
  );
  // Moduli solo cloud (dieta, progetti, azioni dispositivo) restano sul Worker
  assert.equal(
    shouldUseLocalBrainTunnel({ LOCAL_BRAIN_URL: 'https://brain.example.com' }, { userText: 'segna pranzo pasta' }),
    false
  );
  assert.equal(
    shouldUseLocalBrainTunnel({ LOCAL_BRAIN_URL: 'https://brain.example.com' }, { userText: 'ciao', needsActions: true }),
    false
  );
});

test('tryLocalBrainTunnel instrada al Cervello Unico e ripiega a null se offline', async () => {
  const okFetch = async (url, opts) => {
    assert.equal(url, 'https://brain.example.com/api/core/chat');
    assert.equal(opts.headers.Authorization, 'Bearer tok123');
    return {
      ok: true,
      async json() {
        return { ok: true, reply: 'Risposta dalla RTX 5070.', neuro: { axes: { valence: 0.45 } } };
      },
    };
  };

  const res = await tryLocalBrainTunnel(
    { LOCAL_BRAIN_URL: 'https://brain.example.com/', JARVIS_TOKEN: 'tok123' },
    { text: 'ciao', deviceId: 'android', fetchFn: okFetch }
  );
  assert.deepEqual(res, { reply: 'Risposta dalla RTX 5070.', mood: 'calma' });

  const failFetch = async () => {
    throw new Error('PC spento');
  };
  const fallback = await tryLocalBrainTunnel(
    { LOCAL_BRAIN_URL: 'https://brain.example.com', JARVIS_TOKEN: 'tok123' },
    { text: 'ciao', fetchFn: failFetch }
  );
  assert.equal(fallback, null);

  const voiced = await voiceThroughLocalBrain(
    { LOCAL_BRAIN_URL: 'https://brain.example.com', JARVIS_TOKEN: 'tok123' },
    { userText: 'segna pranzo pasta', operationalReply: 'Pranzo registrato: 600 kcal.', actions: ['add_meal'], fetchFn: okFetch }
  );
  assert.deepEqual(voiced, { reply: 'Risposta dalla RTX 5070.', mood: 'calma' });
});
