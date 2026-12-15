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
    const box = document.querySelector('[role="textbox"][contenteditable="true"], textarea[aria-label*="didascalia" i], textarea[aria-label*="caption" i]');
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
    const own = doc.querySelector('input[type="file"][accept*="video"]') || doc.querySelector('input[type="file"]');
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


  /** Conferma vera: il modulo non c'è più E la pagina mostra la nostra descrizione o un messaggio esplicito. */
  function confirmedOnPage(pubBtn, caption) {
    const txt = (document.body?.innerText || '').toLowerCase();
    const flat = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '');
    const want = flat(caption).slice(0, 24);
    const ourPost = !!want && flat(txt).includes(want);
    const message = /(video pubblicato|reel condiviso|post pubblicato|pubblicazione in corso|in elaborazione|caricamento in corso|il tuo video e stato|il tuo video è stato|il tuo reel|your video (is|has been) (posted|published|being)|reel (shared|published)|video published|post published)/.test(txt);
    return !document.body.contains(pubBtn) && (ourPost || message);
  }

  async function publishVideo(payload = {}) {
    const U = window.KestraAdapters.util;
    if (payload.confirmed !== true) {
      return { ok: false, effect: '', evidence: 'Pubblicazione bloccata: manca conferma esplicita del Capo.', retryable: false };
    }
    if (!payload.filePath && !payload.fileBytesBase64) {
      return { ok: false, effect: '', evidence: 'File video mancante per il caricamento su Meta Business Suite.', retryable: false };
    }
    const caption = String(payload.descrizione || '').trim();
    U.step('Meta Business Suite aperta, scelgo il video');

    // 1. Il video. "Crea reel" mostra solo "Aggiungi video": un clic vero apre la finestra Apri, Chrome la
    //    intercetta e sceglie il file dal disco. Se il campo del file c'è già, lo si usa direttamente.
    let loaded = false;
    for (let i = 0; i < 40 && !loaded; i++) {
      if (needsLogin()) {
        return { ok: false, effect: '', evidence: 'Meta Business Suite chiede di accedere: in questo profilo di Chrome non sei collegato. Entra una volta su business.facebook.com e resta connesso.', retryable: false };
      }
      if (payload.filePath) {
        const add = U.formButton(ADD_VIDEO) || U.formButton(FROM_PC);
        if (add && i >= 2) loaded = await U.realChooseFile(add, payload.filePath);
        if (!loaded && findFileInput() && i >= 6) loaded = await U.realFile(payload.filePath, 'input[type="file"][accept*="video"]') || await U.realFile(payload.filePath);
      } else {
        const input = findFileInput();
        if (input) {
          const dt = new DataTransfer();
          dt.items.add(b64ToFile(payload.fileBytesBase64, payload.fileName));
          input.files = dt.files;
          input.dispatchEvent(new Event('change', { bubbles: true }));
          loaded = true;
        }
      }
      if (!loaded) await sleep(1000);
    }
    if (!loaded) {
      const where = (document.title || location.pathname || '').slice(0, 60);
      return { ok: false, effect: '', evidence: `Non sono riuscita a scegliere il video su Meta Business Suite (pagina: ${where}).`, retryable: true };
    }
    U.step('Video scelto, scrivo la didascalia');

    // 2. La didascalia ("Descrivi il tuo reel…"), scritta come da tastiera e controllata.
    let box = null;
    for (let i = 0; i < 40; i++) {
      box = document.querySelector('[role="textbox"][contenteditable="true"], textarea[aria-label*="didascalia" i], textarea[aria-label*="caption" i], textarea[placeholder*="descriv" i], textarea[placeholder*="describe" i], [contenteditable="true"][aria-label*="descri" i], [contenteditable="true"]');
      if (box) break;
      await sleep(1000);
    }
    if (caption) {
      if (!box) return { ok: false, effect: 'Video scelto', evidence: 'Campo didascalia non trovato su Meta Business Suite: non pubblico.', retryable: true };
      if (!(await U.realType(box, caption))) {
        return { ok: false, effect: 'Video scelto', evidence: 'La didascalia non è entrata nel campo su Meta Business Suite: non pubblico.', retryable: true };
      }
    }
    U.step('Didascalia scritta, vado avanti fino a Condividi');

    // 3. Crea › Modifica › Condividi: "Avanti" (abilitato a video caricato) finché compare il pulsante finale.
    let pubBtn = null, nexts = 0;
    const NEXT = /^(avanti|next|continua|continue)$/i;
    for (let i = 0; i < 240; i++) {
      // Finché c'è un "Avanti" (anche grigio, video in caricamento) non si è all'ultimo passo: la voce
      // "Condividi" dei passi in alto non va mai cliccata.
      const nextVisible = [...document.querySelectorAll('button, [role="button"]')].some(b => NEXT.test((b.innerText || '').trim()) && b.getBoundingClientRect().width);
      if (!nextVisible) {
        pubBtn = U.formButton(/^(pubblica|publish|condividi|share|condividi ora|share now)$/i);
        if (pubBtn) break;
      }
      const next = U.formButton(NEXT);
      if (next && nexts < 4) { nexts++; U.step(`Avanti (${nexts})`); await U.realClick(next); await sleep(2500); continue; }
      await sleep(1000);
    }
    if (!pubBtn) return { ok: false, effect: 'Video e didascalia caricati', evidence: 'Pulsante Condividi non comparso entro 4 minuti su Meta Business Suite (video ancora in caricamento?).', retryable: true };
    if (caption && box && document.body.contains(box) && !U.captionMatches(box, caption)) {
      return { ok: false, effect: 'Video caricato', evidence: 'La didascalia è sparita prima di Condividi su Meta Business Suite: non pubblico.', retryable: true };
    }
    if (payload.dryRun === true) {
      // Prova: tutto pronto, ma Condividi NON si preme (serve a controllare l'estensione senza pubblicare).
      U.step('Prova: Condividi pronto, NON premuto');
      pubBtn.style.outline = '3px solid #39ff14';
      return { ok: true, dryRun: true, effect: 'Prova: video e testo pronti su Meta Business Suite', evidence: `Prova riuscita: "${(pubBtn.innerText || 'Condividi').trim()}" pronto e NON premuto.`, retryable: false };
    }
    U.step('Premo Condividi');
    await U.realClick(pubBtn);

    let confirmed = false;
    const answered = new Set();
    for (let i = 0; i < 90 && !confirmed; i++) {
      await sleep(1000);
      const again = [...document.querySelectorAll('[role="dialog"] button, [role="dialog"] [role="button"]')].find(b =>
        !answered.has(b) && /^(condividi ora|share now|condividi|share|pubblica|publish|continua|continue|conferma|confirm)$/i.test((b.innerText || '').trim()));
      if (again && answered.size < 2) { answered.add(again); U.step(`Rispondo "${(again.innerText || '').trim()}"`); await U.realClick(again); continue; }
      confirmed = confirmedOnPage(pubBtn, caption);
    }
    if (!confirmed) {
      return { ok: false, verified: '', effect: 'Cliccato Condividi ma la pagina non conferma',
        evidence: `Cliccato "${(pubBtn.innerText || 'Condividi').trim()}" su Meta Business Suite, ma nessuna conferma in 90 s: controlla la finestra rimasta aperta.`, retryable: false };
    }
    return { ok: true, verified: 'pagina', effect: 'Reel pubblicato su Instagram da Meta Business Suite (confermato dal Capo).',
      evidence: `Cliccato "${(pubBtn.innerText || 'Condividi').trim()}" su Meta Business Suite e la pagina conferma.`, retryable: false };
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
