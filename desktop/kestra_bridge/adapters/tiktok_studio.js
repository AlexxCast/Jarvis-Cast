// Adattatore Kestra Bridge per TikTok Studio (https://www.tiktok.com/tiktokstudio*).
// - Estrae metriche reali dei video (views, like, commenti, condivisioni, tempo medio e completamento);
// - Prepara la descrizione nella pagina di upload ma NON clicca MAI su Pubblica (conferma del Capo).

(() => {
  const { parseCompactNumber, parseDurationSec, parsePercent } = window.KestraAdapters.util;

  function readRows() {
    const samples = [];
    // Selettori generici su tabelle/liste di TikTok Studio (contenuti o analytics).
    const rows = document.querySelectorAll('table tbody tr, [data-e2e*="post-item"], [class*="PostItem"], [class*="table-row"]');
    rows.forEach((row, idx) => {
      const text = (row.innerText || '').trim();
      if (!text || text.length < 4) return;
      const lines = text.split(/\n+/).map(l => l.trim()).filter(Boolean);
      const titolo = (row.querySelector('a, [class*="title"], [class*="desc"]')?.innerText || lines[0] || `TikTok #${idx + 1}`).trim().slice(0, 120);
      const href = row.querySelector('a[href]')?.getAttribute('href') || '';
      const idMatch = /(\d{12,22})/.exec(href);
      const id = idMatch ? idMatch[1] : `tt-${idx + 1}-${titolo.slice(0, 24).replace(/\W+/g, '')}`;

      const cells = [...row.querySelectorAll('td, [class*="metric"], [class*="count"]')].map(el => el.innerText.trim()).filter(Boolean);
      const nums = cells.filter(c => /^[0-9.,]+\s*[kKmM]?$/.test(c)).map(parseCompactNumber);
      const dur = cells.map(parseDurationSec).find(v => v > 0) || 0;
      const pct = cells.map(parsePercent).find(v => v > 0) || 0;

      if (!nums.length && !dur && !pct) return;
      samples.push({
        id,
        titolo,
        piattaforma: 'tiktok',
        fonte: 'tiktok-studio-bridge',
        numeri: {
          views: nums[0] || 0,
          like: nums[1] || 0,
          commenti: nums[2] || 0,
          condivisioni: nums[3] || 0,
          watchTimeSec: dur,
          completionPct: pct,
        },
      });
    });
    return samples.slice(0, 25);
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

  window.KestraAdapters.register({
    id: 'tiktok_studio',
    missionId: 'monomythos',
    label: 'TikTok Studio',
    match: (url) => /tiktok\.com\/tiktokstudio/i.test(url),
    readMetrics: readRows,
    prepareUpload,
  });
})();
