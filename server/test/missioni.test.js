// Test del motore Missioni a ciclo chiuso, Playbook vivo, integrazione REGISTA e API /api/missioni.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as missioni from '../src/missioni.js';
import * as montaggio from '../src/montaggio.js';
import * as social from '../src/social.js';
import * as evolvi from '../src/evolvi.js';
import { handleApi } from '../src/api.js';
import { makeDb, fakeFetch, deps } from './helpers.js';

const ENV = { CEREBRAS_API_KEY: 'c', GROQ_API_KEY: 'q', JARVIS_TOKEN: 't' };
const T = Date.UTC(2026, 10, 29, 17, 0);

test('ensureMonomythos e missioni generiche: creazione idempotente e scalabile ad altri progetti', () => {
  const db = makeDb();
  const m1 = missioni.ensureMonomythos(db, T);
  const m2 = missioni.ensureMonomythos(db, T + 1000);
  assert.equal(m1.id, 'monomythos');
  assert.equal(m1.creataIl, m2.creataIl);
  assert.equal(missioni.list(db).length, 1);

  const tir = missioni.create(db, {
    progetto: 'tirocinio',
    titolo: 'Trova tirocinio AI',
    obiettivo: 'Candidature mirate con monitoraggio risposte',
    metricaChiave: 'valore',
    nodi: [{ id: 'cerca', titolo: 'Cerca offerte', tool: 'bridge.read_page_data' }],
  }, T);
  assert.equal(tir.progetto, 'tirocinio');
  assert.equal(missioni.list(db).length, 2);
});

test('Strato 2: contratto unico, idempotenza runKey e guardrail azioni irreversibili', () => {
  const db = makeDb();
  missioni.ensureMonomythos(db, T);

  // Guardrail irreversibile: senza confirmed=true si ferma in WAITING_USER.
  const block = missioni.recordToolResult(db, 'monomythos', 'pubblica-video', { ok: true, effect: 'pronto' }, { runKey: 'k1' }, T);
  assert.equal(block.needsConfirmation, true);
  assert.equal(block.node.stato, 'WAITING_USER');

  // Idempotenza: stesso runKey ignorato come duplicato.
  const dup = missioni.recordToolResult(db, 'monomythos', 'pubblica-video', { ok: true }, { runKey: 'k1', confirmed: true }, T + 500);
  assert.equal(dup.duplicate, true);
  assert.equal(dup.node.stato, 'WAITING_USER');

  // Con nuovo runKey e conferma esplicita del Capo passa a DONE.
  const ok = missioni.recordToolResult(db, 'monomythos', 'pubblica-video', { ok: true, effect: 'pubblicato' }, { runKey: 'k2', confirmed: true }, T + 1000);
  assert.equal(ok.node.stato, 'DONE');

  // Errore retryable: al primo tentativo torna READY, al secondo va in FAILED.
  const fail1 = missioni.recordToolResult(db, 'monomythos', 'estrai-metriche', { ok: false, error: 'timeout', retryable: true }, { runKey: 'e1' }, T + 2000);
  assert.equal(fail1.node.stato, 'READY');
  const fail2 = missioni.recordToolResult(db, 'monomythos', 'estrai-metriche', { ok: false, error: 'timeout', retryable: true }, { runKey: 'e2' }, T + 3000);
  assert.equal(fail2.node.stato, 'FAILED');
});

