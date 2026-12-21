// Router dei modelli: sceglie il modello giusto per ogni richiesta e cambia provider
// PRIMA che i limiti gratuiti finiscano, senza perdere la sessione (che vive nel nostro database).

import { PROVIDERS, DEFAULT_MODELS, RETIRED_MODELS, modelKey, sanitizeModels } from './models.js';
import { kvGet, logEvent } from './db.js';
import { nowIso } from './clock.js';
import * as local from './local_llm.js';

/** Sopra questa quota di un limite il modello viene messo in fondo alla lista (cambio anticipato). */
export const SWITCH_AT = 0.8;
const MINUTE = 60_000;

// Margine del 15%: italiano, JSON e codice pesano più di 3,5 caratteri per token, e sforare il TPM costa un 429.
export const estimateTokens = (text) => Math.ceil(String(text || '').length / 3.5 * 1.15);
export function messagesTokens(messages) {
  let n = 0;
  for (const m of messages) {
    if (typeof m.content === 'string') n += estimateTokens(m.content) + 4;
    else for (const part of m.content) n += part.type === 'text' ? estimateTokens(part.text) : 800;
  }
  return n;
}

export function loadModels(db) {
  // Un elenco personalizzato salvato prima del 28/11 aveva i limiti sbagliati di Gemini e modelli morti: i limiti
  // veri del catalogo vincono sempre (sono quelli dei provider, non una preferenza) e i modelli ritirati spariscono.
  const byKey = new Map(DEFAULT_MODELS.map(m => [modelKey(m), m]));
  const custom = sanitizeModels(kvGet(db, 'models', null)).filter(m => !RETIRED_MODELS.has(modelKey(m))).map(m => {
    const d = byKey.get(modelKey(m));
    return d ? { ...m, rpm: d.rpm, rpd: d.rpd, tpm: d.tpm, tpd: d.tpd } : m;
  });
  if (!custom.length) return DEFAULT_MODELS;
  // Un elenco personalizzato salvato prima non deve far perdere i modelli aggiunti dopo nel catalogo
  // (quelli con "added"): si aggiungono in coda, a meno che il Capo li abbia tolti di proposito.
  const have = new Set(custom.map(modelKey));
  const removed = new Set(kvGet(db, 'modelsRemoved', []));
  return [...custom, ...DEFAULT_MODELS.filter(m => m.added && !have.has(modelKey(m)) && !removed.has(modelKey(m)))];
}

const minuteBucket = (ms) => 'm:' + new Date(ms).toISOString().slice(0, 16);
const dayBucket = (ms) => 'd:' + new Date(ms).toISOString().slice(0, 10);

function usageOf(db, key, ms) {
  const row = (b) => db.get('SELECT requests, tokens FROM usage WHERE model_key = ? AND bucket = ?', key, b) || { requests: 0, tokens: 0 };
  return { minute: row(minuteBucket(ms)), day: row(dayBucket(ms)) };
}

function addUsage(db, key, ms, tokens) {
  for (const b of [minuteBucket(ms), dayBucket(ms)]) {
    db.run('INSERT INTO usage (model_key, bucket, requests, tokens) VALUES (?, ?, 1, ?) ON CONFLICT(model_key, bucket) DO UPDATE SET requests = requests + 1, tokens = tokens + excluded.tokens', key, b, tokens);
  }
  // Pulizia: i contatori al minuto servono solo per pochi minuti, quelli al giorno per qualche settimana.
  db.run("DELETE FROM usage WHERE (bucket LIKE 'm:%' AND bucket < ?) OR (bucket LIKE 'd:%' AND bucket < ?)", minuteBucket(ms - 10 * MINUTE), dayBucket(ms - 40 * 86400_000));
}

/** Quota consumata (0..1+) rispetto al limite più vicino all'esaurimento. */
export function loadFraction(m, usage, extraTokens = 0) {
  const parts = [];
  if (m.rpm) parts.push((usage.minute.requests + 1) / m.rpm);
  if (m.rpd) parts.push((usage.day.requests + 1) / m.rpd);
  if (m.tpm) parts.push((usage.minute.tokens + extraTokens) / m.tpm);
  if (m.tpd) parts.push((usage.day.tokens + extraTokens) / m.tpd);
  return parts.length ? Math.max(...parts) : 0;
}

