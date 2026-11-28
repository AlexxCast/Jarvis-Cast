// Anteprima del livello grafico (27/11): costruisce le schede con i dati VERI di Wikipedia/Wikidata/Commons
// e le fotografa come le vede Alessio (telefono e finestrella dell'HUD del PC).
//   node scripts/anteprima_grafica.mjs dati <cartella>   → <cartella>/*.json (serve internet)
//   node scripts/anteprima_grafica.mjs foto <cartella>   → <cartella>/*.png  (serve playwright)
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, extname, resolve } from 'node:path';
import * as grafica from '../server/src/grafica.js';
import { cleanVisual } from '../server/src/brain.js';

const [mode = 'dati', dir = 'anteprima-grafica'] = process.argv.slice(2);
mkdirSync(dir, { recursive: true });

// Le stesse frasi della chat del 27/11 e qualche argomento diverso, per vedere che il livello è generale.
const ASK = [
  ['1-thundermans', 'cercami personaggi di thunderman'],
  ['2-napoleone', 'chi è Napoleone'],
  ['3-maneskin', 'dimmi i membri dei Måneskin'],
  ['4-klagenfurt', 'foto di Klagenfurt'],
  ['5-buco-nero', "cos'è un buco nero"],
];

const PAGE = `<!doctype html><meta charset="utf-8"><style>
body{margin:0;background:radial-gradient(circle at 15% 0,rgba(168,85,247,.30),transparent 55%),radial-gradient(circle at 90% 100%,rgba(74,222,128,.14),transparent 50%),#0a0716;color:#EEEAFB;font-family:Inter,"Segoe UI",system-ui,sans-serif}
#box{padding:14px;display:flex;flex-direction:column;gap:10px}
.ask{align-self:flex-end;background:linear-gradient(135deg,rgba(168,85,247,.55),rgba(109,40,217,.55));border:1px solid rgba(233,213,255,.45);border-radius:18px 18px 4px 18px;padding:8px 14px;font-size:.9rem;max-width:85%}
.tag{font:11px Consolas,monospace;color:#8fb08f;text-transform:uppercase;letter-spacing:.08em}
.visual.v-page{max-height:none!important}
</style><div id="box"></div><script type="module">
import { renderVisual, VISUAL_CSS } from '/visual.js';
const st = document.createElement('style'); st.textContent = VISUAL_CSS; document.head.append(st);
window.mostra = (ask, v, tag) => {
  const box = document.getElementById('box');
  box.innerHTML = '';
  const t = document.createElement('div'); t.className = 'tag'; t.textContent = tag === 'pc' ? 'HUD del PC' : 'Telefono · Kestra'; box.append(t);
  const a = document.createElement('div'); a.className = 'ask'; a.textContent = ask; box.append(a);
  box.append(renderVisual(v) || 'grafica non valida');
};
</script>`;

