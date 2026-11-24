// Kestra come ologramma: la figura del disegno di Alessio (vista frontale) diventa migliaia di punti di luce verdi e
// viola, con profondità ricavata dalla sagoma (più spessa al centro del corpo, sottile sui bordi). Niente modello 3D:
// la nuvola di punti ruota appena, respira, scorre di dati quando pensa e pulsa sulle sillabe quando parla.
// Stessa interfaccia della sfera per gli stati (setState, setLevel, setTint, sync), così app.js le scambia.

const SRC = '/kestra-ologramma.png';
const MODES = {
  idle:      { glow: 0.8,  sway: 0.3,  flick: 0.05, label: 'Pronto' },
  listening: { glow: 1,    sway: 0.18, flick: 0.04, label: 'In ascolto' },
  thinking:  { glow: 1.05, sway: 0.42, flick: 0.1,  label: 'Sto pensando' },
  speaking:  { glow: 1.1,  sway: 0.24, flick: 0.06, label: 'Sto parlando' },
  off:       { glow: 0.4,  sway: 0.12, flick: 0.12, label: 'Ascolto spento' },
};
// Punti del viso nel disegno (frazioni di larghezza e altezza): la voce parte dalla bocca.
const MOUTH = { u: 0.49, v: 0.112 };
const GREEN = [57, 255, 120], TEAL = [60, 255, 200], VIOLET = [168, 85, 247], PALE = [200, 255, 225];

