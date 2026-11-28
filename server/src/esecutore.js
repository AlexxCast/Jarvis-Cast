// Esecutore affidabile (Alessio, 28/11/2026): "se non lo fa non me lo deve dire, lo deve fare".
//
// Prima Kestra, quando un'azione non partiva, chiedeva scusa ("non l'ho fatto, me lo ridici?") e il Capo
// doveva ripetere tre, quattro volte. Peggio: alcune volte diceva "aggiunto" senza aver salvato niente
// (modello locale, chat del 27/11 sera: manzo mai segnato, calorie rimaste sbagliate per tutta la sera).
//
// Il giro adesso, per QUALSIASI richiesta di fare qualcosa (non solo i pasti):
//   1. intentOf: capisce, senza modelli, che il Capo vuole un'azione e di che tipo (diario, sport, spesa, agenda...).
//      "fallo", "perché non lo fai", "non l'hai segnato" riprendono la richiesta rimasta aperta.
//   2. La richiesta va a un modello cloud affidabile (mai il modello locale, mai il ponte del PC: rispondono
//      bene a parole ma non scrivono le azioni nel JSON).
//   3. fulfilled: dopo applyActions si controlla che sia successo davvero l'effetto giusto (il pasto è nel
//      diario, non nella lista della spesa).
//   4. Se no: si riprova da soli con altri modelli e un'istruzione precisa (EXEC_PROMPT), poi, per i pasti,
//      con il calcolo fatto da noi (mealFallback). Solo se manca davvero un dato si chiede quello, una volta.
//   5. La richiesta non riuscita resta aperta (kv intentoAperto): il "fallo" dopo la riprende senza ripetere.

import { kvGet, kvSet } from './db.js';
import { findFood, estimate } from './foods.js';
import * as spesa from './spesa.js';
import { itemsOf } from './riflessi.js';

const OPEN_KEY = 'intentoAperto';
const OPEN_TTL = 30 * 60_000;

const lead = (t) => String(t || '').replace(/^\W*(?:(?:ehi|ciao|ok|okay|allora|dai|e)\W+)*(?:kestra|chestra|jarvis)?\W*/i, '').trim();
const fold = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\bri\s+(calcol|fa|segn|aggiung|prov)/g, 'ri$1');

