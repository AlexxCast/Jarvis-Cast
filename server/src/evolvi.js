// Auto-evoluzione 24/7 di Kestra via GitHub Actions + Claude Code (29/11/2026).
// Funziona anche a PC spento: Kestra lancia .github/workflows/kestra-evolvi.yml su AlexxCast/Jarvis-Cast,
// Claude Code nel cloud crea un branch, modifica il codice, esegue npm test, apre la PR e richiama
// POST /api/evolvi/callback così Kestra risponde nella sua interfaccia con riassunto, link PR e anteprima.
// Non fa mai merge automatico su main: unire resta sempre una scelta del Capo.

import { kvGet, kvSet, pushInbox, logEvent } from './db.js';
import { nowIso } from './clock.js';

const KV_KEY = 'evolvi';
const API = 'https://api.github.com';
const WORKFLOW = 'kestra-evolvi.yml';
const MAX_ITEMS = 20;

const repoOf = (env) => env.GITHUB_REPO || 'AlexxCast/Jarvis-Cast';
export const enabled = (env) => !!env.GITHUB_TOKEN;

function loadAll(db) {
  const raw = kvGet(db, KV_KEY, []);
  return Array.isArray(raw) ? raw : [];
}

function saveAll(db, list) {
  kvSet(db, KV_KEY, list.slice(0, MAX_ITEMS));
}

export function lista(db) {
  return loadAll(db);
}

export function get(db, id) {
  return loadAll(db).find(x => x.id === String(id || '')) || null;
}

/** Avvia il workflow GitHub Actions kestra-evolvi.yml (24/7, anche a PC spento). */
export async function avvia(db, env, deps = {}, input = {}, ms = Date.now(), tz = 'Europe/Rome') {
  const richiesta = String(input.richiesta || input.request || '').trim().slice(0, 800);
  if (!richiesta) return { ok: false, error: 'serve una richiesta' };
  if (!enabled(env)) return { ok: false, error: 'manca GITHUB_TOKEN nei Secrets del Worker' };

  const id = `ev-${ms.toString(36)}`;
  const area = String(input.area || 'auto').trim().slice(0, 30);
  const contesto = String(input.contesto || '').trim().slice(0, 800);
  const at = nowIso(ms, tz);
  const fetchFn = deps.fetchFn || fetch;
  const repo = repoOf(env);

  const res = await fetchFn(`${API}/repos/${repo}/actions/workflows/${WORKFLOW}/dispatches`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${env.GITHUB_TOKEN}`,
      accept: 'application/vnd.github+json',
      'user-agent': 'jarvis-cast',
      'x-github-api-version': '2022-11-28',
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      ref: 'main',
      inputs: { task_id: id, richiesta, area, contesto },
    }),
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    return { ok: false, error: `GitHub Actions ${res.status}: ${txt.slice(0, 180)}` };
  }

  const item = {
    id,
    richiesta,
    area,
    stato: 'inviato',
    branch: `kestra/evolvi-${id}`,
    prUrl: '',
    previewUrl: '',
    riassunto: '',
    errore: '',
    creataIl: at,
    aggiornataIl: at,
  };
  const all = loadAll(db);
  all.unshift(item);
  saveAll(db, all);
  logEvent(db, at, 'evolvi', `Avviata auto-evoluzione ${id}: ${richiesta.slice(0, 120)}`);
  return {
    ok: true,
    item,
    reply: `Ho avviato la modifica in cloud (${id}), Capo. Quando la PR con i test e l'anteprima è pronta ti avviso qui.`,
  };
}

/** Callback da GitHub Actions al termine del lavoro di Claude Code. */
export function riceviEsito(db, body = {}, ms = Date.now(), tz = 'Europe/Rome') {
  const id = String(body.task_id || body.id || '').trim();
  if (!id) return { ok: false, error: 'task_id mancante' };
  const at = nowIso(ms, tz);
  const all = loadAll(db);
  let idx = all.findIndex(x => x.id === id);
  const ok = Boolean(body.ok);
  const prev = idx >= 0 ? all[idx] : { id, richiesta: String(body.richiesta || '').slice(0, 200), area: 'auto', creataIl: at };

  const item = {
    ...prev,
    stato: ok ? 'pronto' : 'errore',
    branch: String(body.branch || prev.branch || '').slice(0, 100),
    prUrl: String(body.pr_url || body.prUrl || '').slice(0, 300),
    previewUrl: String(body.preview_url || body.previewUrl || '').slice(0, 300),
    riassunto: String(body.riassunto || body.summary || '').trim().slice(0, 800),
    errore: ok ? '' : String(body.errore || body.error || 'modifica non riuscita').trim().slice(0, 300),
    aggiornataIl: at,
  };

  if (idx >= 0) all[idx] = item;
  else all.unshift(item);
  saveAll(db, all);

  if (ok) {
    const parti = [
      `Ho preparato la modifica richiesta, Capo: ${item.riassunto || item.richiesta}.`,
      item.prUrl ? `PR pronta (test verdi, non ancora unita): ${item.prUrl}` : '',
      item.previewUrl ? `Anteprima: ${item.previewUrl}` : '',
      'Dimmi "unisci" su GitHub quando vuoi mandarla online.',
    ].filter(Boolean);
    pushInbox(db, at, 'evolvi', parti.join(' '));
  } else {
    pushInbox(db, at, 'evolvi', `Non sono riuscita a completare la modifica (${id}): ${item.errore}.`);
    logEvent(db, at, 'error', `evolvi ${id} fallita: ${item.errore}`);
  }
  return { ok: true, item };
}
