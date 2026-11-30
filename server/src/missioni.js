// Motore Missioni a ciclo chiuso e Playbook vivo (29/11/2026).
// Generico e scalabile a qualsiasi progetto (Monomythos, Tirocinio, Inglese B2, ecc.):
// - Passo 0: prompt operativo snello (<1.500 token), separato dalla chat generale;
// - Strato 2: contratto unico { ok, effect, evidence, retryable } per verificare gli strumenti;
// - Strato 3: albero nodi (max 3 livelli), stati asincroni con idempotenza, ciclo adattivo
//   (Osserva -> Diagnostica -> Adatta 1-2 variabili -> Verifica su 3-5 cicli) e report esecutivo.
// Stato salvato in kv 'missioni' (nessuna tabella nuova, nessuna migrazione distruttiva).

import { kvGet, kvSet, memGet, memSet, pushInbox, logEvent } from './db.js';
import { nowIso, today as todayOf } from './clock.js';
import * as router from './router.js';
import * as social from './social.js';

export const KV_KEY = 'missioni';
export const STATES = Object.freeze([
  'READY',
  'RUNNING',
  'WAITING_DEVICE',
  'WAITING_USER',
  'WAITING_EXTERNAL',
  'DONE',
  'FAILED',
]);

const VALID_STATES = new Set(STATES);
const MAX_MISSIONS = 25;
const MAX_NODES = 30;
const MAX_DEPTH = 3;
const MAX_RULES = 8;
const MAX_DISCARDED = 20;
const MAX_METRICS = 120;
const MAX_PROMPT_CHARS = 5400; // ~1.350 token: garantisce il vincolo <1.500 token del Passo 0.
const IRREVERSIBLE_RE = /\b(?:pubblica\w*|invia\w*|manda\w*|paga\w*|candida\w*|elimina\w*|cancella\w*)\b/i;

export const ADAPT_SYSTEM = `Sei l'analista adattivo di una Missione di Kestra.
Ricevi: obiettivo, metrica chiave, statistiche reali degli ultimi cicli, Playbook attivo e regole già scartate.
Compito:
1. Formula UNA diagnosi concreta e falsificabile basata SOLO sui numeri forniti (mai consigli generici).
2. Proponi UN esperimento con al massimo 1 o 2 variabili operative da cambiare nei prossimi 3-5 cicli.
3. Non riproporre regole già presenti nelle regole attive o scartate.
Rispondi SOLO con JSON:
{"diagnosi":"frase breve basata sui numeri","ipotesi":"se cambiamo X allora Y","variabili":["regola operativa 1","regola operativa 2"],"finestra":4,"azioneConsigliata":"prossimo passo concreto"}`;

/** Contratto unico Strato 2: normalizza l'esito di qualunque strumento (PC, browser, API, telefono). */
export function normalizeToolResult(raw) {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, effect: '', evidence: 'nessuna risposta dallo strumento', retryable: true };
  }
  const ok = Boolean(raw.ok);
  const effect = String(raw.effect || raw.effetto || '').trim().slice(0, 240);
  const evidence = String(raw.evidence || raw.evidenza || raw.error || raw.errore || '').trim().slice(0, 320);
  const retryable = typeof raw.retryable === 'boolean' ? raw.retryable : !ok;
  return { ok, effect, evidence, retryable };
}

function slug(s, fallback = 'missione') {
  const out = String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
  return out || fallback;
}

function cleanState(s, fallback = 'READY') {
  const u = String(s || '').toUpperCase().trim();
  return VALID_STATES.has(u) ? u : fallback;
}

function sanitizeNode(n, idx) {
  const livello = Math.max(1, Math.min(MAX_DEPTH, Math.trunc(Number(n?.livello) || 1)));
  const tool = String(n?.tool || '').trim().slice(0, 60);
  const titolo = String(n?.titolo || `Passo ${idx + 1}`).trim().slice(0, 120);
  const irreversible = Boolean(n?.irreversible) || IRREVERSIBLE_RE.test(`${tool} ${titolo}`);
  return {
    id: slug(n?.id || `n-${idx + 1}`, `n-${idx + 1}`),
    parentId: n?.parentId ? slug(n.parentId, '') : null,
    livello,
    titolo,
    tool,
    args: n?.args && typeof n.args === 'object' ? n.args : {},
    milestone: String(n?.milestone || '').trim().slice(0, 160),
    irreversible,
    stato: cleanState(n?.stato, 'READY'),
    tentativi: Math.max(0, Math.trunc(Number(n?.tentativi) || 0)),
    maxTentativi: Math.max(1, Math.min(3, Math.trunc(Number(n?.maxTentativi) || 2))),
    runKey: String(n?.runKey || '').slice(0, 80),
    evidenza: String(n?.evidenza || '').slice(0, 320),
    aggiornatoIl: String(n?.aggiornatoIl || ''),
  };
}

function emptyPlaybook(regole = []) {
  return {
    versione: 1,
    regoleAttive: (Array.isArray(regole) ? regole : [])
      .map(r => String(r || '').trim().slice(0, 180)).filter(Boolean).slice(0, MAX_RULES),
    esperimentoInCorso: null,
    scartate: [],
    ultimoAggiornamento: '',
  };
}

