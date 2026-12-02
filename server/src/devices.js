// Gestore multi-dispositivo di Jarvis (Smartphone Android, PC Desktop Windows/Mac/Linux, Web).
// Ogni dispositivo si registra col server, invia telemetria (CPU, RAM, batteria, app attive)
// e ritira i comandi in coda destinati a lui (aprire programmi, URL, controlli media/sistema, notifiche vocali).

import { PC_TASK_HINT } from './pc_agent.js';
import { kvGet, kvSet } from './db.js';
import * as flows from './flows.js';
import * as hud from './hud.js';

const DEVICES_KEY = 'devicesRegistry';
const QUEUE_KEY = 'devicesQueue';
const HISTORY_KEY = 'devicesHistory';
const ONLINE_TTL_MS = 70_000; // il PC fermo chiede ogni 20 secondi, la finestra ogni 30: restano entrambi "online"

// Il PC manda un battito ogni 2 secondi (anche due programmi insieme): scriverlo ogni volta nel database
// consumava da solo quasi 90.000 scritture al giorno, oltre il limite gratuito di Cloudflare (100.000).
// L'ultimo stato vive in memoria e si salva solo quando cambia qualcosa di importante o ogni 5 minuti.
const PERSIST_MS = 5 * 60_000;
const live = new WeakMap(); // db → Map(id → record più recente)
const delivered = new WeakMap(); // db → Set(id dei comandi già consegnati)
const deliveredOf = (db) => { const k = db.root || db; let s = delivered.get(k); if (!s) { s = new Set(); delivered.set(k, s); } return s; };
const liveOf = (db) => { const k = db.root || db; let m = live.get(k); if (!m) { m = new Map(); live.set(k, m); } return m; };

// Ritmo delle domande del PC ("hai comandi per me?"): ogni 2 secondi quando il Capo sta usando Kestra (3 min),
// ogni 20 quando è tutto fermo. Mantiene le richieste ben sotto il limite gratuito Cloudflare (100.000/giorno).
const ACTIVE_MS = 3 * 60_000;
const FAST_POLL_MS = 2000, IDLE_POLL_MS = 20_000, GUI_POLL_MS = 30_000;
const activeUntil = new WeakMap();
export function markActive(db, nowMs = Date.now()) { activeUntil.set(db.root || db, nowMs + ACTIVE_MS); }
export function isActive(db, nowMs = Date.now()) { return nowMs < (activeUntil.get(db.root || db) || 0); }
export function pollDelay(db, nowMs, { poll = true, delivered = 0 } = {}) {
  if (!poll) return GUI_POLL_MS;
  return delivered || isActive(db, nowMs) ? FAST_POLL_MS : IDLE_POLL_MS;
}

function storedDevices(db) {
  const raw = kvGet(db, DEVICES_KEY, []);
  const mem = liveOf(db);
  const out = raw.map(d => (mem.has(d.id) && Number(mem.get(d.id).lastSeen) > Number(d.lastSeen || 0) ? mem.get(d.id) : d));
  // Un PC appena collegato vive subito in memoria: se il salvataggio non è ancora avvenuto (o le scritture
  // di Cloudflare sono finite per oggi) deve comparire lo stesso, altrimenti "vedi un PC solo".
  const known = new Set(out.map(d => d.id));
  for (const d of mem.values()) if (!known.has(d.id)) out.push(d);
  return out;
}

export function listDevices(db, nowMs = Date.now()) {
  const raw = storedDevices(db);
  return raw.map(d => ({
    ...d,
    online: nowMs - Number(d.lastSeen || 0) <= ONLINE_TTL_MS,
  }));
}

/**
 * Registra o aggiorna lo stato di un dispositivo (heartbeat) e restituisce i comandi in coda per lui.
 */
