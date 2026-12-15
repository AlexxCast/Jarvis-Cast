// Adattatore Kestra Bridge per Meta Business Suite e Instagram Web.
// - Estrae metriche reali di Reel/Post (views/copertura, like, commenti, salvataggi, condivisioni, tempo medio);
// - Prepara la didascalia in bozza ma NON clicca MAI su Pubblica (conferma del Capo).

(() => {
  const { parseCompactNumber, parseDurationSec, parsePercent } = window.KestraAdapters.util;

  function readRows() {
    const samples = [];
    const rows = document.querySelectorAll('table tbody tr, [role="row"], article');
    rows.forEach((row, idx) => {
      const text = (row.innerText || '').trim();
      if (!text || text.length < 6) return;
      const lines = text.split(/\n+/).map(l => l.trim()).filter(Boolean);
      const titolo = (lines[0] || `Instagram #${idx + 1}`).slice(0, 120);
      const href = row.querySelector('a[href]')?.getAttribute('href') || '';
      const code = /\/(?:reel|p)\/([A-Za-z0-9_-]+)/.exec(href)?.[1];
      const id = code || `ig-${idx + 1}-${titolo.slice(0, 24).replace(/\W+/g, '')}`;

      const cells = [...row.querySelectorAll('td, [role="gridcell"], [role="cell"], span')].map(el => el.innerText.trim()).filter(Boolean);
      const nums = cells.filter(c => /^[0-9.,]+\s*[kKmM]?$/.test(c)).map(parseCompactNumber);
      const dur = cells.map(parseDurationSec).find(v => v > 0) || 0;
      const pct = cells.map(parsePercent).find(v => v > 0) || 0;

      if (!nums.length && !dur && !pct) return;
      samples.push({
        id,
        titolo,
        piattaforma: 'instagram',
        fonte: 'meta-suite-bridge',
        numeri: {
          views: nums[0] || 0,
          like: nums[1] || 0,
          commenti: nums[2] || 0,
          salvataggi: nums[3] || 0,
          condivisioni: nums[4] || 0,
          watchTimeSec: dur,
          completionPct: pct,
        },
      });
    });
    return samples.slice(0, 25);
  }

  function prepareUpload(payload = {}) {
    const caption = String(payload.descrizione || payload.caption || '').trim();
    const box = document.querySelector('[contenteditable="true"][aria-label*="descri" i], [contenteditable="true"][aria-label*="didascalia" i], [contenteditable="true"][aria-label*="caption" i]') || document.querySelector('[role="textbox"][contenteditable="true"], textarea[aria-label*="didascalia" i], textarea[aria-label*="caption" i]');
    if (!box) {
      return { ok: false, effect: '', evidence: 'Campo didascalia non trovato su Meta Business Suite / Instagram.', retryable: true };
    }
    if (caption) {
      box.focus();
      if (box.tagName === 'TEXTAREA') {
        box.value = caption;
        box.dispatchEvent(new Event('input', { bubbles: true }));
      } else {
        box.textContent = caption;
        box.dispatchEvent(new InputEvent('input', { bubbles: true, data: caption }));
      }
    }
    const pubBtn = [...document.querySelectorAll('button, [role="button"]')].find(b => /\b(pubblica|publish|condividi|share)\b/i.test(b.innerText || ''));
    if (pubBtn) pubBtn.style.outline = '3px solid #39ff14';
    return {
      ok: true,
      effect: 'Didascalia compilata su Meta/Instagram; in attesa della conferma del Capo sul pulsante Pubblica.',
      evidence: pubBtn ? 'Pulsante Pubblica evidenziato (non cliccato).' : 'Didascalia compilata.',
      retryable: false,
    };
  }

  const sleep = (ms) => new Promise(r => setTimeout(r, ms));

  const ADD_VIDEO = /^(aggiungi (un )?video|add (a )?video|carica (un )?video|upload (a )?video|aggiungi contenuti multimediali|add media)$/i;
  const FROM_PC = /^(carica dal computer|dal computer|carica dal desktop|upload from (desktop|computer)|from (desktop|computer))$/i;

  /** Il campo per il file, anche dentro un riquadro della stessa pagina. */
  function findFileInput(doc = document) {
    const own = doc.querySelector('input[data-kestra-file]') || doc.querySelector('input[type="file"][accept*="video"]') || doc.querySelector('input[type="file"]');
    if (own) return own;
    for (const f of doc.querySelectorAll('iframe')) {
      try { const d = f.contentDocument; if (d) { const x = findFileInput(d); if (x) return x; } } catch { /* altro dominio */ }
    }
    return null;
  }

  function findButton(re, skip) {
    return [...document.querySelectorAll('button, [role="button"], [role="menuitem"], a')].find(b =>
      !skip.has(b) && re.test((b.innerText || b.getAttribute('aria-label') || '').trim()) && b.getAttribute('aria-disabled') !== 'true');
  }

  /** Pagina di accesso invece del composer: inutile aspettare. */
  function needsLogin() {
    if (/\/login|checkpoint|loginpage/i.test(location.pathname + location.search)) return true;
    return Boolean(document.querySelector('input[type="password"]')) && !findFileInput();
  }

  function b64ToFile(b64, name) {
    const bin = atob(b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new File([arr], name || 'monomythos.mp4', { type: 'video/mp4' });
  }

  const flatText = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '');
  /** Quante volte la didascalia voluta è nel campo (15/12: era finita dentro due volte). */
  function captionCount(box, text) {
    const want = flatText(text).slice(0, 24);
    const have = flatText(box.tagName === 'TEXTAREA' ? box.value : box.innerText);
    return want ? have.split(want).length - 1 : 0;
  }

  /** Per lo storico: dove il testo nel campo smette di coincidere con la didascalia (solo pochi caratteri). */
  function captionDiff(box, text) {
    const want = flatText(text);
    const have = flatText(box.tagName === 'TEXTAREA' ? box.value : box.innerText);
    let i = 0;
    while (i < want.length && i < have.length && want[i] === have[i]) i++;
    return `coincide per ${i} lettere; campo da lì: "${have.slice(i, i + 12)}", atteso: "${want.slice(i, i + 12)}"; campo inizia con "${have.slice(0, 8)}"`;
  }

  /**
   * Scrive la didascalia UNA volta. L'editor di Meta aggiorna il testo con un attimo di ritardo: prima si aspetta,
   * e si incolla solo se il campo è ancora vuoto. Se il testo risulta doppio si svuota e si riscrive.
   */
  const CAPTION_SEL = '[contenteditable="true"][aria-label*="descri" i], [contenteditable="true"][aria-label*="didascalia" i], [contenteditable="true"][aria-label*="caption" i]';
  async function writeCaption(box, text) {
    const { step } = window.KestraAdapters.util;
    // 15/12: quando Meta finisce di elaborare il video ridisegna il composer e il campo può essere sostituito:
    // si lavora sempre sul campo che c'è adesso nella pagina.
    const fresh = () => { if (!document.body.contains(box)) { const nb = document.querySelector(CAPTION_SEL); if (nb) { box = nb; step('Instagram: il campo didascalia è stato ridisegnato, uso quello nuovo'); } } return box; };
    const boxText = () => (box.tagName === 'TEXTAREA' ? box.value : box.innerText) || '';
    // L'editor di Meta aggiorna il testo con ritardo (15/12: dopo 1 s ancora vuoto, poi la didascalia doppia).
    const waitCount = async (ms) => {
      let n = 0;
      for (let t = 0; t < ms; t += 500) { n = captionCount(fresh(), text); if (n > 0) break; await sleep(500); }
      return n;
    };
    const selectInside = () => {
      fresh(); box.focus();
      const sel = window.getSelection(); const r = document.createRange();
      r.selectNodeContents(box); sel.removeAllRanges(); sel.addRange(r);
      return box.contains(sel.anchorNode);
    };
    // Chiude la tendina dei suggerimenti (hashtag, menzioni) senza sceglierne uno.
    const closeSuggestions = () => box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }));
    const clear = async () => { if (selectInside()) document.execCommand('delete', false, null); closeSuggestions(); await sleep(800); };
    step(`Instagram: campo didascalia: aria-label="${(box.getAttribute('aria-label') || '').slice(0, 40)}", testo già presente ${boxText().trim().length} caratteri`);
    for (let attempt = 0; attempt < 2; attempt++) {
      fresh(); box.focus();
      if (box.tagName === 'TEXTAREA') {
        const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(box), 'value')?.set;
        if (setter) setter.call(box, text); else box.value = text;
        box.dispatchEvent(new Event('input', { bubbles: true }));
      } else if (!selectInside()) {
        step('Instagram: non riesco a mettere il cursore dentro il campo didascalia: non scrivo');
        return false;
      } else if (attempt === 0) {
        // Incolla: l'editor di Meta lo prende in un colpo solo, senza far scattare i suggerimenti a ogni "#".
        const dt = new DataTransfer();
        dt.setData('text/plain', text);
        box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
        closeSuggestions();
      } else {
        step('Instagram: riprovo la didascalia come da tastiera');
        document.execCommand('insertText', false, text);
        closeSuggestions();
      }
      let n = await waitCount(5000);
      await sleep(800);
      n = captionCount(fresh(), text);
      step(`Instagram: didascalia nel campo ${n} volta/e (tentativo ${attempt + 1}, campo ${boxText().trim().length} caratteri, ancora nella pagina: ${document.body.contains(box)}; ${captionDiff(box, text)})`);
      // Una volta sola E tutta intera: inizio, fine e lunghezza (15/12: il campo era rimasto senza l'inizio).
      const w = flatText(text), h = flatText(boxText());
      const whole = h.startsWith(w.slice(0, 24)) && h.includes(w.slice(-20)) && Math.abs(h.length - w.length) <= Math.max(10, w.length * 0.05);
      if (n === 1 && whole) return box;
      if (n === 1) step(`Instagram: didascalia presente ma non intera (campo ${h.length} lettere, attese ${w.length})`);
      await clear();
    }
    return false;
  }

  // 15/12: carta visione è uscita durante una PROVA. Dopo il clic su "Avanti" il cursore resta su quel pulsante,
  // che Meta trasforma in "Condividi": un Invio o uno spazio battuto in un'altra finestra (Chrome era in primo piano)
  // lo preme. Dopo ogni nostro clic il cursore si toglie da qualunque pulsante.
  function dropFocus() {
    try { if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur(); } catch { /* niente */ }
  }

  async function publishVideo(payload = {}) {
    if (payload.confirmed !== true) {
      return { ok: false, effect: '', evidence: 'Pubblicazione bloccata: manca conferma esplicita del Capo.', retryable: false };
    }
    if (!payload.fileBytesBase64) {
      return { ok: false, effect: '', evidence: 'File video mancante per il caricamento su Meta Business Suite.', retryable: false };
    }
    const { step, snapshot } = window.KestraAdapters.util;
    step(`Instagram: inizio | ${snapshot()}`);
    let input = null;
    const tapped = new Set();
    // Il clic su "Aggiungi video" non apre la finestra di Windows: main_world.js tiene il campo file per noi.
    document.documentElement.dataset.kestraCapture = '1';
    // main_world.js segna la pagina appena parte: se manca, la cattura del campo file non c'è.
    const captureOn = document.documentElement.dataset.kestraMain === '1';
    step(`Instagram: cattura del campo file ${captureOn ? 'attiva' : 'NON attiva (main_world.js non caricato)'}`);
    for (let i = 0; i < 40; i++) {
      if (needsLogin()) {
        step(`Instagram: pagina di accesso | ${snapshot()}`);
        return { ok: false, effect: '', evidence: 'Meta Business Suite chiede di accedere: in questo profilo di Chrome non sei collegato. Entra una volta su business.facebook.com e resta connesso.', retryable: false };
      }
      input = findFileInput();
      if (input) break;
      // Il composer dei Reel a volte mostra solo "Aggiungi video": il campo per il file compare dopo il tocco
      // (e dopo "Carica dal computer" nel menu). Il tocco finto non apre la finestra di Windows, crea solo il campo.
      if (i >= 4) {
        const btn = findButton(ADD_VIDEO, tapped) || findButton(FROM_PC, tapped);
        if (btn) {
          tapped.add(btn);
          step(`Instagram: tocco "${(btn.innerText || btn.getAttribute('aria-label') || '').trim().slice(0, 30)}" (<${btn.tagName.toLowerCase()}>)`);
          btn.click();
        }
      }
      if (i % 10 === 9) step(`Instagram: ancora nessun campo file dopo ${i + 1} s | ${snapshot()}`);
      await sleep(1000);
    }
    delete document.documentElement.dataset.kestraCapture;
    if (!input) {
      step(`Instagram: campo file MAI trovato (cattura ${captureOn ? 'attiva' : 'assente'}, tocchi ${tapped.size}) | ${snapshot()}`);
      const where = (document.title || location.pathname || '').slice(0, 60);
      return { ok: false, effect: '', evidence: `Input di caricamento video non trovato su Meta Business Suite (pagina: ${where}).`, retryable: true };
    }
    step(`Instagram: campo file trovato (${input.hasAttribute('data-kestra-file') ? 'catturato da Aggiungi video' : 'già nella pagina'}, accept=${input.accept || '-'})`);
    const file = b64ToFile(payload.fileBytesBase64, payload.fileName);
    step(`Instagram: video pronto da inserire (${Math.round(file.size / 1024)} KB, base64 ${String(payload.fileBytesBase64 || '').length} caratteri)`);
    if (!file.size) return { ok: false, effect: '', evidence: 'Il video arrivato alla pagina di Meta è vuoto (0 KB): non pubblico.', retryable: true };
    const dt = new DataTransfer();
    dt.items.add(file);
    input.files = dt.files;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    step(`Instagram: video inserito nel campo (${input.files?.length || 0} file, ${Math.round((input.files?.[0]?.size || 0) / 1024)} KB)`);
    await sleep(3000);
    step(`Instagram: dopo l'inserimento | ${snapshot()}`);

    // 15/12: scrivere mentre Meta elabora il video rompeva i "Dettagli del reel" (il composer si ridisegna e Meta
    // rimette la bozza). Prima si aspetta che il video sia pronto: "Avanti" in fondo attivo.
    const footerNext = () => [...document.querySelectorAll('button, [role="button"]')].find(b => /^(?:avanti|next)$/i.test((b.innerText || '').trim()) && !b.disabled && b.getAttribute('aria-disabled') !== 'true');
    for (let i = 0; i < 180 && !footerNext(); i++) {
      if (i % 20 === 19) step(`Instagram: aspetto che Meta finisca di elaborare il video (${i + 1} s) | ${snapshot()}`);
      await sleep(1000);
    }
    step(footerNext() ? 'Instagram: video elaborato (Avanti attivo), ora scrivo la didascalia' : `Instagram: Avanti non si attiva, provo lo stesso | ${snapshot()}`);
    await sleep(2000);
    if (/dettagli del reel sono temporaneamente non disponibili|reel details are temporarily unavailable/i.test(document.body?.innerText || '')) {
      step(`Instagram: Meta dice "I dettagli del reel sono temporaneamente non disponibili" | ${snapshot()}`);
      return { ok: false, effect: 'Video caricato', evidence: 'Meta Business Suite dice "I dettagli del reel sono temporaneamente non disponibili": non posso scrivere la didascalia, non pubblico.', retryable: true };
    }
    let box = null;
    for (let i = 0; i < 30; i++) {
      box = document.querySelector('[contenteditable="true"][aria-label*="descri" i], [contenteditable="true"][aria-label*="didascalia" i], [contenteditable="true"][aria-label*="caption" i]') || document.querySelector('[role="textbox"][contenteditable="true"], textarea[aria-label*="didascalia" i], textarea[aria-label*="caption" i], textarea[placeholder*="descriv" i], textarea[placeholder*="describe" i], [contenteditable="true"][aria-label*="descri" i]');
      if (box) break;
      await sleep(1000);
    }
    step(box ? `Instagram: campo didascalia trovato (<${box.tagName.toLowerCase()}>)` : `Instagram: campo didascalia NON trovato | ${snapshot()}`);
    // Mai pubblicare senza la descrizione giusta: si scrive come una persona e si controlla che ci sia.
    if (payload.descrizione) {
      if (!box) return { ok: false, effect: 'Video caricato', evidence: 'Campo descrizione non trovato su Meta Business Suite: non pubblico.', retryable: true };
      const written = await writeCaption(box, payload.descrizione);
      if (written) box = written;
      if (!written) {
        step(`Instagram: didascalia NON entrata | ${snapshot()}`);
        return { ok: false, effect: 'Video caricato', evidence: 'La descrizione non è entrata nel campo su Meta Business Suite: non pubblico.', retryable: true };
      }
      await sleep(800);
      step('Instagram: didascalia scritta');
    }

    // "Crea reel" ha tre passi: Crea › Modifica › Condividi. Si va avanti con "Avanti" (abilitato quando il video
    // è caricato) finché compare il pulsante finale. Si prende l'ultimo pulsante che corrisponde: quello in fondo
    // alla pagina, non la voce "Condividi" dei passi in alto.
    const enabled = (b) => !b.disabled && b.getAttribute('aria-disabled') !== 'true';
    const lastButton = (re) => [...document.querySelectorAll('button, [role="button"]')].filter(b => re.test((b.innerText || '').trim()) && enabled(b)).pop();
    // 15/12: "Condividi" c'è anche tra i passi in alto (Crea › Modifica › Condividi). Il pulsante finale vale solo
    // quando in fondo non c'è più "Avanti" (attivo o no) ed è nella barra in basso insieme ad "Annulla"/"Indietro".
    const anyNext = () => [...document.querySelectorAll('button, [role="button"]')].find(b => /^(?:avanti|next)$/i.test((b.innerText || '').trim()));
    // 15/12 prova 3: il bordo verde è finito sul "Condividi" dei passi in alto. Il passo si riconosce dal testo
    // corto vicino ("Crea · Modifica · Condividi"), non dalla posizione sullo schermo.
    const isStepper = (b) => {
      let el = b;
      for (let k = 0; k < 5 && el; k++, el = el.parentElement) {
        const t = (el.innerText || '').replace(/\s+/g, ' ').trim();
        if (t.length < 60 && /crea/i.test(t) && /modifica/i.test(t) && /condividi/i.test(t)) return true;
      }
      return false;
    };
    // Il pulsante finale sta nella barra in fondo insieme a "Indietro" (15/12: "Condividi ora" e i passi in alto no).
    const inFooter = (b) => {
      let el = b.parentElement;
      for (let k = 0; k < 6 && el; k++, el = el.parentElement) {
        const btns = [...el.querySelectorAll('button, [role="button"]')].map(x => (x.innerText || '').trim());
        if (btns.some(t => /^(?:indietro|back)$/i.test(t))) return !btns.some(t => /^crea$/i.test(t));
      }
      return false;
    };
    const finalShare = () => [...document.querySelectorAll('button, [role="button"]')].filter(b =>
      /^(?:pubblica|publish|condividi|share)$/i.test((b.innerText || '').trim()) && enabled(b) && !isStepper(b) && inFooter(b)).pop();
    let pubBtn = null, nexts = 0;
    for (let i = 0; i < 180; i++) {
      const next = lastButton(/^(?:avanti|next|continua|continue)$/i);
      if (next && nexts < 4) { next.click(); nexts++; dropFocus(); step(`Instagram: premuto "${next.innerText.trim()}" (${nexts})`); await sleep(2500); step(`Instagram: dopo Avanti ${nexts} | ${snapshot()}`); continue; }
      if (!anyNext()) { pubBtn = finalShare(); if (pubBtn) break; }
      if (i % 20 === 19) step(`Instagram: aspetto ${anyNext() ? 'Avanti attivo' : 'Condividi in fondo'} da ${i + 1} s | ${snapshot()}`);
      await sleep(1000);
    }
    if (!pubBtn) step(`Instagram: Condividi MAI attivo | ${snapshot()}`);
    // La descrizione deve esserci ancora all'ultimo passo (se il campo è ancora visibile).
    if (pubBtn && payload.descrizione && box && document.body.contains(box) && !window.KestraAdapters.util.captionMatches?.(box, payload.descrizione)) {
      return { ok: false, effect: 'Video caricato', evidence: 'La descrizione è sparita prima di Condividi su Meta Business Suite: non pubblico.', retryable: true };
    }
    if (!pubBtn) {
      return { ok: false, effect: 'Video e didascalia caricati', evidence: 'Pulsante Condividi non abilitato entro 2 minuti su Meta Business Suite (video ancora in caricamento?).', retryable: true };
    }
    { const r = pubBtn.getBoundingClientRect(); step(`Instagram: pulsante Condividi pronto (Avanti premuto ${nexts} volte; <${pubBtn.tagName.toLowerCase()}> a ${Math.round(r.top)}/${window.innerHeight} px, didascalia ${box && document.body.contains(box) ? captionCount(box, payload.descrizione || '') + ' volta/e' : 'non più visibile'})`); }
    if (box && document.body.contains(box) && payload.descrizione && captionCount(box, payload.descrizione) > 1) {
      return { ok: false, effect: 'Video caricato', evidence: 'La didascalia risulta doppia su Meta Business Suite: non pubblico.', retryable: true };
    }
    if (payload.dryRun === true) {
      dropFocus();
      // Prova: tutto pronto, ma Condividi NON si preme (serve a controllare l'estensione senza pubblicare).
      pubBtn.style.outline = '3px solid #39ff14';
      return { ok: true, dryRun: true, effect: 'Prova: video e didascalia pronti su Meta Business Suite', evidence: `Prova riuscita: "${(pubBtn.innerText || 'Condividi').trim()}" pronto e NON premuto.`, retryable: false };
    }
    pubBtn.click();
    // Dopo il clic: si cerca la conferma sulla pagina. Il clic c'è stato, quindi l'esito resta "pubblicato"
    // (mai ritentare: sarebbe un doppione); la conferma vera arriva poi dalle statistiche.
    // A volte compare una seconda domanda ("Pubblica ora?", "Continua", controllo del contenuto in corso):
    // si risponde di sì, al massimo due volte. Mai "Annulla" o "Scarta".
    let confirmed = false;
    const answered = new Set();
    for (let i = 0; i < 60 && !confirmed; i++) {
      await sleep(1000);
      const again = [...document.querySelectorAll('[role="dialog"] button, [role="dialog"] [role="button"], [class*="modal" i] button')].find(b =>
        !answered.has(b) && /^(pubblica ora|post now|pubblica comunque|post anyway|continua|continue|conferma|confirm|pubblica|post|condividi|share)$/i.test((b.innerText || '').trim()));
      if (again && answered.size < 2) { answered.add(again); again.click(); continue; }
      // Conferma vera: il modulo è sparito E la pagina mostra la nostra descrizione (il post nuovo in lista)
      // oppure un messaggio esplicito di pubblicazione. La parola "post" da sola non basta (è anche nel menu).
      const txt = (document.body?.innerText || '').toLowerCase();
      const flatBody = txt.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '');
      const want = String(payload.descrizione || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '').slice(0, 24);
      const ourPost = !!want && flatBody.includes(want);
      const message = /(video pubblicato|reel condiviso|post pubblicato|pubblicazione in corso|in elaborazione|caricamento in corso|your video (is|has been) (posted|published|being)|reel (shared|published)|il tuo (video|reel) (e stato|è stato|sara|sarà))/.test(txt);
      confirmed = !document.body.contains(pubBtn) && (ourPost || message);
    }
    if (!confirmed) {
      // Il clic c'è stato ma la pagina non conferma: la scheda resta aperta e lo si dice (mai ritentare da soli).
      return {
        ok: false,
        verified: '',
        effect: 'Cliccato Pubblica ma la pagina non conferma',
        evidence: `Cliccato "${(pubBtn.innerText || 'Pubblica').trim()}" su Meta Business Suite, ma nessuna conferma in 60 s: controlla la scheda aperta.`,
        retryable: false,
      };
    }
    return {
      ok: true,
      verified: 'pagina',
      effect: 'Video caricato e pubblicato su Meta Business Suite / Instagram (confermato dal Capo).',
      evidence: `Cliccato "${(pubBtn.innerText || 'Pubblica').trim()}" su Meta Business Suite.`,
      retryable: false,
    };
  }

  window.KestraAdapters.register({
    id: 'meta_suite',
    missionId: 'monomythos',
    label: 'Meta Business Suite / Instagram',
    match: (url) => /(?:business\.facebook\.com|instagram\.com)/i.test(url),
    readMetrics: readRows,
    prepareUpload,
    publishVideo,
  });
})();