function loadAll(db) {
  const raw = kvGet(db, KV_KEY, []);
  return Array.isArray(raw) ? raw : [];
}

function saveAll(db, list) {
  kvSet(db, KV_KEY, list.slice(0, MAX_MISSIONS));
}

export function list(db) {
  return loadAll(db);
}

export function get(db, id) {
  const key = slug(id, '');
  if (!key) return null;
  return loadAll(db).find(m => m.id === key) || null;
}

export function getByProject(db, progetto) {
  const p = slug(progetto, '');
  if (!p) return null;
  return loadAll(db).find(m => slug(m.progetto, '') === p) || null;
}

/** Crea (o aggiorna se stesso id) una Missione generica per qualunque progetto. */
export function create(db, input = {}, ms = Date.now(), tz = 'Europe/Rome') {
  const at = nowIso(ms, tz);
  const titolo = String(input.titolo || input.obiettivo || 'Nuova missione').trim().slice(0, 100);
  const progetto = slug(input.progetto || titolo, 'generale');
  const id = slug(input.id || progetto, `m-${ms}`);
  const all = loadAll(db);
  const existingIdx = all.findIndex(m => m.id === id);

  const nodi = (Array.isArray(input.nodi) ? input.nodi : []).slice(0, MAX_NODES).map(sanitizeNode);
  const milestone = (Array.isArray(input.milestone) ? input.milestone : [])
    .map(x => String(x || '').trim().slice(0, 160)).filter(Boolean).slice(0, 10);

  const mission = existingIdx >= 0 ? {
    ...all[existingIdx],
    titolo: input.titolo ? titolo : all[existingIdx].titolo,
    obiettivo: input.obiettivo ? String(input.obiettivo).trim().slice(0, 400) : all[existingIdx].obiettivo,
    metricaChiave: input.metricaChiave ? String(input.metricaChiave).trim().slice(0, 40) : all[existingIdx].metricaChiave,
    nodi: nodi.length ? nodi : all[existingIdx].nodi,
    milestone: milestone.length ? milestone : all[existingIdx].milestone,
    aggiornataIl: at,
  } : {
    id,
    titolo,
    progetto,
    obiettivo: String(input.obiettivo || titolo).trim().slice(0, 400),
    metricaChiave: String(input.metricaChiave || 'views').trim().slice(0, 40),
    stato: cleanState(input.stato, 'READY'),
    milestone,
    nodi,
    playbook: emptyPlaybook(input.regoleIniziali),
    metriche: [],
    ultimaDiagnosi: null,
    creataIl: at,
    aggiornataIl: at,
  };

  if (existingIdx >= 0) all[existingIdx] = mission;
  else all.unshift(mission);
  saveAll(db, all);
  return mission;
}

/** Missione pilota preconfigurata per Monomythos (creata una sola volta, idempotente). */
export function ensureMonomythos(db, ms = Date.now(), tz = 'Europe/Rome') {
  const existing = get(db, 'monomythos') || getByProject(db, 'monomythos');
  if (existing) return existing;
  return create(db, {
    id: 'monomythos',
    titolo: 'Monomythos — Crescita video a ciclo chiuso',
    progetto: 'monomythos',
    obiettivo: 'Leggere l\'andamento reale dei video su TikTok e Instagram, diagnosticare cosa frena views e tempo di visione, aggiornare il Playbook editoriale e migliorare i video successivi.',
    metricaChiave: 'views',
    milestone: [
      'Raccogliere almeno 5 video con metriche reali da TikTok Studio e Meta Business Suite',
      'Completare il primo ciclo di esperimento sul Playbook (3-5 video) con verifica delta',
      'Aumentare la media views o il tempo medio di visione rispetto alla baseline',
    ],
    regoleIniziali: [
      'Apri nei primi 2 secondi con un gancio diretto legato al tema del video.',
      'Mantieni ritmo serrato eliminando pause e ripetizioni.',
    ],
    nodi: [
      { id: 'estrai-metriche', livello: 1, titolo: 'Leggi statistiche da TikTok Studio e Meta Business Suite', tool: 'bridge.read_metrics', milestone: 'Metriche aggiornate salvate', stato: 'READY' },
      { id: 'analizza-playbook', parentId: 'estrai-metriche', livello: 2, titolo: 'Analizza andamento e aggiorna Playbook Monomythos', tool: 'missioni.adatta', milestone: 'Playbook aggiornato con 1-2 variabili in test', stato: 'READY' },
      { id: 'monta-video', parentId: 'analizza-playbook', livello: 2, titolo: 'Monta prossimo video applicando il Playbook attivo', tool: 'pc.montaggio', milestone: 'finale.mp4 pronto con revisione >= 8', stato: 'WAITING_DEVICE' },
      { id: 'pubblica-video', parentId: 'monta-video', livello: 3, titolo: 'Prepara pubblicazione su TikTok Studio / Meta Suite e chiedi conferma', tool: 'bridge.prepare_upload', irreversible: true, milestone: 'Conferma del Capo prima di pubblicare', stato: 'WAITING_USER' },
    ],
  }, ms, tz);
}

