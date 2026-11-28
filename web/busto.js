// Il busto di Kestra (Alessio, 28/11/2026): il SUO disegno del personaggio (vista frontale con mantello della
// scheda), mezzo busto, reso con le luci del video di riferimento. Niente modello inventato: ogni linea viene
// dalla mappa ricavata dal disegno (`kestra-busto-mappa.png`: per ogni punto chiaro/scuro, tratto a china e zona:
// pelle, capelli petrolio, capelli viola, maglia, mantello, armatura, bende, cuoio).
// - le zone diventano linee orizzontali al neon che si piegano col chiaroscuro del disegno (come le linee di livello
//   del video), con il volto che si accende d'ambra da dentro;
// - i tratti a china del disegno (occhi, sopracciglia, naso, labbra, colletto, spallaccio, pieghe del mantello)
//   diventano punti di luce: è questo che fa riconoscere il disegno;
// - i capelli sono particelle coi colori veri delle ciocche, che si muovono appena e ogni tanto si staccano.
// Sempre frontale: si muove solo poco (respiro, leggera inclinazione, parallasse se la trascini).
// Stesse funzioni della sfera (setState, setLevel, setTint, sync...), così l'app li scambia senza altro codice.

const MODES = {
  idle:      { glow: 0.8,  label: 'Pronta' },
  listening: { glow: 0.95, label: 'In ascolto' },
  thinking:  { glow: 1,    label: 'Sto pensando' },
  speaking:  { glow: 1,    label: 'Sto parlando' },
  off:       { glow: 0.45, label: 'Ascolto spento' },
};

// Zone della mappa (canale blu / 20).
const SKIN = 1, HAIR_T = 2, HAIR_P = 3, SHIRT = 4, CAPE = 5, ARMOR = 6, CLOTH = 7, OTHER = 8;
const ZONE_COLOR = {
  [SKIN]: [255, 160, 60], [SHIRT]: [50, 150, 255], [CAPE]: [190, 65, 255], [ARMOR]: [170, 200, 240],
  [CLOTH]: [235, 225, 205], [OTHER]: [60, 130, 230],
};
const ICE = [175, 225, 255];
const HAIR_COL = { [HAIR_T]: [40, 225, 200], [HAIR_P]: [180, 90, 255] };
// Punti del disegno (pixel del ritaglio 654x720 della scheda, ridotto della scala della mappa).
const MS = 0.55, MW = 359, MH = 396;
const pt = (x, y) => ({ x: x * MS, y: y * MS });
const FACE = pt(375, 212), MOUTH = pt(367, 272), NECK = pt(370, 312);
// Occhi (apertura misurata sul disegno, in pixel della mappa): l'iride si sposta lì dentro per guardarti.
const EYES = [{ x: 180.5, y: 107.2, rx: 8, ry: 3.6 }, { x: 229.5, y: 107.2, rx: 8.5, ry: 3.6 }];
const IRIS = 3.2;
// Labbra: Kestra ha il rossetto verde.
const LIPS = { x: 205.5, y: 154.5, rx: 17.5, ry: 6 };
const LIP_GREEN = [40, 235, 150];
// Taglio a sfera della base (in pixel della mappa): sotto la testa la figura finisce dentro questo cerchio.
const SPHERE = { x: 180, y: 214, r: 180, from: 118 };
const inLips = (x, y) => ((x - LIPS.x) / LIPS.rx) ** 2 + ((y - LIPS.y) / LIPS.ry) ** 2 < 1;
const inIris = (x, y) => EYES.some(e => ((x - e.x) / (e.rx - 1)) ** 2 + ((y - e.y) / (e.ry - 0.6)) ** 2 < 1);

