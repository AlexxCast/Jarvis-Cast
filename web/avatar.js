// Kestra come ologramma a 360°: le viste del disegno di Alessio (davanti, dietro, posa col pugnale) diventano decine di
// migliaia di punti di luce verdi e viola. Davanti e dietro formano un corpo chiuso: lo spessore viene dalla sagoma
// (più spesso al centro, sottile sui bordi), il guscio davanti ha i colori della vista frontale e quello dietro i colori
// della vista da dietro. Così la figura gira tutta intorno. Toccandola, le particelle si staccano e si ricompongono
// nella posa col pugnale (e viceversa). Niente modello 3D.
// Stessa interfaccia della sfera per gli stati (setState, setLevel, setTint, sync), così app.js le scambia.

const SRC = { front: '/kestra-ologramma.png', back: '/kestra-retro.png', act: '/kestra-azione.png' };
const MODES = {
  idle:      { glow: 0.8,  spin: 0.16, flick: 0.05, label: 'Pronto' },
  listening: { glow: 1,    spin: 0,    flick: 0.04, label: 'In ascolto' },
  thinking:  { glow: 1.05, spin: 0.5,  flick: 0.1,  label: 'Sto pensando' },
  speaking:  { glow: 1.1,  spin: 0,    flick: 0.06, label: 'Sto parlando' },
  off:       { glow: 0.4,  spin: 0.05, flick: 0.12, label: 'Ascolto spento' },
};
// Un'unità = 280 px delle immagini (metà altezza della figura in piedi). I piedi stanno a y = 1.
const UNIT = 280;
// Bocca nelle immagini (pixel): da lì parte la luce quando parla.
const MOUTH = { front: [119, 66], act: [138, 52] };
const GREEN = [57, 255, 120], TEAL = [60, 255, 200], VIOLET = [168, 85, 247], PALE = [200, 255, 225];
const POSE_MS = 1700;          // durata del cambio di posa
const POSE_BACK_S = 25;        // dopo quanto torna in piedi da sola

function pixels(img) {
  const W = img.naturalWidth, H = img.naturalHeight;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0);
  return { W, H, px: g.getImageData(0, 0, W, H).data };
}

/** Distanza dal bordo della sagoma (chamfer a due passate): dà lo spessore del corpo. */
function distance(inside, W, H) {
  const d = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) d[i] = inside(i) ? 1e6 : 0;
  const pass = (y0, y1, dy, x0, x1, dx) => {
    for (let y = y0; y !== y1; y += dy) for (let x = x0; x !== x1; x += dx) {
      const i = y * W + x; if (!d[i]) continue;
      let v = d[i];
      const xp = x - dx, yp = y - dy;
      if (xp >= 0 && xp < W) v = Math.min(v, d[i - dx] + 1);
      if (yp >= 0 && yp < H) {
        v = Math.min(v, d[i - dy * W] + 1);
        if (xp >= 0 && xp < W) v = Math.min(v, d[i - dy * W - dx] + 1.414);
        const xn = x + dx; if (xn >= 0 && xn < W) v = Math.min(v, d[i - dy * W + dx] + 1.414);
      }
      d[i] = v;
    }
  };
  pass(0, H, 1, 0, W, 1);
  pass(H - 1, -1, -1, W - 1, -1, -1);
  let max = 1; for (let i = 0; i < W * H; i++) if (d[i] > max) max = d[i];
  return { d, max };
}

/** Colore dell'ologramma da un pixel del disegno: viola resta viola, verde acqua → verde Kestra, pelle → luce chiara. */
function holo(px, o) {
  const r = px[o] / 255, g = px[o + 1] / 255, b = px[o + 2] / 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), lum = 0.3 * r + 0.55 * g + 0.15 * b;
  const sat = mx ? (mx - mn) / mx : 0;
  let hue = 0;
  if (mx !== mn) hue = mx === r ? ((g - b) / (mx - mn)) % 6 : mx === g ? (b - r) / (mx - mn) + 2 : (r - g) / (mx - mn) + 4;
  hue = (hue * 60 + 360) % 360;
  const col = sat > 0.18 && (hue > 255 || hue < 15) ? VIOLET : sat > 0.15 && hue > 140 && hue < 215 ? TEAL : lum > 0.55 ? PALE : GREEN;
  return { col, lum };
}

