// Monomythos: i post che Centro social non riesce a pubblicare da solo (TikTok finisce nella posta,
// Instagram senza chiavi Meta) li pubblica Kestra sul telefono, poi carica gli screenshot delle statistiche.
// I dati stanno nel ramo hub-dati del repository Monomytos: pubblicazioni.json (post pronti) e
// decisioni.json (cosa ha già fatto il Capo). Il controllo parte alla notifica di Centro social e,
// se la notifica non arriva o arriva prima del post, ogni ora guardando indietro di poche ore.

import { kvGet, kvSet, memGet, memSet, pushInbox, logEvent } from './db.js';
import { nowIso, localParts } from './clock.js';
import { bridgePc, enqueueCommand } from './devices.js';

export const REPO = 'AlexxCast/Monomytos';
const RAW = `https://raw.githubusercontent.com/${REPO}/hub-dati/`;
const HOUR = 3600_000;
/** Quanto indietro guardare: "qualche ora, non una giornata" (Alessio, 20/11/2026). */
export const LOOKBACK_MS = 6 * HOUR;
/** Dopo una notifica di Centro social si controlla a ogni battito (15 minuti) per 3 ore, poi torna ogni ora. */
export const WATCH_MS = 3 * HOUR;
const NORMAL_EVERY_MS = 59 * 60_000;
const WATCH_EVERY_MS = 14 * 60_000;
/** Un post offerto e non fatto si ripropone dopo 3 ore (se la notifica è stata chiusa per sbaglio). */
const REOFFER_MS = 3 * HOUR;
export const PLATFORMS = ['tiktok', 'instagram'];
const NAMES = { tiktok: 'TikTok', instagram: 'Instagram' };
/** L'app Android di Centro social (com.alexxcast.centrosocial) o il suo nome. */
export const CENTRO_APP = /centrosocial|centro\s*social/i;

/** Tentativi automatici per ogni post e social prima di passare la mano al Capo. */
export const MAX_TRIES = 3;
/** Dopo un tentativo fallito si riprova dopo 20 minuti; col telefono bloccato o occupato dopo 20 minuti senza contarlo. */
export const RETRY_MS = 20 * 60_000;
/** Statistiche di Instagram: ogni giorno a quest'ora (se non sono già state caricate dopo un post), al massimo 3 tentativi. */
const STATS_RETRY_MS = 40 * 60_000;
const DAY = 24 * HOUR;

/** Quanto si aspetta l'esito dal browser del PC prima di passare al telefono. */
export const PC_WAIT_MS = 25 * 60_000;

const DEFAULTS = { enabled: true, auto: false, stats: true, statsDaily: true, statsAt: '21:30', pcFirst: true };

export function settings(db) { return { ...DEFAULTS, ...(kvGet(db, 'socialSettings', {}) || {}) }; }
export function saveSettings(db, patch = {}) {
  const s = settings(db);
  for (const k of Object.keys(DEFAULTS)) if (typeof DEFAULTS[k] === 'boolean' && typeof patch[k] === 'boolean') s[k] = patch[k];
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(patch.statsAt || ''));
  if (m && Number(m[1]) < 24 && Number(m[2]) < 60) s.statsAt = `${m[1].padStart(2, '0')}:${m[2]}`;
  kvSet(db, 'socialSettings', s);
  return s;
}

/** Su quali social un post va ancora pubblicato a mano (stessa regola della sezione "Da pubblicare a mano" di Centro social). */
export function missing(p) {
  const out = [];
  for (const n of PLATFORMS) {
    const e = p?.piattaforme?.[n];
    if (e && (e.esito !== 'ok' || /posta|bozza|inbox|PROCESSING/i.test(e.stato || ''))) out.push(n);
  }
  return out;
}

export const keyOf = (p) => `${p.id}@${p.data}`;

function state(db) {
  const s = kvGet(db, 'socialState', null) || {};
  return {
    done: s.done || {}, offered: s.offered || {}, log: s.log || [],
    fails: s.fails || {}, gaveUp: s.gaveUp || {}, sent: s.sent || {}, verified: s.verified || {}, warned: s.warned || {},
    stats: s.stats || {}, pc: s.pc || {},
  };
}

/** Confronto di testi senza emoji, accenti e punteggiatura (TikTok e Instagram li cambiano un po'). */
const flat = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '');

/** Va offerto (o riofferto) adesso? Prima volta, ritentativo dopo un errore, o promemoria dopo 3 ore. */
export function shouldOffer(st, it, ms) {
  const k = it.key + '|' + it.platform;
  const last = Number(st.offered[k] || 0);
  if (!last) return true;
  // Mandato al browser del PC: al telefono solo se il PC ha fallito o non ha risposto in tempo.
  const pc = st.pc[k];
  if (pc?.unsure) return false;
  if (pc && !pc.phone) return !!pc.failed || ms - Number(pc.at || 0) > PC_WAIT_MS;
  const f = st.fails[k];
  if (f && f.n >= MAX_TRIES) return false;
  if (f && f.at >= last) return ms - f.at >= RETRY_MS;
  return ms - last > REOFFER_MS;
}