// Verbi all'imperativo che chiedono di cambiare qualcosa (dati, liste, agenda, impostazioni).
const DO_VERB = /^(?:per\s+favore\s+|puoi\s+|potresti\s+|mi\s+|me\s+lo\s+)?(aggiung\w*|segna\w*|registra\w*|inserisc\w*|inseri\w*|metti\w*|salva\w*|annota\w*|togli\w*|cancella\w*|elimina\w*|rimuovi\w*|modifica\w*|correggi\w*|cambia\w*|aggiorna\w*|sposta\w*|imposta\w*|crea\w*|programma\w*|ricordami|ricorda\w*|ricalcola\w*|rifa\w*|sistema\w*|fissa\w*|prenota\w*|metti\s+in\s+agenda)\b/;
const DONE_EAT = /\b(?:ho|abbiamo|mi\s+sono)\s+(?:appena\s+|anche\s+|gi[aà]\s+)?(?:mangiat\w*|bevut\w*|pres[oa]|fatto\s+(?:colazione|merenda|spuntino))\b/;
const GRAMS = /\b\d+(?:[.,]\d+)?\s*(?:g|gr|grammi|grammo|kg|ml|cl)\b|\b\d+(?:g|gr|ml)\b/;
const FOOD_PLACE = /\b(?:diario|cibo|pasti?|colazione|pranzo|cena|spuntino|merenda|mangiato|calorie\s+di\s+oggi)\b/;
const SHOP = /\b(?:spesa|lista\s+della\s+spesa|carrello|da\s+comprare|comprare|supermercato)\b/;
const SPORT = /\b(?:allenament\w*|palestra|corsa|camminata|bici|nuoto|serie|ripetizioni|esercizi\w*|squat|panca|stacch\w*|trazion\w*|piegament\w*|minuti\s+di)\b/;
const WEIGHT = /\b(?:peso|pesavo|peso\s+di\s+oggi|bilancia)\b.*\d|\bpeso\s+\d/;
const AGENDA = /\b(?:ricordami|promemoria|appuntament\w*|agenda|calendario|impegn\w*|sveglia|alle\s+\d)/;
const NOTE = /\b(?:nota|note|appunt\w*)\b/;
const MEMORY = /\b(?:ricordati\s+che|tieni\s+a\s+mente|d['’]ora\s+in\s+poi|memorizza)\b/;
// Dispositivi: hanno già le loro reti (telefono e PC, brain.js); qui servono per non trattarli come dati.
const DEVICE = /\b(?:apri\w*|chiama\w*|telefona\w*|manda\w*|invia\w*|scrivi\s+a|messaggio|whatsapp|pc|computer|telefono|schermo|clicca|premi|video|musica|youtube|prime|netflix|spotify|joytify)\b/;
// Richiesta di rifare quello che non è stato fatto.
export const REDO_RE = /^(?:s[iì]\s+)?(?:fallo|rifallo|fallo\s+davvero|fallo\s+ora|fai(?:lo)?|procedi|vai|dai\s+fallo|aggiungilo|aggiungila|segnalo|segnala|salvalo|salvala|registralo|registrala|mettilo|mettila|inseriscilo|inseriscila|e\s+allora|allora)\W*$|\bperch[eé]\s+non\s+(?:lo\s+|la\s+|li\s+)?(?:fai|hai\s+fatto|aggiungi|segni|salvi|registri)\b|\bnon\s+(?:lo\s+|la\s+)?(?:stai|hai)\s+(?:aggiungendo|facendo|salvando|segnando|registrando|aggiunt\w*|fatt\w*|salvat\w*|segnat\w*|registrat\w*)\b|\bnon\s+(?:l['’]\s*)?hai\s+(?:aggiunt\w*|fatt\w*|salvat\w*|segnat\w*|registrat\w*)\b|\bnon\s+(?:è|e['’])\s+(?:stat[oa]\s+)?(?:aggiunt\w*|salvat\w*|segnat\w*|registrat\w*)\b/;
// Correzione di destinazione ("no, al cibo di oggi", "nel diario, non nella spesa").
const PLACE_FIX = /^(?:no\W+)?(?:al|nel|nella|alla|sul|sulla|in)\s+(?:diario|cibo|pasti?|colazione|pranzo|cena|spuntino|spesa|lista|agenda|calendario)\b/;
const QUESTION = /\?\s*$|^(?:quant[aeio]|quale|quali|cosa|che\s+cosa|come|perch[eé]|posso|devo|mi\s+(?:dici|spieghi)|dimmi|sai)\b/;

function domainOf(t) {
  if (SHOP.test(t)) return 'spesa';
  if (MEMORY.test(t)) return 'memoria';
  if (AGENDA.test(t)) return 'agenda';
  if (WEIGHT.test(t)) return 'peso';
  if (SPORT.test(t) && !/\b(?:mangi|kcal\s+di|grammi\s+di|gr\s+di)\b/.test(t)) return 'sport';
  if (FOOD_PLACE.test(t) || DONE_EAT.test(t) || GRAMS.test(t)) return 'diario';
  // "aggiungi 150 di stracetti di manzo": un numero e un cibo che conosco, anche senza "g".
  if (/\b\d+\s+(?:di\s+)?\p{L}/u.test(t) && findFood(t)) return 'diario';
  if (NOTE.test(t)) return 'nota';
  return 'generico';
}

/**
 * La frase chiede di FARE qualcosa? → { domain, text, redo } oppure null.
 * text è la richiesta da eseguire: per "fallo" o "no, al cibo di oggi" è quella rimasta aperta (o l'ultima del Capo).
 */
export function intentOf(userText, { lastUser = '', open = null } = {}) {
  const raw = lead(userText);
  const t = fold(raw);
  if (!t) return null;
  if (REDO_RE.test(t) || PLACE_FIX.test(t)) {
    // "fallo" da solo vale solo con una richiesta rimasta aperta; le lamentele ("perché non lo fai",
    // "non l'hai segnato") e le correzioni di posto valgono anche per l'ultima frase del Capo.
    const bareYes = /^(?:s[iì]\s+)?(?:fallo|rifallo|fai(?:lo)?|procedi|vai|e\s+allora|allora)\W*$/.test(t);
    const base = open?.text || (bareYes ? '' : lastUser);
    if (!base) return null;
    const fixPlace = PLACE_FIX.exec(t);
    const domain = fixPlace ? domainOf(t) : (open?.domain || domainOf(fold(base)));
    if (DEVICE.test(fold(base)) && domain === 'generico') return null;
    return { domain, text: fixPlace ? `${base} (${raw})` : base, redo: true };
  }
  // Risposta al dato che Kestra aveva chiesto ("530 kcal per 100 g", "circa 200 grammi"): si riprende la richiesta.
  if (open?.domain === 'diario' && (PER100.test(t) || /^(?:circa\s+|sono\s+|erano\s+)?\d+(?:[.,]\d+)?\s*(?:g|gr|grammi|kcal|calorie)?\W*$/.test(t))) {
    return { domain: 'diario', text: `${open.text} (${raw})`, redo: true };
  }
  if (QUESTION.test(t) && !DO_VERB.test(t)) return null;
  // Il verbo di solito apre la frase; i verbi dei dati valgono anche a metà ("530 cal ogni 100, ricalcola…").
  const verb = DO_VERB.test(t) || /\b(?:ricalcol\w*|aggiungi(?:lo|la|li|mi)?|segna(?:lo|la|li|mi)?|registra(?:lo|la|li)?|inseriscilo|toglilo|cancellalo|correggilo)\b/.test(t);
  const ate = DONE_EAT.test(t);
  // "150gr di stracetti di manzo marinati": quantità + cibo detta da sola è un pasto da segnare.
  const bareFood = !verb && GRAMS.test(t) && t.split(/\s+/).length <= 10 && !QUESTION.test(t) && !/\b(?:quant|cosa|se\s+)/.test(t);
  if (!verb && !ate && !bareFood) return null;
  const domain = domainOf(t);
  // "Aggiungi al diario di oggi" senza dire cosa: è la cosa detta prima ("150gr di stracetti di manzo").
  const base = open?.text || lastUser;
  if (domain === 'diario' && verb && !GRAMS.test(t) && t.split(/\s+/).length <= 7 && base && GRAMS.test(fold(base))) {
    return { domain, text: `${lead(base)} (${raw})`, redo: true };
  }
  // "apri", "chiama", "manda" e i comandi del PC hanno le loro reti di sicurezza: non sono dati da salvare.
  if (domain === 'generico' && DEVICE.test(t)) return null;
  return { domain, text: raw, redo: false };
}

/** Le azioni che soddisfano davvero una richiesta di quel tipo. */
const NEEDS = {
  diario: ['add_meal', 'update_meal', 'delete_meal'],
  sport: ['add_activity', 'update_activity', 'delete_activity', 'set_steps', 'live_card'],
  peso: ['add_weight'],
  spesa: ['shopping_add', 'shopping_done'],
  agenda: ['add_reminder', 'calendar_add', 'calendar_delete', 'routine_add', 'routine_delete', 'done_reminder'],
  nota: ['note_add', 'remember'],
  memoria: ['remember', 'learn', 'project_instructions'],
};

/** È successo davvero quello che il Capo voleva? (letto dall'esito vero di applyActions, non dalla frase). */
export function fulfilled(intent, done) {
  if (!intent || !done) return true;
  const applied = done.applied || [];
  // Mail o evento preparati e in attesa del sì del Capo: è giusto così, non si riprova.
  if (applied.includes('account_queued')) return true;
  const need = NEEDS[intent.domain];
  if (need && applied.some(a => need.includes(a))) return true;
  // Agenda, note e richieste generiche si possono fare anche sul telefono (sveglia, app) o con un compito.
  if (need && ['diario', 'sport', 'peso', 'spesa'].includes(intent.domain)) return false;
  return applied.length > 0 || (done.device || []).length > 0 || (done.jobs || []).length > 0 || (done.code || []).length > 0;
}

/** Azioni finite nel posto sbagliato (pasto messo nella lista della spesa): vanno tolte prima di rifare. */
export function misplaced(intent, actions = []) {
  if (!intent || intent.domain !== 'diario') return [];
  return actions.filter(a => a && a.type === 'shopping_add');
}

const HINT = {
  diario: 'add_meal con date di oggi, meal (colazione/pranzo/cena/spuntino, deciso dall\'ora se non detto), description e items [{name, grams, kcal, protein, carbs, fat}] con valori realistici per quei grammi. Se il Capo ha detto le kcal per 100 g usa quelle. Per correggere un pasto già segnato usa update_meal con l\'id esatto dal contesto.',
  sport: 'add_activity con activity_type, description, duration_min e kcal_burned stimate (oppure update_activity con l\'id).',
  peso: 'add_weight con il peso in kg.',
  spesa: 'shopping_add (o shopping_done) con items: elenco dei nomi.',
  agenda: 'add_reminder (text, due ISO con data e ora) oppure calendar_add (title, date, time).',
  nota: 'note_add con text.',
  memoria: 'remember con module e text (o learn con rule).',
  generico: 'l\'azione del tuo elenco che fa esattamente questa cosa.',
};

/** Istruzione per il nuovo tentativo: dice cosa fare, non chiede scuse. */
export const EXEC_PROMPT = (intent, attempt, failed = []) => `ESECUZIONE OBBLIGATORIA (tentativo ${attempt + 1}). Il Capo ha chiesto: «${String(intent.text).slice(0, 400)}». ` +
  `Finora NON è stato fatto niente${failed.length ? ` (azioni non valide: ${failed.join(', ')})` : ''}. Non chiedere scuse, non dire che non puoi e non chiedere conferme: FALLO ADESSO. ` +
  `Rispondi SOLO con il JSON completo (reply, expect_reply, card, actions). In "actions" metti ${HINT[intent.domain] || HINT.generico} ` +
  'Nella reply di\' in una frase cosa hai fatto, con i numeri veri. Chiedi qualcosa SOLO se manca un dato che non si può stimare in nessun modo (in quel caso actions vuoto e una sola domanda precisa).';

// "530 cal ogni 100", "138 kcal per 100 g": valore dato dal Capo in questa frase o nelle ultime.
const PER100 = /(\d{2,4})\s*(?:k?cal(?:orie)?)?\s*(?:ogni|per|x|su)\s*100\b/i;

/**
 * Ultima rete per i pasti: grammi e cibo dalla frase, kcal dalla tabella (foods.js) o dal valore per 100 g
 * detto dal Capo. Torna un'azione add_meal pronta, oppure null se il cibo non si riconosce.
 */
export function mealFallback(text, { recent = '', hour = 12 } = {}) {
  // Correggere o togliere un pasto non è aggiungerne un altro: quello lo fa solo il modello (update/delete con l'id).
  if (/\b(?:ri\s*calcol|correggi|modific|togli|cancell|elimin|rimuov|sostitu)/i.test(text)) return null;
  const t = String(text || '').replace(/\([^)]*\)/g, ' ').replace(/\d+\s*(?:k?cal\w*)?\s*(?:ogni|per|x|su)\s*100\s*(?:g|gr|grammi)?/gi, ' ');
  const m = /(\d+(?:[.,]\d+)?)\s*(kg|g|gr|grammi|grammo|ml)?\s+(?:di\s+|d['’]\s*)?([\p{L}][\p{L}'’\s-]{2,60})/iu.exec(t);
  if (!m) return null;
  let grams = Number(m[1].replace(',', '.'));
  if (/kg/i.test(m[2] || '')) grams *= 1000;
  if (!(grams > 0 && grams <= 3000)) return null;
  const name = m[3].replace(/\b(?:al|alla|allo|nel|nella|nei|sul|sulla|in|a|per|di)\s+(?:diario|cibo|pasti?|menu|oggi|colazione|pranzo|cena|spuntino)\b.*$/i, '')
    .replace(/\b(?:di\s+oggi|oggi|per\s+favore|grazie)\b.*$/i, '').replace(/\s+/g, ' ').trim();
  if (name.length < 3) return null;
  const per100 = PER100.exec(text) || PER100.exec(recent);
  const food = findFood(name);
  let item = null;
  if (per100) {
    const k100 = Number(per100[1]);
    const base = food ? estimate(food, grams) : null;
    item = { name, grams: Math.round(grams), kcal: Math.round(k100 * grams / 100), protein: base?.protein || 0, carbs: base?.carbs || 0, fat: base?.fat || 0 };
  } else if (food) {
    item = { name, grams: Math.round(grams), ...estimate(food, grams) };
  }
  if (!item) return null;
  const meal = /\bcolazione\b/i.test(text) ? 'colazione' : /\bpranzo\b/i.test(text) ? 'pranzo' : /\bcena\b/i.test(text) ? 'cena'
    : hour < 11 ? 'colazione' : hour < 15 ? 'pranzo' : hour >= 19 ? 'cena' : 'spuntino';
  return { type: 'add_meal', meal, description: `${item.grams} g di ${name}`, items: [item] };
}

/** Domanda precisa quando manca davvero un dato (cibo che non conosco e senza kcal): una sola, chiara. */
export function missingAsk(intent) {
  if (intent?.domain === 'diario' && !/\b(?:ri\s*calcol|correggi|modific|togli|cancell|elimin)/i.test(intent.text || '')) {
    const m = /(\d+(?:[.,]\d+)?)\s*(?:g|gr|grammi)?\s+(?:di\s+)?([\p{L}][\p{L}'’\s-]{2,40})/iu.exec(intent.text || '');
    const what = m ? m[2].replace(/\b(?:al|alla|nel|nella)\s+(?:diario|cibo).*$/i, '').trim() : '';
    if (!m) return 'Non l\'ho ancora segnato, Capo: quanti grammi erano, più o meno? Lo segno appena me lo dici.';
    return `Non l'ho ancora segnato, Capo: non conosco le calorie di ${what || 'questo cibo'}. Quante kcal ha per 100 g? Lo segno appena me lo dici.`;
  }
  return '';
}

export function openIntent(db, ms) {
  const o = kvGet(db, OPEN_KEY, null);
  return o && ms - Number(o.at || 0) < OPEN_TTL ? o : null;
}
export function rememberOpen(db, intent, ms, attempts = 0) {
  const o = kvGet(db, OPEN_KEY, null);
  if (o && o.text === intent.text && o.domain === intent.domain && Number(o.attempts) === attempts) return; // niente scrittura uguale
  kvSet(db, OPEN_KEY, { text: String(intent.text).slice(0, 500), domain: intent.domain, at: ms, attempts });
}
export function closeOpen(db) {
  if (kvGet(db, OPEN_KEY, null)) kvSet(db, OPEN_KEY, null);
}

const LABEL = {
  add_meal: 'segnato nel diario', update_meal: 'corretto il pasto', delete_meal: 'tolto il pasto', add_activity: 'segnato l\'allenamento',
  update_activity: 'corretto l\'allenamento', delete_activity: 'tolto l\'allenamento', add_weight: 'segnato il peso', set_steps: 'segnato i passi',
  shopping_add: 'messo nella lista della spesa', shopping_done: 'tolto dalla lista della spesa', add_reminder: 'messo il promemoria',
  calendar_add: 'messo in calendario', note_add: 'preso nota', remember: 'memorizzato', learn: 'imparato la regola',
};
/** Frase di conferma scritta dal server, dai fatti: per le risposte senza "reply" o quando lavora la rete finale. */
export function confirmLine(done, actions = []) {
  const meal = actions.find(a => a?.type === 'add_meal' && Array.isArray(a.items) && a.items.length);
  if (meal && (done.applied || []).includes('add_meal')) {
    const kcal = meal.items.reduce((n, i) => n + (Number(i.kcal) || 0), 0);
    return `Segnato, Capo: ${meal.description || meal.items.map(i => `${i.grams || ''} g di ${i.name}`).join(', ')}${kcal ? `, ${Math.round(kcal)} kcal` : ''}.`;
  }
  const said = [...new Set((done.applied || []).map(a => LABEL[a]).filter(Boolean))];
  return said.length ? `Fatto, Capo: ho ${said.join(' e ')}.` : 'Fatto, Capo.';
}

function mergeDone(a, b) {
  return {
    ...a, ...b,
    applied: [...(a.applied || []), ...(b.applied || [])],
    device: [...(a.device || []), ...(b.device || [])],
    jobs: [...(a.jobs || []), ...(b.jobs || [])],
    code: [...(a.code || []), ...(b.code || [])],
    failed: b.failed || [],
    rememberedIds: [...(a.rememberedIds || []), ...(b.rememberedIds || [])],
    visual: b.visual || a.visual, photoRequest: b.photoRequest || a.photoRequest,
  };
}

export const MAX_TRIES = 2; // nuovi tentativi con i modelli, oltre al primo; poi la rete del server

/**
 * Porta a termine la richiesta. Torna { ok, done, parsed, key }.
 * Le dipendenze arrivano da brain.js (router, prompt, applyActions) per non avere import circolari.
 */
export async function execute(db, env, deps, { intent, done, parsed, res, parts, ctx, history = [], chatFn, buildMessages, parseReply, applyActions, route = (x) => x }) {
  const ms = ctx.ms;
  const noReply = (p) => !String(p?.reply || '').trim();
  // Pasto finito nella lista della spesa: si toglie da lì prima di rifarlo nel posto giusto.
  for (const w of misplaced(intent, parsed.actions)) {
    try { const items = itemsOf(w); if (items.length) spesa.remove(db, items); } catch { /* la lista resta com'era */ }
  }
  // "No, al cibo di oggi" dopo che il modello l'aveva messo nella spesa (27/11, Milka): via dalla lista le voci
  // della richiesta aggiunte dal modello nell'ultima mezz'ora.
  if (intent.redo && intent.domain === 'diario') {
    try {
      const words = fold(intent.text);
      const since = Date.parse(String(ctx.nowIso || '').slice(0, 19)) - OPEN_TTL;
      const stale = spesa.list(db).filter(x => x.source === 'modello' && x.name && words.includes(fold(x.name).split(/\s+/).pop())
        && !(Date.parse(String(x.at || '').slice(0, 19)) < since));
      if (stale.length) spesa.remove(db, stale.map(x => x.name));
    } catch { /* la lista resta com'era */ }
  }
  if (fulfilled(intent, done)) {
    closeOpen(db);
    return { ok: true, done, parsed: noReply(parsed) ? { ...parsed, reply: confirmLine(done, parsed.actions) } : parsed };
  }
  const used = [res?.key].filter(Boolean);
  let lastText = String(res?.text || '').slice(0, 3000);
  let modelAsk = '';
  for (let attempt = 0; attempt < MAX_TRIES; attempt++) {
    let again;
    try {
      again = await chatFn(db, env, {
        tier: 'smart', needsActions: true, cloudOnly: true, avoid: used, maxTokens: 2000, temperature: 0.2,
        build: (model) => [...buildMessages(model, parts), { role: 'assistant', content: lastText || '{}' }, { role: 'user', content: EXEC_PROMPT(intent, attempt, done.failed || []) }],
        fetchFn: deps.fetchFn, now: deps.now, tz: deps.tz,
      });
    } catch { break; } // nessun modello raggiungibile: resta la rete del server
    used.push(again.key);
    lastText = String(again.text || '').slice(0, 3000);
    const fixed = parseReply(again.text);
    if (!fixed.parsed) continue;
    const acts = route(fixed.actions || []).filter(a => !(intent.domain === 'diario' && a?.type === 'shopping_add'));
    const redo = acts.length ? applyActions(db, acts, ctx) : { applied: [], device: [], jobs: [], code: [], failed: [] };
    if (fulfilled(intent, redo)) {
      closeOpen(db);
      const merged = mergeDone(done, redo);
      const p = { ...fixed, actions: acts, topics: fixed.topics?.length ? fixed.topics : parsed.topics };
      if (noReply(p)) p.reply = confirmLine(merged, acts);
      return { ok: true, done: merged, parsed: p, key: again.key };
    }
    if (/\?\s*$/.test(fixed.reply || '') && !acts.length) modelAsk = fixed.reply;
  }
  // Rete del server per i pasti: grammi e kcal calcolati da noi.
  if (intent.domain === 'diario') {
    const recent = history.slice(-6).map(h => h.text).join(' ');
    const hour = Number(String(ctx.nowIso || '').slice(11, 13)) || 12;
    const fb = mealFallback(intent.text, { recent: `${intent.text} ${recent}`, hour });
    if (fb) {
      const fb2 = { ...fb, date: ctx.today };
      const redo = applyActions(db, [fb2], ctx);
      if (fulfilled(intent, redo)) {
        closeOpen(db);
        const merged = mergeDone(done, redo);
        return { ok: true, done: merged, parsed: { ...parsed, reply: confirmLine(merged, [fb2]), actions: [fb2], expectReply: false }, key: 'kestra-esecutore' };
      }
    }
  }
  // Davvero impossibile senza un dato: una sola domanda precisa, e la richiesta resta aperta per il "fallo" dopo.
  rememberOpen(db, intent, ms, MAX_TRIES + 1);
  const ask = modelAsk || missingAsk(intent) || 'Ci ho provato con tre modelli diversi e non riesco a farlo da qui, Capo. Dimmi solo cosa manca e lo rifaccio io.';
  return { ok: false, done, parsed: { ...parsed, reply: ask, expectReply: true, card: '', actions: [] } };
}
