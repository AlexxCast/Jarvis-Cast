// Accesso a internet per Jarvis: ricerca con le fonti (Google tramite Gemini, gratis con la chiave
// che c'è già), lettura di una pagina, e Wikipedia come ripiego se manca la chiave Gemini.

const WEB_TIMEOUT_MS = 15_000;

/** Frasi che chiedono informazioni fresche o esplicitamente una ricerca online. */
export const WEB_WORDS = /(cerca (su |in )?(internet|google|online|in rete|sul web|sul sito)|cercami (su |in )?(internet|google|online|in rete|sul web)|su internet|online|in rete|notizi|ultime news|news|cosa (è|e') successo|che succede|attualit|ultim[oa] (versione|uscit|risultat|partit)|risultat[oi] (della|di|del)|chi ha vinto|classifica|quando esce|quando gioca|prezzo d|quanto costa|quotazion|borsa|bitcoin|cambio (euro|dollar)|orari[o]? d|aperto (oggi|adesso|ora)|recension|trailer|uscit[oa] (oggi|ieri)|elezion|governo|guerra|sciopero|traffico|voli|treni|(quali|che|nuovi|migliori) (altri )?modell[oi]|modell[oi] (gratis|gratuit|nuov|ai\b|ia\b)|nuovo link|link (ufficiale|aggiornat)|informazioni su|documentazione di)/i;

async function fetchJson(fetchFn, url, init) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), WEB_TIMEOUT_MS);
  try {
    const r = await fetchFn(url, { ...(init || {}), signal: ctl.signal });
    if (!r.ok) return null;
    return await r.json();
  } catch { return null; } finally { clearTimeout(t); }
}

