// Trascrizione vocale ad alta precisione tramite Groq Whisper (whisper-large-v3-turbo, piano gratuito).
// Usata dal PC (desktop/kestra_ascolto.py), dal telefono e dai futuri Kestra Bot / Kestra Pin (ESP32-S3).
// Zero scritture sul database: non consuma la quota SQLite di Cloudflare.

const GROQ_STT_URL = 'https://api.groq.com/openai/v1/audio/transcriptions';
// whisper-large-v3 (non turbo): sui comandi corti in italiano sbaglia molto meno (debug del portatile 25/11:
// "Abre croma", "Apricromo" col turbo). Se non va, si riprova col turbo.
const DEFAULT_MODEL = 'whisper-large-v3';
const FALLBACK_MODEL = 'whisper-large-v3-turbo';
export const DEFAULT_PROMPT = 'Kestra, Capo, Alessio, Joytify, WhatsApp, YouTube, Prime Video, Klagenfurt, ESP32.';
const MAX_AUDIO_BYTES = 12 * 1024 * 1024; // limite sicuro per clip vocali (Groq accetta fino a 25 MB)

// Frasi "fantasma" che Whisper tende a inventare sul silenzio o sul rumore di fondo.
const HALLUCINATION_RE = /^(?:grazie(?:\s+per\s+(?:aver\s+guardato|la\s+visione|l['’]ascolto))?|sottotitoli(?:\s+a\s+cura\s+di.*)?|iscriviti\s+al\s+canale|alla\s+prossima|music|applausi|♪+|\.+)$/i;

/** Decodifica una stringa base64 (anche con prefisso data:audio/...;base64,) in Uint8Array. */
export function base64ToBytes(b64) {
  const clean = String(b64 || '').replace(/^data:[^,]+,/, '').replace(/\s+/g, '');
  if (!clean) return new Uint8Array(0);
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Estensione file coerente con il MIME type (Groq la usa per scegliere il decoder). */
export function extForMime(mime) {
  const m = String(mime || '').toLowerCase();
  if (m.includes('webm')) return 'webm';
  if (m.includes('ogg') || m.includes('opus')) return 'ogg';
  if (m.includes('mpeg') || m.includes('mp3')) return 'mp3';
  if (m.includes('mp4') || m.includes('m4a')) return 'm4a';
  if (m.includes('flac')) return 'flac';
  return 'wav';
}

/** Pulisce il testo trascritto scartando echi del prompt iniziale e allucinazioni da silenzio. */
export function cleanTranscript(raw, prompt = DEFAULT_PROMPT) {
  const text = String(raw || '').trim().replace(/\s+/g, ' ');
  if (!text) return '';
  const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9àèéìòóù]+/g, ' ').trim();
  const nt = norm(text);
  if (!nt) return '';
  if (nt === norm(prompt) || nt === norm(DEFAULT_PROMPT)) return '';
  if (HALLUCINATION_RE.test(text.replace(/[\s.,!?…]+$/g, '').replace(/^[\s.,!?…]+/g, ''))) return '';
  return text;
}

/**
 * Trascrive un buffer audio con Groq whisper-large-v3-turbo.
 * Ritorna { ok, text, model, provider, duration, error?, status? }.
 */
// words: true → anche i tempi di ogni parola e i segmenti (per i sottotitoli del montaggio video, montaggio.js).
export async function transcribeAudio(env, fetchFn, { bytes, mimeType = 'audio/wav', language = 'it', prompt = '', words = false } = {}) {
  if (!env?.GROQ_API_KEY) {
    return { ok: false, status: 503, error: 'GROQ_API_KEY non configurata sul server' };
  }
  const buf = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || 0);
  if (buf.byteLength < 64) {
    return { ok: false, status: 400, error: 'audio troppo corto o vuoto' };
  }
  if (buf.byteLength > MAX_AUDIO_BYTES) {
    return { ok: false, status: 413, error: 'audio troppo grande (massimo 12 MB)' };
  }

  const ext = extForMime(mimeType);
  const fullPrompt = String(prompt || DEFAULT_PROMPT).trim().slice(0, 400);
  const lang = String(language || 'it').trim().slice(0, 8) || 'it';

  const send = (model) => {
    const form = new FormData();
    form.append('file', new Blob([buf], { type: mimeType || 'audio/wav' }), `audio.${ext}`);
    form.append('model', model);
    form.append('language', lang);
    form.append('temperature', '0');
    form.append('response_format', 'verbose_json');
    if (words) { form.append('timestamp_granularities[]', 'word'); form.append('timestamp_granularities[]', 'segment'); }
    if (fullPrompt) form.append('prompt', fullPrompt);
    return fetchFn(GROQ_STT_URL, {
      method: 'POST',
      headers: { authorization: `Bearer ${env.GROQ_API_KEY}` },
      body: form,
    });
  };

  try {
    let model = DEFAULT_MODEL;
    let res = await send(model);
    if (!res.ok) {
      model = FALLBACK_MODEL;
      res = await send(model);
    }
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      const msg = (/"message"\s*:\s*"([^"]{1,180})/.exec(errText) || [])[1] || `HTTP ${res.status}`;
      return { ok: false, status: res.status === 429 ? 429 : 502, error: `Groq STT: ${msg}` };
    }
    const data = await res.json();
    // Se Groq restituisce i segmenti, filtra quelli che sono puro rumore (no_speech_prob alto).
    let rawText = typeof data?.text === 'string' ? data.text : '';
    // Quanto è sicuro Whisper (media di avg_logprob, il no_speech_prob più alto): il PC non fa azioni senza
    // il nome quando la frase è capita male (Alessio 25/11: "mette musica o cose a caso").
    let confidence = null;
    if (Array.isArray(data?.segments) && data.segments.length) {
      const lp = data.segments.map(s => Number(s?.avg_logprob)).filter(Number.isFinite);
      const ns = data.segments.map(s => Number(s?.no_speech_prob)).filter(Number.isFinite);
      confidence = {
        avgLogprob: lp.length ? Math.round(lp.reduce((a, b) => a + b, 0) / lp.length * 100) / 100 : null,
        noSpeech: ns.length ? Math.round(Math.max(...ns) * 100) / 100 : null,
      };
      const kept = data.segments
        .filter(s => !(Number(s?.no_speech_prob) > 0.72 && Number(s?.avg_logprob ?? 0) < -0.9))
        .map(s => String(s?.text || '').trim())
        .filter(Boolean);
      rawText = kept.join(' ');
    }
    const text = cleanTranscript(rawText, fullPrompt);
    return {
      ok: true,
      text,
      confidence,
      model: `groq:${model}`,
      provider: 'groq',
      duration: Number(data?.duration) || 0,
      ...(words ? {
        words: (Array.isArray(data?.words) ? data.words : []).map(w => ({ word: String(w?.word || '').trim(), start: Number(w?.start) || 0, end: Number(w?.end) || 0 })).filter(w => w.word),
        segments: (Array.isArray(data?.segments) ? data.segments : [])
          .filter(sg => !(Number(sg?.no_speech_prob) > 0.72 && Number(sg?.avg_logprob ?? 0) < -0.9))
          .map(sg => ({ text: String(sg?.text || '').trim(), start: Number(sg?.start) || 0, end: Number(sg?.end) || 0 })).filter(sg => sg.text),
      } : {}),
    };
  } catch (e) {
    return { ok: false, status: 502, error: `Groq STT non raggiungibile: ${e?.message || e}` };
  }
}