/** Nuvola di punti dall'immagine: posizione (-1..1 in altezza), profondità, colore, bordo. */
function buildCloud(img) {
  const W = img.naturalWidth, H = img.naturalHeight;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0);
  const px = g.getImageData(0, 0, W, H).data;
  // Distanza dal bordo della sagoma (chamfer a due passate): dà lo "spessore" del corpo.
  const INF = 1e6, d = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) d[i] = px[i * 4 + 3] > 120 ? INF : 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x; if (!d[i]) continue;
    let v = d[i];
    if (x > 0) v = Math.min(v, d[i - 1] + 1);
    if (y > 0) { v = Math.min(v, d[i - W] + 1); if (x > 0) v = Math.min(v, d[i - W - 1] + 1.414); if (x < W - 1) v = Math.min(v, d[i - W + 1] + 1.414); }
    d[i] = v;
  }
  for (let y = H - 1; y >= 0; y--) for (let x = W - 1; x >= 0; x--) {
    const i = y * W + x; if (!d[i]) continue;
    let v = d[i];
    if (x < W - 1) v = Math.min(v, d[i + 1] + 1);
    if (y < H - 1) { v = Math.min(v, d[i + W] + 1); if (x < W - 1) v = Math.min(v, d[i + W + 1] + 1.414); if (x > 0) v = Math.min(v, d[i + W - 1] + 1.414); }
    d[i] = v;
  }
  let dmax = 1; for (let i = 0; i < W * H; i++) if (d[i] > dmax) dmax = d[i];

  // Strato "proiettato": il disegno stesso ricolorato nei colori dell'ologramma, così il viso e i dettagli si leggono.
  const tex = document.createElement('canvas'); tex.width = W; tex.height = H;
  const tg = tex.getContext('2d');
  const tim = tg.createImageData(W, H);
  const pts = [];
  const step = 1.25;
  for (let fy = 0; fy < H; fy += step) for (let fx = 0; fx < W; fx += step) {
    const x = Math.min(W - 1, Math.round(fx + (Math.random() - 0.5) * step)), y = Math.min(H - 1, Math.round(fy + (Math.random() - 0.5) * step));
    const i = y * W + x;
    if (!d[i]) continue;
    const r = px[i * 4] / 255, gg = px[i * 4 + 1] / 255, b = px[i * 4 + 2] / 255;
    const mx = Math.max(r, gg, b), mn = Math.min(r, gg, b), lum = 0.3 * r + 0.55 * gg + 0.15 * b;
    const sat = mx ? (mx - mn) / mx : 0;
    let hue = 0;
    if (mx !== mn) hue = mx === r ? ((gg - b) / (mx - mn)) % 6 : mx === gg ? (b - r) / (mx - mn) + 2 : (r - gg) / (mx - mn) + 4;
    hue = (hue * 60 + 360) % 360;
    // Mantello e pantaloni viola restano viola, i capelli e la giacca verde acqua diventano verde Kestra, la pelle luce chiara.
    const violet = sat > 0.18 && (hue > 255 || hue < 15);
    const teal = sat > 0.15 && hue > 140 && hue < 215;
    const col = violet ? VIOLET : teal ? TEAL : lum > 0.55 ? PALE : GREEN;
    const edge = Math.max(0, 1 - d[i] / 3.5);
    {
      const o = i * 4, k = Math.min(1, 0.15 + lum * 1.25);
      tim.data[o] = col[0] * k; tim.data[o + 1] = col[1] * k; tim.data[o + 2] = col[2] * k; tim.data[o + 3] = px[o + 3];
    }
    if (lum < 0.13 && edge < 0.5 && Math.random() < 0.6) continue; // le linee dell'inchiostro restano "vuote", come nel disegno
    const z = Math.sqrt(d[i] / dmax) * 0.2 + (lum - 0.4) * 0.03;
    const p = { x: (x - W / 2) / (H / 2), y: (y - H / 2) / (H / 2), z, col, bright: 0.1 + Math.pow(lum, 1.3) * 1.3 + edge * 0.6, edge, u: x / W, v: y / H, back: false };
    pts.push(p);
    // Un guscio posteriore più tenue dà volume quando la figura ruota.
    if (d[i] > 3 && Math.random() < 0.22) pts.push({ ...p, z: -z * 0.85, bright: p.bright * 0.35, edge: 0, back: true });
  }
  tg.putImageData(tim, 0, 0);
  const n = pts.length;
  const cloud = { tex, n, aspect: W / H, x: new Float32Array(n), y: new Float32Array(n), z: new Float32Array(n), r: new Float32Array(n), g: new Float32Array(n), b: new Float32Array(n),
    bright: new Float32Array(n), edge: new Float32Array(n), mouth: new Float32Array(n), lane: new Float32Array(n), seed: new Float32Array(n) };
  const mouthY = (MOUTH.v * H - H / 2) / (H / 2), mouthX = (MOUTH.u * W - W / 2) / (H / 2);
  pts.forEach((p, i) => {
    cloud.x[i] = p.x; cloud.y[i] = p.y; cloud.z[i] = p.z;
    cloud.r[i] = p.col[0]; cloud.g[i] = p.col[1]; cloud.b[i] = p.col[2];
    cloud.bright[i] = p.bright; cloud.edge[i] = p.edge;
    cloud.mouth[i] = Math.hypot(p.x - mouthX, p.y - mouthY);
    cloud.lane[i] = Math.floor((p.x + 1) * 26) * 0.6180339 % 1; // colonne di dati con fase diversa
    cloud.seed[i] = Math.random();
  });
  cloud.mouthX = mouthX; cloud.mouthY = mouthY;
  let zs = 0, zn = 0; pts.forEach(p => { if (!p.back) { zs += p.z; zn++; } });
  cloud.zMean = zn ? zs / zn : 0;
  return cloud;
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

  let cloud = null, mode = 'idle', raf = 0, last = 0, w = 0, hgt = 0, dpr = 1;
  const cur = { ...MODES.idle };
  let listenAmt = 0, speakAmt = 0, thinkAmt = 0, offAmt = 0, t = 0, yaw = 0, drag = 0, dragTo = 0;
  let voice = 0, voiceTo = 0, voiceNext = 0, level = 0, levelAt = -1e9;
  let glitchUntil = 0, glitchY = 0, glitchH = 0, glitchDx = 0, nextGlitch = 2;
  let tint = [40, 255, 110], tintA = 0;
  const ripples = [];                                    // anelli che partono dalla bocca quando parla
  const motes = [];                                      // particelle che si staccano e salgono

  const im = new Image();
  im.decoding = 'async';
  im.onload = () => { try { cloud = buildCloud(im); } catch { cloud = null; } };
  im.src = SRC;

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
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
    for (const k of ['glow', 'sway', 'flick']) cur[k] = toward(cur[k], target[k], 4, dt);
    listenAmt = toward(listenAmt, mode === 'listening' ? 1 : 0, 3, dt);
    speakAmt = toward(speakAmt, mode === 'speaking' ? 1 : 0, 4, dt);
    thinkAmt = toward(thinkAmt, mode === 'thinking' ? 1 : 0, 3, dt);
    offAmt = toward(offAmt, mode === 'off' ? 1 : 0, 2, dt);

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

    // Dimensioni: la figura occupa quasi tutta l'altezza, con lo spazio per il proiettore ai piedi.
    const breathe = 1 + Math.sin(t * (1.6 + listenAmt * 0.8)) * (0.006 + listenAmt * 0.012) + voice * speakAmt * 0.008;
    const S = Math.min(hgt * 0.44, w * 0.95 / cloud.aspect) * breathe;  // metà altezza della figura in px
    const cx = w / 2, cy = hgt * 0.47;
    drag = toward(drag, dragTo, 5, dt);
    if (Math.abs(dragTo) > 0.001) dragTo *= Math.exp(-dt * 0.6);       // torna da sola verso il centro
    yaw = Math.sin(t * 0.32) * cur.sway + Math.sin(t * 0.11) * 0.08 + drag;
    const cs = Math.cos(yaw), sn = Math.sin(yaw), FOV = 3.2;
    const flicker = 1 - cur.flick * (Math.random() * 0.6 + (Math.sin(t * 37) > 0.97 ? 1.5 : 0)) - offAmt * 0.2;
    const G = cur.glow * flicker;
    const scanY = ((t * (0.35 + thinkAmt * 0.9)) % 1.6) * 2 - 1.3;   // banda luminosa che scende
    const listenWave = ((t * 0.8) % 1.4) * 2 - 1.2;                  // in ascolto: onda che sale dai piedi
    if (t > nextGlitch) { glitchUntil = t + 0.06 + Math.random() * 0.08; glitchY = Math.random() * 2 - 1; glitchH = 0.02 + Math.random() * 0.06; glitchDx = (Math.random() - 0.5) * 0.08; nextGlitch = t + 1.5 + Math.random() * (thinkAmt > 0.5 ? 1.5 : 5); }
    const glitching = t < glitchUntil;
    for (const rp of ripples) rp.r += dt * 1.6;
    while (ripples.length && ripples[0].r > 2.2) ripples.shift();

    u32.fill(0);
    const n = cloud.n, X = cloud.x, Y = cloud.y, Z = cloud.z;
    const tr = tint[0], tg = tint[1], tb = tint[2], tk = tintA * 0.25;
    for (let i = 0; i < n; i++) {
      let x = X[i], y = Y[i];
      const z0 = Z[i];
      if (glitching && Math.abs(y - glitchY) < glitchH) x += glitchDx;
      // Parla: la testa vibra appena con la voce.
      if (speakAmt > 0.01 && y < -0.72) x += Math.sin(t * 40 + y * 30) * voice * speakAmt * 0.004;
      const xr = x * cs + z0 * sn, zr = -x * sn + z0 * cs;
      const p = FOV / (FOV - zr);
      const sx = (cx + xr * S * p) | 0, sy = (cy + y * S * p) | 0;
      if (sx < 0 || sy < 0 || sx >= bw - 1 || sy >= bh - 1) continue;
      let b = cloud.bright[i];
      // Bordo che brilla (effetto fresnel): più forte quando la figura è girata.
      b += cloud.edge[i] * (0.35 + Math.abs(sn) * 1.2);
      // Banda di scansione.
      const dy = y - scanY; b += Math.exp(-dy * dy * 220) * 1.1;
      // In ascolto: un'onda morbida sale dai piedi alla testa.
      if (listenAmt > 0.01) { const dl = y + listenWave; b += listenAmt * Math.exp(-dl * dl * 60) * 0.9; }
      // Pensa: colonne di dati che salgono, sfasate.
      if (thinkAmt > 0.01) {
        const f = (cloud.lane[i] * 7 - y * 2.2 - t * 1.8) % 1;
        const ff = f < 0 ? f + 1 : f;
        b += thinkAmt * (ff < 0.12 ? (0.12 - ff) * 14 : 0);
      }
      // Parla: luce dalla bocca proporzionale alla voce, più gli anelli delle sillabe forti.
      if (speakAmt > 0.01) {
        const dm = cloud.mouth[i];
        b += speakAmt * voice * (Math.exp(-dm * dm * 260) * 1.3 + 0.1); // la bocca si accende, tutto il corpo appena
        for (const rp of ripples) { const dd = dm - rp.r; b += speakAmt * rp.a * Math.exp(-dd * dd * 300) * (1 - rp.r / 2.2) * 0.7; }
      }
      // Scintillio dei singoli punti.
      b *= 0.82 + 0.18 * Math.sin(t * 6 + cloud.seed[i] * 40);
      b *= G * (0.7 + p * 0.3);
      if (b < 0.04) continue;
      let r = cloud.r[i], g = cloud.g[i], bl = cloud.b[i];
      if (thinkAmt > 0.01) { const k = thinkAmt * 0.3; r += (VIOLET[0] - r) * k; g += (VIOLET[1] - g) * k; bl += (VIOLET[2] - bl) * k; }
      if (tk > 0.01) { r += (tr - r) * tk; g += (tg - g) * tk; bl += (tb - bl) * tk; }
      const a = Math.min(1.4, b) * 0.6;
      const o = (sy * bw + sx) * 4;
      // Punto 2x1 sommato (le luci si sommano come in un ologramma vero).
      data[o] += r * a; data[o + 1] += g * a; data[o + 2] += bl * a; data[o + 3] += 255 * Math.min(1, a * 1.3);
      data[o + 4] += r * a * 0.55; data[o + 5] += g * a * 0.55; data[o + 6] += bl * a * 0.55; data[o + 7] += 255 * Math.min(1, a * 0.8);
    }
    bctx.putImageData(img, 0, 0);

    const feetY = cy + S * 1.0, footW = S * cloud.aspect * 0.9;
    const tc = mixc([57, 255, 120], tint, tintA * 0.6).map(Math.round).join(',');
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    // Il disegno proiettato, sottile, ruota con la figura (si stringe di lato).
    ctx.globalAlpha = 0.32 * G;
    // Stessa proiezione dei punti alla profondità media, così disegno e punti combaciano.
    const zm = cloud.zMean, pm = FOV / (FOV - zm * cs), tw = S * 2 * cloud.aspect * cs * pm;
    ctx.drawImage(cloud.tex, cx - tw / 2 + zm * sn * S * pm, cy - S * pm, tw, S * 2 * pm);
    // Alone morbido (punti sfocati) e poi i punti nitidi sopra.
    // Alone senza filtri costosi: il buffer rimpicciolito e poi ingrandito diventa morbido da solo.
    gctx.clearRect(0, 0, glow.width, glow.height);
    gctx.drawImage(buf, 0, 0, glow.width, glow.height);
    ctx.globalAlpha = 0.9;
    ctx.drawImage(glow, 0, 0, w, hgt);
    ctx.globalAlpha = 1;
    ctx.drawImage(buf, 0, 0, w, hgt);

    // Piattaforma del proiettore: anelli che girano; in ascolto si stringono verso il centro.
    const ring = (rx, a, lw, col) => { ctx.strokeStyle = `rgba(${col},${a})`; ctx.lineWidth = lw; ctx.beginPath(); ctx.ellipse(cx, feetY, rx, rx * 0.22, 0, 0, Math.PI * 2); ctx.stroke(); };
    ring(footW * 1.1, 0.5 * G, 1.5, tc);
    ring(footW * 0.75, 0.35 * G, 1, '168,85,247');
    for (let k = 0; k < 3; k++) {
      const f = ((t * (0.5 + listenAmt * 0.6) + k / 3) % 1);
      const rx = listenAmt > 0.3 ? footW * (1.6 - f * 1.2) : footW * (0.6 + f * 1.1);
      ring(rx, (listenAmt > 0.3 ? f : 1 - f) * 0.35 * G, 1, tc);
    }
    ctx.save();
    ctx.translate(cx, feetY); ctx.scale(1, 0.22);
    const spin = t * (0.6 + thinkAmt * 3);
    ctx.strokeStyle = `rgba(${tc},${0.75 * G})`; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(0, 0, footW * 0.95, spin, spin + 1.1); ctx.stroke();
    ctx.strokeStyle = `rgba(168,85,247,${0.7 * G})`;
    ctx.beginPath(); ctx.arc(0, 0, footW * 0.95, spin + Math.PI, spin + Math.PI + 0.8); ctx.stroke();
    ctx.restore();

    // Particelle che si staccano dalla figura e salgono (di più quando pensa).
    const want = (reduced ? 10 : 46) + thinkAmt * 40;
    while (motes.length < want) {
      const j = (Math.random() * n) | 0;
      motes.push({ x: X[j], y: Y[j], z: Z[j], vy: -(0.05 + Math.random() * 0.14), vx: (Math.random() - 0.5) * 0.03, life: 0, max: 1.5 + Math.random() * 2.5, violet: cloud.r[j] > 150 && cloud.g[j] < 150 });
    }
    for (let k = motes.length - 1; k >= 0; k--) {
      const m = motes[k];
      m.life += dt; m.y += m.vy * dt * (1 + thinkAmt); m.x += m.vx * dt + Math.sin(t * 2 + k) * 0.002;
      if (m.life > m.max) { motes.splice(k, 1); continue; }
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

  // Trascinando col dito la figura si gira un po' (e poi torna da sola).
  let px0 = null;
  canvas.addEventListener('pointerdown', (e) => { px0 = e.clientX; });
  canvas.addEventListener('pointermove', (e) => { if (px0 === null) return; dragTo = Math.max(-0.9, Math.min(0.9, dragTo + (e.clientX - px0) / 180)); px0 = e.clientX; });
  const up = () => { px0 = null; };
  canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up); canvas.addEventListener('pointerleave', up);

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
    /** Umore: colora appena la luce del proiettore e i bordi, come i raggi della sfera. */
    setTint(rgb, amount) { tint = rgb.map(v => Math.round(v)); tintA = Math.max(0, Math.min(1, Number(amount) || 0)); },
    sync() { if (el.isConnected && !document.hidden) { resize(); start(); } else stop(); },
  };
}
