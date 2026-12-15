// Adattatore Kestra Bridge per TikTok Studio (https://www.tiktok.com/tiktokstudio*).
// Estrattore semantico: NON dipende dalle classi CSS offuscate di React.
// - Nella vista Post/Contenuti riconosce ogni riga dal badge durata (es. "00:08") e legge titolo, durata, views, like, commenti;
// - Nella vista Analitica legge anche tempo medio di visione e % completamento;
// - In upload compila la descrizione ma NON clicca MAI su Pubblica (conferma del Capo).

(() => {
  const { parseCompactNumber, parseDurationSec, parsePercent } = window.KestraAdapters.util;

  const NUM_RE = /^[0-9]+(?:[.,][0-9]+)?\s*[kKmMbB]?$/;
  const DUR_RE = /^\d{1,2}:\d{2}$/;
  const DATE_RE = /^\d{1,2}\s+[a-z]{3,4}\.?\s+\d{1,2}:\d{2}$/i;
  const NOISE_RE = /^(?:tutti|solo io|amici|fissato|privato|pubblico|everyone|friends|only me|pinned)$/i;

  function tokenizeText(raw) {
    return String(raw || '').split(/[\n\t]+/).map(s => s.trim()).filter(Boolean);
  }

  function findRowFromBadge(badge) {
    let cur = badge.parentElement;
    for (let depth = 0; cur && depth < 16; depth++, cur = cur.parentElement) {
      const rect = cur.getBoundingClientRect();
      if (rect.width >= 450 && rect.height >= 44 && rect.height <= 300) {
        const tokens = tokenizeText(cur.innerText);
        const pureNums = tokens.filter(l => NUM_RE.test(l));
        if (pureNums.length >= 2) return cur;
      }
    }
    return null;
  }

  function extractFromRow(row, idx) {
    const lines = tokenizeText(row.innerText);
    if (lines.length < 3) return null;

    const durLine = lines.find(l => DUR_RE.test(l)) || '';
    const durata = durLine ? parseDurationSec(durLine) : 0;
    const dataLine = lines.find(l => DATE_RE.test(l)) || '';

    // Numeri puri in ordine da sinistra a destra: Visualizzazioni, Mi piace, Commenti (, Condivisioni)
    const nums = lines.filter(l => NUM_RE.test(l)).map(parseCompactNumber);
    const pct = lines.map(parsePercent).find(v => v > 0) || 0;
    const watchSec = lines
      .filter(l => l !== durLine && (/\d+\s*s\b/i.test(l) || (DUR_RE.test(l) && l !== durLine)))
      .map(parseDurationSec)
      .find(v => v > 0) || 0;

    if (!nums.length && !watchSec && !pct) return null;

    const titleCandidates = lines.filter(l =>
      !NUM_RE.test(l) && !DUR_RE.test(l) && !DATE_RE.test(l) && !NOISE_RE.test(l) && !/%/.test(l) && l.length >= 4
    );
    const titolo = (titleCandidates.sort((a, b) => b.length - a.length)[0] || `TikTok #${idx + 1}`).slice(0, 120);

    const href = row.querySelector('a[href]')?.getAttribute('href') || '';
    const idMatch = /(\d{12,22})/.exec(href);
    const slug = titolo.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 28);
    const id = idMatch ? idMatch[1] : `tt-${slug || idx + 1}`;

    return {
      id,
      titolo,
      piattaforma: 'tiktok',
      data: dataLine || undefined,
      fonte: 'tiktok-studio-bridge',
      parametri: { durata },
      numeri: {
        views: nums[0] || 0,
        like: nums[1] || 0,
        commenti: nums[2] || 0,
        condivisioni: nums[3] || 0,
        watchTimeSec: watchSec,
        completionPct: pct,
      },
    };
  }

  /** Fallback indipendente dal DOM: legge i blocchi durata -> titolo -> privacy -> numeri dal testo pagina. */
  function readFromPageText() {
    const tokens = tokenizeText(document.body?.innerText || '');
    const out = [];
    for (let i = 0; i < tokens.length; i++) {
      if (!DUR_RE.test(tokens[i])) continue;
      const durata = parseDurationSec(tokens[i]);
      const block = [];
      let j = i + 1;
      for (; j < Math.min(tokens.length, i + 14); j++) {
        if (DUR_RE.test(tokens[j])) break;
        block.push(tokens[j]);
      }
      const nums = block.filter(t => NUM_RE.test(t)).map(parseCompactNumber);
      if (nums.length < 2) continue;
      const dataLine = block.find(t => DATE_RE.test(t)) || '';
      const titleCandidates = block.filter(t =>
        !NUM_RE.test(t) && !DATE_RE.test(t) && !NOISE_RE.test(t) && !/%/.test(t) && t.length >= 4
      );
      const titolo = (titleCandidates.sort((a, b) => b.length - a.length)[0] || `TikTok #${out.length + 1}`).slice(0, 120);
      const slug = titolo.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 28);
      out.push({
        id: `tt-${slug || out.length + 1}`,
        titolo,
        piattaforma: 'tiktok',
        data: dataLine || undefined,
        fonte: 'tiktok-studio-bridge',
        parametri: { durata },
        numeri: {
          views: nums[0] || 0,
          like: nums[1] || 0,
          commenti: nums[2] || 0,
          condivisioni: nums[3] || 0,
          watchTimeSec: 0,
          completionPct: 0,
        },
      });
      i = j - 1;
      if (out.length >= 25) break;
    }
    return out;
  }

  function readRows() {
    const rowSet = new Set();

    // 1. Metodo semantico principale: parte dai badge durata ("00:08", "00:06") sulle miniature dei post.
    const candidates = document.querySelectorAll('span, div, time, p');
    for (const el of candidates) {
      if (el.children.length > 1) continue;
      const txt = (el.textContent || '').trim();
      if (!DUR_RE.test(txt)) continue;
      const row = findRowFromBadge(el);
      if (row) rowSet.add(row);
    }

    // 2. Fallback: eventuali tabelle classiche o role="row" (vista Analitica).
    if (!rowSet.size) {
      document.querySelectorAll('table tbody tr, [role="row"]').forEach(r => rowSet.add(r));
    }

    const samples = [];
    const seenIds = new Set();
    let idx = 0;
    for (const row of rowSet) {
      const item = extractFromRow(row, idx++);
      if (!item || seenIds.has(item.id)) continue;
      seenIds.add(item.id);
      samples.push(item);
      if (samples.length >= 25) break;
    }
    // 3. Fallback globale sul testo visibile della pagina (indipendente dalla profondità React).
    if (!samples.length) return readFromPageText();
    return samples;
  }

  function prepareUpload(payload = {}) {
    const caption = String(payload.descrizione || payload.caption || '').trim();
    const box = document.querySelector('[contenteditable="true"], textarea[placeholder*="caption" i], textarea[placeholder*="descr" i]');
    if (!box) {
      return { ok: false, effect: '', evidence: 'Campo descrizione non trovato su TikTok Studio (apri la pagina di caricamento).', retryable: true };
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
    // Regola ferrea: MAI cliccare Pubblica in automatico. Evidenzia solo il pulsante al Capo.
    const pubBtn = [...document.querySelectorAll('button')].find(b => /\b(pubblica|post)\b/i.test(b.innerText || ''));
    if (pubBtn) pubBtn.style.outline = '3px solid #39ff14';
    return {
      ok: true,
      effect: 'Descrizione compilata su TikTok Studio; in attesa della conferma del Capo sul pulsante Pubblica.',
      evidence: pubBtn ? 'Pulsante Pubblica evidenziato (non cliccato).' : 'Descrizione compilata.',
      retryable: false,
    };
  }

  const sleep = (ms) => new Promise(r => setTimeout(r, ms));

  function b64ToFile(b64, name) {
    const bin = atob(b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new File([arr], name || 'monomythos.mp4', { type: 'video/mp4' });
  }

  /** TikTok Studio mostra la pagina "Si è verificato un problema" quando la sua app va in errore. */
  function pageCrashed() {
    return /si è verificato un problema|something went wrong/i.test(document.body?.innerText || '')
      && !document.querySelector('input[type="file"]');
  }

  /**
   * Scrive la descrizione nell'editor Draft.js di TikTok come un "incolla": seleziona solo dentro l'editor
   * (Ctrl+A) e incolla. 15/12: selezionare a mano i nodi dell'editor e inserire il testo mandava in errore
   * tutta la pagina ("Si è verificato un problema").
   */
  async function writeCaption(box, text) {
    const { captionMatches } = window.KestraAdapters.util;
    if (box.tagName === 'TEXTAREA' || box.tagName === 'INPUT') return window.KestraAdapters.util.setEditableText(box, text);
    box.focus();
    await sleep(300);
    try { document.execCommand('selectAll', false, null); } catch { /* niente */ }
    try {
      const dt = new DataTransfer();
      dt.setData('text/plain', text);
      box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    } catch { /* sotto */ }
    await sleep(1200);
    const step = window.KestraAdapters.util.step;
    if (pageCrashed()) { step('TikTok: pagina in errore subito dopo l\'incolla della descrizione'); return false; }
    if (captionMatches(box, text)) { step('TikTok: descrizione entrata con l\'incolla'); return true; }
    step('TikTok: l\'incolla non ha messo la descrizione, provo come da tastiera');
    // Seconda strada, sempre restando dentro l'editor: inserimento come da tastiera.
    box.focus();
    try { document.execCommand('selectAll', false, null); document.execCommand('insertText', false, text); } catch { /* niente */ }
    await sleep(1200);
    const ok = !pageCrashed() && captionMatches(box, text);
    step(ok ? 'TikTok: descrizione entrata come da tastiera' : `TikTok: descrizione non entrata neanche da tastiera${pageCrashed() ? ' (pagina in errore)' : ''}`);
    return ok;
  }

  function hasCaptcha() {
    return Boolean(document.querySelector('[class*="captcha" i], [id*="captcha" i], iframe[src*="captcha" i]'));
  }

  async function publishVideo(payload = {}) {
    if (payload.confirmed !== true) {
      return { ok: false, effect: '', evidence: 'Pubblicazione bloccata: manca conferma esplicita del Capo.', retryable: false };
    }
    if (!payload.fileBytesBase64) {
      return { ok: false, effect: '', evidence: 'File video mancante per il caricamento su TikTok Studio.', retryable: false };
    }
    if (hasCaptcha()) {
      return { ok: false, effect: '', evidence: 'TikTok richiede una verifica di sicurezza (CAPTCHA): completa a mano.', retryable: false };
    }

    const { step, snapshot } = window.KestraAdapters.util;
    step(`TikTok: inizio | ${snapshot()}`);
    // 1. Trova l'input file video e inietta il file .mp4 tramite DataTransfer.
    let input = null;
    for (let i = 0; i < 15; i++) {
      input = document.querySelector('input[type="file"][accept*="video"], input[type="file"]');
      if (input) break;
      await sleep(1000);
    }
    if (!input) {
      step(`TikTok: campo file MAI trovato | ${snapshot()}`);
      return { ok: false, effect: '', evidence: 'Input di caricamento video non trovato su TikTok Studio.', retryable: true };
    }
    step(`TikTok: campo file trovato (accept=${input.accept || '-'})`);
    const dt = new DataTransfer();
    dt.items.add(b64ToFile(payload.fileBytesBase64, payload.fileName));
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    step(`TikTok: video inserito (${Math.round((dt.files[0]?.size || 0) / 1024)} KB)`);
    // Si lascia partire il caricamento prima di toccare la descrizione.
    await sleep(5000);
    step(`TikTok: dopo l'inserimento | ${snapshot()}`);

    // 2. Attende che appaia il campo descrizione e lo compila.
    let box = null;
    for (let i = 0; i < 30; i++) {
      if (hasCaptcha()) return { ok: false, effect: '', evidence: 'Verifica CAPTCHA comparsa durante il caricamento: completa a mano.', retryable: false };
      // Prima l'editor della didascalia (Draft.js), poi qualunque campo modificabile.
      box = document.querySelector('[data-e2e="caption_container"] [contenteditable="true"], .public-DraftEditor-content[contenteditable="true"], [contenteditable="true"], textarea[placeholder*="caption" i], textarea[placeholder*="descr" i]');
      if (box) break;
      await sleep(1000);
    }
    step(box ? `TikTok: campo descrizione trovato (<${box.tagName.toLowerCase()} class="${String(box.className).slice(0, 40)}">, testo già presente: ${(box.innerText || box.value || '').trim().length} caratteri)` : `TikTok: campo descrizione NON trovato | ${snapshot()}`);
    // Mai pubblicare senza la descrizione giusta: si scrive come una persona e si controlla che ci sia.
    if (payload.descrizione) {
      if (!box) return { ok: false, effect: 'Video caricato', evidence: 'Campo descrizione non trovato su TikTok Studio: non pubblico.', retryable: true };
      if (!(await writeCaption(box, payload.descrizione))) {
        step(`TikTok: descrizione NON entrata | ${snapshot()}`);
        if (pageCrashed()) return { ok: false, effect: 'Video caricato', evidence: 'TikTok Studio è andato in errore ("Si è verificato un problema") mentre scrivevo la descrizione: non pubblico.', retryable: true };
        return { ok: false, effect: 'Video caricato', evidence: 'La descrizione non è entrata nel campo su TikTok Studio: non pubblico.', retryable: true };
      }
      await sleep(800);
      step(`TikTok: descrizione scritta | ${snapshot()}`);
    }

    // 3. Attende che il pulsante Pubblica/Post sia abilitato e lo clicca (conferma già data dal Capo).
    let pubBtn = null;
    // TikTok abilita Pubblica solo a video elaborato: anche qualche minuto (15/12: 45 s non bastavano).
    for (let i = 0; i < 300; i++) {
      if (hasCaptcha()) return { ok: false, effect: '', evidence: 'Verifica CAPTCHA comparsa prima di pubblicare: completa a mano.', retryable: false };
      if (i % 30 === 29) step(`TikTok: aspetto Pubblica da ${i + 1} s | ${snapshot()}`);
      if (pageCrashed()) { step(`TikTok: pagina in errore mentre aspettavo Pubblica | ${snapshot()}`); return { ok: false, effect: 'Video e descrizione caricati', evidence: 'TikTok Studio è andato in errore ("Si è verificato un problema") prima di Pubblica: non pubblico.', retryable: true }; }
      // Solo un vero <button> del modulo di caricamento: mai la voce "Post" del menu a sinistra (2/12: cliccata per sbaglio).
      pubBtn = [...document.querySelectorAll('button')].filter(b =>
        /^(?:pubblica|post|publish)$/i.test((b.innerText || '').trim()) && !b.disabled && b.getAttribute('aria-disabled') !== 'true'
        && !b.closest('nav, aside, [role="navigation"], [class*="sidebar" i], [class*="side-nav" i], a')
      ).pop();
      if (pubBtn) break;
      await sleep(1000);
    }
    if (!pubBtn) {
      return { ok: false, effect: 'Video e descrizione caricati', evidence: 'Pulsante Pubblica non abilitato entro 5 minuti su TikTok Studio (video ancora in elaborazione o pulsante cambiato).', retryable: true };
    }
    window.KestraAdapters.util.step('TikTok: pulsante Pubblica pronto');
    // 15/12: fonderia è uscita con la descrizione "monomythos" (il nome del file): finito il caricamento TikTok
    // rimette il nome del file nel campo. Si ricontrolla subito prima di Pubblica e, se serve, si riscrive.
    if (payload.descrizione) {
      const CAP_SEL = '[data-e2e="caption_container"] [contenteditable="true"], .public-DraftEditor-content[contenteditable="true"]';
      for (let k = 0; k < 3; k++) {
        const cur = document.querySelector(CAP_SEL) || box;
        if (cur && window.KestraAdapters.util.captionMatches(cur, payload.descrizione)) { step(`TikTok: descrizione ancora giusta prima di Pubblica (controllo ${k + 1})`); box = cur; break; }
        step(`TikTok: prima di Pubblica la descrizione NON c'è più (nel campo: ${((cur?.innerText) || '').trim().length} caratteri), la riscrivo`);
        if (k === 2 || !cur || !(await writeCaption(cur, payload.descrizione))) {
          return { ok: false, effect: 'Video caricato', evidence: 'Prima di Pubblica la descrizione su TikTok Studio non era più quella giusta e non sono riuscito a rimetterla: non pubblico.', retryable: true };
        }
        await sleep(2000);
      }
    }
    // 15/12: sopra il modulo possono restare finestrelle di TikTok. I suggerimenti ("Ok", "Ho capito") si chiudono;
    // una domanda che cambia le impostazioni dell'account (es. "Attivare i controlli automatici dei contenuti?")
    // non la decide l'estensione: si ferma e lo dice al Capo.
    const visible = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    for (let k = 0; k < 4; k++) {
      const dialogs = [...document.querySelectorAll('[role="dialog"], [class*="modal" i], [class*="popover" i], [class*="tooltip" i]')].filter(visible);
      const setting = dialogs.find(d => /\battiva\b|\bturn on\b|\benable\b/i.test(d.innerText || '') && /controll|check|impostazion|setting/i.test(d.innerText || ''));
      if (setting) {
        const title = (setting.innerText || '').trim().split('\n')[0].slice(0, 80);
        // Decisione di Alessio (15/12): alla domanda sui controlli automatici dei contenuti si risponde "Attiva".
        // Solo per questa domanda: le altre domande sulle impostazioni restano a lui.
        if (/controlli automatici dei contenuti|automatic content check/i.test(setting.innerText || '')) {
          const yes = [...setting.querySelectorAll('button, [role="button"]')].find(b => /^(?:attiva|turn on)$/i.test((b.innerText || '').trim()));
          if (yes) {
            step(`TikTok: rispondo "Attiva" a "${title}" (scelta di Alessio)`);
            yes.click();
            await sleep(1200);
            continue;
          }
        }
        step(`TikTok: domanda sulle impostazioni aperta sopra il modulo: "${title}" | ${snapshot()}`);
        if (payload.dryRun !== true) {
          return { ok: false, effect: 'Video e descrizione pronti, Pubblica non premuto', evidence: `TikTok chiede: "${title}". È un'impostazione del tuo account: rispondi tu una volta su TikTok Studio, poi riprovo.`, retryable: true };
        }
        break;
      }
      const tip = [...document.querySelectorAll('button, [role="button"]')].filter(visible).find(b =>
        /^(?:ok|ho capito|got it|capito)$/i.test((b.innerText || '').trim()) && b.closest('[role="dialog"], [class*="modal" i], [class*="popover" i], [class*="tooltip" i], [class*="guide" i]'));
      if (!tip) break;
      step(`TikTok: chiudo il suggerimento "${tip.innerText.trim()}"`);
      tip.click();
      try { document.activeElement?.blur?.(); } catch { /* niente */ }
      await sleep(800);
    }
    if (payload.dryRun === true) {
      // Mai lasciare il cursore su un pulsante: un Invio battuto altrove lo premerebbe (15/12, Meta).
      try { if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur(); } catch { /* niente */ }
      // Prova: tutto pronto, ma Pubblica NON si preme (serve a controllare l'estensione senza pubblicare).
      pubBtn.style.outline = '3px solid #39ff14';
      return { ok: true, dryRun: true, effect: 'Prova: video e descrizione pronti su TikTok Studio', evidence: `Prova riuscita: "${(pubBtn.innerText || 'Pubblica').trim()}" pronto e NON premuto.`, retryable: false };
    }
    if (payload.descrizione) {
      const cur = document.querySelector('[data-e2e="caption_container"] [contenteditable="true"], .public-DraftEditor-content[contenteditable="true"]') || box;
      if (!cur || !window.KestraAdapters.util.captionMatches(cur, payload.descrizione)) {
        step(`TikTok: all'ultimo momento la descrizione non è quella giusta | ${snapshot()}`);
        return { ok: false, effect: 'Video caricato', evidence: 'All\'ultimo momento la descrizione su TikTok Studio non era quella giusta: non pubblico.', retryable: true };
      }
    }
    step('TikTok: premo Pubblica');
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
        evidence: `Cliccato "${(pubBtn.innerText || 'Pubblica').trim()}" su TikTok Studio, ma nessuna conferma in 60 s: controlla la scheda aperta.`,
        retryable: false,
      };
    }
    return {
      ok: true,
      verified: 'pagina',
      effect: 'Video caricato e pubblicato direttamente su TikTok Studio (confermato dal Capo).',
      evidence: `Cliccato "${(pubBtn.innerText || 'Pubblica').trim()}" su TikTok Studio.`,
      retryable: false,
    };
  }

  window.KestraAdapters.register({
    id: 'tiktok_studio',
    missionId: 'monomythos',
    label: 'TikTok Studio',
    match: (url) => /tiktok\.com\/tiktokstudio/i.test(url),
    readMetrics: readRows,
    prepareUpload,
    publishVideo,
  });
})();