/** I post da pubblicare adesso, TikTok prima di Instagram, i più vecchi prima. */
export function pendingPosts(pubb, decisioni, st, ms) {
  const out = [];
  for (const p of Array.isArray(pubb) ? pubb : []) {
    if (!p || p.prova || !p.video || !p.didascalia_instagram || !p.data) continue;
    const t = Date.parse(p.data);
    if (!Number.isFinite(t) || t < ms - LOOKBACK_MS || t > ms + HOUR) continue;
    if (decisioni && decisioni['ig:' + p.data]) continue; // già segnato in Centro social (fatto a mano o annullato)
    const key = keyOf(p);
    for (const platform of missing(p)) {
      if (st.done[key]?.[platform]) continue;
      out.push({
        key, platform, id: String(p.id), data: p.data, t,
        title: String(p.titolo || '').trim() || String(p.id).replace(/^(tt|ig|yt)_/, '').replace(/_/g, ' '),
        video: String(p.video), caption: String(p.didascalia_instagram),
      });
    }
  }
  return out.sort((a, b) => (a.platform === b.platform ? a.t - b.t : a.platform === 'tiktok' ? -1 : 1));
}

async function fetchJson(fetchFn, file, ms) {
  const r = await fetchFn(`${RAW}${file}?t=${ms}`, { headers: { accept: 'application/json' } });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`GitHub ${r.status} leggendo ${file}`);
  return r.json();
}

/** Legge i dati di Centro social (letture pubbliche, nessuna chiave). */
export async function load(deps, ms) {
  const fetchFn = deps.fetchFn || fetch;
  const [pubb, dec, stat] = await Promise.all([
    fetchJson(fetchFn, 'pubblicazioni.json', ms),
    fetchJson(fetchFn, 'decisioni.json', ms).catch(() => ({})),
    // Le statistiche delle API ufficiali (ogni 6 ore): servono a controllare che il video sia davvero uscito.
    fetchJson(fetchFn, 'statistiche.json', ms).catch(() => null),
  ]);
  return { pubb: pubb || [], dec: dec || {}, stat: stat || null };
}

const marker = (it) => `[SOCIAL_POST:${it.key}|${it.platform}]`;

/**
 * Un giro di controllo. Senza force rispetta il ritmo (ogni ora, ogni 15 minuti dopo una notifica).
 * Scrive nel database solo quando c'è un post nuovo da offrire.
 */
