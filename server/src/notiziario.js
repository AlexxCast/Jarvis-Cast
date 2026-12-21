// Notiziario di Kestra: i fatti del giorno più rilevanti su tecnologia, finanza, arte, moda, cinema,
// videogiochi, fumetti e mondo, raccontati a voce, più un feed di video brevi (stile Reels/TikTok)
// con le info utili sulla situazione mondiale.
//
// Tutto gratuito: le notizie arrivano dai feed RSS di Google News (news.js, nessuna chiave), il racconto
// e i copioni dei video li scrive un modello gratuito scelto dal router. Se i modelli non rispondono
// resta una versione semplice costruita dai titoli, così la sezione non resta mai vuota.
// Niente scritture su SQLite: cache solo in memoria (le scritture di Cloudflare sono contate).

import { fetchGoogleNews, fetchBingNews, readRss, _resetNewsCache } from './news.js';
import * as router from './router.js';
import { kvGet, kvSet } from './db.js';

// `when:1d` = solo le ultime 24 ore. Per le categorie senza una sezione di Google News si usa la ricerca.
// bing = ricerca di riserva su Bing News; ansa = feed RSS di ANSA come ultima riserva.
export const CATEGORIE = [
  { id: 'mondo',       label: 'Mondo',       emoji: '🌍', topic: 'top', extra: 'mondo', bing: 'notizie mondo oggi', ansa: 'mondo/mondo' },
  { id: 'tecnologia',  label: 'Tecnologia',  emoji: '💡', topic: 'tech', bing: 'tecnologia', ansa: 'tecnologia/tecnologia' },
  { id: 'finanza',     label: 'Finanza',     emoji: '📈', topic: 'economia', bing: 'borsa economia finanza', ansa: 'economia/economia' },
  { id: 'arte',        label: 'Arte',        emoji: '🎨', q: 'arte mostra museo when:1d', bing: 'arte mostra museo', ansa: 'cultura/cultura' },
  { id: 'moda',        label: 'Moda',        emoji: '👗', q: 'moda sfilata stilista when:1d', bing: 'moda sfilata stilista' },
  { id: 'cinema',      label: 'Cinema',      emoji: '🎬', q: 'cinema film serie tv when:1d', bing: 'cinema film serie tv' },
  { id: 'videogiochi', label: 'Videogiochi', emoji: '🎮', q: 'videogiochi videogioco when:1d', bing: 'videogiochi' },
  { id: 'fumetti',     label: 'Fumetti',     emoji: '💥', q: 'fumetti manga anime when:1d', bing: 'fumetti manga' },
];
const BY_ID = Object.fromEntries(CATEGORIE.map(c => [c.id, c]));

// Info utile di riserva per ogni categoria, usata solo quando i modelli non rispondono.
const CONSIGLI = {
  mondo: 'Prima di condividere una notizia forte, controlla che la riportino almeno due fonti diverse.',
  tecnologia: 'Aggiorna telefono e PC appena esce una patch: la maggior parte degli attacchi usa falle già corrette.',
  finanza: 'Un titolo di giornale non è un consiglio d\'investimento: decidi su piani lunghi, non sull\'onda del giorno.',
  arte: 'Molti musei hanno ingresso gratuito la prima domenica del mese: controlla il sito prima di andare.',
  moda: 'Le tendenze passano in fretta: compra capi che puoi abbinare ad almeno tre cose che hai già.',
  cinema: 'Prima di abbonarti a un servizio, guarda in quale catalogo c\'è davvero il film che vuoi.',
  videogiochi: 'Prima di comprare al lancio, aspetta le prime recensioni: spesso arrivano patch e sconti.',
  fumetti: 'Molte biblioteche prestano manga e fumetti gratis, anche in digitale.',
};

const RACCONTO_TTL = 30 * 60_000;
const SHORTS_TTL = 2 * 60 * 60_000;
const memo = new Map(); // chiave → { at, value }

