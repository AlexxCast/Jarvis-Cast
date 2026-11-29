// Service worker MV3 di Kestra Bridge: parla solo con il demone locale 127.0.0.1:47622.

const BRIDGE = 'http://127.0.0.1:47622';

async function postBridge(path, payload) {
  const r = await fetch(`${BRIDGE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return r.json();
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'BRIDGE_HEALTH') {
    fetch(`${BRIDGE}/health`).then(r => r.json()).then(sendResponse)
      .catch(() => sendResponse({ ok: false, error: 'Demone PC non raggiungibile su 127.0.0.1:47622' }));
    return true;
  }
  if (msg?.type === 'BRIDGE_SEND_METRICS') {
    postBridge('/metrics', {
      missionId: msg.missionId || 'monomythos',
      samples: msg.samples || [],
      autoAdapt: Boolean(msg.autoAdapt),
    }).then(sendResponse).catch(e => sendResponse({ ok: false, error: String(e?.message || e) }));
    return true;
  }
  if (msg?.type === 'BRIDGE_TASK_RESULT') {
    postBridge('/task-result', { taskId: msg.taskId, result: msg.result })
      .then(sendResponse).catch(e => sendResponse({ ok: false, error: String(e?.message || e) }));
    return true;
  }
  return false;
});
