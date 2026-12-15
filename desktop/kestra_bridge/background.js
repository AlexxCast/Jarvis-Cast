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

// ---- Gesti veri tramite chrome.debugger (protocollo DevTools di Chrome) -----------------------------
// I clic, la scrittura e la scelta del file arrivano alla pagina come se li facesse il Capo: niente file finti
// nella pagina (TikTok Studio andava in errore) e niente clic finti che Meta ignora ("Aggiungi video").
const attached = new Set();
const choosers = new Map(); // tabId -> resolve(evento Page.fileChooserOpened)
const tabTask = new Map();  // tabId -> id del compito, per i passi

async function cdp(tabId, method, params = {}) {
  if (!attached.has(tabId)) {
    try { await chrome.debugger.attach({ tabId }, '1.3'); }
    catch (e) { if (!/already attached/i.test(String(e?.message || e))) throw e; } // service worker risvegliato: è ancora attaccato
    attached.add(tabId);
  }
  return chrome.debugger.sendCommand({ tabId }, method, params);
}

async function detachTab(tabId) {
  if (!attached.has(tabId)) return;
  try { await chrome.debugger.sendCommand({ tabId }, 'Page.setInterceptFileChooserDialog', { enabled: false }); } catch { /* niente */ }
  try { await chrome.debugger.detach({ tabId }); } catch { /* già staccato */ }
  attached.delete(tabId);
}

chrome.debugger.onDetach.addListener((src) => { if (src?.tabId) attached.delete(src.tabId); });
chrome.debugger.onEvent.addListener((src, method, params) => {
  if (method !== 'Page.fileChooserOpened' || !src?.tabId) return;
  const done = choosers.get(src.tabId);
  if (done) { choosers.delete(src.tabId); done(params); }
});

async function trustedClick(tabId, x, y) {
  await cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
  await sleep(60);
  await cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
}

async function trustedOp(tabId, msg) {
  const op = msg.op;
  if (op === 'click') { await trustedClick(tabId, Number(msg.x), Number(msg.y)); return { ok: true }; }
  if (op === 'selectAll') {
    // Ctrl+A vero, dentro il campo che ha il fuoco.
    const key = { key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, nativeVirtualKeyCode: 65, modifiers: 2 };
    await cdp(tabId, 'Input.dispatchKeyEvent', { type: 'rawKeyDown', ...key, commands: ['selectAll'] });
    await cdp(tabId, 'Input.dispatchKeyEvent', { type: 'keyUp', ...key });
    return { ok: true };
  }
  if (op === 'type') {
    // Il contenuto del campo è già selezionato dalla pagina: insertText lo sostituisce come una digitazione.
    await cdp(tabId, 'Input.insertText', { text: String(msg.text || '') });
    return { ok: true };
  }
  if (op === 'setFile') {
    const { root } = await cdp(tabId, 'DOM.getDocument', { depth: -1, pierce: true });
    const { nodeId } = await cdp(tabId, 'DOM.querySelector', { nodeId: root.nodeId, selector: String(msg.selector || 'input[type="file"]') });
    if (!nodeId) return { ok: false, error: 'campo del file non trovato' };
    await cdp(tabId, 'DOM.setFileInputFiles', { nodeId, files: [String(msg.path)] });
    return { ok: true };
  }
  if (op === 'chooseFile') {
    await cdp(tabId, 'Page.enable');
    await cdp(tabId, 'DOM.enable');
    await cdp(tabId, 'Page.setInterceptFileChooserDialog', { enabled: true });
    const opened = new Promise((resolve) => {
      choosers.set(tabId, resolve);
      setTimeout(() => { if (choosers.get(tabId) === resolve) { choosers.delete(tabId); resolve(null); } }, 8000);
    });
    await trustedClick(tabId, Number(msg.x), Number(msg.y));
    const ev = await opened;
    if (!ev?.backendNodeId) return { ok: false, error: 'la finestra Apri non si è aperta' };
    await cdp(tabId, 'DOM.setFileInputFiles', { backendNodeId: ev.backendNodeId, files: [String(msg.path)] });
    return { ok: true };
  }
  return { ok: false, error: `operazione sconosciuta: ${op}` };
}

/** Screenshot della pagina (JPEG leggero) per lo storico; null se non si può. */
async function screenshot(tabId) {
  try {
    const r = await cdp(tabId, 'Page.captureScreenshot', { format: 'jpeg', quality: 55 });
    return r?.data || null;
  } catch { return null; }
}

/** Testo visibile della pagina, per capire dove si è fermata. */
async function pageText(tabId) {
  try {
    const r = await cdp(tabId, 'Runtime.evaluate', { expression: "(document.title + '\\n' + location.href + '\\n\\n' + (document.body ? document.body.innerText : '')).slice(0, 20000)", returnByValue: true });
    return r?.result?.value || null;
  } catch { return null; }
}

