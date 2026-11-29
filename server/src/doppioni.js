// Una frase, una risposta (29/11, voto a Kestra: "i piani di oggi" del 28/11 alle 11:08 ha avuto 4 risposte).
// La stessa frase arriva più volte quando la sentono sia il telefono sia il PC, o quando Alessio la ripete perché la
// prima risposta tarda ("i piani di oggi", "i piani di oggi", "Dimmi i piani di oggi" nello stesso minuto).
// Regola, solo per la voce:
//  - mentre la prima frase sta ancora ricevendo risposta, le copie (stesse parole, o meno parole) arrivate entro 25 s
//    restano in silenzio: risponde la prima, una volta sola;
//  - appena risposto, la stessa frase sentita da UN ALTRO dispositivo entro 15 s è la stessa voce: silenzio.
//  - la stessa frase ripetuta allo stesso dispositivo dopo la risposta passa: forse non l'ha sentita o non gli basta.
// Niente modelli: solo parole confrontate.

const INFLIGHT_MS = 25_000;
const OTHER_DEVICE_MS = 15_000;
const FILLER = new Set(['kestra', 'ehi', 'ciao', 'ok', 'okay', 'allora', 'dimmi', 'senti', 'scusa', 'mi', 'per', 'favore', 'piacere',
  'puoi', 'potresti', 'che', 'e', 'ma', 'il', 'lo', 'la', 'i', 'gli', 'le', 'un', 'uno', 'una', 'di', 'del', 'della', 'dei', 'delle',
  'a', 'al', 'alla', 'ai', 'da', 'in', 'su', 'sul', 'sulla', 'con', 'capo', 'eh', 'ah', 'beh', 'cioè', 'tipo', 'pure']);

export function words(text) {
  return String(text || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(w => w && !FILLER.has(w));
}

/** La frase nuova è una copia della prima? Stesse parole (o meno), oppure quasi tutte uguali (una parola sentita male). */
export function sameAsk(first, next) {
  const a = words(first), b = words(next);
  if (!a.length || !b.length) return String(first).trim().toLowerCase() === String(next).trim().toLowerCase();
  const A = new Set(a), B = new Set(b);
  if ([...B].every(w => A.has(w))) return true; // ripetuta o accorciata: niente di nuovo da fare
  // Una parola in più ("aggiungi pasta" → "aggiungi pasta e pollo") è un'aggiunta: va fatta.
  if ([...A].every(w => B.has(w))) return false;
  // Una parola sentita in modo diverso su tre o più ("piani di oggi Ghideon" / "piani di oggi Gideon") è la stessa frase.
  const extra = [...B].filter(w => !A.has(w)).length;
  const common = B.size - extra;
  return A.size >= 3 && extra <= 1 && common / new Set([...A, ...B]).size >= 0.5;
}

const books = new WeakMap();
function book(db) {
  // db.view() crea un oggetto nuovo per ogni richiesta sopra lo stesso database: la memoria va su quello vero.
  const base = db && !Object.prototype.hasOwnProperty.call(db, 'view') && typeof db.view === 'function' ? Object.getPrototypeOf(db) : db;
  if (!books.has(base)) books.set(base, new Map());
  return books.get(base);
}

const SILENT = { reply: '', ignored: true, duplicate: true, expectReply: false, card: '', photoRequest: null, actions: [], device: [], touched: [], touchedLeaves: [] };

/**
 * Avvolge una richiesta a voce: run() fa il lavoro vero. Con una copia di una frase in corso (o appena risposta da un
 * altro dispositivo) ritorna il silenzio senza chiamare run().
 */
export async function once(db, { text, session = 'main', device = '', source = 'voice', now = Date.now }, run) {
  const ms = now();
  if (source !== 'voice' || !String(text || '').trim()) return run();
  const list = book(db);
  const prev = list.get(session);
  if (prev && sameAsk(prev.text, text)) {
    if (prev.pending && ms - prev.at < INFLIGHT_MS) return { ...SILENT, why: 'in-corso' };
    if (!prev.pending && prev.device !== device && ms - prev.doneAt < OTHER_DEVICE_MS) return { ...SILENT, why: 'altro-dispositivo' };
  }
  const me = { text: String(text), device, at: ms, pending: true, doneAt: 0 };
  list.set(session, me);
  try {
    return await run();
  } finally {
    me.pending = false;
    me.doneAt = now();
  }
}

export function _reset(db) { book(db).clear(); }
