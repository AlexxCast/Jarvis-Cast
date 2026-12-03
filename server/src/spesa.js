// Lista della spesa e supermercati vicini.
// La lista si riempie da sola dalla conversazione ("mi manca il latte", "è finito il pane": vedi riflessi.js)
// e si svuota con "ho comprato il latte". I supermercati attorno a casa si cercano gratis su OpenStreetMap
// (Overpass) una volta ogni due settimane: il telefono li riceve come luoghi e, quando ci passa vicino,
// Kestra tira fuori la lista da sola.

import { kvGet, kvSet } from './db.js';

const KEY = 'spesa';
const SHOPS = 'negozi';
export const SHOP_PREFIX = 'spesa-';
const MAX_ITEMS = 60;
const DAY = 86_400_000;

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
// "uova" e "uovo", "pomodori" e "pomodoro": stessa voce.
const stem = (s) => norm(s).split(' ').map(w => w.length > 3 ? w.replace(/[aeio]$/, '') : w).join(' ');

export function list(db) {
  const l = kvGet(db, KEY, []);
  return Array.isArray(l) ? l : [];
}

/** Aggiunge voci (senza doppioni). Ritorna i nomi davvero aggiunti. */
export function add(db, items, at, source = 'chat') {
  const cur = list(db);
  const have = new Set(cur.map(x => stem(x.name)));
  const added = [];
  for (const raw of items || []) {
    const name = String(raw?.name ?? raw ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
    // "[object Object]" (oggetto del modello senza nome) non è una cosa da comprare.
    if (!name || name.length < 2 || /\[object \w+\]/i.test(name) || have.has(stem(name))) continue;
    have.add(stem(name));
    cur.push({ name, at, source });
    added.push(name);
  }
  if (added.length) kvSet(db, KEY, cur.slice(-MAX_ITEMS));
  return added;
}

/** Toglie voci comprate. "tutto" svuota la lista. Ritorna i nomi tolti. */
export function remove(db, items) {
  const cur = list(db);
  if (!cur.length) return [];
  let gone;
  if ((items || []).some(x => /^(tutto|tutta la lista|tutte)$/i.test(String(x?.name ?? x).trim()))) gone = cur;
  else {
    const want = (items || []).map(x => stem(x?.name ?? x)).filter(Boolean);
    gone = cur.filter(x => { const s = stem(x.name); return want.some(w => s === w || s.includes(w) || w.includes(s)); });
  }
  if (!gone.length) return [];
  kvSet(db, KEY, cur.filter(x => !gone.includes(x)));
  return gone.map(x => x.name);
}

export const say = (names) => names.length <= 1 ? (names[0] || '') : `${names.slice(0, -1).join(', ')} e ${names[names.length - 1]}`;

export function context(db) {
  const l = list(db);
  return l.length ? `LISTA DELLA SPESA (${l.length}): ${l.map(x => x.name).join(', ')}` : 'LISTA DELLA SPESA: vuota';
}

// ---------------------------------------------------------------- supermercati vicini

const SHOP_WORDS = /\b(supermercat\w*|super|market|spesa|billa|spar|eurospar|interspar|hofer|lidl|penny|aldi|conad|coop|esselunga|carrefour|despar|famila|pam|eurospin|md|unes|tigros|iper\w*|mpreis|merkur)\b/i;
export const isShopName = (name) => SHOP_WORDS.test(String(name || ''));

/** Punto attorno a cui cercare: casa, altrimenti il primo luogo salvato. */
function anchor(db) {
  const places = kvGet(db, 'places', {}) || {};
  const casa = places.casa || Object.entries(places).find(([k]) => /casa|home/.test(k))?.[1];
  const p = casa || Object.values(places)[0];
  return p && Number.isFinite(p.lat) && Number.isFinite(p.lon) ? { lat: p.lat, lon: p.lon } : null;
}

const dist = (a, b) => {
  const R = 6371000, r = Math.PI / 180;
  const x = (b.lon - a.lon) * r * Math.cos(((a.lat + b.lat) / 2) * r), y = (b.lat - a.lat) * r;
  return Math.sqrt(x * x + y * y) * R;
};

/** Legge la risposta di Overpass: i 10 supermercati più vicini con un nome. */
export function parseOverpass(json, center) {
  const out = [];
  for (const el of json?.elements || []) {
    const lat = el.lat ?? el.center?.lat, lon = el.lon ?? el.center?.lon;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const name = String(el.tags?.name || el.tags?.brand || 'Supermercato').slice(0, 40);
    out.push({ id: `${el.type?.[0] || 'n'}${el.id}`, name, lat, lon, d: center ? Math.round(dist(center, { lat, lon })) : 0 });
  }
  return out.sort((a, b) => a.d - b.d).slice(0, 10);
}

/** Una volta ogni 14 giorni (o al primo luogo salvato) cerca i supermercati entro 3 km da casa. Zero crediti. */
export async function refreshShops(db, fetchFn, ms, { force = false } = {}) {
  const center = anchor(db);
  if (!center) return null;
  const cur = kvGet(db, SHOPS, null);
  const moved = cur?.center && dist(cur.center, center) > 500;
  if (!force && cur && !moved && ms - (cur.at || 0) < (cur.failed ? DAY : 14 * DAY)) return cur;
  const q = `[out:json][timeout:20];(nwr["shop"~"^(supermarket|convenience|greengrocer)$"](around:3000,${center.lat},${center.lon}););out center 40;`;
  try {
    const res = await fetchFn('https://overpass-api.de/api/interpreter', {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'Kestra-assistente/1.0' },
      body: 'data=' + encodeURIComponent(q),
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const shops = parseOverpass(await res.json(), center);
    const next = { at: ms, center, shops };
    kvSet(db, SHOPS, next);
    return next;
  } catch {
    const next = { ...(cur || { shops: [] }), at: ms, center: cur?.center || center, failed: true };
    kvSet(db, SHOPS, next);
    return next;
  }
}

/** I supermercati come luoghi da passare al telefono (stesso formato di /api/places). */
export function shopPlaces(db) {
  return (kvGet(db, SHOPS, null)?.shops || []).map(s => ({ key: SHOP_PREFIX + s.id, name: s.name, lat: s.lat, lon: s.lon, radius: 120, auto: true }));
}

/**
 * Il telefono è arrivato vicino a un supermercato (uno trovato da OpenStreetMap o un luogo salvato
 * con un nome da negozio): se la lista non è vuota la tira fuori. Al massimo una volta ogni 2 ore.
 */
export function nearShop(db, key, ms) {
  const l = list(db);
  if (!l.length) return null;
  const shops = kvGet(db, SHOPS, null)?.shops || [];
  const shop = String(key).startsWith(SHOP_PREFIX) ? shops.find(s => SHOP_PREFIX + s.id === key) : null;
  const name = shop?.name || (kvGet(db, 'places', {})?.[key]?.name) || 'un supermercato';
  const last = kvGet(db, 'spesaAvviso', 0);
  if (ms - last < 2 * 3600_000) return null;
  kvSet(db, 'spesaAvviso', ms);
  return `Sei vicino a ${name}: nella lista della spesa hai ${say(l.map(x => x.name))}.`;
}
