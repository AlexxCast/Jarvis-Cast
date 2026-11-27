// Modalità sonno di Kestra condivisa tra telefono e PC (Alessio, 27/11/2026: "per fare dormire Kestra deve
// funzionare anche sul telefono e sul PC, serve un pulsante da schiacciare").
// Lo stato vive sul server (kv 'sonno'), così chi lo cambia (pulsante dell'app, Barra Start del PC, voce sul PC)
// lo cambia per tutti: il PC lo legge nel battito, il telefono non prende il microfono finché Kestra dorme.
import { kvGet, kvSet } from './db.js';

const KEY = 'sonno';

/** Stato attuale: { on, at, by }. */
export function get(db) {
  const s = kvGet(db, KEY, null);
  return { on: !!s?.on, at: Number(s?.at) || 0, by: String(s?.by || '') };
}

/** Addormenta (on=true) o sveglia Kestra. Scrive solo se cambia davvero. */
export function set(db, on, by = '', nowMs = Date.now()) {
  const cur = get(db);
  if (cur.on === !!on) return { ...cur, changed: false };
  const next = { on: !!on, at: nowMs, by: String(by || '').slice(0, 60) };
  kvSet(db, KEY, next);
  return { ...next, changed: true };
}

const norm = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
  .replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

// Stesse frasi del PC (desktop/kestra_ascolto.py, SLEEP_RE e WAKEUP_ALONE_RE): frase intera, niente modello.
const SLEEP_RE = /^(?:kestra )?(?:(?:ora|adesso|ok|dai|puoi) )?(?:vai a dormire|vai a nanna|vai in pausa|mettiti a dormire|metti(?:ti)? in (?:modalita )?(?:sonno|pausa|riposo)|modalita (?:sonno|riposo)|dormi|buonanotte|buona notte|riposati|addormentati|vai a riposare)(?: un po| per ora| adesso| capo| grazie| kestra)*$/;
const WAKE_RE = /^(?:kestra )?(?:ehi |dai |ok |su )?(?:svegliati|risvegliati|sveglia sveglia|(?:e )?(?:il momento|ora) di svegliarsi|torna al lavoro|si torna al lavoro|torniamo al lavoro|al lavoro|buongiorno)(?: kestra| capo)*$/;

/** "Kestra, vai a dormire" scritto o detto: true = dormi, false = svegliati, null = altro. */
export function parse(text) {
  const t = norm(text);
  if (!t || t.length > 60) return null;
  if (SLEEP_RE.test(t)) return true;
  if (WAKE_RE.test(t)) return false;
  return null;
}

export const REPLY_SLEEP = 'Vado a dormire, Capo. Per svegliarmi premi il pulsante ☀ o batti le mani al PC e dimmi "Kestra, svegliati".';
export const REPLY_WAKE = 'Eccomi, Capo. Si torna al lavoro.';
