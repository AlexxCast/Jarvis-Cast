// Ingresso del Worker: serve la web app, controlla il token e passa le API al Durable Object
// che custodisce database, memoria e allarmi (promemoria e compiti in background).

import { DurableObject } from 'cloudflare:workers';
import { wrapDurableSql, migrate, friendlyError, WRITE_LIMIT_RE, kvGet, kvSet, setWriteSource, restoreWriteStats, writeStats } from './db.js';
import { handleApi } from './api.js';
import { tokenFromHeader } from './auth.js';
import * as agenda from './agenda.js';
import * as jobs from './jobs.js';
import * as jarvisCore from './jarvis_core.js';
import { PROVIDERS } from './models.js';
import { forwardToBrain } from './forward.js';
import * as semantic from './semantic.js';
import * as coder from './coder.js';
import * as social from './social.js';
import * as routines from './routines.js';
import * as pensiero from './pensiero.js';
import * as spesa from './spesa.js';
import * as notiziario from './notiziario.js';
import * as claudePonte from './claude_ponte.js';
import { withLocalUrl } from './local_llm.js';

function sameToken(a, b) {
  const x = new TextEncoder().encode(String(a)), y = new TextEncoder().encode(String(b));
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

export class JarvisDO extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.db = wrapDurableSql(ctx.storage.sql);
    // Se l'aggiornamento dello schema fallisce, l'oggetto deve comunque rispondere spiegando il perché.
    try { migrate(this.db); this.bootError = null; } catch (e) { this.bootError = e; console.error('Migrazione fallita:', e?.stack || e); }
    // Quando è stato salvato l'ultimo conto: prima si perdeva a ogni riavvio dell'oggetto (che a riposo si spegne
    // tra un battito e l'altro), così il conto si riscriveva a ogni battito.
    try { const saved = kvGet(this.db, 'writeStats', null); restoreWriteStats(saved); this.statsSavedAt = Number(saved?.savedAt) || 0; } catch { /* niente conti salvati */ }
  }

  deps() {
    return {
      now: () => Date.now(),
      tz: this.env.TZ_NAME || 'Europe/Rome',
      fetchFn: (url, init) => fetch(url, init),
      defer: (p) => this.ctx.waitUntil(p),
      schedule: (at) => this.ctx.waitUntil(this.schedule(at)),
    };
  }

  async schedule(at) {
    const current = await this.ctx.storage.getAlarm();
    if (current == null || at < current) await this.ctx.storage.setAlarm(Math.max(at, Date.now() + 100));
  }

  async fetch(request) {
    // Il battito parte alla prima richiesta e poi si mantiene da solo nell'allarme.
    if (this.bootError) {
      try { migrate(this.db); this.bootError = null; } catch (e) {
        // Con il limite di scritture esaurito il database si legge ancora: l'app si apre in sola lettura.
        if (!WRITE_LIMIT_RE.test(String(e?.message || e))) {
          return Response.json({ error: `Errore all'avvio del database: ${friendlyError(e).slice(0, 240)}` }, { status: 500 });
        }
      }
    }
    // L'oggetto della prova non ha battito: niente compiti, social o pensieri che consumano crediti da soli.
    const isTest = request.headers.get('x-kestra-do') === 'autotest';
    if (!this.beat && !isTest) { this.beat = true; this.ctx.waitUntil(this.schedule(Date.now() + 15 * 60_000)); }
    try {
      return await handleApi(this.db, this.env, this.deps(), request);
    } catch (e) {
      // Errore fuori dal gestore (per esempio mentre si registra un altro errore): risposta leggibile, mai una 500 muta.
      console.error('Errore nel Durable Object:', e?.stack || e);
      return Response.json({ error: `Errore interno: ${friendlyError(e).slice(0, 240)}` }, { status: 500 });
    }
  }

  async alarm() {
    try { if (kvGet(this.db, 'autotestDb', false)) return; } catch { /* database illeggibile: si prosegue */ }
    setWriteSource('battito');
    const deps = this.deps();
    const env = withLocalUrl(this.db, this.env); // anche i compiti in background usano il server locale
    const pulse = jarvisCore.selfInterrogate(this.db, env, Date.now(), deps.tz);
    const nextDue = agenda.fireDue(this.db, Date.now(), deps.tz);
    // Richiesta passata all'app di Claude senza risposta da 10 minuti: la fa Kestra nel progetto.
    let claudeAt = null;
    try { claudeAt = claudePonte.checkPending(this.db, Date.now(), (j) => jobs.createJob(this.db, j, Date.now(), deps.tz)); } catch { /* riprova al prossimo battito */ }
    const delay = await jobs.advance(this.db, env, deps);
    // Modifiche al server in prova: si guarda l'esito dei test su GitHub ogni minuto finché non è chiaro.
    let codeWait = false;
    try { codeWait = await coder.checkTests(this.db, env, deps); } catch { /* riprova al prossimo battito */ }
    // Monomythos: post nuovi da pubblicare su TikTok e Instagram (ogni ora, ogni 15 minuti dopo la notifica di Centro social).
    try { await social.check(this.db, env, deps); } catch { /* riprova al prossimo battito */ }
    // Compiti ripetuti sul telefono ("ogni giorno alle 21 ..."): partono, si riprovano, l'esito arriva sempre.
    let routineAt = null;
    try { routineAt = routines.fire(this.db, Date.now(), deps.tz); } catch { /* riprova al prossimo battito */ }
    // Pensiero di fondo: Kestra si guarda attorno e si fa domande (regole + modello piccolo di Cloudflare, zero crediti).
    try { await pensiero.think(this.db, env, Date.now(), deps.tz); } catch (e) { console.error('pensiero:', e?.message || e); }
    // Supermercati vicino a casa (OpenStreetMap, ogni 14 giorni).
    try { await spesa.refreshShops(this.db, deps.fetchFn, Date.now()); } catch { /* riprova al prossimo battito */ }
    // Notizie, racconti e video brevi preparati ogni 30 minuti: l'app e la voce li danno subito, senza attese.
    try { await notiziario.prepara(this.db, env, deps); } catch (e) { console.error('notiziario:', e?.message || e); }
    // Impronte di significato dei ricordi che non ce l'hanno ancora (40 per battito, una scrittura ciascuno).
    try { await semantic.backfill(this.db, env, deps.fetchFn, 40); } catch { /* riprova al prossimo battito */ }
    // Battito: anche senza promemoria o compiti, Kestra si risveglia ogni 15 minuti per il motore di iniziativa.
    const candidates = [nextDue, pulse?.nextTimed, delay != null ? Date.now() + delay : null, codeWait ? Date.now() + 60_000 : null, claudeAt, routineAt, Date.now() + 15 * 60_000].filter(x => x != null);
    if (candidates.length) await this.ctx.storage.setAlarm(Math.max(Math.min(...candidates), Date.now() + 100));
    // I conti delle scritture si salvano al massimo ogni 15 minuti (2 righe), così sopravvivono ai riavvii.
    if (Date.now() - (this.statsSavedAt || 0) > 14 * 60_000) {
      this.statsSavedAt = Date.now();
      try { kvSet(this.db, 'writeStats', { ...writeStats, savedAt: this.statsSavedAt }); } catch { /* limite esaurito: pazienza */ }
    }
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    // Anteprime delle modifiche proposte da Jarvis: l'indirizzo contiene un codice casuale lungo.
    if (url.pathname.startsWith('/preview/')) return env.JARVIS.get(env.JARVIS.idFromName('main')).fetch(request);
    // Ritorno dal login di Google/Microsoft (senza token: lo protegge lo "state" monouso).
    if (url.pathname.startsWith('/oauth/')) return env.JARVIS.get(env.JARVIS.idFromName('main')).fetch(request);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);

    if (url.pathname === '/api/health') {
      return Response.json({ ok: true, tokenConfigured: !!env.JARVIS_TOKEN, providers: Object.values(PROVIDERS).filter(p => env[p.env]).length });
    }
    if (!env.JARVIS_TOKEN) return Response.json({ error: 'Server non configurato: imposta il segreto JARVIS_TOKEN.' }, { status: 503 });
    const given = tokenFromHeader(request.headers.get('authorization'));
    if (!given || !sameToken(given, env.JARVIS_TOKEN)) return Response.json({ error: 'Token non valido.' }, { status: 401 });

    // La prova completa gira in un Durable Object a parte, con un database suo (autotest.js).
    if (url.pathname.startsWith('/api/autotest')) {
      const r = new Request(request);
      r.headers.set('x-kestra-do', 'autotest');
      return env.JARVIS.get(env.JARVIS.idFromName('autotest')).fetch(r);
    }
    // Nessuno da fuori può fingersi l'oggetto della prova.
    if (request.headers.has('x-kestra-do')) {
      const r = new Request(request);
      r.headers.delete('x-kestra-do');
      return forwardToBrain(env, r);
    }
    return forwardToBrain(env, request);
  },
};
