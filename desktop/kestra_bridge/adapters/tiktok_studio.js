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

  function hasCaptcha() {
    return Boolean(document.querySelector('[class*="captcha" i], [id*="captcha" i], iframe[src*="captcha" i]'));
  }

  /** Pagina di errore a schermo intero di TikTok Studio ("Si è verificato un problema"). */
  function tiktokCrashed() {
    return /si è verificato un problema|something went wrong/i.test(document.body?.innerText || '') && !document.querySelector('input[type="file"]');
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
      return { ok: false, effect: '', evidence: 'File video mancante per il caricamento su TikTok Studio.', retryable: false };
    }
    if (hasCaptcha()) {
      return { ok: false, effect: '', evidence: 'TikTok richiede una verifica di sicurezza (CAPTCHA): completa a mano.', retryable: false };
    }
    const caption = String(payload.descrizione || '').trim();
    U.step('TikTok Studio aperto, scelgo il video');

    // 1. Il video: scelto "come dalla finestra Apri" (file sul disco del PC). Mai più il file finto nella pagina,
    //    che il 2/12 ha mandato in errore TikTok Studio.
    let loaded = false;
    for (let i = 0; i < 25 && !loaded; i++) {
      if (tiktokCrashed()) return { ok: false, effect: '', evidence: 'TikTok Studio è andato in errore ("Si è verificato un problema") prima del caricamento.', retryable: true };
      if (payload.filePath) {
        loaded = await U.realFile(payload.filePath, 'input[type="file"][accept*="video"]') || await U.realFile(payload.filePath);
        if (!loaded && i >= 5) {
          const pick = U.formButton(/^(seleziona (il )?video|select video|seleziona file|select file|carica|upload)$/i);
          if (pick) loaded = await U.realChooseFile(pick, payload.filePath);
        }
      } else {
        const input = document.querySelector('input[type="file"][accept*="video"], input[type="file"]');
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
    if (!loaded) return { ok: false, effect: '', evidence: 'Non sono riuscita a scegliere il video su TikTok Studio (campo del file non trovato).', retryable: true };
    U.step('Video scelto, aspetto il campo descrizione');

    // 2. La descrizione, scritta come da tastiera e controllata.
    let box = null;
    for (let i = 0; i < 60; i++) {
      if (hasCaptcha()) return { ok: false, effect: '', evidence: 'Verifica CAPTCHA comparsa durante il caricamento: completa a mano.', retryable: false };
      if (tiktokCrashed()) return { ok: false, effect: 'Video scelto', evidence: 'TikTok Studio è andato in errore durante il caricamento del video.', retryable: true };
      box = document.querySelector('[data-e2e="caption_container"] [contenteditable="true"], .public-DraftEditor-content[contenteditable="true"], [contenteditable="true"], textarea[placeholder*="caption" i], textarea[placeholder*="descr" i]');
      if (box) break;
      await sleep(1000);
    }
    if (caption) {
      if (!box) return { ok: false, effect: 'Video scelto', evidence: 'Campo descrizione non trovato su TikTok Studio: non pubblico.', retryable: true };
      const typed = await U.realType(box, caption);
      await sleep(1000);
      if (tiktokCrashed()) return { ok: false, effect: 'Video scelto', evidence: 'TikTok Studio è andato in errore mentre scrivevo la descrizione: non pubblico.', retryable: true };
      if (!typed) {
        return { ok: false, effect: 'Video scelto', evidence: 'La descrizione non è entrata nel campo su TikTok Studio: non pubblico.', retryable: true };
      }
    }
    U.step('Descrizione scritta, aspetto che il video finisca di caricarsi');

    // 3. Pubblica: solo il vero pulsante del modulo (mai il menu "Post"), quando è abilitato (fine caricamento).
    let pubBtn = null;
    for (let i = 0; i < 240; i++) {
      if (hasCaptcha()) return { ok: false, effect: '', evidence: 'Verifica CAPTCHA comparsa prima di pubblicare: completa a mano.', retryable: false };
      if (tiktokCrashed()) return { ok: false, effect: 'Video e descrizione', evidence: 'TikTok Studio è andato in errore prima di Pubblica.', retryable: true };
      pubBtn = U.formButton(/^(pubblica|post|publish)$/i, { tags: 'button' });
      if (pubBtn) break;
      await sleep(1000);
    }
    if (!pubBtn) return { ok: false, effect: 'Video e descrizione caricati', evidence: 'Pulsante Pubblica non abilitato entro 4 minuti su TikTok Studio (video ancora in caricamento?).', retryable: true };
    if (caption && box && document.body.contains(box) && !U.captionMatches(box, caption)) {
      return { ok: false, effect: 'Video caricato', evidence: 'La descrizione è cambiata prima di Pubblica su TikTok Studio: non pubblico.', retryable: true };
    }
    if (payload.dryRun === true) {
      // Prova: tutto pronto, ma Pubblica NON si preme (serve a controllare l'estensione senza pubblicare).
      U.step('Prova: Pubblica pronto, NON premuto');
      pubBtn.style.outline = '3px solid #39ff14';
      return { ok: true, dryRun: true, effect: 'Prova: video e testo pronti su TikTok Studio', evidence: `Prova riuscita: "${(pubBtn.innerText || 'Pubblica').trim()}" pronto e NON premuto.`, retryable: false };
    }
    U.step('Premo Pubblica');
    await U.realClick(pubBtn);

    // 4. Conferma. A volte TikTok chiede ancora ("Pubblica ora?", "Continua"): si risponde di sì, al massimo due volte.
    let confirmed = false;
    const answered = new Set();
    for (let i = 0; i < 90 && !confirmed; i++) {
      await sleep(1000);
      const again = [...document.querySelectorAll('[role="dialog"] button, [class*="modal" i] button')].find(b =>
        !answered.has(b) && /^(pubblica ora|post now|pubblica comunque|post anyway|continua|continue|conferma|confirm|pubblica|post)$/i.test((b.innerText || '').trim()));
      if (again && answered.size < 2) { answered.add(again); U.step(`Rispondo "${(again.innerText || '').trim()}"`); await U.realClick(again); continue; }
      confirmed = confirmedOnPage(pubBtn, caption);
    }
    if (!confirmed) {
      return { ok: false, verified: '', effect: 'Cliccato Pubblica ma la pagina non conferma',
        evidence: `Cliccato "${(pubBtn.innerText || 'Pubblica').trim()}" su TikTok Studio, ma nessuna conferma in 90 s: controlla la finestra rimasta aperta.`, retryable: false };
    }
    return { ok: true, verified: 'pagina', effect: 'Video pubblicato su TikTok Studio (confermato dal Capo).',
      evidence: `Cliccato "${(pubBtn.innerText || 'Pubblica').trim()}" su TikTok Studio e la pagina conferma.`, retryable: false };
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
