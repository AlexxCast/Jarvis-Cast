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
    util: { parseCompactNumber, parseDurationSec, parsePercent },
  };
})();
