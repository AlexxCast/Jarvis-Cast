// Riflessi di Kestra: capisce da sola, senza modelli e senza crediti, le cose da segnare mentre il Capo parla.
//   "domani alle 10 ho il dentista"        → impegno in calendario + promemoria un'ora prima
//   "mi manca il latte in frigo"            → lista della spesa
//   "ho comprato il latte"                  → tolto dalla lista
//   "prendi nota che la chiave è nel cassetto" → nota
//   "cosa devo comprare?" / "sono al Billa" → legge la lista
// Gira prima dei modelli: se la frase è solo questo risponde subito (zero token), altrimenti dice al modello
// cosa ha già fatto, così non lo rifà. Le frasi in inglese di una lezione non passano di qui.

import * as spesa from './spesa.js';
import * as calendario from './calendario.js';
import * as memory from './memory.js';
import { localParts } from './clock.js';

const DAY = 86_400_000;
// \b di JavaScript non vede le lettere accentate ("è", "giovedì", "c'è"): questo confine sì.
const WB = '(?:(?<![\\p{L}\\p{N}_])(?=[\\p{L}\\p{N}_])|(?<=[\\p{L}\\p{N}_])(?![\\p{L}\\p{N}_]))';
const U = (re) => new RegExp(re.source.replace(/\\b/g, WB), re.flags.includes('u') ? re.flags : re.flags + 'u');

// ---------------------------------------------------------------- spesa

// Cose che si comprano: serve per "mi manca X" (che può anche voler dire "mi manca mia madre").
const GROCERY = `latte pane uova uovo burro yogurt yogurth skyr kefir formaggio formaggi mozzarella mozzarelle parmigiano grana ricotta stracchino
 prosciutto salame bresaola speck mortadella wurstel pasta riso farina zucchero sale olio aceto caffe cialde capsule te the tisana acqua birra birre vino
 succo succhi frutta mela mele banana banane arancia arance limone limoni pera pere fragole uva kiwi ananas avocado verdura insalata lattuga rucola
 pomodoro pomodori pomodorini patata patate cipolla cipolle aglio carota carote zucchina zucchine melanzana melanzane peperone peperoni spinaci broccoli
 cavolfiore funghi sedano basilico prezzemolo carne pollo petto manzo macinato maiale tacchino hamburger pesce tonno salmone merluzzo gamberi
 biscotti cereali fette biscottate marmellata nutella miele cioccolato cioccolata gelato pizza piadina piadine tortillas wrap ceci fagioli lenticchie
 piselli mais passata sugo pesto maionese ketchup senape panna albumi avena fiocchi proteine whey crackers grissini taralli noci mandorle arachidi
 nocciole pistacchi hummus tofu lievito cacao surgelati spinaci bastoncini sottilette philadelphia mascarpone gnocchi tortellini ravioli lasagne
 carta igienica scottex tovaglioli detersivo sapone shampoo bagnoschiuma dentifricio spazzolino sacchetti spugne pile batterie lampadina deodorante
 assorbenti pannolini croccantini crocchette lettiera cibo gatto cane coca cola aranciata energy drink gatorade`.split(/\s+/).filter(Boolean);
const stemW = (w) => w.length > 3 ? w.replace(/[aeio]$/, '') : w;
const GROCERY_STEMS = new Set(GROCERY.map(stemW));
const plain = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const isGrocery = (item) => plain(item).split(/[^a-z]+/).some(w => w && GROCERY_STEMS.has(stemW(w)));

