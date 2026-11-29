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

  window.KestraAdapters.register({
    id: 'meta_suite',
    missionId: 'monomythos',
    label: 'Meta Business Suite / Instagram',
    match: (url) => /(?:business\.facebook\.com|instagram\.com)/i.test(url),
    readMetrics: readRows,
    prepareUpload,
  });
})();