/** Il disegno ricolorato nei colori dell'ologramma (strato tenue sotto i punti, così viso e dettagli si leggono). */
function texture({ W, H, px }) {
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d'); const im = g.createImageData(W, H);
  for (let i = 0; i < W * H; i++) {
    const o = i * 4; if (px[o + 3] < 20) continue;
    const { col, lum } = holo(px, o); const k = Math.min(1, 0.15 + lum * 1.25);
    im.data[o] = col[0] * k; im.data[o + 1] = col[1] * k; im.data[o + 2] = col[2] * k; im.data[o + 3] = px[o + 3];
  }
  g.putImageData(im, 0, 0);
  return c;
}

/**
 * Punti di una posa: guscio davanti e guscio dietro sulla stessa sagoma.
 * frontImg dà i colori davanti, backImg (già specchiata) quelli dietro; senza backImg il dietro è il davanti più scuro.
 */
function shells(frontImg, backImg, cxPx, mouthPx, step) {
  const { W, H, px } = frontImg, bp = backImg?.px;
  const a = (p, i) => p && p[i * 4 + 3] > 120;
  const { d, max } = distance(i => a(px, i) || a(bp, i), W, H);
  const front = [], back = [];
  const mx = (mouthPx[0] - cxPx) / UNIT, my = (mouthPx[1] - H) / UNIT + 1;
  for (let fy = 0; fy < H; fy += step) for (let fx = 0; fx < W; fx += step) {
    const x = Math.min(W - 1, Math.round(fx + (Math.random() - 0.5) * step)), y = Math.min(H - 1, Math.round(fy + (Math.random() - 0.5) * step));
    const i = y * W + x; if (!d[i]) continue;
    const edge = Math.max(0, 1 - d[i] / 3.5);
    const T = 0.005 + Math.sqrt(d[i] / max) * 0.19;
    const X = (x - cxPx) / UNIT, Y = (y - H) / UNIT + 1;
    const mouth = Math.hypot(X - mx, Y - my);
    for (const side of [1, -1]) {
      // Da che vista prendere il colore: la propria se c'è, altrimenti l'altra (più scura).
      const own = side > 0 ? (a(px, i) ? px : null) : (bp ? (a(bp, i) ? bp : null) : null);
      const src = own || (a(px, i) ? px : bp);
      const dim = own ? 1 : side > 0 ? 0.5 : bp ? 0.5 : 0.45;
      const { col, lum } = holo(src, i * 4);
      if (lum < 0.13 && edge < 0.5 && Math.random() < 0.6) continue; // le linee d'inchiostro restano vuote
      const p = { x: X, y: Y, z: side * T + (lum - 0.4) * 0.02 * side, col, bright: (0.1 + Math.pow(lum, 1.3) * 1.3 + edge * 0.6) * dim, edge, mouth: side > 0 ? mouth : 9 };
      (side > 0 ? front : back).push(p);
    }
  }
  return { front, back };
}

/** Accoppia i punti di due pose (testa con testa, piedi con piedi) così il cambio di posa resta leggibile. */
function pair(a, b) {
  const key = (p) => Math.round(p.y * 40) * 1000 + p.x;
  a.sort((p, q) => key(p) - key(q)); b.sort((p, q) => key(p) - key(q));
  return a.map((p, i) => [p, b[Math.min(b.length - 1, Math.floor(i * b.length / a.length))]]);
}

