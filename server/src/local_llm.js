// Modello locale del Capo (PC con RTX 5070, o un server dedicato in futuro).
// Regola (Alessio, 26/11/2026): quando il SUO server locale è acceso risponde SOLO quello;
// i modelli cloud gratuiti si usano unicamente quando il server locale è spento o non risponde.
//
// Il Worker Cloudflare non vede la rete di casa (127.0.0.1 / 192.168.x): il server locale si raggiunge
// tramite un indirizzo pubblico https, cioè il Cloudflare Tunnel già usato per LOCAL_BRAIN_URL.
//
// Secrets del Worker:
//   LOCAL_BRAIN_URL  https://….trycloudflare.com  → kestra_core.brain_server (usa /health e /v1/chat/completions)
//   LOCAL_LLM_URL    (facoltativo) base OpenAI-compatibile esposta da un tunnel, es. https://ollama.miodominio.it/v1
//                    (Ollama, LM Studio, vLLM, llama.cpp). Se c'è, ha la precedenza su LOCAL_BRAIN_URL.
//   LOCAL_LLM_MODEL  (facoltativo) nome del modello da chiedere, es. "qwen2.5:14b". Default "kestra-local".
//   LOCAL_LLM_TOKEN  (facoltativo) token Bearer del server locale. Default JARVIS_TOKEN.
//   LOCAL_LLM_CTX    (facoltativo) finestra di contesto in token. Default 4000 (vedi LOCAL_CTX_DEFAULT).
//   LOCAL_ONLY       "0" per spegnere la regola (il locale non viene più usato dal router).

import { kvGet } from './db.js';

const UP_TTL = 30_000;      // un controllo riuscito vale 30 s
const DOWN_TTL = 20_000;    // spento: si riprova dopo 20 s
const FAIL_PAUSE = 60_000;  // una risposta fallita: un minuto ai cloud, poi si ricontrolla
const HEALTH_TIMEOUT = 3_000;

// Stato tenuto in memoria dell'isolate, mai nel database: niente scritture su Cloudflare per un controllo.
let cache = { base: '', up: false, until: 0, mode: '', model: '', lastError: '', checkedAt: 0 };
export function resetLocalCache() { cache = { base: '', up: false, until: 0, mode: '', model: '', lastError: '', checkedAt: 0 }; }

const PRIVATE_HOST = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|0\.0\.0\.0|\[?::1\]?)/i;
function publicUrl(u) {
  const s = String(u || '').trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(s)) return '';
  const host = s.replace(/^https?:\/\//i, '').split(/[/:]/)[0];
  return PRIVATE_HOST.test(host) ? '' : s; // un indirizzo di casa il Worker non lo raggiunge mai
}

/**
 * Il tunnel gratuito (trycloudflare) cambia indirizzo a ogni avvio: il PC lo comunica da solo con
 * POST /api/local-brain (kestra_core/tunnel_kestra.py) e qui vince sull'eventuale secret LOCAL_BRAIN_URL.
 */
export const REGISTER_MAX_AGE = 30 * 86400_000;
export function registeredUrl(db, ms = Date.now()) {
  try {
    const r = kvGet(db, 'localBrainUrl', null);
    const url = publicUrl(r?.url);
    return url && url.startsWith('https://') && ms - Number(r.at || 0) < REGISTER_MAX_AGE ? url : '';
  } catch { return ''; }
}
export function withLocalUrl(db, env, ms = Date.now()) {
  const url = registeredUrl(db, ms);
  return url && url !== env?.LOCAL_BRAIN_URL ? { ...env, LOCAL_BRAIN_URL: url } : env;
}
export function validTunnelUrl(u) {
  const url = publicUrl(u);
  return url.startsWith('https://') ? url : '';
}

/** Base OpenAI-compatibile ("…/v1") del modello locale, oppure '' se non configurato. */
export function localBase(env) {
  const direct = publicUrl(env?.LOCAL_LLM_URL);
  if (direct) return direct;
  const brain = publicUrl(env?.LOCAL_BRAIN_URL);
  return brain && brain.startsWith('https://') ? `${brain}/v1` : '';
}
const viaBrain = (env) => !publicUrl(env?.LOCAL_LLM_URL) && !!localBase(env);

export function localEnabled(env) {
  return String(env?.LOCAL_ONLY ?? '1').trim() !== '0' && !!localBase(env);
}

// Diagnosi 27/11 sulla RTX 5070 (12 GB, Qwen2.5-VL-7B 4-bit): 3.200 token in 4,5 s, 6.400 in 91 s, 9.500 → CUDA
// out of memory. Con 16000 ogni chat vera (il nucleo di Kestra da solo è ~4.000 token) superava la soglia: il PC
// andava in errore e rispondevano i cloud. 4000 → contesto ~6.000 token in tutto, dentro quello che la scheda regge.
export const LOCAL_CTX_DEFAULT = 4000;
export const LOCAL_MAX_TOKENS = 900;