if (mode === 'dati') {
  // Si vede nel log del workflow quale richiesta a Wikimedia non risponde (limiti, errori).
  const logged = async (url, init) => {
    const r = await fetch(url, init).catch(e => { console.log('  errore rete', String(url).slice(0, 90), e.message); throw e; });
    if (!r.ok) console.log('  HTTP', r.status, String(url).slice(0, 110));
    return r;
  };
  for (const [name, q] of ASK) {
    const intent = grafica.visualIntent(q);
    const t0 = Date.now();
    const v = intent?.type === 'entity' ? cleanVisual(await grafica.entityPage(logged, intent) || {}) : null;
    await new Promise(r => setTimeout(r, 12000)); // come un Capo vero: una domanda ogni tanto, non cinque al secondo
    console.log(`${name}: "${q}" → ${v ? `${v.kind} "${v.title}" (${(v.sections || []).map(s => `${s.title} ${s.items.length}`).join(', ') || (v.items || []).length + ' foto'})` : 'niente'} in ${Date.now() - t0} ms`);
    if (v) writeFileSync(join(dir, name + '.json'), JSON.stringify({ ask: q, visual: v }, null, 1));
  }
  // Grafico dei dati personali: il diario vero sta nel database di Kestra, qui un mese d'esempio (si vede la forma).
  const today = new Date().toISOString().slice(0, 10);
  const d = { profile: { birthDate: '2000-01-01', sex: 'M', heightCm: 180, weightKg: 85, targetWeightKg: 78, goal: 'dimagrire', weeklyChangeKg: 0.5, activityLevel: 'moderato' }, meals: [], activities: [], weights: [], steps: {} };
  const add = (n) => new Date(Date.parse(today) - n * 864e5).toISOString().slice(0, 10);
  for (let i = 0; i < 30; i++) d.meals.push({ id: 'm' + i, date: add(i), meal: 'pranzo', items: [{ name: 'pasto', grams: 100, kcal: 1700 + ((i * 137) % 700), protein: 110, carbs: 180, fat: 60 }] });
  const month = cleanVisual(grafica.dataVisual(d, grafica.visualIntent('come sono andato questo mese con le calorie'), today));
  writeFileSync(join(dir, '6-mese-calorie.json'), JSON.stringify({ ask: 'come sono andato questo mese con le calorie (dati d\'esempio)', visual: month }, null, 1));
  // Schema disegnato come lo manda il modello per "il robottino che problemi ha".
  const robot = cleanVisual({ kind: 'diagram', title: 'Robottino · diagnosi', shape: 'robot', parts: [
    { id: 'cam', label: 'Camera', x: 50, y: 18, status: 'ok', note: 'immagine ricevuta' },
    { id: 'esp', label: 'ESP32-S3', x: 50, y: 50, status: 'warn', note: 'si riavvia quando i motori partono: alimentazione al limite' },
    { id: 'bat', label: 'Batteria', x: 50, y: 66, status: 'bad', note: 'scende sotto 3,3 V sotto carico' },
    { id: 'bs', label: 'Braccio SX', x: 18, y: 55, status: 'ok' }, { id: 'bd', label: 'Braccio DX', x: 82, y: 55, status: 'ok' },
    { id: 'ms', label: 'Motore SX', x: 33, y: 90, status: 'bad', note: 'assorbe troppo allo spunto' }, { id: 'md', label: 'Motore DX', x: 67, y: 90, status: 'ok' }],
  links: [['cam', 'esp'], ['esp', 'bat'], ['esp', 'bs'], ['esp', 'bd'], ['bat', 'ms'], ['bat', 'md']] });
  writeFileSync(join(dir, '7-robottino.json'), JSON.stringify({ ask: 'il robottino che problemi ha (schema del modello, esempio)', visual: robot }, null, 1));
} else {
  const { chromium } = await import('playwright');
  const root = resolve('web');
  const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png' };
  const srv = createServer((req, res) => {
    const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p === '/anteprima.html') { res.setHeader('content-type', 'text/html'); return res.end(PAGE); }
    try { res.setHeader('content-type', TYPES[extname(p)] || 'application/octet-stream'); res.end(readFileSync(join(root, p))); } catch { res.statusCode = 404; res.end(); }
  }).listen(0);
  const port = srv.address().port;
  const browser = await chromium.launch();
  for (const f of readdirSync(dir).filter(x => x.endsWith('.json')).sort()) {
    const { ask, visual } = JSON.parse(readFileSync(join(dir, f), 'utf8'));
    for (const [tag, width] of [['telefono', 412], ['pc', 520]]) {
      const page = await browser.newPage({ viewport: { width, height: 900 }, deviceScaleFactor: 2 });
      await page.goto(`http://127.0.0.1:${port}/anteprima.html`);
      await page.evaluate(([a, v, t]) => window.mostra(a, v, t), [ask, visual, tag]);
      await page.waitForTimeout(2500);
      await page.evaluate(() => Promise.all([...document.images].map(i => i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r; setTimeout(r, 6000); }))));
      await page.waitForTimeout(600);
      await page.locator('#box').screenshot({ path: join(dir, f.replace('.json', `-${tag}.png`)) });
      await page.close();
    }
    console.log('foto', f);
  }
  await browser.close();
  srv.close();
}

