// Montaggio video con più agenti (28/11/2026). Il lavoro pesante (ffmpeg, render, fotogrammi) lo fa il PC del Capo
// in desktop/kestra_montaggio.py; qui ci sono i due agenti che hanno bisogno di un modello e il collegamento con Kestra:
// - REGISTA: dalla trascrizione, dalle pause e dalle scene sceglie i tagli, il gancio, la musica, il b-roll e il testo
//   del post (modelli forti, solo cloud: le azioni non vanno al modello locale, come in esecutore.js);
// - REVISORE VISIVO: guarda i fotogrammi del video finito (modello con la vista) e propone correzioni precise;
// - "montami un video …" → comando 'montaggio' al PC; a video pronto Kestra chiede se pubblicarlo;
// - "pubblicalo su TikTok" → l'agente del PC lo carica dal browser e chiede conferma prima di Pubblica.

import { kvGet, kvSet, pushInbox, logEvent } from './db.js';
import { nowIso } from './clock.js';
import * as router from './router.js';
import * as devices from './devices.js';
import * as transcribe from './transcribe.js';
import * as missioni from './missioni.js';

const PRONTO_MS = 24 * 3600_000;

export const REGISTA_SYSTEM = `Sei il REGISTA di un piccolo team di montaggio video (gli altri agenti eseguono quello che decidi).
Ricevi: la richiesta del Capo, il formato, la durata massima, per ogni video sorgente (src = indice) la trascrizione a frasi con i tempi in secondi, le pause, i cambi di scena, i tratti neri, i brani musicali e le clip di b-roll disponibili, e una PROPOSTA automatica (tagli che tolgono le pause).
Decidi il montaggio migliore per i social: apri con la frase più forte (gancio nei primi 2 secondi), togli ripetizioni, false partenze, frasi a metà e tempi morti, tieni UN filo logico (scarta le parti fuori tema rispetto al resto), resta sotto la durata massima. Non tagliare dentro una parola: usa i tempi delle frasi e delle pause.
Rispondi SOLO con JSON:
{"titolo":"breve","gancio":"testo grande in alto per 2 secondi, max 6 parole, MAIUSCOLO","clip":[{"src":0,"da":1.20,"a":5.40}],"broll":[{"file":"nome.mp4","a_secondo":3.0,"durata":2.0}],"musica":{"file":"nome.mp3 oppure nessuna","volume":0.2},"sottotitoli":{"stile":"parola|frase|nessuno","posizione":"basso|centro|alto"},"inquadratura":"auto|riempi|intera","descrizione":"testo del post con 3-5 hashtag"}
"clip" in ordine di montaggio; "a_secondo" del b-roll è sul video montato. Usa solo file che esistono nell'elenco.`;

export const REVISORE_SYSTEM = `Sei il REVISORE di un team di montaggio video. Guardi un foglio di fotogrammi del video appena montato (il primo è il gancio iniziale, poi il centro di ogni taglio, in ordine) e il riassunto del piano.
Il video finisce con una dissolvenza al nero di 0,4 s: è voluta, non è un problema. Cerca problemi VISIBILI: sottotitoli che coprono volti o testi importanti, sottotitoli troppo piccoli o illeggibili, gancio troppo lungo o che copre il soggetto, inquadratura sbagliata (soggetto tagliato fuori, bande enormi), fotogrammi neri o sfocati, tagli uguali ripetuti.
Rispondi SOLO con JSON: {"voto":1-10,"problemi":["frase breve"],"correzioni":[...]} usando SOLO queste correzioni:
{"tipo":"sottotitoli","posizione":"alto|centro|basso"} · {"tipo":"sottotitoli","dimensione":"più grandi|più piccoli"} · {"tipo":"gancio","testo":"NUOVO TESTO"} · {"tipo":"gancio","posizione":"alto|centro|basso|nessuno"} · {"tipo":"inquadratura","modo":"riempi|intera"} · {"tipo":"rimuovi_clip","clip":N} (N = indice del taglio, da 0) · {"tipo":"musica","volume":0.0-1.0}
Se il video va bene: {"voto":8,"problemi":[],"correzioni":[]}. Non proporre correzioni per gusto personale: solo per problemi veri.
Dal secondo giro ricevi i PROBLEMI DEL GIRO PRIMA: controlla uno per uno se nei fotogrammi sono davvero risolti; se uno è ancora visibile ripetilo e il voto non può superare 7.`;

/** Il primo oggetto JSON dentro il testo del modello (anche se c'è testo intorno o il blocco ```json). */
export function jsonOf(text) {
  const raw = String(text || '');
  const start = raw.indexOf('{');
  if (start < 0) return null;
  for (let end = raw.lastIndexOf('}'); end > start; end = raw.lastIndexOf('}', end - 1)) {
    try { return JSON.parse(raw.slice(start, end + 1)); } catch { /* prova un '}' prima */ }
  }
  return null;
}

