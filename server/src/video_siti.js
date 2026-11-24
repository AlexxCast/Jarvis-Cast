// Video da altri siti gratuiti dentro il player di Kestra (Alessio, 24/11: "non solo YouTube: TikTok, Instagram…").
// Si usano solo i player ufficiali che i siti permettono di incorporare (embed). Niente siti pirata:
// film e serie protetti restano sui servizi che li hanno in licenza.
import * as web from './web.js';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

/** Siti con un player incorporabile, come si chiamano a voce. */
export const SITES = {
  tiktok: { name: 'TikTok', host: 'tiktok.com', words: /\btik\s*tok\b/i },
  instagram: { name: 'Instagram', host: 'instagram.com', words: /\b(?:instagram|insta|reels?)\b/i },
  vimeo: { name: 'Vimeo', host: 'vimeo.com', words: /\bvimeo\b/i },
  dailymotion: { name: 'Dailymotion', host: 'dailymotion.com', words: /\bdaily\s*motion\b/i },
  facebook: { name: 'Facebook', host: 'facebook.com', words: /\bfacebook\b/i },
  archive: { name: 'Internet Archive', host: 'archive.org', words: /\b(?:internet\s+archive|archive\.org)\b/i },
};

/** Il sito chiesto nella frase ("video di gatti su tiktok"), o null. */
export function siteOf(text) {
  for (const [key, s] of Object.entries(SITES)) if (s.words.test(String(text || ''))) return key;
  return null;
}

/** Toglie il nome del sito dalla frase: "gatti su tiktok" → "gatti". */
export function stripSite(text) {
  let t = String(text || '');
  for (const s of Object.values(SITES)) t = t.replace(new RegExp(`\\b(?:su|da|di|in)\\s+(?:${s.words.source.replace(/^\\b|\\b$/g, '')})\\b`, 'gi'), ' ').replace(s.words, ' ');
  return t.replace(/\b(?:un|il|lo|la|dei|degli|delle)\s+(?:reel|tiktok)\b/gi, ' ').replace(/\s+/g, ' ').trim();
}

const item = (source, id, embedUrl, watchUrl, extra = {}) => ({
  videoId: `${source}:${id}`, source, title: '', channel: '', thumb: '', watchUrl, embedUrl, ...extra,
});

