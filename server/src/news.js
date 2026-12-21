// Feed Google News (RSS ufficiale Google, zero chiavi API, zero modelli AI, zero scritture su SQLite).
// Usato dalla schermata Google a sinistra di Kestra OS Mobile (stile Google Discover).

export const NEWS_TOPICS = {
  top:        { label: 'Principali', url: 'https://news.google.com/rss?hl=it&gl=IT&ceid=IT:it' },
  italia:     { label: 'Italia',     url: 'https://news.google.com/rss/headlines/section/topic/NATION?hl=it&gl=IT&ceid=IT:it' },
  mondo:      { label: 'Mondo',      url: 'https://news.google.com/rss/headlines/section/topic/WORLD?hl=it&gl=IT&ceid=IT:it' },
  tech:       { label: 'Tech',       url: 'https://news.google.com/rss/headlines/section/topic/TECHNOLOGY?hl=it&gl=IT&ceid=IT:it' },
  sport:      { label: 'Sport',      url: 'https://news.google.com/rss/headlines/section/topic/SPORTS?hl=it&gl=IT&ceid=IT:it' },
  scienza:    { label: 'Scienza',    url: 'https://news.google.com/rss/headlines/section/topic/SCIENCE?hl=it&gl=IT&ceid=IT:it' },
  economia:   { label: 'Economia',   url: 'https://news.google.com/rss/headlines/section/topic/BUSINESS?hl=it&gl=IT&ceid=IT:it' },
  spettacolo: { label: 'Spettacolo', url: 'https://news.google.com/rss/headlines/section/topic/ENTERTAINMENT?hl=it&gl=IT&ceid=IT:it' },
};

const CACHE_TTL_MS = 10 * 60 * 1000;
const cache = new Map();

function decodeEntities(str) {
  return String(str || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

function tag(block, name) {
  const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${name}>`, 'i').exec(block);
  return m ? decodeEntities(m[1]) : '';
}

/** Analizza l'XML RSS di Google News e restituisce gli articoli puliti. */
export function parseGoogleNewsRss(xml, limit = 25) {
  const items = [];
  const re = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  let m;
  while ((m = re.exec(String(xml || ''))) && items.length < limit) {
    const block = m[1];
    let title = tag(block, 'title');
    const link = tag(block, 'link');
    // Google: <source>; Bing: <News:Source>; altri feed: il sito del link.
    let source = tag(block, 'source') || tag(block, 'News:Source');
    if (!source) { try { source = new URL(tag(block, 'link')).hostname.replace(/^www\./, ''); } catch { source = ''; } }
    const pubDate = tag(block, 'pubDate');
    if (!title || !link) continue;
    // Google News mette " - Nome Fonte" alla fine del titolo: lo ripuliamo perché la fonte ha il suo badge.
    if (source && title.endsWith(' - ' + source)) {
      title = title.slice(0, -(' - ' + source).length).trim();
    }
    const ts = pubDate ? Date.parse(pubDate) : 0;
    items.push({
      title,
      link,
      source: source || 'Google News',
      publishedAt: Number.isFinite(ts) && ts > 0 ? ts : 0,
    });
  }
  return items;
}

export async function fetchGoogleNews({ topic = 'top', q = '', limit = 25, fetchFn = fetch } = {}) {
  const cleanQ = String(q || '').trim().slice(0, 120);
  const key = NEWS_TOPICS[topic] ? topic : 'top';
  const cacheKey = cleanQ ? `q:${cleanQ.toLowerCase()}` : `t:${key}`;
  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
    return { topic: key, q: cleanQ, items: hit.items.slice(0, limit), cached: true, updatedAt: hit.at };
  }
  const rssUrl = cleanQ
    ? `https://news.google.com/rss/search?q=${encodeURIComponent(cleanQ)}&hl=it&gl=IT&ceid=IT:it`
    : NEWS_TOPICS[key].url;
  const items = await readRss(rssUrl, fetchFn, Math.max(25, limit), 'Google News');
  const now = Date.now();
  cache.set(cacheKey, { at: now, items });
  return { topic: key, q: cleanQ, items: items.slice(0, limit), cached: false, updatedAt: now };
}

const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
  'Accept': 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.5',
  'Accept-Language': 'it-IT,it;q=0.9',
  // Dai server in Europa Google può rimandare alla pagina di consenso dei cookie al posto del feed.
  'Cookie': 'CONSENT=YES+cb; SOCS=CAI',
};

/**
 * Scarica e legge un feed RSS. Una risposta che non è un feed (pagina di consenso, blocco, captcha)
 * diventa un errore chiaro invece di una lista vuota silenziosa.
 */
export async function readRss(url, fetchFn = fetch, limit = 25, name = 'feed') {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), 6000) : 0;
  let res;
  try { res = await fetchFn(url, { headers: HEADERS, redirect: 'follow', signal: ctrl?.signal }); } catch (e) {
    throw new Error(`${name}: ${e?.name === 'AbortError' ? 'nessuna risposta in 6 secondi' : 'rete ' + (e?.message || e)}`);
  } finally { clearTimeout(timer); }
  if (!res.ok) throw new Error(`${name} HTTP ${res.status}`);
  const xml = await res.text();
  const items = parseGoogleNewsRss(xml, limit);
  if (!items.length && !/<(?:rss|feed|channel)\b/i.test(xml)) {
    throw new Error(`${name}: risposta senza feed${/consent|cookie/i.test(xml.slice(0, 4000)) ? ' (pagina di consenso)' : ''}`);
  }
  return items;
}

const bingCache = new Map();
/** Solo per i test: svuota le cache dei feed. */
export function _resetNewsCache() { cache.clear(); bingCache.clear(); }
/** Notizie da Bing News (RSS pubblico, gratis): fonte di riserva quando Google News non risponde. */
export async function fetchBingNews({ q, limit = 25, fetchFn = fetch } = {}) {
  const key = String(q || '').trim().toLowerCase();
  const hit = bingCache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.items.slice(0, limit);
  const items = await readRss(`https://www.bing.com/news/search?q=${encodeURIComponent(q)}&format=rss&setlang=it-IT&cc=IT&mkt=it-IT`, fetchFn, Math.max(25, limit), 'Bing News');
  bingCache.set(key, { at: Date.now(), items });
  return items.slice(0, limit);
}
