// Livello grafico di Kestra (richiesta di Alessio, 27/11): per qualsiasi domanda Kestra decide da sola
// quale grafica serve e la costruisce, invece di rispondere solo a parole.
//
//   - un argomento, una persona, una serie, un posto, un gruppo...  → "page": pagina strutturata con foto vere,
//     dati, persone/voci collegate con la foto e il link sotto ognuna (Wikipedia, Wikidata, Wikimedia Commons)
//   - "foto di X" / "immagini di X"                                  → "gallery" di immagini vere con link
//   - "come sono andato questo mese", "andamento del peso"...        → istogramma / andamento / torta dai dati veri del diario
//   - "che problemi ha il robot", "come funziona X", "schema di X"   → "diagram": disegno a parti con il pezzo che non va segnato
//                                                                       (lo disegna il modello, lo rendiamo noi in modo sicuro)
//
// Regola d'oro: i nomi, le foto e i link arrivano SOLO da fonti vere. Il modello riceve la pagina già pronta
// come contesto e non può inventare il cast (chat del 27/11: "Kira Johnson, John Doe, Jane Roe").

import * as N from './nutrition.js';

const TIMEOUT_MS = 9000;
// Wikimedia chiede un nome di programma riconoscibile (https://meta.wikimedia.org/wiki/User-Agent_policy).
const UA = { 'user-agent': 'KestraAssistant/1.0 (assistente vocale personale; poche richieste) node-fetch', 'api-user-agent': 'KestraAssistant/1.0', accept: 'application/json' };

// ───────────────────────── 1. Che grafica serve? ─────────────────────────