/** Restituisce il prossimo nodo eseguibile (stato READY con eventuale genitore già DONE). */
export function nextReadyNode(mission) {
  if (!mission || !Array.isArray(mission.nodi)) return null;
  const byId = new Map(mission.nodi.map(n => [n.id, n]));
  return mission.nodi.find(n => {
    if (n.stato !== 'READY') return false;
    if (n.parentId) {
      const parent = byId.get(n.parentId);
      if (parent && parent.stato !== 'DONE') return false;
    }
    return true;
  }) || null;
}

function computeMissionState(mission) {
  const nodi = mission.nodi || [];
  if (!nodi.length) return mission.stato || 'READY';
  if (nodi.every(n => n.stato === 'DONE')) return 'DONE';
  if (nodi.some(n => n.stato === 'FAILED')) return 'WAITING_USER';
  if (nodi.some(n => n.stato === 'WAITING_USER')) return 'WAITING_USER';
  if (nodi.some(n => n.stato === 'RUNNING')) return 'RUNNING';
  if (nodi.some(n => n.stato === 'WAITING_DEVICE')) return 'WAITING_DEVICE';
  if (nodi.some(n => n.stato === 'WAITING_EXTERNAL')) return 'WAITING_EXTERNAL';
  return 'READY';
}

/**
 * Registra l'esito normalizzato (Strato 2) di un nodo con controllo di idempotenza e guardrail irreversibilità.
 * Se runKey è uguale all'ultimo eseguito sul nodo, ignora il duplicato senza nuove scritture.
 */
export function recordToolResult(db, missionId, nodeId, rawResult, opts = {}, ms = Date.now(), tz = 'Europe/Rome') {
  const all = loadAll(db);
  const idx = all.findIndex(m => m.id === slug(missionId, ''));
  if (idx < 0) return { ok: false, error: 'missione non trovata' };
  const mission = all[idx];
  const node = (mission.nodi || []).find(n => n.id === slug(nodeId, ''));
  if (!node) return { ok: false, error: 'nodo non trovato' };

  const runKey = String(opts.runKey || '').slice(0, 80);
  if (runKey && node.runKey === runKey) {
    return { ok: true, duplicate: true, mission, node };
  }

  const at = nowIso(ms, tz);
  const res = normalizeToolResult(rawResult);
  if (runKey) node.runKey = runKey;
  node.aggiornatoIl = at;

  // Guardrail azioni irreversibili: senza conferma esplicita del Capo si ferma sempre in WAITING_USER.
  if (node.irreversible && !opts.confirmed) {
    node.stato = 'WAITING_USER';
    node.evidenza = res.evidence || 'In attesa di conferma del Capo prima di eseguire azione irreversibile.';
    mission.stato = computeMissionState(mission);
    mission.aggiornataIl = at;
    saveAll(db, all);
    pushInbox(db, at, 'missione', `Missione "${mission.titolo}": serve la tua conferma per "${node.titolo}".`);
    return { ok: true, needsConfirmation: true, mission, node };
  }

  if (opts.waitingState && VALID_STATES.has(String(opts.waitingState).toUpperCase())) {
    node.stato = String(opts.waitingState).toUpperCase();
    node.evidenza = res.evidence || res.effect;
  } else if (res.ok) {
    node.stato = 'DONE';
    node.evidenza = res.effect || res.evidence || 'completato';
  } else {
    node.tentativi = (node.tentativi || 0) + 1;
    node.evidenza = res.evidence || 'errore strumento';
    if (res.retryable && node.tentativi < (node.maxTentativi || 2)) {
      node.stato = 'READY';
    } else {
      node.stato = 'FAILED';
      pushInbox(db, at, 'missione', `Missione "${mission.titolo}": passo "${node.titolo}" bloccato (${node.evidenza}).`);
      logEvent(db, at, 'error', `missione ${mission.id}/${node.id} fallita: ${node.evidenza}`);
    }
  }

  mission.stato = computeMissionState(mission);
  mission.aggiornataIl = at;
  saveAll(db, all);
  return { ok: true, duplicate: false, mission, node, result: res };
}

/** Aggiorna manualmente stato di un nodo o sblocca un WAITING_USER confermato dal Capo. */
export function updateNodeState(db, missionId, nodeId, patch = {}, ms = Date.now(), tz = 'Europe/Rome') {
  const all = loadAll(db);
  const idx = all.findIndex(m => m.id === slug(missionId, ''));
  if (idx < 0) return null;
  const mission = all[idx];
  const node = (mission.nodi || []).find(n => n.id === slug(nodeId, ''));
  if (!node) return null;
  const at = nowIso(ms, tz);
  if (patch.stato) node.stato = cleanState(patch.stato, node.stato);
  if (typeof patch.evidenza === 'string') node.evidenza = patch.evidenza.slice(0, 320);
  if (patch.resetTentativi) node.tentativi = 0;
  node.aggiornatoIl = at;
  mission.stato = computeMissionState(mission);
  mission.aggiornataIl = at;
  saveAll(db, all);
  return mission;
}

function cleanNum(v) {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : 0;
}

/**
 * Registra una o più metriche reali (es. da Kestra Bridge Chrome, statistiche.json o altri adattatori).
 * Deduplica per (id, piattaforma) così aggiornamenti 24h -> 72h sovrascrivono lo stesso contenuto.
 */
