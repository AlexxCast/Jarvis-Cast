import test from 'node:test';
import assert from 'node:assert/strict';
import { shouldUseLocalBrainTunnel, tryLocalBrainTunnel, voiceThroughLocalBrain, LOCAL_GUARD_RE } from '../src/brain.js';
import { localModel, LOCAL_CTX_DEFAULT } from '../src/local_llm.js';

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

// Debug 27/11: "70gr" salvato davvero dal cloud, la voce del PC diceva "non è salvato niente".
test('la guardia del PC dopo un\'azione vera del cloud non arriva al Capo', () => {
  assert.ok(LOCAL_GUARD_RE.test('Attenzione Capo: da qui non ho eseguito nessuna azione, quindi non è salvato niente.'));
  assert.ok(!LOCAL_GUARD_RE.test('Fatto, Capo: 70 grammi di pretzel segnati.'));
});

// Diagnosi 27/11: con 16000 token di contesto la RTX 5070 andava in out of memory e rispondevano i cloud.
test('contesto del modello locale dentro quello che regge la RTX 5070', () => {
  assert.equal(localModel({}).ctx, LOCAL_CTX_DEFAULT);
  assert.ok(LOCAL_CTX_DEFAULT <= 5000);
  assert.equal(localModel({ LOCAL_LLM_CTX: '8000' }).ctx, 8000);
});