/** Solo per i test: svuota la cache in memoria. */
export function _resetCache() { memo.clear(); pausa.clear(); _resetNewsCache(); preparato = null; inCorso = null; }

const STOP = new Set('alla alle allo agli dalla dalle dagli dello della delle degli nella nelle negli sulla sulle sugli come dopo prima sono stato stata essere anche ancora oggi ieri domani tutto tutti tutte questo questa quello quella perché però mentre contro senza verso nuovo nuova nuovi nuove dice dicono ecco cosa fino oltre presso secondo sempre where with from that this have will'.split(' '));

/** Parole che contano in un titolo, per capire se due titoli parlano dello stesso fatto. */
export function paroleChiave(title) {
  return new Set(String(title || '').toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9]+/)
    .filter(w => w.length >= 4 && !STOP.has(w)));
}

function simili(a, b) {
  let common = 0;
  for (const w of a) if (b.has(w)) common++;
  const union = a.size + b.size - common;
  return common >= 3 || (union > 0 && common / union >= 0.34);
}

/**
 * Raggruppa i titoli che parlano dello stesso fatto e li ordina per rilevanza: più fonti diverse ne parlano,
 * più il fatto conta; a parità, vince il più recente. Restituisce un articolo per fatto, con le fonti.
 */
export function fattiRilevanti(items, { limit = 5, now = Date.now() } = {}) {
  const groups = [];
  for (const it of items || []) {
    if (!it?.title) continue;
    const words = paroleChiave(it.title);
    const g = groups.find(x => simili(x.words, words));
    if (g) {
      g.items.push(it);
      for (const w of words) g.words.add(w);
    } else groups.push({ words: new Set(words), items: [it] });
  }
  const scored = groups.map(g => {
    const sources = [...new Set(g.items.map(i => i.source).filter(Boolean))];
    const newest = Math.max(0, ...g.items.map(i => i.publishedAt || 0));
    const hours = newest ? (now - newest) / 3_600_000 : 48;
    const score = sources.length * 2 + (hours < 6 ? 2 : hours < 24 ? 1 : 0);
    const main = g.items.find(i => i.publishedAt === newest) || g.items[0];
    return {
      title: main.title, link: main.link, source: main.source, publishedAt: main.publishedAt || 0,
      sources: sources.slice(0, 5), score,
    };
  });
  scored.sort((a, b) => b.score - a.score || b.publishedAt - a.publishedAt);
  return scored.slice(0, limit);
}

async function daGoogle(cat, fetchFn) {
  if (cat.q) return (await fetchGoogleNews({ q: cat.q, limit: 25, fetchFn })).items;
  const out = [];
  let err = null;
  for (const t of [cat.topic, cat.extra].filter(Boolean)) {
    try { out.push(...(await fetchGoogleNews({ topic: t, limit: 25, fetchFn })).items); } catch (e) { err = e; }
  }
  if (!out.length && err) throw err;
  return out;
}

/**
 * Le notizie di una categoria: Google News, poi Bing News, poi ANSA. Si passa alla fonte dopo solo se
 * quella prima non risponde o ha troppo poco. Restituisce anche i motivi dei tentativi falliti.
 */
const pausa = new Map(); // fonte → fino a quando saltarla (non risponde dal server)