export function recordMetrics(db, missionId, samples, ms = Date.now(), tz = 'Europe/Rome') {
  const all = loadAll(db);
  const idx = all.findIndex(m => m.id === slug(missionId, ''));
  if (idx < 0) return { ok: false, error: 'missione non trovata' };
  const mission = all[idx];
  const at = nowIso(ms, tz);
  const arr = Array.isArray(samples) ? samples : [samples];
  const list = Array.isArray(mission.metriche) ? [...mission.metriche] : [];

  let added = 0;
  let updated = 0;
  for (const raw of arr) {
    if (!raw || typeof raw !== 'object') continue;
    const piattaforma = slug(raw.piattaforma || raw.platform || 'generale', 'generale');
    const itemId = String(raw.id || raw.videoId || raw.titolo || `${piattaforma}-${ms}-${added}`).trim().slice(0, 100);
    const num = raw.numeri && typeof raw.numeri === 'object' ? raw.numeri : raw;
    const par = raw.parametri && typeof raw.parametri === 'object' ? raw.parametri : {};
    const entry = {
      id: itemId,
      titolo: String(raw.titolo || raw.title || itemId).trim().slice(0, 120),
      piattaforma,
      data: String(raw.data || raw.publishedAt || at).slice(0, 40),
      fonte: String(raw.fonte || raw.source || 'bridge').slice(0, 40),
      parametri: {
        durata: cleanNum(par.durata ?? raw.durata),
        tipoGancio: String(par.tipoGancio || par.gancio || raw.tipoGancio || '').trim().slice(0, 60),
        tema: String(par.tema || raw.tema || '').trim().slice(0, 60),
        orario: String(par.orario || raw.orario || '').trim().slice(0, 20),
      },
      numeri: {
        views: cleanNum(num.views ?? num.visualizzazioni ?? num.plays),
        like: cleanNum(num.like ?? num.likes),
        commenti: cleanNum(num.commenti ?? num.comments),
        salvataggi: cleanNum(num.salvataggi ?? num.saves),
        condivisioni: cleanNum(num.condivisioni ?? num.shares),
        watchTimeSec: cleanNum(num.watchTimeSec ?? num.watch_time_sec ?? num.tempoMedio),
        completionPct: cleanNum(num.completionPct ?? num.completion_pct ?? num.completamento),
        valore: cleanNum(num.valore ?? num.value),
      },
      esperimentoId: String(raw.esperimentoId || mission.playbook?.esperimentoInCorso?.id || '').slice(0, 60),
      aggiornatoIl: at,
    };

    const existing = list.findIndex(x => x.id === entry.id && x.piattaforma === entry.piattaforma);
    if (existing >= 0) {
      // Mantiene i parametri già noti se il nuovo aggiornamento porta solo numeri.
      const prev = list[existing];
      entry.parametri = {
        durata: entry.parametri.durata || prev.parametri?.durata || 0,
        tipoGancio: entry.parametri.tipoGancio || prev.parametri?.tipoGancio || '',
        tema: entry.parametri.tema || prev.parametri?.tema || '',
        orario: entry.parametri.orario || prev.parametri?.orario || '',
      };
      entry.esperimentoId = prev.esperimentoId || entry.esperimentoId;
      list[existing] = entry;
      updated++;
    } else {
      list.push(entry);
      added++;
    }

    // Collega il campione all'esperimento in corso se coerente.
    const exp = mission.playbook?.esperimentoInCorso;
    if (exp && entry.esperimentoId === exp.id) {
      exp.campioni = Array.isArray(exp.campioni) ? exp.campioni : [];
      const key = `${entry.piattaforma}:${entry.id}`;
      if (!exp.campioni.includes(key)) exp.campioni.push(key);
    }
  }

  mission.metriche = list.slice(-MAX_METRICS);
  mission.aggiornataIl = at;
  saveAll(db, all);
  return { ok: true, added, updated, totale: mission.metriche.length, mission };
}

function metricValue(entry, key = 'views') {
  const n = entry?.numeri || {};
  if (key in n && Number.isFinite(Number(n[key]))) return Number(n[key]);
  return Number(n.views || n.valore || 0);
}

function avg(nums) {
  if (!nums.length) return 0;
  return Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 100) / 100;
}