/** Un piano del regista ripulito: tempi numerici, indici interi, niente campi a caso. Il PC lo ricontrolla sui file veri. */
export function cleanPiano(p) {
  if (!p || typeof p !== 'object' || !Array.isArray(p.clip)) return null;
  const num = (v) => Math.round(Number(v) * 1000) / 1000;
  const clip = p.clip.map(c => ({ src: Math.trunc(Number(c?.src)), da: num(c?.da), a: num(c?.a) }))
    .filter(c => Number.isInteger(c.src) && c.src >= 0 && Number.isFinite(c.da) && Number.isFinite(c.a) && c.a - c.da >= 0.4)
    .slice(0, 80);
  if (!clip.length) return null;
  const broll = (Array.isArray(p.broll) ? p.broll : []).map(b => ({ file: String(b?.file || '').slice(0, 120), a_secondo: num(b?.a_secondo), durata: num(b?.durata) }))
    .filter(b => b.file && Number.isFinite(b.a_secondo) && Number.isFinite(b.durata)).slice(0, 8);
  const m = p.musica && typeof p.musica === 'object' ? p.musica : {};
  const s = p.sottotitoli && typeof p.sottotitoli === 'object' ? p.sottotitoli : {};
  return {
    titolo: String(p.titolo || '').slice(0, 80),
    gancio: String(p.gancio || '').replace(/[{}\\]/g, '').slice(0, 60),
    clip, broll,
    musica: { file: String(m.file || '').slice(0, 120), volume: Number.isFinite(Number(m.volume)) ? Math.max(0, Math.min(1, Number(m.volume))) : 0.22 },
    sottotitoli: { stile: ['parola', 'frase', 'nessuno'].includes(s.stile) ? s.stile : 'parola', posizione: ['alto', 'centro', 'basso'].includes(s.posizione) ? s.posizione : 'basso' },
    inquadratura: ['auto', 'riempi', 'intera'].includes(p.inquadratura) ? p.inquadratura : 'auto',
    descrizione: String(p.descrizione || '').slice(0, 600),
  };
}

const TIPI_CORR = new Set(['sottotitoli', 'gancio', 'inquadratura', 'rimuovi_clip', 'musica']);
export function cleanVerdetto(v) {
  if (!v || typeof v !== 'object') return null;
  const voto = Math.max(1, Math.min(10, Math.round(Number(v.voto) || 0))) || null;
  return {
    voto,
    problemi: (Array.isArray(v.problemi) ? v.problemi : []).map(x => String(x).slice(0, 160)).filter(Boolean).slice(0, 6),
    correzioni: (Array.isArray(v.correzioni) ? v.correzioni : []).filter(c => c && TIPI_CORR.has(c.tipo)).slice(0, 6),
  };
}

/** Il messaggio per il regista: compatto, il modello non deve leggere più del necessario. */
export function registaInput(b, playbook = '') {
  const parti = [
    `RICHIESTA DEL CAPO: ${String(b.brief || '').slice(0, 500)}`,
    playbook ? `${String(playbook).slice(0, 900)}\nApplica le regole confermate e l'eventuale esperimento in test sopra.` : '',
    `FORMATO: ${b.formato || '9:16'} · DURATA MASSIMA: ${Number(b.durataMax) || 60} secondi`,
    `SORGENTI:\n${JSON.stringify(b.sorgenti || []).slice(0, 14000)}`,
    `MUSICA DISPONIBILE: ${JSON.stringify(b.musica || []).slice(0, 1500)}`,
    `B-ROLL DISPONIBILE: ${JSON.stringify(b.broll || []).slice(0, 1500)}`,
    `PROPOSTA AUTOMATICA: ${JSON.stringify(b.proposta || {}).slice(0, 3000)}`,
  ].filter(Boolean);
  return parti.join('\n\n');
}

