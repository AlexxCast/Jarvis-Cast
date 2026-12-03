// Ragionamento a più passi: quando una domanda richiede più azioni (cercare, leggere, ricordare)
// Kestra le fa una dopo l'altra e alla fine consegna la risposta vera, invece di fermarsi a metà.
//
// Problema reale (Alessio, 23/11): "dice ti preparo la ricerca, finisce la frase e poi non la fa",
// "mi risponde con un'azione da fare e poi non continua con le informazioni o le proposte".
// Cause trovate nel codice:
// 1. il secondo giro dopo web_search ricostruiva lo stesso prompt senza dire al modello che doveva
//    finire: spesso rispondeva di nuovo "ti cerco..." con un'altra web_search, che veniva buttata via;
// 2. una frase che annuncia soltanto ("ti preparo la ricerca", "controllo subito") senza nessuna
//    azione non faceva partire nessun secondo giro;
// 3. le azioni del primo giro (es. un pasto) si perdevano quando il secondo giro le sostituiva.
// Qui c'è la parte pura (riconoscimento, prompt, unione delle azioni), testabile da sola; il ciclo è in brain.js.

/** Quante volte al massimo il modello può chiedere un altro passo (ricerca, pagina, memoria) prima della risposta. */
export const MAX_ROUNDS = 3;

/** Azioni che servono a informarsi: si eseguono subito e il modello riprende la parola con i risultati. */
// Anche le letture di posta/agende/documenti collegati (accounts.js READ_TYPES).
export const INFO_TYPES = new Set(['web_search', 'read_url', 'recall', 'mail_search', 'mail_read', 'calendar_list', 'docs_search', 'doc_read']);