function stateOf(db, key) {
  return db.get('SELECT * FROM model_state WHERE model_key = ?', key) || { model_key: key, blocked_until: 0, fails: 0, last_error: '', low_until: 0 };
}
function saveState(db, s, ms) {
  db.run(`INSERT INTO model_state (model_key, blocked_until, fails, last_error, low_until, updated) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(model_key) DO UPDATE SET blocked_until = excluded.blocked_until, fails = excluded.fails, last_error = excluded.last_error, low_until = excluded.low_until, updated = excluded.updated`,
    s.model_key, s.blocked_until, s.fails, String(s.last_error || '').slice(0, 300), s.low_until, ms);
}

/** Modelli ad alta capacità (70B–405B, Pro, Coder, R1): preferiti sui compiti architetturali e multi-agente complessi. */
export const isHeavyModel = (m) => /(ultra|550b|glm-5|pro-preview|2\.5-pro|minimax|405b|235b|120b|large|deepseek-r1|coder|codestral|gpt-4\.1$)/i.test(m.model);

/** Legge un PDF nativamente tramite Gemini generateContent (supporta sia PDF testuali sia scansioni). */
export async function readPdfWithGemini(env, fetchFn, pdfBase64, promptText) {
  readPdfWithGemini.lastError = '';
  if (!pdfBase64) { readPdfWithGemini.lastError = 'file vuoto'; return null; }
  if (!env.GEMINI_API_KEY) { readPdfWithGemini.lastError = 'manca la chiave Gemini'; return null; }
  // Anche i "lite": se la quota dei flash è finita, leggere un PDF lo sanno fare comunque.
  const models = ['gemini-flash-latest', 'gemini-3.8-flash', 'gemini-2.5-flash', 'gemini-flash-lite-latest', 'gemini-3.5-flash-lite'];
  const errors = [];
  for (const model of models) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY)}`;
      const res = await fetchFn(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          contents: [{
            role: 'user',
            parts: [
              { inline_data: { mime_type: 'application/pdf', data: pdfBase64 } },
              { text: promptText || 'Estrai e trascrivi tutto il testo e i dati principali di questo PDF in italiano.' },
            ],
          }],
        }),
      });
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        errors.push(`${model}: ${res.status} ${(/"message"\s*:\s*"([^"]{0,140})/.exec(body) || [])[1] || ''}`.trim());
        continue;
      }
      const data = await res.json();
      const text = (data?.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('\n').trim();
      if (text) return text;
      errors.push(`${model}: risposta vuota${data?.promptFeedback?.blockReason ? ' (' + data.promptFeedback.blockReason + ')' : ''}`);
    } catch (e) { errors.push(`${model}: ${e.message}`); }
  }
  readPdfWithGemini.lastError = errors.slice(-3).join(' · ').slice(0, 400);
  return null;
}

/**
 * Ordina i candidati per una richiesta.
 * Ritorna [{ model, key, status: 'ok' | 'near' , load }] dal migliore al peggiore; esclude i bloccati.
 */
/** Token di contesto che buildMessages può usare con questo modello (stessa regola: 55% della finestra, 80% del TPM). */
export function liveBudget(m) {
  const tpmCap = m.tpm ? Math.max(2500, Math.floor(m.tpm * 0.80)) : 48000;
  return Math.max(1500, Math.min(m.ctx * 0.55, 48000, tpmCap));
}
/** Sotto questo budget il nucleo (~4.300 token) lascia fuori diario, regole e scambi: il modello risponde alla cieca. */
export const ROOMY_BUDGET = 9000;

/** Modelli piccoli o "lite": veloci per chiacchierare, ma deboli nel JSON delle azioni (promettono e non fanno). */
export const isLiteModel = (m) => /(lite|instant|[-/]8b\b|[-/]20b\b|(?<![a-z])mini\b|nano|small)/i.test(m.model);

/**
 * best: compito in background, il tempo conta poco e la qualità tutto. Si ordina per qualità (q) e
 *   si ammettono anche i modelli "deep" (lenti ma fortissimi), che la chat dal vivo non usa mai.
 * avoid: modelli da provare per ultimi (es. quello che ha appena sbagliato un passo: serve un secondo parere).
 */
export function rank(db, env, { tier, needsVision = false, promptTokens = 0, preferKey = '', needsActions = false, best = false, avoid = [], ms }) {
  const out = [];
  const avoidSet = new Set(avoid || []);
  for (const m of loadModels(db)) {
    const p = PROVIDERS[m.provider];
    if (!p || !env[p.env]) continue;
    const tierOk = needsVision ? m.tiers.includes('vision')
      : best && tier !== 'fast' ? (m.tiers.includes('deep') || m.tiers.includes('smart'))
      : m.tiers.includes(tier);
    if (!tierOk) continue;
    if (promptTokens > m.ctx * 0.9) continue; // il contesto non entra in questo modello
    if (m.tpm && promptTokens > m.tpm * 0.85) continue; // buildMessages taglia già sotto l'80% del TPM: evita solo di sforare con l'output
    const key = modelKey(m);
    const st = stateOf(db, key);
    if (st.blocked_until > ms) continue;
    const load = loadFraction(m, usageOf(db, key, ms), promptTokens);
    if (load > 1) continue; // limite locale già raggiunto: aspetta il prossimo minuto/giorno
    const near = load >= SWITCH_AT || st.low_until > ms;
    out.push({ model: m, key, status: near ? 'near' : 'ok', load });
  }
  // La "coerenza" col modello della sessione non vale per i modelli lite: altrimenti, dopo un solo timeout
  // del modello buono, la chat resta incollata per sempre al modello più debole.
  const score = (c) => (c.status === 'near' ? 1000 : 0) + (c.model.free ? 0 : 500)
    + (avoidSet.has(c.key) ? 100 : 0)
    + (best ? (10 - (c.model.q || 5)) * 2 + (isLiteModel(c.model) ? 6 : 0) + c.model.prio / 100 : 0)
    + (best ? 0 : scoreLive(c));
  // Bonus moderato (-0.4 = 4 punti di prio): mantiene coerenza tra modelli vicini, ma NON intrappola la chat
  // per sempre su un modello di ripiego (es. gpt-oss-120b prio 21) quando torna sano Gemini (prio 10) o Qwen (prio 15).
  const scoreLive = (c) => (c.key === preferKey && !isLiteModel(c.model) ? -0.4 : 0)
    + (tier === 'smart' && isHeavyModel(c.model) ? -1.2 : 0)
    + ((needsActions || tier === 'smart') && isLiteModel(c.model) ? 4 : 0)
    // Contesto stretto (Groq gratis: 6-7.500 token al minuto → budget 4.800-6.000): il nucleo da ~4.300 token lo riempie
    // e restano fuori diario, profilo, regole e scambi (backup 21/12: "history 0", kcal sbagliate, "dammi l'id del pasto").
    // Solo ultima riserva: dopo tutti i modelli sani con spazio, prima di quelli vicini al limite.
    + (liveBudget(c.model) < ROOMY_BUDGET ? 30 : 0)
    + c.model.prio / 10;
  // Tra i modelli sani preferisce quello già in uso nella sessione (coerenza) e i modelli ad alta capacità su smart.
  return out.sort((a, b) => score(a) - score(b));
}

function toAnthropic(model, messages, maxTokens) {
  const system = messages.filter(m => m.role === 'system').map(m => m.content).join('\n\n');
  const rest = messages.filter(m => m.role !== 'system').map(m => ({
    role: m.role,
    content: typeof m.content === 'string' ? m.content : m.content.map(part => part.type === 'text'
      ? { type: 'text', text: part.text }
      : { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: String(part.image_url.url).replace(/^data:image\/\w+;base64,/, '') } }),
  }));
  return { model, max_tokens: maxTokens, system, messages: rest };
}

/** Modelli che "pensano" prima di rispondere: il pensiero consuma max_tokens, quindi serve margine
 * (altrimenti la risposta arriva vuota) e, dove si può, si chiede un pensiero breve per restare veloci. */
export const thinks = (m) => /(gpt-oss|deepseek-reasoner|deepseek-r1|thinking|qwq|gemini-(?!.*lite))/i.test(m.model);
const TIMEOUT_MS = { fast: 14_000, smart: 30_000, vision: 35_000 };

/** Workers AI tramite il binding env.AI: niente chiavi, niente fetch. Accetta sia risposte {response} sia stile OpenAI. */
async function callWorkersAI(env, m, messages, maxTokens, timeoutMs, plain = false) {
  const text = (part) => (typeof part === 'string' ? part : (part || []).filter(x => x.type === 'text').map(x => x.text).join('\n'));
  const input = { messages: messages.map(x => ({ role: x.role, content: text(x.content) })), max_tokens: maxTokens + 1500, temperature: 0.4 };
  if (!plain) input.reasoning_effort = 'low'; // il default di alcuni modelli è "xhigh": lentissimo e consuma neuroni
  let timer;
  try {
    const data = await Promise.race([
      env.AI.run(m.model, input),
      new Promise((_, rej) => { timer = setTimeout(() => rej(Object.assign(new Error('timeout'), { name: 'AbortError' })), timeoutMs); }),
    ]);
    const msg = data?.choices?.[0]?.message;
    const out = typeof data?.response === 'string' ? data.response : (typeof msg?.content === 'string' ? msg.content : '');
    if (!out.trim()) return { ok: false, status: 502, error: 'risposta vuota', headers: null };
    return { ok: true, text: out, tokens: data?.usage?.total_tokens || 0, headers: null };
  } catch (e) {
    const err = String(e?.message || e);
    if (!plain && /reasoning|unknown|invalid|schema/i.test(err)) return callWorkersAI(env, m, messages, maxTokens, timeoutMs, true);
    const status = e?.name === 'AbortError' ? 0 : /429|limit|neuron|quota|exceed/i.test(err) ? 429 : /not found|no such model|5007|unknown model/i.test(err) ? 404 : 500;
    return { ok: false, status, error: status === 0 ? 'timeout' : err.slice(0, 300), headers: null };
  } finally { clearTimeout(timer); }
}

async function callProvider(fetchFn, env, m, messages, maxTokens, tier = 'smart', plain = false, timeoutMs = 0, temperature = 0.4) {
  const p = PROVIDERS[m.provider];
  if (p.kind === 'cfai') return callWorkersAI(env, m, messages, maxTokens, timeoutMs || TIMEOUT_MS[tier] || 45_000);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs || TIMEOUT_MS[tier] || 45_000);
  try {
    const anth = p.kind === 'anthropic';
    const reasoning = !anth && !plain && thinks(m);
    // Classificatori SI/NO (pochi token) freddi; la chat dal vivo chiede 0.65 per un tono più vivo,
    // tutto il resto (codice, passi su telefono/PC, compiti, revisore) resta a 0.4 per non perdere precisione.
    const temp = maxTokens <= 20 ? 0.2 : temperature;
    const payload = anth ? toAnthropic(m.model, messages, maxTokens)
      : { model: m.model, messages, max_tokens: maxTokens + (thinks(m) ? 1500 : 0), temperature: temp, ...(reasoning ? { reasoning_effort: 'low' } : {}) };
    const res = await fetchFn(p.url, {
      method: 'POST',
      signal: controller.signal,
      headers: anth
        ? { 'content-type': 'application/json', 'x-api-key': env[p.env], 'anthropic-version': '2023-06-01' }
        : { 'content-type': 'application/json', authorization: `Bearer ${env[p.env]}` },
      body: JSON.stringify(payload),
    });
    const raw = await res.text();
    let data = null;
    try { data = JSON.parse(raw); } catch { /* corpo non JSON */ }
    if (!res.ok) {
      // Il provider non accetta "reasoning_effort": si riprova una volta senza, invece di perdere il modello.
      if (reasoning && (res.status === 400 || res.status === 422)) { clearTimeout(timer); return callProvider(fetchFn, env, m, messages, maxTokens, tier, true, timeoutMs, temperature); }
      return { ok: false, status: res.status, error: (data?.error?.message || data?.message || raw || '').toString().slice(0, 300), headers: res.headers };
    }
    const msg = data?.choices?.[0]?.message;
    const rawContent = Array.isArray(msg?.content)
      ? msg.content.map(c => c?.text || '').join('\n')
      : (typeof msg?.content === 'string' ? msg.content : '');
    const text = anth
      ? (data?.content || []).filter(c => c.type === 'text').map(c => c.text).join('\n')
      : (rawContent || (typeof msg?.reasoning_content === 'string' ? msg.reasoning_content : ''));
    const tokens = anth ? (data?.usage?.input_tokens || 0) + (data?.usage?.output_tokens || 0) : (data?.usage?.total_tokens || 0);
    if (!text.trim()) return { ok: false, status: 502, error: 'risposta vuota', headers: res.headers };
    return { ok: true, text, tokens, headers: res.headers };
  } catch (e) {
    return { ok: false, status: 0, error: e?.name === 'AbortError' ? 'timeout' : String(e?.message || e), headers: null };
  } finally {
    clearTimeout(timer);
  }
}

/** Legge le intestazioni "x-ratelimit-*": se resta meno del 20% il modello passa in fondo per un minuto. */
function nearLimitFromHeaders(headers) {
  if (!headers) return false;
  for (const kind of ['requests', 'tokens']) {
    const rem = Number(headers.get(`x-ratelimit-remaining-${kind}`));
    const lim = Number(headers.get(`x-ratelimit-limit-${kind}`));
    if (Number.isFinite(rem) && Number.isFinite(lim) && lim > 0 && rem / lim < 1 - SWITCH_AT) return true;
  }
  return false;
}

/** Millisecondi fino al prossimo azzeramento delle quote giornaliere di Google (mezzanotte del Pacifico ≈ 08:00 UTC). */
export function untilDailyReset(ms) {
  const d = new Date(ms);
  let next = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 8, 5);
  if (next <= ms) next += 86400_000;
  return next - ms;
}

function blockFor(status, error, fails, headers, ms = Date.now()) {
  const retryAfter = Number(headers?.get?.('retry-after'));
  // Quota del GIORNO finita (Gemini: "...PerDay..."): riprovare ogni pochi minuti costa solo tentativi persi.
  if (status === 429 && /per\s*day|perday|daily|requests?\s+per\s+day/i.test(String(error || ''))) return untilDailyReset(ms);
  if (status === 429) return Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter * 1000, 6 * 3600_000) : Math.min(MINUTE * 2 ** fails, 6 * 3600_000);
  if (status === 401 || status === 403) return 6 * 3600_000;                 // chiave non valida
  if (status === 402) return 12 * 3600_000;                                  // crediti esauriti
  if (status === 404 || status === 410 || (status === 400 && /model/i.test(error))) return 24 * 3600_000; // modello ritirato o non più gratuito
  if (status === 400 || status === 413) return 0;                            // richiesta non adatta a questo modello: prova il prossimo, senza bloccarlo
  // 5xx, timeout, risposta vuota: interruttore con attesa che raddoppia (30 s, 1, 2, 4… fino a 30 min),
  // così un modello che continua a non rispondere non fa perdere 14 secondi a ogni messaggio.
  return Math.min(30_000 * 2 ** Math.min(fails, 6), 30 * MINUTE);
}

/**
 * Esegue una richiesta provando i modelli in ordine.
 * build(model) → messages: il contesto viene ricostruito per la finestra di ogni modello provato.
 */
export async function chat(db, env, { tier = 'fast', needsVision = false, preferKey = '', needsActions = false, best = false, avoid = [], timeoutMs = 0, build, maxTokens = 1200, temperature = 0.4, fetchFn = fetch, now = Date.now, tz, cloudOnly = false }) {
  const tried = [];
  // Server locale del Capo acceso → risponde SOLO lui (regola del 26/11/2026). I cloud solo se è spento,
  // se non risponde, o per le foto quando il locale non ha la visione.
  // cloudOnly: la domanda arriva DAL server locale (cervello di supporto): rimandarla lì sarebbe un giro a vuoto.
  if (!cloudOnly && local.localEnabled(env)) {
    const ms = now();
    if (await local.isLocalUp(env, fetchFn, ms) && (!needsVision || local.localCanSee(env))) {
      const m = local.localModel(env);
      const messages = build(m);
      const wait = timeoutMs || (best ? 180_000 : (needsVision || tier === 'smart') ? 90_000 : 60_000);
      const res = await local.callLocal(env, fetchFn, messages, { maxTokens, temperature, timeoutMs: wait });
      if (res.ok) return { text: res.text, key: local.localKey(env), model: m, switched: false, tried, local: true };
      // Spento, timeout o errore del server: un minuto ai cloud. Richiesta non adatta (4xx, es. foto a un
      // modello senza visione): solo questa volta ai cloud, il locale resta il primo per le prossime.
      // 401/403: il PC chiede un token diverso da JARVIS_TOKEN (es. token cambiato solo sul Worker): ogni
      // messaggio farebbe un giro a vuoto verso il PC. Pausa lunga e motivo chiaro in Impostazioni.
      if (res.status === 401 || res.status === 403) local.markLocalDown(ms, `${res.status} token diverso tra PC e server: aggiorna server_token in desktop/config.local.json del PC che fa girare il cervello`, 10 * 60_000);
      else if (!res.status || res.status >= 500) local.markLocalDown(ms, `${res.status || 'rete'} ${res.error}`);
      tried.push(`${local.localKey(env)}: ${res.status || 'rete'} ${res.error}`.slice(0, 160));
      logEvent(db, nowIso(ms, tz), 'switch', `server locale non ha risposto (${res.status || 'rete'} ${res.error}): rispondono i modelli cloud`);
    }
  }
  const attempted = new Set();
  for (let round = 0; round < 8; round++) {
    const ms = now();
    let candidates = rank(db, env, { tier, needsVision, preferKey, needsActions, best, avoid, ms }).filter(c => !attempted.has(c.key));
    if (!candidates.length && tier === 'smart' && !needsVision) {
      candidates = rank(db, env, { tier: 'fast', needsVision, preferKey, needsActions, best, avoid, ms }).filter(c => !attempted.has(c.key));
    }
    if (!candidates.length) break;
    const c = candidates[0];
    attempted.add(c.key);
    const messages = build(c.model);
    const promptTokens = messagesTokens(messages);
    if (promptTokens > c.model.ctx * 0.9) { tried.push(`${c.key}: contesto troppo grande`); continue; }
    if (loadFraction(c.model, usageOf(db, c.key, ms), promptTokens) > 1) { tried.push(`${c.key}: limite token`); continue; }

    // Un modello "deep" pensa a lungo: in background gli si concede più tempo.
    const slow = best && c.model.tiers.includes('deep') && !c.model.tiers.includes('fast');
    const res = await callProvider(fetchFn, env, c.model, messages, maxTokens, needsVision ? 'vision' : tier, false, timeoutMs || (slow ? 120_000 : best ? 60_000 : 0), temperature);
    const st = stateOf(db, c.key);
    if (res.ok) {
      addUsage(db, c.key, ms, res.tokens || promptTokens + estimateTokens(res.text));
      st.fails = 0; st.last_error = '';
      st.low_until = nearLimitFromHeaders(res.headers) ? ms + MINUTE : 0;
      saveState(db, st, ms);
      const switched = !!preferKey && preferKey !== c.key;
      if (switched) logEvent(db, nowIso(ms, tz), 'switch', `${preferKey} → ${c.key}${tried.length ? ' (' + tried.join('; ') + ')' : ' (cambio anticipato: limite vicino o modello in pausa)'}`);
      return { text: res.text, key: c.key, model: c.model, switched, tried };
    }
    addUsage(db, c.key, ms, 0);
    st.fails = (st.fails || 0) + 1;
    st.last_error = `${res.status} ${res.error}`;
    st.blocked_until = ms + blockFor(res.status, res.error, st.fails - 1, res.headers, ms);
    saveState(db, st, ms);
    tried.push(`${c.key}: ${res.status || 'rete'} ${res.error}`.slice(0, 160));
  }
  const configured = Object.values(PROVIDERS).some(p => env[p.env]);
  const err = new Error(configured
    ? 'Tutti i modelli sono momentaneamente esauriti o non raggiungibili. Riprova tra poco.'
    : 'Nessuna chiave API configurata sul server: aggiungi almeno GEMINI_API_KEY.');
  err.tried = tried;
  throw err;
}

/** Stato dei modelli per la pagina Impostazioni. */
export function status(db, env, ms) {
  return loadModels(db).map(m => {
    const key = modelKey(m);
    const st = stateOf(db, key);
    const u = usageOf(db, key, ms);
    return {
      key, provider: m.provider, model: m.model, tiers: m.tiers, free: m.free, prio: m.prio, q: m.q || 0, ctx: m.ctx,
      configured: !!env[PROVIDERS[m.provider].env], envName: PROVIDERS[m.provider].env,
      load: Math.round(loadFraction(m, u) * 100), requestsToday: u.day.requests, tokensToday: u.day.tokens,
      limits: { rpm: m.rpm, rpd: m.rpd, tpm: m.tpm, tpd: m.tpd },
      blockedForSec: st.blocked_until > ms ? Math.round((st.blocked_until - ms) / 1000) : 0, lastError: st.last_error,
    };
  });
}

/** Sceglie il livello in base alla richiesta, senza spendere una chiamata a un modello. */
export function classifyTier(text, hasImage = false) {
  if (hasImage) return 'vision';
  const t = String(text || '').toLowerCase();
  const complex = /\b(pianific|organizz|programm|analizz|confront|spiega(mi)? (perch|come)|perch[eé]|strategi|piano (settimanale|mensile|alimentare|di allenamento)|riassum|valuta|progett|ottimizz|calcola(mi)? .*(deficit|perdita)|passo (dopo|per) passo|pro e contro|scrivi(mi)? (un|una|il|la))/.test(t);
  return complex || t.length > 320 ? 'smart' : 'fast';
}
