// API HTTP di Jarvis (gira dentro il Durable Object, una richiesta alla volta).

import { kvGet, kvSet, logEvent, pushInbox, WRITE_LIMIT_RE, friendlyError, setWriteSource, writeReport, writesBlocked, writeBlock } from './db.js';
import * as doppioni from './doppioni.js';
import { handleChat, isAddressed, applyActions, addMessage, isReplayable } from './brain.js';
import { loadDiary, saveDiary, mergeLegacy, patchProfile, addWeighIn, DIET_ACTIONS } from './diet.js';
import * as N from './nutrition.js';
import * as memory from './memory.js';
import * as phone from './phone.js';
import * as pcAgent from './pc_agent.js';
import * as smistamento from './smistamento.js';
import * as pcSalute from './pc_salute.js';
import * as salute from './salute.js';
import * as hud from './hud.js';
import * as cooking from './cooking.js';
import * as flows from './flows.js';
import * as devices from './devices.js';
import * as jarvisCore from './jarvis_core.js';
import * as selfHeal from './self_heal.js';
import * as workspace from './workspace.js';
import * as projects from './projects.js';
import * as initiative from './initiative.js';
import * as lessons from './lessons.js';
import * as places from './places.js';
import * as agenda from './agenda.js';
import * as spesa from './spesa.js';
import * as calendario from './calendario.js';
import * as pensiero from './pensiero.js';
import * as autotest from './autotest.js';
import * as claudePonte from './claude_ponte.js';
import * as news from './news.js';
import * as notiziario from './notiziario.js';
import * as ui from './ui.js';
import * as coder from './coder.js';
import * as mood from './mood.js';
import * as jobs from './jobs.js';
import * as social from './social.js';
import * as routines from './routines.js';
import * as schede from './schede.js';
import * as router from './router.js';
import * as localLlm from './local_llm.js';
import * as videoSiti from './video_siti.js';
import * as web from './web.js';
import * as transcribe from './transcribe.js';
import * as montaggio from './montaggio.js';
import * as missioni from './missioni.js';
import * as evolvi from './evolvi.js';
import * as vocabolario from './vocabolario.js';
import * as sonno from './sonno.js';
import * as accounts from './accounts.js';
import { sanitizeModels, DEFAULT_MODELS, PROVIDERS } from './models.js';
import { today as todayOf, nowIso as nowIsoOf, localToMs } from './clock.js';

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const bad = (msg, status = 400) => json({ error: msg }, status);
const MAX_BODY = 6 * 1024 * 1024;

async function body(request) {
  const text = await request.text();
  if (text.length > MAX_BODY) throw new Error('richiesta troppo grande');
  if (!text) return {};
  try { const o = JSON.parse(text); return o && typeof o === 'object' ? o : {}; } catch { throw new Error('JSON non valido'); }
}

function statePayload(db, ms, tz, env = {}) {
  const today = todayOf(ms, tz);
  const d = loadDiary(db);
  const days = [];
  for (let i = 0; i < 30; i++) {
    const date = N.addDays(today, -i);
    const t = N.totals(d, date);
    if (i > 0 && !t.kcal && !t.steps && !t.burned) continue;
    days.push({ date, kcal: Math.round(t.kcal), protein: Math.round(t.protein), carbs: Math.round(t.carbs), fat: Math.round(t.fat), burned: Math.round(t.burned), steps: t.steps });
  }
  const complete = N.todaySummary(d, today).profileComplete;
  return {
    now: nowIsoOf(ms, tz), today: N.todaySummary(d, today), days,
    balance: complete ? (({ dailyProgressList, ...rest }) => rest)(N.cumulativeBalance(d, today)) : null,
    diary: d, reminders: agenda.listReminders(db, tz), jobs: jobs.listJobs(db), places: places.listPlaces(db),
    // Lista della spesa, impegni e supermercati vicini (questi vanno al telefono insieme ai luoghi).
    shopping: spesa.list(db), calendar: calendario.upcoming(db, ms, tz, 30), shops: spesa.shopPlaces(db),
    thoughts: kvGet(db, 'pensieri', []).slice(-10).reverse(),
    liveCards: jarvisCore.listLiveCards(db, ms),
    cooking: cooking.session(db),
    recipes: cooking.listSaved(db).map(r => ({ id: r.id, title: r.title, kcal: r.kcal, minutes: r.minutes, savedAt: r.savedAt })),
    timedActions: kvGet(db, 'timedActions', []).filter(t => Number(t.dueMs) > ms),
    skills: flows.listSkills(db),
    activeWorkspace: workspace.getActiveWorkspace(db),
    activeProject: projects.activeSummary(db),
    legacyImported: kvGet(db, 'legacyImported', null),
    layout: ui.loadLayout(db),
    mood: mood.current(db, ms),
    latestAnalysis: kvGet(db, 'latestAnalysis', null),
    latestVideo: kvGet(db, 'latestVideo', null),
    credits: safe(() => jarvisCore.creditsSummary(db, env, ms), null),
    code: coder.enabled(env) ? safe(() => coder.listProposals(db), []).filter(x => ['working', 'ready', 'testing'].includes(x.status)) : null,
    server: serverStatus(),
    sonno: safe(() => sonno.get(db), { on: false, at: 0, by: '' }),
    schede: safe(() => schede.viewState(db), { topics: [], active: null }),
    missions: safe(() => missioni.list(db).map(m => ({ id: m.id, titolo: m.titolo, progetto: m.progetto, stato: m.stato, versionePlaybook: m.playbook?.versione || 1 })), []),
  };
}

/** Una parte secondaria dello stato che si rompe non deve impedire all'app di aprirsi. */
function safe(fn, fallback) { try { return fn(); } catch (e) { console.error('stato:', e?.message || e); return fallback; } }

/** Stato del server per l'app: con le scritture finite si legge tutto, le modifiche le tiene il telefono. */
function serverStatus() {
  return { writesBlocked: writesBlocked(), until: writesBlocked() ? (writeBlock.resetAt || null) : null };
}

const OFFLINE_NOTE_SAVED = ' (Oggi Cloudflare non mi lascia salvare: lo tengo sul telefono e lo salvo da sola appena il limite si azzera.)';
const OFFLINE_NOTE_CHAT = ' (Oggi non posso salvare la chat sul server: la tiene il telefono e la porto qui appena il limite si azzera.)';

/**
 * deps: { now, tz, fetchFn, defer(promise), schedule(atMs) }
 */
