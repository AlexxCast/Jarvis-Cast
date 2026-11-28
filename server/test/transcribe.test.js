import test from 'node:test';
import assert from 'node:assert/strict';
import { handleApi } from '../src/api.js';
import { cleanTranscript, extForMime } from '../src/transcribe.js';
import { makeDb, deps, T0 } from './helpers.js';

const FAKE_WAV = new Uint8Array(128).fill(42);
const FAKE_WAV_B64 = Buffer.from(FAKE_WAV).toString('base64');

test('cleanTranscript e extForMime: pulisce allucinazioni da silenzio e riconosce i formati', () => {
  assert.equal(cleanTranscript('Grazie per aver guardato'), '');
  assert.equal(cleanTranscript('Sottotitoli a cura di Amara'), '');
  assert.equal(cleanTranscript('Kestra, apri WhatsApp'), 'Kestra, apri WhatsApp');
  assert.equal(extForMime('audio/wav'), 'wav');
  assert.equal(extForMime('audio/webm;codecs=opus'), 'webm');
  assert.equal(extForMime('audio/ogg'), 'ogg');
});

test('POST /api/transcribe (JSON base64): chiama Groq whisper-large-v3 e ritorna il testo pulito', async () => {
  const db = makeDb();
  const seen = [];
  const fetchFn = async (url, init) => {
    seen.push({ url, headers: init.headers, body: init.body });
    return new Response(JSON.stringify({
      text: 'Kestra, costruiamo un robot da scrivania',
      duration: 2.4,
      segments: [{ text: 'Kestra, costruiamo un robot da scrivania', no_speech_prob: 0.05, avg_logprob: -0.2 }],
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const req = new Request('https://kestra.local/api/transcribe', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ audioBase64: FAKE_WAV_B64, mimeType: 'audio/wav', language: 'it' }),
  });
  const res = await handleApi(db, { GROQ_API_KEY: 'g-key' }, deps(fetchFn, { ms: T0 }), req);
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.equal(data.text, 'Kestra, costruiamo un robot da scrivania');
  assert.equal(data.model, 'groq:whisper-large-v3');
  assert.equal(seen.length, 1);
  assert.match(seen[0].url, /api\.groq\.com\/openai\/v1\/audio\/transcriptions/);
  assert.equal(seen[0].headers.authorization, 'Bearer g-key');
  assert.ok(seen[0].body instanceof FormData);
  assert.equal(seen[0].body.get('model'), 'whisper-large-v3');
  assert.equal(seen[0].body.get('language'), 'it');
});

test('POST /api/transcribe (WAV grezzo da ESP32-S3): funziona direttamente con audio/wav', async () => {
  const db = makeDb();
  const fetchFn = async () => new Response(JSON.stringify({
    text: 'Che ore sono adesso?',
    duration: 1.5,
  }), { status: 200, headers: { 'content-type': 'application/json' } });
  const req = new Request('https://kestra.local/api/transcribe?language=it', {
    method: 'POST',
    headers: { 'content-type': 'audio/wav' },
    body: FAKE_WAV,
  });
  const res = await handleApi(db, { GROQ_API_KEY: 'g-key' }, deps(fetchFn, { ms: T0 }), req);
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.text, 'Che ore sono adesso?');
});

test('POST /api/transcribe: filtra segmenti di solo rumore e gestisce chiave mancante o audio vuoto', async () => {
  const db = makeDb();
  const noiseFetch = async () => new Response(JSON.stringify({
    text: 'rumore casuale',
    segments: [{ text: 'rumore casuale', no_speech_prob: 0.92, avg_logprob: -1.4 }],
  }), { status: 200 });
  const reqNoise = new Request('https://kestra.local/api/transcribe', {
    method: 'POST',
    headers: { 'content-type': 'audio/wav' },
    body: FAKE_WAV,
  });
  const rNoise = await (await handleApi(db, { GROQ_API_KEY: 'g-key' }, deps(noiseFetch, { ms: T0 }), reqNoise)).json();
  assert.equal(rNoise.text, '');

  const reqNoKey = new Request('https://kestra.local/api/transcribe', {
    method: 'POST',
    headers: { 'content-type': 'audio/wav' },
    body: FAKE_WAV,
  });
  const rNoKey = await handleApi(db, {}, deps(noiseFetch, { ms: T0 }), reqNoKey);
  assert.equal(rNoKey.status, 503);

  const reqEmpty = new Request('https://kestra.local/api/transcribe', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ audioBase64: '' }),
  });
  const rEmpty = await handleApi(db, { GROQ_API_KEY: 'g-key' }, deps(noiseFetch, { ms: T0 }), reqEmpty);
  assert.equal(rEmpty.status, 400);
});

test('trascrizione: "Grazie." col punto è un fantasma del silenzio; confidenza e ripiego sul turbo', async () => {
  const { cleanTranscript, transcribeAudio } = await import('../src/transcribe.js');
  assert.equal(cleanTranscript('Grazie.'), '');
  assert.equal(cleanTranscript('Sottotitoli a cura di QTSS.'), '');
  assert.equal(cleanTranscript('Grazie, apri Chrome.'), 'Grazie, apri Chrome.');
  const models = [];
  const fetchFn = async (_u, init) => {
    models.push(init.body.get('model'));
    if (models.length === 1) return new Response('{"error":{"message":"busy"}}', { status: 503 });
    return new Response(JSON.stringify({ text: ' Apri Chrome.', segments: [{ text: ' Apri Chrome.', avg_logprob: -0.31, no_speech_prob: 0.02 }] }), { status: 200 });
  };
  const out = await transcribeAudio({ GROQ_API_KEY: 'k' }, fetchFn, { bytes: new Uint8Array(200) });
  assert.deepEqual(models, ['whisper-large-v3', 'whisper-large-v3-turbo']);
  assert.equal(out.text, 'Apri Chrome.');
  assert.equal(out.model, 'groq:whisper-large-v3-turbo');
  assert.deepEqual(out.confidence, { avgLogprob: -0.31, noSpeech: 0.02 });
});