export async function check(db, env, deps, { force = false, reason = 'ora' } = {}) {
  const s = settings(db);
  if (!s.enabled) return { skipped: 'spento' };
  const ms = deps.now();
  // Statistiche di ogni giorno: solo una lettura finché non è ora.
  try { statsDue(db, deps, s, ms); } catch { /* riprova al prossimo battito */ }
  const last = Number(memGet(db, 'socialCheckMs', 0));
  const every = ms < Number(memGet(db, 'socialWatchUntil', 0)) ? WATCH_EVERY_MS : NORMAL_EVERY_MS;
  if (!force && ms - last < every) return { skipped: 'presto' };
  memSet(db, 'socialCheckMs', ms);
  let data;
  try { data = await load(deps, ms); } catch (e) {
    logEvent(db, nowIso(ms, deps.tz), 'error', `Monomythos: ${e.message}`);
    return { error: e.message };
  }
  const st = state(db);
  const items = pendingPosts(data.pubb, data.dec, st, ms);
  memSet(db, 'socialItems', items);
  memSet(db, 'socialLastCheck', { ms, reason, found: items.length });
  memSet(db, 'socialApi', Object.fromEntries(PLATFORMS.map(n => [n, data.stat?.piattaforme?.[n]?.stato || '?'])));
  const at = nowIso(ms, deps.tz);
  let dirty = false;
  const fresh = items.filter(it => shouldOffer(st, it, ms));
  const pcId = s.auto && s.pcFirst ? bridgePc(db, ms) : '';
  for (const it of fresh) {
    const k = it.key + '|' + it.platform;
    const f = st.fails[k];
    st.offered[k] = ms;
    dirty = true;
    // Prima il browser del PC (Kestra Bridge), se è acceso e il post non ci è già passato.
    if (pcId && !st.pc[k]) {
      st.pc[k] = { at: ms, device: pcId };
      enqueueCommand(db, pcId, { kind: 'social_publish', target: it.platform, args: it.key }, ms);
      addLog(st, ms, deps.tz, `Mandato al browser del PC: «${it.title}» su ${NAMES[it.platform]}`);
      memSet(db, 'socialWatchUntil', Math.max(Number(memGet(db, 'socialWatchUntil', 0)), ms + HOUR));
      continue;
    }
    if (st.pc[k] && !st.pc[k].phone) st.pc[k].phone = ms;
    const how = s.auto ? 'Lo pubblico adesso.' : 'Tocca "Pubblica" nella notifica quando vuoi.';
    const text = f && f.at
      ? `${marker(it)} Riprovo a pubblicare «${it.title}» su ${NAMES[it.platform]}${f.deferred ? '' : ` (tentativo ${f.n + 1} di ${MAX_TRIES})`}.`
      : `${marker(it)} Nuovo post di Monomythos per ${NAMES[it.platform]}: «${it.title}». ${how}`;
    pushInbox(db, at, 'social', text);
    dirty = true;
  }
  // Tre tentativi falliti: lo si dice una volta, chiaro, con il motivo.
  for (const it of items) {
    const k = it.key + '|' + it.platform, f = st.fails[k];
    if (f && f.n >= MAX_TRIES && !st.gaveUp[k]) {
      st.gaveUp[k] = ms;
      pushInbox(db, at, 'social', `Non sono riuscita a pubblicare «${it.title}» su ${NAMES[it.platform]} dopo ${MAX_TRIES} tentativi (ultimo motivo: ${f.why || 'sconosciuto'}). Pubblicalo tu da Centro social, oppure tocca "Pubblica" nella notifica per riprovare.`);
      addLog(st, ms, deps.tz, `Fermata dopo ${MAX_TRIES} tentativi su ${NAMES[it.platform]}: «${it.title}»`);
      dirty = true;
    }
  }
  // Post usciti dalla finestra di ricerca senza essere pubblicati: mai in silenzio.
  for (const k of Object.keys(st.offered)) {
    const [key, platform] = [k.slice(0, k.lastIndexOf('|')), k.slice(k.lastIndexOf('|') + 1)];
    const data0 = key.slice(key.indexOf('@') + 1), t = Date.parse(data0);
    if (Number.isFinite(t) && ms - t <= LOOKBACK_MS) continue;
    if (!st.done[key]?.[platform] && !st.gaveUp[k] && !data.dec?.['ig:' + data0]) {
      const title = key.split('@')[0].replace(/^(tt|ig|yt)_/, '').replace(/_/g, ' ');
      pushInbox(db, at, 'social', `Il post «${title}» per ${NAMES[platform] || platform} non è stato pubblicato da me${st.fails[k]?.why ? ` (${st.fails[k].why})` : ''}: se non l'hai fatto tu, pubblicalo da Centro social.`);
      addLog(st, ms, deps.tz, `Non pubblicato su ${NAMES[platform] || platform}: «${title}» (tempo scaduto)`);
    }
    delete st.offered[k]; delete st.fails[k]; delete st.gaveUp[k]; delete st.pc[k];
    dirty = true;
  }
  if (verify(st, data.stat, ms, deps.tz, (text) => pushInbox(db, at, 'social', text))) dirty = true;
  if (dirty) kvSet(db, 'socialState', st);
  return { found: items.length, offered: fresh.length, items };
}

/**
 * Controllo vero dopo la pubblicazione: il video deve comparire nelle statistiche delle API ufficiali
 * (statistiche.json di Centro social, aggiornato ogni 6 ore). Se c'è: confermato. Se le statistiche sono
 * più recenti di 2 ore dopo la pubblicazione e il video non c'è: avviso onesto al Capo.
 */
export function verify(st, stat, ms, tz, warn) {
  let dirty = false;
  for (const [k, s] of Object.entries(st.sent)) {
    if (ms - Number(s.at || 0) > 3 * DAY) { delete st.sent[k]; delete st.verified[k]; delete st.warned[k]; dirty = true; continue; }
    if (st.verified[k] || st.warned[k]) continue;
    const platform = k.slice(k.lastIndexOf('|') + 1);
    const p = stat?.piattaforme?.[platform];
    if (!p || p.stato !== 'ok' || !Array.isArray(p.video)) continue; // API non collegata: resta "pubblicato secondo lo schermo"
    const want = flat(s.cap).slice(0, 24);
    if (!want) continue;
    const hit = p.video.find(v => { const f = flat(v.titolo); return f && (f.includes(want) || want.includes(f.slice(0, 24))) && Date.parse(v.data || 0) >= Number(s.at) - 2 * HOUR; });
    if (hit) {
      st.verified[k] = hit.link || nowIso(ms, tz);
      addLog(st, ms, tz, `Confermato da ${NAMES[platform]}: «${s.title}» è online`);
      dirty = true;
    } else if (Date.parse(stat.aggiornato || 0) > Number(s.at) + 2 * HOUR) {
      st.warned[k] = nowIso(ms, tz);
      addLog(st, ms, tz, `Non trovo «${s.title}» tra i video di ${NAMES[platform]}`);
      warn?.(`Attenzione: avevo pubblicato «${s.title}» su ${NAMES[platform]}, ma non lo trovo tra i tuoi video nelle statistiche di Centro social. Forse non è uscito: controlla l'app.`);
      dirty = true;
    }
  }
  return dirty;
}