function buildCloud(imgs) {
  const F = pixels(imgs.front), B = pixels(imgs.back), A = pixels(imgs.act);
  const stand = shells(F, B, F.W / 2, MOUTH.front, 1.55);
  const act = shells(A, null, 114, MOUTH.act, 1.4);
  const pairs = [...pair(stand.front, act.front), ...pair(stand.back, act.back)];
  const n = pairs.length;
  const f32 = () => new Float32Array(n);
  const c = { n, ax: f32(), ay: f32(), az: f32(), bx: f32(), by: f32(), bz: f32(), ar: f32(), ag: f32(), ab: f32(), br: f32(), bg: f32(), bb: f32(),
    abr: f32(), bbr: f32(), edge: f32(), am: f32(), bm: f32(), lane: f32(), seed: f32(), sx: f32(), sy: f32(), sz: f32() };
  pairs.forEach(([p, q], i) => {
    c.ax[i] = p.x; c.ay[i] = p.y; c.az[i] = p.z; c.bx[i] = q.x; c.by[i] = q.y; c.bz[i] = q.z;
    c.ar[i] = p.col[0]; c.ag[i] = p.col[1]; c.ab[i] = p.col[2]; c.br[i] = q.col[0]; c.bg[i] = q.col[1]; c.bb[i] = q.col[2];
    c.abr[i] = p.bright; c.bbr[i] = q.bright; c.edge[i] = (p.edge + q.edge) / 2; c.am[i] = p.mouth; c.bm[i] = q.mouth;
    c.lane[i] = Math.floor((p.x + 1) * 26) * 0.6180339 % 1;
    c.seed[i] = Math.random();
    // Direzione in cui la particella vola via durante il cambio di posa.
    const th = Math.random() * 6.283, ph = Math.random() * 3.14;
    c.sx[i] = Math.cos(th) * Math.sin(ph); c.sy[i] = Math.cos(ph) * 0.6 - 0.25; c.sz[i] = Math.sin(th) * Math.sin(ph);
  });
  c.tex = { front: texture(F), back: texture(B), act: texture(A) };
  c.size = { front: [F.W, F.H, F.W / 2], act: [A.W, A.H, 114] };
  return c;
}