export function heartbeat(db, payload = {}, nowMs = Date.now()) {
  const id = String(payload.id || payload.kind || 'desktop-main').trim().slice(0, 60);
  const kind = ['desktop', 'android', 'web', 'bot', 'pin'].includes(payload.kind) ? payload.kind : 'desktop';
  const defaultName = kind === 'desktop' ? 'PC Desktop' : kind === 'android' ? 'Smartphone Android' : kind === 'bot' ? 'Kestra Bot' : kind === 'pin' ? 'Kestra Pin' : 'Web';
  const name = String(payload.name || defaultName).trim().slice(0, 80);
  const platform = String(payload.platform || 'Windows').trim().slice(0, 60);
  const metrics = payload.metrics && typeof payload.metrics === 'object' ? {
    cpu: Number(payload.metrics.cpu) || 0,
    ram: Number(payload.metrics.ram) || 0,
    battery: payload.metrics.battery != null ? Number(payload.metrics.battery) : null,
    activeWindow: String(payload.metrics.activeWindow || '').slice(0, 120),
  } : {};
  const apps = Array.isArray(payload.apps) ? payload.apps.map(a => String(a || '').trim().slice(0, 50)).filter(Boolean).slice(0, 120) : undefined;
  const profiles = Array.isArray(payload.profiles) ? payload.profiles.map(p => String(p || '').trim().slice(0, 60)).filter(Boolean).slice(0, 20) : undefined;

  const saved = kvGet(db, DEVICES_KEY, []);
  const list = storedDevices(db);
  // Più PC: ognuno è un dispositivo a sé (id desktop-<nome di Windows>). Il vecchio record unico senza nome
  // ('desktop', 'desktop-main') viene assorbito dal primo PC che si presenta col suo id.
  const legacy = kind === 'desktop' && id !== 'desktop' && id !== 'desktop-main'
    ? list.find(d => d.kind === 'desktop' && (d.id === 'desktop' || d.id === 'desktop-main')) : null;
  const existing = list.find(d => d.id === id) || legacy;
  const idle = payload.metrics && Number.isFinite(Number(payload.metrics.idle)) ? Math.max(0, Number(payload.metrics.idle)) : null;
  const form = ['portatile', 'fisso'].includes(payload.form) ? payload.form : (existing?.form || '');
  const record = {
    id,
    kind,
    name,
    platform,
    ...(form ? { form } : {}),
    metrics: { ...(existing?.metrics || {}), ...metrics },
    apps: apps || existing?.apps || [],
    profiles: profiles || existing?.profiles || [],
    // Il PC sa leggere le finestre e cliccare (desktop/kestra_pc_agent.py): la navigazione dentro le pagine va a lui.
    agent: typeof payload.agent === 'boolean' ? payload.agent : !!existing?.agent,
    lastSeen: nowMs,
    // Ultimo tasto o movimento del mouse su quel PC: serve a capire quale PC stai usando.
    lastInputAt: idle != null ? nowMs - idle * 1000 : Number(existing?.lastInputAt || 0),
    // Il microfono del PC è acceso (lo dice solo il demone; la finestra non lo manda e non lo cambia).
    listening: typeof payload.listening === 'boolean' ? payload.listening : !!existing?.listening,
    // Chrome aperto con l'estensione Kestra Bridge: può pubblicare i post di Centro social dal browser.
    bridge: typeof payload.bridge === 'boolean' ? payload.bridge : !!existing?.bridge,
  };
  liveOf(db).set(record.id, record);
  if (legacy) liveOf(db).delete(legacy.id);
  const before = saved.find(d => d.id === record.id);
  const same = (a, b) => JSON.stringify(a || []) === JSON.stringify(b || []);
  const important = !before || before.name !== record.name || before.platform !== record.platform || before.kind !== record.kind
    || before.form !== record.form || !!before.agent !== record.agent || !same(before.apps, record.apps) || !same(before.profiles, record.profiles);
  if (legacy || important || nowMs - Number(before.lastSeen || 0) >= PERSIST_MS) {
    kvSet(db, DEVICES_KEY, [record, ...list.filter(d => d.id !== record.id && d.id !== legacy?.id)].slice(0, 12));
  }

  // Consegna e svuota i comandi in coda per questo dispositivo (solo se poll !== false, così la GUI non li ruba al demone).
  const shouldPoll = payload.poll !== false;
  const queue = kvGet(db, QUEUE_KEY, []);
  // Comandi già consegnati (anche se la coda non si è potuta svuotare per il limite di scritture): mai due volte.
  const sent = deliveredOf(db);
  const mine = shouldPoll ? queue.filter(c => (c.targetDevice === record.id || c.targetDevice === kind) && !sent.has(c.id)) : [];
  for (const c of mine) sent.add(c.id);
  if (sent.size > 200) sent.delete(sent.values().next().value);
  if (mine.length) {
    const rest = queue.filter(c => !sent.has(c.id));
    kvSet(db, QUEUE_KEY, rest);
    const ids = new Set(mine.map(c => c.id));
    kvSet(db, HISTORY_KEY, kvGet(db, HISTORY_KEY, []).map(h => ids.has(h.id) ? { ...h, status: 'consegnato', deliveredAt: nowMs } : h));
  }

  if (mine.length) markActive(db, nowMs);
  return { device: { ...record, online: true }, commands: mine, nextPollMs: pollDelay(db, nowMs, { poll: shouldPoll, delivered: mine.length }) };
}