async function itemsCategoria(cat, fetchFn) {
  const fonti = [
    ['Google News', () => daGoogle(cat, fetchFn)],
    cat.bing && ['Bing News', () => fetchBingNews({ q: cat.bing, fetchFn })],
    cat.ansa && ['ANSA', () => readRss(`https://www.ansa.it/sito/notizie/${cat.ansa}_rss.xml`, fetchFn, 25, 'ANSA')],
  ].filter(Boolean);
  const errori = [];
  let best = [];
  for (const [nome, get] of fonti) {
    if ((pausa.get(nome) || 0) > Date.now()) { errori.push(`${nome}: in pausa dopo un errore`); continue; }
    try {
      const items = await get();
      if (items.length > best.length) best = items;
      if (items.length >= 3) return { items, fonte: nome, errori };
      errori.push(`${nome}: solo ${items.length} notizie`);
    } catch (e) {
      errori.push(String(e?.message || e).slice(0, 100));
      // Fonte bloccata o giù: per 10 minuti si salta, così le altre categorie non aspettano a vuoto.
      if (!/solo \d+ notizie/.test(String(e?.message))) pausa.set(nome, Date.now() + 10 * 60_000);
    }
  }
  if (!best.length) throw new Error(errori.join(' · ') || 'nessuna fonte');
  return { items: best, fonte: 'mista', errori };
}

/**
 * Le notizie di tutte le categorie (o di una sola). Una categoria che non risponde non ferma le altre:
 * resta vuota con il suo errore.
 */
export async function raccogli({ cat = '', perCat = 5, fetchFn = fetch, now = Date.now() } = {}) {
  const scelte = cat && BY_ID[cat] ? [BY_ID[cat]] : CATEGORIE;
  // Tre categorie alla volta: tante richieste insieme dallo stesso server fanno scattare i blocchi anti-robot.
  const categorie = [];
  for (let i = 0; i < scelte.length; i += 3) {
    categorie.push(...await Promise.all(scelte.slice(i, i + 3).map(async c => {
      try {
        const r = await itemsCategoria(c, fetchFn);
        return { id: c.id, label: c.label, emoji: c.emoji, fonte: r.fonte, items: fattiRilevanti(r.items, { limit: perCat, now }) };
      } catch (e) {
        return { id: c.id, label: c.label, emoji: c.emoji, items: [], error: String(e?.message || e).slice(0, 300) };
      }
    })));
  }
  return { categorie, updatedAt: now };
}

function righeTitoli(categorie, perCat) {
  return categorie.filter(c => c.items.length).map(c =>
    `${c.label.toUpperCase()}:\n` + c.items.slice(0, perCat).map((i, n) => `${n + 1}. ${i.title} (${i.sources.length > 1 ? i.sources.length + ' fonti' : i.source})`).join('\n'),
  ).join('\n\n');
}

/** Racconto senza modelli: i primi fatti di ogni categoria, letti in fila. */
export function raccontoSemplice(categorie) {
  const piene = categorie.filter(c => c.items.length);
  if (!piene.length) {
    const motivo = categorie.find(c => c.error)?.error;
    return 'Adesso non riesco a raggiungere le notizie, Capo. Riprova tra qualche minuto.' + (motivo ? ` (Motivo: ${motivo}.)` : '');
  }
  const parti = piene.map(c => {
    const [a, b] = c.items;
    return `${c.label}: ${a.title}.` + (b ? ` Poi, ${b.title}.` : '');
  });
  return `Ecco i fatti di oggi, Capo. ${parti.join(' ')}`;
}

function oraBreve(now, tz) {
  try { return new Date(now).toLocaleString('it-IT', { timeZone: tz || 'Europe/Rome', weekday: 'long', hour: '2-digit', minute: '2-digit' }); } catch { return ''; }
}

/**
 * Il racconto parlato delle notizie (per la voce e per la pagina). Il modello riceve solo i titoli veri
 * raccolti adesso: non deve aggiungere fatti che non ci sono.
 */