/** Ricerca con Google (grounding di Gemini): risposta riassunta e fonti. */
async function googleSearch(env, fetchFn, query, today) {
  if (!env.GEMINI_API_KEY) return null;
  for (const model of ['gemini-flash-latest', 'gemini-flash-lite-latest']) {
    const j = await fetchJson(fetchFn, `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: `Oggi è ${today}. Cerca su Google e rispondi in italiano con i fatti principali, date e numeri precisi, in modo conciso (massimo 12 righe): ${query}` }] }],
        tools: [{ google_search: {} }],
        generationConfig: { maxOutputTokens: 900, temperature: 0.2 },
      }),
    });
    const c = j?.candidates?.[0];
    const text = (c?.content?.parts || []).map(p => p.text || '').join('').trim();
    if (!text) continue;
    const sources = (c?.groundingMetadata?.groundingChunks || []).map(g => g.web).filter(w => w && w.uri)
      .slice(0, 5).map(w => ({ title: String(w.title || '').slice(0, 80), url: w.uri }));
    // Fonti che sono video di YouTube: il link di Google è un reindirizzamento, si prende quello vero (per il player di Kestra).
    for (const src of sources) {
      if (!/youtube|youtu\.be/i.test(src.title + src.url) || /youtube\.com\/watch|youtu\.be\//.test(src.url)) continue;
      try {
        const r = await fetchFn(src.url, { redirect: 'manual' });
        const loc = r?.headers?.get?.('location') || '';
        if (/youtube\.com\/(?:watch|shorts)|youtu\.be\//.test(loc)) src.url = loc;
      } catch { /* resta il link di Google */ }
    }
    return { text: text.slice(0, 4000), sources, via: 'google' };
  }
  return null;
}

/** Ripiego senza chiave Gemini: le voci di Wikipedia più vicine alla domanda. */
async function wikipedia(fetchFn, query) {
  const q = encodeURIComponent(String(query).slice(0, 200));
  const j = await fetchJson(fetchFn, `https://it.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${q}&gsrlimit=3&prop=extracts&exintro=1&explaintext=1&exchars=900&format=json&origin=*`, { headers: { 'user-agent': 'JarvisAssistant/1.0' } });
  const pages = Object.values(j?.query?.pages || {}).sort((a, b) => (a.index || 0) - (b.index || 0));
  if (!pages.length) return null;
  return {
    text: pages.map(p => `${p.title}: ${String(p.extract || '').trim()}`).join('\n\n').slice(0, 4000),
    sources: pages.map(p => ({ title: p.title, url: `https://it.wikipedia.org/wiki/${encodeURIComponent(String(p.title).replace(/ /g, '_'))}` })),
    via: 'wikipedia',
  };
}

export async function search(env, fetchFn, query, today) {
  const q = String(query || '').trim().slice(0, 400);
  if (!q) return null;
  return (await googleSearch(env, fetchFn, q, today)) || (await wikipedia(fetchFn, q));
}

/** Testo leggibile di una pagina web (solo https), senza script e stili. */
export async function readUrl(fetchFn, url) {
  if (!/^https:\/\//i.test(String(url || ''))) return null;
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), WEB_TIMEOUT_MS);
  try {
    const r = await fetchFn(url, { signal: ctl.signal, headers: { 'user-agent': 'Mozilla/5.0 (JarvisAssistant)', accept: 'text/html,text/plain' } });
    if (!r.ok) return null;
    const type = r.headers.get('content-type') || '';
    if (!/text|html|json|xml/i.test(type)) return null;
    const raw = (await r.text()).slice(0, 400_000);
    const title = (/<title[^>]*>([\s\S]*?)<\/title>/i.exec(raw)?.[1] || '').trim();
    // Video allegati alla pagina (YouTube incorporato o linkato): Kestra li apre nel suo player.
    const videos = videoIdsIn(raw);
    const text = raw.replace(/<(script|style|noscript|svg|nav|footer|header)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<br\s*\/?>|<\/(p|div|li|h\d|tr)>/gi, '\n').replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
    return { text: text.slice(0, 6000), sources: [{ title: title.slice(0, 80) || url, url }], via: 'page', videos };
  } catch { return null; } finally { clearTimeout(t); }
}

/** Id dei video di YouTube citati in un testo o in una pagina (link, incorporati, shorts), senza doppioni. */
export function videoIdsIn(text, max = 6) {
  const out = [];
  for (const m of String(text || '').matchAll(/(?:youtube(?:-nocookie)?\.com\/(?:watch\?(?:[^"'\s<>]*?&(?:amp;)?)?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/g)) {
    if (!out.includes(m[1])) out.push(m[1]);
    if (out.length >= max) break;
  }
  return out;
}

/** Blocco di contesto con i risultati, da dare al modello. */
export function webBlock(query, res) {
  if (!res) return `RICERCA SU INTERNET per "${query}": nessun risultato (servizio non raggiungibile). Dillo all'utente invece di inventare.`;
  return `RISULTATI DA INTERNET (${res.via === 'page' ? 'pagina letta' : 'ricerca'} per "${String(query).slice(0, 120)}", aggiornati ad adesso: usali e non dire che non hai accesso a internet)\n${res.text}\nFONTI: ${res.sources.map(s => `${s.title} (${s.url})`).join('; ') || 'nessuna'}`;
}

const YT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const YT_ID = /^[a-zA-Z0-9_-]{11}$/;

/** Un risultato pronto per il player di Kestra. */
export function ytItem(id, title = '', channel = '') {
  return {
    videoId: id,
    title: String(title || '').slice(0, 140),
    channel: String(channel || '').slice(0, 80),
    thumb: `https://i.ytimg.com/vi/${id}/mqdefault.jpg`,
    watchUrl: `https://www.youtube.com/watch?v=${id}`,
    embedUrl: `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&playsinline=1&rel=0`,
  };
}

// Diario della ricerca video in corso: per ogni strada com'è andata (stato HTTP, errore, quanti risultati).
let ytTrace = null;
const note = (s) => { if (ytTrace) ytTrace.push(String(s).slice(0, 80)); };

async function ytFetch(fetchFn, url, init = {}, ms = 7000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  const host = String(url).replace(/^https?:\/\/(www\.)?/, '').split(/[/?]/)[0];
  try {
    const r = await fetchFn(url, { ...init, signal: ctl.signal });
    if (!r?.ok && !(r?.status >= 300 && r?.status < 400)) note(`${host} HTTP ${r?.status}`);
    return r;
  } catch (e) { note(`${host} ${e?.name === 'AbortError' ? 'tempo scaduto' : 'errore di rete'}`); return null; } finally { clearTimeout(t); }
}

const runsText = (t) => String(t?.simpleText || (t?.runs || []).map(r => r.text || '').join('') || '');

/** Tutti i videoRenderer di una risposta di YouTube (JSON), in ordine. */
export function collectVideos(node, out = [], max = 8) {
  if (!node || typeof node !== 'object' || out.length >= max) return out;
  if (Array.isArray(node)) { for (const n of node) collectVideos(n, out, max); return out; }
  const v = node.videoRenderer;
  if (v && YT_ID.test(v.videoId || '') && !out.some(o => o.videoId === v.videoId)) {
    out.push(ytItem(v.videoId, runsText(v.title), runsText(v.ownerText || v.longBylineText)));
  }
  for (const k of Object.keys(node)) if (k !== 'videoRenderer' && out.length < max) collectVideos(node[k], out, max);
  return out;
}

/** 1) L'API interna della pagina di YouTube: niente pagina dei cookie, risponde anche ai server. */
async function ytInnertube(fetchFn, q) {
  const r = await ytFetch(fetchFn, 'https://www.youtube.com/youtubei/v1/search?prettyPrint=false', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'user-agent': YT_UA, 'accept-language': 'it-IT,it;q=0.9', origin: 'https://www.youtube.com', cookie: 'SOCS=CAI' },
    body: JSON.stringify({ context: { client: { clientName: 'WEB', clientVersion: '2.20251120.01.00', hl: 'it', gl: 'IT' } }, query: q, params: 'EgIQAQ%3D%3D' }), // solo video
  });
  if (!r?.ok) return [];
  try { return collectVideos(await r.json()); } catch { return []; }
}

/** 2) La pagina dei risultati (con i cookie di "scelta fatta" per l'Europa). */
async function ytHtml(fetchFn, q) {
  const r = await ytFetch(fetchFn, `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}&hl=it`, {
    headers: { 'user-agent': YT_UA, 'accept-language': 'it-IT,it;q=0.9', cookie: 'SOCS=CAI; CONSENT=PENDING+987' },
  });
  if (!r?.ok) return [];
  const html = (await r.text()).slice(0, 900_000);
  const m = /var ytInitialData\s*=\s*(\{[\s\S]*?\});\s*<\/script>/.exec(html);
  if (m) { try { const got = collectVideos(JSON.parse(m[1])); if (got.length) return got; } catch { /* sotto */ } }
  const out = [];
  for (const x of html.matchAll(/"videoRenderer":\{"videoId":"([a-zA-Z0-9_-]{11})"[\s\S]{0,600}?"title":\{"runs":\[\{"text":"([^"\\]{2,120})"/g)) {
    if (!out.some(o => o.videoId === x[1])) out.push(ytItem(x[1], x[2]));
    if (out.length >= 8) break;
  }
  return out;
}

/** 3) Un motore di ricerca qualsiasi che trova pagine youtube.com/watch. */
async function ytDuck(fetchFn, q) {
  const r = await ytFetch(fetchFn, `https://html.duckduckgo.com/html/?q=${encodeURIComponent(q + ' site:youtube.com')}`, { headers: { 'user-agent': YT_UA, 'accept-language': 'it-IT,it;q=0.9' } });
  if (!r?.ok) return [];
  const html = (await r.text()).slice(0, 400_000);
  const out = [];
  for (const x of html.matchAll(/<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)) {
    const href = decodeURIComponent(x[1].replace(/&amp;/g, '&'));
    const id = /youtube\.com\/watch\?v=([a-zA-Z0-9_-]{11})|youtu\.be\/([a-zA-Z0-9_-]{11})/.exec(href);
    const vid = id?.[1] || id?.[2];
    if (!vid || out.some(o => o.videoId === vid)) continue;
    out.push(ytItem(vid, x[2].replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/\s*-\s*YouTube\s*$/i, '').trim()));
    if (out.length >= 8) break;
  }
  return out;
}

/** 4) Bing Video: le sue pagine contengono i link youtube.com/watch dei risultati. */
async function ytBing(fetchFn, q) {
  const r = await ytFetch(fetchFn, `https://www.bing.com/videos/search?q=${encodeURIComponent(q + ' youtube')}&setlang=it`, { headers: { 'user-agent': YT_UA, 'accept-language': 'it-IT,it;q=0.9' } });
  if (!r?.ok) return [];
  const html = (await r.text()).slice(0, 900_000).replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  const out = [];
  for (const x of html.matchAll(/youtube\.com\/watch\?v=([a-zA-Z0-9_-]{11})/g)) {
    if (out.some(o => o.videoId === x[1])) continue;
    const near = html.slice(Math.max(0, x.index - 1500), x.index + 1500);
    const title = /"vt":"([^"]{2,140})"/.exec(near)?.[1] || /"t":"([^"]{2,140})"/.exec(near)?.[1] || '';
    out.push(ytItem(x[1], title));
    if (out.length >= 8) break;
  }
  return out;
}

/** 5) Google tramite Gemini (chiave che c'è già): gli id trovati si controllano con oEmbed, mai id inventati. */
async function ytGemini(env, fetchFn, q) {
  if (!env?.GEMINI_API_KEY) { note('google: manca la chiave Gemini'); return []; }
  const j = await fetchJson(fetchFn, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: `Cerca su Google i video YouTube più pertinenti per: ${q}. Rispondi solo con un elenco di link completi https://www.youtube.com/watch?v=... (massimo 5), uno per riga.` }] }],
      tools: [{ google_search: {} }],
      generationConfig: { maxOutputTokens: 400, temperature: 0 },
    }),
  });
  if (!j) note('google: Gemini non risponde');
  const c = j?.candidates?.[0];
  let text = (c?.content?.parts || []).map(p => p.text || '').join(' ');
  // Le fonti di Google sono link di reindirizzamento: dove puntano davvero lo dice l'intestazione Location.
  for (const g of (c?.groundingMetadata?.groundingChunks || []).slice(0, 6)) {
    const uri = g?.web?.uri;
    if (!uri || !/youtube/i.test(String(g.web.title || '') + uri)) continue;
    const r = await ytFetch(fetchFn, uri, { redirect: 'manual' }, 4000);
    text += ' ' + (r?.headers?.get?.('location') || '');
  }
  const ids = [...new Set([...text.matchAll(/(?:watch\?v=|youtu\.be\/|embed\/|shorts\/)([a-zA-Z0-9_-]{11})/g)].map(m => m[1]))].slice(0, 5);
  const out = [];
  for (const id of ids) {
    const o = await fetchJson(fetchFn, `https://www.youtube.com/oembed?url=${encodeURIComponent('https://www.youtube.com/watch?v=' + id)}&format=json`);
    if (o?.title) out.push(ytItem(id, o.title, o.author_name));
  }
  return out;
}