const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const lerp = (a, b, t) => a + (b - a) * t;
const mixc = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const rgba = (c, a) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${clamp(a).toFixed(3)})`;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };

/** Numeri pseudo-casuali ripetibili. */
function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Legge la mappa del disegno e prepara linee, tratti e capelli (una volta sola). */
function buildFromMap(img) {
  const W = img.width, H = img.height;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const c = cv.getContext('2d', { willReadFrequently: true });
  c.drawImage(img, 0, 0);
  const d = c.getImageData(0, 0, W, H).data;
  const at = (x, y) => (y * W + x) * 4;
  const zone = (x, y) => (d[at(x, y) + 3] > 100 ? Math.round(d[at(x, y) + 2] / 20) : 0);
  const lum = (x, y) => d[at(x, y)] / 255;
  const inkv = (x, y) => d[at(x, y) + 1] / 255;
  const rand = rng(1128);

  // Linee: una ogni 2 righe della mappa, spezzate dove cambia zona. Ogni punto porta il chiaroscuro.
  const lines = [];
  for (let y = 1; y < H; y += 3) {
    let run = null;
    for (let x = 0; x < W; x += 2) {
      const z = zone(x, y);
      const ok = z && z !== HAIR_T && z !== HAIR_P;
      if (!ok || (run && run.z !== z)) { if (run && run.pts.length > 1) lines.push(run); run = null; }
      if (!ok) continue;
      if (!run) run = { z, y, pts: [] };
      run.pts.push([x, y, lum(x, y)]);
    }
    if (run && run.pts.length > 1) lines.push(run);
  }
  // Tratti a china: punti di luce (nei capelli prendono il colore della ciocca).
  const ink = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const v = inkv(x, y), z = zone(x, y);
    if (v > 0.5 && z) ink.push({ x, y, v, z, s: rand() });
  }
  // Capelli: particelle sui pixel delle ciocche.
  const hair = [];
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const z = zone(x, y);
    if ((z === HAIR_T || z === HAIR_P) && rand() < 0.3) hair.push({ x: x + (rand() - 0.5) * 2.5, y: y + (rand() - 0.5) * 2.5, z, l: lum(x, y), p: rand() * 6.28, edge: 0 });
  }
  // punte: le particelle sul bordo alto dei capelli possono staccarsi
  for (const h of hair) { const yy = Math.max(0, Math.round(h.y) - 3); if (!zone(clamp(Math.round(h.x), 0, W - 1), yy)) h.edge = 1; }
  return { W, H, lines, ink, hair, tips: hair.filter(h => h.edge) };
}

export function createBusto() {
  const canvas = document.createElement('canvas');
  const label = document.createElement('span');
  label.className = 'orb-label';
  const el = document.createElement('div');
  el.className = 'orb busto';
  el.setAttribute('role', 'img');
  el.append(canvas, label);
  const ctx = canvas.getContext('2d');
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  let map = null;
  let intro = 0;
  const img = new Image();
  img.onload = () => { map = buildFromMap(img); intro = reduced ? 1 : 0; };
  img.src = new URL('./kestra-busto-mappa.png', import.meta.url).href;

  let mode = 'idle', w = 0, hgt = 0, K = 1, ox = 0, oy = 0, raf = 0, last = 0, t = 0;
  let glow = MODES.idle.glow, listenAmt = 0, speakAmt = 0, thinkAmt = 0;
  let voice = 0, voiceTo = 0, voiceNext = 0, level = 0, levelAt = -1e9;
  let tint = [255, 150, 40], tintTo = tint, tintAmt = 0;
  let blink = 0, blinkNext = 3, greet = 0;
  let px = 0, pxTo = 0, py = 0, pyTo = 0, tilt = 0;   // parallasse e inclinazione (piccole)
  let fuzz = [];
  // sguardo: -1..1 (destra/sinistra di chi guarda, su/giù). Fonti: webcam del PC (look), puntatore, altrimenti
  // piccole occhiate a caso.
  let gx = 0, gy = 0, gxTo = 0, gyTo = 0, camAt = -1e9, ptrAt = -1e9, wanderNext = 0, ptrX = 0, ptrY = 0;
  let quality = 1, slowFrames = 0;
  const bloom = [[document.createElement('canvas'), 3, 0.45], [document.createElement('canvas'), 8, 0.75]];

  /** Da pixel della mappa a schermo (con parallasse per strato e inclinazione attorno al collo). */
  function tx(x, y, depth = 1) {
    const dx = x - NECK.x, dy = y - NECK.y, c = Math.cos(tilt), s = Math.sin(tilt);
    const rx = NECK.x + dx * c - dy * s, ry = NECK.y + dx * s + dy * c;
    return [ox + (rx + px * depth) * K, oy + (ry + py * depth) * K];
  }
  const reveal = (y) => (intro >= 1 ? 1 : smooth(0, 30, y - (MH + 10 - intro * (MH + 60))));
  const faceWeight = (x, y) => Math.exp(-((x - FACE.x) ** 2) / 2450 - ((y - FACE.y) ** 2) / 3200);
  const mouthDrop = (x, y) => {
    const md = Math.hypot((x - MOUTH.x) / 12, (y - MOUTH.y) / 7);
    return md < 1.6 && y > MOUTH.y ? speakAmt * voice * 4.4 * (1.6 - md) : 0;
  };

  function drawLines() {
    const lw = Math.max(0.5, K * 0.5);
    const step = quality < 0.6 ? 2 : 1;
    const face = mixc([255, 150, 40], tint, tintAmt * 0.6);
    let n = 0;
    for (const L of map.lines) {
      if ((n++ % step) && L.z !== SKIN) continue;
      const base = L.z === SKIN ? face : ZONE_COLOR[L.z] || ZONE_COLOR[OTHER];
      const r = reveal(L.y);
      if (r <= 0) continue;
      ctx.beginPath();
      let avg = 0, pen = false;
      const lip = [];
      for (let i = 0; i < L.pts.length; i++) {
        const [x, y, l] = L.pts[i];
        avg += l;
        const isLip = L.z === SKIN && inLips(x, y);
        // il chiaroscuro del disegno piega la linea (le parti chiare sporgono), come le linee di livello del video
        let yy = y - (l - 0.45) * 3.6;
        if (L.z === SKIN) {
          yy += Math.sin(x * 0.25 + t * 9 + y * 0.36) * 1.3 * speakAmt * (0.3 + voice) * faceWeight(x, y);
          yy += mouthDrop(x, y);
        }
        const [sx, sy] = tx(x, yy);
        if (isLip) { lip.push([sx, sy]); pen = false; continue; }
        if (pen) ctx.lineTo(sx, sy); else { ctx.moveTo(sx, sy); pen = true; }
      }
      avg /= L.pts.length;
      const a = (0.18 + 0.7 * avg) * glow * r * (L.z === SKIN ? 0.95 : L.z === CAPE ? 0.95 : 0.6);
      if (lip.length > 1) {
        const lp = new Path2D(); lp.moveTo(lip[0][0], lip[0][1]); for (const q of lip.slice(1)) lp.lineTo(q[0], q[1]);
        ctx.strokeStyle = rgba(LIP_GREEN, 0.3 * glow * r); ctx.lineWidth = lw * 3.4; ctx.stroke(lp);
        ctx.strokeStyle = rgba(mixc(LIP_GREEN, [255, 255, 255], 0.2), 0.95 * glow * r); ctx.lineWidth = lw * 1.2; ctx.stroke(lp);
      }
      ctx.strokeStyle = rgba(base, a * 0.2); ctx.lineWidth = lw * 3.2; ctx.stroke();
      ctx.strokeStyle = rgba(mixc(base, [255, 255, 255], L.z === SKIN ? 0.25 : 0.1), a); ctx.lineWidth = lw; ctx.stroke();
    }
  }

  function drawInk() {
    const s = Math.max(0.9, K * 0.75);
    const buckets = new Map();
    for (const p of map.ink) {
      if (quality < 0.6 && p.s > 0.6) continue;
      if (reveal(p.y) <= 0.3) continue;
      if (inIris(p.x, p.y)) continue;
      const col = p.z === HAIR_T || p.z === HAIR_P ? p.z : inLips(p.x, p.y) ? 'lips' : p.z === SKIN ? 'skin' : p.z === CAPE ? 'cape' : 'ice';
      let b = buckets.get(col); if (!b) buckets.set(col, (b = []));
      b.push(p);
    }
    const blinkSq = blink > 0 ? Math.sin(blink * Math.PI) : 0;
    for (const [col, pts] of buckets) {
      const c = col === 'ice' ? [110, 190, 255] : col === 'skin' ? [255, 200, 130] : col === 'lips' ? LIP_GREEN : col === 'cape' ? [205, 120, 255] : HAIR_COL[col];
      const hairy = col === HAIR_T || col === HAIR_P;
      ctx.fillStyle = rgba(c, 0.7 * glow);
      ctx.beginPath();
      for (const p of pts) {
        let y = p.y;
        // battito di ciglia: i tratti degli occhi si stringono verso il centro dell'occhio
        if (blinkSq) for (const e of EYES) if (Math.abs(p.x - e.x) < 14 && Math.abs(p.y - e.y) < 8) y = lerp(p.y, e.y + 1, blinkSq);
        if (col === 'skin' || col === 'lips') y += mouthDrop(p.x, p.y);
        const [sx, sy] = tx(p.x, y, hairy ? 1.3 : 1);
        ctx.rect(sx - s / 2, sy - s / 2, s, s);
      }
      ctx.fill();
    }
  }

  function drawHair(dt) {
    const s = Math.max(0.9, K * 0.7);
    for (const z of [HAIR_T, HAIR_P]) {
      ctx.fillStyle = rgba(mixc(HAIR_COL[z], [255, 255, 255], 0.15), 0.6 * glow);
      ctx.beginPath();
      let i = 0;
      for (const h of map.hair) {
        if (h.z !== z || (quality < 0.6 && (i++ % 2))) continue;
        if (reveal(h.y) <= 0.5) continue;
        const sway = Math.sin(t * 1.1 + h.p + h.x * 0.04) * (0.35 + thinkAmt * 0.8) * (1 + h.edge * 1.5);
        const [sx, sy] = tx(h.x + sway, h.y + Math.cos(t * 0.9 + h.p) * 0.2, 1.3);
        const ss = s * (0.9 + 0.6 * h.l);
        ctx.rect(sx - ss / 2, sy - ss / 2, ss, ss);
      }
      ctx.fill();
    }
    // ogni tanto una particella si stacca dalle punte e sale (la polvere luminosa del video)
    if (!reduced && intro >= 1 && fuzz.length < 160 && map.tips.length && Math.random() < dt * (14 + thinkAmt * 20)) {
      const h = map.tips[(Math.random() * map.tips.length) | 0];
      fuzz.push({ x: h.x, y: h.y, vx: (Math.random() - 0.5) * 6, vy: -5 - Math.random() * 9, life: 1, z: h.z });
    }
    fuzz = fuzz.filter(f => (f.life -= dt * 0.45) > 0);
    for (const f of fuzz) {
      f.x += f.vx * dt; f.y += f.vy * dt; f.vx += Math.sin(t * 2 + f.y * 0.2) * 2 * dt;
      if (thinkAmt > 0.05) { const dx = f.x - FACE.x, dy = f.y - FACE.y; f.x -= dy * thinkAmt * dt * 0.9; f.y += dx * thinkAmt * dt * 0.9; }
      const [sx, sy] = tx(f.x, f.y, 1.4);
      ctx.fillStyle = rgba(HAIR_COL[f.z], f.life * 0.8 * glow);
      ctx.fillRect(sx - s / 2, sy - s / 2, s, s);
    }
  }

  function drawGlow() {
    // il volto che brucia d'ambra da dentro + un filo di luce negli occhi + la bocca accesa quando parla
    const core = mixc([255, 150, 40], tint, tintAmt * 0.7);
    const [fx, fy] = tx(FACE.x, FACE.y + 6);
    const R = 47 * K;
    const ga = (0.3 + 0.15 * speakAmt * voice + 0.06 * Math.sin(t * 1.3)) * glow * intro;
    const g = ctx.createRadialGradient(fx, fy, 0, fx, fy, R);
    g.addColorStop(0, rgba(mixc(core, [255, 230, 180], 0.3), ga));
    g.addColorStop(0.5, rgba(core, ga * 0.5));
    g.addColorStop(1, rgba(core, 0));
    ctx.fillStyle = g; ctx.fillRect(fx - R, fy - R, R * 2, R * 2);
    drawEyes();
    if (speakAmt > 0.02) {
      const [mx, my] = tx(MOUTH.x, MOUTH.y + 1.5 * voice);
      const mr = (6 + 6 * voice) * K;
      const mg = ctx.createRadialGradient(mx, my, 0, mx, my, mr);
      mg.addColorStop(0, rgba([255, 220, 160], 0.55 * speakAmt * voice));
      mg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = mg; ctx.fillRect(mx - mr, my - mr, mr * 2, mr * 2);
    }
  }

  /** Iridi che si spostano dentro l'apertura degli occhi del disegno per guardarti. */
  function drawEyes() {
    const open = 1 - (blink > 0 ? Math.sin(blink * Math.PI) : 0);
    if (open < 0.15 || intro < 1) return;
    for (const e of EYES) {
      const ix = e.x + gx * (e.rx - IRIS - 0.3), iy = e.y + gy * Math.max(0.3, e.ry - IRIS * 0.75) * 0.9 + 0.3;
      const [cx, cy] = tx(e.x, e.y);
      const [sx, sy] = tx(ix, iy);
      ctx.save();
      ctx.beginPath(); ctx.ellipse(cx, cy, e.rx * K, e.ry * K * open, tilt, 0, Math.PI * 2); ctx.clip();
      const R = IRIS * K;
      const g = ctx.createRadialGradient(sx, sy, R * 0.35, sx, sy, R * 1.15);
      g.addColorStop(0, 'rgba(0,0,0,0)');                       // pupilla: buio
      g.addColorStop(0.45, rgba([120, 210, 255], 0.55 * glow));  // iride grigio-azzurra come nel disegno
      g.addColorStop(0.85, rgba([200, 240, 255], 0.7 * glow));   // bordo dell'iride
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g; ctx.fillRect(sx - R * 1.2, sy - R * 1.2, R * 2.4, R * 2.4);
      ctx.fillStyle = rgba([255, 255, 255], 0.9 * glow);         // riflesso
      ctx.fillRect(sx - R * 0.45, sy - R * 0.5, Math.max(1, K * 0.9), Math.max(1, K * 0.9));
      ctx.restore();
    }
  }

  /** Taglio a sfera: sotto la testa il busto finisce dentro un cerchio, con un filo di luce sul bordo; sopra
   *  (testa e capelli) non si taglia niente. */
  function sphereCut() {
    const [cx, cy] = tx(SPHERE.x, SPHERE.y, 0), R = SPHERE.r * K, top = tx(0, SPHERE.from, 0)[1];
    ctx.globalCompositeOperation = 'destination-out';
    const g = ctx.createRadialGradient(cx, cy, R - 14 * K, cx, cy, R);
    g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,1)');
    ctx.fillStyle = g;
    ctx.save(); ctx.beginPath(); ctx.rect(0, top, w, hgt - top); ctx.clip();
    ctx.fillRect(0, top, w, hgt - top);
    ctx.restore();
    ctx.globalCompositeOperation = 'lighter';
    // bordo della sfera: arco basso che si accende verso il fondo
    const c = mixc([120, 90, 255], tint, tintAmt * 0.4);
    const a0 = Math.asin(clamp((top - cy) / R, -1, 1));
    ctx.beginPath(); ctx.arc(cx, cy, R - 2 * K, Math.max(0, a0), Math.PI - Math.max(0, a0));
    ctx.strokeStyle = rgba(c, 0.18 * glow); ctx.lineWidth = Math.max(1, K * 3); ctx.stroke();
    ctx.strokeStyle = rgba(mixc(c, [255, 255, 255], 0.3), 0.45 * glow); ctx.lineWidth = Math.max(0.6, K * 0.6); ctx.stroke();
  }

  function drawIntro() {
    if (intro >= 1) return;
    // le particelle arrivano a spirale dal basso e compongono il disegno
    const s = Math.max(1, K * 0.8);
    ctx.fillStyle = rgba(ICE, (1 - intro) * 0.9);
    ctx.beginPath();
    for (let i = 0; i < map.ink.length; i += 7) {
      const p = map.ink[i];
      const k = clamp(intro * 1.4 - p.s * 0.4);
      const a = p.s * 40 + t * 2, rad = (1 - k) * 124;
      const [sx, sy] = tx(lerp(MW / 2 + Math.cos(a) * rad, p.x, k), lerp(MH + 20 + Math.sin(a) * rad * 0.3, p.y, k));
      ctx.rect(sx - s / 2, sy - s / 2, s, s);
    }
    ctx.fill();
  }

  function frame(now) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - last) / 1000 || 0.016);
    last = now; t += dt;
    if (!w) { resize(); if (!w) return; }
    if (!map) return;
    const f0 = performance.now();
    glow = lerp(glow, MODES[mode].glow, dt * 3);
    listenAmt = lerp(listenAmt, mode === 'listening' ? 1 : 0, dt * 4);
    speakAmt = lerp(speakAmt, mode === 'speaking' ? 1 : 0, dt * 5);
    thinkAmt = lerp(thinkAmt, mode === 'thinking' ? 1 : 0, dt * 3);
    intro = Math.min(1, intro + dt / 2.6);
    tint = mixc(tint, tintTo, dt * 1.5);
    if (now - levelAt < 400) voiceTo = level;
    else if (mode === 'speaking' && now > voiceNext) { voiceTo = Math.random() < 0.18 ? 0.05 : 0.35 + Math.random() * 0.65; voiceNext = now + 70 + Math.random() * 120; }
    else if (mode !== 'speaking') voiceTo = 0;
    voice = lerp(voice, voiceTo, dt * 18);
    if (!reduced) {
      blinkNext -= dt;
      if (blinkNext <= 0 && blink <= 0) { blink = 1; blinkNext = 2.5 + Math.random() * 4; }
      if (blink > 0) blink = Math.max(0, blink - dt * 6);
      greet = Math.max(0, greet - dt);
      // solo piccoli movimenti: respiro, una lieve inclinazione in ascolto, un cenno quando saluta
      tilt = lerp(tilt, listenAmt * -0.03 + Math.sin(t * 0.5) * 0.006 + Math.sin(greet * 9) * 0.02 * greet, dt * 3);
      px = lerp(px, pxTo + Math.sin(t * 0.37) * 0.8, dt * 3);
      py = lerp(py, pyTo + Math.sin(t * 1.5) * 0.5, dt * 3);
      // sguardo: la webcam del PC vince, poi il puntatore, altrimenti ogni tanto un'occhiata
      if (now - camAt > 4000 && now - ptrAt < 3000 && w) {
        const [fx, fy] = tx(FACE.x, FACE.y);
        gxTo = clamp((ptrX - fx) / (w * 0.45), -1, 1); gyTo = clamp((ptrY - fy) / (hgt * 0.45), -1, 1);
      } else if (now - camAt > 4000 && now > wanderNext) {
        wanderNext = now + 1800 + Math.random() * 3500;
        gxTo = Math.random() < 0.5 ? 0 : (Math.random() - 0.5) * 1.2; gyTo = (Math.random() - 0.5) * 0.4;
      }
      gx = lerp(gx, gxTo, dt * 7); gy = lerp(gy, gyTo, dt * 7);
    }

    ctx.clearRect(0, 0, w, hgt);
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineJoin = 'round';
    drawGlow();
    drawLines();
    drawInk();
    drawHair(dt);
    drawIntro();
    sphereCut();
    // bagliore al neon (bloom economico: la scena rimpicciolita e riallargata sopra se stessa)
    if (quality > 0.45) {
      ctx.globalCompositeOperation = 'lighter';
      for (const [cv, k, a] of bloom) {
        const bw = Math.max(1, Math.round(canvas.width / k)), bh = Math.max(1, Math.round(canvas.height / k));
        if (cv.width !== bw || cv.height !== bh) { cv.width = bw; cv.height = bh; }
        const bc = cv.getContext('2d');
        bc.clearRect(0, 0, bw, bh); bc.drawImage(canvas, 0, 0, bw, bh);
        ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = a * glow;
        ctx.drawImage(cv, 0, 0, canvas.width, canvas.height); ctx.restore();
      }
    }
    ctx.globalCompositeOperation = 'source-over';
    // qualità adattiva: se il telefono fatica, meno linee e niente bagliore
    const cost = performance.now() - f0;
    if (window.KESTRA_BUSTO_Q) quality = window.KESTRA_BUSTO_Q;
    else if (cost > 14) { if (++slowFrames > 20 && quality > 0.3) { quality -= 0.25; slowFrames = 0; } } else slowFrames = Math.max(0, slowFrames - 1);
  }

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, window.KESTRA_CALM ? 1 : 1.75);
    const r = canvas.getBoundingClientRect();
    if (!r.width || !r.height) return;
    w = r.width; hgt = r.height;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(hgt * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    K = Math.min(hgt * 0.96 / MH, w / MW);
    ox = w / 2 - (MW / 2) * K; oy = hgt / 2 - (MH / 2) * K + 4;
  }
  function start() { if (!raf && window.KESTRA_VISIBLE !== false) { last = performance.now(); raf = requestAnimationFrame(frame); } }
  function stop() { cancelAnimationFrame(raf); raf = 0; }
  new ResizeObserver(() => resize()).observe(canvas);
  document.addEventListener('visibilitychange', () => (document.hidden ? stop() : el.isConnected && start()));
  window.addEventListener('kestra-visible', (e) => (e.detail === false ? stop() : (!document.hidden && el.isConnected && start())));

  window.addEventListener('pointermove', (e) => { const r = canvas.getBoundingClientRect(); ptrX = e.clientX - r.left; ptrY = e.clientY - r.top; ptrAt = performance.now(); }, { passive: true });
  // tocco = ti saluta (cenno); trascinare = si sposta appena (parallasse), poi torna al centro
  let dragOn = false, sx0 = 0, sy0 = 0, moved = 0;
  canvas.addEventListener('pointerdown', (e) => { dragOn = true; sx0 = e.clientX; sy0 = e.clientY; moved = 0; });
  window.addEventListener('pointermove', (e) => {
    if (!dragOn) return;
    const dx = e.clientX - sx0, dy = e.clientY - sy0; moved = Math.max(moved, Math.hypot(dx, dy));
    pxTo = clamp(dx / 25, -5, 5); pyTo = clamp(dy / 40, -3, 3);
  });
  window.addEventListener('pointerup', () => {
    if (!dragOn) return;
    dragOn = false; pxTo = 0; pyTo = 0;
    if (moved < 8) greet = 1;
  });

  function setLabel() { label.textContent = MODES[mode].label; el.setAttribute('aria-label', 'Kestra: ' + MODES[mode].label.toLowerCase()); }
  function setState(next) {
    if (!MODES[next]) next = 'idle';
    if (next !== mode && next === 'listening') greet = Math.max(greet, 0.6);
    mode = next; el.dataset.state = next; setLabel();
  }
  setState('idle');

  return {
    el, setState,
    setLevel(v) { level = clamp(Number(v) || 0); levelAt = performance.now(); },
    /** Umore: colora il bagliore del volto e gli anelli. */
    setTint(rgb, amount) { if (Array.isArray(rgb) && rgb.length === 3) tintTo = rgb.map(Number); tintAmt = clamp(Number(amount) || 0); },
    setGraph() {},
    highlight() {},
    /** Dove sei rispetto alla webcam (0..1, già specchiato: 0 = alla sua sinistra per chi guarda lo schermo). */
    look(x, y) { if (!Number.isFinite(+x) || !Number.isFinite(+y)) return; camAt = performance.now(); gxTo = clamp((+x - 0.5) * 2.4, -1, 1); gyTo = clamp((+y - 0.45) * 2, -1, 1); },
    focus() {},
    get focused() { return null; },
    onPick() {},
    replay() { intro = 0; },
    get state() { return { mode, quality, intro, ready: !!map }; },
    sync() { if (el.isConnected && !document.hidden) { resize(); start(); } else stop(); },
  };
}