const STOPWORDS_APP = new Set(['l', 'la', 'lo', 'le', 'il', 'i', 'gli', 'un', 'una', 'uno', 'per', 'su', 'da', 'in', 'di', 'a', 'e', 'o', 'che', 'con', 'non', 'si', 'no', 'del', 'della', 'dello', 'dei', 'degli', 'delle', 'al', 'alla', 'allo', 'nel', 'nella', 'nello', 'sul', 'sulla', 'sullo']);

// ── Più PC ─────────────────────────────────────────────────────────────────────────────────────────
// L'ultima richiesta (testo + PC da cui arriva) resta in memoria per un minuto e mezzo: i comandi che ne
// nascono vanno al PC nominato ("sul portatile", "sul fisso", il nome del PC) o a quello da cui hai chiesto.
const lastAsk = new WeakMap();
const ASK_MS = 90_000;
export function noteRequest(db, text, deviceId = '', nowMs = Date.now()) {
  lastAsk.set(db.root || db, { text: String(text || '').slice(0, 400), deviceId: String(deviceId || '').slice(0, 60), at: nowMs });
}

const FORM_WORDS = { portatile: /\b(?:portatile|laptop|notebook)\b/i, fisso: /\b(?:fisso|pc\s+fisso|desktop\s+fisso|tower|postazione)\b/i };
const NAME_STOP = new Set(['pc', 'computer', 'desktop', 'il', 'di', 'del', 'mio', 'casa']);