export function createAvatar() {
  const canvas = document.createElement('canvas');
  const label = document.createElement('span');
  label.className = 'orb-label';
  const el = document.createElement('div');
  el.className = 'orb avatar';
  el.setAttribute('role', 'img');
  el.append(canvas, label);
  const ctx = canvas.getContext('2d');
  const buf = document.createElement('canvas');           // punti scritti a mano in un buffer a bassa risoluzione
  const bctx = buf.getContext('2d');
  const glow = document.createElement('canvas');          // copia piccola del buffer: ingrandita fa da alone
  const gctx = glow.getContext('2d');
  let img = null, data = null, u32 = null, bw = 0, bh = 0;
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  let cloud = null, mode = 'idle', raf = 0, last = 0, w = 0, hgt = 0;
  const cur = { ...MODES.idle };
  let listenAmt = 0, speakAmt = 0, thinkAmt = 0, offAmt = 0, t = 0, yaw = 0, spinV = 0.16;
  let voice = 0, voiceTo = 0, voiceNext = 0, level = 0, levelAt = -1e9;
  let glitchUntil = 0, glitchY = 0, glitchH = 0, glitchDx = 0, nextGlitch = 2;
  let tint = [40, 255, 110], tintA = 0;
  let pose = 0, poseTo = 0, poseAt = -1e9;                // 0 = in piedi, 1 = posa col pugnale
  let dragging = false;
  const ripples = [];                                    // anelli che partono dalla bocca quando parla
  const motes = [];                                      // particelle che si staccano e salgono

  // Le tre immagini si caricano insieme; la nuvola si costruisce quando ci sono tutte.
  const imgs = {};
  let loaded = 0;
  for (const [k, src] of Object.entries(SRC)) {
    const im = new Image(); im.decoding = 'async';
    im.onload = () => { imgs[k] = im; if (++loaded === 3) { try { cloud = buildCloud(imgs); } catch { cloud = null; } } };
    im.src = src;
  }

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const r = canvas.getBoundingClientRect();
    if (!r.width || !r.height) return;
    w = r.width; hgt = r.height;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(hgt * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    // Il buffer dei punti segue la dimensione CSS (non i pixel fisici): così resta leggero anche sui telefoni.
    bw = Math.max(1, Math.round(w)); bh = Math.max(1, Math.round(hgt));
    buf.width = bw; buf.height = bh;
    glow.width = Math.max(1, Math.round(bw / 5)); glow.height = Math.max(1, Math.round(bh / 5));
    img = bctx.createImageData(bw, bh); data = img.data; u32 = new Uint32Array(data.buffer);
  }

  const toward = (v, to, k, dt) => v + (to - v) * (1 - Math.exp(-dt * k));
  const mixc = (a, b, k) => [0, 1, 2].map(i => a[i] + (b[i] - a[i]) * k);
  const TAU = Math.PI * 2;

  function frame(now) {
    if (!el.isConnected) { raf = 0; return; }
    raf = requestAnimationFrame(frame);
    if (!w) resize();
    if (!w || !data) return;
    const dt = Math.max(0, Math.min(0.05, (now - last) / 1000 || 0.016));
    last = now;
    const slow = reduced ? 0.3 : 1;
    t += dt * slow;
    const target = MODES[mode];
    for (const k of ['glow', 'flick']) cur[k] = toward(cur[k], target[k], 4, dt);
    listenAmt = toward(listenAmt, mode === 'listening' ? 1 : 0, 3, dt);
    speakAmt = toward(speakAmt, mode === 'speaking' ? 1 : 0, 4, dt);
    thinkAmt = toward(thinkAmt, mode === 'thinking' ? 1 : 0, 3, dt);
    offAmt = toward(offAmt, mode === 'off' ? 1 : 0, 2, dt);

    // Posa: avanza verso quella chiesta; dopo un po' torna in piedi da sola.
    if (poseTo === 1 && now - poseAt > POSE_BACK_S * 1000) { poseTo = 0; poseAt = now; }
    pose += Math.sign(poseTo - pose) * Math.min(Math.abs(poseTo - pose), dt * 1000 / POSE_MS);

    // Rotazione: a riposo gira tutta intorno, quando ascolta o parla si volta verso di te.
    if (!dragging) {
      const face = mode === 'listening' || mode === 'speaking' || pose > 0.02;
      if (face) {
        const home = Math.round(yaw / TAU) * TAU + Math.sin(t * 0.4) * (pose > 0.5 ? 0.3 : 0.12);
        yaw = toward(yaw, home, 2.2, dt); spinV = 0;
      } else {
        spinV = toward(spinV, target.spin, 1.5, dt);
        yaw += spinV * dt * slow;
      }
    }

    // Voce: volume vero se arriva (setLevel), altrimenti sillabe e pause verosimili.
    if (now - levelAt < 400) voiceTo = level;
    else if (mode === 'speaking' && t >= voiceNext) {
      const pause = Math.random() < 0.16;
      voiceTo = pause ? Math.random() * 0.1 : 0.45 + Math.random() * 0.55;
      voiceNext = t + (pause ? 0.18 + Math.random() * 0.3 : 0.07 + Math.random() * 0.13);
      if (!pause && voiceTo > 0.75 && ripples.length < 5) ripples.push({ r: 0, a: voiceTo });
    } else if (mode !== 'speaking') voiceTo = 0;
    voice = toward(voice, voiceTo, 18, dt);

    ctx.clearRect(0, 0, w, hgt);
    if (!cloud) return;
    const c = cloud;

    const breathe = 1 + Math.sin(t * (1.6 + listenAmt * 0.8)) * (0.006 + listenAmt * 0.012) + voice * speakAmt * 0.008;
    const S = Math.min(hgt * 0.44, w * 0.5) * breathe;    // px per unità
    const cx = w / 2, feetY = hgt * 0.47 + S, cy = feetY - S; // y = 1 sono i piedi
    const cs = Math.cos(yaw), sn = Math.sin(yaw), FOV = 3.2;
    const flicker = 1 - cur.flick * (Math.random() * 0.6 + (Math.sin(t * 37) > 0.97 ? 1.5 : 0)) - offAmt * 0.2;
    const G = cur.glow * flicker;
    const scanY = ((t * (0.35 + thinkAmt * 0.9)) % 1.6) * 2 - 1.3;
    const listenWave = ((t * 0.8) % 1.4) * 2 - 1.2;
    if (t > nextGlitch) { glitchUntil = t + 0.06 + Math.random() * 0.08; glitchY = Math.random() * 2 - 1; glitchH = 0.02 + Math.random() * 0.06; glitchDx = (Math.random() - 0.5) * 0.08; nextGlitch = t + 1.5 + Math.random() * (thinkAmt > 0.5 ? 1.5 : 5); }
    const glitching = t < glitchUntil;
    for (const rp of ripples) rp.r += dt * 1.6;
    while (ripples.length && ripples[0].r > 2.2) ripples.shift();

    u32.fill(0);
    const tr = tint[0], tg = tint[1], tb = tint[2], tk = tintA * 0.25;
    const moving = pose > 0.001 && pose < 0.999;
    const P = pose;
    for (let i = 0; i < c.n; i++) {
      // Cambio di posa: ogni particella parte con un piccolo ritardo, vola via e si ricompone.
      let k = P;
      let x, y, z;
      if (moving) {
        k = Math.max(0, Math.min(1, P * 1.6 - c.seed[i] * 0.6));
        k = k * k * (3 - 2 * k);
        const fly = Math.sin(Math.PI * k) * 0.38;
        x = c.ax[i] + (c.bx[i] - c.ax[i]) * k + c.sx[i] * fly;
        y = c.ay[i] + (c.by[i] - c.ay[i]) * k + c.sy[i] * fly;
        z = c.az[i] + (c.bz[i] - c.az[i]) * k + c.sz[i] * fly;
      } else if (P < 0.5) { x = c.ax[i]; y = c.ay[i]; z = c.az[i]; }
      else { x = c.bx[i]; y = c.by[i]; z = c.bz[i]; }
      if (glitching && Math.abs(y - glitchY) < glitchH) x += glitchDx;
      if (speakAmt > 0.01 && y < -0.72) x += Math.sin(t * 40 + y * 30) * voice * speakAmt * 0.004;
      const xr = x * cs + z * sn, zr = -x * sn + z * cs;
      const p = FOV / (FOV - zr);
      const sx = (cx + xr * S * p) | 0, sy = (cy + y * S * p) | 0;
      if (sx < 0 || sy < 0 || sx >= bw - 1 || sy >= bh - 1) continue;
      let b = c.abr[i] + (c.bbr[i] - c.abr[i]) * k;
      // I punti girati dall'altra parte si vedono attraverso, ma più tenui (come un ologramma vero).
      if (zr < 0) b *= 0.55;
      b += c.edge[i] * (0.35 + Math.abs(sn) * 0.9);
      const dy = y - scanY; b += Math.exp(-dy * dy * 220) * 1.1;
      if (listenAmt > 0.01) { const dl = y + listenWave; b += listenAmt * Math.exp(-dl * dl * 60) * 0.9; }
      if (thinkAmt > 0.01) {
        const f = (c.lane[i] * 7 - y * 2.2 - t * 1.8) % 1;
        const ff = f < 0 ? f + 1 : f;
        b += thinkAmt * (ff < 0.12 ? (0.12 - ff) * 14 : 0);
      }
      if (speakAmt > 0.01) {
        const dm = c.am[i] + (c.bm[i] - c.am[i]) * k;
        b += speakAmt * voice * (Math.exp(-dm * dm * 260) * 1.3 + 0.1); // la bocca si accende, tutto il corpo appena
        for (const rp of ripples) { const dd = dm - rp.r; b += speakAmt * rp.a * Math.exp(-dd * dd * 300) * (1 - rp.r / 2.2) * 0.7; }
      }
      if (moving) b += Math.sin(Math.PI * k) * 0.8;     // in volo brillano di più
      b *= 0.82 + 0.18 * Math.sin(t * 6 + c.seed[i] * 40);
      b *= G * (0.7 + p * 0.3);
      if (b < 0.04) continue;
      let r = c.ar[i] + (c.br[i] - c.ar[i]) * k, g = c.ag[i] + (c.bg[i] - c.ag[i]) * k, bl = c.ab[i] + (c.bb[i] - c.ab[i]) * k;
      if (thinkAmt > 0.01) { const q = thinkAmt * 0.3; r += (VIOLET[0] - r) * q; g += (VIOLET[1] - g) * q; bl += (VIOLET[2] - bl) * q; }
      if (tk > 0.01) { r += (tr - r) * tk; g += (tg - g) * tk; bl += (tb - bl) * tk; }
      const a = Math.min(1.4, b) * 0.6;
      const o = (sy * bw + sx) * 4;
      data[o] += r * a; data[o + 1] += g * a; data[o + 2] += bl * a; data[o + 3] += 255 * Math.min(1, a * 1.3);
      data[o + 4] += r * a * 0.55; data[o + 5] += g * a * 0.55; data[o + 6] += bl * a * 0.55; data[o + 7] += 255 * Math.min(1, a * 0.8);
    }
    bctx.putImageData(img, 0, 0);

    const footW = S * 0.32;
    const tc = mixc([57, 255, 120], tint, tintA * 0.6).map(Math.round).join(',');
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    // Il disegno proiettato, tenue: si vede bene di fronte e di spalle, sparisce di profilo e durante il cambio di posa.
    const settle = Math.abs(P - 0.5) * 2;
    const texA = 0.32 * G * cs * cs * settle * settle;
    if (texA > 0.02) {
      const which = P > 0.5 ? 'act' : cs >= 0 ? 'front' : 'back';
      const [tw, th, tcx] = P > 0.5 ? c.size.act : c.size.front;
      const zm = 0.1 * Math.sign(cs), pm = FOV / (FOV - Math.abs(zm));
      ctx.globalAlpha = texA;
      ctx.save();
      ctx.translate(cx + zm * sn * S * pm, feetY);
      ctx.scale(cs * pm * S / UNIT, pm * S / UNIT);
      ctx.drawImage(c.tex[which], -tcx, -th, tw, th);
      ctx.restore();
    }
    // Alone senza filtri costosi: il buffer rimpicciolito e poi ingrandito diventa morbido da solo.
    gctx.clearRect(0, 0, glow.width, glow.height);
    gctx.drawImage(buf, 0, 0, glow.width, glow.height);
    ctx.globalAlpha = 0.9;
    ctx.drawImage(glow, 0, 0, w, hgt);
    ctx.globalAlpha = 1;
    ctx.drawImage(buf, 0, 0, w, hgt);

    // Piattaforma del proiettore: anelli che girano; in ascolto si stringono verso il centro.
    const ring = (rx, a, lw, col) => { ctx.strokeStyle = `rgba(${col},${a})`; ctx.lineWidth = lw; ctx.beginPath(); ctx.ellipse(cx, feetY, rx, rx * 0.22, 0, 0, TAU); ctx.stroke(); };
    ring(footW * 1.1, 0.5 * G, 1.5, tc);
    ring(footW * 0.75, 0.35 * G, 1, '168,85,247');
    for (let q = 0; q < 3; q++) {
      const f = ((t * (0.5 + listenAmt * 0.6) + q / 3) % 1);
      const rx = listenAmt > 0.3 ? footW * (1.6 - f * 1.2) : footW * (0.6 + f * 1.1);
      ring(rx, (listenAmt > 0.3 ? f : 1 - f) * 0.35 * G, 1, tc);
    }
    ctx.save();
    ctx.translate(cx, feetY); ctx.scale(1, 0.22);
    const spin = t * (0.6 + thinkAmt * 3) + yaw;
    ctx.strokeStyle = `rgba(${tc},${0.75 * G})`; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(0, 0, footW * 0.95, spin, spin + 1.1); ctx.stroke();
    ctx.strokeStyle = `rgba(168,85,247,${0.7 * G})`;
    ctx.beginPath(); ctx.arc(0, 0, footW * 0.95, spin + Math.PI, spin + Math.PI + 0.8); ctx.stroke();
    ctx.restore();

    // Particelle che si staccano dalla figura e salgono (di più quando pensa o cambia posa).
    const want = (reduced ? 10 : 46) + thinkAmt * 40 + (moving ? 60 : 0);
    while (motes.length < want) {
      const j = (Math.random() * c.n) | 0, q = P > 0.5;
      motes.push({ x: q ? c.bx[j] : c.ax[j], y: q ? c.by[j] : c.ay[j], z: q ? c.bz[j] : c.az[j], vy: -(0.05 + Math.random() * 0.14), vx: (Math.random() - 0.5) * 0.03, life: 0, max: 1.5 + Math.random() * 2.5, violet: (q ? c.br[j] : c.ar[j]) > 150 });
    }
    for (let q = motes.length - 1; q >= 0; q--) {
      const m = motes[q];
      m.life += dt; m.y += m.vy * dt * (1 + thinkAmt); m.x += m.vx * dt + Math.sin(t * 2 + q) * 0.002;
      if (m.life > m.max) { motes.splice(q, 1); continue; }
      const xr = m.x * cs + m.z * sn;
      const a = Math.sin(Math.PI * m.life / m.max) * 0.8 * G;
      ctx.fillStyle = m.violet ? `rgba(190,130,255,${a})` : `rgba(${tc},${a})`;
      ctx.fillRect(cx + xr * S, cy + m.y * S, 1.6, 1.6);
    }
    ctx.restore();

    // Linee di scansione fisse e leggere su tutta la figura.
    ctx.fillStyle = `rgba(5,2,10,${0.22 + offAmt * 0.2})`;
    for (let y = (t * 12) % 3; y < hgt; y += 3) ctx.fillRect(0, y, w, 1);
  }

  function start() { if (!raf) { last = performance.now(); raf = requestAnimationFrame(frame); } }
  function stop() { cancelAnimationFrame(raf); raf = 0; }
  new ResizeObserver(() => resize()).observe(canvas);
  document.addEventListener('visibilitychange', () => (document.hidden ? stop() : el.isConnected && start()));

  // Trascinando col dito la figura gira tutta intorno; un tocco senza trascinare cambia posa.
  let px0 = null, moved = 0;
  canvas.addEventListener('pointerdown', (e) => { px0 = e.clientX; moved = 0; dragging = true; });
  canvas.addEventListener('pointermove', (e) => {
    if (px0 === null) return;
    const dx = e.clientX - px0; moved += Math.abs(dx); px0 = e.clientX;
    yaw += dx / 120;
  });
  const up = () => {
    if (px0 !== null && moved < 6) setPose(poseTo ? 0 : 1);
    px0 = null; dragging = false;
  };
  canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', () => { px0 = null; dragging = false; });
  canvas.addEventListener('pointerleave', () => { px0 = null; dragging = false; });

  function setPose(v) { poseTo = v ? 1 : 0; poseAt = performance.now(); }

  function setState(next) {
    if (!MODES[next]) next = 'idle';
    if (next !== mode && next === 'thinking') nextGlitch = t;
    mode = next;
    el.dataset.state = next;
    label.textContent = MODES[next].label;
    el.setAttribute('aria-label', 'Kestra (ologramma): ' + MODES[next].label.toLowerCase());
  }
  setState('idle');

  return {
    el, setState,
    setLevel(v) { level = Math.max(0, Math.min(1, Number(v) || 0)); levelAt = performance.now(); },
    /** Umore: colora appena la luce del proiettore e i punti, come i raggi della sfera. */
    setTint(rgb, amount) { tint = rgb.map(v => Math.round(v)); tintA = Math.max(0, Math.min(1, Number(amount) || 0)); },
    /** Posa: 'piedi' o 'azione' (col pugnale); le particelle si staccano e si ricompongono. */
    setPose(name) { setPose(name === 'azione'); },
    sync() { if (el.isConnected && !document.hidden) { resize(); start(); } else stop(); },
  };
}
