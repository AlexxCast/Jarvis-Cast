const $ = (id) => document.getElementById(id);
let activeTabId = null;
let activeAdapter = null;

function setLog(text, cls = '') {
  const el = $('log');
  el.className = cls;
  el.textContent = text;
}

function renderAutoBtn(on) {
  const b = $('btn-auto');
  b.textContent = on ? 'ATTIVO' : 'SPENTO';
  b.className = 'mini ' + (on ? 'ok' : 'warn');
}

async function init() {
  const st = await chrome.storage.local.get({ autoSync: true, lastAutoSync: null });
  renderAutoBtn(st.autoSync !== false);
  if (st.lastAutoSync?.at) {
    const ora = new Date(st.lastAutoSync.at).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
    setLog(`Ultimo sync automatico: ${ora} (${st.lastAutoSync.count || 0} contenuti).`);
  }

  $('btn-auto').addEventListener('click', async () => {
    const cur = await chrome.storage.local.get({ autoSync: true });
    const next = !(cur.autoSync !== false);
    await chrome.storage.local.set({ autoSync: next });
    renderAutoBtn(next);
  });

  chrome.runtime.sendMessage({ type: 'BRIDGE_HEALTH' }, (res) => {
    const el = $('pc-st');
    if (res?.ok) {
      el.textContent = 'ONLINE';
      el.className = 'ok';
    } else {
      el.textContent = 'OFFLINE';
      el.className = 'err';
      setLog('Avvia Kestra Desktop (o desktop/kestra_bridge_server.py) sul PC.', 'err');
    }
  });

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  activeTabId = tab?.id || null;
  if (!activeTabId) return;

  chrome.tabs.sendMessage(activeTabId, { type: 'KESTRA_INFO' }, (info) => {
    if (chrome.runtime.lastError || !info?.adapter) {
      $('ad-st').textContent = 'Non supportato';
      $('ad-st').className = 'warn';
      return;
    }
    activeAdapter = info.adapter;
    $('ad-st').textContent = info.adapter.label;
    $('ad-st').className = 'ok';
    $('mi-st').textContent = info.adapter.missionId;
    $('btn-read').disabled = false;
    $('btn-adapt').disabled = false;
  });
}

function runExtract(autoAdapt) {
  if (!activeTabId || !activeAdapter) return;
  setLog('Lettura metriche dalla pagina in corso…');
  chrome.tabs.sendMessage(activeTabId, { type: 'KESTRA_READ_METRICS', missionId: activeAdapter.missionId }, (res) => {
    if (chrome.runtime.lastError || !res?.ok) {
      setLog(res?.evidence || 'Nessuna metrica trovata: apri la vista Post/Contenuti o Analitica.', 'warn');
      return;
    }
    setLog(`Trovati ${res.samples.length} contenuti. Invio a Kestra…`);
    chrome.runtime.sendMessage({
      type: 'BRIDGE_SEND_METRICS',
      missionId: res.missionId,
      samples: res.samples,
      autoAdapt,
    }, (out) => {
      if (!out?.ok) {
        setLog(`Errore invio: ${out?.error || 'sconosciuto'}`, 'err');
        return;
      }
      const c = out.cloud || {};
      let msg = `Inviati ${res.samples.length} campioni (nuovi: ${c.added || 0}, aggiornati: ${c.updated || 0}).`;
      if (autoAdapt && out.adapt?.newExperiment) {
        msg += `\nNuovo esperimento Playbook: ${out.adapt.newExperiment.variabili.join(' | ')}`;
      } else if (autoAdapt && out.adapt?.expVerdict?.evaluated) {
        msg += `\nEsperimento ${out.adapt.expVerdict.passed ? 'CONFERMATO' : 'SCARTATO'} (${out.adapt.expVerdict.deltaPct}%).`;
      }
      setLog(msg, 'ok');
    });
  });
}

$('btn-read').addEventListener('click', () => runExtract(false));
$('btn-adapt').addEventListener('click', () => runExtract(true));
init();