/** POST /api/montaggio/agente {ruolo: 'regista'|'revisore', ...}: un agente col modello giusto. */
export async function agente(db, env, deps, b = {}) {
  const ruolo = String(b.ruolo || '');
  const fetchFn = deps.fetchFn;
  const now = deps.now || Date.now;
  if (ruolo === 'regista') {
    const playbook = String(b.playbook || '') || missioni.playbookForPrompt(db, `${b.progetto || ''} ${b.brief || ''} video`);
    const r = await router.chat(db, env, {
      tier: 'smart', best: true, cloudOnly: true, maxTokens: 2500, temperature: 0.3, timeoutMs: 40_000, fetchFn, now,
      build: () => [{ role: 'system', content: REGISTA_SYSTEM }, { role: 'user', content: registaInput(b, playbook) }],
    });
    const piano = cleanPiano(jsonOf(r?.text));
    return { ok: !!piano, piano, model: r?.key || '', playbookApplicato: !!playbook }; // r.model è l'oggetto del catalogo: al PC serve il nome
  }
  if (ruolo === 'revisore') {
    const img = String(b.immagine || '').replace(/^data:image\/\w+;base64,/, '');
    if (img.length < 200 || img.length > 4_000_000) return { ok: false, error: 'immagine mancante o troppo grande' };
    const prima = (Array.isArray(b.problemiPrima) ? b.problemiPrima : []).map(x => String(x).slice(0, 160)).slice(0, 8);
    const testo = `Richiesta del Capo: ${String(b.brief || '').slice(0, 400)}\nGiro di revisione: ${Number(b.giro) || 1}\nPiano: ${JSON.stringify(b.piano || {}).slice(0, 1500)}`
      + (prima.length ? `\nPROBLEMI DEL GIRO PRIMA (verifica se sono risolti): ${prima.join(' · ')}` : '');
    const r = await router.chat(db, env, {
      tier: 'vision', needsVision: true, cloudOnly: true, maxTokens: 700, temperature: 0.2, timeoutMs: 60_000, fetchFn, now,
      build: () => [{ role: 'system', content: REVISORE_SYSTEM },
        { role: 'user', content: [{ type: 'text', text: testo }, { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${img}` } }] }],
    });
    const verdetto = cleanVerdetto(jsonOf(r?.text));
    return { ok: !!verdetto, verdetto, model: r?.key || '' };
  }
  return { ok: false, error: `ruolo sconosciuto: ${ruolo}` };
}

/** POST /api/montaggio/trascrivi: parole con i tempi (Groq Whisper), per i sottotitoli e per i tagli. */
export async function trascrivi(env, deps, b = {}) {
  return transcribe.transcribeAudio(env, deps.fetchFn, {
    bytes: transcribe.base64ToBytes(b.audioBase64 || ''), mimeType: String(b.mimeType || 'audio/mpeg'),
    language: String(b.language || 'it'), prompt: String(b.prompt || ''), words: true,
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Kestra: "montami un video" e "pubblicalo"
// ---------------------------------------------------------------------------------------------------------------

const VIDEO_W = String.raw`(?:video|clip|reel|tiktok|short|filmat\w*|riprese?|vlog)`;
const MONTA_RE = new RegExp(String.raw`\b(?:monta(?:mi|re|lo|li|ggio)?|rimonta\w*|edita(?:mi|re|lo)?|fammi\s+(?:il\s+|un\s+)?(?:montaggio|edit))\b[\s\S]{0,80}?\b${VIDEO_W}\b|\b${VIDEO_W}\b[\s\S]{0,40}?\b(?:da\s+)?(?:monta(?:re|rlo|rli)?|editare)\b|\bmontaggio\s+(?:del(?:l[oa'])?\s+|di\s+|dei\s+)?${VIDEO_W}`, 'i');
const NON_ORA_RE = /\b(?:come\s+(?:si\s+)?(?:fa|monta)|cos['’]?è|che\s+programma|quale\s+(?:programma|app)|sai\s+(?:se|come)|consigli\w*)\b/i;

/** "Montami un video per TikTok di 30 secondi con le riprese di oggi" → la richiesta da passare al PC; altrimenti null. */
export function richiesta(text) {
  const t = String(text || '').replace(/^\W*(?:ehi|ciao|ok)?\W*(?:kestra|chestra|jarvis)\W*/i, '').trim();
  if (!t || t.length > 600 || !MONTA_RE.test(t) || NON_ORA_RE.test(t)) return null;
  return t;
}

/** Manda il lavoro al PC. Senza un PC collegato lo dice invece di far finta. */
export function avvia(db, brief, ms) {
  const cmd = devices.enqueueCommand(db, 'desktop', { kind: 'montaggio', target: brief }, ms);
  if (!cmd) return { ok: false, reply: 'Non riesco a mandare il montaggio al PC, Capo: è acceso con Kestra aperta?' };
  kvSet(db, 'montaggio', { stato: 'inviato', fase: 'in coda', brief: String(brief).slice(0, 300), at: ms });
  return { ok: true, reply: 'Avvio il tavolo di montaggio sul PC, Capo: analisi, regia, sottotitoli, musica, render e revisione. Ti avviso quando il video è pronto, e prima di pubblicarlo ti chiedo.' };
}

/** POST /api/montaggio/stato: a che fase è il PC (una scrittura per fase, non per fotogramma). */
export function stato(db, b = {}, ms) {
  const cur = kvGet(db, 'montaggio', {}) || {};
  const fase = String(b.fase || '').slice(0, 40);
  if (cur.fase === fase) return cur;
  const next = { ...cur, stato: 'in corso', fase, nota: String(b.nota || '').slice(0, 120), at: ms };
  kvSet(db, 'montaggio', next);
  return next;
}

/** POST /api/montaggio/fine: il PC ha finito. Il video pronto resta in attesa del sì del Capo per 24 ore. */
export function fine(db, b = {}, ms, tz) {
  const at = nowIso(ms, tz);
  if (!b.ok) {
    kvSet(db, 'montaggio', { stato: 'errore', errore: String(b.errore || '').slice(0, 300), brief: String(b.brief || '').slice(0, 300), at: ms });
    pushInbox(db, at, 'montaggio', `Il montaggio non è riuscito: ${String(b.errore || 'motivo sconosciuto').slice(0, 200)}`);
    logEvent(db, at, 'error', `montaggio fallito: ${String(b.errore || '').slice(0, 200)}`);
    return { ok: true };
  }
  const pronto = {
    stato: 'pronto', video: String(b.video || '').slice(0, 400), cartella: String(b.cartella || '').slice(0, 400),
    durata: Number(b.durata) || 0, titolo: String(b.titolo || '').slice(0, 80), descrizione: String(b.descrizione || '').slice(0, 600),
    revisioni: Number(b.revisioni) || 0, brief: String(b.brief || '').slice(0, 300), at: ms,
  };
  kvSet(db, 'montaggio', pronto);
  pushInbox(db, at, 'montaggio', `Il video "${pronto.titolo || 'montato'}" è pronto (${Math.round(pronto.durata)} secondi, ${pronto.revisioni} giri di revisione). L'ho aperto sul PC. Vuoi che lo pubblichi su TikTok o Instagram?`);
  return { ok: true };
}

const PUBBLICA_RE = /\b(?:pubblica(?:lo|mi)?|postalo|posta(?:lo)?|caricalo|carica(?:lo)?)\b(?:[\s\S]{0,40}?\b(tik\s*tok|instagram|insta|reels?|youtube(?:\s+shorts?)?|shorts?))?/i;

export function piattaformaDi(text) {
  const m = PUBBLICA_RE.exec(String(text || ''));
  if (!m) return null;
  const p = String(m[1] || '').toLowerCase().replace(/\s+/g, '');
  if (/^tik/.test(p)) return 'tiktok';
  if (/^(insta|reel)/.test(p)) return 'instagram';
  if (/^(youtube|short)/.test(p)) return 'youtube';
  return '';
}

/** "Pubblicalo su TikTok" dopo un video pronto → compito all'agente del PC, che chiede conferma prima di Pubblica. */
export function pubblica(db, text, ms) {
  const cur = kvGet(db, 'montaggio', {}) || {};
  if (cur.stato !== 'pronto' || !cur.video || ms - (cur.at || 0) > PRONTO_MS) return null;
  let piatt = piattaformaDi(text);
  // Risposta a "Dove lo pubblico?": basta il nome del social ("su TikTok"), entro 3 minuti.
  if (piatt === null && cur.chiestoDove && ms - cur.chiestoDove < 3 * 60_000 && String(text).length < 60) piatt = piattaformaDi(`pubblica ${text}`) || null;
  if (piatt === null) return null;
  if (!piatt) {
    kvSet(db, 'montaggio', { ...cur, chiestoDove: ms });
    return { reply: 'Dove lo pubblico, Capo: TikTok, Instagram o YouTube?', expectReply: true };
  }
  const nome = { tiktok: 'TikTok', instagram: 'Instagram', youtube: 'YouTube' }[piatt];
  // Il compito lo scrive il PC (kestra_montaggio.obiettivo_pubblicazione): conosce il file e legge la descrizione dal
  // piano accanto al video. Il comando qui porta solo piattaforma e percorso.
  const cmd = devices.enqueueCommand(db, 'desktop', { kind: 'montaggio_pubblica', target: piatt, args: cur.video }, ms);
  if (!cmd) return { reply: 'Non riesco a raggiungere il PC per pubblicarlo, Capo.' };
  kvSet(db, 'montaggio', { ...cur, stato: 'in pubblicazione', piattaforma: piatt, atPubblica: ms, chiestoDove: 0 });
  return { reply: `Lo carico su ${nome} dal PC, Capo. Prima di premere Pubblica ti chiedo conferma.`, expectReply: false };
}

export function status(db) {
  return kvGet(db, 'montaggio', {}) || {};
}
