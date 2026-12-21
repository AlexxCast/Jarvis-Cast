// Il "cervello": mette insieme contesto, router dei modelli, memoria e azioni.

import * as phone from './phone.js';
import * as flows from './flows.js';
import * as agents from './agents.js';
import * as devices from './devices.js';
import * as jarvisCore from './jarvis_core.js';
import * as workspace from './workspace.js';
import * as projects from './projects.js';
import * as initiative from './initiative.js';
import * as smistamento from './smistamento.js';
import * as salute from './salute.js';
import * as lessons from './lessons.js';
import * as semantic from './semantic.js';
import * as continuity from './continuity.js';
import { WEATHER_WORDS, weatherContext } from './weather.js';
import * as web from './web.js';
import * as videoSiti from './video_siti.js';
import * as passi from './passi.js';
import * as hud from './hud.js';
import * as dispositivo from './dispositivo.js';
import * as accounts from './accounts.js';
import * as router from './router.js';
import * as notiziario from './notiziario.js';
import { CORE_PROMPT, LOCAL_CORE_PROMPT, buildMessages, parseReply, selectActionGroups, ALWAYS_GROUPS } from './context.js';
import { loadDiary, saveDiary, applyDietAction, dietBrief, dietContext, foodMathPrompt, DIET_ACTIONS, DIET_KEYWORDS, DIET_RULES, HISTORY_DIET_RE, kcalCorrectionTarget, applyKcalCorrection } from './diet.js';
import * as memory from './memory.js';
import * as places from './places.js';
import * as agenda from './agenda.js';
import * as routines from './routines.js';
import * as schede from './schede.js';
import * as ui from './ui.js';
import * as coder from './coder.js';
import * as cooking from './cooking.js';
import * as riflessi from './riflessi.js';
import * as spesa from './spesa.js';
import * as calendario from './calendario.js';
import * as pensiero from './pensiero.js';
import * as claudePonte from './claude_ponte.js';
import * as revisore from './revisore.js';
import * as mood from './mood.js';
import * as N from './nutrition.js';
import * as grafica from './grafica.js';
import * as ex from './esecutore.js';
import * as montaggio from './montaggio.js';
import { today as todayOf, nowIso as nowIsoOf, nowHuman } from './clock.js';
import { logEvent, kvSet, kvGet } from './db.js';