const DATA_DOMAIN = /\b(calori\w*|kcal|mangiat\w*|dieta|pes[oi]\b|pesat\w*|bilancia|passi|allenament\w*|palestra|sport|attivit[aà]|protein\w*|macro|carboidrat\w*|grassi|deficit|corsa|camminat\w*)\b/i;
const DATA_ASK = /\b(come\s+sono\s+andat[oa]|com['’]?\s*(?:è|e)\s+andat[oa]|andamento|progress[oi]|statistic\w*|grafic\w*|istogramm\w*|torta|riepilogo|bilancio|resoconto|trend|confronta\w*|quanto\s+ho\s+(?:mangiato|camminato|bruciato|fatto)|fammi\s+vedere|mostra(?:mi)?)(?![\wà-ÿ])/i;
const PERIOD = /\b(oggi|ieri|settiman\w*|mese|mesi|mensile|ultim[io]\s+\d+\s+giorn\w*|giorni|anno|novembre|ottobre|dicembre|gennaio|febbraio|marzo|aprile|maggio|giugno|luglio|agosto|settembre)\b/i;

const ENTITY_ASK = /\b(chi\s+(?:è|e'|era|sono|erano|interpreta\w*|recita\w*)|personagg\w*|cast|attor[ei]|attric\w*|interpreti|doppiator\w*|protagonist\w*|comparse|membri|componenti|giocatori|formazione|rosa\s+del\w*|cos['’]?\s*(?:è|e')|che\s+cos['’]?\s*(?:è|e')|cosa\s+(?:è|e')|parlami\s+d\w*|raccontami\s+d\w*|informazioni\s+su\w*|info\s+su\w*|scheda\s+(?:su|di|del\w*)|dimmi\s+tutto\s+su\w*|fammi\s+(?:vedere|una\s+ricerca)|cercami|cerca\s+(?:info|chi|i\s+personaggi|gli\s+attori)|mostrami|foto\s+d\w*|immagin\w*\s+d\w*|biografia|stori[ae]\s+d\w*|episodi|stagioni|filmografia|discografia|opere\s+d\w*)(?![\wà-ÿ])/i;
const PHOTO_ASK = /\b(foto(?:grafi[ae])?|immagin\w*|com['’]?\s*(?:è|e')\s+fatt[oa]\s+(?:fisicamente|d['’]aspetto)|che\s+faccia\s+ha|aspetto)(?![\wà-ÿ])/i;
const PEOPLE_ASK = /\b(personagg\w*|cast|attor[ei]|attric\w*|interpreti|doppiator\w*|protagonist\w*|comparse|chi\s+(?:recita|interpreta|c['’]?\s*è\s+in)|membri|componenti|giocatori|formazione|rosa)\b/i;
const DIAGRAM_ASK = /\b(che\s+problem\w*\s+ha|cosa\s+non\s+va|cos['’]?\s*ha\s+che\s+non\s+va|dove\s+(?:si\s+)?(?:è\s+)?rott\w*|guast\w*|come\s+funziona|com['’]?\s*(?:è|e')\s+fatt[oa]|schema|diagramma|disegn\w*|struttura\s+d\w*|architettura|parti\s+d\w*|componenti\s+d\w*\s+(?:robot|pc|computer|motore|circuito))(?![\wà-ÿ])/i;
// Cose personali o di Kestra dove una ricerca su Wikipedia non c'entra.
const NOT_ENTITY = /\b(video|youtube|trailer|canzon\w*|musica|meteo|notizi\w*|news|ristorant\w*|vicino\s+a\s+me|mi|mio|mia|miei|mie|ho\s+mangiato|oggi\s+ho|il\s+mio|la\s+mia|robottino|kestra|jarvis|telefono|pc\b|computer\s+mio|la\s+gpu|calendario|agenda|promemoria|spesa|dispensa|ricett\w*)\b/i;
// Il diario ha già le sue risposte: "cos'è un macro" sì, "fammi vedere le calorie di oggi" no.
const SMALLTALK = /^\W*(ok|sì|si|no|grazie|perfetto|va\s+bene|ciao|fallo)\W*$/i;

/**
 * Decide quale grafica costruire per questa frase. Ritorna null, oppure
 * { type: 'data'|'entity'|'diagram', subject, photos, people, metric, period }.
 */
export function visualIntent(text) {
  const t = String(text || '').replace(/^\W*(?:ehi|ciao|ok)?\W*(?:kestra|chestra|jarvis)\W*/i, '').trim();
  if (!t || t.length < 4 || SMALLTALK.test(t)) return null;
  if (DATA_DOMAIN.test(t) && (DATA_ASK.test(t) || PERIOD.test(t) && /\b(com|quant|andat|grafic|mostra|vedere)/i.test(t)) && !/\b(aggiungi|segna|registra|togli|elimina|cancella|modifica)\b/i.test(t)) {
    return { type: 'data', metric: dataMetric(t), period: dataPeriod(t), chart: chartWanted(t) };
  }
  if (DIAGRAM_ASK.test(t) && (/\b(robot\w*|macchin\w*|motore|circuito|pc|computer|dispositivo|impianto|sistema|kestra|server|rete|auto|bici|caldaia|lavatrice|corpo|cuore|occhio|cellula|atomo|apparato|organo)\b/i.test(t) || /\b(schema|diagramma|disegn\w*)\b/i.test(t))) {
    return { type: 'diagram', subject: subjectOf(t) };
  }
  if (ENTITY_ASK.test(t) && !NOT_ENTITY.test(t)) {
    const subject = subjectOf(t);
    if (subject && subject.length >= 2 && !/^(questo|questa|quello|quella|lui|lei|loro|tutto|niente|cosa)$/i.test(subject)) {
      return { type: 'entity', subject, photos: PHOTO_ASK.test(t), people: PEOPLE_ASK.test(t) };
    }
  }
  return null;
}

/** "fammi vedere tutti gli attori che appaiono in thunderman" → "thunderman". */
export function subjectOf(text) {
  let t = String(text || '').replace(/[?!.]+$/g, '').replace(/\s+/g, ' ').trim();
  // Il soggetto sta quasi sempre dopo l'ultima preposizione che segue la parola della richiesta.
  const m = /\b(?:personagg\w*|cast|attor[ei]|attric\w*|interpreti|doppiator\w*|protagonist\w*|comparse|membri|componenti|giocatori|formazione|rosa|foto\w*|immagin\w*|episodi|stagioni|filmografia|discografia|opere|biografia|stori[ae]|informazioni|info|scheda|tutto|parlami|raccontami|schema|diagramma|disegno|struttura|architettura|parti)\b[^]*?\b(?:che\s+(?:appaiono|ci\s+sono|compaiono|recitano)\s+)?(?:di|del|della|dello|dei|degli|delle|in|nel|nella|nei|su|sul|sulla|sui|sugli|da)\s+(.+)$/i.exec(t);
  if (m) t = m[1];
  else {
    const who = /\b(?:chi\s+(?:è|e'|era|sono|erano)|cos['’]?\s*(?:è|e')|che\s+cos['’]?\s*(?:è|e')|cosa\s+(?:è|e')|chi\s+interpreta\w*|chi\s+recita\w*(?:\s+in)?)\s+(.+)$/i.exec(t);
    if (who) t = who[1];
    else t = t.replace(/^(?:fammi\s+(?:vedere|una\s+ricerca\s+su)|mostrami|cercami|cerca|trovami|dimmi)\s+/i, '');
  }
  return t.replace(/^(?:il|lo|la|i|gli|le|l['’]|un|una|uno|tutti\s+(?:i|gli)|tutte\s+le)\s*/i, '')
    .replace(/\b(?:per\s+favore|grazie|su\s+kestra|a\s+schermo|con\s+(?:le\s+)?foto.*|e\s+(?:i|gli|le)\s+link.*|adesso|ora|subito)\b/gi, '')
    .replace(/\s+/g, ' ').trim().slice(0, 80);
}

function dataMetric(t) {
  if (/\b(pes[oi]|pesat\w*|bilancia|chil[io])\b/i.test(t)) return 'weight';
  if (/\bpassi\b/i.test(t)) return 'steps';
  if (/\b(allenament\w*|palestra|sport|attivit[aà]|corsa|camminat\w*)\b/i.test(t)) return 'sport';
  if (/\b(macro|protein\w*|carboidrat\w*|grassi)\b/i.test(t)) return 'macro';
  return 'kcal';
}
function dataPeriod(t) {
  const n = /\bultim[io]\s+(\d{1,2})\s+giorn/i.exec(t);
  if (n) return Math.min(60, Math.max(2, Number(n[1])));
  if (/\b(mese|mensile|mesi|30\s+giorn)/i.test(t)) return 30;
  if (/\b(oggi)\b/i.test(t) && !/settiman|mese/i.test(t)) return 1;
  return 7;
}
function chartWanted(t) {
  if (/\btorta\b/i.test(t)) return 'pie';
  if (/\b(andamento|trend|linea|curva)\b/i.test(t)) return 'line';
  if (/\b(istogramm\w*|barre|colonne)\b/i.test(t)) return 'bars';
  return '';
}

// ───────────────────────── 2. Grafici dai dati veri del diario ─────────────────────────

const r = (x) => Math.round(Number(x) || 0);
const dayLabel = (iso) => { const [, m, d] = iso.split('-'); return `${Number(d)}/${Number(m)}`; };

/** Grafico costruito dai numeri veri del diario (mai dal modello). null se non ci sono dati. */
export function dataVisual(diary, intent, today) {
  if (!diary || !intent) return null;
  const days = intent.period || 7;
  const dates = Array.from({ length: days }, (_, i) => N.addDays(today, -(days - 1 - i)));
  const span = days === 1 ? 'oggi' : days === 30 ? 'ultimo mese' : `ultimi ${days} giorni`;
  if (intent.metric === 'weight') {
    const ws = [...(diary.weights || [])].filter(w => w.date >= N.addDays(today, -Math.max(days, 30) + 1) && w.date <= today && Number(w.kg) > 0)
      .sort((a, b) => (a.date < b.date ? -1 : 1));
    if (ws.length < 2) return null;
    const first = ws[0].kg, last = ws.at(-1).kg;
    return { kind: 'line', title: `Peso · ${span}`, unit: 'kg', seconds: 30, items: ws.slice(-14).map(w => ({ label: dayLabel(w.date), value: Number(w.kg) })),
      text: `Da ${first} a ${last} kg (${last - first <= 0 ? '' : '+'}${(last - first).toFixed(1)} kg).` };
  }
  if (intent.metric === 'macro' || intent.chart === 'pie' || (intent.metric === 'kcal' && days === 1)) {
    let p = 0, c = 0, g = 0;
    for (const d of dates) { const t = N.totals(diary, d); p += t.protein; c += t.carbs; g += t.fat; }
    if (p + c + g <= 0) return null;
    return { kind: 'pie', title: `Macro · ${span}`, unit: 'g', seconds: 30,
      items: [{ label: 'Proteine', value: r(p) }, { label: 'Carboidrati', value: r(c) }, { label: 'Grassi', value: r(g) }],
      text: `Proteine ${r(p)} g · carboidrati ${r(c)} g · grassi ${r(g)} g.` };
  }
  if (intent.metric === 'steps') {
    const items = dates.map(d => ({ label: dayLabel(d), value: Number((diary.steps || {})[d] || 0) }));
    if (!items.some(i => i.value > 0)) return null;
    const avg = r(items.reduce((a, i) => a + i.value, 0) / items.filter(i => i.value > 0).length);
    return { kind: intent.chart === 'line' ? 'line' : 'bars', title: `Passi · ${span}`, unit: '', seconds: 30, items: compress(items), text: `Media ${avg.toLocaleString('it-IT')} passi nei giorni registrati.` };
  }
  if (intent.metric === 'sport') {
    const acts = (diary.activities || []).filter(a => a.date >= dates[0] && a.date <= today);
    if (!acts.length) return null;
    const byType = new Map();
    for (const a of acts) byType.set(a.type || 'attività', (byType.get(a.type || 'attività') || 0) + (Number(a.durationMin) || 0));
    const items = [...byType.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([label, v]) => ({ label: String(label).slice(0, 40), value: r(v) }));
    const kcal = r(acts.reduce((a, x) => a + (Number(x.kcalBurned) || 0), 0));
    return { kind: intent.chart === 'pie' ? 'pie' : 'bars', title: `Allenamenti · ${span}`, unit: 'min', seconds: 30, items,
      text: `${acts.length} allenamenti, ~${kcal} kcal bruciate.` };
  }
  // Calorie: una barra al giorno, con il target per confronto.
  const items = dates.map(d => ({ label: dayLabel(d), value: r(N.totals(diary, d).kcal) }));
  const logged = items.filter(i => i.value > 0);
  if (!logged.length) return null;
  const target = r(N.dailyTarget(diary, today));
  const avg = r(logged.reduce((a, i) => a + i.value, 0) / logged.length);
  const over = target ? logged.filter(i => i.value > target).length : 0;
  return { kind: intent.chart === 'line' ? 'line' : 'bars', title: `Calorie · ${span}`, unit: 'kcal', seconds: 30, items: compress(items),
    text: `Media ${avg} kcal nei ${logged.length} giorni registrati${target ? `; target ${target} kcal, superato ${over} ${over === 1 ? 'volta' : 'volte'}` : ''}.` };
}

/** Un mese intero in barre giornaliere non ci sta: oltre 14 giorni si raggruppa per settimana (media). */
function compress(items) {
  if (items.length <= 14) return items;
  const out = [];
  for (let i = 0; i < items.length; i += 7) {
    const chunk = items.slice(i, i + 7);
    const vals = chunk.filter(c => c.value > 0);
    out.push({ label: `${chunk[0].label}–${chunk.at(-1).label}`, value: vals.length ? r(vals.reduce((a, c) => a + c.value, 0) / vals.length) : 0 });
  }
  return out;
}

// ───────────────────────── 3. Pagina strutturata da fonti vere ─────────────────────────

async function getJson(fetchFn, url, retry = true) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const res = await fetchFn(url, { headers: UA, signal: ctl.signal });
    // Wikimedia limita chi chiede troppo in fretta (429): si aspetta quanto dice, al massimo 2,5 s, e si riprova una volta.
    if (res?.status === 429 && retry) {
      const wait = Math.min(2500, Math.max(400, Number(res.headers?.get?.('retry-after')) * 1000 || 1200));
      clearTimeout(t);
      await new Promise(r => setTimeout(r, wait));
      return getJson(fetchFn, url, false);
    }
    if (!res?.ok) return null;
    return await res.json();
  } catch { return null; } finally { clearTimeout(t); }
}

const wikiUrl = (lang, title) => `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(String(title).replace(/ /g, '_'))}`;
const commonsThumb = (file, w = 330) => `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(String(file).replace(/ /g, '_'))}?width=${w}`;

/** Le prime frasi dell'introduzione (al massimo ~380 caratteri, tagliate a fine frase). */
export function shortIntro(t) {
  const txt = String(t || '').replace(/\s+/g, ' ').trim();
  if (txt.length <= 380) return txt;
  const cut = txt.slice(0, 380);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
  return end > 120 ? cut.slice(0, end + 1) : cut.replace(/\s+\S*$/, '') + '…';
}

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]+/g, ' ');
/** La voce trovata parla davvero del soggetto? ("thunderman" → "The Thundermans" sì; "termo ancora" → "Termodinamica" no). */
export function relevant(subject, title) {
  const s = norm(subject).split(' ').filter(w => w.length >= 3);
  const t = norm(title);
  const tw = t.split(' ').filter(w => w.length >= 3);
  if (!s.length) return false;
  // Stessa parola, o quasi (plurale, apostrofo): "thunderman" ~ "thundermans", non "termo" ~ "termodinamica".
  const near = (w, x) => w === x || (x.startsWith(w) && x.length - w.length <= 2) || (w.startsWith(x) && x.length >= 4 && w.length - x.length <= 2);
  const hit = s.filter(w => tw.some(x => near(w, x))).length;
  return hit >= Math.ceil(s.length / 2);
}

/** La voce di Wikipedia più vicina al soggetto (prima italiano, poi inglese). */
async function findPage(fetchFn, subject) {
  const PROPS = 'prop=pageimages|extracts|pageprops&piprop=thumbnail&pithumbsize=600&explaintext=1&exsectionformat=plain&ppprop=wikibase_item|disambiguation';
  const title = subject.charAt(0).toUpperCase() + subject.slice(1);
  // Prima la voce con quel titolo esatto (veloce, e la ricerca di Wikipedia ha limiti più stretti), poi la ricerca.
  const tries = ['it', 'en'].flatMap(lang => [[lang, `titles=${encodeURIComponent(title)}`], [lang, `generator=search&gsrsearch=${encodeURIComponent(subject)}&gsrlimit=1`]]);
  tries.sort((a, b) => Number(a[1].startsWith('generator')) - Number(b[1].startsWith('generator')));
  // 0) Il riassunto REST di Wikipedia: servito dalla cache, regge quando l'API classica dice "troppe richieste".
  for (const lang of ['it', 'en']) {
    const sum = await getJson(fetchFn, `https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, '_'))}?redirect=true`);
    if (!sum?.title || sum.type === 'disambiguation' || !relevant(subject, sum.title)) continue;
    // Il testo completo serve solo per leggere "X, interpretato da Y": se l'API classica non risponde, si fa senza.
    const full = await getJson(fetchFn, `https://${lang}.wikipedia.org/w/api.php?action=query&format=json&origin=*&redirects=1&titles=${encodeURIComponent(sum.title)}&prop=extracts&explaintext=1&exsectionformat=plain`, false);
    const text = String(Object.values(full?.query?.pages || {})[0]?.extract || sum.extract || '');
    return { lang, title: sum.title, url: sum.content_urls?.desktop?.page || wikiUrl(lang, sum.title), qid: sum.wikibase_item || '', image: sum.thumbnail?.source || sum.originalimage?.source || '', full: text.slice(0, 60_000), intro: shortIntro(sum.extract || text.split(/\n{2,}/)[0]) };
  }
  for (const [lang, what] of tries) {
    const j = await getJson(fetchFn, `https://${lang}.wikipedia.org/w/api.php?action=query&format=json&origin=*&redirects=1&${what}&${PROPS}`);
    const page = Object.values(j?.query?.pages || {}).find(p => !('missing' in p) && !('invalid' in p) && !/\(disambigua\)|\(disambiguation\)/i.test(p.title || '') && !(p.pageprops && 'disambiguation' in p.pageprops));
    if (page?.title && relevant(subject, page.title)) {
      const full = String(page.extract || '');
      return {
        lang, title: page.title, url: wikiUrl(lang, page.title), qid: page.pageprops?.wikibase_item || '',
        image: page.thumbnail?.source || '', full: full.slice(0, 60_000),
        intro: shortIntro(full.split(/\n{2,}/)[0]),
      };
    }
  }
  return null;
}

// Proprietà di Wikidata che diventano "dati" (etichetta → proprietà), in ordine di importanza.
const FACT_PROPS = [
  ['Nascita', 'P569'], ['Luogo di nascita', 'P19'], ['Morte', 'P570'], ['Nazionalità', 'P27'], ['Professione', 'P106'],
  ['Genere', 'P136'], ['Creata da', 'P170'], ['Rete', 'P449'], ['Prima uscita', 'P580'], ['Fine', 'P582'], ['Uscita', 'P577'],
  ['Stagioni', 'P2437'], ['Episodi', 'P1113'], ['Paese', 'P495'], ['Paese', 'P17'], ['Capitale', 'P36'], ['Popolazione', 'P1082'],
  ['Superficie (km²)', 'P2046'], ['Fondazione', 'P571'], ['Fondatori', 'P112'], ['Sede', 'P159'], ['Autore', 'P50'], ['Regia', 'P57'],
  ['Lingua', 'P364'], ['Durata (min)', 'P2047'], ['Altezza (m)', 'P2048'], ['Squadra', 'P54'], ['Ruolo', 'P413'],
];
// Proprietà che diventano sezioni con foto e link (persone o voci collegate).
const SECTION_PROPS = [
  ['P161', 'Cast', 'people'], ['P674', 'Personaggi', 'people'], ['P725', 'Doppiatori', 'people'], ['P527', 'Componenti', 'auto'],
  ['P170', 'Creatori', 'people'], ['P57', 'Regia', 'people'], ['P50', 'Autori', 'people'], ['P86', 'Musiche', 'people'], ['P112', 'Fondatori', 'people'],
  ['P26', 'Coniuge', 'people'], ['P40', 'Figli', 'people'], ['P22', 'Padre', 'people'], ['P25', 'Madre', 'people'], ['P3373', 'Fratelli e sorelle', 'people'],
  ['P54', 'Squadre', 'gallery'], ['P800', 'Opere principali', 'gallery'], ['P1344', 'Ha partecipato a', 'gallery'], ['P166', 'Premi', 'gallery'],
  ['P150', 'Suddivisioni', 'gallery'], ['P1434', 'Universo', 'gallery'], ['P179', 'Serie', 'gallery'], ['P155', 'Precedente', 'gallery'], ['P156', 'Successivo', 'gallery'],
];

const HUMAN_DESC = /\b(cantante|attor[ei]|attrice|musicist|chitarrist|bassist|batterist|tastierist|rapper|calciator|giocator|politic|scrittor|regist|produttor|compositor|pittor|scienziat|imprenditor|conduttor|modell|ballerin|singer|actor|actress|musician|guitarist|bassist|drummer|player|politician|writer|director|producer|composer|painter|scientist|businessperson|presenter|model|dancer|born)/i;
const claimsOf = (ent, p) => (ent?.claims?.[p] || []).filter(c => c?.mainsnak?.snaktype === 'value' && c.rank !== 'deprecated');
const itemId = (c) => c?.mainsnak?.datavalue?.value?.id || '';
const label = (ent) => ent?.labels?.it?.value || ent?.labels?.en?.value || '';

function factValue(c, labels) {
  const v = c?.mainsnak?.datavalue;
  if (!v) return '';
  if (v.type === 'wikibase-entityid') return labels.get(v.value.id) || '';
  if (v.type === 'time') {
    const m = /^([+-]?\d{1,4})-(\d\d)-(\d\d)/.exec(String(v.value.time || '').replace(/^\+/, ''));
    if (!m) return '';
    const prec = Number(v.value.precision);
    return prec >= 11 ? `${Number(m[3])}/${Number(m[2])}/${m[1]}` : prec === 10 ? `${Number(m[2])}/${m[1]}` : m[1];
  }
  if (v.type === 'quantity') return Number(v.value.amount).toLocaleString('it-IT', { maximumFractionDigits: 2 });
  if (v.type === 'string') return String(v.value).slice(0, 80);
  if (v.type === 'monolingualtext') return String(v.value.text).slice(0, 80);
  return '';
}

/** Su Wikipedia in italiano i cast sono quasi sempre "Phoebe Thunderman, interpretata da Kira Kosarin". */
export function rolesFromText(text) {
  const out = [];
  const re = /(?:^|\n)[ \t]*([^\n,:;]{2,60}?),\s+(?:interpretat[oa]|doppiat[oa]|impersonat[oa])\s+da\s+([A-ZÀ-Ý][^\n,.;()]{1,50}?)(?=[\n,.;(]|\s+e\s+|$)/g;
  for (const m of String(text || '').matchAll(re)) {
    const role = m[1].replace(/^[-•*\s]+/, '').trim();
    const actor = m[2].trim();
    if (!role || !actor || actor.split(' ').length > 5 || out.some(o => o.name === actor && o.role === role)) continue;
    out.push({ name: actor, role });
    if (out.length >= 40) break;
  }
  // Wikipedia in inglese: "Kira Kosarin as Phoebe Thunderman".
  if (!out.length) {
    for (const m of String(text || '').matchAll(/(?:^|\n)[ \t]*([A-ZÀ-Ý][\w.'À-ÿ-]+(?:[ \t]+[A-ZÀ-Ý][\w.'À-ÿ-]+){0,3})[ \t]+as[ \t]+([^\n,.;(]{2,60})/g)) {
      if (!out.some(o => o.name === m[1])) out.push({ name: m[1].trim(), role: m[2].trim() });
      if (out.length >= 40) break;
    }
  }
  return out;
}

/** Immagini vere da Wikimedia Commons per "foto di X". */
async function commonsGallery(fetchFn, subject, max = 12) {
  const j = await getJson(fetchFn, `https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*&generator=search&gsrnamespace=6&gsrlimit=${max}&gsrsearch=${encodeURIComponent(subject + ' filetype:bitmap')}&prop=imageinfo&iiprop=url&iiurlwidth=360`);
  return Object.values(j?.query?.pages || {}).sort((a, b) => (a.index || 0) - (b.index || 0))
    .map(p => ({ label: String(p.title || '').replace(/^File:/, '').replace(/\.[a-z0-9]+$/i, '').replace(/_/g, ' ').slice(0, 60), image: p.imageinfo?.[0]?.thumburl || '', url: p.imageinfo?.[0]?.descriptionurl || '' }))
    .filter(x => x.image && /^https:\/\//.test(x.image));
}

/** Foto (miniature) delle voci di Wikipedia, a blocchi di 50 titoli. */
async function pageThumbs(fetchFn, lang, titles) {
  const out = new Map();
  for (let i = 0; i < titles.length; i += 50) {
    const chunk = titles.slice(i, i + 50);
    const j = await getJson(fetchFn, `https://${lang}.wikipedia.org/w/api.php?action=query&format=json&origin=*&redirects=1&prop=pageimages&piprop=thumbnail&pithumbsize=330&titles=${encodeURIComponent(chunk.join('|'))}`);
    const norm = new Map();
    for (const n of [...(j?.query?.normalized || []), ...(j?.query?.redirects || [])]) norm.set(n.to, n.from);
    for (const p of Object.values(j?.query?.pages || {})) {
      if (!p.thumbnail?.source) continue;
      out.set(p.title, p.thumbnail.source);
      if (norm.has(p.title)) out.set(norm.get(p.title), p.thumbnail.source);
    }
  }
  return out;
}

/**
 * Costruisce la pagina di un argomento qualsiasi, solo da fonti vere. null se non trova niente.
 * intent: { subject, photos, people }.
 */
export async function entityPage(fetchFn, intent) {
  const subject = String(intent?.subject || '').trim();
  if (!subject) return null;
  const page = await findPage(fetchFn, subject);
  if (!page) {
    if (!intent.photos) return null;
    const pics = await commonsGallery(fetchFn, subject);
    return pics.length ? { kind: 'gallery', title: subject, seconds: 60, items: pics, sources: [{ title: 'Wikimedia Commons', url: `https://commons.wikimedia.org/w/index.php?search=${encodeURIComponent(subject)}` }] } : null;
  }
  const v = { kind: 'page', title: page.title.slice(0, 80), subtitle: '', image: page.image, url: page.url, text: page.intro, seconds: 60, facts: [], sections: [], sources: [{ title: `Wikipedia · ${page.title}`, url: page.url }] };
  let ent = null;
  if (page.qid) {
    const j = await getJson(fetchFn, `https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&origin=*&ids=${page.qid}&props=claims|labels|descriptions|sitelinks&languages=it|en&sitefilter=itwiki|enwiki`);
    ent = j?.entities?.[page.qid] || null;
    if (ent) {
      v.subtitle = (ent.descriptions?.it?.value || ent.descriptions?.en?.value || '').slice(0, 120);
      v.sources.push({ title: `Wikidata · ${page.qid}`, url: `https://www.wikidata.org/wiki/${page.qid}` });
      const p18 = claimsOf(ent, 'P18')[0]?.mainsnak?.datavalue?.value;
      if (!v.image && p18) v.image = commonsThumb(p18, 600);
      const site = claimsOf(ent, 'P856')[0]?.mainsnak?.datavalue?.value;
      if (/^https:\/\//.test(site || '')) v.sources.push({ title: 'Sito ufficiale', url: String(site).slice(0, 300) });
    }
  }

  // Voci collegate (persone, opere, squadre...) e le etichette dei dati: tutto in una chiamata a Wikidata.
  const wanted = [];
  const sectionDefs = [];
  if (ent) {
    for (const [p, title, shape] of SECTION_PROPS) {
      const cl = claimsOf(ent, p);
      if (!cl.length) continue;
      const items = cl.slice(0, p === 'P161' || p === 'P674' ? 40 : 12).map(c => {
        const q = c.qualifiers || {};
        const roleId = q.P453?.[0]?.datavalue?.value?.id || '';
        const roleTxt = q.P4633?.[0]?.datavalue?.value || '';
        return { id: itemId(c), roleId, roleTxt };
      }).filter(x => x.id);
      if (!items.length) continue;
      sectionDefs.push({ p, title, shape, items });
      for (const it of items) { wanted.push(it.id); if (it.roleId) wanted.push(it.roleId); }
    }
    for (const [, p] of FACT_PROPS) for (const c of claimsOf(ent, p).slice(0, 3)) if (itemId(c)) wanted.push(itemId(c));
  }
  const ids = [...new Set(wanted)].slice(0, 150);
  const related = new Map();
  for (let i = 0; i < ids.length; i += 50) {
    const j = await getJson(fetchFn, `https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&origin=*&ids=${ids.slice(i, i + 50).join('|')}&props=labels|sitelinks|descriptions&languages=it|en&sitefilter=itwiki|enwiki`);
    for (const [id, e] of Object.entries(j?.entities || {})) related.set(id, e);
  }
  const labels = new Map([...related].map(([id, e]) => [id, label(e)]));

  if (ent) {
    const seen = new Set();
    for (const [name, p] of FACT_PROPS) {
      if (seen.has(name) || v.facts.length >= 10) continue;
      const vals = [...new Set(claimsOf(ent, p).slice(0, 3).map(c => factValue(c, labels)).filter(Boolean))];
      if (!vals.length) continue;
      seen.add(name);
      v.facts.push({ label: name, value: vals.join(', ').slice(0, 90) });
    }
  }

  // Foto e link di ogni voce collegata: la voce di Wikipedia (it, se no en) e la sua miniatura.
  const linkOf = (e) => e?.sitelinks?.itwiki ? ['it', e.sitelinks.itwiki.title] : e?.sitelinks?.enwiki ? ['en', e.sitelinks.enwiki.title] : null;
  const byLang = { it: [], en: [] };
  for (const s of sectionDefs) for (const it of s.items) { const l = linkOf(related.get(it.id)); if (l) byLang[l[0]].push(l[1]); }
  const textRoles = rolesFromText(page.full);
  // Interpreti trovati solo nel testo della voce (Wikidata a volte non ha il cast): li cerchiamo per nome.
  for (const tr of textRoles) byLang[page.lang].push(tr.name);
  const thumbs = new Map();
  for (const lang of ['it', 'en']) {
    const got = byLang[lang].length ? await pageThumbs(fetchFn, lang, [...new Set(byLang[lang])].slice(0, 100)) : new Map();
    for (const [t, src] of got) thumbs.set(`${lang}:${t}`, src);
  }

  const roleByName = new Map(textRoles.map(x => [x.name.toLowerCase(), x.role]));
  const focusPeople = intent.people;
  for (const s of sectionDefs) {
    const items = s.items.map(it => {
      const e = related.get(it.id);
      const name = label(e);
      if (!name) return null;
      const l = linkOf(e);
      return {
        name: name.slice(0, 60),
        role: (labels.get(it.roleId) || it.roleTxt || roleByName.get(name.toLowerCase()) || (s.shape === 'people' ? '' : (e?.descriptions?.it?.value || '').slice(0, 60))).slice(0, 60),
        image: l ? thumbs.get(`${l[0]}:${l[1]}`) || '' : '',
        url: l ? wikiUrl(l[0], l[1]) : `https://www.wikidata.org/wiki/${it.id}`,
      };
    }).filter(Boolean);
    // "Composto da": in un gruppo musicale sono persone, in una serie sono le stagioni.
    let kind = s.shape, title = s.title;
    if (kind === 'auto') {
      const human = s.items.filter(it => HUMAN_DESC.test(related.get(it.id)?.descriptions?.it?.value || related.get(it.id)?.descriptions?.en?.value || '')).length;
      if (human * 2 >= s.items.length) kind = 'people';
      else { kind = 'list'; title = 'Parti'; }
    }
    if (items.length) v.sections.push({ kind, title, items: items.slice(0, s.p === 'P161' || focusPeople ? 40 : 12) });
  }
  // Cast dal testo della voce, se Wikidata non lo ha (o per aggiungere chi manca, con il personaggio).
  if (textRoles.length) {
    const cast = v.sections.find(s => s.title === 'Cast');
    const known = new Set((cast?.items || []).map(i => i.name.toLowerCase()));
    const extra = textRoles.filter(tr => !known.has(tr.name.toLowerCase())).map(tr => {
      const img = thumbs.get(`${page.lang}:${tr.name}`) || '';
      return { name: tr.name.slice(0, 60), role: tr.role.slice(0, 60), image: img, url: img ? wikiUrl(page.lang, tr.name) : page.url };
    });
    if (cast) cast.items.push(...extra.slice(0, 40 - cast.items.length));
    else if (extra.length) v.sections.unshift({ kind: 'people', title: 'Personaggi e interpreti', items: extra.slice(0, 40) });
  }
  // Chi ha chiesto personaggi/cast li vede per primi.
  if (focusPeople) v.sections.sort((a, b) => Number(/cast|personagg|interpreti|doppiator|componenti/i.test(b.title)) - Number(/cast|personagg|interpreti|doppiator|componenti/i.test(a.title)));
  v.sections = v.sections.slice(0, 5);
  if (intent.photos || (!v.image && !v.sections.some(s => s.items.some(i => i.image)))) {
    const pics = await commonsGallery(fetchFn, page.title, 9);
    if (pics.length) v.sections.unshift({ kind: 'gallery', title: 'Foto', items: pics.map(p => ({ name: p.label, image: p.image, url: p.url })) });
    if (pics.length) v.sources.push({ title: 'Wikimedia Commons', url: `https://commons.wikimedia.org/w/index.php?search=${encodeURIComponent(page.title)}` });
  }
  return v;
}

/** Riassunto della pagina per il modello: i nomi veri, così la risposta a voce non inventa niente. */
export function pageBlock(v) {
  if (!v) return '';
  const lines = [`SCHEDA GIÀ A SCHERMO (costruita da fonti vere: ${(v.sources || []).map(s => s.title).join(', ')}). Il Capo la sta già vedendo con foto e link: NON aggiungere un'altra azione show, NON elencare tutto a voce, dai la sintesi in 1-3 frasi. Usa SOLO questi nomi e dati, non inventarne altri.`];
  lines.push(`TITOLO: ${v.title}${v.subtitle ? ` — ${v.subtitle}` : ''}`);
  if (v.text) lines.push(`SINTESI: ${v.text.slice(0, 500)}`);
  if (v.facts?.length) lines.push('DATI: ' + v.facts.map(f => `${f.label}: ${f.value}`).join('; '));
  for (const s of v.sections || []) lines.push(`${s.title.toUpperCase()}: ` + s.items.slice(0, 25).map(i => i.role ? `${i.name} (${i.role})` : i.name).join('; '));
  if (v.kind === 'gallery') lines.push(`FOTO: ${v.items.length} immagini da Wikimedia Commons.`);
  return lines.join('\n').slice(0, 3500);
}

// ───────────────────────── 4. Regole per il modello e onestà ─────────────────────────

export const DIAGRAM_RULE = `SCHEMA DISEGNATO: il Capo vuole vedere com'è fatta una cosa o dove sta il problema. Metti un'azione show con kind "diagram":
{"type":"show","kind":"diagram","title":"...","shape":"robot|pc|auto|corpo|generico","parts":[{"id":"testa","label":"Testa","x":50,"y":15,"status":"ok|warn|bad|info","note":"breve spiegazione"}],"links":[["testa","busto"]]}
x e y vanno da 0 a 100 (posizione della parte nel disegno, come se guardassi la cosa di fronte). status "bad" = la parte che non va (lampeggia), "warn" = da controllare, "ok" = a posto. Da 3 a 12 parti, note brevi e vere. Nella reply spiega in 1-2 frasi dove sta il problema.`;

const CLAIMS_VISUAL = /\b(ecco|ti\s+(?:ho\s+)?(?:preparat\w*|mostr\w*|mett\w*|fatto)|ho\s+(?:preparat\w*|creat\w*|mess\w*|fatto))\b[^.!?]{0,60}\b(scheda|foto|immagin\w*|grafic\w*|istogramm\w*|torta|pagina|schema|disegn\w*|galleria)\b|\b(scheda|foto|grafico|pagina)\s+(?:completa|a\s+schermo|qui\s+sotto|pronta)\b|\bcon\s+foto\b/i;

/** La risposta dice "ecco la scheda con le foto" ma a schermo non c'è (o non ha foto): lo diciamo onestamente. */
export function honestVisualReply(reply, visual) {
  const text = String(reply || '');
  if (!CLAIMS_VISUAL.test(text)) return text;
  const hasPics = !!visual && (visual.image || (visual.items || []).some(i => i.image) || (visual.sections || []).some(s => (s.items || []).some(i => i.image)));
  if (!visual) return `${text.trim()} (Attenzione, Capo: in realtà a schermo non sono riuscita a mostrarti niente, non ho trovato fonti affidabili.)`;
  if (/\bfoto|immagin/i.test(text) && !hasPics) return `${text.trim()} (Le foto però non le ho trovate nelle fonti: ti mostro solo i dati.)`;
  return text;
}

// ───────────────────────── 5. Pulizia delle grafiche ricche (dal server o dal modello) ─────────────────────────

const httpsUrl = (u, max = 500) => (/^https:\/\/[^\s"'<>]+$/i.test(String(u || '')) ? String(u).slice(0, max) : '');
const str = (x, n) => String(x ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const STATUS = new Set(['ok', 'warn', 'bad', 'info']);
const SECTION_KINDS = new Set(['people', 'gallery', 'list', 'timeline', 'bars', 'line', 'pie', 'text', 'links']);

function cleanCards(items, max = 40) {
  return (Array.isArray(items) ? items : []).slice(0, max).map(i => ({
    name: str(i?.name ?? i?.label, 60), role: str(i?.role ?? i?.text, 80), image: httpsUrl(i?.image), url: httpsUrl(i?.url, 400),
    date: str(i?.date, 30), value: Number.isFinite(Number(i?.value)) && i?.value !== '' && i?.value != null ? Number(i.value) : '',
  })).filter(i => i.name);
}

function cleanSection(s) {
  const kind = String(s?.kind || 'list').toLowerCase();
  if (!SECTION_KINDS.has(kind)) return null;
  const out = { kind, title: str(s?.title, 60) };
  if (kind === 'text') { out.text = str(s?.text, 600); return out.text ? out : null; }
  out.items = cleanCards(s?.items, kind === 'people' || kind === 'gallery' ? 40 : 16);
  if (['bars', 'line', 'pie'].includes(kind)) {
    out.items = out.items.filter(i => i.value !== '');
    if (s?.unit) out.unit = str(s.unit, 12);
  }
  return out.items.length ? out : null;
}

/** Valida page / gallery / timeline / diagram. Ritorna la grafica pulita o null. */
export function cleanRich(a, base) {
  const v = { ...base };
  if (a.subtitle) v.subtitle = str(a.subtitle, 120);
  if (a.kind === 'page') {
    v.image = httpsUrl(a.image);
    v.url = httpsUrl(a.url, 400);
    if (a.text) v.text = str(a.text, 800);
    v.facts = (Array.isArray(a.facts) ? a.facts : []).slice(0, 12).map(f => ({ label: str(f?.label, 30), value: str(f?.value, 90) })).filter(f => f.label && f.value);
    v.sections = (Array.isArray(a.sections) ? a.sections : []).slice(0, 6).map(cleanSection).filter(Boolean);
    if (!v.title || (!v.text && !v.facts.length && !v.sections.length)) return null;
  } else if (a.kind === 'gallery' || a.kind === 'timeline') {
    v.items = cleanCards(a.items, a.kind === 'gallery' ? 30 : 20);
    if (a.kind === 'gallery') v.items = v.items.filter(i => i.image);
    if (!v.items.length) return null;
  } else if (a.kind === 'diagram') {
    v.shape = /^(robot|pc|auto|corpo|generico)$/.test(String(a.shape || '')) ? a.shape : 'generico';
    const parts = (Array.isArray(a.parts) ? a.parts : []).slice(0, 14).map((p, k) => ({
      id: str(p?.id || p?.label || `p${k}`, 24), label: str(p?.label || p?.id, 30),
      x: Math.min(95, Math.max(5, Number.isFinite(Number(p?.x)) ? Number(p.x) : 20 + (k % 3) * 30)),
      y: Math.min(95, Math.max(5, Number.isFinite(Number(p?.y)) ? Number(p.y) : 15 + Math.floor(k / 3) * 22)),
      status: STATUS.has(String(p?.status)) ? String(p.status) : 'info', note: str(p?.note, 140),
    })).filter(p => p.label);
    if (parts.length < 2) return null;
    const ids = new Set(parts.map(p => p.id));
    v.parts = parts;
    v.links = (Array.isArray(a.links) ? a.links : []).slice(0, 24).map(l => [str(l?.[0], 24), str(l?.[1], 24)]).filter(([x, y]) => ids.has(x) && ids.has(y) && x !== y);
  } else return null;
  const sources = (Array.isArray(a.sources) ? a.sources : []).slice(0, 6).map(s => ({ title: str(s?.title, 80), url: httpsUrl(s?.url, 400) })).filter(s => s.url);
  if (sources.length) v.sources = sources;
  return v;
}