test('Passo 0 e ciclo adattivo: deduplica metriche, prompt <1500 token, conferma e rollback esperimento', async () => {
  const db = makeDb();
  missioni.ensureMonomythos(db, T);

  // Ingestione 4 video + aggiornamento 72h sullo stesso id (deduplica).
  const r1 = missioni.recordMetrics(db, 'monomythos', [
    { id: 'v1', piattaforma: 'tiktok', titolo: 'Video lungo 1', parametri: { durata: 55 }, numeri: { views: 300, watchTimeSec: 7 } },
    { id: 'v2', piattaforma: 'tiktok', titolo: 'Video lungo 2', parametri: { durata: 50 }, numeri: { views: 320, watchTimeSec: 8 } },
    { id: 'v3', piattaforma: 'tiktok', titolo: 'Video breve 1', parametri: { durata: 20 }, numeri: { views: 900, watchTimeSec: 15 } },
    { id: 'v4', piattaforma: 'tiktok', titolo: 'Video breve 2', parametri: { durata: 22 }, numeri: { views: 880, watchTimeSec: 14 } },
  ], T);
  assert.equal(r1.added, 4);
  const rUpd = missioni.recordMetrics(db, 'monomythos', [
    { id: 'v4', piattaforma: 'tiktok', titolo: 'Video breve 2', numeri: { views: 950, watchTimeSec: 15 } },
  ], T + 1000);
  assert.equal(rUpd.updated, 1);
  assert.equal(rUpd.totale, 4);

  // Verifica vincolo Passo 0: prompt snello (<1500 token ≈ <6000 caratteri).
  const m = missioni.get(db, 'monomythos');
  const msgs = missioni.buildAdaptPrompt(m, missioni.summarizeMetrics(m.metriche, 'views'));
  const totalChars = msgs.reduce((a, x) => a + x.content.length, 0);
  assert.ok(totalChars <= 5600, `prompt troppo lungo: ${totalChars} caratteri`);

  // Analisi adattiva (modalità deterministica fallback + modello mock).
  const ad1 = await missioni.analizzaEAdatta(db, ENV, { noModel: true }, 'monomythos', T + 2000);
  assert.equal(ad1.ok, true);
  assert.ok(ad1.newExperiment);
  assert.ok(ad1.newExperiment.variabili.length >= 1 && ad1.newExperiment.variabili.length <= 2);

  // Simuliamo 4 nuovi video con views molto più alte -> esperimento CONFERMATO.
  const expId = ad1.newExperiment.id;
  missioni.recordMetrics(db, 'monomythos', [
    { id: 'v5', piattaforma: 'tiktok', esperimentoId: expId, numeri: { views: 1400 } },
    { id: 'v6', piattaforma: 'tiktok', esperimentoId: expId, numeri: { views: 1500 } },
    { id: 'v7', piattaforma: 'tiktok', esperimentoId: expId, numeri: { views: 1600 } },
    { id: 'v8', piattaforma: 'tiktok', esperimentoId: expId, numeri: { views: 1550 } },
  ], T + 5000);
  const ad2 = await missioni.analizzaEAdatta(db, ENV, { noModel: true }, 'monomythos', T + 6000);
  assert.equal(ad2.expVerdict.evaluated, true);
  assert.equal(ad2.expVerdict.passed, true);
  assert.ok(ad2.mission.playbook.regoleAttive.some(r => /25 secondi/i.test(r)));

  // Ora testiamo il ROLLBACK su un esperimento che peggiora le views (rispettando la finestra prevista).
  const exp2Id = ad2.newExperiment.id;
  const win2 = ad2.newExperiment.finestra;
  const badSamples = Array.from({ length: win2 }, (_, i) => ({
    id: `v-bad-${i}`, piattaforma: 'tiktok', esperimentoId: exp2Id, numeri: { views: 190 + i * 5 },
  }));
  missioni.recordMetrics(db, 'monomythos', badSamples, T + 7000);
  const ad3 = await missioni.analizzaEAdatta(db, ENV, { noModel: true }, 'monomythos', T + 8000);
  assert.equal(ad3.expVerdict.evaluated, true);
  assert.equal(ad3.expVerdict.passed, false);
  assert.equal(ad3.mission.playbook.scartate.length, 1);
});

test('REGISTA di montaggio.js riceve automaticamente il Playbook attivo di Monomythos', async () => {
  const db = makeDb();
  missioni.ensureMonomythos(db, T);
  const fetchFn = fakeFetch(() => JSON.stringify({
    titolo: 'Test', gancio: 'GANCIO TEST', clip: [{ src: 0, da: 0, a: 4 }],
    broll: [], musica: { file: 'nessuna', volume: 0.2 },
    sottotitoli: { stile: 'parola', posizione: 'basso' }, inquadratura: 'auto', descrizione: 'desc #monomythos',
  }));
  const out = await montaggio.agente(db, ENV, { fetchFn, now: () => T }, {
    ruolo: 'regista',
    brief: 'Monta il prossimo video Monomythos per TikTok',
    sorgenti: [{ src: 0, durata: 10 }],
  });
  assert.equal(out.ok, true);
  assert.equal(out.playbookApplicato, true);
  assert.equal(fetchFn.calls.length, 1);
  const sent = JSON.stringify(fetchFn.calls[0].body);
  assert.match(sent, /PLAYBOOK ATTIVO/);
});

