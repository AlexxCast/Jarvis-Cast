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

  // ---- Azioni "vere" (come una persona): le fa Chrome stesso tramite il service worker (chrome.debugger).
  // I clic e la scrittura arrivano alla pagina come gesti reali dell'utente, e il file video si sceglie come
  // nella finestra "Apri" di Windows: TikTok e Meta non si accorgono di nulla e non vanno in errore.
  const wait = (ms) => new Promise(r => setTimeout(r, ms));

  function trusted(op, args = {}) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({ type: 'KESTRA_TRUSTED', op, taskId: window.__kestraTaskId || '', ...args }, (r) => {
          resolve(chrome.runtime.lastError ? { ok: false, error: chrome.runtime.lastError.message } : (r || { ok: false }));
        });
      } catch (e) { resolve({ ok: false, error: String(e?.message || e) }); }
    });
  }

  /** Un passo della pubblicazione, mandato a Kestra sul PC: se qualcosa si ferma si sa dove. */
  function step(text) {
    const taskId = window.__kestraTaskId;
    if (!taskId) return;
    try { chrome.runtime.sendMessage({ type: 'BRIDGE_TASK_STEP', taskId, step: String(text).slice(0, 160) }); } catch { /* niente */ }
  }

  function centerOf(el) {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  }

  /** Clic vero al centro dell'elemento (con ripiego sul clic finto se Chrome non lo permette). */
  async function realClick(el) {
    if (!el) return false;
    try { el.scrollIntoView({ block: 'center', inline: 'center' }); } catch { /* niente */ }
    await wait(350);
    const c = centerOf(el);
    if (c) {
      const out = await trusted('click', c);
      if (out.ok) return true;
    }
    el.click();
    return true;
  }

  /** Scrive nel campo come da tastiera (seleziona tutto, poi inserisce): gli editor di React lo vedono davvero. */
  async function realType(box, text) {
    if (!box || !text) return false;
    await realClick(box);
    box.focus();
    // Mai selezionare a mano i nodi dell'editor: su TikTok (Draft.js) mandava in errore tutta la pagina (15/12).
    // Si fa come da tastiera: Ctrl+A dentro il campo, poi si scrive.
    const sel = await trusted('selectAll');
    if (!sel.ok) {
      try { if (box.tagName === 'TEXTAREA' || box.tagName === 'INPUT') box.select(); else document.execCommand('selectAll', false, null); } catch { /* niente */ }
    }
    await wait(200);
    const out = await trusted('type', { text });
    await wait(600);
    if (out.ok && captionMatches(box, text)) return true;
    return setEditableText(box, text);
  }

  /** Mette il file video nel campo "scegli file" della pagina, come dalla finestra Apri. */
  async function realFile(path, selector = 'input[type="file"]') {
    if (!path || !document.querySelector(selector)) return false;
    const out = await trusted('setFile', { selector, path });
    return !!out.ok;
  }

  /** Clic vero su un pulsante che apre la finestra "Apri": Chrome la intercetta e sceglie il file. */
  async function realChooseFile(el, path) {
    if (!el || !path) return false;
    try { el.scrollIntoView({ block: 'center' }); } catch { /* niente */ }
    await wait(350);
    const c = centerOf(el);
    if (!c) return false;
    const out = await trusted('chooseFile', { ...c, path });
    return !!out.ok;
  }

  /** Pulsante abilitato con questo testo, fuori dai menu laterali e dai link (l'ultimo: quello in fondo al modulo). */
  function formButton(re, { tags = 'button, [role="button"]' } = {}) {
    return [...document.querySelectorAll(tags)].filter(b =>
      re.test((b.innerText || b.getAttribute('aria-label') || '').trim())
      && !b.disabled && b.getAttribute('aria-disabled') !== 'true'
      && !b.closest('nav, aside, [role="navigation"], [class*="sidebar" i], [class*="side-nav" i], a[href]')
      && centerOf(b)
    ).pop() || null;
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
    util: { parseCompactNumber, parseDurationSec, parsePercent, setEditableText, captionMatches, realClick, realType, realFile, realChooseFile, formButton, step, trusted, wait },
  };
})();
