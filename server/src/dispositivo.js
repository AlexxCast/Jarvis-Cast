// Kestra sa su quale dispositivo stai lavorando (Alessio, 24/11/2026): "deve avere la consapevolezza su quale
// dispositivo sto lavorando: se non specifico un altro dispositivo, tutte le azioni devono essere fatte lì".
// Detto al PC → le app e i compiti si fanno sul PC; detto al telefono → sul telefono. Nominare l'altro
// ("sul telefono", "sul pc", il nome del PC) cambia destinazione come prima.
import * as devices from './devices.js';

export const PHONE_WORDS = /\b(?:telefono|cellulare|smartphone|android)\b/i;
const WAKE_RE = /^\W*(?:ehi|ciao|ok)?\W*(?:kestra|chestra|jarvis)\W*/i;
// "apri steam", "avvia l'app di Word", "chiudi Discord": un'app da aprire o chiudere, frase corta.
const APP_VERB_RE = /^(?:(?:ok|ora|adesso|poi|dai|per\s+favore|mi)\s+)*(?:apri|aprimi|avvia|avviami|lancia|fai\s+partire|chiudi|chiudimi|termina)\s+(?:l['’]\s*app(?:licazione)?\s+(?:di\s+)?|il\s+programma\s+(?:di\s+)?|l['’]\s*|il\s+|lo\s+|la\s+|i\s+|gli\s+|le\s+)?(.{2,40})$/i;
// Cose di Kestra stessa (player, progetti, liste...): restano a Kestra, non sono app del PC.
const KESTRA_THINGS = /\b(?:youtube|video|player|musica|canzone|brano|playlist|progett\w*|lista|spesa|note?|appunti|chat|impostazioni|calendario|agenda|timer|sveglia|promemoria|sfera|lezion\w*|ricett\w*|diario|kestra|claude|mappa|meteo|cartella|finestra|desktop)\b/i;

/** Da dove arriva la frase: 'pc', 'phone' o '' (non si sa). */
export function originOf({ deviceKind = '', clientId = '', deviceId = '' } = {}) {
  const k = String(deviceKind || '').toLowerCase();
  if (k === 'pc' || k === 'desktop' || String(clientId).startsWith('desktop') || String(deviceId).startsWith('desktop')) return 'pc';
  if (k === 'phone' || k === 'android' || String(deviceId) === 'android') return 'phone';
  return '';
}

/** Il Capo ha nominato un dispositivo diverso da quello da cui parla. */
export function namesOther(text, origin, isPcTarget) {
  const s = String(text || '');
  if (origin === 'pc') return PHONE_WORDS.test(s);
  if (origin === 'phone') return !!isPcTarget(s);
  return false;
}

/** Detto al PC "apri X" (un'app, non una cosa di Kestra): il nucleo locale lo fa subito sul PC, senza modello. */
export function isPcAppAsk(text) {
  const t = String(text || '').replace(WAKE_RE, '').trim().replace(/[.!?]+$/, '');
  const m = APP_VERB_RE.exec(t);
  return !!m && !KESTRA_THINGS.test(m[1]) && m[1].split(/\s+/).length <= 4;
}

/** Testo per il nucleo locale: aggiunge "sul pc" a quello che il Capo chiede al PC senza nominare un dispositivo. */
export function coreText(text, origin, { isPcTarget, parseStreamingAsk }) {
  const s = String(text || '');
  if (origin !== 'pc' || isPcTarget(s) || PHONE_WORDS.test(s)) return s;
  const t = s.replace(WAKE_RE, '');
  return (parseStreamingAsk(t) || isPcAppAsk(t)) ? `${s} sul pc` : s;
}

/** Riga per il modello: dove fare le azioni. */
export function promptRule(origin) {
  if (origin === 'pc') return 'DISPOSITIVO IN USO: il Capo ti sta parlando dal PC. Le azioni (aprire app, siti, compiti) falle sul PC con pc_action, NON sul telefono, a meno che nomini il telefono.';
  if (origin === 'phone') return 'DISPOSITIVO IN USO: il Capo ti sta parlando dal TELEFONO. Le azioni (aprire app, compiti) falle sul telefono con open_app/phone_task, NON sul PC, a meno che nomini il PC.';
  return '';
}

/** Dal telefono senza nominare il PC: le azioni del modello pensate per il PC tornano al telefono. */
export function routeModelActions(actions, origin, text, isPcTarget) {
  if (origin !== 'phone' || !Array.isArray(actions) || namesOther(text, origin, isPcTarget)) return actions;
  return actions.map(a => {
    if (a?.type !== 'pc_action' || a.device) return a;
    const target = String(a.target || a.name || a.url || '').trim();
    const kind = String(a.kind || 'open_app');
    if (kind === 'open_app' && target) return { type: 'open_app', name: target };
    if (kind === 'task' && target) return { type: 'phone_task', goal: target };
    if ((kind === 'open_url' || kind === 'search_web') && /^https?:\/\//i.test(target)) return { type: 'open_url', url: target };
    return a;
  });
}

/**
 * Dal PC senza nominare il telefono: le azioni per il telefono (apri app, compito, apri sito) si fanno sul PC.
 * Ritorna le azioni rimaste per il telefono e quante ne sono andate al PC.
 */
export function routeDeviceToPc(db, device, origin, text, nowMs = Date.now()) {
  const list = Array.isArray(device) ? device : [];
  if (origin !== 'pc' || PHONE_WORDS.test(String(text || ''))) return { device: list, moved: 0 };
  const keep = [];
  let moved = 0;
  const agent = list.some(d => d?.type === 'phone_task') ? devices.pcAgentReady(db, nowMs) : false;
  for (const d of list) {
    let cmd = null;
    if (d?.type === 'open_app' && d.name && !/you\s*tube/i.test(d.name)) cmd = { kind: 'open_app', target: d.name };
    else if (d?.type === 'open_url' && d.url) cmd = { kind: 'open_url', target: d.url };
    else if (d?.type === 'phone_task' && d.goal && agent) cmd = { kind: 'task', target: d.goal };
    if (cmd && devices.enqueueCommand(db, 'desktop', cmd, nowMs)) moved++;
    else keep.push(d);
  }
  return { device: keep, moved };
}