test('API /api/missioni e inclusione in /api/export', async () => {
  const db = makeDb();
  const d = deps(fakeFetch(() => '{}'), { ms: T });
  const call = (method, path, body) => handleApi(db, ENV, d, new Request(`https://k.test${path}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  }));

  const created = await (await call('POST', '/api/missioni', { pilota: 'monomythos' })).json();
  assert.equal(created.ok, true);
  assert.equal(created.mission.id, 'monomythos');

  const met = await (await call('POST', '/api/missioni/monomythos/metriche', {
    samples: [{ id: 'a1', piattaforma: 'instagram', numeri: { views: 600, salvataggi: 40 } }],
  })).json();
  assert.equal(met.ok, true);
  assert.equal(met.added, 1);

  const rep = await (await call('GET', '/api/missioni/monomythos/report')).json();
  assert.equal(rep.ok, true);
  assert.match(rep.report.testo, /REPORT MISSIONE: Monomythos/);

  const exp = await (await call('GET', '/api/export')).json();
  assert.equal(Array.isArray(exp.missions), true);
  assert.equal(exp.missions.length, 1);
  assert.equal(exp.missions[0].id, 'monomythos');
});

test('syncFromCentroSocial importa metriche direttamente da hub-dati di Centro social (senza PC)', async () => {
  const db = makeDb();
  const fetchFn = async (url) => {
    const u = String(url);
    if (u.includes('statistiche.json')) {
      return new Response(JSON.stringify({
        aggiornato: '2026-11-29T18:00:00Z',
        piattaforme: {
          tiktok: {
            stato: 'ok',
            video: [
              { id: 'tt-1', titolo: 'Mito di Prometeo', data: '2026-11-28T18:00:00Z', durata: 22, visualizzazioni: 1850, like: 140, commenti: 12, condivisioni: 19, tempo_medio: 14.5 },
              { id: 'tt-2', titolo: 'Mito di Icaro', data: '2026-11-29T12:00:00Z', durata: 48, visualizzazioni: 410, like: 25, commenti: 2, tempo_medio: 8.2 },
            ],
          },
          instagram: {
            stato: 'ok',
            video: [
              { id: 'ig-1', titolo: 'Mito di Prometeo', data: '2026-11-28T18:05:00Z', durata: 22, visualizzazioni: 920, like: 88, salvataggi: 31 },
            ],
          },
        },
      }), { status: 200 });
    }
    if (u.includes('pubblicazioni.json')) return new Response(JSON.stringify([]), { status: 200 });
    return new Response(JSON.stringify({}), { status: 200 });
  };

  const out = await missioni.syncFromCentroSocial(db, { fetchFn, now: () => T }, T);
  assert.equal(out.ok, true);
  assert.equal(out.fonte, 'centro-social');
  assert.equal(out.added, 3);
  const m = missioni.get(db, 'monomythos');
  assert.equal(m.metriche.length, 3);
  assert.equal(m.metriche[0].numeri.views, 1850);
  assert.equal(m.metriche[0].numeri.watchTimeSec, 14.5);
  assert.equal(m.metriche[2].numeri.salvataggi, 31);
});

test('Accesso diretto Centro social: workflow allowlist + conferme, decisioni.json, playbook.json e analisi-ai', async () => {
  const calls = [];
  const fetchFn = async (url, opts = {}) => {
    const u = String(url);
    const method = opts.method || 'GET';
    calls.push({ method, url: u, body: opts.body ? JSON.parse(opts.body) : null });
    if (u.endsWith('/repos/AlexxCast/Monomytos')) return new Response(JSON.stringify({ default_branch: 'main' }), { status: 200 });
    if (u.includes('/dispatches')) return new Response(null, { status: 204 });
    if (u.includes('/contents/decisioni.json?ref=hub-dati') || u.includes('/contents/playbook.json?ref=hub-dati')) {
      return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 });
    }
    if (u.includes('/contents/decisioni.json') || u.includes('/contents/playbook.json')) {
      return new Response(JSON.stringify({ content: { sha: 'abc' } }), { status: 200 });
    }
    if (u.includes('/issues?labels=analisi-ai')) {
      return new Response(JSON.stringify([{ number: 7, title: 'Analisi AI', updated_at: '2026-11-29T18:00:00Z', body: 'Testo', comments: 0 }]), { status: 200 });
    }
    if (u.includes('/issues/7/comments')) return new Response(JSON.stringify({ id: 99 }), { status: 201 });
    return new Response(JSON.stringify({}), { status: 200 });
  };
  const envWithToken = { ...ENV, MONOMYTOS_TOKEN: 'ghp_test' };
  const d = { fetchFn, now: () => T };

  // Workflow non in allowlist bloccato.
  const badWf = await social.dispatchWorkflow(envWithToken, d, 'elimina-tutto.yml', {});
  assert.equal(badWf.ok, false);

  // promo-video.yml reale bloccato senza confirmed=true.
  const needConf = await social.dispatchWorkflow(envWithToken, d, 'promo-video.yml', { prova: 'false' });
  assert.equal(needConf.ok, false);
  assert.equal(needConf.needsConfirmation, true);

  // social-statistiche.yml (sola lettura) parte subito senza conferma.
  const statOk = await social.dispatchWorkflow(envWithToken, d, 'social-statistiche.yml', {});
  assert.equal(statOk.ok, true);

  // promo-video.yml con confirmed=true parte.
  const pubOk = await social.dispatchWorkflow(envWithToken, d, 'promo-video.yml', { prova: 'false' }, { confirmed: true });
  assert.equal(pubOk.ok, true);

  // decisioni.json: approvata richiede conferma, annullata passa subito.
  const decNeed = await social.decideInCentro(envWithToken, d, 'vid-1', { stato: 'approvata' });
  assert.equal(decNeed.needsConfirmation, true);
  const decOk = await social.decideInCentro(envWithToken, d, 'vid-1', { stato: 'annullata' });
  assert.equal(decOk.ok, true);

  // playbook.json scritto in hub-dati + commento su issue analisi-ai.
  const pbOut = await social.publishPlaybookToCentro(envWithToken, d, { versione: 3, regoleAttive: ['Durata < 25s'] });
  assert.equal(pbOut.ok, true);
  assert.equal(pbOut.versione, 3);
  const cmOut = await social.commentAnalisiAi(envWithToken, d, 'Nuovo Playbook v3 pronto.');
  assert.equal(cmOut.ok, true);
  assert.equal(cmOut.issueNumber, 7);
});

test('Auto-evoluzione 24/7: avvia workflow kestra-evolvi.yml e riceve callback con PR in inbox', async () => {
  const db = makeDb();
  let dispatched = null;
  const fetchFn = async (url, opts = {}) => {
    if (String(url).includes('/kestra-evolvi.yml/dispatches')) {
      dispatched = JSON.parse(opts.body);
      return new Response(null, { status: 204 });
    }
    return new Response(JSON.stringify({}), { status: 200 });
  };
  const envGh = { ...ENV, GITHUB_TOKEN: 'ghp_repo', GITHUB_REPO: 'AlexxCast/Jarvis-Cast' };
  const start = await evolvi.avvia(db, envGh, { fetchFn }, { richiesta: 'Sistema il margine della barra mobile', area: 'web' }, T);
  assert.equal(start.ok, true);
  assert.equal(dispatched.ref, 'main');
  assert.equal(dispatched.inputs.task_id, start.item.id);

  const cb = evolvi.riceviEsito(db, {
    task_id: start.item.id,
    ok: true,
    pr_url: 'https://github.com/AlexxCast/Jarvis-Cast/pull/999',
    riassunto: 'Ho sistemato il margine della barra mobile e aggiornato sw.js.',
  }, T + 60_000);
  assert.equal(cb.ok, true);
  assert.equal(cb.item.stato, 'pronto');
  assert.match(cb.item.prUrl, /pull\/999/);
  const inbox = db.all('SELECT kind, text FROM inbox ORDER BY id DESC LIMIT 1');
  assert.equal(inbox[0].kind, 'evolvi');
  assert.match(inbox[0].text, /pull\/999/);
});

test('dailyTick 24/7: gira 1 volta al giorno, sincronizza da Centro social e salta le chiamate successive dello stesso giorno', async () => {
  const db = makeDb();
  missioni.ensureMonomythos(db, T);
  let calls = 0;
  const fetchFn = async (url) => {
    calls++;
    const u = String(url);
    if (u.includes('statistiche.json')) {
      return new Response(JSON.stringify({
        piattaforme: {
          tiktok: { stato: 'ok', video: [{ id: 'd1', titolo: 'V1', visualizzazioni: 800, durata: 6 }] },
        },
      }), { status: 200 });
    }
    return new Response(JSON.stringify([]), { status: 200 });
  };
  const r1 = await missioni.dailyTick(db, ENV, { fetchFn, noModel: true }, T, 'Europe/Rome');
  assert.equal(r1.ok, true);
  assert.ok(calls > 0);
  const callsAfterFirst = calls;
  const r2 = await missioni.dailyTick(db, ENV, { fetchFn, noModel: true }, T + 30 * 60_000, 'Europe/Rome');
  assert.equal(r2.skipped, 'gia-fatto-oggi');
  assert.equal(calls, callsAfterFirst);
});