export function localModel(env) {
  const ctx = Number(env?.LOCAL_LLM_CTX);
  return {
    provider: 'local', model: String(env?.LOCAL_LLM_MODEL || cache.model || 'kestra-local').trim(),
    tiers: ['fast', 'smart', 'vision', 'deep'], ctx: Number.isFinite(ctx) && ctx > 2000 ? ctx : LOCAL_CTX_DEFAULT,
    free: true, prio: 0, q: 6,
  };
}
export const localKey = (env) => `local/${localModel(env).model}`;
export const isLocalKey = (key) => String(key || '').startsWith('local/');

function authHeaders(env) {
  const token = String(env?.LOCAL_LLM_TOKEN || env?.JARVIS_TOKEN || '').trim();
  return token ? { authorization: `Bearer ${token}` } : {};
}

async function timed(fetchFn, url, opts, ms) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try { return await fetchFn(url, { ...opts, signal: controller.signal }); } finally { clearTimeout(timer); }
}

/**
 * Il server locale è acceso e ha un modello vero caricato?
 * brain_server: GET /health → { ok, mode } (mode "mock" = nessun modello: non conta come acceso).
 * Altri server OpenAI-compatibili: GET /models.
 */
export async function isLocalUp(env, fetchFn = fetch, ms = Date.now()) {
  const base = localBase(env);
  if (!base) return false;
  if (cache.base === base && cache.until > ms) return cache.up;
  let up = false, mode = '', model = '', err = '';
  try {
    if (viaBrain(env)) {
      const res = await timed(fetchFn, `${base.replace(/\/v1$/, '')}/health`, { headers: { accept: 'application/json' } }, HEALTH_TIMEOUT);
      const data = res && res.ok ? await res.json().catch(() => null) : null;
      mode = String(data?.mode || '');
      model = String(data?.model_id || '');
      up = !!data?.ok && (data.llm_ready !== undefined ? !!data.llm_ready : mode !== 'mock');
      if (!up) err = data ? (data.ok ? 'acceso ma senza modello caricato (modalità mock)' : 'health non ok') : `health ${res?.status || 'rete'}`;
    } else {
      const res = await timed(fetchFn, `${base}/models`, { headers: { accept: 'application/json', ...authHeaders(env) } }, HEALTH_TIMEOUT);
      up = !!res && res.ok;
      if (up) {
        const data = await res.json().catch(() => null);
        model = String(data?.data?.[0]?.id || '');
      } else err = `models ${res?.status || 'rete'}`;
    }
  } catch (e) {
    err = e?.name === 'AbortError' ? 'non risponde (timeout)' : String(e?.message || e).slice(0, 160);
  }
  cache = { base, up, until: ms + (up ? UP_TTL : DOWN_TTL), mode, model: model || cache.model, lastError: up ? '' : err, checkedAt: ms };
  return up;
}

/** Il server locale ha appena fallito una risposta: per un minuto lavorano i cloud. */
export function markLocalDown(ms, error = '', pause = FAIL_PAUSE) {
  cache = { ...cache, up: false, until: ms + pause, lastError: String(error || '').slice(0, 200) };
}

/** Il modello locale sa leggere le immagini? (brain_server solo in modalità "vision"). */
export function localCanSee(env) {
  return !viaBrain(env) || cache.mode === 'vision' || cache.mode === 'openai-proxy';
}

/** Chiamata OpenAI-compatibile al modello locale. Stessa forma di risposta di router.callProvider. */
export async function callLocal(env, fetchFn, messages, { maxTokens = 1200, temperature = 0.4, timeoutMs = 60_000 } = {}) {
  const base = localBase(env);
  if (!base) return { ok: false, status: 0, error: 'non configurato' };
  try {
    const res = await timed(fetchFn, `${base}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json', ...authHeaders(env) },
      body: JSON.stringify({ model: localModel(env).model, messages, max_tokens: Math.min(maxTokens, LOCAL_MAX_TOKENS), temperature: maxTokens <= 20 ? 0.2 : temperature, stream: false }),
    }, timeoutMs);
    const raw = await res.text();
    let data = null;
    try { data = JSON.parse(raw); } catch { /* corpo non JSON */ }
    if (!res.ok) return { ok: false, status: res.status, error: String(data?.error?.message || data?.error || raw || '').slice(0, 200) };
    const msg = data?.choices?.[0]?.message;
    const text = Array.isArray(msg?.content) ? msg.content.map(c => c?.text || '').join('\n') : String(msg?.content || '');
    if (!text.trim()) return { ok: false, status: 502, error: 'risposta vuota' };
    return { ok: true, text, tokens: data?.usage?.total_tokens || 0 };
  } catch (e) {
    return { ok: false, status: 0, error: e?.name === 'AbortError' ? 'timeout' : String(e?.message || e).slice(0, 200) };
  }
}

/** Per Impostazioni e diagnostica: com'è il server locale adesso (senza fare richieste). */
export function localStatus(env, ms = Date.now()) {
  return {
    configured: !!localBase(env), enabled: localEnabled(env), via: viaBrain(env) ? 'brain_server' : (localBase(env) ? 'openai' : ''),
    up: cache.up && cache.until > ms, mode: cache.mode, model: localModel(env).model,
    lastError: cache.lastError, checkedSecAgo: cache.checkedAt ? Math.round((ms - cache.checkedAt) / 1000) : null,
  };
}