const STICKY_TURNS = 5;
// Richieste di cambiare cosa mostra l'app: solo allora il modello riceve le istruzioni per personalizzarla.
// Richieste di cambiare come lavora Kestra (codice del server) o di annullare una modifica già online.
const CODE_WORDS = /(codice|server|comportament|ragion|impara a|migliora(?:ti)?\b|te stess|cambia(?:re)? come|annulla (?:l'ultima |la )?modific|torna come prima|hai rotto|test)/i;
const UI_WORDS = /(mostra|vedere|vedo|visualizz|schermat|riquadr|togli|nascond|in vista|personalizz|interfaccia|nell'app|sull'app|home|pagina|funzion|modific|riprogramm|riscriv|programm|pulsant|bottone|anteprima|approv|unisci|scarta)/i;
// Richieste di usare il telefono: solo allora il modello riceve l'elenco delle app installate.
const DEVICE_WORDS = /(apri|app\b|applicazion|mand|invi|scriv|messagg|chiam|cerca|metti|music|canzon|playlist|ascolt|video|foto|leggi|whatsapp|telegram|instagram|telefono|impostazion|sveglia|naviga|mappa|portami|accendi|spegni|volume)/i;
// Chat dal vivo un po' più calda (tono vivo); il resto delle chiamate resta a 0.4 (vedi router.callProvider).
const LIVE_TEMPERATURE = 0.65;
const SPORT_WORDS = /(allen|corsa|corr[eoi]|palestra|sport|cammin|bici|nuot|esercizi|pesi|passi|scheda\s*[a-d1-4]|giorno\s*[a-d1-4])/i;
// Argomenti chiaramente non legati a dieta/palestra: impediscono che il contesto dieta "sticky" invada chiacchierate su altro.
const NON_DIET_TOPIC_RE = /\b(?:robot\w*|hardware|esp32|microfono|telecamera|webcam|sensore|sensori|motore|motori|corpo\s+(?:fisico|robotico|tuo|per\s+te)|costruir(?:ti|o|ò|e)\s+un\s+corpo|codice|server|programmaz\w*|computer|pc|lezione|inglese|film|serie\s+tv|video|musica|canzon\w*|meteo|notizi\w*|whatsapp|telegram)(?![\wàèéìòù])/i;
// Esercizi, serie e ripetizioni: sono allenamento anche quando non c'è la parola "palestra".
const WORKOUT_TALK_RE = /\b(?:serie(?!\s+tv)|ripetizion\w*|panca|squat|stacchi|affondi|trazioni|rematore|piegamenti|plank|curl|crunch|scheda)\b|\d+\s*[x*×]\s*\d+/i;
// Frasi brevi o di prosecuzione che continuano naturalmente un discorso dieta/palestra già aperto nei turni precedenti.
const DIET_CONTINUATION_RE = /^(?:e\s+|ma\s+|anche\s+|aggiung\w*|togli\w*|cambi\w*|correg\w*|mett\w*|segn\w*|quant[oiae]\b|riman\w*|restan\w*|invece\b|s[iì](?![\wàèéìòù])|ok\b|okay\b|no\b|pi[uù](?![\wàèéìòù])|meno\b|\d)/i;
// Verbi o parole-comando che indicano una richiesta chiara anche in frasi di 1-2 parole.
const SHORT_COMMAND_RE = /\b(?:s[iì]|no|ok|okay|certo|certamente|va\s+bene|vai|procedi|perfetto|esatto|giusto|confermo|d['’]accordo|dai|yes|avanti|indietro|ripeti|stop|fermati|basta|grazie|ciao|buongiorno|buonasera|buonanotte|aiuto|stato|inizia\w*|riprend\w*|continua\w*|prepara\w*|cerca\w*|studia\w*|spiega\w*|riassum\w*|scriv\w*|crea\w*|fai|fammi|fallo|apri\w*|mett\w*|chiama\w*|manda\w*|invia\w*|salva\w*|segna\w*|ricorda\w*|calcola\w*|dimmi|mostra\w*|leggi\w*)(?![\wàèéìòù])/i;

/**
 * Decide se caricare il contesto completo Dieta & Palestra (Profilo, Diario, Dispensa, Ricettario).
 * Evita che il trascinamento "sticky" inietti 2.000+ token di dieta in una chiacchierata su tutt'altro
 * (es. "se io ti costruirò un corpo fisico" subito dopo aver parlato di pasti/palestra).
 */
export function shouldLoadDiet(userText, recentMsgs = '', { image = false, lessonEn = false, stickyDieta = false, activeRecipeSession = false, pendingPhotoRequest = false } = {}) {
  if (image || activeRecipeSession || pendingPhotoRequest) return true;
  if (lessonEn) return false;
  const txt = String(userText || '').trim();
  if (DIET_KEYWORDS.test(txt) || SPORT_WORDS.test(txt) || WORKOUT_TALK_RE.test(txt)) return true;
  if (!stickyDieta && !DIET_KEYWORDS.test(String(recentMsgs || ''))) return false;
  if (NON_DIET_TOPIC_RE.test(txt)) return false;
  const clean = txt.replace(/^\W*(?:ehi|ciao|ok)?\W*(?:kestra|chestra|jarvis)\W*/i, '').trim();
  const words = clean ? clean.split(/\s+/) : [];
  return words.length <= 6 || DIET_CONTINUATION_RE.test(clean);
}

/**
 * Riconosce frammenti vocali troppo brevi e ambigui (1-2 parole senza verbo d'azione, es. "fisico"),
 * per evitare che Kestra avvii compiti in background (start_job) o inventi lezioni fuori contesto.
 */
export function isAmbiguousFragment(text, { afterQuestion = false } = {}) {
  // Se Kestra ha appena fatto una domanda, 1-2 parole ("domani", "il primo", "certo") sono la risposta, non un frammento.
  if (afterQuestion) return false;
  const clean = String(text || '')
    .replace(/^\W*(?:ehi|ciao|ok)?\W*(?:kestra|chestra|jarvis)\W*/i, '')
    .replace(/[?!.,;:…]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return false;
  const words = clean.split(' ');
  if (words.length > 2 || clean.length > 22) return false;
  if (SHORT_COMMAND_RE.test(clean) || ACTION_ASK.test(clean)) return false;
  return true;
}
const WORKOUT_PLAN_ASK_RE = /\b(?:scheda|giorno)\s*([a-d1-4])\b|\b(?:esercizi\s+(?:di\s+oggi|da\s+fare|della\s+scheda|del\s+giorno)|allenamento\s+di\s+oggi|cosa\s+c['’]?[eè]\s+da\s+fare\s+(?:oggi\s+)?(?:in\s+palestra|nella\s+scheda|nel\s+giorno)|apri(?:mi)?\s+(?:la\s+)?(?:finestra|scheda|lista|riquadro)\s+(?:con\s+|degli\s+|di\s+)?(?:tutti\s+)?gli\s+esercizi)\b/i;
const WORKOUT_MEM_RE = /\b(?:scheda\s*[a-d1-4]|giorno\s*[a-d1-4]|esercizi|serie|ripetizioni|\d+\s*[x*×]\s*(?:\d+|sfinimento|max)|panca|squat|stacchi|affondi|trazioni|rematore|military|piegamenti|plank|curl|crunch|leg\s+press|lat\s+machine|croci|alzate|dip|spinte|pulley|pushdown|hip\s+thrust|calf|polpacci)\b/i;

/** Isola ed estrae tutti gli esercizi di una scheda o giorno di allenamento da testo di memoria. */
export function parseWorkoutExercises(rawText, dayCode = '') {
  let txt = String(rawText || '').trim();
  if (!txt) return [];
  const d = String(dayCode || '').toUpperCase();
  if (d) {
    // Se un unico ricordo contiene più giorni (es. Giorno A ... Giorno B ... Giorno C ...), isola la sezione del giorno richiesto.
    const daySectionRe = new RegExp(`(?:\\b(?:scheda|giorno)\\s*${d}\\b[^:\\n]*[:\\-–—]?\\s*)([\\s\\S]*?)(?=\\b(?:scheda|giorno)\\s*[a-d1-4]\\b|$)`, 'i');
    const secMatch = daySectionRe.exec(txt);
    if (secMatch && secMatch[1]?.trim()) txt = secMatch[1].trim();
  }
  txt = txt.replace(/^(?:scheda(?:\s+palestra|\s+allenamento|\s+fitness)?\s*[-–—:]?\s*)?(?:(?:scheda|giorno)\s*[a-d1-4]\b(?:\s*\([^)]*\))?\s*[-–—:]?\s*)?/i, '').trim();
  const rawParts = txt
    .split(/\n+|;\s*|\s+•\s+|\s+\|\s+|(?:^|\s)\d+[.)]\s+|,\s+(?=[A-ZÀ-Úa-z]{3,}[^,]{0,45}?(?:\d+\s*[x*×]\s*(?:\d+|sfinimento|max)|\d+(?:[.,]\d+)?\s*kg|\bserie\b|\brip\b|\bmin\b|\bsec\b))/i)
    .map(s => s.replace(/^[-*•–—\s]+/, '').replace(/[.]+$/, '').trim())
    .filter(s => s.length >= 3 && s.length <= 95 && !/^(?:ecco|signore|capo|vuole|ricorda|nota\b|obiettivo\b)/i.test(s));
  const seen = new Set();
  const out = [];
  for (const p of rawParts) {
    const key = p.toLowerCase().replace(/\s+/g, ' ');
    if (!seen.has(key)) { seen.add(key); out.push(p); }
  }
  return out;
}

/** Carica dalla memoria la scheda di allenamento completa quando l'utente chiede scheda A/B/C o gli esercizi da fare. */
function loadWorkoutPlanMemories(db, userText, history = []) {
  if (!WORKOUT_PLAN_ASK_RE.test(userText)) return null;
  // Non attivare se l'utente sta SALVANDO o modificando la scheda ("ricorda che la scheda C è...").
  if (/\b(?:ricorda\s+che|salva\s+in\s+memoria|modifica\s+la\s+scheda|cambia\s+la\s+scheda)\b/i.test(userText) && userText.length > 80) return null;
  const recentText = [userText, ...history.slice(-3).map(h => h.text || '')].join(' ');
  const dayM = /\b(?:scheda|giorno)\s*([a-d1-4])\b/i.exec(userText) || /\b(?:scheda|giorno)\s*([a-d1-4])\b/i.exec(recentText);
  const dayCode = dayM ? dayM[1].toUpperCase() : '';
  const allMems = db.all('SELECT id, module, text FROM memories ORDER BY id DESC LIMIT 120');
  const sportMems = allMems.filter(m => /(?:sport|palestr|allenament|fitness|eserciz|scheda)/i.test(m.module) || WORKOUT_MEM_RE.test(m.text));
  if (!sportMems.length) return null;

  let matched = sportMems;
  if (dayCode) {
    const dayRe = new RegExp(`\\b(?:scheda|giorno)\\s*${dayCode}\\b`, 'i');
    const otherDayRe = new RegExp(`\\b(?:scheda|giorno)\\s*(?!${dayCode}\\b)[a-d1-4]\\b`, 'i');
    const exactDay = sportMems.filter(m => dayRe.test(m.text) || dayRe.test(m.module));
    if (exactDay.length) {
      matched = exactDay;
    } else {
      matched = sportMems.filter(m => !otherDayRe.test(m.text));
    }
  }

  const items = [];
  const seen = new Set();
  for (const m of [...matched].reverse()) {
    for (const ex of parseWorkoutExercises(m.text, dayCode)) {
      const k = ex.toLowerCase().replace(/[^a-z0-9àèéìòóù]/g, '');
      if (k && !seen.has(k)) { seen.add(k); items.push(ex); }
    }
  }
  const title = dayCode ? `Scheda ${dayCode} — Esercizi` : 'Scheda Allenamento — Esercizi';
  const lines = matched.map(m => `- [${m.id}] (${m.module}) ${m.text}`).join('\n');
  return {
    dayCode,
    title,
    items,
    mems: matched,
    rule: `SCHEDA ALLENAMENTO RICHIESTA (${title}): elenca SEMPRE TUTTI gli esercizi presenti nella scheda senza dimenticarne o riassumerne nessuno (${items.length ? items.join(' · ') : 'vedi memoria'}) e apri SEMPRE la finestra interattiva con l'azione {"type":"live_card","op":"set","id":"workout-today","kind":"checklist","title":"${title}","badge":"Palestra","items":[...]}.`,
    block: {
      name: 'workout_schedule_full',
      prio: 1,
      text: `SCHEDA DI ALLENAMENTO COMPLETA IN MEMORIA (${title}):\n${lines}${items.length ? `\nELENCO ESERCIZI ESTRATTI (${items.length}):\n` + items.map((it, idx) => `${idx + 1}. ${it}`).join('\n') : ''}`,
    },
  };
}
const SUMMARIZE_AFTER = 24;   // messaggi non ancora riassunti oltre i quali si comprime
const KEEP_VERBATIM = 10;     // messaggi recenti che restano sempre per intero
// Domande e frasi su lista della spesa e calendario: il modello riceve la lista e gli impegni veri.
const PROPOSED_YES_RE = /^\W*(?:(?:kestra|chestra)\W+)?(?:s[iì]\W+|ok\W+|okay\W+|va\s+bene\W+)?(?:fallo|preparamelo|preparalo|preparala|preparameli|fallo\s+pure|vai\s+fallo)\W*$/i;
const SHOP_CAL_WORDS = /(spesa|lista|comprar|supermercat|frigo|dispensa|calendari|impegn|appuntament|agenda|settimana|domani|dopodomani|luned|marted|mercoled|gioved|venerd|sabato|domenica|stasera|note|nota\b|annotat)/i;
const AGENDA_KEYWORDS = /(ricord|ogni (sera|mattina|giorno|settimana|mese|luned|marted|mercoled|gioved|venerd|sabato|domenica)|tutti i giorni|promemoria|quando (arriv|esc|torn|sono a|entro)|arrivo a|esco da|torno a casa|luogh|posizione|salva (questo|il) (posto|luogo)|appuntament|agenda|scadenz|sveglia|domani|dopodomani|stasera|settimana prossima|luned|marted|mercoled|gioved|venerd|sabato|domenica|alle \d|tra \d+ (minut|or))/i;

function session(db, id) {
  let row = db.get('SELECT * FROM sessions WHERE id = ?', id);
  if (!row) {
    db.run('INSERT INTO sessions (id) VALUES (?)', id);
    // Con le scritture finite la riga non nasce: si lavora con una sessione vuota in memoria.
    row = db.get('SELECT * FROM sessions WHERE id = ?', id) || { id, summary: '', summarized_upto: 0, model: '', modules: '{}', updated: '' };
  }
  let modules = {};
  try { modules = JSON.parse(row.modules) || {}; } catch { /* vuoto */ }
  return { ...row, modules };
}

export function addMessage(db, sessionId, role, text, at, meta = null) {
  db.run('INSERT INTO messages (session, role, text, at, meta) VALUES (?, ?, ?, ?, ?)', sessionId, role, text, at, meta ? JSON.stringify(meta) : null);
}

const VISUAL_KINDS = new Set(['bars', 'line', 'pie', 'list', 'text', 'svg', 'image', 'page', 'gallery', 'timeline', 'diagram']);
/** Convalida una grafica chiesta dal modello: solo dati, niente HTML. Ritorna null se non è usabile. */
export function cleanVisual(a) {
  const kind = String(a.kind || '').toLowerCase();
  if (!VISUAL_KINDS.has(kind)) return null;
  const v = { kind, title: String(a.title || '').trim().slice(0, 80), seconds: Math.round(Math.min(60, Math.max(4, Number(a.seconds) || 12))) };
  if (a.unit) v.unit = String(a.unit).slice(0, 12);
  if (a.text) v.text = String(a.text).trim().slice(0, 400);
  if (['page', 'gallery', 'timeline', 'diagram'].includes(kind)) return grafica.cleanRich({ ...a, kind }, v);
  if (['bars', 'line', 'pie', 'list'].includes(kind)) {
    v.items = (Array.isArray(a.items) ? a.items : []).slice(0, 14).map(i => ({
      label: String(i?.label ?? '').trim().slice(0, 40),
      value: kind === 'list' ? (Number.isFinite(Number(i?.value)) && i?.value !== '' && i?.value != null ? Number(i.value) : '') : Number(i?.value),
    })).filter(i => i.label && (kind === 'list' || Number.isFinite(i.value)));
    if (!v.items.length) return null;
  }
  if (kind === 'text' && !v.text) return null;
  if (kind === 'svg') {
    const svg = String(a.svg || '').trim();
    if (!/^<svg[\s>]/i.test(svg) || svg.length > 20000) return null;
    v.svg = svg;
  }
  if (kind === 'image') {
    if (!/^(https:\/\/|\/api\/devices\/screen)/i.test(String(a.url || ''))) return null;
    v.url = String(a.url).slice(0, 500);
  }
  return v;
}

/** Frasi con cui il modello dichiara di aver salvato o cambiato qualcosa. */
const ACTION_ASK = /\b(aggiungi|segna|segnami|registra|ricordami|ricorda|salva|crea|creami|apri|aprimi|prepara|preparami|organizza|cancella|elimina|togli|sposta|imposta|programma|clicca|seleziona|collegati|configura|correggi|aggiorna|modifica|conta|calcola|cambia|stacch|piegament|trazion|panca|squat|ab\s*roller|sfinimento)\b|\d+\s*[x*]\s*\d+/i;

export const CLAIM_WORDS = /\b(ho|l'ho|li ho|le ho|te l'ho|gliel'ho)\s+(appena\s+|già\s+|subito\s+|anche\s+)?(registrat|aggiunt|aggiornat|salvat|segnat|impostat|annotat|memorizzat|eliminat|cancellat|inserit|creat|modificat|corrett|spostat|tolt|rimoss|chius|apert)|\b(chiudo|apro|avvio|cerco|eseguo|seleziono)\s+(?:subito|ora|adesso|immediatamente)\b|\b(apro|avvio|clicco|forzo|lancio|configuro|premo|faccio partire)\b|\bci penso io\b[^!?]{0,40}\b(apr|cerc|avvi|lanci|mett|clicc|prepar|configur)|\b(promemoria|piano|diario|pasto|peso|allenamento|dispensa|ricetta)\s+(è stat[oa]\s+)?(impostat|aggiornat|registrat|salvat|creat|aggiunt)[oa]\b|^\W*(fatto|registrato|aggiornato|salvato|segnato|annotato|corretto)\b|^\W*(?:aggiunt|inserit|registrat|segnat|salvat|annotat)[oaie]\b|\b(?:inserisco|aggiungo|registro|annoto|salvo)\s+(?:subito\s+|ora\s+)?(?:i|il|lo|la|le|gli|l['’]|\d)/i;
const FAIL_LABELS = { show: 'mostrare la grafica', web_search: 'cercare su internet', read_url: 'leggere la pagina', add_meal: 'registrare il pasto (mancano gli alimenti)', update_meal: 'modificare il pasto (non l\'ho trovato)', delete_meal: 'eliminare il pasto (non l\'ho trovato)', add_weight: 'registrare il peso', add_activity: 'registrare l\'allenamento', update_activity: 'modificare l\'allenamento (non l\'ho trovato)', add_reminder: 'creare il promemoria (data non valida)', routine_add: 'programmare il compito ripetuto (serve obiettivo e ora)', routine_delete: 'togliere il compito ripetuto (non l\'ho trovato)', remember: 'salvare il ricordo', call: 'avviare la chiamata (manca il nome)', update_profile: 'aggiornare il profilo', delete_activity: 'eliminare l\'attività (non l\'ho trovata)' };
const failLabel = (t) => FAIL_LABELS[t] || `completare l'operazione "${t}"`;
const REPAIR_PROMPT = (failed) => `CONTROLLO AUTOMATICO: nella tua risposta ${failed.length ? `queste azioni non erano valide e NON sono state eseguite: ${failed.join(', ')}` : 'dichiari di aver fatto qualcosa ma il campo "actions" è vuoto o incompleto'}. Finora NON è stato salvato nulla. Rimanda SOLO il JSON completo, con in "actions" tutte le azioni corrette e complete (per un pasto: items con name, grams, kcal, protein, carbs, fat; per update/delete: l'id esatto preso dal contesto). Se davvero non c'è nulla da salvare, lascia "actions" vuoto e scrivi una reply che NON dica di aver salvato o fatto qualcosa.`;

// Domande dove un video aiuta: notizie, studio, spiegazioni, tutorial.
export const RELATED_VIDEO_RE = /\b(?:notizi\w*|news|ultim['’]ora|telegiornale|tg\b|cosa\s+(?:è|e')\s+successo|studia(?:mi|re)?|studiamo|spiegami|spiegazione|insegnami|impara(?:re)?|lezione\s+(?:su|di)|tutorial)\b/i;

/** "dammi le notizie su Trump e i dazi" → "Trump e i dazi notizie": cosa cercare su YouTube. */
export function relatedVideoQuery(text) {
  const t = String(text || '').replace(/^\W*(?:ehi|ciao|ok)?\W*(?:kestra|chestra|jarvis)\W*/i, '')
    .replace(/\b(?:dammi|dimmi|fammi|mostrami|cercami|trovami|vorrei|voglio|puoi|per\s+favore|le\s+ultime|ultime|gli\s+ultimi|un\s+po['’]?\s+di|qualche|sapere|leggere|vedere)\b/gi, ' ')
    .replace(/[?!.]+/g, ' ').replace(/\s+/g, ' ').trim();
  const isNews = /\b(?:notizi\w*|news|ultim['’]ora|telegiornale|tg|successo)\b/i.test(t);
  const core = t.replace(/\b(?:le|la|il|lo|i|gli|delle|degli|dei|del|della|sulle|sui|sul|sulla|su|di|notizi\w*|news|ultim['’]ora|telegiornale|tg|oggi|spiegami|insegnami|studia(?:mi|re)?|studiamo|impara(?:re)?|lezione|tutorial|cosa\s+(?:è|e')\s+successo)\b/gi, ' ').replace(/\s+/g, ' ').trim();
  if (core.length < 3) return isNews ? 'notizie di oggi telegiornale' : '';
  return (isNews ? `${core} notizie` : `${core} spiegazione`).slice(0, 120);
}

/** Il modello rimanda a dopo ("in background", "ti avviso appena pronto", "sto elaborando"). */
export const LATER_RE = /\b(in\s+background|ti\s+avviser[oò]|la\s+avviser[oò]|vi\s+avviser[oò]|appena\s+(?:sar[aà]\s+|è\s+)?pront[oa]|sto\s+(?:elaborando|preparando|completando|lavorando|analizzando)|avvio\s+(?:subito\s+)?(?:la|il|l')\s*(?:preparazione|creazione|elaborazione|raccolta|modifica|lavoro|analisi)|(?:le|ti|vi)\s+riporter[oò]|un\s+istante\s+e)\b/i;
const LATER_SENTENCE_RE = /[^.!?]*\b(in\s+background|ti\s+avviser[oò]|la\s+avviser[oò]|appena\s+(?:sar[aà]\s+)?pront[oa]|avvio\s+(?:subito\s+)?(?:la|il|l')\s*modifica)\b[^.!?]*[.!?]?/gi;
/** Richieste di cambiare l'app stessa (nuove funzioni, interfaccia): senza Jarvis programmatore non si possono promettere. */
const FEATURE_RE = /\b(riprogramm\w*|implement\w*|modific\w*\s+(?:al\s+)?codice|codice\s+dell'app|nuova\s+funzion\w*|aggiung\w*\s+(?:una\s+)?funzion\w*|convertitore|interfaccia|pannello|pulsante)\b/i;
const LOCAL_FILE_ASK_RE = /\b(trovami|trova|cerca|cercami|apri|aprimi)\b[^.?!]{0,45}\b(file|documento|cartella|pdf)\b/i;
const NOW_PROMPT = 'CONTROLLO AUTOMATICO: hai l\'immagine o il file davanti adesso. Non rimandare e non dire che lo farai in background: fai subito l\'analisi richiesta e metti in "actions" le azioni che servono (es. add_pantry_item per ogni prodotto). Rimanda SOLO il JSON completo.';

/** Annota una miglioria chiesta dall'utente che Kestra non sa ancora fare (lista visibile in Mente). */
export function noteImprovement(db, text, nowIso) {
  const list = kvGet(db, 'improvementRequests', []);
  const t = String(text || '').trim().slice(0, 300);
  if (!t || list.some(x => x.text === t)) return;
  kvSet(db, 'improvementRequests', [...list.slice(-49), { at: nowIso, text: t }]);
}

/** Toglie i tic verbali ("Certamente, signore." a inizio di ogni risposta) e usa "Capo" come vuole la personalità. */
const PROJECT_EXIT_RE = /^\W*(?:(?:ok|kestra|chestra)\s+)?(?:esci\s+dal(?:la|lo|l['’]\s*)?\s*(?:progetto|workspace)|chiudi\s+(?:il\s+)?(?:progetto|workspace)|torna\s+(?:a\s+(?:kestra|jarvis)\s+)?(?:normale|standard))\W*$/i;
const PROJECT_NEWCHAT_RE = /^\W*(?:(?:apri|inizia|fai|crea)\s+(?:una\s+)?)?nuova\s+chat\b(?:\s+(?:nel|del)\s+progetto)?\W*$/i;
export const PROJECT_OPEN_RE = /^\W*(?:(?:ok|ehi|kestra|chestra)\s+)?(apri|entra\s+nel|vai\s+(?:nel|al)|riprendi|torna\s+(?:nel|al)|crea|fai|nuovo|apri\s+un\s+nuovo)\s+(?:il\s+|un\s+)?(?:nuovo\s+)?progetto\s+(?:chiamato\s+|di\s+nome\s+|sul(?:l[ao'])?\s+|di\s+|per\s+)?["“]?(.{2,60}?)["”]?\W*$/i;

// In lezione, con una frase in inglese, niente azioni sulla vita del Capo: solo la lezione.
const LESSON_BLOCKED = new Set(['claude', 'progetto', 'calendar_add', 'calendar_delete', 'shopping_add', 'shopping_done', 'note_add', 'add_reminder', 'routine_add', 'routine_delete', 'phone_task', 'open_app', 'open_url', 'call', 'pc_action', 'save_place', 'live_card', 'ui_pin', 'ui_note', 'recipe']);
const SILENT_FAILS = new Set(['project_log']);
// "Usa questo PDF come istruzioni del progetto", "queste sono le caratteristiche del progetto".
const SPEC_AS_INSTR_RE = /\b(?:usa(?:lo|la|li)?|prendi|imposta|metti|tieni|segui)\b[^.?!]{0,40}\b(?:come|per\s+le|nelle|sono\s+le)\s+(?:istruzioni|regole|caratteristiche|impostazioni)\b|\b(?:queste|ecco)\s+(?:sono\s+)?le\s+(?:istruzioni|caratteristiche|regole)\b/i;
// Parole che fanno pensare a un file che descrive il progetto (profilo per il tutor, caratteristiche, istruzioni).
const SPEC_WORDS_RE = /\b(?:istruzion\w*|caratteristic\w*|regol\w*|profilo|tutor|prompt|impostazion\w*|specific\w*|come\s+devi|progetto)\b/i;

// "Crea un progetto nuovo per imparare l'inglese B2, ti mando il PDF con le caratteristiche": con un file allegato
// la frase può continuare dopo il nome.
const PROJECT_CREATE_WITH_FILE_RE = /\b(crea(?:mi|re)?|fai|nuovo|apri\s+un\s+nuovo)\s+(?:il\s+|un\s+)?(?:nuovo\s+)?progetto(?:\s+nuovo)?\s+(?:chiamato\s+|di\s+nome\s+|sul(?:l[ao'])?\s+|di\s+|per\s+)?["“]?([^"”.,;:!?\n]{2,80})/i;

/** Nome pulito dal parlato: "imparare l'inglese B2 con queste caratteristiche" → "Inglese B2". */
export function projectName(raw) {
  let n = String(raw || '').replace(/[.!?]+$/, '').trim();
  // "per l'inglese B2, ecco il profilo per il tutor" → "Inglese B2"
  n = n.replace(/\s*[,;:(].*$/, '').replace(/\s+(?:ecco|eccoti|qui|guarda|allora)\b.*$/i, '');
  n = n.replace(/\s+(?:con|usando|seguendo|secondo|dal|dai|da|in\s+base|come|che|e\s+ti|ti\s+(?:mando|invio|allego)|allegat\w*|nel\s+pdf|questo|questa)\b.*$/i, '');
  n = n.replace(/^(?:per\s+)?(?:imparare|studiare|migliorare|preparare|fare|arrivare\s+a(?:l)?)\s+/i, '').replace(/^(?:il|lo|la|l['’]\s*|i|gli|le|un|una|mio|mia)\s*/i, '');
  n = n.replace(/\s+/g, ' ').trim().slice(0, 40);
  return n ? n.charAt(0).toUpperCase() + n.slice(1) : 'Progetto';
}

/** Cosa è entrato nel contesto dell'ultima risposta (vista Mente): sezioni, token, ricordi, file del progetto. */
export function saveContextReport(db, report) {
  kvSet(db, 'contextReport', report);
  const hist = kvGet(db, 'contextReports', []);
  kvSet(db, 'contextReports', [...hist.slice(-9), { at: report.at, session: report.session, model: report.model, used: report.used, budget: report.budget, sections: (report.sections || []).length }]);
}

const TOTAL_SENTENCE_RE = /\b(?:ti\s+restan[oa]|restan[oa]|rimangon[oa]|ti\s+rimangon[oa]|in\s+totale\s+oggi|totale\s+(?:di\s+)?oggi|oggi\s+hai\s+(?:consumato|introdotto|mangiato)|hai\s+(?:consumato|introdotto)|aggiornando\s+la\s+(?:cena|giornata)\s+a|superando\s+il\s+target)\b/i;
/** Toglie dalla risposta le frasi coi totali del giorno inventati dal modello e mette quelli veri del diario. */
export function realTotalsReply(reply, sum, { force = false } = {}) {
  const parts = String(reply || '').split(/(?<=[.!?])\s+/).filter(Boolean);
  const kept = parts.filter(p => !(TOTAL_SENTENCE_RE.test(p) && /\d|cento|mila|mille/i.test(p)));
  if (!force && kept.length === parts.length && !TOTAL_SENTENCE_RE.test(reply)) return reply;
  const tail = sum.remaining >= 0
    ? `Oggi sei a ${sum.eaten} kcal, te ne restano ${sum.remaining}.`
    : `Oggi sei a ${sum.eaten} kcal, ${-sum.remaining} sopra il tuo obiettivo.`;
  return [...kept, tail].join(' ').trim();
}

export function tidyReply(text) {
  let s = String(text || '').trim()
    // Intestazioni copiate da vecchi prompt di progetto ("Verifica passphrase: niente più fili [OK]").
    .replace(/^\W*(?:verifica\s+)?passphrase\b[^\n]*?(?:\[ok\]|\n|$)/i, '')
    .trim();
  const stripped = s.replace(/^(?:certamente|certo|sicuro)[,!.]?\s*(?:signore|capo)?\s*[,!.]\s+(?=\S)/i, '');
  if (stripped.length >= 3) s = stripped;
  s = s.replace(/\bsignore\b/g, 'Capo').replace(/\bSignore\b/g, 'Capo');
  // Niente Markdown: l'app non lo disegna e la voce leggerebbe gli asterischi (lezioni del 24/11: "**Correzioni:** *go* → **went**").
  s = s.replace(/\*\*([^*\n]+?)\*\*/g, '$1').replace(/__([^_\n]+?)__/g, '$1').replace(/(^|[\s(«"“])\*([^*\n]+?)\*(?=$|[\s).,;:!?»"”])/g, '$1$2')
    .replace(/^#{1,6}\s+/gm, '').replace(/^\s*\*\s+/gm, '- ');
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

/** App installate sul telefono (le manda l'app Android), così un nome storpiato diventa l'app vera. */
export function appsPrompt(db) {
  const apps = kvGet(db, 'apps', []);
  if (!apps.length) return '';
  return 'APP INSTALLATE SUL TELEFONO (usa sempre questi nomi esatti; un nome detto uguale o quasi a una di queste app è quella app; se l\'utente storpia un nome o il riconoscimento vocale lo sbaglia, scegli l\'app installata più simile per suono o per contesto, es. per la musica l\'app di musica che c\'è in questo elenco): ' + apps.join(', ').slice(0, 3500);
}

/** Applica le azioni restituite dal modello. Ritorna { photoRequest, jobs, applied, rememberedIds }. */
export function applyActions(db, actions, ctx) {
  const out = { photoRequest: null, jobs: [], applied: [], device: [], code: [], failed: [], rememberedIds: [] };
  let diary = null;
  // Con le scritture finite (db tollerante) le modifiche non restano: si rimandano al telefono, che le ripete dopo.
  const swallowed0 = db.swallowed || 0;
  const replay = [];
  // phone_task apre l'app da solo: un open_app in più la riaprirebbe a metà lavoro.
  if (actions.some(a => a?.type === 'phone_task')) actions = actions.filter(a => a?.type !== 'open_app');
  for (const a of actions.slice(0, 20)) {
    try {
      if (DIET_ACTIONS.has(a.type)) {
        diary = diary || loadDiary(db);
        const before = JSON.stringify(diary);
        const photo = applyDietAction(diary, a, ctx);
        if (photo) out.photoRequest = photo;
        // Un'azione che non cambia nulla (pasto senza alimenti, id inesistente) non è "fatta".
        if (!photo && a.type !== 'clear_recipe_session' && JSON.stringify(diary) === before) { out.failed.push(a.type); continue; }
      } else if (a.type === 'remember') {
        const memId = ctx.project && projects.isProjectMemory(ctx.project, a.module)
          ? projects.remember(db, ctx.project.id, a.text, ctx.nowIso)
          : memory.remember(db, a, ctx.nowIso);
        if (!memId) { out.failed.push(a.type); continue; }
        out.rememberedIds.push(memId);
      }
      else if (a.type === 'project_instructions') {
        if (!ctx.project || !projects.setInstructions(db, ctx.project.id, a.text, a.mode === 'replace' ? 'replace' : 'append', ctx.nowIso)) { out.failed.push(a.type); continue; }
      } else if (a.type === 'project_log') {
        if (!ctx.project || !projects.addLog(db, ctx.project.id, a, ctx.nowIso)) { out.failed.push(a.type); continue; }
      }
      else if (a.type === 'forget') memory.forget(db, a.id);
      else if (a.type === 'learn') { if (!lessons.learn(db, a.rule || a.text, ctx.nowIso)) { out.failed.push(a.type); continue; } }
      else if (a.type === 'clean_graph') agents.GraphAgent.cleanBranch(db, a.branch || 'all', a.max_nodes);
      else if (a.type === 'add_reminder') {
        // Lo stesso impegno l'hanno già segnato i riflessi (con il suo promemoria): non si raddoppia.
        if (!(ctx.rxEvents || []).some(ev => riflessi.sameAsEvent(ev, a, ctx.tz)) && !agenda.addReminder(db, a, ctx.ms, ctx.tz)) { out.failed.push(a.type); continue; }
      }
      else if (a.type === 'shopping_add') { const items = riflessi.itemsOf(a); if (!items.length) { out.failed.push(a.type); continue; } spesa.add(db, items, ctx.nowIso, 'modello'); }
      else if (a.type === 'shopping_done') { const items = riflessi.itemsOf(a); if (!items.length) { out.failed.push(a.type); continue; } spesa.remove(db, items); }
      else if (a.type === 'calendar_add') { if (!calendario.add(db, { title: a.title, date: a.date, time: a.time, place: a.place, source: 'modello' }, ctx.ms, ctx.tz)) { out.failed.push(a.type); continue; } }
      else if (a.type === 'calendar_delete') { if (!calendario.remove(db, a.id)) { out.failed.push(a.type); continue; } }
      else if (a.type === 'progetto' || a.type === 'claude') {
        // I progetti vivono in Kestra e funzionano sempre; l'app di Claude solo se il Capo la nomina (claude_ponte.js).
        const r = claudePonte.projectAction(db, a, { userText: ctx.userText || '', activeProject: ctx.project, nowIso: ctx.nowIso, ms: ctx.ms });
        if (!r) { out.failed.push(a.type); continue; }
        if (r.job) out.jobs.push(r.job);
        if (r.device) out.device.push(r.device);
        if (r.enter) out.entered = r.project;
      }
      else if (a.type === 'note_add') { if (!memory.remember(db, { module: 'note', text: a.text, description: 'note prese al volo dal Capo' }, ctx.nowIso)) { out.failed.push(a.type); continue; } }
      else if (a.type === 'done_reminder') agenda.doneReminder(db, a.id);
      else if (a.type === 'routine_add') { if (!routines.add(db, a, ctx.ms, ctx.tz)) { out.failed.push(a.type); continue; } }
      else if (a.type === 'routine_delete') { if (!routines.remove(db, a.id)) { out.failed.push(a.type); continue; } }
      else if (coder.CODE_ACTIONS.has(a.type)) out.code.push({ type: a.type, id: String(a.id || ''), request: String(a.request || '').trim().slice(0, 2000) });
      else if (ui.UI_ACTIONS.has(a.type)) { if (!ui.applyUiAction(db, a, ctx.nowIso)) { out.failed.push(a.type); continue; } out.ui = true; }
      else if (a.type === 'start_job') {
        // Frammento monco (deciso in handleChat, che sa se Kestra aveva appena fatto una domanda): niente compito a caso.
        if (ctx.ambiguous) continue;
        if (String(a.goal || '').trim()) out.jobs.push({ title: String(a.title || 'Compito').slice(0, 80), goal: String(a.goal).slice(0, 2000) });
      }
      else if (cooking.COOKING_ACTIONS.has(a.type)) { if (!cooking.apply(db, a, ctx.ms)) { out.failed.push(a.type); continue; } }
      else if (schede.SCHEDE_ACTIONS.has(a.type)) { if (!schede.applyAction(db, a, ctx.ms, ctx.tz).ok) { out.failed.push(a.type); continue; } }
      else if (a.type === 'live_card') { if (!jarvisCore.applyLiveCard(db, a, ctx.ms)) { out.failed.push(a.type); continue; } }
      else if (a.type === 'pc_action') {
        const target = String(a.target || a.name || a.url || '').trim();
        if (!target) { out.failed.push(a.type); continue; }
        devices.enqueueCommand(db, a.device || 'desktop', { kind: a.kind || 'open_app', target, args: a.args || '' }, ctx.ms);
      }
      else if (a.type === 'open_app') {
        // Eseguita dal telefono, non dal server: la inoltriamo così com'è.
        const name = String(a.name || '').trim().slice(0, 60);
        if (!name) continue;
        out.device.push({ type: 'open_app', name });
      } else if (a.type === 'show') {
        // Una grafica da mostrare: nell'app sotto la risposta e, col telefono in uso, sopra le altre app.
        const v = cleanVisual(a);
        if (!v) { out.failed.push(a.type); continue; }
        out.visual = v;
        out.device.push({ type: 'visual', data: v });
      } else if (a.type === 'call') {
        // La telefonata la fa il telefono, cercando il nome in rubrica.
        const name = String(a.name || a.number || '').trim().slice(0, 60);
        if (!name) { out.failed.push(a.type); continue; }
        out.device.push({ type: 'call', name });
      } else if (a.type === 'phone_task') {
        // Il telefono esegue l'obiettivo da solo, chiedendo al server una mossa alla volta.
        // Ignora phone_task generati per errore quando la richiesta riguarda funzioni interne di Jarvis (grafo, dieta, memoria).
        const goal = String(a.goal || '').trim().slice(0, 1000);
        if (!goal || (phone.INTERNAL_JARVIS_WORDS.test(goal) && !phone.isPhoneTarget(db, goal))) continue;
        out.device.push({ type: 'phone_task', goal });
      } else if (a.type === 'save_place') {
        // Le coordinate le conosce solo il telefono: salva lui la posizione attuale con questo nome.
        const name = String(a.name || '').trim().slice(0, 40);
        if (!name) continue;
        out.device.push({ type: 'save_place', name });
      } else if (a.type === 'forget_place') places.deletePlace(db, a.name);
      else if (a.type === 'open_url') {
        const url = String(a.url || '').trim().slice(0, 500);
        if (!/^https:\/\//i.test(url)) continue;
        out.device.push({ type: 'open_url', url });
      } else { out.failed.push(String(a.type)); continue; }
      out.applied.push(a.type);
      if (isReplayable(a.type)) replay.push(a);
    } catch (e) {
      out.failed.push(String(a.type));
      logEvent(db, ctx.nowIso, 'error', `azione ${a.type}: ${e.message}`);
    }
  }
  if (diary) {
    if (ctx.hadPhoto && !out.photoRequest) diary.pendingPhotoRequest = '';
    saveDiary(db, diary);
  }
  if ((db.swallowed || 0) > swallowed0 && replay.length) {
    out.unsaved = replay;
    if (Array.isArray(db.pendingReplay)) db.pendingReplay.push(...replay);
  }
  return out;
}

/** Azioni che si possono ripetere più tardi da /api/sync (diario, ricordi, promemoria, cucina): niente telefono né PC. */
export function isReplayable(type) {
  return (DIET_ACTIONS.has(type) && type !== 'request_photo') || cooking.COOKING_ACTIONS.has(type) || schede.SCHEDE_ACTIONS.has(type) ||
    ['remember', 'forget', 'add_reminder', 'done_reminder', 'shopping_add', 'shopping_done', 'calendar_add', 'note_add'].includes(type);
}

/**
 * Gestisce un messaggio dell'utente.
 * deps: { now, fetchFn, tz, defer(promise), startJob({title, goal}) }
 */
export function shouldUseLocalBrainTunnel(env, { proj = null, lessonEn = false, image = null, pdfBase64 = null, fileList = [], needsActions = false, userText = '', afterQuestion = false } = {}) {
  const url = String(env?.LOCAL_BRAIN_URL || '').trim();
  if (!url || !url.startsWith('https://')) return false;
  if (proj || lessonEn || image || pdfBase64 || fileList.length || needsActions) return false;
  // Il ponte riceve solo la frase, senza gli scambi di prima: una risposta a una domanda di Kestra o un seguito
  // ("Non e vero", "no avete", "sì", "e chi dovrebbe essere") lì non ha senso (backup 03/12: "Dimmi pure come posso
  // assisterti oggi!" a "Non e vero"). Questi vanno al cloud, che ha la conversazione.
  if (afterQuestion || isFollowUp(userText)) return false;
  const low = String(userText || '').toLowerCase();
  if (/(dieta|colazione|pranzo|cena|spuntino|calorie|peso|spesa|calendario|promemoria|meteo|video|musica|chiama|progetto|claude)/i.test(low)) {
    return false;
  }
  // Il modello locale riceve solo la frase: niente data, diario, agenda né elenco dei dispositivi. Debug PC 26/11 sera:
  // "dammi informazioni su oggi" → "Giorno 2023-12-21, 2110 kcal..." tutto inventato. Le domande sui dati veri vanno
  // al cloud, che li ha.
  if (LOCAL_NEEDS_DATA_RE.test(low)) return false;
  return true;
}

/** Frase che si capisce solo con quella prima: corta, o che riprende/contraddice la risposta precedente. */
export function isFollowUp(text) {
  const t = String(text || '').trim().toLowerCase();
  if (!t) return true;
  // Saluti e chiacchiere brevi ("come va", "ciao come stai?") restano al locale; una o due parole sole no.
  if (/^(?:ciao|ehi|hey|buon\w*|salve|come\s+(?:va|stai)|tutto\s+bene|grazie)\b/.test(t)) return false;
  if (t.split(/\s+/).length <= 2) return true;
  return /^(?:no|s[iì]|non|ma|e|è|ed|per[oò]|anche|invece|quindi|allora|ok|quello|quella|questo|questa|lui|lei|loro|chi\s+(?:è|e|dovrebbe)|perch[eé]|cio[eè]|intendo|intendevo|in\s+realt[aà]|alla\s+fine)(?=[\s,.!?]|$)/.test(t);
}

const LOCAL_NEEDS_DATA_RE = /\b(?:oggi|ieri|domani|stamattina|stasera|giornata|settimana|che\s+(?:ore|ora|giorno)|data\s+di\s+oggi|informazion\w*|riepilogo|resoconto|situazione|agenda|impegn\w*|appuntament\w*|allenament\w*|palestra|passi|mangiat\w*|kcal|proteine|notizie|news|pc|computer|telefono|app|apri|aprimi|chiudi|cerca|trova)\b/i;

/**
 * Risposta del modello locale che non si può dire così com'è (debug PC 26/11 sera):
 * - una data con un anno diverso da quello di oggi che il Capo non ha nominato (inventata: "Giorno 2023-12-21");
 * - un elenco lunghissimo di nomi ("Aggiornamento dei processi: Chrome, Teams, Discord, Steam, ..." a "come va").
 * In quei casi risponde il cloud, come se il PC fosse spento.
 */
export function localReplyLooksWrong(reply, userText = '', year = new Date().getFullYear()) {
  const r = String(reply || '');
  if (!r.trim()) return true;
  const asked = String(userText || '');
  for (const m of r.matchAll(/\b(20\d\d)\b/g)) {
    const y = Number(m[1]);
    if (Math.abs(y - Number(year)) >= 1 && !asked.includes(m[1])) return true;
  }
  const commas = (r.match(/,/g) || []).length;
  const words = r.split(/\s+/).filter(Boolean).length;
  if (commas >= 12 && commas / Math.max(1, words) > 0.25) return true;
  // Risposte che non rispondono (backup 03/12): "Non capisco completamente la tua richiesta, signore",
  // "Dimmi pure come posso assisterti oggi!", JSON o parentesi lette al Capo.
  if (/\b(?:non\s+capisco|puoi\s+chiarir|potresti\s+chiarir|come\s+posso\s+(?:assisterti|aiutarti)|in\s+cosa\s+posso)\b/i.test(r)) return true;
  if (/^\s*[{[]/.test(r)) return true;
  // Il controllo di onestà del cervello locale ("da qui non ho eseguito nessuna azione"): il Capo voleva un'azione,
  // quindi la frase va ai modelli cloud che la fanno davvero (backup 21/12: "Il ranzo e più su 250 call").
  if (LOCAL_GUARD_RE.test(r)) return true;
  return false;
}

const contentWords = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[^a-z0-9]+/).filter(w => w.length >= 4);
const numbersOf = (t) => (String(t || '').match(/\d+(?:[.,]\d+)?/g) || []).map(x => x.replace(',', '.'));
/**
 * La "voce" locale riferisce l'esito senza cambiarlo? Stessi numeri (nessuno perso, nessuno inventato), lunghezza
 * simile e le parole importanti dell'esito. Backup 03/12: "Ogni passo fa parte dei nostri obietti" al posto delle kcal,
 * "Ecco la seconda parte del pomodoro, circa 30 minuti di lavoro intenso", "parto subito verso il centro sportivo".
 */
export function voicedFaithful(voiced, operational) {
  const v = String(voiced || '').trim();
  const o = String(operational || '').trim();
  if (!v || !o) return false;
  if (/\bsignor[ei]\b/i.test(v)) return false;
  if (v.length > o.length * 1.6 + 80) return false;
  const on = numbersOf(o), vn = numbersOf(v);
  if (on.some(n => !vn.includes(n)) || vn.some(n => !on.includes(n))) return false;
  const ow = [...new Set(contentWords(o))];
  if (ow.length >= 3) {
    const vw = new Set(contentWords(v));
    const kept = ow.filter(w => vw.has(w) || [...vw].some(x => x.startsWith(w.slice(0, 5)))).length;
    if (kept / ow.length < 0.4) return false;
  }
  return true;
}

// Frase della guardia d'onestà di brain_server.honest_reply: detta dopo un'azione vera del cloud è una bugia al contrario.
export const LOCAL_GUARD_RE = /da qui non ho eseguito nessuna azione/i;

export async function tryLocalBrainTunnel(env, { text, deviceId = 'cloud', fetchFn = fetch, timeoutMs = 22000 } = {}) {
  const base = String(env?.LOCAL_BRAIN_URL || '').trim().replace(/\/+$/, '');
  if (!base || !base.startsWith('https://')) return null;
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
  const token = String(env?.JARVIS_TOKEN || '').trim();
  if (token) headers.Authorization = `Bearer ${token}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetchFn(`${base}/api/core/chat`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ message: text, device_id: deviceId }),
      signal: controller.signal,
    });
    if (!resp || !resp.ok) return null;
    const data = await resp.json();
    const reply = String(data?.reply || '').trim();
    if (!data?.ok || !reply) return null;
    const val = Number(data?.neuro?.axes?.valence ?? 0.2);
    return { reply, mood: val >= 0 ? 'calma' : 'tensione' };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Unica Voce: quando un modello operativo cloud esegue azioni (dieta, progetti, meteo, video, telefono),
 * fa consegnare la risposta finale da Kestra Locale (RTX 5070) così gli altri modelli restano solo operativi.
 */
export async function voiceThroughLocalBrain(env, { userText, operationalReply, actions = [], deviceId = 'cloud', fetchFn = fetch, timeoutMs = 15000 } = {}) {
  const base = String(env?.LOCAL_BRAIN_URL || '').trim();
  if (!base || !base.startsWith('https://') || !operationalReply) return null;
  const actTxt = actions.length ? `Azioni già eseguite: ${actions.join(', ')}. ` : '';
  const relayPrompt =
    `Il Capo ha chiesto: "${String(userText || '').slice(0, 300)}". ` +
    `${actTxt}Il modulo operativo ha già completato il lavoro con questo esito reale: ` +
    `"${String(operationalReply).slice(0, 800)}". ` +
    'Riferisci tu questo esito al Capo in italiano naturale, diretto e conciso (senza chiamare tool e senza inventare dati diversi).';
  return tryLocalBrainTunnel(env, { text: relayPrompt, deviceId, fetchFn, timeoutMs });
}

export async function handleChat(db, env, deps, { text, image = null, files = [], sessionId = 'main', source = 'app', followup = false, afterWake = false, media = false, inCall = false, clientId = '', deviceKind = '', deviceId = '' }) {
  const ms = deps.now();
  const tz = deps.tz;
  const today = todayOf(ms, tz);
  const nowIso = nowIsoOf(ms, tz);
  const fileList = Array.isArray(files) ? files.filter(f => f && f.name && typeof f.content === 'string') : [];
  const rawText = String(text || '').trim().slice(0, 4000);
  const userText = rawText || (image ? 'Guarda questa foto.' : (fileList.length ? `Analizza ${fileList.length === 1 ? 'questo file' : 'questi file'}: ${fileList.map(f => f.name).join(', ')}` : ''));
  if (!userText) return { reply: 'Non ho sentito nulla, Capo.', expectReply: true, card: '', photoRequest: null };
  // Con più PC i comandi nati da questa richiesta vanno al PC nominato o a quello da cui arriva (devices.pickDesktop).
  devices.noteRequest(db, userText, deviceKind === 'pc' ? deviceId : '', ms);

  // Conversazione aperta: frase sentita senza "Kestra". Se è la TV, la radio o qualcuno che parla con altri, silenzio.
  // Stesso filtro per la prima frase dopo il nome sentito dal modello "Kestra" del telefono: con la TV o un video
  // il nome può essere un falso allarme e la frase dopo è ancora la TV.
  // Solo con un video/musica sul telefono (media): senza, la 2.45 scartava anche richieste vere di Alessio
  // ("eccomi" e poi niente, 20/11). Con la TV nella stanza il nome sentito risponde come prima.
  // Eccezione (28/11, voto a Kestra): senza video sul telefono, una frase LUNGA che non è una richiesta ("sparano alla
  // famiglia e il testimone chiama ma David ha già avvisato suo padre...") è quasi sempre la TV: decide il modello.
  // Le frasi corte dopo il nome restano libere come prima (20/11).
  const tvNarrative = afterWake && !followup && !media && longNarrative(userText);
  if ((followup || (afterWake && media) || tvNarrative) && !image && !fileList.length) {
    const addressed = await isFollowupAddressed(db, env, deps, userText, sessionId, { afterWake: afterWake && !followup, media, inCall });
    if (!addressed) {
      const heard = kvGet(db, 'ignoredHeard', []);
      kvSet(db, 'ignoredHeard', [...heard.slice(-19), { at: nowIso, text: userText.slice(0, 200) }]);
      return { reply: '', ignored: true, expectReply: false, card: '', photoRequest: null, actions: [], device: [], touched: [], touchedLeaves: [] };
    }
  }

  // Automatismo proposto al comando precedente: si salva da solo se l'utente non si lamenta (niente "Ha funzionato?").
  flows.implicitSkillFeedback(db, sessionId, userText, ms);

  // Progetti (come i progetti di Claude): entrata, uscita, nuova chat, creazione a voce o da file.
  projects.migrateWorkspaces(db, nowIso, ms);
  let proj = sessionId === 'main' ? projects.getActive(db) : null;
  if (!proj && sessionId !== 'main') {
    const c = projects.chatBySession(db, sessionId);
    if (c) proj = { project: projects.getProject(db, c.project), chat: c };
  }
  const local = (reply, extra = {}) => {
    if (reply) { addMessage(db, proj?.chat.session || 'main', 'user', userText, nowIso, null); addMessage(db, proj?.chat.session || 'main', 'assistant', reply, nowIso, { model: 'jarvis-core' }); }
    return { reply, expectReply: false, card: '', visual: null, photoRequest: null, model: 'jarvis-core', switched: false, actions: [], device: [], layoutChanged: true, touched: ['progetti'], touchedLeaves: [], ...extra };
  };
  if (proj && PROJECT_EXIT_RE.test(userText)) {
    projects.exitProject(db);
    return local(`Sono uscita dal progetto "${proj.project.name}", Capo.`, { actions: ['project_exit'] });
  }
  if (proj && PROJECT_NEWCHAT_RE.test(userText)) {
    proj = projects.enterProject(db, proj.project.id, { newChat: true }, nowIso, ms);
    return local(`Nuova chat nel progetto "${proj.project.name}". Dimmi pure.`, { expectReply: true, actions: ['project_chat'] });
  }
  const openAsk = PROJECT_OPEN_RE.exec(userText) || (fileList.length ? PROJECT_CREATE_WITH_FILE_RE.exec(userText) : null);
  const wantsNew = !!openAsk && /^(?:crea|nuovo|fai|apri\s+un\s+nuovo)/i.test(openAsk[1]);
  if (openAsk && wantsNew && fileList.length) {
    // "Crea un progetto nuovo per l'inglese B2" con il PDF delle caratteristiche: il progetto nasce con
    // il PDF tra i file e, come istruzioni, il PDF stesso (prima il file veniva ignorato e il progetto non nasceva).
    const name = projectName(openAsk[2]);
    const pid = projects.createProject(db, { name }, nowIso, ms);
    proj = projects.enterProject(db, pid, {}, nowIso, ms);
    const saved = await projects.saveAttachments(db, env, deps.fetchFn, pid, fileList, nowIso);
    const ok = saved.filter(f => !f.failed);
    let note = '';
    if (ok.length) {
      const instr = await projects.instructionsFromDoc(db, env, deps.fetchFn, ok.map(f => f.text).join('\n\n'), { tz });
      if (instr) projects.updateProject(db, pid, { instructions: instr }, nowIso);
      note = ` Ho letto ${ok.map(f => f.name).join(', ')}: ${instr.length >= ok.reduce((n, f) => n + f.chars, 0) - 200 ? 'è diventato le istruzioni del progetto, parola per parola' : 'ne ho ricavato le istruzioni del progetto'}, e resta tra i file. Le trovi e le cambi nella scheda Progetti.`;
    } else note = ' Non sono riuscita a leggere il file: caricalo dalla scheda Progetti, oppure mandamelo di nuovo.';
    if (projects.isStudyProject(projects.getProject(db, pid))) note += ' Terrò il registro di lezioni, quiz ed errori. Dimmi "iniziamo" quando vuoi.';
    return local(`Ho creato il progetto "${name}" e ci sono dentro.${note}`, { expectReply: true, actions: ['project_create', ...(ok.length ? ['project_file'] : [])] });
  }
  if (openAsk && !fileList.length) {
    const found = wantsNew && /\bnuov[oa]\b/i.test(userText) ? null : projects.findByName(db, openAsk[2]);
    if (found) {
      proj = projects.enterProject(db, found.id, {}, nowIso, ms);
      return local(`Siamo nel progetto "${found.name}".`, { expectReply: true, actions: ['project_enter'] });
    }
    if (wantsNew) {
      const pid = projects.createProject(db, { name: projectName(openAsk[2]) }, nowIso, ms);
      proj = projects.enterProject(db, pid, {}, nowIso, ms);
      return local(`Ho creato il progetto "${proj.project.name}" e ci sono dentro. Dimmi le istruzioni, oppure carica i file dalla scheda Progetti.`, { expectReply: true, actions: ['project_create'] });
    }
    const names = db.all('SELECT name FROM projects ORDER BY updated DESC LIMIT 6').map(r => r.name);
    if (names.length) return local(`Non trovo quel progetto. Ho: ${names.join(', ')}.`, { expectReply: true });
  }
  if (/\b(?:attiva\s+(?:modalit[aà]\s+)?(?:progetto|workspace)|adattati\s+a\s+quest[oa]|usa(?:lo)?\s+come\s+(?:progetto|workspace|contesto\s+progetto)|apri\s+(?:un\s+)?workspace)\b/i.test(userText)) {
    const pdfB64 = fileList.find(f => f.encoding === 'base64' && /\.pdf$/i.test(f.name))?.content || null;
    const textJoined = fileList.filter(f => f.encoding !== 'base64').map(f => `=== ${f.name} ===\n${f.content}`).join('\n\n');
    const ws = await workspace.enterWorkspace(db, env, deps.fetchFn, {
      contextText: [userText, textJoined].filter(Boolean).join('\n\n'),
      pdfBase64: pdfB64,
      nowMs: ms,
      tz,
    });
    return local(`Ho creato il progetto "${ws.title}" con le sue istruzioni e il materiale tra i file. Per uscire di' "esci dal progetto".`, { actions: ['project_create'] });
  }
  if (/^\W*(?:(?:kestra|chestra)\W+)?riprova\s+(?:il\s+|l['’]\s*ultimo\s+)?compito\W*$/i.test(userText)) {
    const j = db.get("SELECT id, title FROM jobs WHERE status = 'failed' ORDER BY updated DESC LIMIT 1");
    if (!j) return local('Non ci sono compiti falliti da riprovare.');
    db.run("UPDATE jobs SET status = 'planning', steps = '[]', result = '', updated = ? WHERE id = ?", nowIso, j.id);
    deps.schedule?.(ms + 500);
    return local(`Riprovo "${j.title}". Ti avviso a lavoro finito.`, { actions: ['job_retry'], touched: ['compiti'] });
  }
  if (proj) sessionId = proj.chat.session;

  // Dentro un progetto i file allegati in chat diventano file del progetto (prima valevano per una sola risposta).
  // Se il progetto non ha ancora istruzioni, o il Capo dice che il file descrive il progetto, il file diventa le istruzioni.
  // Lezione di una lingua: una frase detta in inglese è un esercizio, non un comando (prima "breakfast… yogurt… kebab"
  // finiva nel diario come pasto e "Wicked up" diventava una nota).
  const lessonEn = !!proj && projects.isStudyProject(proj.project) && !image && projects.looksEnglish(userText);
  let projectFileNote = '';
  const projectFileActions = [];
  if (proj && (fileList.length || SPEC_AS_INSTR_RE.test(userText))) {
    let docs = [];
    if (fileList.length) {
      const saved = await projects.saveAttachments(db, env, deps.fetchFn, proj.project.id, fileList, nowIso);
      docs = saved.filter(f => !f.failed);
      // Il PDF letto una volta: anche questa risposta lo riceve come testo, senza rileggerlo.
      for (const f of docs) { const i = fileList.findIndex(x => x.name === f.name && x.encoding === 'base64'); if (i >= 0) fileList[i] = { name: f.name, content: f.text }; }
      if (docs.length) { projectFileActions.push('project_file'); projectFileNote = `I file ${docs.map(f => f.name).join(', ')} sono ora salvati tra i FILE DEL PROGETTO: li avrai anche nei prossimi messaggi.`; }
    } else {
      const last = db.get('SELECT name, content FROM project_files WHERE project = ? ORDER BY id DESC LIMIT 1', proj.project.id);
      if (last) docs = [{ name: last.name, text: last.content, chars: last.content.length }];
    }
    const asInstr = docs.length && (SPEC_AS_INSTR_RE.test(userText) || (!proj.project.instructions && SPEC_WORDS_RE.test(userText + ' ' + docs.map(f => f.name).join(' '))));
    if (asInstr) {
      const instr = await projects.instructionsFromDoc(db, env, deps.fetchFn, docs.map(f => f.text).join('\n\n'), { tz });
      if (instr) {
        proj = { ...proj, project: projects.updateProject(db, proj.project.id, { instructions: instr }, nowIso) };
        projectFileActions.push('project_instructions');
        projectFileNote += ` Il contenuto è diventato le ISTRUZIONI DEL PROGETTO (le vedi sotto): dillo al Capo in una frase e da ora seguile.`;
      }
    } else if (docs.length && !proj.project.instructions) {
      projectFileNote += ' Il progetto non ha ancora istruzioni: se questo file descrive come deve funzionare il progetto, chiedi al Capo se usarlo come istruzioni.';
    }
  }

  // "Informati sul progetto X su Claude": quello che il telefono ha letto diventa un file del progetto di Kestra,
  // così il progetto funziona anche senza l'app di Claude.
  if (!proj && !fileList.length) {
    const imported = claudePonte.importSeen(db, userText, nowIso, ms);
    if (imported) projectFileNote = `Quanto letto su Claude è ora salvato nel progetto di Kestra "${imported.name}" (file "Visto su Claude.txt"): dillo al Capo in mezza frase; da ora il progetto funziona anche senza l'app di Claude.`;
  }

  // Montaggio video (montaggio.js): "montami un video per TikTok…" va al tavolo di montaggio del PC, a zero token;
  // "pubblicalo su TikTok" dopo un video pronto lo carica l'agente del PC, che chiede conferma prima di Pubblica.
  if (!lessonEn && !image && !fileList.length) {
    const pub = montaggio.pubblica(db, userText, ms);
    if (pub) return local(pub.reply, { expectReply: !!pub.expectReply, actions: ['pc_action'], touched: ['montaggio'], layoutChanged: false });
    const brief = montaggio.richiesta(userText);
    if (brief) {
      const r = montaggio.avvia(db, brief, ms);
      return local(r.reply, { actions: r.ok ? ['pc_action'] : [], touched: ['montaggio'], layoutChanged: false });
    }
  }
  // "Fallo" / "preparamelo" dopo un compito proposto dal pensiero di fondo: parte il compito vero, con i modelli forti.
  if (!image && !fileList.length && PROPOSED_YES_RE.test(userText) && !phone.pendingContext(db, ms) && !devices.pendingPcQuestion(db, ms)) {
    const task = pensiero.takeProposedTask(db, ms);
    if (task) {
      deps.startJob?.({ title: task.slice(0, 60), goal: `${task}\n\n(Proposto da Kestra stessa ripensando alla situazione del Capo: fallo bene e completo, in italiano.)` });
      const r = local('Ci lavoro, Capo. Ti avviso quando è pronto.', { actions: ['start_job'], touched: ['compiti'] });
      return r;
    }
  }
  // Riflessi a zero token (riflessi.js): impegni in calendario, lista della spesa e note si segnano da soli
  // mentre il Capo parla, senza aspettare un "segnalo". Se la frase è solo questo, la risposta è immediata.
  // Le frasi inglesi di una lezione sono esercizi: non passano di qui.
  const rxScan = !lessonEn && !image && !fileList.length ? riflessi.scan(userText, ms, tz) : null;
  const rx = rxScan && riflessi.any(rxScan) ? riflessi.apply(db, rxScan, { ms, tz, nowIso }) : null;
  if (rx && rxScan.consumed && rx.lines.length) {
    const rxReply = rx.lines.join(' ');
    const rxTouched = [...new Set(rx.applied.map(a => a.startsWith('shopping') ? 'spesa' : a === 'note_add' ? 'note' : 'agenda').concat(rxScan.showList ? ['spesa'] : []))];
    addMessage(db, sessionId, 'user', userText, nowIso, null);
    addMessage(db, sessionId, 'assistant', rxReply, nowIso, { model: 'kestra-riflessi' });
    continuity.record(db, { ms, tz, sessionId, userText, reply: rxReply, applied: rx.applied, device: [], touched: rxTouched, expectReply: false });
    return {
      reply: rxReply, expectReply: false, card: '', visual: null, photoRequest: null, model: 'kestra-riflessi', switched: false,
      actions: rx.applied, device: [], tier: 'local', layoutChanged: false, touched: rxTouched, touchedLeaves: [],
      ...(rxScan.showList || rx.applied.some(a => a.startsWith('shopping')) ? { shopping: spesa.list(db) } : {}),
    };
  }
  // Mail o evento in attesa di conferma: "sì" lo esegue davvero (e si dice cosa è successo), "no" annulla.
  if (!image && !fileList.length) {
    const conf = await accounts.handleConfirmation(db, env, deps.fetchFn, userText, { ms, tz });
    if (conf) return local(conf.reply, { actions: conf.applied, touched: [], layoutChanged: false });
  }
  // Posta, agende e documenti collegati: vanno al modello con i dati veri, mai agli automatismi del PC/telefono.
  const accountTopic = (accounts.ACCOUNT_WORDS.test(userText) || accounts.DOC_WORDS.test(userText)) && accounts.hasAccounts(db);
  const wantsConnect = /\b(collega\w*|connett\w*|accesso diretto|accedi)\b/i.test(userText) && accounts.ACCOUNT_WORDS.test(userText);

  // Se l'utente chiede di ridurre, sistemare o pulire il grafo (es. "il grafo della dieta è troppo grande, riducilo"),
  // l'agente locale GraphAgent lo compatta subito, così l'operazione avviene davvero anche se il modello non emette clean_graph.
  const cleanCmd = agents.GraphAgent.detectCleanCommand(userText);
  if (cleanCmd) agents.GraphAgent.cleanBranch(db, cleanCmd.branch, cleanCmd.maxNodes);

  // 0. Auto-interrogazione autonoma a zero crediti (salvaguardia modelli, sorveglianza dispositivi, pulizia grafo).
  jarvisCore.selfInterrogate(db, env, ms, tz);

  // 1. JARVIS CORE (IA proprietaria interna): gestisce direttamente controllo multi-dispositivo (PC/Telefono), Antigravity, timer e diagnostica.
  // Schede statiche, cicliche (A/B/C) e storico carichi: apertura, domanda "quanto devo caricare?" e log a zero token.
  const schedaHit = (!image && !fileList.length && !lessonEn) ? schede.tryLocalCommand(db, userText, ms, tz) : null;
  if (schedaHit) return local(schedaHit.reply, { expectReply: !!schedaHit.expectReply, actions: schedaHit.actions, touched: schedaHit.touched || ['sport'], layoutChanged: false });
  // "No sono 120 cal", "Le patatine sono 150 cal": si correggono le kcal del pasto appena segnato, a zero token,
  // senza aggiungerne un altro e senza toccare i grammi (chat del 02-03/12).
  if (!image && !fileList.length && !lessonEn && !proj && ex.openIntent(db, ms)?.domain !== 'diario') {
    const dKc = loadDiary(db);
    const fix = kcalCorrectionTarget(dKc, userText, { nowIso });
    if (fix && applyKcalCorrection(fix)) {
      saveDiary(db, dKc);
      const what = fix.items.length === 1 ? `${fix.items[0].name}${fix.items[0].grams ? ` (${fix.items[0].grams} g)` : ''}` : fix.items.map(i => i.name).join(' e ');
      const sumKc = N.todaySummary(dKc, today);
      const tail = sumKc.remaining >= 0 ? `Oggi sei a ${sumKc.eaten} kcal, te ne restano ${sumKc.remaining}.` : `Oggi sei a ${sumKc.eaten} kcal, ${-sumKc.remaining} sopra il tuo obiettivo.`;
      return local(`Corretto, Capo: ${what} adesso ${fix.kcal} kcal. ${tail}`, { actions: ['update_meal'], touched: ['dieta'], layoutChanged: false, card: `Oggi ${sumKc.eaten} kcal · restano ${sumKc.remaining}` });
    }
  }
  // In cucina con le mani occupate: "avanti", "indietro", "ripeti" scorrono i passaggi senza chiamare un modello.
  const cookStep = (!image && !fileList.length && !lessonEn) ? cooking.voiceStep(db, userText, ms) : null;
  // Detto al PC ("apri prime video su helluva boss", "apri steam") senza nominare il telefono: si fa su quel PC,
  // subito dal nucleo locale (Alessio, 24/11: "deve sapere su quale dispositivo sto lavorando").
  const origin = dispositivo.originOf({ deviceKind, clientId, deviceId });
  const coreText = dispositivo.coreText(userText, origin, { isPcTarget: s => jarvisCore.isPcTarget(db, s), parseStreamingAsk: jarvisCore.parseStreamingAsk });
  const coreHit = cookStep
    ? { reply: cookStep, expectReply: true, actions: ['recipe_step'], device: [], touched: ['cucina'], touchedLeaves: [] }
    : (!image && !fileList.length && !lessonEn && !accountTopic && !wantsConnect) ? jarvisCore.handleCoreIntent(db, coreText, ms, env, sessionId, tz, origin) : null;
  if (coreHit) {
    if (coreHit.scheduleAt) deps.schedule?.(coreHit.scheduleAt);
    if (coreHit.reply) {
      addMessage(db, sessionId, 'user', userText, nowIso, null);
      addMessage(db, sessionId, 'assistant', coreHit.reply, nowIso, { model: 'jarvis-core', visual: coreHit.visual || undefined });
      jarvisCore.maybeLogLatentIssue(db, sessionId, userText, ms, tz);
    }
    if (coreHit.touched?.length) {
      kvSet(db, 'lastTouched', { at: nowIso + '#' + ms, touched: coreHit.touched, leaves: coreHit.touchedLeaves });
      memory.noteUse(db, coreHit.touched, ms);
    }
    if (coreHit.reply) continuity.record(db, { ms, tz, sessionId, userText, reply: coreHit.reply, applied: coreHit.actions || [], device: coreHit.device || [], touched: coreHit.touched || [], expectReply: !!coreHit.expectReply });
    let devActions = deviceKind === 'pc' ? (coreHit.device || []).filter(d => d.type !== 'visual') : (coreHit.device || []);
    const routed = dispositivo.routeDeviceToPc(db, devActions, origin, userText, ms);
    devActions = routed.device;
    if (routed.moved && !(coreHit.actions || []).includes('pc_action')) coreHit.actions = [...(coreHit.actions || []), 'pc_action'];
    return {
      reply: coreHit.reply, expectReply: !!coreHit.expectReply, card: '', visual: coreHit.visual || null,
      analysis: coreHit.analysis || null, video: coreHit.video || null, clientId, deviceKind,
      photoRequest: null, model: 'jarvis-core', switched: false, actions: coreHit.actions, device: devActions,
      tier: 'local', layoutChanged: false, touched: coreHit.touched, touchedLeaves: coreHit.touchedLeaves,
    };
  }

  // 1a-notizie. "Raccontami le notizie", "novità sulla moda", "cosa succede nel mondo": il notiziario
  // (fatti del giorno per categoria da Google News, raccontati da un modello gratuito). Le notizie su un
  // tema preciso ("notizie su Trump") restano alla ricerca normale più sotto.
  const askNews = !image && !fileList.length && !lessonEn ? notiziario.richiesta(userText) : null;
  if (askNews) {
    const r = await notiziario.racconto(db, env, { cat: askNews.cat, fetchFn: deps.fetchFn, now: deps.now, tz });
    const newsReply = r.testo;
    addMessage(db, sessionId, 'user', userText, nowIso, null);
    addMessage(db, sessionId, 'assistant', newsReply, nowIso, { model: r.model || 'jarvis-core' });
    continuity.record(db, { ms, tz, sessionId, userText, reply: newsReply, applied: ['notiziario'], device: [], touched: ['notizie'], expectReply: false });
    return {
      reply: newsReply, expectReply: false, card: '', visual: null, analysis: null, video: null, clientId, deviceKind,
      notiziario: { cat: askNews.cat }, photoRequest: null, model: r.model || 'jarvis-core', switched: false, actions: ['notiziario'], device: [],
      tier: r.model ? 'fast' : 'local', layoutChanged: false, touched: ['notizie'], touchedLeaves: [],
    };
  }

  // 1b. Player Video locale dentro Kestra (zero crediti LLM, zero navigazione schermo, MAI apre l'app esterna YouTube se non chiesta esplicitamente).
  const wantsExternalYt = /\b(?:nell['’]?\s*app\s+youtube|apri\s+l['’]?\s*app\s+youtube|fuori\s+da\s+kestra)\b/i.test(userText);
  // Dopo "apri YouTube" il player aspetta: la frase dopo (corta) è cosa vedere ("DOOM", "il trailer di Thunderbolts").
  const videoAsk = kvGet(db, 'videoAsk');
  const answersVideoAsk = !!videoAsk && ms - Number(videoAsk.at || 0) < 180_000 && !image && !fileList.length
    && userText.replace(/^\W*(?:ehi|ciao|ok)?\W*(?:kestra|chestra|jarvis)\W*/i, '').trim().split(/\s+/).length <= 8
    && !/\b(?:no|niente|lascia\s+stare|annulla|chiudi|telefono|pc|computer|calorie|pasto|promemoria|ricordami|chiama)\b/i.test(userText);
  if (videoAsk) kvSet(db, 'videoAsk', null);
  // Altri siti con un player incorporabile (TikTok, Instagram, Vimeo, Dailymotion…): un link incollato
  // o "video di X su TikTok" si apre nel player di Kestra come YouTube (Alessio, 24/11).
  const videoSite = videoSiti.siteOf(userText);
  const pastedVideo = !image && !fileList.length ? videoSiti.embedsIn(userText, 1)[0] : null;
  // "apri TikTok" da solo: il feed non si può incorporare, resta l'app (decide il modello come prima).
  const bareSite = !!videoSite && !pastedVideo && videoSiti.stripSite(userText.replace(/^\W*(?:ehi|ciao|ok)?\W*(?:kestra|chestra|jarvis)\W*/i, '')
    .replace(/\b(?:apri(?:mi)?|metti(?:mi)?|vai\s+su|avvia|l['’]?\s*app|app)\b/gi, ' ')).replace(/[^\p{L}\p{N}]+/gu, '').length < 2;
  const wantsVideoInApp = !bareSite && (answersVideoAsk || (!!pastedVideo && !jarvisCore.isPcTarget(db, userText)) || (!image && !fileList.length && !lessonEn && !wantsExternalYt && !jarvisCore.isPcTarget(db, userText)
    && !/\b(joytify|spotify|prime\s*video|netflix)\b/i.test(userText)
    && /\b(?:video|youtube|tutorial|trailer|clip|reels?|tik\s*tok)\b/i.test(userText)
    // Con un verbo ("metti un video di…") oppure frase corta ("video di thunderbolts", "un video di dubstep").
    && (/\b(?:apri(?:mi)?|metti(?:mi)?|riproduci|cerca(?:mi)?|fammi\s+vedere|vedere|guardare|mostra(?:mi)?|guarda|fai\s+partire|avvia)\b/i.test(userText)
      || userText.replace(/^\W*(?:ehi|ciao|ok)?\W*(?:kestra|chestra|jarvis)\W*/i, '').trim().split(/\s+/).length <= 7)));
  if (wantsVideoInApp) {
    const cleanVidQuery = userText
      .replace(/^\W*(?:ehi|ciao|ok)?\W*(?:kestra|chestra|jarvis)\W*/i, '')
      .replace(/\b(?:apri(?:mi)?|metti(?:mi)?|riproduci|cerca(?:mi)?|fammi\s+vedere|mostra(?:mi)?|guarda|fai\s+partire|avvia)\b/gi, ' ')
      .replace(/\b(?:qui|in\s+app|in\s+locale|dentro\s+kestra|sull['’]?hud|su\s+youtube|da\s+youtube|youtube|un\s+video|il\s+video|dei\s+video|video)\b/gi, ' ')
      .replace(/^(?:\s*(?:di|su|del|della|dello|dei|degli|delle|per|con)\b)+/i, '')
      .replace(/\s+/g, ' ').trim();
    const siteQuery = videoSite ? videoSiti.stripSite(cleanVidQuery).replace(/^(?:\s*(?:di|su|del|della|dei|delle|per|con)\b)+/i, '').trim() : '';
    // Solo "apri YouTube": niente app esterna e niente video a caso, si apre il player di Kestra pronto per cercare.
    const bare = !pastedVideo && (videoSite ? siteQuery : cleanVidQuery).replace(/[^\p{L}\p{N}]+/gu, '').length < 2;
    const vid = bare ? { open: true, videoId: null, query: '', results: [] }
      : pastedVideo ? await videoSiti.searchVideo(deps.fetchFn, userText, env)
      : videoSite ? await videoSiti.searchSiteVideo(deps.fetchFn, siteQuery, videoSite, env)
      : await web.searchYoutubeVideo(deps.fetchFn, cleanVidQuery, env);
    const video = { ...vid, clientId, updatedAt: ms };
    kvSet(db, 'latestVideo', video);
    if (bare) kvSet(db, 'videoAsk', { at: ms });
    const vidReply = bare ? 'Ti ho aperto il player di Kestra, Capo: cosa vuoi vedere?' : video.videoId
      ? `Apro "${video.title || cleanVidQuery || 'il video'}" direttamente nel player video dentro Kestra, Capo.`
      : `Non sono riuscita a trovare "${(videoSite ? siteQuery : cleanVidQuery) || 'il video'}" su ${videoSite ? videoSiti.SITES[videoSite].name : 'YouTube'} in questo momento, Capo: ti ho aperto il player con la ricerca, riprova o cambia le parole.`;
    addMessage(db, sessionId, 'user', userText, nowIso, null);
    addMessage(db, sessionId, 'assistant', vidReply, nowIso, { model: 'jarvis-core' });
    continuity.record(db, { ms, tz, sessionId, userText, reply: vidReply, applied: ['play_video'], device: [], touched: ['intrattenimento'], expectReply: false });
    return {
      reply: vidReply, expectReply: bare, card: '', visual: null, analysis: null, video, clientId, deviceKind,
      photoRequest: null, model: 'jarvis-core', switched: false, actions: ['play_video'], device: [],
      tier: 'local', layoutChanged: false, touched: ['intrattenimento'], touchedLeaves: [],
    };
  }

  // 1b-bis. Musica chiesta dal PC (o "sul PC" con l'HUD acceso): parte nel lettore dell'HUD in sottofondo,
  // senza aprire Chrome sopra quello su cui il Capo sta lavorando e senza toccare il telefono.
  const pcMusic = !image && !fileList.length && !lessonEn && hud.MUSIC_RE.test(userText)
    && !/\b(?:telefono|cellulare|joytify|spotify)\b/i.test(userText)
    && (deviceKind === 'pc' || (jarvisCore.isPcTarget(db, userText) && !!hud.pcFeed(db, ms)));
  if (pcMusic) {
    const q = hud.musicQuery(userText, ms);
    const found = await web.searchYoutubeVideo(deps.fetchFn, q, env);
    // Non sempre la stessa canzone: si salta quello passato da poco e, senza un titolo, si sceglie fra i primi.
    const recentMusic = kvGet(db, 'recentMusic', []);
    const fresh = (found.results || []).filter(r => r.videoId && !recentMusic.includes(r.videoId));
    const generic = hud.isGenericMusic(userText);
    const pickM = fresh.length ? fresh[generic ? Math.floor(ms / 1000) % Math.min(fresh.length, 6) : 0] : null;
    const vid = pickM ? { ...found, ...pickM } : found;
    if (vid.videoId) kvSet(db, 'recentMusic', [vid.videoId, ...recentMusic.filter(id => id !== vid.videoId)].slice(0, 15));
    const music = { ...vid, query: q, background: true, clientId, updatedAt: ms };
    // Dal programma del PC la manda all'HUD api.js; da un'altra finestra la si manda all'HUD se è acceso.
    const fromDesktop = String(clientId).startsWith('desktop');
    const feedTo = fromDesktop ? null : hud.pcFeed(db, ms);
    const toHud = !!feedTo;
    if (toHud) hud.push(db, feedTo, { type: 'music', video: music }, ms);
    const mReply = vid.videoId ? `Metto "${vid.title || q}" in sottofondo sul PC, Capo.` : `Non trovo "${q}" in questo momento, Capo: dimmi un titolo o un artista.`;
    addMessage(db, sessionId, 'user', userText, nowIso, null);
    addMessage(db, sessionId, 'assistant', mReply, nowIso, { model: 'jarvis-core' });
    return {
      reply: mReply, expectReply: false, card: '', visual: null, analysis: null, video: deviceKind === 'pc' && !toHud ? music : null, clientId, deviceKind,
      photoRequest: null, model: 'jarvis-core', switched: false, actions: ['play_music'], device: [],
      tier: 'local', layoutChanged: false, touched: ['intrattenimento'], touchedLeaves: [],
    };
  }

  // 1c. Risposta a una domanda dell'agente del PC ("Invio la mail a Marco. Procedo?" → "sì vai").
  const pcQ = !image && userText.split(/\s+/).length <= 6 ? devices.pendingPcQuestion(db, ms) : null;
  if (pcQ && /^\W*(?:s[iì]|ok|okay|vai|procedi|conferm\w*|fallo|certo|esatto|no|annulla|lascia\s+stare|fermati|stop)(?=[\s,.!]|$)/i.test(userText.replace(/^\W*(?:kestra|chestra)\W*/i, ''))) {
    const yes = !/^\W*(?:no|annulla|lascia\s+stare|fermati|stop)(?=[\s,.!]|$)/i.test(userText.replace(/^\W*(?:kestra|chestra)\W*/i, ''));
    devices.answerPcQuestion(db, yes, ms);
    const pcReply = yes ? 'Procedo sul PC, Capo.' : 'Va bene, mi fermo sul PC.';
    addMessage(db, sessionId, 'user', userText, nowIso, null);
    addMessage(db, sessionId, 'assistant', pcReply, nowIso, { model: 'jarvis-core' });
    return { reply: pcReply, expectReply: false, card: '', visual: null, photoRequest: null, model: 'jarvis-core', switched: false, actions: ['pc_action'], device: [], tier: 'local', layoutChanged: false, touched: ['automazioni'], touchedLeaves: [] };
  }

  // 2. Gatekeeper procedurale locale: attività già fatte sul telefono vanno in automatico, zero modelli esterni.
  const localHit = (lessonEn || accountTopic || wantsConnect) ? null : flows.gatekeepChat(db, userText, { hasImage: !!image || fileList.length > 0, hasPendingPhone: !!phone.pendingContext(db, ms) });
  if (localHit) {
    addMessage(db, sessionId, 'user', userText, nowIso, image ? { image: true } : null);
    addMessage(db, sessionId, 'assistant', localHit.reply, nowIso, { model: 'local-gatekeeper' });
    jarvisCore.maybeLogLatentIssue(db, sessionId, userText, ms, tz);
    if (localHit.device.some(d => d.type === 'phone_task')) kvSet(db, 'phonePending', null);
    const { touched, touchedLeaves } = agents.onLocalHit(db, userText, localHit, nowIso, ms);
    continuity.record(db, { ms, tz, sessionId, userText, reply: localHit.reply, applied: localHit.actions || [], device: localHit.device || [], touched: touched || [] });
    return {
      reply: localHit.reply, expectReply: false, card: '', visual: null, photoRequest: null,
      model: 'local-gatekeeper', switched: false, actions: localHit.actions, device: localHit.device,
      tier: 'local', layoutChanged: false, touched, touchedLeaves,
    };
  }

  const sess = session(db, sessionId);
  const diary = loadDiary(db);
  // Una foto chiesta e mai arrivata non tiene acceso il diario per sempre: dopo 3 ore si lascia perdere
  // (03/12: "per capire la quantità di patatine al tartufo" caricava la dieta anche per "Chrome" e "Mastodonte").
  if (diary.pendingPhotoRequest && !image) {
    const askedAt = Date.parse(String(diary.pendingPhotoAt || '').slice(0, 16) + ':00Z');
    const nowAt = Date.parse(String(nowIso).slice(0, 16) + ':00Z');
    if (!Number.isFinite(askedAt) || nowAt - askedAt > 3 * 3_600_000) {
      diary.pendingPhotoRequest = '';
      delete diary.pendingPhotoAt;
      try { saveDiary(db, diary); } catch { /* resta in memoria per questo giro */ }
    }
  }
  const webSources = [];

  // Moduli attivi: richiamati dal testo oppure ancora "caldi" dai turni precedenti.
  const sticky = Object.entries(sess.modules).filter(([, ttl]) => ttl > 0).map(([k]) => k);
  const recentMsgs = db.all('SELECT text FROM messages WHERE session = ? ORDER BY id DESC LIMIT 4', sessionId).map(r => r.text.slice(0, 250)).join(' ');
  const probe = userText + ' ' + recentMsgs;
  const dietOn = shouldLoadDiet(userText, recentMsgs, {
    image: !!image,
    lessonEn,
    stickyDieta: sticky.includes('dieta'),
    activeRecipeSession: !!diary.activeRecipeSession,
    pendingPhotoRequest: !!diary.pendingPhotoRequest,
  });
  const lastReply = db.get("SELECT text FROM messages WHERE session = ? AND role = 'assistant' ORDER BY id DESC LIMIT 1", sessionId)?.text || '';
  const afterQuestion = /\?/.test(lastReply.slice(-300)) || !!phone.pendingContext(db, ms);
  const ambiguousFragment = !image && !fileList.length && !lessonEn && isAmbiguousFragment(userText, { afterQuestion });
  const agendaOn = AGENDA_KEYWORDS.test(probe) || sticky.includes('agenda');
  // Esecutore affidabile (esecutore.js): il Capo vuole che qualcosa venga FATTO? Allora la richiesta va a un
  // modello cloud affidabile, l'effetto si controlla e, se non c'è, si riprova da soli invece di chiedere scusa.
  const lastUserMsg = db.get("SELECT text FROM messages WHERE session = ? AND role = 'user' ORDER BY id DESC LIMIT 1", sessionId)?.text || '';
  const intent = !lessonEn && !image && !fileList.length && !ambiguousFragment
    ? ex.intentOf(userText, { lastUser: lastUserMsg, open: ex.openIntent(db, ms) }) : null;
  // Impronta di significato del messaggio (Gemini, ~0,1 s, tetto 1,5 s): se manca si usa solo la ricerca per parole.
  const qvec = await semantic.embedQuery(env, deps.fetchFn, userText).catch(() => null);
  const recalled = memory.recall(db, probe, { sticky, qvec, recentSince: nowIsoOf(ms - 3 * 3_600_000, tz) });

  const history = db.all('SELECT role, text FROM messages WHERE session = ? AND id > ? ORDER BY id DESC LIMIT 14', sessionId, sess.summarized_upto).reverse();
  const mods = memory.listModules(db);
  const textFiles = fileList.filter(f => f.encoding !== 'base64');
  let pdfBase64 = fileList.find(f => f.encoding === 'base64' && /\.pdf$/i.test(f.name))?.content || null;
  let pdfExtractedText = '';
  if (pdfBase64) {
    const extracted = await router.readPdfWithGemini(env, deps.fetchFn, pdfBase64, `Estrai fedelmente tutto il testo contenuto in questo PDF (${userText}).`);
    if (extracted) {
      pdfExtractedText = extracted.slice(0, 32000);
      pdfBase64 = null; // testo estratto: ora può leggerlo qualsiasi modello!
    }
  }
  const projCtx = proj ? projects.projectContext(db, proj, probe) : null;
  const activeFocus = jarvisCore.getFocus(db, sessionId, ms);
  const navActive = jarvisCore.getNavMode(db, sessionId, ms);
  const focusLine = jarvisCore.focusPromptLine(db, sessionId, ms);
  const needDietHistory = HISTORY_DIET_RE.test(userText);
  const sportOnly = SPORT_WORDS.test(userText) && !/(mangi|pasto|pasti|colazione|pranzo|cena|spuntin|ricett|dispensa|frigo|cucin|spesa|ingredient|grammi|kcal|calori)/i.test(userText);
  const workoutPlan = !lessonEn ? loadWorkoutPlanMemories(db, userText, history) : null;
  const foodMath = dietOn && !sportOnly ? foodMathPrompt(userText, diary) : '';
  // Domande su fatti recenti: la ricerca parte subito, senza aspettare che il modello la chieda (le fonti vanno anche nell'HUD del PC).
  // Livello grafico (Alessio, 27/11): Kestra decide da sola che grafica serve (pagina con foto e link, istogramma,
  // andamento, torta, schema disegnato) e la costruisce dai dati veri, in parallelo alla ricerca.
  const vIntent = !lessonEn && !image && !pdfBase64 && !textFiles.length && !ambiguousFragment ? grafica.visualIntent(userText) : null;
  const [firstWeb, richVisual] = await Promise.all([
    web.WEB_WORDS.test(userText) && !WEATHER_WORDS.test(userText) ? web.search(env, deps.fetchFn, userText, today) : Promise.resolve(undefined),
    vIntent?.type === 'entity' ? grafica.entityPage(deps.fetchFn, vIntent).catch(() => null)
      : vIntent?.type === 'data' ? Promise.resolve(grafica.dataVisual(diary, vIntent, today))
        : Promise.resolve(null),
  ]);
  const richClean = richVisual ? cleanVisual(richVisual) : null;
  if (richClean?.sources) webSources.push(...richClean.sources);
  const visualRule = richClean ? grafica.pageBlock(richClean.kind === 'page' || richClean.kind === 'gallery' ? richClean : null)
      || `GRAFICO GIÀ A SCHERMO dai dati veri del diario (${richClean.title}): ${(richClean.items || []).map(i => `${i.label} ${i.value}`).join(', ')}. ${richClean.text || ''} Non aggiungere un'altra azione show: commenta in 1-2 frasi cosa si vede.`
    : vIntent?.type === 'diagram' ? grafica.DIAGRAM_RULE
      : vIntent?.type === 'entity' ? `NESSUNA SCHEDA: per "${vIntent.subject}" non ho trovato una voce affidabile con foto. NON dire di aver preparato schede o foto e NON inventare nomi: rispondi con quello che sai per certo o chiedi di precisare.`
        : '';
  webSources.unshift(...(firstWeb?.sources || []));
  const pageVideos = []; // video allegati alle pagine lette (read_url)
  // Istruzioni a moduli: solo i gruppi di azioni che servono a questo messaggio (o agli ultimi 2 scambi).
  // Se il Capo sta ripetendo una richiesta non fatta, il catalogo intero: meglio spendere token che sbagliare di nuovo.
  let actionGroups = intent?.redo ? null : selectActionGroups(userText, history.slice(-2).map(h => h.text).join('\n'), [
    ...(dietOn || image || schede.load(db).active ? ['dieta'] : []),
    ...(deviceKind === 'pc' || navActive || activeFocus ? ['dispositivi'] : []),
    ...(vIntent || richClean || cooking.contextLine(db) ? ['schermo'] : []),
  ]);
  // Chiede di FARE qualcosa ma nessun gruppo l'ha riconosciuto ("e fallo tu", "procedi"): catalogo intero.
  if (actionGroups && actionGroups.length === ALWAYS_GROUPS.length && (intent || ACTION_ASK.test(userText) || phone.DOING_WORDS.test(userText))) actionGroups = null;
  const parts = {
    core: CORE_PROMPT(diary.profile.name, nowHuman(ms, tz), actionGroups) + '\n\n' + mood.MOOD_PROMPT(mood.current(db, ms)) + (projCtx ? '\n\n' + projCtx.header : ''),
    coreLocal: LOCAL_CORE_PROMPT(diary.profile.name, nowHuman(ms, tz)) + (projCtx ? '\n\n' + projCtx.header : ''),
    brief: projCtx && !dietOn ? '' : dietBrief(diary, today),
    rules: [intent?.redo ? `RICHIESTA DA ESEGUIRE ADESSO (il Capo la sta ripetendo perché prima NON è stata fatta): «${intent.text.slice(0, 400)}». Mettila in "actions" ora.` : '', visualRule, deviceKind === 'pc' ? hud.PC_HUD_RULE : '', dispositivo.promptRule(origin), source === 'voice' ? VOICE_SHORT_RULE : '', ambiguousFragment ? 'FRAMMENTO BREVE O AMBIGUO: il messaggio contiene solo 1-2 parole senza una richiesta chiara (forse il microfono ha tagliato la frase). NON avviare start_job e NON inventare lezioni o piani: chiedi al Capo in una frase breve e naturale cosa intendeva dire.' : '', projectFileNote, focusLine, cooking.contextLine(db), (schede.SCHEDE_WORDS.test(userText) || schede.load(db).active) ? schede.schedePrompt(db) : '', dietOn ? DIET_RULES : '', foodMath, workoutPlan ? workoutPlan.rule : '', UI_WORDS.test(userText) ? ui.uiPrompt(ui.loadLayout(db)) : '', (UI_WORDS.test(userText) || CODE_WORDS.test(userText)) ? coder.codePrompt(env, db) : '', DEVICE_WORDS.test(userText) ? appsPrompt(db) : '', lessons.contextBlock(db, probe), initiative.NOTIF_WORDS.test(userText) ? initiative.notificationsContext(db) : '', (/\b(pc|computer|desktop|windows|dispositiv\w*)\b/i.test(userText) || activeFocus?.device === 'pc' || navActive) ? devices.devicesPrompt(db, ms) : '', phone.pendingContext(db, ms), smistamento.pendingContext(db, ms), (accountTopic || wantsConnect || accounts.ACCOUNT_WORDS.test(userText)) ? accounts.ACCOUNT_ACTIONS_PROMPT + '\n' + accounts.accountsPrompt(db) : '', accounts.pendingContext(db, ms), salute.HEART_WORDS.test(userText) ? salute.context(db, ms) : '', lessonEn ? '' : claudePonte.PROJECT_RULE + '\n' + claudePonte.contextBlock(db, userText), rx?.prompt || '', SHOP_CAL_WORDS.test(userText) ? spesa.context(db) + '\n' + calendario.context(db, ms, tz) : ''].filter(Boolean).join('\n\n'),
    blocks: [...(workoutPlan ? [workoutPlan.block] : []), ...(dietOn ? dietContext(diary, today, { compact: !needDietHistory, sportOnly }) : []), ...(projCtx ? projCtx.blocks : [])],
    memories: recalled.entries.slice(0, projCtx ? 8 : 12).map(m => `- [${m.id}] (${m.module}) ${m.text}`),
    moduleIndex: [mods.length ? 'MODULI DI MEMORIA ESISTENTI: ' + mods.map(m => `${m.name}${m.description ? ` (${m.description})` : ''} [${m.entries}]`).join('; ') : '',
      memory.topicsIndex(db, mods.map(m => m.name).slice(0, 30))].filter(Boolean).join('\n').slice(0, 1500),
    agenda: agendaOn ? [agenda.agendaContext(db, tz), calendario.context(db, ms, tz), routines.context(db)].filter(Boolean).join('\n') : '',
    weather: WEATHER_WORDS.test(userText) ? await weatherContext(db, deps.fetchFn, userText) : '',
    // Domande su fatti recenti: la ricerca parte subito, senza aspettare che il modello la chieda.
    web: firstWeb !== undefined ? web.webBlock(userText, firstWeb) : '',
    // Posta e agende collegate: lette subito quando la domanda è chiaramente su quello (un giro di modello in meno).
    accounts: accountTopic ? await accounts.prefetch(db, env, deps.fetchFn, userText, { ms, tz }) : '',
    summary: sess.summary,
    continuity: continuity.block(db, { ms, tz, sessionId, userText }),
    history,
    userText: `[${nowHuman(ms, tz)}${source === 'voice' ? ', a voce' : ''}] ${userText}` +
      (textFiles.length ? '\n\nFILE ALLEGATI DALL\'UTENTE:\n' + textFiles.map(f => `=== FILE: ${f.name} ===\n${f.content.slice(0, 24000)}`).join('\n\n') : '') +
      (pdfExtractedText ? `\n\nCONTENUTO ESTRATTO DAL PDF:\n${pdfExtractedText}` : ''),
    image,
    pdfBase64,
    report: {},
  };

  const storedUserText = fileList.length ? `[📎 ${fileList.map(f => f.name).join(', ')}] ${userText}` : userText;
  addMessage(db, sessionId, 'user', storedUserText, nowIso, image ? { image: true } : null);
  if (proj) projects.touchChat(db, sessionId, userText, nowIso);

  let result;
  let remembered = [];
  let topicHits = { modules: [], leaves: [] };
  // In un progetto con istruzioni o file (studio, tesi, lavoro) conta la qualità: modelli "smart", come in Claude.
  const projectSmart = !!projCtx && (!!proj.project.instructions || projCtx.report.files.length > 0 || projCtx.study);
  const tier = projectSmart && !image && !pdfBase64 ? 'smart' : router.classifyTier(userText, !!image || !!pdfBase64);
  // Richiesta che chiede di FARE qualcosa (PC, telefono, diario, agenda, sessioni): niente modelli lite,
  // che rispondono "ci penso io" senza mettere l'azione nel JSON.
  const needsActions = !!intent || ACTION_ASK.test(userText) || phone.DOING_WORDS.test(userText) || jarvisCore.isPcTarget(db, userText);
  // Le azioni sui dati non vanno al modello locale: a parole risponde bene, ma il 27/11 sera diceva "aggiunto"
  // senza mettere l'azione nel JSON (o la scriveva grezza). Per fare le cose servono i modelli che le fanno.
  const reliable = !!intent;
  // Lezione di inglese: mentre la tutor risponde, il revisore controlla la frase del Capo (revisore.js).
  const lessonCheck = lessonEn ? revisore.check(db, env, { text: userText, lastTutor: [...history].reverse().find(h => h.role === 'assistant')?.text || '', voice: source === 'voice', fetchFn: deps.fetchFn, now: deps.now, tz }).catch(() => null) : null;

  // Ponte Cloudflare Tunnel -> Cervello Unico locale (RTX 5070): se il PC fisso è acceso e LOCAL_BRAIN_URL è configurato,
  // risponde direttamente il modello locale con chimica sui layer; se il PC è spento ripiega subito sui modelli cloud.
  if (!vIntent && !dietOn && shouldUseLocalBrainTunnel(env, { proj, lessonEn, image, pdfBase64, fileList, needsActions, userText, afterQuestion })) {
    const tunnelRes = await tryLocalBrainTunnel(env, { text: userText, deviceId: deviceId || source || 'cloud', fetchFn: deps.fetchFn });
    if (tunnelRes?.reply) tunnelRes.reply = tidyReply(tunnelRes.reply);
    if (tunnelRes && tunnelRes.reply && !localReplyLooksWrong(tunnelRes.reply, userText, Number(today.slice(0, 4)))) {
      addMessage(db, sessionId, 'assistant', tunnelRes.reply, nowIso, { model: 'kestra-core-rtx5070' });
      return {
        reply: tunnelRes.reply,
        expectReply: tunnelRes.reply.endsWith('?'),
        card: '',
        visual: null,
        photoRequest: null,
        model: 'kestra-core-rtx5070',
        switched: false,
        actions: [],
        device: [],
        layoutChanged: false,
        touched: [],
        touchedLeaves: [],
        mood: tunnelRes.mood,
      };
    }
  }

  try {
    let res = await router.chat(db, env, {
      tier, needsVision: !!image || !!pdfBase64, preferKey: sess.model, needsActions, cloudOnly: reliable, maxTokens: 2000, temperature: LIVE_TEMPERATURE,
      build: (model) => buildMessages(model, parts), fetchFn: deps.fetchFn, now: deps.now, tz,
    });
    let parsed = parseReply(res.text);
    saveContextReport(db, { at: nowIso, session: sessionId, tier, project: projCtx?.report || null, recalled: recalled.entries.length, ...parts.report });
    // Ragionamento a più passi (passi.js): il modello chiede di cercare, leggere una pagina o aprire un cassetto
    // di memoria, oppure annuncia soltanto ("ti preparo la ricerca") senza fare niente. Eseguiamo il passo e gli
    // ridiamo la parola dicendogli di FINIRE, fino a MAX_ROUNDS volte. Le azioni dei giri prima non si perdono.
    let carried = [];
    const doneInfo = new Set();
    // Le promesse su telefono/PC e i lavori "in background" hanno già le loro reti di sicurezza più sotto
    // (l'azione viene aggiunta o diventa un compito vero): lì un annuncio non va trasformato in una risposta.
    const deviceWanted = !!phone.calleeOf(userText) || (phone.DOING_WORDS.test(userText) && phone.isPhoneTarget(db, userText)) || jarvisCore.isPcTarget(db, userText);
    const canAnnounce = (r) => !lessonEn && !deviceWanted && !LATER_RE.test(r) && !LOCAL_FILE_ASK_RE.test(userText);
    for (let round = 0; round < passi.MAX_ROUNDS; round++) {
      const { info, other } = passi.splitActions(parsed.actions);
      const fresh = info.filter(a => !doneInfo.has(passi.infoKey(a))).slice(0, 2);
      const announced = !info.length && canAnnounce(parsed.reply) && passi.isAnnounceOnly(parsed.reply, parsed.actions);
      if (!fresh.length && !announced) break;
      const found = [];
      for (const a of fresh) {
        doneInfo.add(passi.infoKey(a));
        found.push(passi.infoLabel(a));
        if (a.type === 'recall') {
          const have = new Set(parts.memories);
          const extra = memory.recallFor(db, { module: a.module, query: a.query || '' }, 15)
            .map(m => `- [${m.id}] (${m.module}) ${m.text}`).filter(l => !have.has(l));
          parts.memories = [...extra, ...parts.memories];
          if (!extra.length) parts.rules = [parts.rules, 'MEMORIA: il cassetto richiesto è vuoto o non esiste; rispondi con quello che sai senza inventare.'].filter(Boolean).join('\n\n');
          continue;
        }
        // Posta, agende e documenti collegati (accounts.js): letti davvero e ridati al modello.
        if (accounts.READ_TYPES.has(a.type)) {
          parts.accounts = [parts.accounts, ...await accounts.runReads(db, env, deps.fetchFn, [a], { ms, tz })].filter(Boolean).join('\n\n');
          continue;
        }
        const q = a.type === 'read_url' ? String(a.url || '') : String(a.query || userText);
        const got = a.type === 'read_url' ? await web.readUrl(deps.fetchFn, q) : await web.search(env, deps.fetchFn, q, today);
        if (got?.sources) webSources.push(...got.sources);
        if (got?.videos) pageVideos.push(...got.videos);
        parts.web = [parts.web, web.webBlock(q, got)].filter(Boolean).join('\n\n');
      }
      // Annuncio senza azione e nessun risultato web ancora: la ricerca la facciamo noi sulla domanda del Capo.
      if (announced && !parts.web && passi.wantsWeb(parsed.reply, userText) && !doneInfo.has('auto')) {
        doneInfo.add('auto');
        const got = await web.search(env, deps.fetchFn, userText, today);
        if (got?.sources) webSources.push(...got.sources);
        parts.web = web.webBlock(userText, got);
        found.push(`ricerca "${userText.slice(0, 80)}"`);
      }
      carried = passi.mergeActions(carried, other);
      const prevText = res.text;
      try {
        res = await router.chat(db, env, {
          tier, needsVision: !!image, preferKey: res.key, needsActions, cloudOnly: reliable, maxTokens: 2000, temperature: LIVE_TEMPERATURE,
          build: (model) => [...buildMessages(model, parts), { role: 'assistant', content: String(prevText).slice(0, 3000) },
            { role: 'user', content: passi.continuePrompt({ found, announced, round, last: round === passi.MAX_ROUNDS - 1, pending: carried }) }],
          fetchFn: deps.fetchFn, now: deps.now, tz,
        });
        parsed = parseReply(res.text);
      } catch {
        parsed = { ...parsed, reply: found.length ? 'Ho cercato, ma non riesco a elaborare i risultati in questo momento, Capo. Riprova tra un attimo.' : 'Non riesco a completare la risposta adesso, Capo. Riprova tra un attimo.', actions: [] };
        break;
      }
    }
    parsed.actions = passi.mergeActions(carried, parsed.actions);
    // Dopo tutti i passi resta solo un annuncio: meglio dirlo che lasciare il Capo in attesa di qualcosa che non arriva.
    if (canAnnounce(parsed.reply) && passi.isAnnounceOnly(parsed.reply, parsed.actions)) {
      logEvent(db, nowIso, 'error', `annuncio senza seguito dopo i passi: ${parsed.reply.slice(0, 120)}`);
      parsed = { ...parsed, reply: 'Non sono riuscita a completare la ricerca adesso, Capo. Me la richiedi tra un attimo o mi dai qualche dettaglio in più?', expectReply: true };
    }
    if (lessonEn) parsed.actions = parsed.actions.filter(a => a && !LESSON_BLOCKED.has(a.type) && !DIET_ACTIONS.has(a.type) && !(a.type === 'remember' && !projects.isProjectMemory(proj.project, a.module)));
    // Mail da inviare o eventi da mettere: mai subito, prima la conferma del Capo con i dettagli esatti.
    const writes = parsed.actions.filter(a => accounts.WRITE_TYPES.has(a?.type));
    // Mail o evento messi in attesa del "sì": la richiesta è presa in carico, l'esecutore non deve riprovarla.
    const accountQueued = writes.length > 0;
    parsed.actions = parsed.actions.filter(a => !accounts.READ_TYPES.has(a?.type) && !accounts.WRITE_TYPES.has(a?.type));
    if (writes.length) {
      const q = accounts.hasAccounts(db) ? accounts.queueWrite(db, writes[0], { ms, tz }) : { say: 'Per farlo devi prima collegare l\'account in Impostazioni › Account.' };
      parsed.reply = q.say;
      parsed.expectReply = true;
    }
    if (!lessonEn && !parsed.actions.some(a => a && a.type === 'remember')) {
      const explicitMem = agents.MemoryAgent.extractExplicit(userText);
      if (explicitMem) parsed.actions.push({ type: 'remember', module: explicitMem.module, text: explicitMem.text });
    }
    if (lessonCheck) {
      const errs = await lessonCheck;
      if (errs?.length) {
        const m = revisore.merge(parsed.reply, errs);
        if (m.added.length) parsed = { ...parsed, reply: m.reply };
        // I progressi si salvano anche se la tutor si dimentica project_log.
        if (!parsed.actions.some(a => a?.type === 'project_log' && (a.errors || a.mistakes))) parsed.actions.push({ type: 'project_log', kind: 'errore', topic: 'correzioni', text: userText.slice(0, 200), errors: errs.map(e => `${e.wrong} → ${e.right}`) });
      }
    }
    parsed = { ...parsed, actions: dispositivo.routeModelActions(parsed.actions, origin, userText, t => jarvisCore.isPcNamed(db, t)) };
    let done = applyActions(db, parsed.actions, { today, nowIso, ms, tz, hadPhoto: !!image, userText, ambiguous: ambiguousFragment, project: proj?.project || null, rxEvents: rx?.events || [] });
    // La grafica costruita dai dati veri vince su quella del modello (che potrebbe inventare nomi o numeri).
    const withRich = (d) => {
      if (!richClean) return d;
      d.visual = richClean;
      d.device = [...(d.device || []).filter(x => x.type !== 'visual'), { type: 'visual', data: richClean }];
      d.failed = (d.failed || []).filter(t => t !== 'show');
      if (!d.applied.includes('show')) d.applied.push('show');
      return d;
    };
    done = withRich(done);
    if (ambiguousFragment && (parsed.actions || []).some(x => x?.type === 'start_job')) {
      // Il compito non parte: la risposta non deve promettere un lavoro che non c'è.
      parsed = { ...parsed, reply: `Mi sa che ho sentito solo "${userText}", Capo: di cosa parliamo?`, expectReply: true };
    }
    // Quello che i riflessi hanno già fatto conta come fatto (controllo di onestà).
    if (rx?.applied.length) done.applied.push(...rx.applied);
    done.applied.push(...projectFileActions);
    // Correzione del Capo senza una regola dal modello: si impara comunque dallo scambio.
    if (lessons.CORRECTION_RE.test(userText) && !parsed.actions.some(a => a?.type === 'learn')) {
      const lastA = [...history].reverse().find(h => h.role === 'assistant');
      const lastU = [...history].reverse().find(h => h.role === 'user');
      // "No" in risposta a una domanda di Kestra è una risposta, non una correzione.
      const answeredNo = lastA && /\?\s*$/.test(lastA.text) && /^\W*no\b/i.test(userText);
      if (lastA && !answeredNo && userText.split(/\s+/).length >= 4) lessons.learnFromCorrection(db, { previousUser: lastU?.text, previousReply: lastA.text, correction: userText }, nowIso);
    }
    if (cleanCmd && !done.applied.includes('clean_graph')) done.applied.push('clean_graph');
    // Promesse di lavoro "più tardi" ("lo preparo in background, ti avviso") senza nulla che parta davvero.
    if (LATER_RE.test(parsed.reply) && !done.jobs.length && !done.code.length && !done.device.length) {
      if (image || fileList.length) {
        // Ha già foto o file davanti: deve rispondere adesso, non rimandare.
        try {
          const again = await router.chat(db, env, {
            tier, needsVision: !!image || !!pdfBase64, maxTokens: 2000, fetchFn: deps.fetchFn, now: deps.now, tz,
            build: (model) => [...buildMessages(model, parts), { role: 'assistant', content: res.text.slice(0, 3000) }, { role: 'user', content: NOW_PROMPT }],
          });
          const fixed = parseReply(again.text);
          if (fixed.parsed && !LATER_RE.test(fixed.reply)) {
            fixed.actions = dispositivo.routeModelActions(fixed.actions, origin, userText, t => jarvisCore.isPcNamed(db, t));
            const redo = applyActions(db, fixed.actions, { today, nowIso, ms, tz, hadPhoto: !!image, userText, ambiguous: ambiguousFragment, project: proj?.project || null });
            parsed = { ...fixed, topics: fixed.topics?.length ? fixed.topics : parsed.topics };
            done = redo;
          }
        } catch { /* resta la risposta, ma onesta qui sotto */ }
        if (LATER_RE.test(parsed.reply)) parsed = { ...parsed, reply: 'Non sono riuscita a finire l\'analisi adesso, Capo. Riprova a mandarmelo tra un attimo.' };
      } else if (FEATURE_RE.test(userText + ' ' + parsed.reply)) {
        // Una funzione nuova dell'app: niente promessa, la segna tra le migliorie richieste (visibili in Mente).
        noteImprovement(db, userText, nowIso);
        done.applied.push('note_improvement');
        parsed = { ...parsed, reply: `${parsed.reply.replace(LATER_SENTENCE_RE, '').trim()} Per ora non posso farlo da sola: l'ho segnato tra le migliorie richieste.`.trim() };
      } else if (!proj && LOCAL_FILE_ASK_RE.test(userText)) {
        // Dal cloud non può cercare file locali su telefono o PC: evita un job destinato a fallire.
        parsed = { ...parsed, reply: 'Non posso cercare file locali salvati sul telefono o sul PC dal cloud, Capo. Se me lo alleghi qui (o lo metti in un progetto) lo leggo subito.', expectReply: true, actions: [] };
      } else if (ambiguousFragment) {
        // Frammento di 1-2 parole senza richiesta chiara: mai avviare un compito in background a caso.
        parsed = { ...parsed, reply: `Mi sa che ho sentito solo "${userText}", Capo: di cosa parliamo?`, expectReply: true, actions: [] };
      } else {
        // Lavoro lungo: parte un compito vero in background, così l'avviso a fine lavoro arriva davvero.
        const recent = history.slice(-4).map(h => `${h.role === 'user' ? 'Utente' : 'Kestra'}: ${h.text}`).join('\n');
        done.jobs.push({ title: userText.slice(0, 60), goal: `${userText}\n\nContesto recente:\n${recent}`.slice(0, 2000) });
        done.applied.push('start_job');
      }
    }
    // Dice di averlo fatto ma nessuna azione è andata a buon fine: una seconda richiesta per avere le azioni vere.
    const nothing = (d) => !d.applied.length && !d.device.length && !d.jobs.length && !d.code.length;
    // Le richieste da eseguire sul telefono (chiamate, app) hanno la loro rete di sicurezza più sotto.
    const deviceAsk = !!phone.calleeOf(userText) || (phone.DOING_WORDS.test(userText) && phone.isPhoneTarget(db, userText));
    const rawPyDict = !parsed.parsed && /^\s*\{['"]reply['"]\s*:/.test(res.text);
    if (nothing(done) && (done.failed.length || parsed.truncated || rawPyDict || (CLAIM_WORDS.test(parsed.reply) && !deviceAsk))) {
      logEvent(db, nowIso, 'error', `azione dichiarata ma non eseguita (${done.failed.join(', ') || 'nessuna azione'}): ${parsed.reply.slice(0, 120)}`);
      let fixed = null;
      try {
        const again = await router.chat(db, env, {
          tier: 'smart', needsVision: !!image, needsActions: true, cloudOnly: reliable || !!res.local, avoid: [res.key], maxTokens: 2000, fetchFn: deps.fetchFn, now: deps.now, tz,
          build: (model) => [...buildMessages(model, parts), { role: 'assistant', content: res.text.slice(0, 3000) }, { role: 'user', content: REPAIR_PROMPT(done.failed) }],
        });
        fixed = parseReply(again.text);
      } catch { /* resta la risposta onesta qui sotto */ }
      const redo = fixed?.parsed ? applyActions(db, fixed.actions, { today, nowIso, ms, tz, hadPhoto: !!image, userText, ambiguous: ambiguousFragment, project: proj?.project || null }) : null;
      if (redo && (!nothing(redo) || !CLAIM_WORDS.test(fixed.reply))) {
        parsed = { ...fixed, topics: fixed.topics?.length ? fixed.topics : parsed.topics };
        done = redo;
      }
      else if (!intent) {
        parsed = { ...parsed, reply: 'Non sono riuscita a farlo davvero, Capo: non ho salvato né eseguito niente. Me lo ridici con i dettagli?', expectReply: true, card: '', actions: [] };
        mood.feel(db, 'confusione', 0.3, ms);
      }
    } else if (done.failed.length) {
      // Alcune azioni sono riuscite e altre no: lo dice chiaramente invece di far finta.
      // Il registro del progetto è contabilità interna: se non si scrive non si interrompe la lezione per dirlo.
      const shown = [...new Set(done.failed)].filter(t => !SILENT_FAILS.has(t));
      if (shown.length) parsed = { ...parsed, reply: `${parsed.reply} Attenzione però: non sono riuscito a ${shown.map(failLabel).join(' e a ')}.` };
      logEvent(db, nowIso, 'error', `azioni non riuscite: ${done.failed.join(', ')}`);
    }
    if (intent && !accountQueued) {
      const ctxA = { today, nowIso, ms, tz, hadPhoto: false, userText, ambiguous: false, project: proj?.project || null };
      const outcome = await ex.execute(db, env, deps, { intent, done, parsed, res, parts, ctx: ctxA, history,
        chatFn: router.chat, buildMessages, parseReply, applyActions, route: (acts) => dispositivo.routeModelActions(acts, origin, userText, t => jarvisCore.isPcNamed(db, t)) });
      done = outcome.done; parsed = outcome.parsed; if (outcome.key) res = { ...res, key: outcome.key };
      if (!outcome.ok) mood.feel(db, 'confusione', 0.3, ms);
    }
    // Solo azioni senza frase ({"add_meal":{...}}): la frase la scrive il server da quello che è successo davvero.
    if (!String(parsed.reply || '').trim()) {
      // Senza azioni e senza una richiesta da fare (es. solo '{"mood":...}' dopo "Chrome"): una domanda, non una scusa.
      parsed = { ...parsed, reply: nothing(done) ? (intent ? 'Non sono riuscita a farlo, Capo: dimmi cosa ti serve e lo rifaccio.' : 'Dimmi pure, Capo: cosa ti serve?') : ex.confirmLine(done, parsed.actions), expectReply: nothing(done) ? true : parsed.expectReply };
    }
    remembered = parsed.actions.filter(a => a && a.type === 'remember').map(a => memory.slug(a.module) || 'generale');
    const fallbackTopics = (!cleanCmd && (!parsed.topics || !parsed.topics.length) && !remembered.length && !recalled.active.length && !dietOn && !agendaOn)
      ? agents.GraphAgent.inferFallbackTopics(db, userText)
      : [];
    const mergedTopics = cleanCmd ? [] : [...(parsed.topics || []), ...fallbackTopics].slice(0, 4);
    topicHits = cleanCmd ? { modules: cleanCmd.branch !== 'all' ? [cleanCmd.branch] : [], leaves: [] } : memory.touchTopics(db, mergedTopics, nowIso);
    // Aggiorna la sotto-cartella di contesto attivo per mantenere coerenza tra turni senza appesantire il prompt.
    const pcAct = parsed.actions.find(a => a?.type === 'pc_action');
    const devAct = done.device?.[0];
    if (pcAct) {
      const tgt = String(pcAct.target || pcAct.name || pcAct.url || '').trim();
      jarvisCore.setFocus(db, sessionId, { domain: 'dispositivo', device: 'pc', target: tgt, action: String(pcAct.kind || 'azione') }, ms);
      const svc = tgt.replace(/^https?:\/\/(?:www\.)?/i, '').split(/[./\s]/)[0].toLowerCase();
      if (svc.length >= 3 && !flows.findMatchingSkill(db, userText, 'pc')) {
        const proposed = flows.proposeSkill(db, sessionId, {
          name: `${svc} su PC`,
          userText,
          service: svc,
          device: 'pc',
          defaults: { account: activeFocus?.profile || 'alexx cast' },
          steps: [{ kind: String(pcAct.kind || 'open_app'), target: tgt, args: pcAct.args || '', optional: false }, { kind: 'dynamic_media', param: 'media', optional: true }],
        }, ms);
        void proposed; // si conferma da solo al messaggio successivo (flows.implicitSkillFeedback)
      }
    } else if (devAct) {
      const tgt = String(devAct.name || devAct.url || devAct.goal || '').slice(0, 50);
      jarvisCore.setFocus(db, sessionId, { domain: 'dispositivo', device: 'telefono', target: tgt, action: devAct.type }, ms);
      const svc = tgt.replace(/^https?:\/\/(?:www\.)?/i, '').split(/[./\s]/)[0].toLowerCase();
      if (svc.length >= 3 && (devAct.type === 'open_app' || devAct.type === 'open_url') && !flows.findMatchingSkill(db, userText, 'telefono')) {
        const proposed = flows.proposeSkill(db, sessionId, {
          name: `${svc} su Telefono`,
          userText,
          service: svc,
          device: 'telefono',
          steps: [{ kind: devAct.type, target: devAct.url || devAct.name, optional: false }],
        }, ms);
        void proposed;
      }
    } else if (done.jobs?.length) {
      jarvisCore.setFocus(db, sessionId, { domain: 'progetti', device: null, target: done.jobs[0].title, action: 'progetto' }, ms);
    } else if (parsed.actions.some(a => DIET_ACTIONS.has(a?.type))) {
      jarvisCore.setFocus(db, sessionId, { domain: 'dieta', device: null, target: parsed.actions[0]?.meal || 'diario', action: parsed.actions[0]?.type || 'dieta' }, ms);
    } else if (parsed.actions.some(a => a?.type === 'add_reminder')) {
      jarvisCore.setFocus(db, sessionId, { domain: 'agenda', device: null, target: 'promemoria', action: 'agenda' }, ms);
    } else if (mergedTopics[0]?.topic) {
      jarvisCore.setFocus(db, sessionId, { domain: memory.slug(mergedTopics[0].area || 'generale') || 'generale', device: null, target: mergedTopics[0].topic, action: 'chat' }, ms);
    }
    if (parsed.mood) mood.feel(db, parsed.mood.emozione, parsed.mood.intensita, ms);
    // Ha promesso di farlo ma non ha messo l'azione: la aggiungiamo noi, così non resta una promessa a vuoto.
    const goal = userText.replace(/^\W*(ehi|ciao|ok)?\W*jarvis\W*/i, '').slice(0, 1000);
    const callee = phone.calleeOf(userText);
    if (!done.device.length && callee && phone.PROMISE_WORDS.test(parsed.reply)) {
      // "Chiamo Marcolino" senza l'azione: la telefonata parte lo stesso.
      done.device.push({ type: 'call', name: callee });
      done.applied.push('call');
    } else if (!done.device.length && phone.DOING_WORDS.test(userText) && phone.isPhoneTarget(db, userText) && phone.PROMISE_WORDS.test(parsed.reply)) {
      done.device.push({ type: 'phone_task', goal });
      done.applied.push('phone_task');
    } else if (done.device.length && done.device.every(d => d.type === 'open_app') && phone.INSIDE_WORDS.test(userText)) {
      // Ha solo aperto l'app ma l'utente voleva fare qualcosa dentro (mandare, cercare, mettere...).
      done.device = [{ type: 'phone_task', goal: `${goal} (app: ${done.device[0].name})` }];
      done.applied.push('phone_task');
    }
    // Rete di sicurezza per il PC: se l'utente o il modello parla di fare qualcosa sul PC/Ghideon/Gideon,
    // svuota sempre le azioni sul telefono (così non parte MAI sul telefono per errore) e invia il comando al PC.
    // Dal telefono serve il PC nominato davvero ("chrome" c'è anche sul telefono).
    const pcNamedFn = origin === 'phone' ? jarvisCore.isPcNamed : jarvisCore.isPcTarget;
    if (pcNamedFn(db, userText) || pcNamedFn(db, parsed.reply)) {
      done.device = [];
      if (!done.applied.includes('pc_action')) {
        const primeTitleM = /\b(?:apri|apro|cerca|cerco|metti|metto)\s+(.{2,60}?)\s+(?:su|in)\s+prime(?:\s+video)?\b/i.exec(userText + ' ' + parsed.reply);
        if (primeTitleM && primeTitleM[1]) {
          devices.enqueueCommand(db, 'desktop', { kind: 'open_url', target: `https://www.primevideo.com/search/ref=atv_nb_sbox?phrase=${encodeURIComponent(primeTitleM[1].trim())}` }, ms);
          done.applied.push('pc_action');
        } else if (/\b(scorro|scorri)\b/i.test(userText + ' ' + parsed.reply)) {
          const up = /\b(su|alto)\b/i.test(userText + ' ' + parsed.reply);
          devices.enqueueCommand(db, 'desktop', { kind: 'scroll', target: up ? 'up' : 'down' }, ms);
          done.applied.push('pc_action');
        } else if (/\b(chiudi|chiudo)\s+(?:subito\s+)?(?:google\s+chrome|chrome|edge|spotify|vscode|youtube|prime(?:\s+video)?)\b/i.test(userText + ' ' + parsed.reply)) {
          const mCls = /\b(?:chiudi|chiudo)\s+(?:subito\s+)?(google\s+chrome|chrome|edge|spotify|vscode|youtube|prime(?:\s+video)?)\b/i.exec(userText + ' ' + parsed.reply);
          const clsTarget = /chrome/i.test(mCls[1]) ? 'chrome' : mCls[1];
          devices.enqueueCommand(db, 'desktop', { kind: 'close_app', target: clsTarget }, ms);
          done.applied.push('pc_action');
        } else if (/\b(video|film|youtube|musica|canzon\w*)\b/i.test(userText) && /\b(fai\s+partire|fammi\s+partire|metti|riproduci|avvia|cerca)\b/i.test(userText)) {
          if (jarvisCore.dispatchPcPlayYoutube(db, userText, ms)) done.applied.push('pc_action');
        } else if (phone.INSIDE_WORDS.test(userText) || /\b(compila|leggimi\s+(?:lo\s+)?schermo|cosa\s+c'è\s+sullo\s+schermo|rinomina|sposta|salva)\b/i.test(userText)) {
          // Qualcosa DENTRO un programma del PC: lo fa l'agente del PC passo passo (legge la finestra, clicca, scrive).
          const goal = userText.replace(/^\W*(?:ehi|ciao|ok)?\W*(?:kestra|chestra|jarvis)\W*/i, '').trim();
          if (devices.enqueueCommand(db, 'desktop', { kind: 'task', target: goal }, ms)) done.applied.push('pc_action');
        } else {
          const mApp = /\b(?:apri|apro|avvia|avvio|eseguo\s+l'apertura\s+di)\s+(?:l'app\s+|il\s+programma\s+)?([a-z0-9]+)/i.exec(userText + ' ' + parsed.reply);
          if (mApp) {
            jarvisCore.dispatchPcOpen(db, mApp[1], ms);
            done.applied.push('pc_action');
          }
        }
      }
    }
    // Scheda di allenamento richiesta ("dimmi la scheda C", "aprimi la finestra con tutti gli esercizi"):
    // garantisce che la finestra checklist si apra sempre con TUTTI gli esercizi salvati e che nessuno venga dimenticato nella risposta.
    if (workoutPlan) {
      const exList = workoutPlan.items.length
        ? workoutPlan.items
        : parseWorkoutExercises(parsed.reply, workoutPlan.dayCode);
      if (exList.length) {
        if (!done.applied.includes('live_card')) {
          jarvisCore.applyLiveCard(db, {
            op: 'set',
            id: 'workout-today',
            kind: 'checklist',
            title: workoutPlan.title,
            subtitle: `${exList.length} esercizi in programma`,
            badge: 'Palestra',
            items: exList.map(label => ({ label, done: false })),
          }, ms);
          done.applied.push('live_card');
        }
        const lowReply = String(parsed.reply || '').toLowerCase();
        const missing = workoutPlan.items.filter(it => {
          const head = it.toLowerCase().replace(/[^a-zàèéìòóù\s]/g, ' ').trim().split(/\s+/).filter(w => w.length >= 4)[0];
          return head && !lowReply.includes(head);
        });
        if (missing.length) {
          parsed = { ...parsed, reply: `${parsed.reply.trim()}\n\nScheda completa (${workoutPlan.title}): ${workoutPlan.items.join(' · ')}.` };
        }
      }
    }
    // Notizie o diagnostiche chieste a voce/chat: se il modello non ha già creato una grafica "show",
    // costruisce in automatico la scheda in sovraimpressione (visual overlay) con i punti principali.
    done = withRich(done);
    // Ha detto "ecco la scheda con le foto" ma a schermo non c'è niente (chat del 27/11): lo dice onestamente.
    parsed = { ...parsed, reply: grafica.honestVisualReply(parsed.reply, done.visual) };
    if (!done.visual && /\b(notizi\w*|news|novit[aà]|ultim'ora|giornale|cronaca|attualit[aà]|diagnostic\w*)\b/i.test(userText) && parsed.reply) {
      const bullets = parsed.reply
        .split(/(?:\.\s+|\n+|;\s+)/)
        .map(s => s.replace(/^(?:certamente|subito|ecco|signore)[,\s]*/gi, '').trim())
        .filter(s => s.length >= 12)
        .slice(0, 5)
        .map(s => ({ label: s.slice(0, 40), value: '' }));
      if (bullets.length) {
        done.visual = { kind: 'list', title: 'Notizie in Sovraimpressione', seconds: 18, items: bullets, text: parsed.reply.slice(0, 260) };
        done.device.push({ type: 'visual', data: done.visual });
        done.applied.push('show');
      }
    }
    // Video in-app dentro Kestra: se l'utente chiede di vedere/aprire un video (e non sul PC),
    // cerca direttamente il video via HTTP (zero navigazione schermo!) e apre il player integrato nell'HUD.
    const inAppVidM = !jarvisCore.isPcTarget(db, userText)
      ? /\b(?:fammi\s+vedere|mostra(?:mi)?|apri(?:mi)?|metti(?:mi)?|riproduci)\s+(?:qui\s+|in\s+app\s+|dentro\s+kestra\s+|sull['’]?hud\s+)?(?:un\s+|il\s+)?video\s+(?:di\s+|su\s+|del\s+|della\s+)?(.{2,100})/i.exec(userText)
      : null;
    // Rete di sicurezza (chat reali del 23/11: "video su doomsday", "video di thunderbolts" aprivano l'app YouTube):
    // se il modello prova ad aprire YouTube sul telefono, il video si apre invece nel player di Kestra,
    // a meno che il Capo non abbia chiesto proprio l'app esterna o il PC.
    const ytDevice = (done.device || []).find(d => (d.type === 'open_app' && /you\s*tube/i.test(d.name || ''))
      || (d.type === 'phone_task' && /you\s*tube/i.test(d.goal || '')) || (d.type === 'open_url' && /youtu\.?be/i.test(d.url || '')));
    const externalYt = /\b(?:nell['’]?\s*app\s+(?:di\s+)?youtube|apri\s+l['’]?\s*app\s+(?:di\s+)?youtube|fuori\s+da\s+kestra)\b/i.test(userText);
    if ((inAppVidM?.[1] || (ytDevice && !externalYt)) && !jarvisCore.isPcTarget(db, userText) && deviceKind !== 'pc') {
      const fromGoal = String(ytDevice?.goal || ytDevice?.url || '')
        .replace(/https?:\/\/\S+/g, ' ')
        .replace(/\b(?:apri|apro|cerca|cerco|avvia|avvio|riproduci|metti|tocca|il|la|lo|e|primo|risultato|app|youtube|su|in|video|di)\b/gi, ' ')
        .replace(/[^\p{L}\p{N}' ]+/gu, ' ').replace(/\s+/g, ' ').trim();
      const fromUser = userText.replace(/^\W*(?:ehi|ciao|ok)?\W*(?:kestra|chestra|jarvis)\W*/i, '')
        .replace(/\b(?:voglio|vedere|guardare|apri(?:mi)?|metti(?:mi)?|riproduci|fammi|mostra(?:mi)?|cerca(?:mi)?|un|il|lo|la|video|youtube|su|di|del|della|proprio|solo)\b/gi, ' ')
        .replace(/\s+/g, ' ').trim();
      const q = (inAppVidM?.[1] || fromGoal || fromUser || userText).trim();
      const vid = await web.searchYoutubeVideo(deps.fetchFn, q, env);
      done.video = { ...vid, clientId, updatedAt: ms };
      kvSet(db, 'latestVideo', done.video);
      done.device = (done.device || []).filter(d => d !== ytDevice && d.type !== 'phone_task');
      if (!done.applied.includes('play_video')) done.applied.push('play_video');
      if (ytDevice) {
        parsed = { ...parsed, reply: vid.videoId
          ? `Ti apro "${vid.title || q}" qui nel player di Kestra, Capo.`
          : `Non ho trovato "${q}" su YouTube in questo momento, Capo: riprova con altre parole.` };
      }
    }
    if (deviceKind === 'pc') {
      done.device = (done.device || []).filter(d => d.type !== 'visual');
    }
    {
      // Detto al PC senza nominare il telefono: apri app, siti e compiti si fanno sul PC.
      const routed = dispositivo.routeDeviceToPc(db, done.device, origin, userText, ms);
      done.device = routed.device;
      if (routed.moved && !done.applied.includes('pc_action')) done.applied.push('pc_action');
    }
    // Notizie, studio e spiegazioni: i video allegati alle fonti (o, se mancano, quelli più pertinenti su YouTube)
    // si aprono da soli nel player di Kestra (Alessio, 24/11). Mai su un'altra pagina web.
    if (!done.video && !lessonEn && !image && !(done.device || []).some(d => d.type !== 'visual') && (RELATED_VIDEO_RE.test(userText) || pageVideos.length || webSources.some(src => web.videoIdsIn(src.url).length))) {
      try {
        const ids = [...new Set([...pageVideos, ...webSources.flatMap(src => web.videoIdsIn(src.url))])].slice(0, 6);
        let rel = null;
        if (ids.length) {
          const first = await web.searchYoutubeVideo(deps.fetchFn, `https://youtu.be/${ids[0]}`, env);
          rel = { ...first, results: ids.map(id => web.ytItem(id, id === ids[0] ? first.title : '')), from: 'fonti' };
        } else if (RELATED_VIDEO_RE.test(userText)) {
          const topic = relatedVideoQuery(userText);
          if (topic) rel = await web.searchYoutubeVideo(deps.fetchFn, topic, env);
        }
        if (rel?.videoId) {
          done.video = { ...rel, clientId, updatedAt: ms, related: true };
          kvSet(db, 'latestVideo', done.video);
          if (!done.applied.includes('play_video')) done.applied.push('play_video');
        }
      } catch { /* senza video la risposta resta valida */ }
    }
    const autoLeaves = [];
    if (done.device.some(d => d.type === 'phone_task')) {
      // Risposta a un messaggio in attesa: il "rispondi" del Capo vale come conferma, il telefono non la richiede.
      smistamento.approveFromChat(db, userText, done.device.filter(d => d.type === 'phone_task').map(d => d.goal), ms);
      kvSet(db, 'phonePending', null);
      agents.FlowAgent.prune(db);
      for (const d of done.device) {
        if (d.type === 'phone_task' && d.goal) {
          kvSet(db, 'lastPhoneGoal', d.goal);
          const reg = flows.registerAutoGoal(db, d.goal, ms);
          if (reg) autoLeaves.push('f:' + reg.id);
        }
      }
    }
    if (!done.jobs.length) {
      const autoProj = jarvisCore.detectComplexProject(userText);
      if (autoProj) { done.jobs.push(autoProj); done.applied.push('start_job'); }
    }
    for (const j of done.jobs) deps.startJob?.(proj && !j.project ? { ...j, project: proj.project.id } : j);
    for (const c of done.code) {
      try {
        if (!coder.enabled(env)) { done.applied.push('code_disabled'); continue; }
        if (c.type === 'code_change' && c.request) { const id = coder.propose(db, c.request, deps.now(), tz); const w = coder.work(db, env, deps, id); if (deps.defer) deps.defer(w); else await w; }
        else if (c.type === 'code_approve') await coder.approve(db, env, deps, c.id);
        else if (c.type === 'code_discard') await coder.discard(db, env, deps, c.id);
        else if (c.type === 'code_revert') await coder.revert(db, env, deps, c.id);
        done.applied.push(c.type);
      } catch (e) { logEvent(db, nowIso, 'error', `${c.type}: ${e.message}`); }
    }
    const keepListening = !!(navActive || done.applied.includes('pc_action') || done.device.some(d => d.type === 'phone_task' || d.type === 'open_app')) && !parsed.actions.some(a => a?.kind === 'play_youtube');
    if (done.applied.includes('pc_action') && !parsed.actions.some(a => a?.kind === 'play_youtube')) jarvisCore.setNavMode(db, sessionId, true, 'pc', ms);
    // Totali del giorno calcolati dal diario, mai dal modello (23/11: "cena a 2202 kcal" e un minuto dopo "1452").
    const DIARY_TOTAL_ACTIONS = ['add_meal', 'update_meal', 'delete_meal', 'add_activity', 'update_activity', 'delete_activity', 'set_steps'];
    if (done.applied.some(a => DIARY_TOTAL_ACTIONS.includes(a))) {
      try {
        const sum = N.todaySummary(loadDiary(db), today);
        parsed = { ...parsed, reply: realTotalsReply(parsed.reply, sum, { force: intent?.domain === 'diario' }), card: parsed.card || `Oggi ${sum.eaten} kcal · restano ${sum.remaining} · bruciate ${sum.burned}` };
      } catch { /* diario incompleto: resta la frase del modello */ }
    }
    result = { reply: tidyReply(parsed.reply), expectReply: parsed.expectReply || keepListening, card: parsed.card, visual: done.visual || null, video: done.video || null, analysis: done.analysis || null, sources: webSources.slice(0, 4), clientId, deviceKind, photoRequest: done.photoRequest, model: res.key, switched: res.switched, actions: done.applied, device: done.device, tier, layoutChanged: !!done.ui, rememberedIds: done.rememberedIds, autoLeaves };
    // Unica Voce: se la RTX 5070 è accesa via tunnel, i modelli cloud restano solo operativi
    // e la risposta finale al Capo passa sempre da Kestra Locale (tranne lezioni B2 strette).
    if (!lessonEn && !intent && !res.local && String(env?.LOCAL_BRAIN_URL || '').startsWith('https://')) {
      const voiced = await voiceThroughLocalBrain(env, {
        userText,
        operationalReply: result.reply,
        actions: result.actions,
        deviceId: deviceId || source || 'cloud',
        fetchFn: deps.fetchFn,
      });
      // La "voce" locale riformula l'esito vero: se ci mette date o elenchi inventati si tiene l'esito com'era.
      // Il cervello del PC non ha eseguito lui l'azione: la sua guardia d'onestà ("non è salvato niente") qui è falsa.
      if (voiced && voiced.reply && !LOCAL_GUARD_RE.test(voiced.reply) && !localReplyLooksWrong(voiced.reply, `${userText} ${result.reply}`, Number(today.slice(0, 4)))
        && voicedFaithful(voiced.reply, result.reply)) {
        result.reply = tidyReply(voiced.reply);
        result.model = 'kestra-core-rtx5070';
      }
    }
    sess.model = res.key;
  } catch (e) {
    logEvent(db, nowIso, 'error', `chat: ${e.message} ${(e.tried || []).join(' | ')}`);
    mood.feel(db, 'frustrazione', 0.3, ms);
    result = { reply: e.tried ? e.message : 'Si è verificato un problema interno, signore. Riprovi tra poco.', expectReply: false, card: '', photoRequest: null, model: '', switched: false, actions: [], device: [], error: true };
  }

  addMessage(db, sessionId, 'assistant', result.reply, nowIso, { model: result.model, card: result.card || undefined, visual: result.visual || undefined });
  jarvisCore.maybeLogLatentIssue(db, sessionId, userText, ms, tz);
  // Cosa ha "acceso" questo scambio: la sfera illumina questi rami e foglie.
  const touched = new Set(recalled.active);
  if (dietOn) touched.add(SPORT_WORDS.test(userText) ? 'sport' : 'dieta');
  if (agendaOn) touched.add('agenda');
  for (const r of remembered) touched.add(r);
  for (const m of topicHits.modules) touched.add(m);
  if ((result.actions || []).includes('start_job')) touched.add('compiti');
  if ((result.device || []).some(d => d.type === 'phone_task')) touched.add('automazioni');
  result.touched = [...touched];
  result.touchedLeaves = [...new Set([...topicHits.leaves, ...(result.rememberedIds || []).map(id => 'm:' + id), ...(result.autoLeaves || []), ...recalled.entries.map(m => 'm:' + m.id)])];
  kvSet(db, 'lastTouched', { at: nowIso + '#' + ms, touched: result.touched, leaves: result.touchedLeaves });
  if (!result.error) continuity.record(db, { ms, tz, sessionId, chatTitle: proj ? `${proj.project.name}${proj.chat?.title ? ' › ' + proj.chat.title : ''}` : '', userText, reply: result.reply, applied: result.actions || [], device: result.device || [], touched: result.touched, expectReply: result.expectReply });
  // Il pensiero di fondo rilegge questo scambio tra un paio di minuti (impegni o spese sfuggiti ai riflessi).
  if (!result.error && !lessonEn) deps.schedule?.(ms + 2 * 60_000);
  memory.markUsed(db, recalled.entries.map(m => m.id), nowIso);
  memory.noteUse(db, result.touched, ms);

  // Aggiorna i moduli "caldi" della sessione.
  const next = {};
  for (const [k, ttl] of Object.entries(sess.modules)) if (ttl > 1) next[k] = ttl - 1;
  if (dietOn && (DIET_KEYWORDS.test(userText) || image || result.actions.some(a => DIET_ACTIONS.has(a)))) next.dieta = STICKY_TURNS;
  if (agendaOn && AGENDA_KEYWORDS.test(userText)) next.agenda = STICKY_TURNS;
  for (const m of recalled.active) next[m] = STICKY_TURNS;
  db.run('UPDATE sessions SET model = ?, modules = ?, updated = ? WHERE id = ?', sess.model, JSON.stringify(next), nowIso, sessionId);

  // Impronte dei ricordi nuovi, in background: non rallenta la risposta.
  deps.defer?.(semantic.backfill(db, env, deps.fetchFn, 10).catch(() => 0));
  const pending = summarizeIfNeeded(db, env, deps, sessionId);
  if (deps.defer) deps.defer(pending); else await pending;
  return result;
}

/** Comprime i messaggi più vecchi in un riassunto, così la sessione non cresce all'infinito. */
export async function summarizeIfNeeded(db, env, deps, sessionId) {
  try {
    const sess = session(db, sessionId);
    const rows = db.all('SELECT id, role, text FROM messages WHERE session = ? AND id > ? ORDER BY id', sessionId, sess.summarized_upto);
    if (rows.length <= SUMMARIZE_AFTER) return false;
    const old = rows.slice(0, rows.length - KEEP_VERBATIM);
    const transcript = old.map(m => `${m.role === 'user' ? 'Utente' : 'Jarvis'}: ${m.text}`).join('\n').slice(0, 24000);
    const res = await router.chat(db, env, {
      tier: 'fast', maxTokens: 500, fetchFn: deps.fetchFn, now: deps.now, tz: deps.tz,
      build: () => [
        { role: 'system', content: 'Riassumi conversazioni in italiano, in modo fedele e compatto (massimo 180 parole). Conserva decisioni, richieste rimaste aperte, preferenze e fatti utili; ometti i convenevoli. Rispondi solo con il riassunto.' },
        { role: 'user', content: `RIASSUNTO PRECEDENTE:\n${sess.summary || '(nessuno)'}\n\nNUOVI MESSAGGI:\n${transcript}\n\nScrivi il riassunto aggiornato.` },
      ],
    });
    db.run('UPDATE sessions SET summary = ?, summarized_upto = ? WHERE id = ?', res.text.trim().slice(0, 2400), old[old.length - 1].id, sessionId);
    return true;
  } catch {
    return false; // riproverà al prossimo messaggio
  }
}

/** "Jarvis" detto in mezzo a una frase: l'utente si rivolge all'assistente o ne sta solo parlando? */
export async function isAddressed(db, env, deps, text) {
  const res = await router.chat(db, env, {
    tier: 'fast', maxTokens: 5, fetchFn: deps.fetchFn, now: deps.now, tz: deps.tz,
    build: () => [
      { role: 'system', content: 'Un utente ha un assistente vocale di nome Jarvis. Ricevi la trascrizione di una frase sentita dal microfono. Decidi se l\'utente si sta rivolgendo all\'assistente per chiedergli qualcosa (SI) oppure sta parlando con altre persone o di altro, per esempio dei film Marvel, di Iron Man o dell\'assistente in terza persona (NO). Rispondi solo SI oppure NO.' },
      { role: 'user', content: String(text || '').slice(0, 400) },
    ],
  });
  return /^\s*s[iìí]/i.test(res.text);
}

// Frasi chiaramente dette in una call/riunione o rivolte ad altre persone (mai a Kestra senza il suo nome).
const CALL_OR_OTHERS_RE = /\b(?:mi\s+sentite|non\s+(?:ti|vi)\s+sento|ti\s+sento\s+(?:male|basso|a\s+scatti)|vi\s+sento(?:\s+male|\s+bene)?|sei\s+mut[oa]|sei\s+mutat[oa]|siete\s+mut[ai]|togli\s+il\s+muto|hai\s+il\s+microfono\s+spento|condivid[oei]\s+(?:lo\s+)?schermo|ved(?:i|ete)\s+(?:lo\s+)?schermo|sono\s+in\s+(?:call|chiamata|riunione)|entra(?:te)?\s+in\s+(?:call|chiamata)|su\s+(?:teams|meet|zoom|discord|slack|webex)|ciao\s+(?:ragazzi|ragazze|a\s+tutti)|buongiorno\s+a\s+tutti|buonasera\s+a\s+tutti|ci\s+sentiamo\s+dopo|a\s+dopo\s+ragazzi|ti\s+richiamo|parlavo\s+con|stavo\s+dicendo\s+a|aspetta\s+un\s+(?:secondo|attimo)|scusa\s+un\s+(?:secondo|attimo)|ragazzi|ragazze|colleghi|grazie\s+a\s+tutti|ci\s+vediamo\s+(?:alla\s+prossima|nel\s+prossimo\s+video)|iscriviti\s+al\s+canale|lasciate?\s+un\s+like|attiva(?:te)?\s+la\s+campanella)\b/;
const SECOND_PERSON_RE = /\b(?:come\s+ti\s+senti|ti\s+senti\s+(?:bene|meglio|male|ora|oggi|adesso)|come\s+stai|come\s+va|cosa\s+stai\s+facendo|che\s+(?:cosa\s+)?stai\s+facendo|stai\s+(?:facendo|dicendo|pensando)|(?:mi\s+)?hai\s+(?:capito|sentito|fatto|aperto|chiuso)|sei\s+(?:sicura|pronta|ancora\s+l[iì]|sveglia)|mi\s+(?:spieghi|dici|rispondi)|rispondimi|ripetimi|spiegami)\b/;
const CALL_HINT_RE = /\b(?:voi|tutti|schermo|call|riunione|meet|teams|zoom|discord|microfono|telecamera|muto|mutato|slide)\b/;

/**
 * Frase sentita a conversazione aperta (senza dire "Kestra"): verdetto locale veloce.
 * 'yes' = chiaramente rivolta all'assistente, 'no' = chiaramente call/altre persone, 'ask' = decide il modello.
 */
// Debug del 25/11 ("risponde troppo", "Hai ragione, mi sono dilungata"): a voce si risponde corto.
const VOICE_SHORT_RULE = 'RISPOSTA A VOCE: il Capo ti sta parlando, non leggendo. Rispondi in una o due frasi brevi (massimo 25 parole), senza elencare dettagli (durate, visualizzazioni, bitrate, opzioni). Se ti ha chiesto di fare una cosa, dì solo cosa fai. Più lungo solo se ti chiede di spiegare.';

/** Frase lunga (10+ parole) senza segni di richiesta: candidata a essere audio di TV/video. */
export function longNarrative(text) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  // Il controllo sulle richieste guarda l'inizio della frase (le prime 12 parole): "quanto cioccolato posso..." è una domanda anche se lunga.
  return words.length >= 10 && followupVerdict(words.slice(0, 12).join(' '), '', { afterWake: true }) === 'ask'
    && !/\b(?:kestra|posso|puoi|devo|dimmi|fammi|mi\s+(?:dici|serve)|aggiungi|segna|registra|ricordami)\b/i.test(text);
}

export function followupVerdict(text, lastAssistant = '', { afterWake = false, inCall = false } = {}) {
  const t = String(text || '').toLowerCase().replace(/[^a-z0-9àèéìòóù' ]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t) return 'no';
  const mentionsKestra = /\b(?:kestra|chestra|questra|kesra)\b/.test(t);
  if (!mentionsKestra && CALL_OR_OTHERS_RE.test(t)) return 'no';
  if (inCall) return mentionsKestra ? 'yes' : 'ask';
  // Parole tipiche di call o discorsi rivolti a un gruppo ("voi", "schermo", "muto", "Teams"...): mai via libera cieco.
  if (!mentionsKestra && CALL_HINT_RE.test(t)) return 'ask';
  const words = t.split(' ');
  // Dopo un nome forse sentito dalla TV le frasi corte ("ma dai", "andiamo via") e la domanda di Kestra di prima
  // non bastano: decide il modello, a meno che sia chiaramente una richiesta (sotto).
  // Frasi corte a conversazione aperta: "sì", "no", "grazie", o la risposta a una sua domanda vanno a Kestra; un
  // pezzo di frase ("su questa finestra", "e succede questo", "aprirare") decide il modello. Debug del 25/11:
  // "Kestra risponde troppo".
  if (!afterWake && words.length <= 3) {
    if (/\?\s*$/.test(String(lastAssistant || '').trim())) return 'yes';
    if (/^(?:s[iì]|no|ok|okay|va\s+bene|certo|esatto|perfetto|grazie|fallo|vai|procedi|stop|basta|giusto|ancora|altro|avanti|indietro|ripeti)(?=\s|$)/.test(t)) return 'yes';
    return 'ask';
  }
  if (!afterWake && /\?\s*$/.test(String(lastAssistant || '').trim()) && words.length <= 8) return 'yes';
  // Domande a Kestra in seconda persona (debug PC 26/11 sera: "no non ho capito che cosa stai facendo però comunque
  // come ti senti ora" veniva scartata e Kestra "si ammutoliva"). "Ti senti", "stai facendo", "hai capito" sono
  // rivolte a lei, anche se la frase è lunga.
  if (!afterWake && words.length <= 20 && SECOND_PERSON_RE.test(t)) return 'yes';
  if (afterWake && words.length <= 6 && /^(?:che\s+(?:ore|ora|tempo|giorno)|ciao|buongiorno|buonasera|buonanotte|grazie|sei\s+l[iì]|ci\s+sei|mi\s+senti)\b/.test(t)) return 'yes';
  if (words.length <= 12 && /^(?:e\s+|poi\s+|ora\s+|adesso\s+|allora\s+|no\s+|s[iì]\s+)?(?:apri|aprimi|metti|mettimi|aggiungi|segna|registra|togli|cancella|chiama|cerca|cercami|ricordami|ricorda|dimmi|mostrami|mostra|fai|fammi|leggi|leggimi|scrivi|manda|invia|imposta|spegni|accendi|quanto|quanti|quante|qual|quale|cosa|come|perch[eé]|dove|quando|puoi|sai|mi\s+(?:dici|serve|servono)|ho\s+(?:mangiato|bevuto|fatto))\b/.test(t)) return 'yes';
  return 'ask';
}

/** Conversazione aperta: l'utente sta ancora parlando con Kestra o il microfono ha sentito altro (call, TV, altre persone)? */
export async function isFollowupAddressed(db, env, deps, text, sessionId = 'main', { afterWake = false, media = false, inCall = false } = {}) {
  const last = db.all('SELECT role, text FROM messages WHERE session = ? ORDER BY id DESC LIMIT 4', sessionId).reverse();
  const lastAssistant = [...last].reverse().find(m => m.role === 'assistant')?.text || '';
  const v = followupVerdict(text, lastAssistant, { afterWake, inCall });
  if (v !== 'ask') return v === 'yes';
  if (afterWake) {
    try {
      const res = await router.chat(db, env, {
        tier: 'fast', maxTokens: 5, fetchFn: deps.fetchFn, now: deps.now, tz: deps.tz,
        build: () => [
          { role: 'system', content: `Kestra è un assistente vocale sul telefono. Il telefono ha appena creduto di sentire il suo nome "Kestra" e ha trascritto la frase sentita subito dopo.${media ? ' In quel momento il telefono stava riproducendo un video o musica (TikTok, YouTube, Instagram...).' : ''} Spesso è un falso allarme: il nome l'ha "detto" la TV, un video o una persona che parla d'altro, e la frase è il seguito di quel dialogo. Rispondi SI se la frase è una richiesta, una domanda o un comando rivolto a un assistente (cibo, sport, promemoria, telefono, app, meteo, ore, informazioni, saluto all'assistente). Rispondi NO se sembra un pezzo di film, serie, TV, video, canzone, pubblicità o una conversazione tra altre persone. Rispondi solo SI oppure NO.` },
          { role: 'user', content: `FRASE: ${String(text).slice(0, 400)}` },
        ],
      });
      return !/^\W*no\b/i.test(res.text);
    } catch {
      return !inCall;
    }
  }
  try {
    const sysPrompt = inCall
      ? 'Kestra è un assistente vocale. ATTENZIONE: l\'utente è IN CHIAMATA / CALL sul PC (Meet, Teams, Zoom, Discord, WhatsApp...) e sta parlando con altre persone. Ricevi gli ultimi scambi con Kestra e la nuova frase sentita dal microfono. Rispondi SI SOLO se la frase è chiaramente e inequivocabilmente rivolta a Kestra (continua in modo diretto l\'ultimo scambio con Kestra o la chiama per nome). In tutti gli altri casi (dialogo di lavoro/call, saluti, commenti, domande a colleghi/amici, o qualsiasi dubbio) rispondi NO. Rispondi solo SI oppure NO.'
      : 'Kestra è un assistente vocale. Dopo una sua risposta il microfono resta aperto e trascrive ciò che sente senza che l\'utente ripeta il nome. Ricevi gli ultimi scambi con Kestra e la nuova frase trascritta. Rispondi SI solo se la frase è rivolta chiaramente a Kestra (continua il discorso con lei, risponde a una sua domanda, o è una richiesta/comando diretto per l\'assistente). Rispondi NO se l\'utente è in call/riunione (Meet, Teams, Zoom, Discord), parla con colleghi/amici/famiglia nella stanza, fa commenti a voce alta mentre lavora o gioca ("e questo è un problema", "su questa finestra"), dice una frase monca, se è audio di TV/video/musica, se non c\'entra nulla con gli ultimi scambi, o se è la voce di Kestra stessa. Nel dubbio, se non è collegata al discorso con Kestra, rispondi NO. Rispondi solo SI oppure NO.';
    const res = await router.chat(db, env, {
      tier: 'fast', maxTokens: 5, fetchFn: deps.fetchFn, now: deps.now, tz: deps.tz,
      build: () => [
        { role: 'system', content: sysPrompt },
        { role: 'user', content: `ULTIMI SCAMBI:\n${last.map(m => `${m.role === 'user' ? 'Utente' : 'Kestra'}: ${String(m.text).slice(0, 200)}`).join('\n')}\n\nNUOVA FRASE: ${String(text).slice(0, 400)}` },
      ],
    });
    return !/^\W*no\b/i.test(res.text);
  } catch {
    return !inCall; // in call mai interrompere su errore; fuori call nel dubbio non si perde una richiesta vera
  }
}
