// Salute dal polso: un ingresso unico per il battito (e altri valori) da qualunque sorgente.
// Alessio (28/11): "basta che esista l'architettura: appena lo connetto a un orologio X parte".
// Sorgenti previste: Health Connect sul telefono (raccoglie Samsung Health, Fitbit, Mi Fitness, Garmin, Pixel Watch…),
// l'app per orologio Wear OS, un dispositivo ESP32 con sensore. Tutte mandano POST /api/salute:
//   { source: "health-connect|wear|esp32|…", samples: [{ at: ms, bpm: 72 }], steps?: n }
// Kestra controlla da sola i valori (zero modelli) e se qualcosa non torna si attiva e lo dice, anche di notte.
// Non è un dispositivo medico: dice cosa potrebbe essere e quando chiamare il 112, mai una diagnosi.

import { kvGet, kvSet, memGet, memSet } from './db.js';
import * as initiative from './initiative.js';

const LIVE_KEY = 'saluteLive';
const STATE_KEY = 'saluteStato';
const WINDOW_MS = 30 * 60_000;
export const LIMITS = { high: 120, veryHigh: 150, low: 40, sustainMs: 10 * 60_000 };

const clean = (list, ms) => (Array.isArray(list) ? list : [])
  .map(x => ({ at: Number(x?.at) || ms, bpm: Math.round(Number(x?.bpm)) }))
  .filter(x => x.bpm >= 25 && x.bpm <= 240 && x.at <= ms + 60_000 && ms - x.at < 6 * 3600_000);

/** Movimento recente dal telefono (passi): con l'allenamento un battito alto è normale. */
function moving(db, b) {
  if (b.activity === true || /allenament|corsa|sport|workout|exercise/i.test(String(b.activityName || ''))) return true;
  const steps10 = Number(b.steps10min);
  return Number.isFinite(steps10) && steps10 > 600;
}

/**
 * Nuove letture. Le tiene in memoria (mezz'ora) e scrive nel database solo il riassunto, al massimo ogni 10 minuti:
 * ogni scrittura conta nel limite gratuito di Cloudflare.
 */
export function ingest(db, b, ms, tz) {
  const fresh = clean(b?.samples, ms);
  const live = (memGet(db, LIVE_KEY, []) || []).filter(x => ms - x.at < WINDOW_MS);
  for (const s of fresh) if (!live.some(x => x.at === s.at)) live.push(s);
  live.sort((a, c) => a.at - c.at);
  memSet(db, LIVE_KEY, live.slice(-400));
  const source = String(b?.source || 'sconosciuta').slice(0, 30);
  const last = live[live.length - 1];
  const prev = kvGet(db, STATE_KEY, null);
  if (last && (!prev || ms - Number(prev.savedAt || 0) > 10 * 60_000 || prev.source !== source)) {
    kvSet(db, STATE_KEY, { source, bpm: last.bpm, at: last.at, savedAt: ms });
  }
  const alert = check(db, live, { moving: moving(db, b || {}), source }, ms, tz);
  return { ok: true, received: fresh.length, alert };
}

/** Battito fuori misura per almeno 10 minuti (non un picco solo). */
export function verdict(live, { moving: isMoving = false } = {}, ms) {
  const recent = live.filter(x => ms - x.at <= LIMITS.sustainMs + 60_000);
  if (recent.length < 3 || recent[recent.length - 1].at - recent[0].at < LIMITS.sustainMs * 0.8) return null;
  const min = Math.min(...recent.map(x => x.bpm)), max = Math.max(...recent.map(x => x.bpm));
  const avg = Math.round(recent.reduce((s, x) => s + x.bpm, 0) / recent.length);
  if (max < LIMITS.low + 1 || (avg < LIMITS.low && max < 50)) return { kind: 'basso', avg };
  if (isMoving) return min >= LIMITS.veryHigh + 30 ? { kind: 'molto-alto', avg } : null;
  if (min >= LIMITS.veryHigh) return { kind: 'molto-alto', avg };
  if (min >= LIMITS.high) return { kind: 'alto', avg };
  return null;
}

export function message(v) {
  if (v.kind === 'basso') return `Capo, il tuo battito è basso da più di dieci minuti: circa ${v.avg} al minuto. Se dormi o sei molto allenato può essere normale; se ti senti debole, confuso o svieni, chiama subito il 112. Vuoi che chiami qualcuno?`;
  if (v.kind === 'molto-alto') return `Capo, il battito è molto alto da più di dieci minuti: circa ${v.avg} al minuto, mentre sei fermo. Fermati, siediti e respira piano. Se hai dolore al petto, fiato corto o ti gira la testa, chiama subito il 112: vuoi che lo chiami io?`;
  return `Capo, il battito è alto da più di dieci minuti: circa ${v.avg} al minuto mentre sei fermo. Potrebbe essere stress o ansia, caffè o energy drink, poca acqua, febbre o poco sonno. Prova a sederti, bere e respirare lentamente per qualche minuto. Se compare dolore al petto o fiato corto, chiama il 112.`;
}

function check(db, live, opts, ms, tz) {
  const v = verdict(live, opts, ms);
  if (!v) return null;
  const urgent = v.kind !== 'alto';
  const st = initiative.propose(db, { key: 'battito:' + v.kind, text: message(v), cooldownMs: urgent ? 20 * 60_000 : 60 * 60_000, urgent: true }, ms, tz);
  return st === 'sent' || st === 'queued' ? v.kind : null;
}

/** Per la chat: l'ultimo battito noto, solo quando se ne parla. */
export const HEART_WORDS = /\b(battit\w*|cuore|bpm|pulsazion\w*|frequenza\s+cardiaca|orologio|smartwatch)\b/i;
export function context(db, ms) {
  const live = (memGet(db, LIVE_KEY, []) || []).filter(x => ms - x.at < WINDOW_MS);
  const st = kvGet(db, STATE_KEY, null);
  if (!live.length && !st) return 'SALUTE: nessun orologio o sensore collegato per ora (il battito arriva da Health Connect, dall\'orologio o da un sensore quando il Capo ne collega uno).';
  const last = live[live.length - 1] || { bpm: st.bpm, at: st.at };
  const mins = Math.round((ms - last.at) / 60_000);
  return `SALUTE (da ${st?.source || 'sensore'}): ultimo battito ${last.bpm} al minuto, ${mins <= 1 ? 'adesso' : mins + ' minuti fa'}${live.length > 2 ? `; ultima mezz'ora tra ${Math.min(...live.map(x => x.bpm))} e ${Math.max(...live.map(x => x.bpm))}` : ''}. Non sei un medico: dici cosa potrebbe essere e quando chiamare il 112.`;
}