/** Ogni giorno, all'ora scelta, chiede al telefono gli screenshot delle statistiche di Instagram (se non ci sono già). */
export function statsDue(db, deps, s, ms) {
  if (!s.stats || !s.statsDaily) return null;
  const { date, time } = localParts(ms, deps.tz);
  if (time < s.statsAt) return null;
  const st = state(db);
  if (st.stats.day === date) return null;
  const r = st.stats.req?.day === date ? st.stats.req : null;
  if (r) {
    if (r.n >= MAX_TRIES) {
      if (!r.gaveUp) {
        r.gaveUp = true;
        pushInbox(db, nowIso(ms, deps.tz), 'social', `Oggi non sono riuscita a prendere le statistiche di Instagram (${r.why || 'il telefono non ha risposto'}). Riprovo domani alle ${s.statsAt}.`);
        kvSet(db, 'socialState', st);
      }
      return null;
    }
    if (ms - r.at < STATS_RETRY_MS) return null;
  }
  const n = r ? r.n + 1 : 1;
  st.stats.req = { day: date, at: ms, n, why: r?.why || '' };
  pushInbox(db, nowIso(ms, deps.tz), 'social', `[SOCIAL_STATS:${date}] Statistiche di Instagram per Centro social${n > 1 ? ` (tentativo ${n} di ${MAX_TRIES})` : ''}.`);
  kvSet(db, 'socialState', st);
  return st.stats.req;
}

/** Il telefono non è riuscito a prendere le statistiche: { why, deferred } (deferred = telefono bloccato/occupato, non conta). */
export function statsFailed(db, deps, b = {}) {
  const ms = deps.now();
  const st = state(db);
  const r = st.stats.req;
  if (!r) return { ok: true };
  r.why = String(b.why || 'motivo sconosciuto').slice(0, 160);
  if (b.deferred) r.n = Math.max(0, r.n - 1);
  r.at = ms;
  addLog(st, ms, deps.tz, `Statistiche Instagram non prese: ${r.why}`);
  kvSet(db, 'socialState', st);
  return { ok: true };
}

/** Notifiche del telefono: se è arrivata quella di Centro social, si controlla subito e poi spesso per 3 ore. */
export function sawCentroNotification(db, list, ms) {
  const hit = (Array.isArray(list) ? list : []).some(n => CENTRO_APP.test(String(n?.app || '')) || CENTRO_APP.test(String(n?.label || '')));
  if (hit) { memSet(db, 'socialWatchUntil', ms + WATCH_MS); memSet(db, 'socialCheckMs', 0); }
  return hit;
}

/** Il telefono chiede i dettagli di un post offerto. */
export async function item(db, env, deps, key, platform) {
  const find = () => (memGet(db, 'socialItems', []) || []).find(it => it.key === key && it.platform === platform);
  let it = find();
  if (!it) { await check(db, env, deps, { force: true, reason: 'telefono' }); it = find(); }
  if (!it) return null;
  const s = settings(db);
  return { ...it, auto: s.auto, stats: s.stats };
}

const b64 = (text) => { const b = new TextEncoder().encode(text); let s = ''; for (const x of b) s += String.fromCharCode(x); return btoa(s); };
const unb64 = (c) => new TextDecoder().decode(Uint8Array.from(atob(String(c).replace(/\n/g, '')), x => x.charCodeAt(0)));

/** Chiave GitHub per scrivere nel ramo hub-dati di Monomytos (la stessa di Centro social va bene). */
export const tokenOf = (env) => env.MONOMYTOS_TOKEN || '';