/** Il PC nominato nel testo, tra quelli registrati: per forma (portatile/fisso) o per una parola del nome. */
export function namedDesktop(db, text, nowMs = Date.now()) {
  const t = String(text || '').toLowerCase();
  if (!t) return null;
  const pcs = listDevices(db, nowMs).filter(d => d.kind === 'desktop');
  if (pcs.length < 2) return null;
  for (const [form, re] of Object.entries(FORM_WORDS)) {
    if (!re.test(t)) continue;
    const hit = pcs.filter(d => d.form === form || new RegExp('\\b' + form + '\\b', 'i').test(d.name));
    if (hit.length) return hit.sort((a, b) => Number(b.online) - Number(a.online))[0];
  }
  for (const d of pcs) {
    const words = `${d.name} ${d.id.replace(/^desktop-/, '')}`.toLowerCase().split(/[^a-z0-9àèéìòù]+/).filter(w => w.length >= 3 && !NAME_STOP.has(w));
    if (words.some(w => new RegExp('\\b' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b').test(t))) return d;
  }
  // Come lo scrive il microfono (debug PC 26/11 sera: "aprimi chrome su PC Gideon" per Ghideon, e Chrome si è aperto
  // sul portatile): stesso suono senza h e doppie, oppure una lettera di differenza nei nomi lunghi.
  const said = t.split(/[^a-z0-9àèéìòù]+/).filter(w => w.length >= 4).map(soundOf);
  for (const d of pcs) {
    const words = `${d.name} ${d.id.replace(/^desktop-/, '')}`.toLowerCase().split(/[^a-z0-9àèéìòù]+/).filter(w => w.length >= 4 && !NAME_STOP.has(w)).map(soundOf);
    if (words.some(w => said.some(x => x === w || (w.length >= 5 && editDistance(x, w) <= 1)))) return d;
  }
  return null;
}

function soundOf(w) {
  return String(w).replace(/h/g, '').replace(/[kq]/g, 'c').replace(/y/g, 'i').replace(/(.)\1+/g, '$1');
}

function editDistance(a, b) {
  if (Math.abs(a.length - b.length) > 1) return 2;
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return dp[a.length][b.length];
}

/**
 * A quale PC mandare un comando "per il PC": quello nominato nell'ultima richiesta, poi quello da cui
 * è arrivata la richiesta, poi quello acceso che hai toccato per ultimo. Con un solo PC (o nessuno acceso)
 * resta 'desktop', cioè il primo PC che si collega, come prima.
 */
export function pickDesktop(db, nowMs = Date.now()) {
  const pcs = listDevices(db, nowMs).filter(d => d.kind === 'desktop');
  if (pcs.length < 2) return 'desktop';
  const ask = lastAsk.get(db.root || db);
  if (ask && nowMs - ask.at < ASK_MS) {
    const named = namedDesktop(db, ask.text, nowMs);
    if (named) return named.id;
    if (ask.deviceId && pcs.some(d => d.id === ask.deviceId)) return ask.deviceId;
  }
  const on = pcs.filter(d => d.online);
  if (!on.length) return 'desktop';
  on.sort((a, b) => Number(b.lastInputAt || 0) - Number(a.lastInputAt || 0) || Number(b.lastSeen || 0) - Number(a.lastSeen || 0));
  return on[0].id;
}

/** Il dispositivo scelto dal modello (id esatto, "portatile", nome) → id registrato, oppure il PC giusto. */
function resolveTarget(db, targetDevice, nowMs) {
  const raw = String(targetDevice || 'desktop').trim();
  const low = raw.toLowerCase();
  if (low === 'android' || low === 'web') return low;
  const pcs = listDevices(db, nowMs).filter(d => d.kind === 'desktop');
  if (pcs.some(d => d.id === raw)) return raw;
  if (low === 'desktop' || low === 'pc' || low === 'computer' || !low) return pickDesktop(db, nowMs);
  return namedDesktop(db, raw, nowMs)?.id || pickDesktop(db, nowMs);
}

/** Mette in coda un comando per un dispositivo ('desktop', l'id di un PC o 'android') e lo registra nelle Automazioni. */
/** Un comando che farebbe partire un video in una pagina web (YouTube in Chrome): il video va invece nel player di Kestra. */
export function videoQueryOf(kind, target) {
  const t = String(target || '').trim();
  if (kind === 'play_youtube') return t;
  // "apri YouTube" (app o pagina iniziale): player di Kestra vuoto, pronto per cercare.
  if (kind === 'open_app' && /^you\s*tube$/i.test(t)) return '';
  if (kind === 'open_url' && /^(?:https?:\/\/)?(?:www\.|m\.)?youtube\.com\/?$/i.test(t)) return '';
  if (kind !== 'open_url' && kind !== 'search_web') return null;
  const id = /(?:youtube\.com\/(?:watch\?v=|shorts\/|embed\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/.exec(t)?.[1];
  if (id) return `https://youtu.be/${id}`;
  const q = /youtube\.com\/results\?(?:.*&)?search_query=([^&]+)/.exec(t)?.[1];
  if (q) { try { return decodeURIComponent(q.replace(/\+/g, ' ')); } catch { return q; } }
  if (kind === 'search_web' && /\b(?:video|youtube|trailer)\b/i.test(t)) return t.replace(/\b(?:su\s+)?youtube\b/gi, '').trim();
  return null;
}

/** Video sul PC: finestrella video dell'HUD di Kestra (quello acceso, o quello del PC scelto quando si accende). */
export function videoToPc(db, query, nowMs = Date.now(), music = false) {
  const picked = pickDesktop(db, nowMs);
  const feedTo = hud.pcFeed(db, nowMs) || (picked !== 'desktop' ? picked : 'pc');
  return hud.push(db, feedTo, { type: music ? 'music' : 'video', query: String(query || '').slice(0, 200) }, nowMs);
}

export function enqueueCommand(db, targetDevice, cmd, nowMs = Date.now()) {
  const target = resolveTarget(db, targetDevice, nowMs);
  const kind = String(cmd.kind || 'open_app').slice(0, 30);
  const cmdTarget = String(cmd.target || '').trim().slice(0, 300);
  // Alessio (24/11): i video partono SEMPRE dentro Kestra, mai pagine web di YouTube aperte sul PC.
  const vq = target !== 'android' ? videoQueryOf(kind, cmdTarget) : null;
  if (vq !== null) {
    const ev = videoToPc(db, vq, nowMs);
    return { id: `hud-${ev.id}`, targetDevice: target, kind: 'hud_video', target: vq, createdAt: nowMs };
  }
  if (kind === 'open_app' && (cmdTarget.length < 2 || STOPWORDS_APP.has(cmdTarget.toLowerCase()))) {
    return null;
  }
  const entry = {
    id: `cmd-${nowMs}-${Math.random().toString(36).slice(2, 6)}`,
    targetDevice: target,
    kind,
    target: cmdTarget,
    args: String(cmd.args || '').slice(0, 500),
    say: String(cmd.say || '').slice(0, 240),
    createdAt: nowMs,
  };
  const queue = kvGet(db, QUEUE_KEY, []);
  kvSet(db, QUEUE_KEY, [...queue.slice(-30), entry]);

  const hist = kvGet(db, HISTORY_KEY, []);
  kvSet(db, HISTORY_KEY, [{ ...entry, status: 'queued' }, ...hist].slice(0, 30));

  const label = `${target === 'android' ? 'Telefono' : 'PC'}: ${entry.kind === 'open_app' ? 'Apri ' + entry.target : entry.target}`;
  flows.registerAutoGoal(db, label, nowMs);
  return entry;
}

/** Un PC acceso adesso con Chrome e Kestra Bridge pronti (id del dispositivo, o '' se nessuno). */
export function bridgePc(db, nowMs = Date.now()) {
  const pc = listDevices(db, nowMs).find(d => d.kind === 'desktop' && d.online && d.bridge);
  return pc ? pc.id : '';
}

/** Il PC che riceverà i comandi sa usare le finestre passo passo (agente del PC acceso e aggiornato). */
export function pcAgentReady(db, nowMs = Date.now()) {
  const id = pickDesktop(db, nowMs);
  const pcs = listDevices(db, nowMs).filter(d => d.kind === 'desktop');
  const pc = pcs.find(d => d.id === id) || pcs.find(d => d.online) || pcs[0];
  return !!pc?.agent;
}

/** Esito riportato dal PC dopo aver eseguito un comando (verifica a ciclo chiuso). */
export function reportResult(db, payload = {}, nowMs = Date.now()) {
  const id = String(payload.id || '');
  if (!id) return { ok: false };
  const status = payload.ok === false ? 'errore' : 'eseguito';
  let found = false;
  const hist = kvGet(db, HISTORY_KEY, []).map(h => {
    if (h.id !== id) return h;
    found = true;
    return { ...h, status: payload.end === 'ask' ? 'domanda' : status, error: String(payload.error || '').slice(0, 200), say: String(payload.say || '').slice(0, 300), after: String(payload.activeWindow || '').slice(0, 120), doneAt: nowMs };
  });
  if (found) kvSet(db, HISTORY_KEY, hist);
  return { ok: found };
}

const STATUS_LABEL = { queued: 'IN CODA, il PC non l\'ha ancora preso', consegnato: 'consegnato, esito non ancora noto', eseguito: 'eseguito', errore: 'FALLITO', domanda: 'FERMO IN ATTESA DEL CAPO' };

/** Ultimi comandi al PC con il loro esito reale, per non dichiarare fatto ciò che non lo è. */
export function recentCommandsPrompt(db, nowMs = Date.now()) {
  const recent = kvGet(db, HISTORY_KEY, []).filter(h => nowMs - Number(h.createdAt || 0) < 15 * 60_000).slice(0, 4);
  if (!recent.length) return '';
  const lines = recent.map(h => {
    const min = Math.max(0, Math.round((nowMs - Number(h.createdAt || 0)) / 60_000));
    const st = STATUS_LABEL[h.status] || h.status;
    return `- ${min} min fa: ${h.kind} "${String(h.target).slice(0, 60)}" → ${st}${h.error ? ' (' + h.error + ')' : ''}${h.say && !h.error ? ' · disse: "' + String(h.say).slice(0, 120) + '"' : ''}${h.after ? ` · finestra attiva dopo: "${h.after}"` : ''}`;
  });
  return 'ESITO DEGLI ULTIMI COMANDI AL PC (fatti osservati, non supposizioni):\n' + lines.join('\n')
    + '\nSe il Capo dice che non ha funzionato, credigli: non ripetere lo stesso comando, prova un\'altra strada o di\' cosa non puoi fare.';
}

/** Ultimo compito del PC fermo su una domanda al Capo (es. "Invio la mail a Marco. Procedo?"), entro 15 minuti. */
export function pendingPcQuestion(db, nowMs = Date.now()) {
  return kvGet(db, HISTORY_KEY, []).find(h => h.kind === 'task' && h.status === 'domanda' && nowMs - Number(h.doneAt || h.createdAt || 0) < 15 * 60_000) || null;
}

/** Il Capo ha risposto alla domanda del PC: sì → il compito riparte confermato; no → si chiude. */
export function answerPcQuestion(db, yes, nowMs = Date.now()) {
  const q = pendingPcQuestion(db, nowMs);
  if (!q) return null;
  kvSet(db, HISTORY_KEY, kvGet(db, HISTORY_KEY, []).map(h => (h.id === q.id ? { ...h, status: yes ? 'confermato' : 'annullato' } : h)));
  return yes ? enqueueCommand(db, q.targetDevice || 'desktop', { kind: 'task', target: q.target, args: 'confirmed' }, nowMs) : q;
}

export function listCommandHistory(db) {
  return kvGet(db, HISTORY_KEY, []);
}

/** Contesto sintetico sui dispositivi connessi per il prompt di Jarvis. */
export function devicesPrompt(db, nowMs = Date.now()) {
  const devs = listDevices(db, nowMs);
  if (!devs.length) return '';
  const lines = devs.map(d => {
    const st = d.online ? 'ONLINE' : 'offline';
    const m = d.metrics || {};
    const metr = [m.cpu ? `CPU ${m.cpu}%` : '', m.ram ? `RAM ${m.ram}%` : '', m.battery != null ? `Batt ${m.battery}%` : '', m.activeWindow ? `Finestra: "${m.activeWindow}"` : ''].filter(Boolean).join(', ');
    const apps = (d.apps || []).length ? ` · App PC: ${d.apps.slice(0, 20).join(', ')}` : '';
    return `- ${d.name} (${d.kind}${d.kind === 'desktop' ? ', id "' + d.id + '"' + (d.form ? ', ' + d.form : '') : ''}, ${st}${metr ? ' · ' + metr : ''})${apps}`;
  });
  const manyPcs = devs.filter(d => d.kind === 'desktop').length > 1
    ? '\nCI SONO PIÙ PC: se il Capo ne nomina uno ("sul portatile", "sul fisso", il nome), metti in pc_action device: "<id di quel PC>". Se non lo nomina, ometti device: il comando va al PC che sta usando adesso.'
    : '';
  const recent = recentCommandsPrompt(db, nowMs);
  return 'DISPOSITIVI GESTITI DA JARVIS (puoi controllarli con l\'azione pc_action {kind: "open_app"|"open_url"|"close_app"|"search_web"|"play_youtube" (il video parte nel player di Kestra sul PC, mai in una pagina web)|"search_files"|"type_text"|"hotkey"|"find_on_page"|"scroll"|"system"|"capture_screen"|"notify"|"shell"|"task", target: "...", args?: "..."}).\nkind "task" = ' + PC_TASK_HINT + '\n' + lines.join('\n')
    + '\nSul PC NON puoi cliccare col mouse dentro una finestra né vedere lo schermo senza capture_screen: per scegliere un film o un link usa open_url con l\'indirizzo di ricerca, find_on_page (args "open" per aprire il risultato) o hotkey. Se una cosa non la sai fare, dillo invece di promettere.'
    + manyPcs + (recent ? '\n' + recent : '');
}

// ---------------------------------------------------------------- arbiter microfoni multi-dispositivo (zero scritture DB)
// Risolve le sovrapposizioni tra microfono del Telefono, del PC e dei futuri Kestra Bot / Kestra Pin.
// Priorità: Pin (indossabile sul petto) > Bot (microfono centrale da scrivania) > PC > Telefono > Web.
// Chi sente "Kestra" chiede il microfono (claim) PRIMA di salutare: risponde uno solo.
// - Se un altro dispositivo sta già parlando col Capo (finestra di ascolto minimo 1 minuto, rinnovata a ogni frase), gli altri tacciono.
// - Il telefono cede al PC quando il Capo sta usando il PC (tastiera/mouse negli ultimi 3 minuti) e il PC ascolta:
//   il PC trascrive con Whisper e sente il nome 1-3 s dopo il telefono, quindi "chi arriva prima" darebbe sempre il telefono.
export const VOICE_PRIORITY = { pin: 4, bot: 3, desktop: 2, pc: 2, android: 1, phone: 1, web: 0 };
export const VOICE_TTL_MS = 65_000;
export const PC_PRESENCE_MS = 3 * 60_000;
const voiceClaimMap = new WeakMap(); // db → { deviceId, kind, priority, rms, claimedAt, until }

function normalizeVoiceKind(kind) {
  const k = String(kind || 'web').toLowerCase().trim();
  if (k === 'pc') return 'desktop';
  if (k === 'phone') return 'android';
  return k in VOICE_PRIORITY ? k : 'web';
}

/** Il PC davanti al quale c'è il Capo (ascolto acceso, battito recente, tastiera o mouse usati da poco), oppure null. */
export function presentPc(db, nowMs = Date.now()) {
  const pcs = [...liveOf(db).values()].filter(d => d.kind === 'desktop' && d.listening && nowMs - Number(d.lastSeen || 0) < ONLINE_TTL_MS
    && d.lastInputAt && nowMs - d.lastInputAt < PC_PRESENCE_MS);
  return pcs.sort((a, b) => b.lastInputAt - a.lastInputAt)[0] || null;
}

/**
 * Un dispositivo che ha appena sentito la wake-word chiede il permesso esclusivo al server.
 * Evita che PC e telefono rispondano entrambi alla stessa frase (e prepara Kestra Bot/Pin).
 */
export function claimVoice(db, payload = {}, nowMs = Date.now()) {
  const root = db.root || db;
  const deviceId = String(payload.deviceId || payload.id || payload.kind || 'unknown').trim().slice(0, 60);
  const kind = normalizeVoiceKind(payload.kind || payload.deviceKind);
  const priority = VOICE_PRIORITY[kind] ?? 0;
  const rms = Math.max(0, Number(payload.rms) || 0);
  const ttlMs = Math.max(2000, Math.min(90_000, Number(payload.ttlMs) || VOICE_TTL_MS));
  const cur = voiceClaimMap.get(root);
  const active = cur && nowMs < cur.until ? cur : null;
  const grant = (reason) => {
    const next = { deviceId, kind, priority, rms, claimedAt: active?.deviceId === deviceId ? active.claimedAt : nowMs, until: nowMs + ttlMs };
    voiceClaimMap.set(root, next);
    return { granted: true, winner: next.deviceId, winnerKind: next.kind, until: next.until, reason };
  };
  if (active && active.deviceId === deviceId) return grant('renewed');
  // Un altro dispositivo sta già parlando col Capo: lo si lascia finire (niente risposte doppie a metà discorso).
  if (active) return { granted: false, winner: active.deviceId, winnerKind: active.kind, until: active.until, remainingMs: Math.max(0, active.until - nowMs), reason: 'busy' };
  const pc = priority < VOICE_PRIORITY.desktop ? presentPc(db, nowMs) : null;
  if (pc && pc.id !== deviceId) return { granted: false, winner: pc.id, winnerKind: 'desktop', until: 0, remainingMs: 0, reason: 'pc_in_uso' };
  return grant('free');
}

/** Ogni frase a voce rinnova il microfono di chi lo tiene, così una conversazione lunga non viene interrotta. */
export function touchVoice(db, deviceId = '', nowMs = Date.now()) {
  const cur = voiceClaimMap.get(db.root || db);
  if (cur && nowMs < cur.until && cur.deviceId === String(deviceId || '')) cur.until = Math.max(cur.until, nowMs + VOICE_TTL_MS);
}

/** Libera il canale vocale quando il dispositivo ha finito di registrare/parlare. */
export function releaseVoice(db, deviceId = '', nowMs = Date.now()) {
  const root = db.root || db;
  const cur = voiceClaimMap.get(root);
  if (!cur || nowMs >= cur.until) {
    voiceClaimMap.delete(root);
    return { ok: true, released: false };
  }
  const id = String(deviceId || '').trim();
  if (id && cur.deviceId === id) {
    voiceClaimMap.delete(root);
    return { ok: true, released: true };
  }
  return { ok: true, released: false, winner: cur.deviceId };
}

/** Stato attuale dell'arbiter vocale (utile per diagnostica e per Kestra Bot/Pin). */
export function voiceStatus(db, nowMs = Date.now()) {
  const cur = voiceClaimMap.get(db.root || db);
  const pc = presentPc(db, nowMs);
  const presence = { pcPresent: !!pc, pc: pc ? pc.id : null };
  if (!cur || nowMs >= cur.until) return { active: false, winner: null, winnerKind: null, rms: 0, until: 0, remainingMs: 0, ...presence };
  return { active: true, winner: cur.deviceId, winnerKind: cur.kind, rms: cur.rms, until: cur.until, remainingMs: Math.max(0, cur.until - nowMs), ...presence };
}
