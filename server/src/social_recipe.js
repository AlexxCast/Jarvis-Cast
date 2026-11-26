// Ricetta fissa per pubblicare su TikTok e Instagram un video già condiviso all'app (SocialPoster.kt).
// Le schermate di pubblicazione sono sempre le stesse poche: editor → Avanti → descrizione → Pubblica.
// Riconoscendole dal testo dei pulsanti (italiano e inglese) la mossa si decide senza modello:
// niente JSON sbagliato, niente "non ho capito come proseguire". Il modello serve solo se lo schermo
// è diverso dal previsto (la ricetta ritorna null) e allora decide lui, con le stesse regole di sempre.

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\p{L}\p{N}\s,.']/gu, ' ').replace(/\s+/g, ' ').trim();
/** Il testo principale di un elemento ("Pubblica · Pulsante" → "pubblica"). */
const head = (s) => norm(String(s || '').replace(/\s*\[cursore qui\]\s*/i, '').split(' · ')[0]);

export const NAMES = { tiktok: 'TikTok', instagram: 'Instagram' };
const NEXT = /^(avanti|next|continua|continue|successivo|prosegui)$/;
const PUBLISH = {
  tiktok: /^(pubblica|post|publish|posta|pubblica ora|post now)$/,
  instagram: /^(condividi|share|pubblica|publish|condividi ora|share now)$/,
};
const CAPTION_HINT = /(descri|didascalia|caption|aggiungi una|add a|scrivi|write|hashtag|di qualcosa|say something)/;
// Finestre di benvenuto, suggerimenti e permessi: si chiudono. Mai "Annulla"/"Elimina"/"Scarta".
const DISMISS = /^(ok|okay|ok, ho capito|ho capito|capito|got it|non ora|not now|chiudi|close|ignora|dismiss|piu tardi|later|maybe later|salta|skip|no grazie|no, grazie|no thanks|no, thanks|continua senza|consenti|allow|consenti solo questa volta|while using the app|mentre usi l'app)$/;
const REEL = /^(reel|reels)$/;
// Dopo il tocco su Pubblica: segni che il video sta uscendo.
const POSTING = /(pubblicazione in corso|in pubblicazione|caricamento|in caricamento|uploading|posting|condivisione in corso|sharing|pubblicato|posted|stiamo pubblicando|elaborazione|processing|finalizzazione|il tuo video e|your video is|your reel|il tuo reel)/;
// Schermate dove la ricetta non deve fare nulla da sola: decide il modello (che si ferma se serve).
const STOP = /(password|accedi|log in|login|verifica la tua|captcha|codice di verifica|violazione|limitat)/;

/** "tap 12 Pubblica" → { kind: 'tap', n: 12, target: 'pubblica' } */
function parseHist(h) {
  const s = String(h || '');
  const m = /^(\w+)(?:\s+(-?\d+))?\s*(.*?)(?:\s*→\s*ERRORE:.*)?$/i.exec(s);
  return { kind: (m?.[1] || '').toLowerCase(), n: m?.[2] != null ? Number(m[2]) : null, target: head(m?.[3] || ''), error: /→\s*ERRORE/i.test(s) };
}

const isField = (i) => /campo/i.test(String(i.kind || ''));
const isButton = (i) => /pulsante|spunta/i.test(String(i.kind || ''));
const find = (items, re, pred = () => true) => items.find(i => pred(i) && re.test(head(i.text)));

/** La descrizione nel campo contiene già il testo giusto? */
export function captionIn(field, expect) {
  const want = norm(expect).slice(0, 24);
  return !!want && norm(field?.text).includes(want);
}

/**
 * Prossima mossa della ricetta, o null se lo schermo non è uno di quelli previsti (allora decide il modello).
 * screen = { app, items: [{n, kind, text}] }, history = mosse già fatte ("tap 5 Avanti", "paste 9 …").
 */
export function recipeMove({ platform, screen, history = [], expect = '' }) {
  if (!PUBLISH[platform]) return null;
  const items = Array.isArray(screen?.items) ? screen.items : [];
  if (items.length < 2) return { do: 'wait', say: 'Aspetto che si apra l\'editor.' };
  const all = items.map(i => head(i.text)).join(' | ');
  if (STOP.test(all)) return null;
  const hist = history.map(parseHist);
  const count = (pred) => hist.filter(pred).length;
  const name = NAMES[platform];

  const published = hist.some(h => h.kind === 'tap' && !h.error && PUBLISH[platform].test(h.target));
  const publishBtn = find(items, PUBLISH[platform], isButton) || find(items, PUBLISH[platform]);
  const field = items.find(i => isField(i) && (CAPTION_HINT.test(norm(i.text)) || captionIn(i, expect))) || (publishBtn ? items.find(isField) : null);

  if (published) {
    // Il video sta uscendo, oppure l'editor si è chiuso (niente più campo né Pubblica): fatto.
    if (POSTING.test(all) || (!publishBtn && !field)) return { do: 'done', say: `Pubblicato su ${name}: il video è in caricamento.`, verified: 'schermo' };
    // Pubblica ancora lì: si aspetta un attimo (a volte ci mette), poi decide il modello.
    const waitsAfter = (() => { let k = 0; for (let i = hist.length - 1; i >= 0 && hist[i].kind === 'wait'; i--) k++; return k; })();
    if (waitsAfter < 2) return { do: 'wait', say: 'Aspetto che parta il caricamento.' };
    return null;
  }

  if (field) {
    if (captionIn(field, expect)) {
      if (publishBtn) return { do: 'tap', n: Number(publishBtn.n), say: `Pubblico su ${name}.` };
      return null;
    }
    if (count(h => h.kind === 'paste') < 2) return { do: 'paste', n: Number(field.n), say: 'Incollo la descrizione.' };
    return null;
  }

  // Instagram chiede dove condividerlo: sempre Reel.
  if (platform === 'instagram') {
    const reel = find(items, REEL);
    if (reel && !hist.some(h => h.kind === 'tap' && REEL.test(h.target))) return { do: 'tap', n: Number(reel.n), say: 'Scelgo Reel.' };
  }
  const next = find(items, NEXT, isButton) || find(items, NEXT);
  if (next && count(h => h.kind === 'tap' && NEXT.test(h.target)) < 4) return { do: 'tap', n: Number(next.n), say: 'Avanti.' };
  const dismiss = find(items, DISMISS, isButton);
  if (dismiss && count(h => h.kind === 'tap' && DISMISS.test(h.target)) < 3) return { do: 'tap', n: Number(dismiss.n), say: 'Chiudo il suggerimento.' };
  return null;
}