/**
 * Cerca video su YouTube senza aprire niente sullo schermo e li restituisce pronti per il player di Kestra.
 * Prova più strade di fila (chat reale 23/11: "DOOM" → "Nessun video trovato", perché YouTube non rispondeva
 * più alla pagina dei risultati chiesta dal server). Restituisce il primo video più l'elenco dei risultati.
 */
export async function searchYoutubeVideos(fetchFn, query, env = {}) {
  const q = String(query || '').replace(/^\b(?:apri|metti|riproduci|cerca|fammi\s+vedere|mostrami|video(?:\s+di|\s+su)?|su\s+youtube|in\s+app|dentro\s+kestra)\b\s*/gi, '').trim().slice(0, 160) || 'musica rilassante';
  const directId = /(?:v=|youtu\.be\/|embed\/|shorts\/)([a-zA-Z0-9_-]{11})/.exec(q)?.[1] || (YT_ID.test(q) && /\d|[A-Z].*[a-z]|_|-/.test(q) ? q : null);
  if (directId) return { query: q, results: [ytItem(directId, q)], via: 'link' };
  const trace = [];
  for (const [via, fn] of [['youtube', () => ytInnertube(fetchFn, q)], ['pagina', () => ytHtml(fetchFn, q)], ['duckduckgo', () => ytDuck(fetchFn, q)], ['bing', () => ytBing(fetchFn, q)], ['google', () => ytGemini(env, fetchFn, q)]]) {
    ytTrace = trace;
    const results = await fn().catch((e) => { note(`${via}: ${String(e?.message || e).slice(0, 40)}`); return []; });
    ytTrace = null;
    if (results.length) return { query: q, results: results.map(r => ({ ...r, title: r.title || q })), via, trace };
    if (!trace.some(t => t.startsWith(via) || t.includes(via))) trace.push(`${via}: 0 video`);
  }
  return { query: q, results: [], via: 'nessuno', trace };
}

export async function searchYoutubeVideo(fetchFn, query, env = {}) {
  const { query: q, results, via, trace = [] } = await searchYoutubeVideos(fetchFn, query, env);
  if (results.length) return { ...results[0], query: q, results, via };
  return {
    videoId: null,
    title: q,
    query: q,
    watchUrl: `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`,
    // Il vecchio player "listType=search" YouTube non lo supporta più: senza un id vero niente player finto.
    embedUrl: '',
    results: [],
    notFound: true,
    // Perché non ha trovato niente, strada per strada: si vede nel player e aiuta a capire cosa blocca.
    why: trace.join(' · ').slice(0, 400),
  };
}
