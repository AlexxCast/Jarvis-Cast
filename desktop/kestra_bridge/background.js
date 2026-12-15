// Service worker MV3 di Kestra Bridge:
// - Parla solo con il demone locale 127.0.0.1:47622;
// - Ogni 6 ore (se autoSync è attivo) apre in background (active: false) TikTok Studio,
//   estrae le metriche reali, aggiorna il Playbook e richiude subito la scheda senza disturbare.

const BRIDGE = 'http://127.0.0.1:47622';
const ALARM_NAME = 'kestra-auto-sync';
const TASK_ALARM = 'kestra-poll-tasks';
const UPLOAD_URLS = {
  tiktok_studio: 'https://www.tiktok.com/tiktokstudio/upload',
  meta_suite: 'https://business.facebook.com/latest/reels_composer',
};
const AUTO_TARGETS = [
  { url: 'https://www.tiktok.com/tiktokstudio/content', missionId: 'monomythos' },
];

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function postBridge(path, payload) {
  const r = await fetch(`${BRIDGE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return r.json();
}

async function isBridgeOnline() {
  try {
    const r = await fetch(`${BRIDGE}/health`);
    const j = await r.json();
    return Boolean(j?.ok);
  } catch {
    return false;
  }
}

function sendTabMessage(tabId, msg) {
  return new Promise((resolve) => {
    chrome.tabs.sendMessage(tabId, msg, (res) => {
      if (chrome.runtime.lastError) resolve(null);
      else resolve(res || null);
    });
  });
}

async function waitTabComplete(tabId, timeoutMs = 18000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const t = await chrome.tabs.get(tabId);
      if (t?.status === 'complete') return true;
    } catch { return false; }
    await sleep(600);
  }
  return false;
}

/** Esegue un giro silenzioso in background (active: false) e richiude la scheda al termine. */
async function runAutoSync() {
  const cfg = await chrome.storage.local.get({ autoSync: true });
  if (!cfg.autoSync) return { ok: false, skipped: 'disattivato' };
  if (!(await isBridgeOnline())) return { ok: false, skipped: 'demone offline' };

  let totalSent = 0;
  for (const target of AUTO_TARGETS) {
    let tab = null;
    try {
      tab = await chrome.tabs.create({ url: target.url, active: false });
      await waitTabComplete(tab.id, 18000);
      // Attende che React renderizzi le righe dei post (fino a 3 tentativi).
      let res = null;
      for (let i = 0; i < 3; i++) {
        await sleep(3000);
        res = await sendTabMessage(tab.id, { type: 'KESTRA_READ_METRICS', missionId: target.missionId });
        if (res?.ok && res.samples?.length) break;
      }
      if (res?.ok && res.samples?.length) {
        const out = await postBridge('/metrics', {
          missionId: res.missionId || target.missionId,
          samples: res.samples,
          autoAdapt: true,
        });
        if (out?.ok) totalSent += res.samples.length;
      }
    } catch { /* ignora errore temporaneo */ }
    finally {
      if (tab?.id) {
        try { await chrome.tabs.remove(tab.id); } catch { /* già chiusa */ }
      }
    }
  }
  const info = { at: new Date().toISOString(), count: totalSent };
  await chrome.storage.local.set({ lastAutoSync: info });
  return { ok: true, ...info };
}

function arrayBufferToBase64(buf) {
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/** Esegue i task di pubblicazione confermati dal Capo in coda su 127.0.0.1:47622/tasks (solo locale). */
async function pollLocalTasks() {
  let data;
  try {
    const r = await fetch(`${BRIDGE}/tasks`);
    data = await r.json();
  } catch { return; }
  const tasks = Array.isArray(data?.tasks) ? data.tasks : [];
  for (const t of tasks) {
    if (t.action !== 'publish_video' || t.payload?.confirmed !== true) continue;
    const uploadUrl = UPLOAD_URLS[t.adapter];
    if (!uploadUrl) {
      await postBridge('/task-result', { taskId: t.id, result: { ok: false, evidence: `Adattatore sconosciuto: ${t.adapter}`, retryable: false } }).catch(() => {});
      continue;
    }
    let tab = null, win = null;
    // Chrome spegne il service worker MV3 dopo 30 s senza chiamate: durante la pubblicazione (minuti) lo si tiene
    // sveglio. Se si spegne lo stesso, l'esito arriva dalla pagina (content.js) con BRIDGE_TASK_RESULT.
    const keepAlive = setInterval(() => { try { chrome.runtime.getPlatformInfo(() => {}); } catch { /* niente */ } }, 20000);
    try {
      postBridge('/task-step', { taskId: t.id, step: 'Estensione: compito preso, scarico il video' }).catch(() => {});
      const mr = await fetch(`${BRIDGE}/media/${encodeURIComponent(t.id)}`);
      if (!mr.ok) { const why = (await mr.text().catch(() => '')).slice(0, 160); throw new Error(`Impossibile leggere il video locale (HTTP ${mr.status}${why ? ': ' + why : ''})`); }
      const b64 = arrayBufferToBase64(await mr.arrayBuffer());
      // Finestra sua, in primo piano: una scheda nascosta o una finestra coperta viene rallentata o congelata da Chrome
      // e TikTok Studio / Meta non finiscono il caricamento.
      try {
        win = await chrome.windows.create({ url: uploadUrl, focused: true, state: 'normal', width: 1280, height: 900 });
        tab = win?.tabs?.[0] || null;
      } catch { /* sotto: scheda normale */ }
      if (!tab) tab = await chrome.tabs.create({ url: uploadUrl, active: true });
      await waitTabComplete(tab.id, 30000);
      await sleep(3000);
      postBridge('/task-step', { taskId: t.id, step: `Estensione: pagina di caricamento aperta (${t.adapter})` }).catch(() => {});
      const res = await sendTabMessage(tab.id, {
        type: 'KESTRA_PUBLISH_VIDEO',
        payload: {
          confirmed: true,
          dryRun: t.payload.dryRun === true,
          taskId: t.id,
          fileBytesBase64: b64,
          fileName: t.payload.fileName || 'monomythos.mp4',
          descrizione: t.payload.descrizione || '',
        },
      });
      if (!res) postBridge('/task-step', { taskId: t.id, step: 'Estensione: la pagina non ha risposto al messaggio (bloccata, ricaricata o chiusa)' }).catch(() => {});
      // Il primo esito arrivato vince (di solito quello mandato dalla pagina): questo non lo sovrascrive.
      await postBridge('/task-result', {
        taskId: t.id,
        result: res || { ok: false, evidence: 'Nessuna risposta dalla pagina di caricamento (forse la pagina si è bloccata o ricaricata).', retryable: true },
      }).catch(() => {});
      // Pubblicato davvero: si chiude. Prova o problema da guardare: la finestra resta aperta e va in primo piano.
      if (res?.ok && !res.dryRun) {
        try { if (win?.id) await chrome.windows.remove(win.id); else await chrome.tabs.remove(tab.id); } catch { /* già chiusa */ }
      } else {
        try { if (win?.id) await chrome.windows.update(win.id, { focused: true }); else await chrome.tabs.update(tab.id, { active: true }); } catch { /* ignora */ }
      }
    } catch (e) {
      await postBridge('/task-result', { taskId: t.id, result: { ok: false, evidence: String(e?.message || e), retryable: true } }).catch(() => {});
    } finally {
      clearInterval(keepAlive);
    }
  }
}

function ensureAlarm() {
  chrome.alarms.create(ALARM_NAME, { delayInMinutes: 10, periodInMinutes: 360 });
  chrome.alarms.create(TASK_ALARM, { delayInMinutes: 0.5, periodInMinutes: 1 });
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.get({ autoSync: true }, (c) => {
    chrome.storage.local.set({ autoSync: c.autoSync !== false });
  });
  ensureAlarm();
});

chrome.runtime.onStartup.addListener(ensureAlarm);
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm?.name === ALARM_NAME) runAutoSync();
  if (alarm?.name === TASK_ALARM) pollLocalTasks();
});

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
  if (msg?.type === 'BRIDGE_TASK_STEP') {
    postBridge('/task-step', { taskId: msg.taskId, step: msg.step })
      .then(sendResponse).catch(e => sendResponse({ ok: false, error: String(e?.message || e) }));
    return true;
  }
  if (msg?.type === 'BRIDGE_RUN_AUTO') {
    runAutoSync().then(sendResponse).catch(e => sendResponse({ ok: false, error: String(e?.message || e) }));
    return true;
  }
  return false;
});
