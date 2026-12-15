// Content script generico di Kestra Bridge: collega la pagina aperta all'adattatore giusto.

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  const adapter = window.KestraAdapters?.findForUrl(location.href);
  if (msg?.type === 'KESTRA_INFO') {
    sendResponse({
      ok: true,
      url: location.href,
      adapter: adapter ? { id: adapter.id, label: adapter.label, missionId: adapter.missionId } : null,
    });
    return true;
  }
  if (!adapter) {
    sendResponse({ ok: false, effect: '', evidence: 'Nessun adattatore Kestra configurato per questa pagina.', retryable: false });
    return true;
  }
  try {
    if (msg?.type === 'KESTRA_READ_METRICS') {
      const samples = adapter.readMetrics ? adapter.readMetrics(msg.payload || {}) : [];
      sendResponse({
        ok: samples.length > 0,
        adapter: adapter.id,
        missionId: msg.missionId || adapter.missionId || 'monomythos',
        samples,
        effect: samples.length ? `Estratti ${samples.length} contenuti da ${adapter.label}.` : '',
        evidence: samples.length ? `Trovate ${samples.length} righe metriche.` : 'Nessuna tabella metriche visibile in questa vista (apri Contenuti o Analytics).',
        retryable: !samples.length,
      });
      return true;
    }
    if (msg?.type === 'KESTRA_PREPARE_UPLOAD') {
      const out = adapter.prepareUpload
        ? adapter.prepareUpload(msg.payload || {})
        : { ok: false, effect: '', evidence: 'Adattatore senza supporto upload.', retryable: false };
      sendResponse(out);
      return true;
    }
    if (msg?.type === 'KESTRA_PUBLISH_VIDEO') {
      if (typeof adapter.publishVideo !== 'function') {
        sendResponse({ ok: false, effect: '', evidence: 'Adattatore senza supporto pubblicazione.', retryable: false });
        return true;
      }
      // L'esito parte anche da qui, con un messaggio nuovo: se nel frattempo Chrome ha spento il service worker
      // (MV3 lo fa dopo 30 s senza eventi), il messaggio lo risveglia e l'esito arriva comunque al demone del PC.
      const taskId = msg.payload?.taskId || '';
      window.__kestraTaskId = taskId;
      const report = (result) => {
        if (taskId) {
          try { chrome.runtime.sendMessage({ type: 'BRIDGE_TASK_RESULT', taskId, result }); } catch { /* niente */ }
        }
        try { sendResponse(result); } catch { /* canale già chiuso */ }
      };
      window.KestraAdapters.util.step?.(`Pagina aperta: ${adapter.label}`);
      Promise.resolve(adapter.publishVideo(msg.payload || {}))
        .then(report)
        .catch(e => report({ ok: false, effect: '', evidence: String(e?.message || e), retryable: true }));
      return true;
    }
  } catch (e) {
    sendResponse({ ok: false, effect: '', evidence: String(e?.message || e), retryable: true });
    return true;
  }
  return false;
});