/** Analisi deterministica a 0 token sulle metriche della missione. */
export function summarizeMetrics(metriche = [], metricaChiave = 'views') {
  const list = Array.isArray(metriche) ? metriche : [];
  if (!list.length) return { count: 0, metricaChiave, mediaTotale: 0, mediaRecenti: 0, baseline: 0, deltaPct: 0, top: [], flop: [], perDurata: {}, perGancio: {} };

  const vals = list.map(x => metricValue(x, metricaChiave));
  const recentN = Math.min(5, Math.max(1, Math.floor(list.length / 2) || list.length));
  const recent = list.slice(-recentN);
  const older = list.slice(0, Math.max(0, list.length - recentN));
  const mediaRecenti = avg(recent.map(x => metricValue(x, metricaChiave)));
  const baseline = older.length ? avg(older.map(x => metricValue(x, metricaChiave))) : avg(vals);
  const deltaPct = baseline > 0 ? Math.round(((mediaRecenti - baseline) / baseline) * 100) : 0;

  const sorted = [...list].sort((a, b) => metricValue(b, metricaChiave) - metricValue(a, metricaChiave));
  const compact = (x) => ({
    titolo: x.titolo,
    piattaforma: x.piattaforma,
    val: metricValue(x, metricaChiave),
    watchTimeSec: x.numeri?.watchTimeSec || 0,
    completionPct: x.numeri?.completionPct || 0,
    durata: x.parametri?.durata || 0,
    gancio: x.parametri?.tipoGancio || '',
    tema: x.parametri?.tema || '',
  });

  const perDurata = {};
  const buckets = { breve: [], media: [], lunga: [] };
  for (const x of list) {
    const d = Number(x.parametri?.durata || 0);
    if (!d) continue;
    if (d <= 25) buckets.breve.push(metricValue(x, metricaChiave));
    else if (d <= 45) buckets.media.push(metricValue(x, metricaChiave));
    else buckets.lunga.push(metricValue(x, metricaChiave));
  }
  for (const [k, v] of Object.entries(buckets)) if (v.length) perDurata[k] = { n: v.length, media: avg(v) };

  const perGancio = {};
  for (const x of list) {
    const g = String(x.parametri?.tipoGancio || '').toLowerCase().trim();
    if (!g) continue;
    (perGancio[g] ||= []).push(metricValue(x, metricaChiave));
  }
  for (const k of Object.keys(perGancio)) perGancio[k] = { n: perGancio[k].length, media: avg(perGancio[k]) };

  return {
    count: list.length,
    metricaChiave,
    mediaTotale: avg(vals),
    mediaRecenti,
    baseline,
    deltaPct,
    mediaWatchTimeSec: avg(list.map(x => x.numeri?.watchTimeSec || 0).filter(Boolean)),
    mediaCompletionPct: avg(list.map(x => x.numeri?.completionPct || 0).filter(Boolean)),
    top: sorted.slice(0, 3).map(compact),
    flop: sorted.slice(-3).reverse().map(compact),
    perDurata,
    perGancio,
  };
}

/** Verifica un esperimento in corso quando raggiunge la finestra prevista (3-5 campioni): conferma o rollback. */
export function evaluateExperiment(mission, at = '') {
  const pb = mission?.playbook;
  const exp = pb?.esperimentoInCorso;
  if (!exp) return { evaluated: false };
  const finestra = Math.max(3, Math.min(5, Math.trunc(Number(exp.finestra) || 3)));
  const keys = Array.isArray(exp.campioni) ? exp.campioni : [];
  if (keys.length < finestra) {
    return { evaluated: false, progress: `${keys.length}/${finestra}` };
  }

  const keySet = new Set(keys);
  const samples = (mission.metriche || []).filter(m => keySet.has(`${m.piattaforma}:${m.id}`));
  if (samples.length < finestra) return { evaluated: false, progress: `${samples.length}/${finestra}` };

  const mediaExp = avg(samples.map(s => metricValue(s, mission.metricaChiave)));
  const baseline = Number(exp.baseline || 0);
  const deltaPct = baseline > 0 ? Math.round(((mediaExp - baseline) / baseline) * 100) : (mediaExp > 0 ? 100 : 0);
  const passed = deltaPct >= 10;

  if (passed) {
    for (const v of (exp.variabili || []).slice(0, 2)) {
      if (v && !pb.regoleAttive.includes(v)) pb.regoleAttive.push(v);
    }
    pb.regoleAttive = pb.regoleAttive.slice(-MAX_RULES);
  } else {
    pb.scartate = Array.isArray(pb.scartate) ? pb.scartate : [];
    pb.scartate.push({
      ipotesi: exp.ipotesi,
      variabili: exp.variabili || [],
      deltaPct,
      chiusoIl: at,
    });
    pb.scartate = pb.scartate.slice(-MAX_DISCARDED);
  }

  const verdetto = {
    evaluated: true,
    passed,
    esperimentoId: exp.id,
    ipotesi: exp.ipotesi,
    variabili: exp.variabili || [],
    baseline,
    mediaExp,
    deltaPct,
  };
  pb.esperimentoInCorso = null;
  pb.versione = (pb.versione || 1) + 1;
  pb.ultimoAggiornamento = at;
  return verdetto;
}

/** Costruisce il prompt snello Passo 0 (<1.500 token garantiti) per la diagnosi adattiva. */
export function buildAdaptPrompt(mission, summary) {
  const pb = mission.playbook || emptyPlaybook();
  const payload = {
    missione: mission.titolo,
    obiettivo: mission.obiettivo,
    metricaChiave: mission.metricaChiave,
    riepilogo: summary,
    regoleAttive: pb.regoleAttive || [],
    scartate: (pb.scartate || []).slice(-6).map(s => ({ ipotesi: s.ipotesi, deltaPct: s.deltaPct })),
  };
  let user = `DATI MISSIONE:\n${JSON.stringify(payload)}`;
  const maxUser = MAX_PROMPT_CHARS - ADAPT_SYSTEM.length;
  if (user.length > maxUser) user = user.slice(0, maxUser - 3) + '...';
  return [
    { role: 'system', content: ADAPT_SYSTEM },
    { role: 'user', content: user },
  ];
}