const FOOD_PLACE = U(/\b(frigo\w*|dispensa|freezer|congelatore|in casa|a casa|spesa|supermercat\w*|da comprare|scaffale|bagno)\b/i);
const ARTICLES = U(/^(?:(?:il|lo|la|l'|l’|i|gli|le|del|dello|della|dell'|dell’|dei|degli|delle|un|uno|una|un'|un’|un po'? di|un po’ di|qualche|ancora|anche|pure|più|piu|nemmeno|neanche|altro|altra|altri|altre|nuovo|nuova|nuovi|nuove|mezzo|mezza|tutto|tutta|tutti|tutte|ormai|già|gia)\s+)+/i);
const TAIL = U(/\s+(?:in frigo\w*|nel frigo\w*|dal frigo\w*|in dispensa|nella dispensa|in casa|a casa|nel freezer|in freezer|per (?:stasera|domani|oggi|la cena|il pranzo|la colazione|cena|pranzo|colazione|la settimana)|al supermercato|al super|alla coop|da comprare|da prendere|nella lista(?: della spesa)?|alla lista(?: della spesa)?|in lista|di nuovo|ormai|purtroppo|eh|ok)\b.*$/i);
const CUT = U(/\s+(?:quindi|perch[eé]|cos[iì]|ma|però|pero|che|se|quando|mentre|dopo|prima|appena|e poi|tra l'altro|comunque|domani|stasera|oggi)\s+.*$/i);

/** "il latte, due uova e un po' di pane in frigo" → ["latte", "2 uova", "pane"] */
export function splitItems(raw, { explicit = false } = {}) {
  let s = String(raw || '').replace(/[.!?;].*$/, '').replace(TAIL, '').replace(CUT, '');
  const parts = s.split(/\s*,\s*|\s+(?:e|ed|poi|oppure|o|anche|più)\s+/i);
  const out = [];
  for (let p of parts) {
    p = p.replace(TAIL, '').replace(ARTICLES, '').replace(/^(?:di|da)\s+/i, '').replace(/\s+/g, ' ').trim()
      .replace(/^(un|uno|una)$/i, '').replace(/^(due|tre|quattro|cinque|sei)\s+/i, (m, n) => ({ due: 2, tre: 3, quattro: 4, cinque: 5, sei: 6 }[n.toLowerCase()] + ' '));
    if (!p || p.length < 2) continue;
    if (p.split(' ').length > (explicit ? 5 : 4)) continue;
    if (/^(niente|nulla|tutto|qualcosa|cosa|roba|tempo|soldi|voglia|forza|poco|tanto|molto|lei|lui|te|tu|voi|loro|casa|frigo|dispensa)$/i.test(p)) continue;
    out.push(p);
  }
  return out;
}

const SHOP_ADD_PATTERNS = [
  // esplicito: accetta qualunque cosa
  { re: U(/\b(?:aggiungi|metti|segna|scrivi|inserisci)\s+(?:anche\s+)?(.+?)\s+(?:alla|nella|sulla|in)\s+lista(?:\s+della\s+spesa)?\b/i), explicit: true },
  { re: U(/\b(?:alla|nella|sulla)\s+lista(?:\s+della\s+spesa)?\s+(?:aggiungi|metti|segna|scrivi)\s+(?:anche\s+)?(.+)/i), explicit: true },
  { re: U(/\blista\s+della\s+spesa\s*:\s*(.+)/i), explicit: true },
  { re: U(/\b(?:devo|dobbiamo|bisogna|devi|dovrei|dovr[oò]|dovremmo|ricordati\s+di|ricordami\s+di|tocca)\s+(?:ricomprare|comprare|prendere\s+(?=.*\b(?:supermercat|spesa|super)\b))\s+(?:anche\s+)?(.+)/i), explicit: true },
  { re: U(/\b(?:da\s+comprare|da\s+ricomprare)\s*:?\s+(.+)/i), explicit: true },
  // "manca/finito": solo cose da spesa, o con il frigo/la dispensa nella frase
  { re: U(/\b(?:mi|ci)\s+mancan?o?\s+(?:ancora\s+|pure\s+|anche\s+)?(.+)/i) },
  { re: U(/^\W*(?:e\s+)?mancan?o?\s+(?:ancora\s+|pure\s+|anche\s+)?(.+)/i) },
  { re: U(/\b(?:[èe]|sono)\s+(?:quasi\s+|appena\s+|gi[aà]\s+)?finit[oaie]\s+(.+)/i) },
  { re: U(/\b(?:ho|abbiamo)\s+(?:quasi\s+)?finito\s+(?!di\b)(.+)/i) },
  { re: U(/\bnon\s+(?:c'?\s?[èe]|ci\s+sono|abbiamo|ho)\s+pi[uù]\s+(.+)/i) },
  { re: U(/\b(?:siamo|sono)\s+(?:rimast[oaie]\s+)?senza\s+(.+)/i) },
  { re: U(/\bsta(?:nno)?\s+(?:per\s+)?finendo\s+(.+)/i) },
  { re: U(/^\W*(?:(?:il|lo|la|l'|i|gli|le)\s+)?(.+?)\s+(?:[èe]|sono)\s+(?:quasi\s+)?finit[oaie]\b/i) },
  { re: U(/^\W*(?:(?:il|lo|la|l'|i|gli|le)\s+)?(.+?)\s+(?:sta|stanno)\s+(?:per\s+)?finendo\b/i) },
];
const SHOP_DONE = [
  U(/\b(?:ho|abbiamo)\s+(?:gi[aà]\s+|appena\s+)?(?:comprato|ricomprato|preso)\s+(.+)/i),
  U(/\b(?:togli|cancella|elimina|leva)\s+(.+?)\s+dalla\s+lista\b/i),
  U(/^\W*(?:(?:il|lo|la|l'|i|gli|le)\s+)?(.+?)\s+l['’]?\s*(?:ho|abbiamo)\s+(?:gi[aà]\s+)?(?:comprat|pres)[oaie]\b/i),
];
const SHOP_ALL_DONE = U(/\b(?:ho|abbiamo)\s+(?:gi[aà]\s+|appena\s+)?fatto\s+(?:la|tutta\s+la)\s+spesa\b|\b(?:ho|abbiamo)\s+(?:preso|comprato)\s+tutto\b|\bsvuota\s+la\s+lista\b/i);
const SHOP_SHOW = U(/\b(?:cosa|che\s+cosa|che)\s+(?:devo|dobbiamo|c['’]?\s?[èe]\s+da|mi\s+serve|serve)\s+(?:comprare|prendere)\b|\b(?:leggimi|dimmi|mostrami|fammi\s+vedere|com['’]?\s?[èe]|cosa\s+c['’]?\s?[èe]\s+nella)\s+(?:la\s+)?lista(?:\s+della\s+spesa)?\b|^\W*(?:la\s+)?lista\s+della\s+spesa\W*$|\bcosa\s+(?:mi|ci)\s+manca\b[^.]*\?|\b(?:sono|siamo)\s+(?:al|alla|allo|all['’]|da|dal|dalla|in|nel)\s*(?:super\b|supermercat\w*|market|billa|spar|eurospar|interspar|hofer|lidl|penny|aldi|conad|coop|esselunga|carrefour|despar|eurospin|mpreis|merkur)/i);

// ---------------------------------------------------------------- impegni

const GIORNI = { domenica: 0, lunedi: 1, martedi: 2, mercoledi: 3, giovedi: 4, venerdi: 5, sabato: 6 };
const MESI = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
const NUM = { una: 1, uno: 1, due: 2, tre: 3, quattro: 4, cinque: 5, sei: 6, sette: 7, otto: 8, nove: 9, dieci: 10, undici: 11, dodici: 12, tredici: 13, quattordici: 14, quindici: 15, sedici: 16, diciassette: 17, diciotto: 18, diciannove: 19, venti: 20, ventuno: 21, ventidue: 22, ventitre: 23, mezzogiorno: 12, mezzanotte: 0 };
const EVENT_NOUN = U(/\b(appuntament\w*|dentista|dottor\w*|medic[oa]|visita|esame|esami|appello|lezion\w*|riunion\w*|meeting|call|videochiamata|colloqui\w*|cena|pranzo|aperitivo|colazione\s+con|festa|compleanno|matrimonio|battesimo|partita|allenament\w*|palestra|volo|treno|aereo|viaggio|partenza|consegna|scadenza|udienza|turno|ricevimento|seminario|conferenza|concerto|cinema|teatro|laurea|discussione|tesi|parrucchier\w*|barbiere|meccanico|tagliando|revisione|gommista|veterinario|analisi|prelievo|banca|commercialista|avvocato|notaio|corso|workshop|interrogazione|verifica|ritiro|fisioterap\w*|massaggio|oculista|ortodontista|psicolog\w*|lavoro|ufficio|universit[aà]|esercitazion\w*|laboratorio|presentazione|evento|spettacolo|mostra|gara|torneo|trasloco|appuntamento)\b/i);
const COMMIT_VERB = U(/\b(ho|abbiamo|avr[oò]|avremo|c['’]?\s?[èe]|ci\s+sar[aà]|devo|dovr[oò]|dobbiamo|vado|andr[oò]|andiamo|incontro|vedo|vediamo|mi\s+vedo|ci\s+vediamo|parto|partiamo|inizia|comincia|inizio|comincio|faccio|far[oò]|facciamo|arriva|arrivano|viene|vengono|porto|porter[oò]|discuto|consegno|gioco|sono\s+(?:dal|dalla|da|al|alla|in))\b/i);
const NOT_EVENT = U(/\?|\b(?:a\s+che\s+ora|che\s+ora|quando|come\s+mai|dove|cosa\s+(?:ho|devo|c['’]?\s?[èe]))\b|^\W*(?:cosa|che|quando|a\s+che\s+ora|ho\s+qualcosa|c['’]?\s?[èe]\s+qualcosa|com['’]?\s?[èe]|dove|chi|quanto|quanti)\b|\bnon\s+(?:ho|c['’]?\s?[èe]|devo|abbiamo|vado)\b|\bse\s+(?:domani|stasera|oggi|luned|marted|mercoled|gioved|venerd|sabato|domenica)|\b(?:ieri|l['’]altro\s+ieri|ho\s+avuto|sono\s+stat[oa]|[èe]\s+andat[oa]|era|c['’]?\s?era|abbiamo\s+avuto)\b|\b(?:ricordami|promemoria|avvisami|sveglia|timer|ricordamelo)\b/i);

const addDays = (date, n) => new Date(Date.parse(date + 'T12:00:00Z') + n * DAY).toISOString().slice(0, 10);
const pad = (n) => String(n).padStart(2, '0');

/** Quando: {date, time, hint, re} oppure null. Le date sono nel fuso del Capo. */
export function whenOf(text, ms, tz) {
  const t = plain(text);
  const { date: today } = localParts(ms, tz);
  const wd = new Date(today + 'T12:00:00Z').getUTCDay();
  let date = null, hint = '';
  let m;
  if (/\bdopodomani\b/.test(t)) date = addDays(today, 2);
  else if (/\bdomani\b/.test(t)) {
    date = addDays(today, 1);
    if (/\bdomani\s+(?:mattina|mattino)\b/.test(t)) hint = '07:30';
    else if (/\bdomani\s+(?:sera)\b/.test(t)) hint = '17:00';
    else if (/\bdomani\s+pomeriggio\b/.test(t)) hint = '12:30';
  }
  else if (/\bstasera\b|\bquesta\s+sera\b/.test(t)) { date = today; hint = '17:00'; }
  else if (/\bstamattina\b/.test(t)) { date = today; hint = '07:30'; }
  else if (/\boggi\s+pomeriggio\b|\bquesto\s+pomeriggio\b/.test(t)) { date = today; hint = '12:30'; }
  else if ((m = /\b(?:tra|fra)\s+(\d{1,2}|una|uno|due|tre|quattro|cinque|sei|sette|dieci|quindici)\s+(giorn[oi]|settiman[ae])\b/.exec(t))) {
    const n = Number(m[1]) || NUM[m[1]] || 1;
    date = addDays(today, /settiman/.test(m[2]) ? n * 7 : n);
  }
  else if ((m = /\b(\d{1,2})\s+(gennaio|febbraio|marzo|aprile|maggio|giugno|luglio|agosto|settembre|ottobre|novembre|dicembre)(?:\s+(\d{4}))?\b/.exec(t))) {
    const y = m[3] ? Number(m[3]) : Number(today.slice(0, 4));
    date = `${y}-${pad(MESI.indexOf(m[2]) + 1)}-${pad(Number(m[1]))}`;
    if (!m[3] && date < today) date = `${y + 1}${date.slice(4)}`;
  }
  else if ((m = /\b(\d{1,2})[/.](\d{1,2})(?:[/.](\d{2,4}))?\b/.exec(t)) && !/\balle\s+\d{1,2}[.]\d{2}\b/.test(t.slice(Math.max(0, m.index - 5), m.index + m[0].length))) {
    const d = Number(m[1]), mo = Number(m[2]);
    if (d >= 1 && d <= 31 && mo >= 1 && mo <= 12) {
      let y = m[3] ? Number(m[3].length === 2 ? '20' + m[3] : m[3]) : Number(today.slice(0, 4));
      date = `${y}-${pad(mo)}-${pad(d)}`;
      if (!m[3] && date < today) date = `${y + 1}${date.slice(4)}`;
    }
  }
  else if ((m = /\b(?:il\s+)?(?:prossim[oa]\s+)?(lunedi|martedi|mercoledi|giovedi|venerdi|sabato|domenica)(?:\s+prossim[oa])?\b/.exec(t))) {
    let n = (GIORNI[m[1]] - wd + 7) % 7;
    if (n === 0) n = 7;
    date = addDays(today, n);
    if (new RegExp(`\\b${m[1]}\\s+sera\\b`).test(t)) hint = '17:00';
    else if (new RegExp(`\\b${m[1]}\\s+mattina\\b`).test(t)) hint = '07:30';
  }
  else if ((m = /\b(?:il|l['’])\s*(\d{1,2})\b(?!\s*(?:kg|chili|euro|%|minut|or[ae]\b))/.exec(t)) && /\b(?:ho|c['’]?\s?[èe]|devo|abbiamo)\b/.test(t)) {
    const d = Number(m[1]);
    if (d >= 1 && d <= 31) {
      let [y, mo] = today.split('-').map(Number);
      if (d < Number(today.slice(8))) { mo += 1; if (mo > 12) { mo = 1; y += 1; } }
      date = `${y}-${pad(mo)}-${pad(d)}`;
    }
  }
  if (!date) return null;
  return { date, time: timeOf(t), hint };
}

/** "alle 10", "alle 15:30", "alle dieci e mezza", "verso le 3 del pomeriggio" → "HH:mm" o "". */
export function timeOf(text) {
  const t = plain(text);
  const m = /\b(?:alle|verso\s+le|per\s+le|dalle|ore|alle\s+ore|verso\s+l['’]|all['’])\s*(\d{1,2}|una|due|tre|quattro|cinque|sei|sette|otto|nove|dieci|undici|dodici|tredici|quattordici|quindici|sedici|diciassette|diciotto|diciannove|venti|ventuno|ventidue|ventitre)(?:[:.,](\d{2})|\s+e\s+(mezz[ao]|un\s+quarto|quarto|trenta|quindici|dieci|venti|\d{1,2}))?(?:\s+(?:del|di)\s+(mattina|mattino|pomeriggio|sera|notte))?/.exec(t)
    || /\b(mezzogiorno|mezzanotte)\b/.exec(t);
  if (!m) return '';
  let h = /^\d+$/.test(m[1]) ? Number(m[1]) : NUM[m[1]];
  if (h == null || h > 23) return '';
  let min = 0;
  if (m[2]) min = Number(m[2]);
  else if (m[3]) min = /mezz|trenta/.test(m[3]) ? 30 : /quarto|quindici/.test(m[3]) ? 15 : /dieci/.test(m[3]) ? 10 : /venti/.test(m[3]) ? 20 : Number(m[3]) || 0;
  const part = m[4] || (/\b(?:di\s+)?(?:pomeriggio|sera|stasera)\b/.test(t) ? 'pomeriggio' : '');
  // "alle 3" detto di un appuntamento è quasi sempre il pomeriggio; "alle 7" resta ambiguo (treno o cena):
  // diventa sera solo con una cena, una festa, un concerto…
  const evening = /\b(cena|aperitivo|festa|concerto|cinema|teatro|spettacolo|partita|birra|serata)\b/.test(t);
  if (h >= 1 && h <= (evening ? 11 : 6) && part !== 'mattina' && part !== 'mattino' && part !== 'notte') h += 12;
  else if (h >= 8 && h <= 11 && (part === 'sera' || (part === 'pomeriggio' && h <= 7))) h += 12;
  if (min > 59) return '';
  return `${pad(h)}:${pad(min)}`;
}

const FILLER = U(/^\W*(?:allora|ah|senti|comunque|guarda|ascolta|poi|e|ma|ok|okay|ricordati\s+che|segnati\s+che|segna\s+che|tieni\s+presente\s+che|sappi\s+che|volevo\s+dirti\s+che|ti\s+dico\s+che)\b[\s,]*/i);

/** Il titolo dell'impegno: la frase senza "domani alle 10 ho il". */
export function eventTitle(clause) {
  let s = String(clause || '').replace(U(/^\W*(?:ehi\s+|ciao\s+|ok\s+)?(?:kestra|chestra|jarvis)\W+/i), '');
  for (let i = 0; i < 4; i++) s = s.replace(FILLER, '');
  s = s
    .replace(U(/\b(?:dopodomani|domani(?:\s+(?:mattina|mattino|pomeriggio|sera))?|stasera|stamattina|oggi(?:\s+pomeriggio)?|questa\s+sera|questo\s+pomeriggio)\b/gi), ' ')
    .replace(U(/\b(?:il\s+|la\s+)?(?:prossim[oa]\s+)?(?:luned[iì]|marted[iì]|mercoled[iì]|gioved[iì]|venerd[iì]|sabato|domenica)(?:\s+(?:prossim[oa]|mattina|sera|pomeriggio))?\b/gi), ' ')
    .replace(U(/\b(?:tra|fra)\s+\S+\s+(?:giorn[oi]|settiman[ae])\b/gi), ' ')
    .replace(U(/\b(?:il\s+|l['’]\s*)?\d{1,2}(?:\s+(?:gennaio|febbraio|marzo|aprile|maggio|giugno|luglio|agosto|settembre|ottobre|novembre|dicembre)(?:\s+\d{4})?|[/.]\d{1,2}(?:[/.]\d{2,4})?)\b/gi), ' ')
    .replace(U(/\b(?:alle|verso\s+le|per\s+le|dalle|alle\s+ore|ore|all['’])\s*(?:\d{1,2}(?:[:.,]\d{2})?|una|due|tre|quattro|cinque|sei|sette|otto|nove|dieci|undici|dodici|tredici|quattordici|quindici|sedici|diciassette|diciotto|diciannove|venti|ventuno|ventidue|ventitr[eé])(?:\s+e\s+(?:mezz[ao]|un\s+quarto|quarto|trenta|quindici|dieci|venti|\d{1,2}))?(?:\s+(?:del|di)\s+(?:mattina|mattino|pomeriggio|sera|notte))?/gi), ' ')
    .replace(U(/\b(?:a\s+)?(?:mezzogiorno|mezzanotte)\b/gi), ' ')
    .replace(U(/\s+/g), ' ').trim();
  s = s.replace(U(/^(?:io\s+)?(?:ho|abbiamo|avr[oò]|avremo|c['’]?\s?[èe]|ci\s+sar[aà]|devo|dovr[oò]|dobbiamo|ci\s+vediamo|mi\s+vedo)\s+/i), '')
    .replace(U(/^(?:(?:un|uno|una|il|lo|la|i|gli|le)\s+|(?:un|l)['’]\s*)/i), '')
    .replace(U(/\s*(?:,\s*|\s+)(?:e\s+)?(?:poi|ma|per[oò]|dimmi|cerca|apri|metti|e\s+anche)\b.*$/i), '')
    .replace(U(/[\s,.!;:]+$/), '').replace(U(/^[\s,]+/), '').trim();
  s = s.replace(U(/\s+(?:quindi|perci[oò]|ricordamelo|segnalo|segnatelo|ok)$/i), '').trim();
  if (s.length < 3) return '';
  return (s[0].toUpperCase() + s.slice(1)).slice(0, 80);
}

const MEET_RE = U(/\b(?:vedo|incontro|ci\s+vediamo\s+con|mi\s+vedo\s+con|esco\s+con|(?:parto|partiamo|vado|andiamo|volo|torno|torniamo)\s+(?:per|a|in)\s+)\s*[A-ZÀ-Ý]/);
const CLAUSE_SPLIT = U(/\s*[,;:]\s*|\s+(?:ma|però|pero|poi|perché|perche|quindi)\s+|\s+e\s+(?!mezz|un\s+quarto|quarto|\d)/i);
// Un pezzo di frase che dice solo quando ("domani alle tre"): fa parte dell'impegno.
const WHEN_ONLY = U(/^(?:senti|allora|ok|ah|comunque|guarda|kestra)?\s*(?:dopodomani|domani|stasera|stamattina|oggi|luned[iì]|marted[iì]|mercoled[iì]|gioved[iì]|venerd[iì]|sabato|domenica|il\s+\d{1,2}[^,]*)?\s*(?:mattina|pomeriggio|sera)?\s*(?:alle|verso\s+le|per\s+le)?\s*[\w:.]*$/i);
const REQUEST_RE = U(/\?|\b(?:dimmi|dammi|cerca|cercami|apri|aprimi|metti|mettimi|chiama|mostra|mostrami|fammi|puoi|potresti|riesci|come|perch[eé]|spiegami|consigli\w*|aiutami|prepara\w*|organizz\w*|che\s+ne\s+pensi|calcola|quant\w*|quale|quali)\b/i);
const NOTE_RE = U(/^\W*(?:(?:ehi\s+|ok\s+)?(?:kestra|chestra|jarvis)\W+)?(?:prendi\s+nota|fatti\s+una\s+nota|scrivi\s+una\s+nota|crea\s+una\s+nota|aggiungi\s+una\s+nota|nota)\b\s*(?:che|di|:|,)?\s*(.{4,})$/i);

/**
 * Cosa c'è da fare in questa frase. Ritorna { shopAdd:[], shopDone:[], shopAll, showList, events:[], notes:[], consumed }.
 * consumed: la frase non chiede altro (si può rispondere senza modello).
 */
export function scan(text, ms, tz) {
  const out = { shopAdd: [], shopDone: [], shopAll: false, showList: false, events: [], notes: [], consumed: false, partial: false };
  const raw = String(text || '').trim();
  if (!raw || raw.length > 600) return out;
  const sentences = raw.split(/(?<=[.!?;])\s+|\s*\n+\s*/).filter(s => s.trim());
  let handled = 0;
  for (const s of sentences) {
    let hit = false;
    if (SHOP_SHOW.test(s)) { out.showList = true; hit = true; }
    if (SHOP_ALL_DONE.test(s)) { out.shopAll = true; hit = true; }
    else {
      for (const re of SHOP_DONE) {
        const m = re.exec(s);
        if (m) { const items = splitItems(m[1], { explicit: true }); if (items.length) { out.shopDone.push(...items); hit = true; } break; }
      }
    }
    if (!hit || out.showList) {
      for (const p of SHOP_ADD_PATTERNS) {
        const m = p.re.exec(s);
        if (!m) continue;
        const items = splitItems(m[1], { explicit: p.explicit });
        const ok = p.explicit ? items : (FOOD_PLACE.test(s) ? items.filter(i => !/^(te|voi|lui|lei|tempo|tu)$/i.test(i)) : items.filter(isGrocery));
        if (ok.length) { out.shopAdd.push(...ok); hit = true; break; }
      }
    }
    const note = NOTE_RE.exec(s);
    const when = !hit && !NOT_EVENT.test(s) ? whenOf(s, ms, tz) : null;
    if (when && (EVENT_NOUN.test(s) || MEET_RE.test(s)) && COMMIT_VERB.test(s)) {
      // "sono a pezzi, ho dormito 4 ore e domani ho l'interrogazione": l'impegno è solo l'ultimo pezzo,
      // il resto è per il modello (che risponde con i riflessi già fatti).
      const clauses = s.split(CLAUSE_SPLIT).filter(c => c.trim().split(/\s+/).length > 1 || EVENT_NOUN.test(c));
      const evClause = clauses.find(c => (EVENT_NOUN.test(c) || MEET_RE.test(c)) && COMMIT_VERB.test(c)) || clauses.find(c => EVENT_NOUN.test(c) || MEET_RE.test(c)) || s;
      const title = eventTitle(evClause);
      if (title) {
        out.events.push({ title, ...when });
        hit = true;
        if (clauses.some(c => c !== evClause && !WHEN_ONLY.test(c.trim()))) out.partial = true;
      }
    } else if (note && !hit && !note[1].includes('?')) {
      out.notes.push(note[1].replace(/[\s.]+$/, '').slice(0, 400));
      hit = true;
    }
    if (hit) handled++;
  }
  // Se nella frase c'è anche una richiesta ("…poi dimmi che tempo fa") risponde il modello, coi riflessi già fatti.
  out.consumed = handled === sentences.length && handled > 0 && raw.split(/\s+/).length <= 30 && !out.partial && !(out.showList ? false : REQUEST_RE.test(raw));
  return out;
}

export const any = (r) => !!(r.shopAdd.length || r.shopDone.length || r.shopAll || r.showList || r.events.length || r.notes.length);

/**
 * Esegue quello che scan ha trovato. Ritorna { lines: frasi per il Capo, applied: tipi di azione, events, prompt }.
 * prompt va al modello: gli dice cosa è già fatto, così non lo rifà e non dice di non averlo fatto.
 */
export function apply(db, r, { ms, tz, nowIso }) {
  const lines = [], applied = [], facts = [], events = [];
  if (r.shopAll) {
    const gone = spesa.remove(db, ['tutto']);
    if (gone.length) { lines.push(`Ho svuotato la lista della spesa (c'erano ${spesa.say(gone)}).`); applied.push('shopping_done'); facts.push(`lista della spesa svuotata (${gone.join(', ')})`); }
  } else if (r.shopDone.length) {
    const gone = spesa.remove(db, r.shopDone);
    if (gone.length) {
      const left = spesa.list(db).map(x => x.name);
      lines.push(`Tolto dalla lista: ${spesa.say(gone)}.${left.length ? ` Restano ${spesa.say(left)}.` : ' La lista è vuota.'}`);
      applied.push('shopping_done'); facts.push(`tolto dalla lista della spesa: ${gone.join(', ')}`);
    }
  }
  if (r.shopAdd.length) {
    const added = spesa.add(db, r.shopAdd, nowIso, 'riflesso');
    const already = r.shopAdd.filter(x => !added.includes(x));
    if (added.length) {
      const shops = spesa.shopPlaces(db).length;
      lines.push(`Segnato nella lista della spesa: ${spesa.say(added)}.${shops ? ' Te la tiro fuori quando passi vicino a un supermercato.' : ''}`);
      applied.push('shopping_add'); facts.push(`aggiunto alla lista della spesa: ${added.join(', ')}`);
    } else if (already.length) { lines.push(`${spesa.say(already)} ${already.length > 1 ? 'sono' : 'è'} già nella lista.`); applied.push('shopping_add'); facts.push(`${already.join(', ')} già nella lista della spesa`); }
  }
  if (r.showList) {
    const l = spesa.list(db).map(x => x.name);
    lines.push(l.length ? `Nella lista della spesa hai ${spesa.say(l)}.` : 'La lista della spesa è vuota, Capo.');
    facts.push(spesa.context(db));
  }
  for (const e of r.events) {
    const ev = calendario.add(db, { title: e.title, date: e.date, time: e.time, hint: e.hint, source: 'riflesso' }, ms, tz);
    if (!ev) continue;
    if (ev.dup) { lines.push(`${ev.dup.title} ${calendario.whenLabel(ev.dup, ms, tz)} ce l'ho già in calendario.`); applied.push('calendar_add'); facts.push(`già in calendario: ${ev.dup.title} ${ev.dup.date}`); continue; }
    events.push(ev);
    const rem = ev.reminder ? (ev.time ? ' Ti avviso un\'ora prima.' : ' Te lo ricordo la mattina.') : '';
    lines.push(`Segnato in calendario: ${ev.title}, ${calendario.whenLabel(ev, ms, tz)}.${rem}`);
    applied.push('calendar_add');
    facts.push(`impegno in calendario: "${ev.title}" ${ev.date}${ev.time ? ' ' + ev.time : ''}${ev.reminder ? ' con promemoria già creato' : ''}`);
  }
  for (const n of r.notes) {
    if (memory.remember(db, { module: 'note', text: n, description: 'note prese al volo dal Capo' }, nowIso)) {
      lines.push('Annotato.'); applied.push('note_add'); facts.push(`nota salvata: "${n}"`);
    }
  }
  const prompt = facts.length
    ? `RIFLESSI GIÀ FATTI DA KESTRA PER QUESTO MESSAGGIO (veri, già salvati): ${facts.join('; ')}. NON rimetterli nelle actions (niente add_reminder, shopping_add o calendar_add doppi); nella reply confermali in mezza frase e poi rispondi al resto.`
    : '';
  return { lines, applied, events, prompt };
}

/** Elenco di voci da un'azione del modello ({items:[..]} o {item:"..."} o {name:"..."}). */
export function itemsOf(a) {
  const raw = Array.isArray(a?.items) ? a.items : [a?.item ?? a?.name ?? a?.text].filter(Boolean);
  return raw.map(x => String(x?.name ?? x).trim()).filter(x => x && x.length <= 60 && !/\[object \w+\]/i.test(x)).slice(0, 20);
}

/** Un add_reminder del modello è lo stesso impegno che i riflessi hanno già messo in calendario? */
export function sameAsEvent(ev, a, tz) {
  const due = String(a?.due || '');
  if (!due.startsWith(ev.date)) return false;
  const A = new Set(plain(a?.text).split(/[^a-z0-9]+/).filter(w => w.length > 3));
  const B = plain(ev.title).split(/[^a-z0-9]+/).filter(w => w.length > 3);
  return B.some(w => A.has(w) || [...A].some(x => x.startsWith(w.slice(0, 5)) || w.startsWith(x.slice(0, 5))));
}