export async function handleApi(db, env, deps, request) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '');
  const method = request.method;
  const ms = deps.now(), tz = deps.tz;
  // Letture e chat non si bloccano se finiscono le scritture: si salta quello che non si può salvare.
  // Le altre richieste restano rigide (rispondono 503 e il telefono mette la modifica in coda).
  if (db.view) db = db.view({ tolerant: method === 'GET' || path === '/api/chat' || path === '/api/devices/heartbeat' || path === '/api/voice/claim' || path === '/api/voice/release' || path === '/api/transcribe', pendingReplay: [] });
  env = localLlm.withLocalUrl(db, env, ms); // indirizzo del tunnel del PC comunicato da tunnel_kestra.py
  const startJob = (j) => { jobs.createJob(db, j, deps.now(), tz); deps.schedule?.(deps.now() + 500); };
  setWriteSource(`${method} ${path.replace(/\/[0-9a-z_-]*\d[0-9a-z_-]*(?=\/|$)/gi, '/:id')}`);
  const chatDeps = { ...deps, startJob };

  try {
    if (path === '/api/chat' && method === 'POST') {
      devices.markActive(db, ms); // il Capo sta parlando: il PC torna a chiedere comandi ogni 2 secondi
      const b = await body(request);
      const image = typeof b.image === 'string' && b.image.length > 100 ? b.image.replace(/^data:image\/\w+;base64,/, '') : null;
      const files = Array.isArray(b.files) ? b.files.slice(0, 4).filter(f => f && f.name && typeof f.content === 'string').map(f => ({
        name: String(f.name).slice(0, 80),
        encoding: f.encoding === 'base64' ? 'base64' : 'text',
        content: String(f.content).slice(0, f.encoding === 'base64' ? 4_000_000 : 60000),
      })) : [];
      // Frase a voce dal dispositivo che tiene il microfono: la conversazione resta sua.
      if (b.source === 'voice' && b.deviceId) devices.touchVoice(db, String(b.deviceId).slice(0, 60), ms);
      // "Quando dico cloud intendo Claude": una parola insegnata a mano, senza modello.
      const teach = !image && !files.length ? vocabolario.parseTeach(b.text) : null;
      if (teach) {
        vocabolario.addPairs(db, [teach], ms);
        return json({ reply: `Ok, Capo: quando dici "${teach.wrong}" capisco "${teach.right}".`, expectReply: false, card: '', actions: [], device: [], model: 'jarvis-core', touched: [], touchedLeaves: [] });
      }
      // "Kestra, vai a dormire" / "Kestra, svegliati" scritto in chat o detto al telefono: vale per tutti i dispositivi.
      const sleepCmd = !image && !files.length ? sonno.parse(b.text) : null;
      if (sleepCmd === true || (sleepCmd === false && sonno.get(db).on)) {
        sonno.set(db, sleepCmd, String(b.deviceId || b.deviceKind || 'chat'), ms);
        return json({ reply: sleepCmd ? sonno.REPLY_SLEEP : sonno.REPLY_WAKE, expectReply: false, card: '', actions: [], device: [], model: 'jarvis-core', touched: [], touchedLeaves: [], sonno: sonno.get(db) });
      }
      // Errori di ascolto imparati ("abre croma" → "apri chrome"), per il PC e per il telefono.
      const heardText = b.source === 'voice' ? vocabolario.fixText(b.text, vocabolario.getVocab(db)) : b.text;
      // Una frase, una risposta: la stessa frase sentita da telefono e PC, o ripetuta mentre Kestra pensa (doppioni.js).
      const sessionName = String(b.session || 'main').slice(0, 40);
      const out = await doppioni.once(db, {
        text: image || files.length ? '' : heardText, session: sessionName, now: deps.now,
        device: String(b.deviceId || b.clientId || b.deviceKind || '').slice(0, 60), source: b.source === 'voice' ? 'voice' : 'app',
      }, () => handleChat(db, env, chatDeps, {
        text: heardText, image, files,
        sessionId: String(b.session || 'main').slice(0, 40),
        source: b.source === 'voice' ? 'voice' : 'app',
        followup: b.followup === true, afterWake: b.afterWake === true, media: b.media === true,
        inCall: b.inCall === true,
        clientId: String(b.clientId || '').slice(0, 60),
        deviceKind: String(b.deviceKind || '').slice(0, 20),
        deviceId: String(b.deviceId || '').slice(0, 60),
      }));
      if (out.duplicate) return json(out);
      // Richiesta dal programma del PC (voce o finestra di Kestra Desktop): la risposta compare nell'HUD sopra lo schermo.
      if (out.deviceKind === 'pc' && String(out.clientId || '').startsWith('desktop')) {
        // La finestrella va sull'HUD del PC da cui hai chiesto (con più PC), altrimenti sul canale comune.
        const feedId = (b.deviceId && hud.online(db, String(b.deviceId), ms)) ? String(b.deviceId) : 'pc';
        if (out.video) hud.push(db, feedId, { type: out.video.background ? 'music' : 'video', video: out.video }, ms);
        const c = hud.cardFromChat(b.text, out);
        if (c) hud.push(db, feedId, c, ms);
      }
      // Il telefono impara da solo: comando a voce che non ha fatto niente, poi quello giusto entro 30 s.
      if (b.source === 'voice' && String(b.deviceKind || '') !== 'pc' && !String(b.clientId || '').startsWith('desktop') && !out.ignored) {
        const didAct = (Array.isArray(out.device) && out.device.length > 0) || (Array.isArray(out.actions) && out.actions.length > 0) || !!out.video;
        try { vocabolario.noteOutcome(db, heardText, didAct, ms); } catch { /* mai bloccare la risposta */ }
      }
      // Come deve ascoltare il telefono la prossima frase (in inglese durante la lezione di inglese).
      out.listen = projects.listenMode(db);
      const nextDue = agenda.fireDue(db, deps.now(), tz);
      if (nextDue) deps.schedule?.(nextDue);
      if (db.swallowed) {
        const pending = db.pendingReplay || [];
        out.unsaved = true; out.writesBlocked = true; out.pendingActions = pending;
        if (out.reply) out.reply += pending.length ? OFFLINE_NOTE_SAVED : OFFLINE_NOTE_CHAT;
      }
      return json(out);
    }
    if (path === '/api/vocab' && method === 'GET') {
      return json({ vocab: vocabolario.getVocab(db) });
    }
    if (path === '/api/vocab/learn' && method === 'POST') {
      // Il PC manda gli errori che ha imparato dai suoi comandi locali (o la frase sbagliata e quella giusta).
      const b = await body(request);
      const pairs = Array.isArray(b.pairs) ? b.pairs : vocabolario.learnPairs(b.wrong, b.right);
      return json({ learned: vocabolario.addPairs(db, pairs, ms), vocab: vocabolario.getVocab(db) });
    }
    if (path === '/api/vocab/forget' && method === 'POST') {
      const b = await body(request);
      const v = { ...vocabolario.getVocab(db) };
      delete v[vocabolario.norm(b.wrong)];
      kvSet(db, 'vocab', v);
      return json({ vocab: v });
    }
    if (path === '/api/voice/claim' && method === 'POST') {
      const b = await body(request);
      devices.markActive(db, ms);
      // Kestra dorme: nessun dispositivo risponde al nome (il telefono tace anche con l'APK di adesso).
      // Si sveglia col pulsante ☀ nell'app o nella Barra Start, o al PC con battimani + "Kestra, svegliati".
      const zz = sonno.get(db);
      if (zz.on) return json({ granted: false, winner: null, winnerKind: null, until: 0, remainingMs: 0, reason: 'dorme', sonno: zz });
      return json(devices.claimVoice(db, b, ms));
    }
    if (path === '/api/voice/release' && method === 'POST') {
      const b = await body(request);
      return json(devices.releaseVoice(db, b.deviceId || b.id || '', ms));
    }
    if (path === '/api/voice/status' && method === 'GET') {
      return json(devices.voiceStatus(db, ms));
    }
    if (path === '/api/transcribe' && method === 'POST') {
      // Trascrizione vocale ad alta precisione (Groq whisper-large-v3-turbo, gratis, 0 scritture DB).
      // Accetta JSON ({ audioBase64, mimeType, language, prompt }), multipart/form-data (file/audio) o WAV grezzo (ESP32-S3).
      const ct = String(request.headers.get('content-type') || '').toLowerCase();
      let bytes = new Uint8Array(0);
      let mimeType = 'audio/wav';
      let language = url.searchParams.get('language') || 'it';
      let prompt = url.searchParams.get('prompt') || '';
      if (ct.includes('application/json')) {
        const b = await body(request);
        bytes = transcribe.base64ToBytes(b.audioBase64 || b.audio || '');
        mimeType = String(b.mimeType || b.mime || 'audio/wav');
        if (b.language) language = String(b.language);
        if (b.prompt) prompt = String(b.prompt);
      } else if (ct.includes('multipart/form-data')) {
        const fd = await request.formData();
        const f = fd.get('file') || fd.get('audio');
        if (f && typeof f.arrayBuffer === 'function') {
          bytes = new Uint8Array(await f.arrayBuffer());
          mimeType = f.type || 'audio/wav';
        }
        if (fd.get('language')) language = String(fd.get('language'));
        if (fd.get('prompt')) prompt = String(fd.get('prompt'));
      } else {
        bytes = new Uint8Array(await request.arrayBuffer());
        if (ct && !ct.includes('octet-stream')) mimeType = ct.split(';')[0].trim();
      }
      const out = await transcribe.transcribeAudio(env, deps.fetchFn, { bytes, mimeType, language, prompt });
      return out.ok ? json(out) : bad(out.error || 'errore trascrizione', out.status || 502);
    }
    // Montaggio video con più agenti (montaggio.js + desktop/kestra_montaggio.py): il PC chiede i due agenti col
    // modello (regista, revisore visivo), le parole con i tempi e dice a che punto è.
    if (path === '/api/montaggio/agente' && method === 'POST') {
      try { return json(await montaggio.agente(db, env, deps, await body(request))); } catch (e) { return bad(String(e?.message || e).slice(0, 200), 502); }
    }
    if (path === '/api/montaggio/trascrivi' && method === 'POST') {
      const out = await montaggio.trascrivi(env, deps, await body(request));
      return out.ok ? json(out) : bad(out.error || 'errore trascrizione', out.status || 502);
    }
    if (path === '/api/montaggio/stato' && method === 'POST') return json(montaggio.stato(db, await body(request), ms));
    if (path === '/api/montaggio/fine' && method === 'POST') return json(montaggio.fine(db, await body(request), ms, tz));
    if (path === '/api/montaggio' && method === 'GET') return json(montaggio.status(db));
    if (path === '/api/video/search' && method === 'POST') {
      const b = await body(request);
      const vid = await videoSiti.searchVideo(deps.fetchFn, b.query, env);
      if (vid.notFound) logEvent(db, nowIsoOf(ms, tz), 'error', `ricerca video "${vid.query}" senza risultati: ${vid.why || '?'}`);
      const video = { ...vid, clientId: String(b.clientId || '').slice(0, 60), updatedAt: ms };
      kvSet(db, 'latestVideo', video);
      return json({ video });
    }
    if (path === '/api/analysis/profile' && method === 'POST') {
      const b = await body(request);
      const res = jarvisCore.buildFullProfileAnalysis(db, ms, tz);
      res.clientId = String(b.clientId || '').slice(0, 60);
      return json({ ...res, state: statePayload(db, ms, tz, env) });
    }
    if ((path === '/api/claude/ingest' || path === '/api/ai/ingest') && method === 'POST') {
      const b = await body(request);
      const rawText = String(b.text || '').trim();
      if (!rawText) return bad('Testo analisi mancante');
      const src = b.source === 'antigravity' ? 'antigravity' : 'claude';
      const defaultTitle = src === 'antigravity' ? 'Analisi di Antigravity' : 'Analisi di Claude';
      const res = jarvisCore.ingestExternalAnalysis(db, rawText, { title: b.title || defaultTitle, source: src, nowMs: ms });
      res.clientId = String(b.clientId || '').slice(0, 60);
      const nowIso = nowIsoOf(ms, tz);
      addMessage(db, 'main', 'assistant', res.reply, nowIso, { model: `${src}-bridge`, visual: res.visual || undefined });
      return json({ ...res, state: statePayload(db, ms, tz, env) });
    }
    if (path === '/api/antigravity/send' && method === 'POST') {
      const b = await body(request);
      const project = String(b.project || 'Jarvis-Cast').trim().slice(0, 80);
      const prompt = String(b.prompt || '').trim().slice(0, 6000);
      if (!prompt) return bad('Prompt mancante');
      const pcOnline = devices.listDevices(db, ms).some(d => d.kind === 'desktop' && d.online);
      devices.enqueueCommand(db, 'desktop', { kind: 'antigravity_task', target: project, args: prompt }, ms);
      return json({ ok: true, pcOnline, project, prompt });
    }
    if (path === '/api/sync' && method === 'POST') {
      // Il telefono ripete qui quello che non si è potuto salvare (server irraggiungibile o scritture finite).
      // Ogni operazione ha un id: se una risposta si perde e il telefono la rimanda, non si applica due volte.
      const b = await body(request);
      const ops = (Array.isArray(b.ops) ? b.ops : []).slice(0, 30);
      const seen = kvGet(db, 'syncedOps', []);
      const done = [], replies = [];
      let chats = 0;
      for (const op of ops) {
        const id = String(op?.id || '').slice(0, 60);
        if (!id) continue;
        if (seen.includes(id)) { done.push(id); continue; }
        // L'ora vera dell'operazione: un pasto delle 22 rimandato dopo mezzanotte resta nel suo giorno.
        const at = Math.min(ms, Math.max(ms - 7 * 86_400_000, Number(op.at) || ms));
        if (op.kind === 'actions') {
          const actions = (Array.isArray(op.actions) ? op.actions : []).filter(a => a && isReplayable(a.type));
          applyActions(db, actions, { today: todayOf(at, tz), nowIso: nowIsoOf(at, tz), ms: at, tz, hadPhoto: false });
        } else if (op.kind === 'history') {
          const session = String(op.session || projects.activeSession(db)).slice(0, 80);
          const rawMsgs = (Array.isArray(op.messages) ? op.messages : []).slice(0, 20)
            .filter(m => m && ['user', 'assistant'].includes(m.role) && String(m.text || '').trim());
          // Scarta eventuali messaggi di aiuto offline (OFFLINE_HELP) dalla coda del telefono, inclusa la domanda abbinata.
          const isOfflineHelp = (m) => m.role === 'assistant' && /^Il server non risponde\. Da sola posso:/i.test(String(m.text || '').trim());
          const cleanMsgs = [];
          for (let i = 0; i < rawMsgs.length; i++) {
            const m = rawMsgs[i], next = rawMsgs[i + 1];
            if (isOfflineHelp(m)) continue;
            if (m.role === 'user' && next && isOfflineHelp(next)) { i++; continue; }
            cleanMsgs.push(m);
          }
          for (const m of cleanMsgs) {
            const mAt = Math.min(ms, Math.max(ms - 7 * 86_400_000, Number(m.at) || at));
            const mText = String(m.text).slice(0, 8000);
            if (m.role === 'user') {
              const lastU = db.get("SELECT text, at FROM messages WHERE session = ? AND role = 'user' ORDER BY id DESC LIMIT 1", session);
              const lastMs = lastU?.at ? localToMs(lastU.at, tz) : null;
              if (lastU && lastU.text.trim() === mText.trim() && lastMs != null && Math.abs(mAt - lastMs) <= 120_000) continue;
            }
            addMessage(db, session, m.role, mText, nowIsoOf(mAt, tz), { offline: true });
          }
        } else if (op.kind === 'chat') {
          if (chats++ >= 3) break; // un modello per volta: il resto al prossimo giro
          const text = String(op.text || '').trim().slice(0, 4000);
          // La frase era arrivata davvero (il telefono aveva solo perso la risposta per la rete lenta): non la si rifà
          // una seconda volta. Il 26/11 e il 28/11 lo stesso messaggio compariva due volte, una con "(Messaggio del Capo...)".
          const already = text ? db.all("SELECT id, session, text, at FROM messages WHERE role = 'user' ORDER BY id DESC LIMIT 60")
            .find(r => String(r.text).trim() === text && Math.abs((localToMs(r.at, tz) ?? 0) - at) <= 10 * 60_000) : null;
          if (already) {
            const ans = db.get("SELECT text FROM messages WHERE session = ? AND role = 'assistant' AND id > ? ORDER BY id LIMIT 1", already.session, already.id);
            replies.push({ id, text, reply: ans?.text || '', already: true });
          } else if (text) {
            const when = new Intl.DateTimeFormat('it-IT', { timeZone: tz, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(at);
            const out = await handleChat(db, env, chatDeps, { text: `(Messaggio del Capo del ${when}, scritto mentre il server non rispondeva: registralo con quel giorno e quell'ora, senza azioni sul telefono o sul PC.) ${text}`, sessionId: 'main', source: 'app' });
            replies.push({ id, text, reply: out.reply });
          }
        } else continue;
        seen.push(id); done.push(id);
        kvSet(db, 'syncedOps', seen.slice(-300));
      }
      const nextDue = agenda.fireDue(db, deps.now(), tz);
      if (nextDue) deps.schedule?.(nextDue);
      return json({ done, replies, state: statePayload(db, ms, tz, env) });
    }
    if (path === '/api/apps' && method === 'POST') {
      // Etichette delle app installate, mandate dal telefono quando cambiano.
      const b = await body(request);
      const apps = [...new Set((Array.isArray(b.apps) ? b.apps : []).map(a => String(a || '').trim().slice(0, 40)).filter(Boolean))].sort((x, y) => x.localeCompare(y)).slice(0, 400);
      kvSet(db, 'apps', apps);
      return json({ count: apps.length });
    }
    if (path === '/api/phone/step' && method === 'POST') return json(await phone.step(db, env, deps, await body(request)));
    if (path === '/api/hud/feed' && method === 'GET') return json(hud.feed(db, url.searchParams.get('device') || 'pc', Number(url.searchParams.get('after')) || 0, ms));
    if (path === '/api/pc/step' && method === 'POST') return json(await pcAgent.step(db, env, deps, await body(request)));
    if (path === '/api/flows' && method === 'GET') return json({ flows: flows.listFlows(db), skills: flows.listSkills(db) });
    const flowDel = /^\/api\/flows\/([^/]+)$/.exec(path);
    if (flowDel && method === 'DELETE') return json({ flows: flows.deleteFlow(db, decodeURIComponent(flowDel[1])) });
    if (path === '/api/skills/run' && method === 'POST') {
      const b = await body(request);
      const skill = flows.listSkills(db).find(s => s.id === b.id);
      if (!skill) return bad('automatismo non trovato', 404);
      const overrideText = [
        b.account ? `con account ${b.account}` : '',
        b.media ? `metti ${b.media}` : '',
      ].filter(Boolean).join(' ');
      const plan = flows.planSkillExecution(skill, overrideText);
      const devList = [];
      for (const st of plan.steps) {
        if (skill.device === 'pc') {
          devices.enqueueCommand(db, 'desktop', { kind: st.kind, target: st.target, args: st.args || '' }, ms);
        } else if (st.kind === 'open_url') {
          devList.push({ type: 'open_url', url: st.target });
        } else if (st.kind === 'open_app') {
          devList.push({ type: 'open_app', name: st.target });
        }
      }
      return json({ ok: true, executed: plan.steps.length, device: devList, skill: skill.name });
    }
    const skillDel = /^\/api\/skills\/([^/]+)$/.exec(path);
    if (skillDel && method === 'DELETE') {
      const id = decodeURIComponent(skillDel[1]);
      const next = flows.listSkills(db).filter(s => s.id !== id);
      kvSet(db, 'modularSkills', next);
      return json({ skills: next });
    }
    if (path === '/api/devices' && method === 'GET') return json({ devices: devices.listDevices(db, ms), history: devices.listCommandHistory(db) });
    if (path === '/api/devices/heartbeat' && method === 'POST') {
      const hb = await body(request);
      const res = devices.heartbeat(db, hb, ms);
      // Salute del PC (disco, GPU, motivo dell'ultimo spegnimento): Kestra avvisa da sola se serve.
      if (hb?.kind === 'desktop' || !hb?.kind) { try { pcSalute.onHeartbeat(db, hb, ms, tz); } catch { /* mai bloccare il battito */ } }
      return json({ ...res, sonno: sonno.get(db) });
    }
    // Battito del cuore da Health Connect, orologio o sensore (salute.js): qualunque sorgente, stesso ingresso.
    if (path === '/api/salute' && method === 'POST') return json(salute.ingest(db, await body(request), ms, tz));
    if (path === '/api/salute' && method === 'GET') return json({ context: salute.context(db, ms) });
    if (path === '/api/sonno' && method === 'GET') return json({ sonno: sonno.get(db) });
    if (path === '/api/sonno' && method === 'POST') {
      // Pulsante "Dormi / Sveglia" (app sul telefono, HUD, Barra Start del PC) o voce sul PC.
      const b = await body(request);
      if (typeof b.on !== 'boolean') return bad('serve on: true o false');
      const r = sonno.set(db, b.on, String(b.by || '').slice(0, 60), ms);
      devices.markActive(db, ms); // il PC torna a chiedere ogni 2 secondi e se ne accorge subito
      return json({ sonno: sonno.get(db), changed: r.changed });
    }
    if (path === '/api/devices/result' && method === 'POST') {
      const b = await body(request);
      const r = devices.reportResult(db, b, ms);
      // Un compito passo passo sul PC è finito: quello che ha trovato o chiede arriva anche in chat e nell'HUD,
      // non solo a voce sul PC (prima la risposta "letta" sullo schermo si perdeva).
      const say = String(b.say || '').trim();
      const cmd = r.ok ? devices.listCommandHistory(db).find(h => h.id === String(b.id)) : null;
      if (cmd?.kind === 'task' && say && (b.end === 'done' || b.end === 'ask')) {
        addMessage(db, 'main', 'assistant', say, nowIsoOf(ms, tz), { model: 'pc-agent', pcTask: cmd.id });
        const feedTo = hud.online(db, cmd.targetDevice, ms) ? cmd.targetDevice : hud.pcFeed(db, ms);
        if (feedTo) hud.push(db, feedTo, say.length < 90 ? { type: 'say', text: say } : { type: 'card', title: 'Sul PC', text: say.slice(0, 1200), sources: [], seconds: 25 }, ms);
      }
      return json(r);
    }
    if (path === '/api/devices/command' && method === 'POST') {
      const b = await body(request);
      devices.markActive(db, ms);
      const cmd = devices.enqueueCommand(db, b.targetDevice || 'desktop', b, ms);
      return json({ command: cmd, devices: devices.listDevices(db, ms), history: devices.listCommandHistory(db) });
    }
    if (path === '/api/devices/screen' && method === 'POST') {
      const b = await body(request);
      const img = String(b.image || '').replace(/^data:image\/\w+;base64,/, '');
      if (!img) return bad('immagine mancante');
      kvSet(db, 'pcScreen', { image: img, title: String(b.title || 'Schermo PC').slice(0, 100), at: ms });
      return json({ ok: true, at: ms });
    }
    if (path === '/api/devices/screen' && method === 'GET') {
      const scr = kvGet(db, 'pcScreen', null);
      return json(scr || { image: '', title: 'In attesa dello screenshot dal PC...', at: 0 });
    }
    if (path === '/api/addressed' && method === 'POST') {
      const b = await body(request);
      try { return json({ addressed: await isAddressed(db, env, deps, b.text) }); } catch { return json({ addressed: false, error: true }); }
    }
    if (path === '/api/writes' && method === 'GET') return json(writeReport());
    if (path === '/api/news' && method === 'GET') {
      return json(await news.fetchGoogleNews({
        topic: url.searchParams.get('topic') || 'top',
        q: url.searchParams.get('q') || '',
        limit: Math.min(40, Math.max(5, Number(url.searchParams.get('limit')) || 25)),
      }));
    }
    // Notiziario: notizie per categoria, racconto parlato e copioni dei video brevi (web/notizie.html).
    if (path.startsWith('/api/notiziario') && method === 'GET') {
      // Pronto da prima: se l'ultima preparazione è vecchia, si rifà dietro le quinte senza far aspettare.
      const ready = notiziario.pronto(db);
      if (ready && ms - (ready.at || 0) > notiziario.PREPARA_OGNI + 5 * 60_000) {
        deps.defer?.(notiziario.prepara(db, env, { fetchFn: deps.fetchFn, now: deps.now, tz }).catch(() => {}));
      }
    }
    if (path === '/api/notiziario' && method === 'GET') {
      return json(await notiziario.notizie(db, { cat: url.searchParams.get('cat') || '', fetchFn: deps.fetchFn, now: ms }));
    }
    if (path === '/api/notiziario/racconto' && method === 'GET') {
      return json(await notiziario.racconto(db, env, { cat: url.searchParams.get('cat') || '', fetchFn: deps.fetchFn, now: deps.now, tz }));
    }
    if (path === '/api/notiziario/shorts' && method === 'GET') {
      return json(await notiziario.shorts(db, env, { fetchFn: deps.fetchFn, now: deps.now, tz }));
    }
    if (path === '/api/state' && method === 'GET') return json(statePayload(db, ms, tz, env));

    if (path === '/api/history' && method === 'GET') {
      // Senza sessione indicata: la chat in corso (quella del progetto attivo, se ce n'è uno).
      const session = String(url.searchParams.get('session') || projects.activeSession(db));
      const rows = db.all('SELECT id, role, text, at, meta FROM messages WHERE session = ? ORDER BY id DESC LIMIT 80', session).reverse();
      return json({ messages: rows.map(m => ({ id: m.id, role: m.role, text: m.text, at: m.at, ...(safeParse(m.meta) || {}) })) });
    }

    if (path === '/api/actions' && method === 'POST') {
      // Modifiche fatte a mano dall'interfaccia: stesse azioni che usa il modello.
      const b = await body(request);
      const actions = (Array.isArray(b.actions) ? b.actions : []).filter(a => a && a.type !== 'show' && (DIET_ACTIONS.has(a.type) || cooking.COOKING_ACTIONS.has(a.type) || ['remember', 'forget', 'add_reminder', 'done_reminder', 'live_card'].includes(a.type) || ui.UI_ACTIONS.has(a.type)));
      const done = applyActions(db, actions, { today: todayOf(ms, tz), nowIso: nowIsoOf(ms, tz), ms, tz, hadPhoto: false });
      const nextDue = agenda.fireDue(db, ms, tz);
      if (nextDue) deps.schedule?.(nextDue);
      return json({ applied: done.applied, state: statePayload(db, ms, tz, env) });
    }
    if (path === '/api/profile' && method === 'PUT') {
      const b = await body(request);
      const d = loadDiary(db);
      d.profile = patchProfile(d.profile, b.profile || {});
      if (Number(b.profile?.weightKg) > 20 && !d.weights.length) d.weights.push({ date: todayOf(ms, tz), kg: Number(b.profile.weightKg) });
      // "Peso di oggi" nel profilo: è una pesata (il basale usa l'ultima), non cambia il peso iniziale.
      const nowKg = Number(b.currentWeightKg);
      if (nowKg > 20 && nowKg < 400 && Math.abs(nowKg - N.currentWeight(d)) >= 0.05) addWeighIn(d, todayOf(ms, tz), nowKg);
      saveDiary(db, d);
      return json({ state: statePayload(db, ms, tz, env) });
    }
    if (path === '/api/steps' && method === 'POST') {
      const b = await body(request);
      const date = N.parseDate(b.date) ? b.date : todayOf(ms, tz);
      const steps = Math.trunc(Number(b.steps));
      if (!(steps >= 0 && steps < 200000)) return bad('passi non validi');
      const d = loadDiary(db);
      // Dal contapassi del telefono: non abbassa mai i passi del giorno (detti a mano o letti prima da Health Connect).
      // Le correzioni a mano passano da set_steps e lì vale il numero detto.
      if (steps <= Number(d.steps[date] || 0)) return json({ ok: true, steps: Number(d.steps[date]) });
      d.steps[date] = steps;
      saveDiary(db, d);
      return json({ ok: true });
    }
    if (path === '/api/import/legacy' && method === 'POST') {
      const b = await body(request);
      const legacy = b.diary;
      if (!legacy || typeof legacy !== 'object' || !Array.isArray(legacy.meals)) return bad('diario non valido');
      const merged = mergeLegacy(loadDiary(db), legacy);
      saveDiary(db, merged);
      // La vecchia chat entra nella sessione principale solo se questa è ancora vuota.
      if (Array.isArray(legacy.chat) && !db.get("SELECT id FROM messages WHERE session = 'main' LIMIT 1")) {
        for (const m of legacy.chat.slice(-60)) if (m && m.text) addMessage(db, 'main', m.role === 'user' ? 'user' : 'assistant', String(m.text).slice(0, 4000), String(m.at || nowIsoOf(ms, tz)));
      }
      kvSet(db, 'legacyImported', nowIsoOf(ms, tz));
      logEvent(db, nowIsoOf(ms, tz), 'import', `diario app: ${legacy.meals.length} pasti`);
      return json({ ok: true, meals: merged.meals.length, activities: merged.activities.length, weights: merged.weights.length, state: statePayload(db, ms, tz, env) });
    }

    // Account collegati (Google, Microsoft, calendari .ics): mai i segreti verso l'app.
    if (path === '/api/accounts' && method === 'GET') {
      return json({ accounts: accounts.listAccounts(db), ready: { google: !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET), microsoft: !!(env.MS_CLIENT_ID && env.MS_CLIENT_SECRET), key: !!env.ACCOUNTS_KEY },
        redirect: { google: accounts.redirectUri(url.origin, 'google'), microsoft: accounts.redirectUri(url.origin, 'microsoft') } });
    }
    if (path === '/api/accounts/connect' && method === 'POST') {
      const b = await body(request);
      try { return json({ url: accounts.startConnect(db, env, { provider: String(b.provider || ''), origin: url.origin, ms, hint: String(b.hint || '').slice(0, 120) }) }); }
      catch (e) { return bad(e.message, 400); }
    }
    if (path === '/api/accounts/ics' && method === 'POST') {
      const b = await body(request);
      try { return json(await accounts.addIcs(db, env, { url: String(b.url || ''), label: String(b.label || ''), ms })); } catch (e) { return bad(e.message, 400); }
    }
    const accOne = /^\/api\/accounts\/(.+)$/.exec(path);
    if (accOne && method === 'DELETE') { accounts.removeAccount(db, decodeURIComponent(accOne[1])); return json({ ok: true }); }
    if (accOne && method === 'PATCH') { const b = await body(request); accounts.renameAccount(db, decodeURIComponent(accOne[1]), b.label); return json({ ok: true }); }
    // Ritorno dal login di Google/Microsoft: arriva senza token di Kestra, lo protegge il codice "state" monouso.
    const oauth = /^\/oauth\/(google|microsoft)\/callback$/.exec(path);
    if (oauth && method === 'GET') {
      const page = (title, text) => new Response(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><body style="font-family:system-ui;background:#0b0614;color:#e9e3f5;padding:32px;max-width:520px;margin:auto"><h2>${title}</h2><p>${text}</p><p>Puoi chiudere questa pagina e tornare in Kestra.</p></body>`, { headers: { 'content-type': 'text/html; charset=utf-8' } });
      const esc = (t) => String(t).replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]);
      if (url.searchParams.get('error')) {
        const why = url.searchParams.get('error_description') || url.searchParams.get('error');
        const admin = /admin|AADSTS65001|AADSTS90094|consent|approval/i.test(why);
        return page('Collegamento non riuscito', esc(why).slice(0, 400) + (admin ? '<br><br>Questo account (di solito quello dell\'università) richiede l\'approvazione dell\'amministratore. In Kestra, Impostazioni › Account, puoi aggiungere il calendario con il link .ics.' : ''));
      }
      try {
        const acc = await accounts.finishConnect(db, env, deps.fetchFn, { provider: oauth[1], code: String(url.searchParams.get('code') || ''), state: String(url.searchParams.get('state') || ''), origin: url.origin, ms });
        return page('Account collegato', `${esc(acc.label)} (${esc(acc.email)}) è collegato a Kestra.`);
      } catch (e) { return page('Collegamento non riuscito', esc(e.message)); }
    }
    if (path.startsWith('/preview/')) return await coder.servePreview(db, env, deps, path + (url.pathname.endsWith('/') && !path.endsWith('/') ? '/' : ''));
    if (path === '/api/code' && method === 'GET') return json({ enabled: coder.enabled(env), items: coder.listProposals(db) });
    if (path === '/api/code' && method === 'POST') {
      if (!coder.enabled(env)) return bad('Per far modificare l\'app a Jarvis serve il segreto GITHUB_TOKEN su Cloudflare.');
      const b = await body(request);
      const req = String(b.request || '').trim();
      if (!req) return bad('Descrivi la modifica.');
      const id = coder.propose(db, req, ms, tz);
      deps.defer ? deps.defer(coder.work(db, env, deps, id)) : await coder.work(db, env, deps, id);
      return json({ id, state: statePayload(db, ms, tz, env) });
    }
    const codeOp = /^\/api\/code\/([a-z0-9]+)\/(approve|discard|revert)$/.exec(path);
    if (codeOp && method === 'POST') {
      await ({ approve: coder.approve, discard: coder.discard, revert: coder.revert })[codeOp[2]](db, env, deps, codeOp[1]);
      return json({ ok: true, state: statePayload(db, ms, tz, env) });
    }
    if (path === '/api/graph' && method === 'GET') {
      // Foglie della dieta: per non affollare la sfera con decine di vecchi pasti,
      // mostra solo l'ultimo pasto per fascia (colazione, pranzo, cena, spuntino) entro il tetto del ramo.
      // Riordino dei rami: solo manutenzione. Con le scritture finite non serve (non resterebbe) e non deve mai far sparire la sfera.
      if (!writesBlocked()) { try { memory.tidyIfDirty(db); } catch (e) { console.error('tidyTopics:', e?.message || e); } }
      const limits = kvGet(db, 'graphLimits', {});
      const g = memory.graph(db), d = loadDiary(db);
      const dietCap = Math.max(2, Math.min(10, Number(limits.dieta) || 5));
      const SLOT_LABELS = { colazione: 'Colazione', pranzo: 'Pranzo', cena: 'Cena', spuntino: 'Spuntino' };
      const bySlot = new Map();
      const slotContainers = new Map();
      for (const m of [...(d.meals || [])].reverse()) {
        const slot = String(m.meal || 'pasto').toLowerCase();
        if (bySlot.has(slot)) continue;
        const desc = (m.items || []).map(i => i.name).filter(Boolean).slice(0, 3).join(', ') || m.description || slot;
        const slotId = 'slot:' + slot;
        slotContainers.set(slotId, { id: slotId, label: SLOT_LABELS[slot] || (slot.charAt(0).toUpperCase() + slot.slice(1)), kind: 'topic' });
        bySlot.set(slot, { id: 'meal:' + m.id, label: desc.slice(0, 42), parent: slotId });
        if (bySlot.size >= 4) break;
      }
      const dieta = g.branches.find(b => b.id === 'dieta');
      dieta.children = [...dieta.children.slice(0, Math.max(1, dietCap - bySlot.size)), ...slotContainers.values(), ...bySlot.values()].slice(0, dietCap + slotContainers.size);
      // Sport: un nodo per ogni tipo di attività (corsa, palestra...), con quante volte e l'ultima data.
      const kinds = new Map();
      for (const a of d.activities || []) {
        const name = String(a.type || '').trim().toLowerCase();
        if (!name) continue;
        const k = kinds.get(name) || { n: 0, last: '' };
        kinds.set(name, { n: k.n + 1, last: a.date > k.last ? a.date : k.last });
      }
      const sport = g.branches.find(b => b.id === 'sport');
      const sportCap = Math.max(2, Math.min(12, Number(limits.sport) || 8));
      sport.children = [...sport.children, ...[...kinds].sort((a, b) => b[1].n - a[1].n).slice(0, sportCap)
        .map(([name, k]) => ({ id: 'sport:' + name, label: `${name} · ${k.n === 1 ? "una volta" : k.n + " volte"}, ultima ${k.last.slice(5)}` }))].slice(0, sportCap);
      for (const b of g.branches) {
        if (b.id !== 'dieta' && b.id !== 'sport' && limits[b.id]) b.children = (b.children || []).slice(0, Math.max(2, Number(limits[b.id]) || 6));
      }
      const sizes = { dieta: (d.meals || []).length, sport: (d.activities || []).length + (d.weights || []).length,
        agenda: (db.get('SELECT COUNT(*) AS n FROM reminders WHERE done = 0')?.n || 0), compiti: (db.get('SELECT COUNT(*) AS n FROM jobs')?.n || 0) };
      for (const b of g.branches) if (b.kind === 'module') sizes[b.id] = (b.entries || 0) + (db.get('SELECT COUNT(*) AS n FROM topics WHERE module = ?', b.id)?.n || 0);
      try { memory.addLevels(db, g.branches, sizes, ms); } catch (e) { console.error('addLevels:', e?.message || e); }
      return json({ ...g, last: kvGet(db, 'lastTouched', null), mood: mood.current(db, ms) });
    }
    if (path === '/api/mind' && method === 'GET') {
      // Come Jarvis archivia e usa i contesti: dipartimenti, argomenti, riassunti, compiti.
      if (!writesBlocked()) { try { memory.tidyIfDirty(db); } catch (e) { console.error('tidyTopics:', e?.message || e); } }
      const g = memory.graph(db, { perModule: 40 });
      const sizes = {};
      for (const b of g.branches) if (b.kind === 'module') sizes[b.id] = (b.entries || 0) + (db.get('SELECT COUNT(*) AS n FROM topics WHERE module = ?', b.id)?.n || 0);
      try { memory.addLevels(db, g.branches, sizes, ms); } catch (e) { console.error('addLevels:', e?.message || e); }
      const use = kvGet(db, 'branchUse', {});
      const last = db.get("SELECT modules FROM sessions ORDER BY updated DESC LIMIT 1");
      let active = [];
      try { active = Object.entries(JSON.parse(last?.modules || '{}')).filter(([, ttl]) => ttl > 0).map(([k]) => k); } catch { /* vuoto */ }
      return json({
        departments: g.branches.filter(b => b.kind === 'module').map(b => {
          const tRows = db.all('SELECT name, label, parent, uses FROM topics WHERE module = ? ORDER BY uses DESC LIMIT 40', b.id);
          const mRows = tRows.length ? [] : db.all('SELECT id, text, uses FROM memories WHERE module = ? ORDER BY uses DESC, id DESC LIMIT 15', b.id)
            .map(r => ({ name: 'm-' + r.id, label: String(r.text || '').slice(0, 55), parent: '', uses: r.uses || 1 }));
          return {
            id: b.id, label: b.label, description: b.description || '', entries: b.entries || 0, level: b.level, ring: b.ring,
            uses: Math.round((use[b.id]?.score || 0) * 10) / 10,
            topics: [...tRows, ...mRows],
          };
        }).sort((a, b) => a.level - b.level),
        automations: (g.branches.find(b => b.id === 'automazioni')?.children || []).map(c => ({ id: c.id, label: c.label })),
        core: g.branches.filter(b => b.kind === 'core').map(b => ({ id: b.id, label: b.label, count: (b.children || []).length, level: b.level, ring: b.ring })),
        summaries: db.all("SELECT id, summary, updated FROM sessions WHERE summary != '' ORDER BY updated DESC LIMIT 20"),
        active,
        jobs: jobs.listJobs(db).slice(0, 10).map(j => ({ id: j.id, title: j.title, status: j.status, steps: j.steps.length })),
        // Cosa è entrato nel contesto dell'ultima risposta, e com'è andata la gestione della memoria.
        context: kvGet(db, 'contextReport', null),
        contextHistory: kvGet(db, 'contextReports', []),
        consolidation: kvGet(db, 'consolidationLog', []).slice(-7),
        improvements: kvGet(db, 'improvementRequests', []).slice(-10),
        ignoredHeard: kvGet(db, 'ignoredHeard', []).slice(-5),
        projects: projects.listProjects(db).slice(0, 12),
        lessons: lessons.list(db).slice(-12).reverse(),
        initiative: { settings: initiative.settings(db), history: kvGet(db, 'initiativeHistory', []).slice(-8).reverse() },
      });
    }
    if (path === '/api/memory' && method === 'GET') {
      return json({ modules: memory.listModules(db), entries: db.all("SELECT id, module, text, created, uses FROM memories WHERE module NOT LIKE 'p:%' ORDER BY module, id DESC LIMIT 1000") });
    }
    if (path === '/api/memory' && method === 'POST') {
      const b = await body(request);
      const id = memory.remember(db, b, nowIsoOf(ms, tz));
      return id ? json({ id }) : bad('testo mancante');
    }
    const mem = /^\/api\/memory\/(\d+)$/.exec(path);
    if (mem && method === 'DELETE') { memory.forget(db, mem[1]); return json({ ok: true }); }

    if (path === '/api/reminders' && method === 'POST') {
      const b = await body(request);
      const id = agenda.addReminder(db, b, ms, tz);
      if (!id) return bad('testo o data non validi');
      const nextDue = agenda.fireDue(db, ms, tz);
      if (nextDue) deps.schedule?.(nextDue);
      return json({ id, reminders: agenda.listReminders(db, tz) });
    }
    if (path === '/api/places' && method === 'GET') return json({ places: places.listPlaces(db) });
    if (path === '/api/places' && method === 'POST') {
      const b = await body(request);
      if (!places.savePlace(db, b)) return bad('nome o coordinate non validi');
      // Con casa salvata (o il primo luogo) si cercano i supermercati attorno, gratis su OpenStreetMap.
      deps.defer?.(spesa.refreshShops(db, deps.fetchFn, ms, { force: true }).catch(() => null));
      return json({ places: places.listPlaces(db), reminders: agenda.listReminders(db, tz) });
    }
    const plc = /^\/api\/places\/([^/]+)$/.exec(path);
    if (plc && method === 'DELETE') { places.deletePlace(db, decodeURIComponent(plc[1])); return json({ places: places.listPlaces(db) }); }
    if (path === '/api/place-event' && method === 'POST') {
      const b = await body(request);
      const items = agenda.placeEvent(db, b.place, b.event, ms, tz);
      // Vicino a un supermercato (trovato su OpenStreetMap o salvato con un nome da negozio): esce la lista della spesa.
      const key = String(b.place || '');
      if (b.event !== 'uscita' && (key.startsWith(spesa.SHOP_PREFIX) || spesa.isShopName(key) || spesa.isShopName(kvGet(db, 'places', {})?.[key]?.name))) {
        const t = spesa.nearShop(db, key, ms);
        if (t) items.push(t);
      }
      return json({ items });
    }
    // Prova completa con i modelli veri: solo nell'oggetto separato "autotest" (index.js mette l'intestazione e la
    // toglie da tutte le altre richieste), così il database del Capo non viene mai svuotato.
    if (path.startsWith('/api/autotest')) {
      if (request.headers.get('x-kestra-do') !== 'autotest') return json({ error: 'non disponibile' }, 404);
      if (method === 'GET') return json({ report: autotest.report(db), scenarios: autotest.SCENARIOS.map(x => ({ id: x.id, title: x.title })) });
      const b = await body(request);
      return json(await autotest.runStep(db, env, deps, Number(b.step) || 0));
    }
    // Risposta di Claude letta dal telefono (ponte con l'app di Claude): Kestra la ricorda e la usa dopo.
    if (path === '/api/claude/reply' && method === 'POST') {
      const saved = claudePonte.saveReply(db, await body(request), ms, tz, nowIsoOf(ms, tz));
      return saved ? json({ ok: true }) : bad('risposta vuota');
    }
    if (path === '/api/spesa' && method === 'GET') return json({ shopping: spesa.list(db), shops: spesa.shopPlaces(db) });
    if (path === '/api/spesa' && method === 'POST') {
      const b = await body(request);
      const added = spesa.add(db, Array.isArray(b.add) ? b.add : [], nowIsoOf(ms, tz), 'app');
      const removed = spesa.remove(db, Array.isArray(b.done) ? b.done : []);
      return json({ added, removed, shopping: spesa.list(db) });
    }
    if (path === '/api/calendario' && method === 'GET') return json({ calendar: calendario.upcoming(db, ms, tz, 60) });
    if (path === '/api/calendario' && method === 'POST') {
      const ev = calendario.add(db, { ...(await body(request)), source: 'app' }, ms, tz);
      if (!ev) return bad('titolo o data non validi');
      return json({ event: ev.dup || ev, calendar: calendario.upcoming(db, ms, tz, 60), reminders: agenda.listReminders(db, tz) });
    }
    const cal = /^\/api\/calendario\/([\w-]+)$/.exec(path);
    if (cal && method === 'DELETE') { calendario.remove(db, cal[1]); return json({ calendar: calendario.upcoming(db, ms, tz, 60), reminders: agenda.listReminders(db, tz) }); }
    if (path === '/api/pensiero' && method === 'GET') return json({ thoughts: kvGet(db, 'pensieri', []).slice(-30).reverse(), situation: pensiero.situationText(pensiero.situation(db, ms, tz), ms, tz) });
    if (path === '/api/pensiero' && method === 'POST') return json({ result: await pensiero.think(db, env, ms, tz, { force: true }), thoughts: kvGet(db, 'pensieri', []).slice(-10).reverse() });
    const rem = /^\/api\/reminders\/([\w-]+)$/.exec(path);
    if (rem && method === 'DELETE') { agenda.deleteReminder(db, rem[1]); return json({ reminders: agenda.listReminders(db, tz) }); }

    if (path === '/api/jobs' && method === 'POST') {
      const b = await body(request);
      if (!String(b.goal || '').trim()) return bad('descrivi il compito');
      startJob({ title: b.title || String(b.goal).slice(0, 60), goal: b.goal });
      return json({ jobs: jobs.listJobs(db) });
    }
    if (path === '/api/jobs' && method === 'GET') return json({ jobs: jobs.listJobs(db) });
    const jobDoc = /^\/api\/jobs\/([\w-]+)\/document$/.exec(path);
    if (jobDoc && method === 'GET') {
      const j = db.get('SELECT * FROM jobs WHERE id = ?', jobDoc[1]);
      if (!j) return bad('non trovato', 404);
      let steps = [];
      try { steps = JSON.parse(j.steps || '[]'); } catch {}
      const htmlFile = steps.flatMap(s => jobs.extractProjectFiles(s.output || '')).find(f => /\.html?$/i.test(f.path));
      const html = htmlFile ? htmlFile.content : jobs.buildDsaHtml(j.title, j.result || j.goal);
      return new Response(html, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
    }
    const job = /^\/api\/jobs\/([\w-]+)$/.exec(path);
    if (job && method === 'GET') {
      const j = db.get('SELECT * FROM jobs WHERE id = ?', job[1]);
      return j ? json({ ...j, steps: safeParse(j.steps) || [] }) : bad('non trovato', 404);
    }
    if (job && method === 'DELETE') { db.run('DELETE FROM jobs WHERE id = ?', job[1]); return json({ jobs: jobs.listJobs(db) }); }

    // ---------------------------------------------------------------- iniziativa, notifiche, lezioni
    if (path === '/api/notify' && method === 'POST') {
      // Notifiche lette dall'app Android: contesto per "chi mi ha scritto?" e avvisi se urgenti.
      const b = await body(request);
      // Notifica di Centro social (Monomythos): controllo subito i post da pubblicare, senza aspettare l'ora.
      if (social.sawCentroNotification(db, b.items, ms)) {
        const p = social.check(db, env, deps, { reason: 'notifica' }).catch(() => null);
        if (deps.defer) deps.defer(p); else await p;
      }
      const got = initiative.ingestNotifications(db, b.items, ms, tz);
      // Messaggi e mail di persone: riassunto, risposta proposta o risposta da sola (smistamento.js), in background.
      if (smistamento.enqueue(db, got.fresh, ms)) {
        const p = smistamento.run(db, env, { ...deps, pushTask: (goal, say) => pushInbox(db, nowIsoOf(ms, tz), 'initiative', `[PHONE_TASK:${goal}] ${say}`) }).catch(() => null);
        if (deps.defer) deps.defer(p); else await p;
      }
      return json(got);
    }
    // ---------------------------------------------------------------- Monomythos: post da pubblicare sul telefono
    if (path === '/api/social' && method === 'GET') return json(social.status(db, env));
    if (path === '/api/social/settings' && method === 'POST') return json({ settings: social.saveSettings(db, await body(request)) });
    if (path === '/api/social/check' && method === 'POST') {
      const r = await social.check(db, env, deps, { force: true, reason: 'a mano' });
      return json({ ...r, status: social.status(db, env) });
    }
    if (path === '/api/social/item' && method === 'GET') {
      const it = await social.item(db, env, deps, url.searchParams.get('key') || '', url.searchParams.get('platform') || '');
      return it ? json(it) : bad('post non trovato (forse è già stato fatto)', 404);
    }
    if (path === '/api/social/done' && method === 'POST') return json(await social.done(db, env, deps, await body(request)));
    if (path === '/api/social/stats' && method === 'POST') {
      try { return json(await social.uploadStats(db, env, deps, await body(request))); } catch (e) { return bad('Statistiche non caricate: ' + e.message, 502); }
    }
    if (path === '/api/social/stats-failed' && method === 'POST') return json(social.statsFailed(db, deps, await body(request)));
    // ---------------------------------------------------------------- compiti ripetuti sul telefono
    if (path === '/api/routines' && method === 'GET') return json({ routines: routines.views(db) });
    if (path === '/api/routines' && method === 'POST') {
      const b = await body(request);
      const id = routines.add(db, b, ms, tz);
      return id ? json({ id, routines: routines.views(db) }) : bad('Serve un obiettivo e un\'ora valida (HH:MM).');
    }
    if (path === '/api/routines/done' && method === 'POST') return json(routines.done(db, await body(request), ms, tz));
    const rt = /^\/api\/routines\/([\w-]+)$/.exec(path);
    if (rt && method === 'DELETE') { routines.remove(db, rt[1]); return json({ routines: routines.views(db) }); }
    if (rt && method === 'PATCH') { routines.setEnabled(db, rt[1], (await body(request)).enabled !== false); return json({ routines: routines.views(db) }); }

    // ---------------------------------------------------------------- schede statiche, cicliche e storico carichi
    if (path === '/api/schede' && method === 'GET') return json(schede.viewState(db));
    if (path === '/api/schede' && method === 'POST') {
      const b = await body(request);
      const type = String(b.type || b.op || 'scheda_save');
      const r = schede.applyAction(db, { ...b, type }, ms, tz);
      return r.ok ? json({ ...r, schede: schede.viewState(db) }) : bad(r.error || 'azione scheda non valida');
    }
    if (path === '/api/initiative' && method === 'GET') return json({ settings: initiative.settings(db), history: kvGet(db, 'initiativeHistory', []).slice(-20).reverse() });
    if (path === '/api/initiative' && method === 'POST') return json({ settings: initiative.saveSettings(db, await body(request)) });
    if (path === '/api/lessons' && method === 'GET') return json({ lessons: lessons.list(db).slice().reverse() });
    const lessonDel = /^\/api\/lessons\/([\w-]+)$/.exec(path);
    if (lessonDel && method === 'DELETE') { lessons.forget(db, lessonDel[1]); return json({ lessons: lessons.list(db).slice().reverse() }); }

    // ---------------------------------------------------------------- progetti (come i progetti di Claude)
    if (path === '/api/projects' && method === 'GET') return json({ projects: projects.listProjects(db), active: projects.activeSummary(db) });
    if (path === '/api/projects' && method === 'POST') {
      const b = await body(request);
      if (!String(b.name || '').trim()) return bad('serve un nome');
      const id = projects.createProject(db, { name: b.name, instructions: b.instructions || '' }, nowIsoOf(ms, tz), ms);
      return json({ id, projects: projects.listProjects(db) });
    }
    if (path === '/api/projects/exit' && method === 'POST') {
      projects.exitProject(db);
      return json({ state: statePayload(db, ms, tz, env) });
    }
    const pr = /^\/api\/projects\/([\w-]+)(?:\/(files|memory|chats|jobs|enter|progress)(?:\/([\w-]+))?)?$/.exec(path);
    if (pr) {
      const [, pid, sub, subId] = pr;
      const p = projects.getProject(db, pid);
      if (!p) return bad('progetto non trovato', 404);
      const at = nowIsoOf(ms, tz);
      const detail = () => json({
        project: projects.getProject(db, pid), files: projects.listFiles(db, pid), chats: projects.listChats(db, pid),
        memories: projects.listMemories(db, pid), jobs: jobs.listJobs(db).filter(j => j.project === pid), active: projects.activeSummary(db),
        progress: projects.logSummary(projects.getLog(db, pid), { last: 30 }),
      });
      if (!sub && method === 'GET') return detail();
      if (!sub && (method === 'POST' || method === 'PATCH')) { const b = await body(request); projects.updateProject(db, pid, b, at); return detail(); }
      if (!sub && method === 'DELETE') { projects.deleteProject(db, pid); return json({ projects: projects.listProjects(db), state: statePayload(db, ms, tz, env) }); }
      if (sub === 'enter' && method === 'POST') {
        const b = await body(request);
        projects.enterProject(db, pid, { chatId: String(b.chatId || ''), newChat: b.newChat === true }, at, ms);
        return json({ state: statePayload(db, ms, tz, env) });
      }
      if (sub === 'files' && !subId && method === 'POST') {
        const b = await body(request);
        let content = typeof b.content === 'string' ? b.content : '';
        if (b.encoding === 'base64') {
          // PDF: il testo viene estratto una volta sola e salvato, così ogni modello lo può leggere.
          content = await router.readPdfWithGemini(env, deps.fetchFn, content.replace(/^data:[^,]+,/, ''), 'Estrai fedelmente tutto il testo, le tabelle e le istruzioni di questo PDF.') || '';
          if (!content) {
            const why = router.readPdfWithGemini.lastError || '';
            logEvent(db, at, 'error', `PDF del progetto non letto (${String(b.name || '').slice(0, 60)}): ${why}`);
            return bad(`non sono riuscita a leggere il PDF${/429|quota|RESOURCE_EXHAUSTED/i.test(why) ? ' (quota di Gemini finita per oggi: riprova domani o aggiornando l\'app, che lo legge sul telefono)' : why ? ' (' + why.slice(0, 160) + ')' : ''}`);
          }
        }
        if (!projects.upsertFile(db, pid, { name: b.name, content }, at)) return bad('file vuoto');
        return detail();
      }
      if (sub === 'files' && subId && method === 'DELETE') { projects.deleteFile(db, pid, subId); return detail(); }
      if (sub === 'progress' && method === 'DELETE') { projects.clearLog(db, pid); return detail(); }
      if (sub === 'files' && subId && method === 'POST') {
        // "Usa come istruzioni": il file diventa le istruzioni del progetto (intero se ci sta).
        const f = db.get('SELECT content FROM project_files WHERE project = ? AND id = ?', pid, Number(subId));
        if (!f) return bad('file non trovato');
        const instr = await projects.instructionsFromDoc(db, env, deps.fetchFn, f.content, { tz });
        if (!instr) return bad('file vuoto');
        projects.updateProject(db, pid, { instructions: instr }, at);
        return detail();
      }
      if (sub === 'memory' && method === 'POST') { const b = await body(request); if (!projects.remember(db, pid, b.text, at)) return bad('testo mancante'); return detail(); }
      if (sub === 'memory' && subId && method === 'DELETE') { db.run('DELETE FROM memories WHERE id = ? AND module = ?', Number(subId), projects.memModule(pid)); return detail(); }
      if (sub === 'chats' && subId && method === 'DELETE') {
        const c = db.get('SELECT * FROM project_chats WHERE id = ? AND project = ?', subId, pid);
        if (c) { db.run('DELETE FROM messages WHERE session = ?', c.session); db.run('DELETE FROM sessions WHERE id = ?', c.session); db.run('DELETE FROM project_chats WHERE id = ?', c.id); }
        if (kvGet(db, 'activeProject', null)?.chat === subId) projects.exitProject(db);
        return detail();
      }
      if (sub === 'jobs' && method === 'POST') {
        const b = await body(request);
        if (!String(b.goal || '').trim()) return bad('serve un obiettivo');
        startJob({ title: String(b.title || b.goal).slice(0, 60), goal: String(b.goal), project: pid });
        return detail();
      }
      return bad('richiesta non valida', 404);
    }

    if (path === '/api/workspace/enter' && method === 'POST') {
      const b = await body(request);
      const fileList = Array.isArray(b.files) ? b.files.slice(0, 4).filter(f => f && f.name && typeof f.content === 'string') : [];
      const pdfB64 = fileList.find(f => f.encoding === 'base64' && /\.pdf$/i.test(f.name))?.content || null;
      const textJoined = fileList.filter(f => f.encoding !== 'base64').map(f => `=== ${f.name} ===\n${f.content}`).join('\n\n');
      const active = await workspace.enterWorkspace(db, env, deps.fetchFn, {
        jobId: String(b.jobId || '').trim(),
        title: String(b.title || '').trim(),
        contextText: [b.text, textJoined].filter(Boolean).join('\n\n'),
        pdfBase64: pdfB64,
        nowMs: ms,
        tz,
      });
      return json({ activeWorkspace: active, state: statePayload(db, ms, tz, env) });
    }
    if (path === '/api/workspace/exit' && method === 'POST') {
      workspace.exitWorkspace(db);
      return json({ activeWorkspace: null, state: statePayload(db, ms, tz, env) });
    }
    if (path === '/api/workspace/toggle' && method === 'POST') {
      const b = await body(request);
      const active = workspace.toggleWorkspaceItem(db, b.widgetIdx, b.itemIdx);
      return json({ activeWorkspace: active });
    }

    if (path === '/api/inbox' && method === 'GET') return json({ items: db.all('SELECT id, kind, text, at FROM inbox ORDER BY id DESC LIMIT 30') });
    if (path === '/api/fix-latenti' && method === 'GET') {
      if (url.searchParams.get('format') === 'json') return json({ items: jarvisCore.listFixLatenti(db) });
      return new Response(jarvisCore.renderFixLatentiMarkdown(db), { status: 200, headers: { 'content-type': 'text/markdown; charset=utf-8', 'cache-control': 'no-store' } });
    }
    if (path === '/api/fix-latenti' && method === 'DELETE') {
      db.run("DELETE FROM kv WHERE key = 'fixLatenti'");
      return json({ ok: true });
    }
    if (path === '/api/self-heal' && method === 'GET') {
      return json({
        aliases: selfHeal.listLearnedAliases(db),
        lastHeal: selfHeal.lastHeal(db),
        openIssues: jarvisCore.listFixLatenti(db).length,
      });
    }
    if (path === '/api/self-heal' && method === 'POST') {
      const report = await selfHeal.diagnoseWithModel(db, env, deps.fetchFn, ms, tz);
      return json(report);
    }
    if (path === '/api/inbox/consume' && method === 'POST') {
      const nextDue = agenda.fireDue(db, ms, tz);
      if (nextDue) deps.schedule?.(nextDue);
      const items = db.all('SELECT id, kind, text, at FROM inbox WHERE delivered = 0 ORDER BY id LIMIT 10');
      for (const i of items) db.run('UPDATE inbox SET delivered = 1 WHERE id = ?', i.id);
      // Tra quanto scade il prossimo promemoria: il telefono torna a chiedere proprio allora, non minuti dopo.
      return json({ items, nextInMs: nextDue ? Math.max(0, nextDue - ms) : null });
    }

    // Cervello di supporto (26/11/2026): Kestra sul PC chiede un ragionamento più profondo per i pensieri importanti.
    // Rispondono SOLO i modelli cloud gratuiti (cloudOnly), mai il PC stesso. Testo corto, nessuna azione.
    if (path === '/api/kestra/supporto' && method === 'POST') {
      const b = await body(request);
      const messages = (Array.isArray(b.messages) ? b.messages : [])
        .filter(m => m && ['system', 'user', 'assistant'].includes(m.role) && typeof m.content === 'string')
        .slice(-6)
        .map(m => ({ role: m.role, content: m.content.slice(0, 4000) }));
      if (!messages.length) return bad('messages mancante');
      try {
        const res = await router.chat(db, env, {
          tier: 'smart', cloudOnly: true, build: () => messages,
          maxTokens: Math.min(400, Math.max(60, Number(b.max_tokens) || 250)), temperature: 0.5,
          fetchFn: deps.fetchFn, now: deps.now, tz,
        });
        return json({ ok: true, text: String(res.text || '').trim(), model: res.key || '' });
      } catch (e) {
        return json({ ok: false, error: String(e?.message || e).slice(0, 200) }, 503);
      }
    }

    // Il PC comunica l'indirizzo nuovo del tunnel verso il server locale (cambia a ogni avvio di cloudflared).
    if (path === '/api/local-brain' && method === 'POST') {
      const b = await body(request);
      const url = localLlm.validTunnelUrl(b.url);
      if (!url) return json({ error: 'Serve un indirizzo https pubblico (es. https://….trycloudflare.com).' }, 400);
      const prev = kvGet(db, 'localBrainUrl', null);
      // Una scrittura solo se cambia l'indirizzo o una volta al giorno (per tenerlo "fresco").
      if (prev?.url !== url || ms - Number(prev?.at || 0) > 86400_000) kvSet(db, 'localBrainUrl', { url, at: ms });
      localLlm.resetLocalCache();
      const up = await localLlm.isLocalUp({ ...env, LOCAL_BRAIN_URL: url }, deps.fetchFn, ms).catch(() => false);
      return json({ ok: true, url, up, status: localLlm.localStatus({ ...env, LOCAL_BRAIN_URL: url }, ms) });
    }
    if (path === '/api/local-brain' && method === 'GET') {
      if (localLlm.localEnabled(env)) await localLlm.isLocalUp(env, deps.fetchFn, ms).catch(() => false);
      return json({ ok: true, url: localLlm.localBase(env).replace(/\/v1$/, ''), status: localLlm.localStatus(env, ms) });
    }
    if (path === '/api/local-brain' && method === 'DELETE') {
      db.run("DELETE FROM kv WHERE key = 'localBrainUrl'");
      localLlm.resetLocalCache();
      return json({ ok: true });
    }

    if (path === '/api/models' && method === 'GET') {
      if (localLlm.localEnabled(env)) await localLlm.isLocalUp(env, deps.fetchFn, ms).catch(() => false);
      return json({
        local: localLlm.localStatus(env, ms),
        models: router.status(db, env, ms), custom: !!sanitizeModels(kvGet(db, 'models', null)).length,
        providers: Object.entries(PROVIDERS).map(([name, p]) => ({ name, env: p.env, configured: !!env[p.env] })),
        events: db.all('SELECT at, kind, text FROM events ORDER BY id DESC LIMIT 150'),
      });
    }
    if (path === '/api/models' && method === 'PUT') {
      const b = await body(request);
      if (b.reset) { kvSet(db, 'models', null); kvSet(db, 'modelsRemoved', []); return json({ ok: true, count: DEFAULT_MODELS.length }); }
      const list = sanitizeModels(b.models);
      if (!list.length) return bad('elenco modelli vuoto o non valido');
      kvSet(db, 'models', list);
      // Chi salva un elenco suo sceglie anche cosa lasciare fuori: i modelli del catalogo assenti non vengono riaggiunti.
      const keep = new Set(list.map(m => `${m.provider}:${m.model}`));
      kvSet(db, 'modelsRemoved', DEFAULT_MODELS.map(m => `${m.provider}:${m.model}`).filter(k => !keep.has(k)));
      return json({ ok: true, count: list.length });
    }
    if (path === '/api/models/unblock' && method === 'POST') { db.run('UPDATE model_state SET blocked_until = 0, fails = 0, low_until = 0'); return json({ ok: true }); }

    // Missioni a ciclo chiuso e Playbook vivo (29/11/2026): generico per qualsiasi progetto.
    if (path === '/api/missioni' && method === 'GET') {
      const items = missioni.list(db);
      return json({ ok: true, items, reports: items.map(missioni.buildReport) });
    }
    if (path === '/api/missioni' && method === 'POST') {
      const b = await body(request);
      const m = b.pilota === 'monomythos'
        ? missioni.ensureMonomythos(db, ms, tz)
        : missioni.create(db, b, ms, tz);
      return json({ ok: true, mission: m, report: missioni.buildReport(m) });
    }
    const mm = /^\/api\/missioni\/([^/]+)(?:\/(metriche|adatta|report|stato|sync))?$/.exec(path);
    if (mm) {
      const mid = decodeURIComponent(mm[1]);
      const sub = mm[2] || '';
      if (!sub && method === 'GET') {
        const m = missioni.get(db, mid);
        if (!m) return bad('missione non trovata', 404);
        return json({ ok: true, mission: m, report: missioni.buildReport(m) });
      }
      if (sub === 'report' && method === 'GET') {
        const m = missioni.get(db, mid);
        if (!m) return bad('missione non trovata', 404);
        return json({ ok: true, report: missioni.buildReport(m) });
      }
      if (sub === 'sync' && method === 'POST') {
        if (mid !== 'monomythos') return bad('sync Centro social disponibile per la missione monomythos');
        const out = await missioni.syncFromCentroSocial(db, deps, ms, tz);
        if (!out.ok) return bad(out.error, 502);
        return json(out);
      }
      if (sub === 'metriche' && method === 'POST') {
        const b = await body(request);
        const samples = b.metriche || b.samples || (Array.isArray(b) ? b : [b]);
        const out = missioni.recordMetrics(db, mid, samples, ms, tz);
        if (!out.ok) return bad(out.error, 404);
        return json(out);
      }
      if (sub === 'adatta' && method === 'POST') {
        const b = await body(request);
        const out = await missioni.analizzaEAdatta(db, env, {
          ...deps,
          noModel: b.noModel === true,
          syncCentro: b.syncCentro === true,
          publishCentro: b.publishCentro === true,
        }, mid, ms, tz);
        if (!out.ok) return bad(out.error, 404);
        return json(out);
      }
      if (sub === 'stato' && method === 'POST') {
        const b = await body(request);
        if (!b.nodeId) return bad('nodeId mancante');
        if (b.result) {
          const out = missioni.recordToolResult(db, mid, b.nodeId, b.result, {
            runKey: b.runKey, confirmed: b.confirmed === true, waitingState: b.waitingState,
          }, ms, tz);
          if (!out.ok) return bad(out.error, 404);
          return json(out);
        }
        const m = missioni.updateNodeState(db, mid, b.nodeId, b, ms, tz);
        if (!m) return bad('missione o nodo non trovato', 404);
        return json({ ok: true, mission: m, report: missioni.buildReport(m) });
      }
      return bad('operazione missione non valida', 404);
    }

    // Accesso diretto completo a Centro social / AlexxCast/Monomytos (workflow, decisioni, analisi-ai, playbook.json).
    if (path === '/api/social/centro' && method === 'GET') {
      return json(await social.centroOverview(env, deps, ms));
    }
    if (path === '/api/social/centro/workflow' && method === 'POST') {
      const b = await body(request);
      const out = await social.dispatchWorkflow(env, deps, b.workflow, b.inputs || {}, { confirmed: b.confirmed === true });
      return json(out, out.ok ? 200 : (out.needsConfirmation ? 409 : 400));
    }
    if (path === '/api/social/centro/decisione' && method === 'POST') {
      const b = await body(request);
      const out = await social.decideInCentro(env, deps, b.key, { stato: b.stato, testo: b.testo, nota: b.nota }, { confirmed: b.confirmed === true });
      return json(out, out.ok ? 200 : (out.needsConfirmation ? 409 : 400));
    }
    if (path === '/api/social/centro/analisi' && method === 'POST') {
      const b = await body(request);
      const out = await social.commentAnalisiAi(env, deps, b.text);
      return json(out, out.ok ? 200 : 400);
    }
    if (path === '/api/social/centro/playbook' && method === 'POST') {
      const b = await body(request);
      const m = missioni.ensureMonomythos(db, ms, tz);
      const summary = missioni.summarizeMetrics(m.metriche, m.metricaChiave);
      const out = await social.publishPlaybookToCentro(env, deps, m.playbook, summary);
      if (out.ok && b.commentIssue === true) {
        const rep = missioni.buildReport(m);
        await social.commentAnalisiAi(env, deps, `### Aggiornamento Playbook Kestra (v${m.playbook.versione})\n${rep.testo}`).catch(() => null);
      }
      return json(out, out.ok ? 200 : 400);
    }

    // Auto-evoluzione 24/7 via GitHub Actions + Claude Code (anche a PC spento).
    if (path === '/api/evolvi' && method === 'GET') {
      return json({ ok: true, enabled: evolvi.enabled(env), items: evolvi.lista(db) });
    }
    if (path === '/api/evolvi' && method === 'POST') {
      const b = await body(request);
      const out = await evolvi.avvia(db, env, deps, b, ms, tz);
      return json(out, out.ok ? 200 : 400);
    }
    if (path === '/api/evolvi/callback' && method === 'POST') {
      const b = await body(request);
      const out = evolvi.riceviEsito(db, b, ms, tz);
      return json(out, out.ok ? 200 : 400);
    }

    if (path === '/api/export' && method === 'GET') {
      return json({
        exportedAt: nowIsoOf(ms, tz), diary: loadDiary(db), memories: db.all('SELECT module, text, created FROM memories ORDER BY id'),
        modules: db.all('SELECT * FROM modules'), reminders: db.all('SELECT * FROM reminders'), jobs: db.all('SELECT * FROM jobs'),
        // Il modello che ha risposto serve per il debug dal backup (03/12: non si capiva chi diceva frasi senza senso).
        messages: db.all('SELECT session, role, text, at, meta FROM messages ORDER BY id').map(({ meta, ...m }) => {
          let model = '';
          try { model = meta ? String(JSON.parse(meta)?.model || '') : ''; } catch { /* meta rovinato */ }
          return model ? { ...m, model } : m;
        }), sessions: db.all('SELECT id, summary FROM sessions'),
        places: places.listPlaces(db), topics: db.all('SELECT * FROM topics'), layout: ui.loadLayout(db),
        shopping: spesa.list(db), calendar: calendario.all(db), thoughts: kvGet(db, 'pensieri', []),
        flows: flows.listFlows(db),
        schede: schede.load(db),
        missions: missioni.list(db),
        // Progetti completi (istruzioni, file, chat, registro dei progressi): servono per capire come lavora Kestra in un progetto.
        projects: db.all('SELECT * FROM projects').map(p => ({ ...p, log: projects.getLog(db, p.id) })),
        projectFiles: db.all('SELECT project, name, content, created FROM project_files ORDER BY id'),
        projectChats: db.all('SELECT * FROM project_chats'),
        contextReport: kvGet(db, 'contextReport', null),
      });
    }
    return bad('non trovato', 404);
  } catch (e) {
    try { logEvent(db, nowIsoOf(deps.now(), tz), 'error', `${method} ${path}: ${e.message}`); } catch { /* database in sola lettura */ }
    if (WRITE_LIMIT_RE.test(e.message || '')) return json({ error: friendlyError(e), writesBlocked: true, until: writeBlock.resetAt || null }, 503);
    return bad(e.message || 'errore interno', /JSON|grande/.test(e.message || '') ? 400 : 500);
  }
}

function safeParse(s) { try { return JSON.parse(s); } catch { return null; } }