async function gh(env, deps, path, opt = {}) {
  const token = tokenOf(env);
  if (!token) { const e = new Error('manca il Secret MONOMYTOS_TOKEN nel Worker Cloudflare'); e.status = 0; throw e; }
  const r = await (deps.fetchFn || fetch)(`https://api.github.com/repos/${REPO}${path}`, {
    ...opt,
    headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${token}`, 'user-agent': 'kestra', 'content-type': 'application/json', ...(opt.headers || {}) },
  });
  if (!r.ok) { let m = ''; try { m = (await r.json()).message || ''; } catch { /* niente */ } const e = new Error(`GitHub ${r.status}${m ? ': ' + m : ''}`); e.status = r.status; throw e; }
  return r.status === 204 ? null : r.json();
}

/** Segna il post come fatto in decisioni.json, così Centro social lo toglie da "Da pubblicare a mano". */
export async function markInCentro(env, deps, data, note) {
  for (let i = 0; i < 3; i++) {
    let sha, att = {};
    try { const f = await gh(env, deps, '/contents/decisioni.json?ref=hub-dati'); sha = f.sha; att = JSON.parse(unb64(f.content)); } catch (e) { if (e.status !== 404) throw e; }
    att['ig:' + data] = { stato: 'pubblicata_a_mano', da: 'kestra', nota: String(note || '').slice(0, 200), t: new Date(deps.now()).toISOString() };
    try {
      await gh(env, deps, '/contents/decisioni.json', { method: 'PUT', body: JSON.stringify({ message: 'Kestra: post pubblicato dal telefono', content: b64(JSON.stringify(att, null, 1)), branch: 'hub-dati', ...(sha ? { sha } : {}) }) });
      return true;
    } catch (e) { if (e.status !== 409 && e.status !== 422) throw e; }
  }
  throw new Error('decisioni.json cambiato mentre scrivevo, riprova');
}

function addLog(st, ms, tz, text) {
  st.log.push({ at: nowIso(ms, tz), text: String(text).slice(0, 240) });
  st.log = st.log.slice(-30);
}

/** Esito dal telefono: { key, platform, ok, note, deferred, verified }. deferred = non ha potuto provarci (telefono bloccato o occupato). */
export async function done(db, env, deps, b) {
  const ms = deps.now();
  const key = String(b.key || ''), platform = String(b.platform || '');
  if (!key || !PLATFORMS.includes(platform)) return { error: 'post sconosciuto' };
  const st = state(db);
  const k = key + '|' + platform;
  const it = (memGet(db, 'socialItems', []) || []).find(x => x.key === key && x.platform === platform);
  const title = it?.title || key.split('@')[0];
  const note = String(b.note || 'motivo sconosciuto').slice(0, 120);
  let centro = null;
  if (b.ok) {
    st.done[key] = { ...(st.done[key] || {}), [platform]: nowIso(ms, deps.tz) };
    st.sent[k] = { at: ms, title, cap: String(it?.caption || '').slice(0, 120), how: String(b.verified || 'schermo') };
    delete st.fails[k]; delete st.gaveUp[k];
    addLog(st, ms, deps.tz, `Pubblicato su ${NAMES[platform]}${b.via === 'pc' ? ' dal browser del PC' : ''}: «${title}»`);
    // Quando tutti i social mancanti di questo post sono fatti, lo segno in Centro social.
    const data = key.slice(key.indexOf('@') + 1);
    const stillMissing = (memGet(db, 'socialItems', []) || []).some(x => x.key === key && x.platform !== platform && !st.done[key]?.[x.platform]);
    if (!stillMissing) {
      try { await markInCentro(env, deps, data, `${NAMES[platform]} ${b.via === 'pc' ? 'dal browser del PC' : 'dal telefono'}`); centro = 'segnato'; } catch (e) { centro = e.message; logEvent(db, nowIso(ms, deps.tz), 'error', `Monomythos decisioni: ${e.message}`); }
    }
  } else if (b.via === 'pc' && b.clicked) {
    // Pubblica è stato premuto ma la pagina non l'ha confermato: forse è uscito, forse no.
    // Mai passarlo al telefono (sarebbe un doppione): lo si dice al Capo, che controlla la scheda lasciata aperta.
    st.pc[k] = { ...(st.pc[k] || { at: ms }), unsure: note };
    st.fails[k] = { n: MAX_TRIES, at: ms, why: 'pubblicazione dal PC non confermata' };
    st.gaveUp[k] = ms;
    addLog(st, ms, deps.tz, `Dal browser del PC: premuto Pubblica su ${NAMES[platform]} ma senza conferma: «${title}»`);
    pushInbox(db, nowIso(ms, deps.tz), 'social', `Ho premuto Pubblica per «${title}» su ${NAMES[platform]} dal browser del PC, ma la pagina non ha confermato. Controlla la scheda aperta in Chrome: se non è uscito, pubblicalo da lì. Non lo rimando dal telefono per non farlo uscire due volte.`);
  } else if (b.via === 'pc') {
    // Il browser del PC non ce l'ha fatta: passa subito al telefono, senza consumare i suoi 3 tentativi.
    st.pc[k] = { ...(st.pc[k] || { at: ms }), failed: note };
    addLog(st, ms, deps.tz, `Dal browser del PC non riuscito su ${NAMES[platform]}: «${title}» (${note}). Passo al telefono.`);
    memSet(db, 'socialCheckMs', 0);
    memSet(db, 'socialWatchUntil', Math.max(Number(memGet(db, 'socialWatchUntil', 0)), ms + HOUR));
  } else if (/saltato dal capo/i.test(note)) {
    // "Salta" nella notifica: scelta del Capo, nessun nuovo tentativo.
    st.fails[k] = { n: MAX_TRIES, at: ms, why: 'saltato dal Capo' };
    st.gaveUp[k] = ms;
    addLog(st, ms, deps.tz, `Saltato dal Capo su ${NAMES[platform]}: «${title}»`);
  } else {
    const prev = st.fails[k] || { n: 0 };
    st.fails[k] = { n: prev.n + (b.deferred ? 0 : 1), at: ms, why: note, deferred: !!b.deferred };
    delete st.gaveUp[k];
    addLog(st, ms, deps.tz, `${b.deferred ? 'Rimandato' : `Tentativo ${st.fails[k].n} non riuscito`} su ${NAMES[platform]}: «${title}» (${note})`);
    // Si ricontrolla spesso finché non riesce.
    memSet(db, 'socialWatchUntil', Math.max(Number(memGet(db, 'socialWatchUntil', 0)), ms + HOUR));
  }
  // Pulizia: i post fatti più vecchi di 3 giorni non servono.
  for (const d of Object.keys(st.done)) { const t = Date.parse(d.slice(d.indexOf('@') + 1)); if (Number.isFinite(t) && ms - t > 3 * DAY) delete st.done[d]; }
  kvSet(db, 'socialState', st);
  return { ok: true, centro, tries: st.fails[k]?.n || 0, maxTries: MAX_TRIES };
}

/** Screenshot delle statistiche di Instagram (JPEG in base64) nella cartella che legge l'analisi AI di Centro social. */
export async function uploadStats(db, env, deps, b) {
  const ms = deps.now();
  const images = (Array.isArray(b.images) ? b.images : []).filter(x => typeof x === 'string' && x.length > 100).slice(0, 4);
  if (!images.length) return { error: 'nessuna immagine' };
  // Stesso formato dei file che carica Centro social (instagram_screen/2026-11-20-18-13_1.png), all'ora italiana.
  const { date, time } = localParts(ms, deps.tz);
  const base = `${date}-${time.slice(0, 5).replace(':', '-')}`;
  const names = [];
  for (let i = 0; i < images.length; i++) {
    if (images[i].length > 14_000_000) return { error: 'immagine troppo grande' };
    const data = images[i].replace(/^data:[^,]+,/, '');
    const ext = data.startsWith('iVBOR') ? 'png' : 'jpg';
    const name = `instagram_screen/${base}_${i + 1}.${ext}`;
    await gh(env, deps, `/contents/${name}`, { method: 'PUT', body: JSON.stringify({ message: 'Statistiche Instagram da Kestra', content: data, branch: 'hub-dati' }) });
    names.push(name);
  }
  const st = state(db);
  st.stats.day = date;
  st.stats.last = { at: nowIso(ms, deps.tz), files: names.length };
  addLog(st, ms, deps.tz, `Statistiche Instagram caricate in Centro social (${names.length} screenshot)`);
  kvSet(db, 'socialState', st);
  return { ok: true, files: names };
}

/** Per la scheda in Impostazioni. */
export function status(db, env) {
  const st = state(db);
  return {
    settings: settings(db),
    token: !!tokenOf(env),
    lastCheck: memGet(db, 'socialLastCheck', null),
    pending: (memGet(db, 'socialItems', []) || []).map(({ key, platform, title, data }) => ({ key, platform, title, data, tries: st.fails[key + '|' + platform]?.n || 0, why: st.fails[key + '|' + platform]?.why || '' })),
    api: memGet(db, 'socialApi', null),
    stats: { today: st.stats.day || '', last: st.stats.last || null, req: st.stats.req || null },
    maxTries: MAX_TRIES,
    log: st.log.slice().reverse(),
  };
}

/** Lavori su Monomythos (compiti e progetto): di cosa parlano, così Kestra legge i dati veri di Centro social. */
export const MONO_RE = /monomit|monomyth|centro\s*social|tiktok|instagram/i;

/**
 * Riassunto dei post recenti di Centro social per un compito: data, titolo, esito per piattaforma ed eventuali numeri.
 * '' se i dati non si leggono (il compito va avanti senza).
 */
export async function snapshot(deps, ms, { max = 15 } = {}) {
  try {
    const { pubb, dec } = await load(deps, ms);
    const posts = (Array.isArray(pubb) ? pubb : []).filter(p => p && !p.prova && p.data).sort((a, b) => String(b.data).localeCompare(String(a.data))).slice(0, max);
    if (!posts.length) return '';
    const lines = posts.map(p => {
      const pl = Object.entries(p.piattaforme || {}).map(([n, e]) => {
        const nums = Object.entries(e || {}).filter(([k, v]) => typeof v === 'number' && !/^(t|ts|time)$/i.test(k)).map(([k, v]) => `${k} ${v}`).join(' ');
        return `${n}: ${e?.esito || '?'}${e?.stato ? ' ' + String(e.stato).slice(0, 30) : ''}${nums ? ' · ' + nums : ''}`;
      }).join('; ');
      const d = dec?.['ig:' + p.data];
      return `- ${String(p.data).slice(0, 16)} · ${String(p.titolo || p.id).slice(0, 60)}${pl ? ' · ' + pl : ''}${d ? ' · deciso: ' + (d.stato || d) : ''}${p.didascalia_instagram ? ` · "${String(p.didascalia_instagram).replace(/\s+/g, ' ').slice(0, 120)}"` : ''}`;
    });
    return `CENTRO SOCIAL (dati veri di Monomythos, post più recenti prima)\n${lines.join('\n')}`;
  } catch { return ''; }
}

// ---------------------------------------------------------------------------------------------------------------
// Accesso diretto completo a Centro social / AlexxCast/Monomytos (29/11/2026)
// Usa lo stesso Secret MONOMYTOS_TOKEN (fine-grained: Actions, Contents, Issues su Monomytos).
// ---------------------------------------------------------------------------------------------------------------

export const ALLOWED_WORKFLOWS = new Set(['promo-video.yml', 'social-statistiche.yml', 'social-commenti.yml']);

/** Scrive un file JSON nel ramo hub-dati di Monomytos con retry anti-conflitto (409/422). */
async function putHubJson(env, deps, filePath, mutateFn, message) {
  for (let i = 0; i < 3; i++) {
    let sha, cur = null;
    try {
      const f = await gh(env, deps, `/contents/${filePath}?ref=hub-dati`);
      sha = f.sha;
      cur = JSON.parse(unb64(f.content));
    } catch (e) { if (e.status !== 404) throw e; }
    const next = mutateFn(cur);
    try {
      await gh(env, deps, `/contents/${filePath}`, {
        method: 'PUT',
        body: JSON.stringify({
          message,
          content: b64(JSON.stringify(next, null, 1)),
          branch: 'hub-dati',
          ...(sha ? { sha } : {}),
        }),
      });
      return next;
    } catch (e) { if (e.status !== 409 && e.status !== 422) throw e; }
  }
  throw new Error(`${filePath} cambiato mentre scrivevo, riprova`);
}

/** Legge l'ultima issue aperta con etichetta analisi-ai (+ ultimi 6 commenti). */
export async function readAnalisiAi(env, deps) {
  if (!tokenOf(env)) return null;
  const issues = await gh(env, deps, '/issues?labels=analisi-ai&state=open&sort=updated&per_page=1');
  const issue = Array.isArray(issues) ? issues[0] : null;
  if (!issue) return null;
  let comments = [];
  if (issue.comments) {
    const raw = await gh(env, deps, `/issues/${issue.number}/comments?per_page=30`).catch(() => []);
    comments = (Array.isArray(raw) ? raw : []).slice(-6).map(c => ({
      at: c.created_at,
      body: String(c.body || '').slice(0, 800),
    }));
  }
  return {
    number: issue.number,
    title: issue.title,
    updatedAt: issue.updated_at,
    body: String(issue.body || '').slice(0, 6000),
    comments,
  };
}

/** Scrive un commento o aggiornamento nella issue analisi-ai di Monomytos. */
export async function commentAnalisiAi(env, deps, text) {
  const body = String(text || '').trim().slice(0, 4000);
  if (!body) return { ok: false, error: 'testo mancante' };
  let issue = await readAnalisiAi(env, deps);
  if (!issue) {
    const created = await gh(env, deps, '/issues', {
      method: 'POST',
      body: JSON.stringify({ title: '🤖 Analisi AI dei social', labels: ['analisi-ai'], body: 'Analisi automatica dei social di Monomythos.' }),
    });
    issue = { number: created.number };
  }
  await gh(env, deps, `/issues/${issue.number}/comments`, {
    method: 'POST',
    body: JSON.stringify({ body }),
  });
  return { ok: true, issueNumber: issue.number };
}

/** Panoramica completa di Centro social in una sola chiamata: statistiche, in uscita, risposte, analisi AI. */
export async function centroOverview(env, deps, ms) {
  const fetchFn = deps.fetchFn || fetch;
  const [data, inUscita, risposte, analisiAi] = await Promise.all([
    load(deps, ms).catch(() => ({ pubb: [], dec: {}, stat: null })),
    fetchJson(fetchFn, 'in_uscita.json', ms).catch(() => []),
    fetchJson(fetchFn, 'risposte.json', ms).catch(() => []),
    readAnalisiAi(env, deps).catch(() => null),
  ]);
  const dec = data.dec || {};
  const videoInAttesa = (Array.isArray(inUscita) ? inUscita : []).filter(v => v && v.stato === 'in_attesa' && !dec[v.id]);
  const commentiAperti = (Array.isArray(risposte) ? risposte : []).filter(r => r && ['bozza', 'da_scrivere'].includes(r.stato) && !dec[r.id]);
  return {
    ok: true,
    hasToken: !!tokenOf(env),
    aggiornato: data.stat?.aggiornato || null,
    piattaforme: data.stat?.piattaforme || {},
    videoInAttesa,
    commentiAperti,
    pubblicazioniRecenti: (Array.isArray(data.pubb) ? data.pubb : []).slice(0, 10),
    analisiAi,
  };
}

/** Scrive qualsiasi decisione in hub-dati/decisioni.json (approvata/annullata per video o commenti). */
export async function decideInCentro(env, deps, key, value = {}, { confirmed = false } = {}) {
  const k = String(key || '').trim().slice(0, 120);
  const stato = String(value.stato || '').trim().slice(0, 40);
  if (!k || !stato) return { ok: false, error: 'servono key e stato' };
  // Guardrail irreversibile: approvare un video o inviare una risposta richiede conferma del Capo.
  if (stato === 'approvata' && !confirmed) {
    return { ok: false, needsConfirmation: true, error: `Serve la conferma del Capo prima di approvare "${k}".` };
  }
  const entry = {
    stato,
    da: 'kestra',
    ...(value.testo ? { testo: String(value.testo).slice(0, 1000) } : {}),
    ...(value.nota ? { nota: String(value.nota).slice(0, 200) } : {}),
    t: new Date(deps.now ? deps.now() : Date.now()).toISOString(),
  };
  await putHubJson(env, deps, 'decisioni.json', (cur) => ({ ...(cur && typeof cur === 'object' ? cur : {}), [k]: entry }), `Kestra: decisione ${stato} (${k.split(':')[0]})`);
  return { ok: true, key: k, entry };
}

/** Avvia direttamente un workflow GitHub Actions consentito su AlexxCast/Monomytos. */
export async function dispatchWorkflow(env, deps, workflow, inputs = {}, { confirmed = false } = {}) {
  const wf = String(workflow || '').trim();
  if (!ALLOWED_WORKFLOWS.has(wf)) {
    return { ok: false, error: `workflow non permesso: ${wf}` };
  }
  const isProva = String(inputs?.prova || '').toLowerCase() === 'true';
  const irreversible = (wf === 'promo-video.yml' && !isProva) || wf === 'social-commenti.yml';
  if (irreversible && !confirmed) {
    return { ok: false, needsConfirmation: true, error: `Serve la conferma del Capo prima di avviare ${wf} in modalità reale.` };
  }
  const repo = await gh(env, deps, '');
  const ref = repo?.default_branch || 'main';
  const cleanInputs = {};
  for (const [k, v] of Object.entries(inputs || {})) {
    if (v !== undefined && v !== null) cleanInputs[String(k).slice(0, 40)] = String(v).slice(0, 500);
  }
  await gh(env, deps, `/actions/workflows/${encodeURIComponent(wf)}/dispatches`, {
    method: 'POST',
    body: JSON.stringify({ ref, inputs: cleanInputs }),
  });
  return { ok: true, workflow: wf, ref };
}

/** Pubblica il Playbook vivo di Kestra in hub-dati/playbook.json così promo-video.yml e Claude lo leggono. */
export async function publishPlaybookToCentro(env, deps, playbook, summary = null) {
  if (!playbook || typeof playbook !== 'object') return { ok: false, error: 'playbook mancante' };
  const payload = {
    aggiornatoIl: new Date(deps.now ? deps.now() : Date.now()).toISOString(),
    fonte: 'kestra-missioni',
    versione: playbook.versione || 1,
    regoleAttive: Array.isArray(playbook.regoleAttive) ? playbook.regoleAttive : [],
    esperimentoInCorso: playbook.esperimentoInCorso || null,
    scartate: Array.isArray(playbook.scartate) ? playbook.scartate.slice(-10) : [],
    riepilogoMetriche: summary || null,
  };
  await putHubJson(env, deps, 'playbook.json', () => payload, `Kestra: aggiorna Playbook Monomythos v${payload.versione}`);
  return { ok: true, path: 'hub-dati/playbook.json', versione: payload.versione };
}