/** Un link di video → il player ufficiale da incorporare. Null se il sito non lo permette. */
export function embedOf(url) {
  const u = String(url || '').trim().replace(/&amp;/g, '&');
  let m;
  const yt = /(?:youtube(?:-nocookie)?\.com\/(?:watch\?(?:[^\s"'<>]*?&)?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/.exec(u);
  if (yt) return { ...web.ytItem(yt[1]), source: 'youtube' };
  if ((m = /tiktok\.com\/(?:@[\w.-]+\/video|embed(?:\/v2)?|player\/v1)\/(\d{8,25})/i.exec(u)))
    return item('tiktok', m[1], `https://www.tiktok.com/player/v1/${m[1]}?autoplay=1&rel=0`, `https://www.tiktok.com/video/${m[1]}`, { vertical: true });
  if ((m = /instagram\.com\/(?:[\w.]+\/)?(p|reels?|tv)\/([A-Za-z0-9_-]{5,40})/i.exec(u))) {
    const kind = m[1].toLowerCase().startsWith('reel') ? 'reel' : m[1].toLowerCase();
    return item('instagram', m[2], `https://www.instagram.com/${kind}/${m[2]}/embed/`, `https://www.instagram.com/${kind}/${m[2]}/`, { vertical: true });
  }
  if ((m = /(?:player\.)?vimeo\.com\/(?:video\/)?(\d{5,12})(?:[/?#]|$)/i.exec(u)))
    return item('vimeo', m[1], `https://player.vimeo.com/video/${m[1]}?autoplay=1`, `https://vimeo.com/${m[1]}`);
  if ((m = /(?:dailymotion\.com\/(?:embed\/)?video\/|dai\.ly\/)([a-zA-Z0-9]{5,12})/i.exec(u)))
    return item('dailymotion', m[1], `https://www.dailymotion.com/embed/video/${m[1]}?autoplay=1`, `https://www.dailymotion.com/video/${m[1]}`,
      { thumb: `https://www.dailymotion.com/thumbnail/video/${m[1]}` });
  if ((m = /(https?:\/\/(?:www\.|m\.)?facebook\.com\/(?:[\w.]+\/videos\/(?:[\w-]+\/)?\d+|watch\/?\?v=\d+|reel\/\d+)[^\s"'<>]*)/i.exec(u))) {
    const id = /(\d{6,})/.exec(m[1])?.[1] || m[1];
    return item('facebook', id, `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(m[1])}&autoplay=true`, m[1]);
  }
  if ((m = /archive\.org\/(?:details|embed)\/([\w.-]{3,100})/i.exec(u)))
    return item('archive', m[1], `https://archive.org/embed/${m[1]}`, `https://archive.org/details/${m[1]}`);
  return null;
}

/** Tutti i video incorporabili citati in un testo o in una pagina, senza doppioni. */
export function embedsIn(text, max = 6) {
  const out = [];
  const re = /https?:\/\/[^\s"'<>)\]]+|(?:www\.)?(?:youtu\.be|tiktok\.com|instagram\.com|vimeo\.com|dai\.ly|dailymotion\.com)\/[^\s"'<>)\]]+/gi;
  for (const m of String(text || '').matchAll(re)) {
    let raw = m[0];
    try { raw = decodeURIComponent(raw); } catch { /* resta com'è */ }
    const e = embedOf(raw);
    if (e && !out.some(o => o.videoId === e.videoId)) out.push(e);
    if (out.length >= max) break;
  }
  return out;
}

async function get(fetchFn, url, init = {}, ms = 7000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try { return await fetchFn(url, { ...init, signal: ctl.signal }); } catch { return null; } finally { clearTimeout(t); }
}

const htmlTitle = (s) => String(s || '').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim().slice(0, 140);

/** Dailymotion ha una ricerca pubblica senza chiave. */
async function dailymotionApi(fetchFn, q) {
  const r = await get(fetchFn, `https://api.dailymotion.com/videos?search=${encodeURIComponent(q)}&fields=id,title,owner.screenname,thumbnail_360_url&limit=8`);
  if (!r?.ok) return [];
  const j = await r.json().catch(() => null);
  return (j?.list || []).filter(v => v?.id).map(v => ({ ...embedOf(`https://www.dailymotion.com/video/${v.id}`), title: htmlTitle(v.title), channel: v['owner.screenname'] || '', thumb: v.thumbnail_360_url || '' }));
}

/** DuckDuckGo con site: — i link dei risultati portano ai video veri. */
async function duck(fetchFn, q, host) {
  const r = await get(fetchFn, `https://html.duckduckgo.com/html/?q=${encodeURIComponent(`${q} site:${host}`)}`, { headers: { 'user-agent': UA, 'accept-language': 'it-IT,it;q=0.9' } });
  if (!r?.ok) return [];
  const html = (await r.text()).slice(0, 400_000);
  const out = [];
  for (const x of html.matchAll(/<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)) {
    let href = x[1].replace(/&amp;/g, '&');
    try { href = decodeURIComponent(/uddg=([^&]+)/.exec(href)?.[1] || href); } catch { /* resta */ }
    const e = embedOf(href);
    if (e && !out.some(o => o.videoId === e.videoId)) out.push({ ...e, title: htmlTitle(x[2]).replace(/\s*[|-]\s*(TikTok|Instagram|Vimeo|Dailymotion|Facebook)\s*$/i, '') });
    if (out.length >= 8) break;
  }
  return out;
}

/** Bing (pagina dei risultati): stessi link, altro motore. */
async function bing(fetchFn, q, host) {
  const r = await get(fetchFn, `https://www.bing.com/search?q=${encodeURIComponent(`${q} site:${host}`)}&setlang=it`, { headers: { 'user-agent': UA, 'accept-language': 'it-IT,it;q=0.9' } });
  if (!r?.ok) return [];
  const html = (await r.text()).slice(0, 600_000);
  const out = [];
  for (const x of html.matchAll(/<h2[^>]*><a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)) {
    const e = embedOf(x[1]);
    if (e && !out.some(o => o.videoId === e.videoId)) out.push({ ...e, title: htmlTitle(x[2]) });
    if (out.length >= 8) break;
  }
  return out;
}

/** Google tramite Gemini: i link delle fonti (reindirizzamenti) si seguono fino al video vero. */
async function google(env, fetchFn, q, site) {
  if (!env?.GEMINI_API_KEY) return [];
  const r = await get(fetchFn, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: `Cerca su Google video su ${SITES[site].name} per: ${q}. Rispondi solo con i link completi ai singoli video su ${SITES[site].host} (massimo 5), uno per riga.` }] }],
      tools: [{ google_search: {} }],
      generationConfig: { maxOutputTokens: 400, temperature: 0 },
    }),
  }, 15000);
  const j = r?.ok ? await r.json().catch(() => null) : null;
  const c = j?.candidates?.[0];
  let text = (c?.content?.parts || []).map(p => p.text || '').join(' ');
  for (const g of (c?.groundingMetadata?.groundingChunks || []).slice(0, 6)) {
    if (!g?.web?.uri) continue;
    const rr = await get(fetchFn, g.web.uri, { redirect: 'manual' }, 4000);
    text += ' ' + (rr?.headers?.get?.('location') || '');
  }
  return embedsIn(text, 5).filter(e => e.source === site);
}

/** Cerca video su un sito (TikTok, Instagram, Vimeo, Dailymotion…) e li dà pronti per il player di Kestra. */
export async function searchSiteVideo(fetchFn, query, site, env = {}) {
  const q = stripSite(query).slice(0, 160) || String(query || '').slice(0, 160);
  const s = SITES[site];
  const why = [];
  const ways = [
    ...(site === 'dailymotion' ? [['api', () => dailymotionApi(fetchFn, q)]] : []),
    ['duckduckgo', () => duck(fetchFn, q, s.host)],
    ['bing', () => bing(fetchFn, q, s.host)],
    ['google', () => google(env, fetchFn, q, site)],
  ];
  for (const [via, fn] of ways) {
    const results = (await fn().catch(() => [])).filter(e => e.source === site).map(e => ({ ...e, title: e.title || q }));
    if (results.length) return { ...results[0], query: q, site, results, via };
    why.push(`${via}: 0 video`);
  }
  return { videoId: null, title: q, query: q, site, embedUrl: '', results: [], notFound: true, why: `${s.name}: ${why.join(' · ')}` };
}

/**
 * Una sola porta per tutti i video: link incollato (di qualunque sito incorporabile) → si apre subito;
 * "X su TikTok/Instagram/…" → ricerca su quel sito; altrimenti YouTube.
 */
export async function searchVideo(fetchFn, query, env = {}) {
  const direct = embedsIn(query, 1)[0];
  if (direct && direct.source !== 'youtube') return { ...direct, title: direct.title || (direct.source === 'youtube' ? '' : SITES[direct.source]?.name || ''), query: String(query || '').slice(0, 200), results: [direct], via: 'link' };
  const site = siteOf(query);
  if (site) return searchSiteVideo(fetchFn, query, site, env);
  return web.searchYoutubeVideo(fetchFn, query, env);
}