function parseJson(text) {
  const raw = String(text || '');
  const start = raw.indexOf('{');
  if (start < 0) return null;
  for (let end = raw.lastIndexOf('}'); end > start; end = raw.lastIndexOf('}', end - 1)) {
    try { return JSON.parse(raw.slice(start, end + 1)); } catch { /* riprova */ }
  }
  return null;
}

function fallbackDiagnosis(summary) {
  const d = summary.perDurata || {};
  if (d.breve && d.lunga && d.breve.media > d.lunga.media * 1.15) {
    return {
      diagnosi: `I contenuti brevi (<=25s, media ${d.breve.media}) superano quelli lunghi (>45s, media ${d.lunga.media}).`,
      ipotesi: 'Ridurre la durata sotto i 25 secondi aumenta completamento e visualizzazioni.',
      variabili: ['Mantieni la durata finale sotto i 25 secondi', 'Apri direttamente sul punto chiave senza introduzione'],
      finestra: 4,
      azioneConsigliata: 'Applica il limite 25s nei prossimi 4 video e confronta la media con la baseline.',
    };
  }
  return {
    diagnosi: `Media recente ${summary.mediaRecenti} vs baseline ${summary.baseline} (${summary.deltaPct >= 0 ? '+' : ''}${summary.deltaPct}%).`,
    ipotesi: 'Un gancio visivo + domanda nei primi 2 secondi riduce l\'abbandono iniziale.',
    variabili: ['Usa un gancio a domanda diretta nei primi 2 secondi (max 6 parole)'],
    finestra: 3,
    azioneConsigliata: 'Testa il gancio diretto nei prossimi 3 cicli.',
  };
}

/**
 * Sincronizza automaticamente i dati reali di Monomythos gestiti dall'app Centro social
 * (ramo hub-dati di AlexxCast/Monomytos: statistiche.json e pubblicazioni.json).
 * Funziona 24/7 sul Worker Cloudflare senza PC acceso e senza nuove chiavi API.
 */
export async function syncFromCentroSocial(db, deps = {}, ms = Date.now(), tz = 'Europe/Rome') {
  ensureMonomythos(db, ms, tz);
  let data;
  try {
    data = await social.load(deps, ms);
  } catch (e) {
    return { ok: false, error: `Centro social non raggiungibile: ${e?.message || e}` };
  }
  const samples = [];
  const platforms = data?.stat?.piattaforme || {};
  for (const [plat, info] of Object.entries(platforms)) {
    const videos = Array.isArray(info?.video) ? info.video : [];
    for (let i = 0; i < videos.length; i++) {
      const v = videos[i];
      if (!v || typeof v !== 'object') continue;
      const id = String(v.id || v.link || `${plat}-${v.data || i}-${String(v.titolo || '').slice(0, 24)}`).slice(0, 100);
      samples.push({
        id,
        titolo: String(v.titolo || v.title || id).slice(0, 120),
        piattaforma: plat,
        data: String(v.data || v.publishedAt || ''),
        fonte: 'centro-social',
        parametri: {
          durata: cleanNum(v.durata ?? v.duration ?? v.durata_sec),
          tipoGancio: String(v.gancio || v.tipo_gancio || '').slice(0, 60),
          tema: String(v.tema || v.argomento || '').slice(0, 60),
          orario: String(v.data || '').slice(11, 16),
        },
        numeri: {
          views: cleanNum(v.visualizzazioni ?? v.views ?? v.plays),
          like: cleanNum(v.like ?? v.likes ?? v.mi_piace),
          commenti: cleanNum(v.commenti ?? v.comments),
          salvataggi: cleanNum(v.salvataggi ?? v.saves),
          condivisioni: cleanNum(v.condivisioni ?? v.shares),
          watchTimeSec: cleanNum(v.watch_time_sec ?? v.tempo_medio ?? v.avg_watch_time),
          completionPct: cleanNum(v.completamento ?? v.completion_pct),
        },
      });
    }
  }
  // Eventuali numeri presenti direttamente in pubblicazioni.json (se statistiche.json è parziale).
  for (const p of Array.isArray(data?.pubb) ? data.pubb : []) {
    if (!p || p.prova || !p.piattaforme) continue;
    for (const [plat, e] of Object.entries(p.piattaforme)) {
      if (!e || typeof e !== 'object') continue;
      const views = cleanNum(e.visualizzazioni ?? e.views ?? e.plays);
      const like = cleanNum(e.like ?? e.likes);
      if (!views && !like) continue;
      samples.push({
        id: String(e.id || p.id || `${plat}-${p.data || ''}`).slice(0, 100),
        titolo: String(p.titolo || p.id || plat).slice(0, 120),
        piattaforma: plat,
        data: String(p.data || ''),
        fonte: 'centro-social',
        parametri: {
          durata: cleanNum(p.durata ?? e.durata),
          tema: String(p.tema || p.categoria || '').slice(0, 60),
          orario: String(p.data || '').slice(11, 16),
        },
        numeri: {
          views,
          like,
          commenti: cleanNum(e.commenti ?? e.comments),
          salvataggi: cleanNum(e.salvataggi ?? e.saves),
          condivisioni: cleanNum(e.condivisioni ?? e.shares),
        },
      });
    }
  }
  if (!samples.length) return { ok: true, added: 0, updated: 0, totale: get(db, 'monomythos')?.metriche?.length || 0, fonte: 'centro-social' };
  return { ...recordMetrics(db, 'monomythos', samples, ms, tz), fonte: 'centro-social' };
}

