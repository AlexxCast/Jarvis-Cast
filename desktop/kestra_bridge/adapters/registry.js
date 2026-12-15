// Registro plug-in di Kestra Bridge.
// Per aggiungere un nuovo progetto/sito (es. LinkedIn/Tirocinio, portale universitario):
// crea un file in adapters/<nome>.js che chiama window.KestraAdapters.register({...})
// e aggiungi il dominio in manifest.json.

(() => {
  const list = [];

  /** Converte numeri formattati dai social ("1,2K", "3.4M", "1.250") in numero puro. */
  function parseCompactNumber(raw) {
    const s = String(raw || '').trim().replace(/\s+/g, '');
    if (!s) return 0;
    const m = /^([0-9]+(?:[.,][0-9]+)?)\s*([kKmMbB])?$/.exec(s.replace(/\.(?=\d{3}(?:\D|$))/g, '').replace(',', '.'));
    if (!m) {
      const digits = s.replace(/[^\d]/g, '');
      return digits ? Number(digits) : 0;
    }
    const base = Number(m[1]);
    if (!Number.isFinite(base)) return 0;
    const mult = { k: 1e3, m: 1e6, b: 1e9 }[(m[2] || '').toLowerCase()] || 1;
    return Math.round(base * mult * 100) / 100;
  }

  /** Converte durate tipo "00:18", "1m 12s", "14,5s" in secondi. */
  function parseDurationSec(raw) {
    const s = String(raw || '').trim().toLowerCase();
    if (!s) return 0;
    const mmss = /^(\d+):(\d{1,2})(?:\.(\d+))?$/.exec(s);
    if (mmss) return Number(mmss[1]) * 60 + Number(mmss[2]);
    const min = /(\d+)\s*m/.exec(s);
    const sec = /(\d+(?:[.,]\d+)?)\s*s/.exec(s);
    if (min || sec) return (min ? Number(min[1]) * 60 : 0) + (sec ? Number(sec[1].replace(',', '.')) : 0);
    return 0;
  }

  /** Converte percentuali tipo "42,5%" in numero 42.5. */
  function parsePercent(raw) {
    const m = /([0-9]+(?:[.,][0-9]+)?)\s*%/.exec(String(raw || ''));
    return m ? Number(m[1].replace(',', '.')) : 0;
  }

  /** Testo senza emoji, accenti e spazi: per controllare che la descrizione nel campo sia quella giusta. */
  const flat = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '');

  /** Dice al demone del PC a che punto è la pubblicazione in corso: se si ferma, si sa dove. */
  function step(text) {
    const taskId = window.__kestraTaskId;
    if (!taskId) return;
    try { chrome.runtime.sendMessage({ type: 'BRIDGE_TASK_STEP', taskId, step: String(text).slice(0, 400) }); } catch { /* niente */ }
  }

  /** Fotografia della pagina per lo storico di debug: indirizzo, campi file e testi dei pulsanti visibili. */
  function snapshot() {
    const visible = (b) => { const r = b.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const buttons = [...document.querySelectorAll('button, [role="button"]')].filter(visible)
      .map(b => `${(b.innerText || b.getAttribute('aria-label') || '').trim().slice(0, 24)}${b.disabled || b.getAttribute('aria-disabled') === 'true' ? '(off)' : ''}`)
      .filter(Boolean).slice(0, 14);
    const files = document.querySelectorAll('input[type="file"]').length;
    const crash = /si è verificato un problema|something went wrong/i.test(document.body?.innerText || '');
    return `${location.pathname} | file:${files}${crash ? ' | ERRORE PAGINA' : ''} | pulsanti: ${buttons.join(', ')}`;
  }

  /** La descrizione nel campo contiene l'inizio del testo voluto (i primi 24 caratteri utili). */
  function captionMatches(box, text) {
    const want = flat(text).slice(0, 24);
    const have = flat(box ? (box.tagName === 'TEXTAREA' || box.tagName === 'INPUT' ? box.value : box.innerText) : '');
    return !!want && have.includes(want);
  }

  /**
   * Scrive nel campo come farebbe una persona: seleziona tutto e inserisce il testo, così anche gli editor
   * di React (TikTok Studio, Meta) aggiornano il loro stato. Ritorna true se il testo giusto è nel campo.
   */
  function setEditableText(box, text) {
    if (!box || !text) return false;
    box.focus();
    if (box.tagName === 'TEXTAREA' || box.tagName === 'INPUT') {
      const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(box), 'value')?.set;
      if (setter) setter.call(box, text); else box.value = text;
      box.dispatchEvent(new Event('input', { bubbles: true }));
      return captionMatches(box, text);
    }
    try {
      const sel = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(box);
      sel.removeAllRanges();
      sel.addRange(range);
      document.execCommand('insertText', false, text);
    } catch { /* si prova sotto */ }
    if (!captionMatches(box, text)) {
      // Ultima strada: incolla simulato (molti editor ascoltano l'evento paste).
      try {
        const dt = new DataTransfer();
        dt.setData('text/plain', text);
        box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
      } catch { /* niente */ }
    }
    return captionMatches(box, text);
  }

  window.KestraAdapters = {
    register(adapter) {
      if (adapter && adapter.id && typeof adapter.match === 'function') list.push(adapter);
    },
    findForUrl(url) {
      return list.find(a => {
        try { return a.match(String(url || '')); } catch { return false; }
      }) || null;
    },
    all() { return [...list]; },
    util: { parseCompactNumber, parseDurationSec, parsePercent, setEditableText, captionMatches, step, snapshot },
  };
})();