// "Ti preparo la ricerca", "cerco subito", "controllo e ti dico", "un attimo che verifico", "ora ti elenco"...
const ANNOUNCE_RE = /\b(?:(?:ti|te\s+l[oa]|me\s+l[oa]|lo|la|li|le)\s+)?(?:preparo|cerco|ricerco|controllo|verifico|guardo|recupero|raccolgo|analizzo|calcolo|confronto|elaboro|approfondisco|trovo|leggo|scopro|individuo|faccio\s+(?:una|la|subito\s+una)\s+(?:ricerca|verifica|lista|analisi|stima|proposta)|do\s+un['’]?\s*occhiata|vado\s+a\s+(?:cercare|vedere|controllare|guardare|leggere)|sto\s+(?:cercando|controllando|preparando|verificando|guardando|elaborando|analizzando|raccogliendo))\b|\b(?:un\s+(?:attimo|momento|secondo)|dammi\s+un\s+(?:attimo|momento|secondo)|ora\s+ti\s+(?:dico|mostro|preparo|elenco|propongo|trovo)|adesso\s+ti\s+(?:dico|mostro|preparo|elenco|propongo|trovo)|ti\s+faccio\s+sapere|te\s+lo\s+dico\s+subito|arrivo\s+subito|ci\s+penso\s+(?:io|subito)|me\s+ne\s+occupo(?:\s+io)?)\b/i;
// Segni che la risposta contiene già il contenuto (numeri, elenchi, più frasi): allora non è solo un annuncio.
const CONTENT_RE = /\d|:\s*\S|\n\s*[-•*\d]|;/;

/**
 * La risposta annuncia soltanto un lavoro da fare ("ti preparo la ricerca, Capo") senza darne il risultato
 * e senza nessuna azione che lo faccia davvero. Le azioni sui dispositivi (aprire app, compiti sul PC,
 * telefonate, lavori in background) contano come lavoro fatto: lì l'annuncio è la conferma.
 */
export function isAnnounceOnly(reply, actions = []) {
  const r = String(reply || '').trim();
  if (!r || r.length > 220 || /\?\s*$/.test(r)) return false;
  const doing = (actions || []).some(a => a && a.type && !INFO_TYPES.has(a.type));
  if (doing) return false;
  if (!ANNOUNCE_RE.test(r)) return false;
  // "Controllo il diario: oggi sei a 1200 kcal" è già una risposta; "Controllo subito, Capo." no.
  return !CONTENT_RE.test(r);
}

const WEB_HINT = /\b(?:ricerc\w*|internet|online|in\s+rete|sul\s+web|google|notizi\w*|informazion\w*|fonti|prezz\w*|cost[ao]|costano|abbonament\w*|recension\w*|offert\w*|orari\w*)\b/i;
const LOCAL_HINT = /\b(?:file|document\w*|cartell\w*|diario|pasto|pasti|calori\w*|kcal|promemoria|agenda|telefono|pc|computer|schermo|memoria|ricordi)\b/i;

/** L'annuncio parla di cercare fuori (internet, notizie, prezzi), non nel diario o tra i file del PC. */
export function wantsWeb(reply, userText = '') {
  const t = `${reply} ${userText}`;
  return WEB_HINT.test(t) && !LOCAL_HINT.test(t);
}

/** Le azioni del giro, divise tra informarsi (da eseguire subito) e fare (da eseguire alla fine). */
export function splitActions(actions = []) {
  const info = [], other = [];
  for (const a of actions || []) {
    if (!a || !a.type) continue;
    (INFO_TYPES.has(a.type) ? info : other).push(a);
  }
  return { info, other };
}

const sig = (a) => { try { return JSON.stringify(a); } catch { return String(a?.type); } };

/**
 * Azioni finali: quelle dell'ultimo giro, più quelle dei giri prima che l'ultimo non ha ripetuto
 * (per tipo). Così un pasto chiesto insieme a una ricerca non si perde, e se l'ultimo giro corregge
 * il pasto con i dati trovati vale la versione corretta, senza doppioni.
 */
export function mergeActions(carried = [], last = []) {
  const lastTypes = new Set((last || []).filter(Boolean).map(a => a.type));
  const out = [], seen = new Set();
  for (const a of [...(carried || []).filter(a => a && !lastTypes.has(a.type)), ...(last || [])]) {
    if (!a || INFO_TYPES.has(a.type)) continue;
    const s = sig(a);
    if (seen.has(s)) continue;
    seen.add(s);
    out.push(a);
  }
  return out;
}

/** Cosa diciamo al modello quando gli ridiamo la parola dopo un passo. */
export function continuePrompt({ found = [], announced = false, round = 1, last = false, pending = [] } = {}) {
  const lines = [];
  if (found.length) lines.push(`Ho eseguito per te: ${found.join('; ')}. I risultati sono nel contesto (RICERCA SUL WEB / MEMORIA RILEVANTE).`);
  if (announced) lines.push('Nel messaggio di prima hai solo annunciato cosa avresti fatto, senza farlo. Il Capo non vuole annunci: vuole il risultato.');
  lines.push('ORA COMPLETA LA RISPOSTA in questo messaggio: dai le informazioni, i numeri, le proposte o i passi che il Capo ha chiesto, tutte le parti della domanda.');
  lines.push('Non scrivere frasi come "ti preparo", "cerco", "controllo", "un attimo": fai e rispondi.');
  if (last) lines.push('Non puoi fare altre ricerche: rispondi con quello che hai e, se manca qualcosa, dillo con onestà.');
  else lines.push('Se per rispondere ti serve davvero un\'altra informazione che non hai, metti UNA nuova azione web_search/read_url/recall diversa dalle precedenti; altrimenti nessuna azione di ricerca.');
  if (pending.length) lines.push(`Azioni ancora da eseguire dal messaggio di prima (${pending.map(a => a.type).join(', ')}): rimettile nel JSON se servono ancora, corrette con i dati nuovi.`);
  lines.push(`(passo ${round + 1})`);
  return lines.join('\n');
}

/** Breve etichetta di un passo informativo, per il prompt e per il registro. */
export function infoLabel(a) {
  if (!a) return '';
  if (a.type === 'read_url') return `lettura di ${String(a.url || '').slice(0, 80)}`;
  if (a.type === 'recall') return `memoria "${String(a.module || a.query || '').slice(0, 40)}"`;
  if (/^(?:mail|calendar|doc)/.test(a.type)) return `${a.type.replace('_', ' ')} ${String(a.query || a.id || '').slice(0, 60)}`.trim();
  return `ricerca "${String(a.query || '').slice(0, 80)}"`;
}

/** Firma di un passo informativo: la stessa ricerca due volte non si rifà. */
export const infoKey = (a) => `${a.type}:${String(a.query || a.url || a.module || '').trim().toLowerCase()}`;