/**
 * Ciclo adattivo completo:
 * 1) verifica eventuale esperimento in corso (0 token);
 * 2) se libero e ci sono >=3 metriche, formula diagnosi + 1 esperimento (1-2 variabili) con prompt snello <1.500 token;
 * 3) aggiorna il Playbook della missione.
 */
export async function analizzaEAdatta(db, env, deps = {}, missionId, ms = Date.now(), tz = 'Europe/Rome') {
  const targetId = slug(missionId, '');
  if (targetId === 'monomythos' && deps.syncCentro === true) {
    await syncFromCentroSocial(db, deps, ms, tz).catch(() => null);
  }
  const all = loadAll(db);
  const idx = all.findIndex(m => m.id === targetId);
  if (idx < 0) return { ok: false, error: 'missione non trovata' };
  const mission = all[idx];
  const at = nowIso(ms, tz);
  mission.playbook = mission.playbook || emptyPlaybook();

  const summary = summarizeMetrics(mission.metriche, mission.metricaChiave);
  const expVerdict = evaluateExperiment(mission, at);

  if (expVerdict.evaluated) {
    const esito = expVerdict.passed
      ? `confermato (+${expVerdict.deltaPct}%) e aggiunto al Playbook`
      : `scartato (${expVerdict.deltaPct}%, rollback eseguito)`;
    pushInbox(db, at, 'missione', `Missione "${mission.titolo}": esperimento "${expVerdict.ipotesi}" ${esito}.`);
  }

  let newExperiment = null;
  let modelUsed = 'locale-deterministico';
  if (!mission.playbook.esperimentoInCorso && summary.count >= 3) {
    const messages = buildAdaptPrompt(mission, summary);
    let parsed = null;
    if (deps.noModel !== true) {
      try {
        const r = await router.chat(db, env, {
          tier: 'smart', cloudOnly: true, maxTokens: 550, temperature: 0.3, timeoutMs: 25_000,
          fetchFn: deps.fetchFn, now: deps.now || (() => ms), tz,
          build: () => messages,
        });
        parsed = parseJson(r?.text);
        if (parsed) modelUsed = r?.key || 'cloud';
      } catch { /* fallback deterministico sotto */ }
    }
    const diag = (parsed && parsed.diagnosi && Array.isArray(parsed.variabili) && parsed.variabili.length)
      ? parsed
      : fallbackDiagnosis(summary);

    const variabili = diag.variabili.map(v => String(v || '').trim().slice(0, 160)).filter(Boolean).slice(0, 2);
    const expId = `exp-${mission.playbook.versione + 1}-${ms}`;
    newExperiment = {
      id: expId,
      ipotesi: String(diag.ipotesi || diag.diagnosi).trim().slice(0, 220),
      variabili,
      finestra: Math.max(3, Math.min(5, Math.trunc(Number(diag.finestra) || 4))),
      baseline: summary.mediaRecenti || summary.mediaTotale,
      iniziatoIl: at,
      campioni: [],
    };
    mission.playbook.esperimentoInCorso = newExperiment;
    mission.playbook.versione = (mission.playbook.versione || 1) + 1;
    mission.playbook.ultimoAggiornamento = at;
    mission.ultimaDiagnosi = {
      data: at,
      modello: modelUsed,
      diagnosi: String(diag.diagnosi || '').slice(0, 260),
      azioneConsigliata: String(diag.azioneConsigliata || '').slice(0, 220),
    };
  }

  mission.aggiornataIl = at;
  saveAll(db, all);
  let centroPublished = null;
  if (targetId === 'monomythos' && deps.publishCentro === true && social.tokenOf(env)) {
    try {
      centroPublished = await social.publishPlaybookToCentro(env, deps, mission.playbook, summary);
    } catch (e) {
      centroPublished = { ok: false, error: String(e?.message || e).slice(0, 160) };
    }
  }
  return { ok: true, summary, expVerdict, newExperiment, model: modelUsed, centroPublished, mission };
}

/**
 * Battito giornaliero 24/7 sul Worker Cloudflare (funziona anche a PC spento):
 * - 0 scritture e 0 chiamate per 23h59m su 24 (controlla il giorno in memoria e nella missione);
 * - 1 volta al giorno sincronizza i dati da Centro social, aggiorna il Playbook vivo di Monomythos
 *   e pubblica hub-dati/playbook.json così promo-video.yml su GitHub Actions applica le nuove regole.
 */