export async function racconto(db, env, { cat = '', fetchFn = fetch, now = Date.now, tz } = {}) {
  const ms = now();
  const ready = pronto(db);
  const pre = ready?.racconti?.[cat || 'tutte'];
  if (pre) return { testo: pre, model: ready.model || '', categorie: cat ? ready.categorie.filter(c => c.id === cat) : ready.categorie, updatedAt: ready.at, cached: true };
  const key = `racconto:${cat || 'tutte'}`;
  const hit = memo.get(key);
  if (hit && ms - hit.at < RACCONTO_TTL) return { ...hit.value, cached: true };
  const { categorie } = await raccogli({ cat, perCat: cat ? 5 : 3, fetchFn, now: ms });
  const titoli = righeTitoli(categorie, cat ? 5 : 3);
  let testo = '', model = '';
  if (titoli) {
    try {
      const r = await router.chat(db, env, {
        tier: 'fast', maxTokens: 700, temperature: 0.5, fetchFn, now, tz, timeoutMs: 20_000,
        build: () => [
          { role: 'system', content: 'Sei Kestra, l\'assistente personale di Alessio (lo chiami "Capo"). Racconti le notizie del giorno in italiano parlato, come una conduttrice brava e veloce: frasi corte, niente elenchi, niente markdown, niente emoji. Usa SOLO i fatti nei titoli che ricevi, non inventare dettagli, numeri o nomi. Metti prima i fatti più rilevanti (quelli con più fonti). Chiudi con una frase utile o curiosa legata a uno dei fatti.' },
          { role: 'user', content: `Oggi è ${oraBreve(ms, tz)}. Raccontami ${cat ? 'le notizie di ' + BY_ID[cat].label.toLowerCase() : 'i fatti più rilevanti di oggi, passando per ogni categoria'} in ${cat ? '90-140' : '150-220'} parole.\n\n${titoli}` },
        ],
      });
      testo = String(r.text || '').replace(/[*#_`]+/g, '').trim();
      model = r.key || '';
    } catch { /* modelli esauriti: versione semplice */ }
  }
  if (testo.length < 40) { testo = raccontoSemplice(categorie); model = ''; }
  const value = { testo, model, categorie, updatedAt: ms };
  if (titoli) memo.set(key, { at: ms, value });
  return { ...value, cached: false };
}

const clip = (s, n) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);

/** Copioni dei video brevi senza modelli: un fatto per categoria, con la sua info utile. */
export function shortsSemplici(categorie, max = 8) {
  return categorie.filter(c => c.items.length).slice(0, max).map(c => {
    const f = c.items[0];
    return {
      cat: c.id, emoji: c.emoji, titolo: clip(f.title, 90),
      scene: [
        clip(f.title, 120),
        f.sources.length > 1 ? `Ne parlano ${f.sources.length} fonti: ${f.sources.slice(0, 3).join(', ')}.` : `Fonte: ${f.source}.`,
        c.items[1] ? `Intanto: ${clip(c.items[1].title, 100)}` : '',
      ].filter(Boolean),
      consiglio: CONSIGLI[c.id] || '',
      voce: `${c.label}. ${f.title}. ${CONSIGLI[c.id] || ''}`.trim(),
      fonti: [{ title: f.title, link: f.link, source: f.source }],
    };
  });
}

/** Legge la risposta JSON del modello e tiene solo i video brevi completi, con le fonti vere. */
export function leggiShorts(text, categorie) {
  const m = /\[[\s\S]*\]/.exec(String(text || ''));
  if (!m) return [];
  let arr;
  try { arr = JSON.parse(m[0]); } catch { return []; }
  if (!Array.isArray(arr)) return [];
  const pool = categorie.flatMap(c => c.items.map(i => ({ ...i, cat: c.id })));
  return arr.map(s => {
    const cat = BY_ID[s?.cat] ? s.cat : 'mondo';
    const scene = (Array.isArray(s?.scene) ? s.scene : []).map(x => clip(x, 130)).filter(Boolean).slice(0, 4);
    const refs = (Array.isArray(s?.fonti) ? s.fonti : []).map(n => pool[Number(n) - 1]).filter(Boolean);
    if (!s?.titolo || scene.length < 2 || !refs.length) return null;
    return {
      cat, emoji: BY_ID[cat].emoji, titolo: clip(s.titolo, 90), scene,
      consiglio: clip(s.consiglio, 180), voce: clip(s.voce || [s.titolo, ...scene, s.consiglio].join('. '), 700),
      fonti: refs.slice(0, 3).map(r => ({ title: r.title, link: r.link, source: r.source })),
    };
  }).filter(Boolean).slice(0, 10);
}

/**
 * I video brevi del giorno: copioni a scene (testo grande che scorre, voce, info utile finale) che la pagina
 * anima in verticale. Ogni video cita le notizie vere da cui nasce.
 */
/** Scrive i copioni dei video brevi dalle notizie già raccolte (un modello gratuito, o la versione semplice). */
async function scriviShorts(db, env, categorie, { fetchFn, now, tz }) {
  const pool = categorie.flatMap(c => c.items.slice(0, 3).map(i => ({ ...i, cat: c.id })));
  let list = [], model = '';
  if (pool.length) {
    const elenco = pool.map((i, n) => `${n + 1}. [${i.cat}] ${i.title} (${i.sources.length} fonti)`).join('\n');
    try {
      const r = await router.chat(db, env, {
        tier: 'fast', maxTokens: 2200, temperature: 0.6, fetchFn, now, tz, timeoutMs: 30_000,
        build: () => [
          { role: 'system', content: 'Scrivi copioni di video brevi verticali (stile Reels/TikTok) in italiano, per Alessio. Ogni video spiega un fatto vero del giorno e chiude con un\'info utile concreta per la vita di tutti i giorni (soldi, sicurezza, viaggi, tecnologia, cultura). Usa SOLO i fatti dei titoli numerati: niente numeri, nomi o dettagli inventati. Rispondi solo con un array JSON.' },
          { role: 'user', content: `Notizie di oggi:\n${elenco}\n\nScrivi 8 video, almeno 2 sulla situazione mondiale (mondo/finanza) e gli altri su categorie diverse. Formato di ogni elemento:\n{"cat":"mondo|tecnologia|finanza|arte|moda|cinema|videogiochi|fumetti","titolo":"gancio di massimo 8 parole","scene":["3 o 4 frasi corte, massimo 15 parole l'una, che raccontano il fatto"],"consiglio":"info utile pratica, massimo 25 parole","voce":"testo parlato di 40-70 parole","fonti":[numeri dei titoli usati]}` },
        ],
      });
      list = leggiShorts(r.text, categorie.map(c => ({ ...c, items: c.items.slice(0, 3) })));
      model = r.key || '';
    } catch { /* modelli esauriti: versione semplice */ }
  }
  if (list.length < 3) { list = shortsSemplici(categorie); model = ''; }
  return { shorts: list, model };
}

/**
 * I video brevi del giorno: copioni a scene (testo grande che scorre, voce, info utile finale) che la pagina
 * anima in verticale. Ogni video cita le notizie vere da cui nasce. Se il battito li ha già preparati,
 * arrivano subito.
 */
export async function shorts(db, env, { fetchFn = fetch, now = Date.now, tz } = {}) {
  const ms = now();
  const ready = pronto(db);
  if (ready?.shorts?.length) return { shorts: ready.shorts, model: ready.shortsModel || '', updatedAt: ready.at, cached: true };
  const hit = memo.get('shorts');
  if (hit && ms - hit.at < SHORTS_TTL) return { ...hit.value, cached: true };
  const { categorie } = await raccogli({ perCat: 3, fetchFn, now: ms });
  const value = { ...await scriviShorts(db, env, categorie, { fetchFn, now, tz }), updatedAt: ms };
  if (categorie.some(c => c.items.length)) memo.set('shorts', { at: ms, value });
  return { ...value, cached: false };
}

// ── Preparazione in anticipo (ogni 30 minuti, dal battito del server) ────────────────────────
export const PREPARA_OGNI = 30 * 60_000;
const KV_KEY = 'notiziario';
let preparato = null; // copia in memoria di quanto salvato nel kv
let inCorso = null;

/** L'ultimo notiziario preparato (memoria, poi database), o null. */
export function pronto(db) {
  if (preparato) return preparato;
  try { preparato = kvGet(db, KV_KEY, null); } catch { preparato = null; }
  return preparato;
}

/** Tutti i racconti (uno per tutte le categorie e uno per ciascuna) con una sola richiesta al modello. */
async function scriviRacconti(db, env, categorie, { fetchFn, now, tz }) {
  const piene = categorie.filter(c => c.items.length);
  const out = { tutte: raccontoSemplice(categorie) };
  for (const c of piene) out[c.id] = raccontoSemplice([c]);
  let model = '';
  if (!piene.length) return { racconti: out, model };
  try {
    const ms = now();
    const r = await router.chat(db, env, {
      tier: 'fast', maxTokens: 2600, temperature: 0.5, fetchFn, now, tz, timeoutMs: 40_000,
      build: () => [
        { role: 'system', content: 'Sei Kestra, l\'assistente personale di Alessio (lo chiami "Capo"). Racconti le notizie del giorno in italiano parlato, come una conduttrice brava e veloce: frasi corte, niente elenchi, niente markdown, niente emoji. Usa SOLO i fatti nei titoli che ricevi, non inventare dettagli, numeri o nomi. Metti prima i fatti più rilevanti (quelli con più fonti). Rispondi solo con un oggetto JSON.' },
        { role: 'user', content: `Oggi è ${oraBreve(ms, tz)}. Notizie:\n\n${righeTitoli(categorie, 5)}\n\nScrivi un oggetto JSON con queste chiavi: "tutte" = i fatti più rilevanti di oggi passando per ogni categoria (150-220 parole, chiudi con una frase utile o curiosa); e una chiave per ogni categoria presente (${piene.map(c => c.id).join(', ')}) = le notizie di quella categoria (60-110 parole).` },
      ],
    });
    const m = /\{[\s\S]*\}/.exec(String(r.text || ''));
    const obj = m ? JSON.parse(m[0]) : null;
    if (obj && typeof obj === 'object') {
      for (const k of ['tutte', ...piene.map(c => c.id)]) {
        const t = String(obj[k] || '').replace(/[*#_`]+/g, '').trim();
        if (t.length >= 40) out[k] = t.slice(0, 2500);
      }
      model = r.key || '';
    }
  } catch { /* modelli esauriti o JSON rotto: restano le versioni semplici */ }
  return { racconti: out, model };
}

/**
 * Prepara notizie, racconti e video brevi e li salva, così l'app e la voce rispondono subito.
 * Gira dal battito; non rifà nulla se l'ultima preparazione ha meno di 30 minuti (salvo force).
 * Una raccolta vuota (fonti tutte giù) non cancella l'ultima buona.
 */
export async function prepara(db, env, { fetchFn = fetch, now = Date.now, tz, force = false } = {}) {
  const ms = now();
  const old = pronto(db);
  if (!force && old && ms - (old.at || 0) < PREPARA_OGNI) return old;
  if (inCorso) return inCorso;
  inCorso = (async () => {
    const { categorie } = await raccogli({ perCat: 5, fetchFn, now: ms });
    if (!categorie.some(c => c.items.length)) {
      // Riprova tra 5 minuti invece di 30.
      if (old) preparato = { ...old, at: ms - PREPARA_OGNI + 5 * 60_000, ultimoErrore: categorie.find(c => c.error)?.error || '' };
      return old;
    }
    const [r, sh] = await Promise.all([
      scriviRacconti(db, env, categorie, { fetchFn, now, tz }),
      scriviShorts(db, env, categorie, { fetchFn, now, tz }),
    ]);
    const value = { at: ms, categorie, racconti: r.racconti, model: r.model, shorts: sh.shorts, shortsModel: sh.model };
    preparato = value;
    try { kvSet(db, KV_KEY, value); } catch { /* scritture finite: resta in memoria */ }
    return value;
  })();
  try { return await inCorso; } finally { inCorso = null; }
}

const CAT_WORDS = [
  ['tecnologia', /\b(?:tecnologi\w*|tech|hi-?tech|intelligenza\s+artificiale|smartphone)\b/i],
  ['finanza', /\b(?:finanz\w*|econom\w*|borsa|mercat\w*|soldi|investiment\w*)\b/i],
  ['arte', /\b(?:arte|artistic\w*|mostr[ae]|muse[oi])\b/i],
  ['moda', /\b(?:moda|fashion|sfilat\w*)\b/i],
  ['cinema', /\b(?:cinema|film|serie\s+tv|hollywood)\b/i],
  ['videogiochi', /\b(?:videogioc\w*|gaming|game|playstation|xbox|nintendo)\b/i],
  ['fumetti', /\b(?:fumett\w*|manga|anime|comics?|marvel|dc\s+comics)\b/i],
  ['mondo', /\b(?:mondo|mondial\w*|esteri|internazional\w*)\b/i],
];

/**
 * La frase chiede il notiziario? "raccontami le notizie", "notizie di oggi", "novità sulla moda",
 * "cosa succede nel mondo". Restituisce { cat } (cat vuota = tutte) oppure null. Le notizie su un tema
 * preciso che non è una categoria ("notizie su Trump") restano alla ricerca normale.
 */
export function richiesta(text) {
  const t = String(text || '').replace(/novità/gi, 'novita').replace(/^\W*(?:ehi|ciao|ok)?\W*(?:kestra|chestra|jarvis)\W*/i, '').trim();
  if (!t || t.length > 120) return null;
  const general = /\b(?:notizi\w*|news|notiziario|ultim[e']\s*(?:ora|notizie)|telegiornale|tg)\b|\bnovita\b/i.test(t)
    || /\bcosa\s+(?:succede|sta\s+succedendo|è\s+successo|e'\s+successo)\s+(?:oggi\s+)?(?:nel|in)\s+(?:mondo|giro)\b/i.test(t);
  if (!general) return null;
  // Deve essere una richiesta: un verbo che chiede ("raccontami", "dimmi", "quali sono") o una frase corta.
  const asks = /\b(?:raccont\w*|dimmi|dammi|dicci|leggi(?:mi)?|fammi\s+(?:sentire|un\s+riassunto)|aggiornami|riassum\w*|quali\s+sono|ci\s+sono|che|cosa|apri|mostrami)\b/i.test(t)
    || t.split(/\s+/).length <= 5;
  if (!asks || /\b(?:video|youtube|tik\s*tok)\b/i.test(t)) return null;
  const hit = CAT_WORDS.find(([, re]) => re.test(t));
  if (hit) return { cat: hit[0] };
  // Tema specifico ("notizie su Trump", "news sui dazi"): non è il notiziario.
  if (/\b(?:su|sul|sulla|sullo|sui|sugli|sulle|riguardo|di)\s+(?!oggi\b|stamattina\b|stasera\b|adesso\b|ora\b|questa\b|ieri\b)\p{L}{3,}/iu.test(t.replace(/\b(?:notizi\w*|news|novit[àa])\s+(?:di|del)\s+(?:oggi|giorno|stamattina|stasera)\b/gi, ''))) return null;
  return { cat: '' };
}

/** Le notizie per la pagina: quelle già preparate se ci sono, altrimenti raccolte adesso. */
export async function notizie(db, { cat = '', fetchFn = fetch, now = Date.now() } = {}) {
  const ready = pronto(db);
  if (ready?.categorie?.length) return { categorie: cat ? ready.categorie.filter(c => c.id === cat) : ready.categorie, updatedAt: ready.at, cached: true };
  return raccogli({ cat, fetchFn, now });
}

/** Solo per i test: dimentica il notiziario preparato. */
export function _resetPronto() { preparato = null; inCorso = null; }

export const labelOf = (cat) => BY_ID[cat]?.label || '';