/** La scheda è stata aperta da Kestra per questo compito? (ricordato anche se Chrome riavvia il service worker) */
async function tabAllowed(tabId, taskId) {
  if (!tabId || !taskId) return false;
  if (tabTask.get(tabId) === taskId) return true;
  try {
    const k = `kb_tab_${tabId}`;
    const got = await chrome.storage.session.get(k);
    return got?.[k] === taskId;
  } catch { return false; }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const tabId = sender?.tab?.id;
  if (msg?.type === 'KESTRA_TRUSTED') {
    // Solo le finestre aperte da Kestra per una pubblicazione confermata possono usare i gesti veri.
    tabAllowed(tabId, msg.taskId).then((ok) => {
      if (!ok) return { ok: false, error: 'scheda non autorizzata' };
      return trustedOp(tabId, msg);
    }).then(sendResponse).catch(e => sendResponse({ ok: false, error: String(e?.message || e) }));
    return true;
  }
  if (msg?.type === 'BRIDGE_TASK_STEP') {
    // Storico: ogni passo con lo screenshot della finestra in quel momento (salvato sul PC, su D:).
    (async () => {
      const shot = (await tabAllowed(tabId, msg.taskId)) ? await screenshot(tabId) : null;
      return postBridge('/task-step', { taskId: msg.taskId, step: msg.step, image: shot });
    })().then(sendResponse).catch(() => sendResponse({ ok: false }));
    return true;
  }
  return false;
});

/** Una pubblicazione, dall'apertura della pagina all'esito: mai più di 10 minuti, l'esito si riporta sempre. */
async function runPublishTask(t) {
  const uploadUrl = UPLOAD_URLS[t.adapter];
  if (!uploadUrl) return { ok: false, evidence: `Adattatore sconosciuto: ${t.adapter}`, retryable: false };
  const payload = {
    confirmed: true,
    dryRun: t.payload.dryRun === true,
    taskId: t.id,
    fileName: t.payload.fileName || 'monomythos.mp4',
    descrizione: t.payload.descrizione || '',
  };
  if (t.payload.filePath) payload.filePath = t.payload.filePath;
  else {
    const mr = await fetch(`${BRIDGE}/media/${encodeURIComponent(t.id)}`);
    if (!mr.ok) throw new Error(`Impossibile leggere il video locale (HTTP ${mr.status})`);
    payload.fileBytesBase64 = arrayBufferToBase64(await mr.arrayBuffer());
  }
  // Finestra sua (non una scheda nascosta): la pagina resta "viva" e i gesti veri arrivano. Non ruba il fuoco.
  const win = await chrome.windows.create({ url: uploadUrl, focused: false, type: 'normal', width: 1280, height: 900 });
  const tab = win.tabs?.[0];
  if (!tab?.id) return { ok: false, evidence: 'Chrome non ha aperto la finestra di pubblicazione.', retryable: true };
  tabTask.set(tab.id, t.id);
  try { await chrome.storage.session.set({ [`kb_tab_${tab.id}`]: t.id }); } catch { /* niente */ }
  let res = null;
  try {
    await waitTabComplete(tab.id, 30000);
    await sleep(3000);
    screenshot(tab.id).then(image => postBridge('/task-step', { taskId: t.id, step: `Pagina aperta: ${uploadUrl}`, image })).catch(() => {});
    try { await cdp(tab.id, 'Emulation.setFocusEmulationEnabled', { enabled: true }); } catch { /* facoltativo */ }
    res = await sendTabMessage(tab.id, { type: 'KESTRA_PUBLISH_VIDEO', payload });
  } catch (e) {
    res = { ok: false, evidence: String(e?.message || e), retryable: true };
  } finally {
    // Ultima foto e testo della pagina nello storico, prima di staccarsi.
    try {
      const r = res || { ok: false, evidence: 'nessuna risposta dalla pagina' };
      await postBridge('/task-step', { taskId: t.id, step: `Fine: ${r.ok ? (r.dryRun ? 'prova riuscita' : 'riuscito') : 'NON riuscito'} — ${r.evidence || ''}`.slice(0, 160),
        image: await screenshot(tab.id), pageText: r.ok ? null : await pageText(tab.id) });
    } catch { /* niente */ }
    await detachTab(tab.id);
    tabTask.delete(tab.id);
    try { await chrome.storage.session.remove(`kb_tab_${tab.id}`); } catch { /* niente */ }
  }
  res = res || { ok: false, evidence: 'Nessuna risposta dalla pagina di caricamento (pagina ricaricata o chiusa?).', retryable: true };
  // Pubblicato: la finestra si chiude. Prova o problema: resta aperta e in primo piano, così il Capo vede com'è andata.
  try {
    if (res.ok && !res.dryRun) await chrome.windows.remove(win.id);
    else await chrome.windows.update(win.id, { focused: true, drawAttention: true });
  } catch { /* già chiusa */ }
  return res;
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
    // Il service worker non deve addormentarsi a metà: una chiamata leggera ogni 20 secondi lo tiene sveglio.
    const keep = setInterval(() => { chrome.runtime.getPlatformInfo(() => {}); }, 20000);
    let res;
    try {
      res = await Promise.race([
        runPublishTask(t),
        sleep(10 * 60_000).then(() => ({ ok: false, evidence: 'La pubblicazione non ha finito in 10 minuti: controlla la finestra rimasta aperta.', retryable: false })),
      ]);
    } catch (e) {
      res = { ok: false, evidence: String(e?.message || e), retryable: true };
    } finally {
      clearInterval(keep);
    }
    await postBridge('/task-result', { taskId: t.id, result: res }).catch(() => {});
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
  if (msg?.type === 'BRIDGE_RUN_AUTO') {
    runAutoSync().then(sendResponse).catch(e => sendResponse({ ok: false, error: String(e?.message || e) }));
    return true;
  }
  return false;
});