export async function dailyTick(db, env, deps = {}, ms = Date.now(), tz = 'Europe/Rome') {
  const day = todayOf(ms, tz);
  if (memGet(db, 'missioniDailyDay', '') === day) return { skipped: 'gia-fatto-oggi' };
  const m = get(db, 'monomythos') || getByProject(db, 'monomythos');
  if (!m) { memSet(db, 'missioniDailyDay', day); return { skipped: 'nessuna-missione-monomythos' }; }
  if (m.lastDailySyncDay === day) { memSet(db, 'missioniDailyDay', day); return { skipped: 'gia-fatto-oggi' }; }

  memSet(db, 'missioniDailyDay', day);
  const sync = await syncFromCentroSocial(db, deps, ms, tz).catch(e => ({ ok: false, error: e?.message || String(e) }));
  const adapt = await analizzaEAdatta(db, env, {
    ...deps,
    publishCentro: true,
  }, 'monomythos', ms, tz).catch(e => ({ ok: false, error: e?.message || String(e) }));

  const all = loadAll(db);
  const idx = all.findIndex(x => x.id === 'monomythos');
  if (idx >= 0) {
    all[idx].lastDailySyncDay = day;
    saveAll(db, all);
  }
  return { ok: true, day, sync, adapt };
}

/**
 * Restituisce un blocco compatto (<=900 caratteri) con il Playbook attivo da iniettare
 * nel REGISTA di montaggio.js o in qualunque altro agente/progetto.
 */
export function playbookForPrompt(db, hint = '') {
  const all = loadAll(db);
  if (!all.length) return '';
  const low = String(hint || '').toLowerCase();
  let m = null;
  if (low) {
    m = all.find(x => low.includes(x.id) || low.includes(x.progetto));
  }
  if (!m && /monomythos|monomitos|tiktok|instagram|reel|short|video/i.test(low)) {
    m = all.find(x => x.id === 'monomythos' || x.progetto === 'monomythos') || null;
  }
  if (!m) return '';

  const pb = m.playbook || {};
  const rules = Array.isArray(pb.regoleAttive) ? pb.regoleAttive : [];
  const exp = pb.esperimentoInCorso;
  const avoid = (pb.scartate || []).slice(-3).map(s => (s.variabili || []).join('; ')).filter(Boolean);
  if (!rules.length && !exp && !avoid.length) return '';

  const lines = [`PLAYBOOK ATTIVO (${m.titolo}, v${pb.versione || 1}):`];
  if (rules.length) lines.push(`- Regole confermate: ${rules.join(' | ')}`);
  if (exp) lines.push(`- Esperimento in test (${(exp.campioni || []).length}/${exp.finestra}): ${(exp.variabili || []).join(' | ')} (ipotesi: ${exp.ipotesi})`);
  if (avoid.length) lines.push(`- Evita (già provati senza miglioramento): ${avoid.join(' | ')}`);
  return lines.join('\n').slice(0, 900);
}

/** Report esecutivo periodico della missione: fatto, in corso, bloccato, Playbook e cosa serve dal Capo. */
export function buildReport(mission) {
  if (!mission) return null;
  const nodi = mission.nodi || [];
  const fatto = nodi.filter(n => n.stato === 'DONE').map(n => n.titolo);
  const inCorso = nodi.filter(n => ['READY', 'RUNNING', 'WAITING_DEVICE', 'WAITING_EXTERNAL'].includes(n.stato))
    .map(n => `${n.titolo} [${n.stato}]`);
  const bloccato = nodi.filter(n => n.stato === 'FAILED').map(n => `${n.titolo}: ${n.evidenza}`);
  const cosaServeDalCapo = nodi.filter(n => n.stato === 'WAITING_USER')
    .map(n => `${n.titolo}${n.evidenza ? ` (${n.evidenza})` : ''}`);

  const summary = summarizeMetrics(mission.metriche, mission.metricaChiave);
  const pb = mission.playbook || emptyPlaybook();
  const righe = [
    `REPORT MISSIONE: ${mission.titolo} [${mission.stato}]`,
    `Obiettivo: ${mission.obiettivo}`,
    `Metriche (${summary.count} campioni, ${summary.metricaChiave}): media recente ${summary.mediaRecenti} vs baseline ${summary.baseline} (${summary.deltaPct >= 0 ? '+' : ''}${summary.deltaPct}%).`,
    `Fatto (${fatto.length}): ${fatto.length ? fatto.join('; ') : 'nessuno ancora'}.`,
    `In corso (${inCorso.length}): ${inCorso.length ? inCorso.join('; ') : 'nessuno'}.`,
    bloccato.length ? `Bloccato: ${bloccato.join('; ')}.` : '',
    cosaServeDalCapo.length ? `Serve dal Capo: ${cosaServeDalCapo.join('; ')}.` : '',
    pb.esperimentoInCorso
      ? `Esperimento in corso (${(pb.esperimentoInCorso.campioni || []).length}/${pb.esperimentoInCorso.finestra}): ${(pb.esperimentoInCorso.variabili || []).join(' + ')}.`
      : `Playbook v${pb.versione || 1}: ${(pb.regoleAttive || []).length} regole attive.`,
  ].filter(Boolean);

  return {
    id: mission.id,
    titolo: mission.titolo,
    progetto: mission.progetto,
    stato: mission.stato,
    fatto,
    inCorso,
    bloccato,
    cosaServeDalCapo,
    metriche: summary,
    playbook: pb,
    ultimaDiagnosi: mission.ultimaDiagnosi || null,
    testo: righe.join('\n'),
  };
}
