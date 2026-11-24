// Kestra come ologramma con scheletro. Dalla scheda del personaggio di Alessio (davanti, dietro e profilo senza
// mantello) si costruisce un corpo di decine di migliaia di punti di luce verdi e viola:
// - davanti e dietro danno i colori dei due gusci, il profilo dà lo spessore vero del corpo a ogni altezza;
// - ogni punto è legato a una o due ossa (testa, busto, braccia, avambracci, mani, cosce, gambe), così il corpo si
//   piega alle articolazioni senza strapparsi;
// - le animazioni sono fatte di pose sommate: respiro e piccoli movimenti a riposo, testa inclinata quando ascolta,
//   mano al mento quando pensa, mascella e gesti quando parla, saluto, reazioni (gioia, sì, no, sorpresa).
// Toccandola saluta; tenendo premuto le particelle si staccano e si ricompongono nella posa col pugnale.
// Stessa interfaccia della sfera per gli stati (setState, setLevel, setTint, sync), così app.js le scambia.

const SRC = { front: '/kestra-corpo-fronte.png', back: '/kestra-corpo-retro.png', side: '/kestra-corpo-profilo.png', act: '/kestra-azione.png' };
const MODES = {
  idle:      { glow: 0.8,  spin: 0.14, flick: 0.05, label: 'Pronto' },
  listening: { glow: 1,    spin: 0,    flick: 0.04, label: 'In ascolto' },
  thinking:  { glow: 1.05, spin: 0,    flick: 0.1,  label: 'Sto pensando' },
  speaking:  { glow: 1.1,  spin: 0,    flick: 0.06, label: 'Sto parlando' },
  off:       { glow: 0.4,  spin: 0.05, flick: 0.12, label: 'Ascolto spento' },
};
const GREEN = [57, 255, 120], TEAL = [60, 255, 200], VIOLET = [168, 85, 247], PALE = [200, 255, 225];
const POSE_MS = 1700;          // durata del cambio di posa
const POSE_BACK_S = 25;        // dopo quanto torna in piedi da sola
const TAU = Math.PI * 2;

// Corpo (pixel della vista frontale 173×335): asse del corpo a x = 85, piedi in fondo all'immagine.
const BODY_CX = 85;
// Posa col pugnale (vecchio disegno): stessa scala di prima, un'unità = 280 px, asse a x = 114.
const ACT = { unit: 280, cx: 114, mouth: [138, 52] };
// Ossa: [nome, genitore, perno, segmento della pelle (da, a), raggio della pelle] in pixel della vista frontale.
// "sx"/"dx" sono il lato sinistro/destro dell'immagine (non di Kestra).
const BONES = [
  ['radice', -1, [85, 150], null, 0],
  ['busto', 0, [85, 145], [[85, 56], [85, 145]], 34],
  ['testa', 1, [85, 53], [[85, 8], [85, 47]], 21],
  ['braccio_sx', 1, [58, 67], [[58, 67], [40, 110]], 9],
  ['avambraccio_sx', 3, [40, 110], [[40, 110], [20, 147]], 8],
  ['mano_sx', 4, [20, 147], [[20, 147], [7, 173]], 8],
  ['braccio_dx', 1, [113, 67], [[113, 67], [132, 110]], 9],
  ['avambraccio_dx', 6, [132, 110], [[132, 110], [152, 147]], 8],
  ['mano_dx', 7, [152, 147], [[152, 147], [164, 173]], 8],
  ['coscia_sx', 0, [67, 150], [[67, 152], [63, 230]], 16],
  ['gamba_sx', 9, [63, 230], [[63, 230], [60, 335]], 14],
  ['coscia_dx', 0, [102, 150], [[102, 152], [108, 230]], 16],
  ['gamba_dx', 11, [108, 230], [[108, 230], [112, 335]], 14],
];
const B = Object.fromEntries(BONES.map((b, i) => [b[0], i]));
const NB = BONES.length;

function pixels(img) {
  const W = img.naturalWidth, H = img.naturalHeight;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0);
  return { W, H, px: g.getImageData(0, 0, W, H).data };
}

/** Distanza dal bordo della sagoma (chamfer a due passate). */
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

/** Colore dell'ologramma da un pixel: viola resta viola, verde acqua → verde Kestra, pelle e bende → luce chiara. */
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

/** Distanza di un punto da un segmento. */
function segDist(x, y, [[ax, ay], [bx, by]]) {
  const vx = bx - ax, vy = by - ay, L = vx * vx + vy * vy;
  const k = Math.max(0, Math.min(1, ((x - ax) * vx + (y - ay) * vy) / L));
  return Math.hypot(x - ax - vx * k, y - ay - vy * k);
}

/** Profilo: per ogni riga della vista frontale, centro e mezzo spessore del corpo (pixel). */
function profile(S, H) {
  const mid = new Float32Array(H), half = new Float32Array(H);
  for (let y = 0; y < H; y++) {
    const sy = Math.min(S.H - 1, Math.round(y * S.H / H));
    let l = -1, r = -1;
    for (let x = 0; x < S.W; x++) if (S.px[(sy * S.W + x) * 4 + 3] > 120) { if (l < 0) l = x; r = x; }
    if (l < 0) { mid[y] = NaN; half[y] = 0; continue; }
    mid[y] = (l + r) / 2; half[y] = (r - l) / 2;
  }
  // Il centro del corpo nel profilo: la mediana sul busto. Lisciatura su 7 righe.
  const torso = [...mid.slice(Math.round(H * 0.2), Math.round(H * 0.45))].filter(v => !Number.isNaN(v)).sort((a, b) => a - b);
  const axis = torso[Math.floor(torso.length / 2)] || S.W / 2;
  const sm = (arr) => arr.map((_, y) => { let s = 0, n = 0; for (let k = -3; k <= 3; k++) { const v = arr[y + k]; if (v !== undefined && !Number.isNaN(v)) { s += v; n++; } } return n ? s / n : 0; });
  // Nel profilo il davanti di Kestra è a destra: centro positivo = verso chi guarda.
  return { center: sm(Array.from(mid, v => (Number.isNaN(v) ? NaN : v - axis))), half: sm(Array.from(half)) };
}

/** Corpo con le ossa: gusci davanti/dietro, spessore dal profilo, pelle legata a due ossa al massimo. */
function buildBody(F, Bk, Sd) {
  const { W, H, px } = F, bp = Bk.px, UNIT = H / 2;
  const a = (p, i) => p[i * 4 + 3] > 120;
  const { d } = distance(i => a(px, i) || a(bp, i), W, H);
  const prof = profile(Sd, H);
  const front = [], back = [];
  const segs = BONES.map(b => b[3]), radii = BONES.map(b => b[4]);
  const sample = (step, side) => {
    for (let fy = 0; fy < H; fy += step) for (let fx = 0; fx < W; fx += step) {
      const jx = fx + (Math.random() - 0.5) * step, jy = fy + (Math.random() - 0.5) * step;
      const x = Math.max(0, Math.min(W - 1, Math.round(jx))), y = Math.max(0, Math.min(H - 1, Math.round(jy)));
      const i = y * W + x; if (!d[i]) continue;
      const own = side > 0 ? (a(px, i) ? px : null) : (a(bp, i) ? bp : null);
      const src = own || (a(px, i) ? px : bp);
      const { col, lum } = holo(src, i * 4);
      const edge = Math.max(0, 1 - d[i] / 2.5);
      if (lum < 0.16 && edge < 0.5 && Math.random() < 0.55) continue; // le linee d'inchiostro restano vuote
      // Spessore: quello del profilo a questa altezza, ma mai più della distanza dal bordo (braccia sottili, busto pieno).
      const T = Math.min(d[i] * 1.1, prof.half[y] || d[i]);
      const zc = Number.isFinite(prof.center[y]) ? prof.center[y] : 0;
      // Ossa più vicine (distanza divisa per il raggio): pelle divisa tra le due migliori.
      let b0 = 1, b1 = 1, n0 = 1e9, n1 = 1e9;
      for (let k = 0; k < NB; k++) {
        if (!segs[k]) continue;
        const nd = segDist(jx, jy, segs[k]) / radii[k];
        if (nd < n0) { n1 = n0; b1 = b0; n0 = nd; b0 = k; } else if (nd < n1) { n1 = nd; b1 = k; }
      }
      const e0 = Math.exp(-n0 * 5), e1 = Math.exp(-n1 * 5);
      const w0 = e0 / (e0 + e1 + 1e-9);
      // Mascella: sotto la bocca, sul viso.
      const jaw = (b0 === B.testa && jy > 40 && jy < 51 && Math.abs(jx - BODY_CX) < 10) ? (jy - 40) / 11 : 0;
      (side > 0 ? front : back).push({
        x: (jx - BODY_CX) / UNIT, y: (jy - H) / UNIT + 1, z: (zc + side * T) / UNIT,
        col, bright: (0.12 + Math.pow(lum, 1.2) * 1.25 + edge * 0.6) * (own ? 1 : 0.5), edge,
        b0, b1, w0, jaw, mouth: side > 0 ? Math.hypot(jx - BODY_CX, jy - 40) / UNIT : 9,
      });
    }
  };
  sample(1.0, 1);
  sample(1.45, -1);
  const bones = BONES.map(([, , [x, y]]) => [(x - BODY_CX) / UNIT, (y - H) / UNIT + 1, (Number.isFinite(prof.center[y]) ? prof.center[y] : 0) / UNIT]);
  return { front, back, bones };
}

/** Punti della posa col pugnale: una sola vista, guscio davanti e dietro più scuro. */
function actShells(A) {
  const { W, H, px } = A;
  const { d, max } = distance(i => px[i * 4 + 3] > 120, W, H);
  const front = [], back = [];
  for (let fy = 0; fy < H; fy += 1.4) for (let fx = 0; fx < W; fx += 1.4) {
    const x = Math.min(W - 1, Math.round(fx + (Math.random() - 0.5) * 1.4)), y = Math.min(H - 1, Math.round(fy + (Math.random() - 0.5) * 1.4));
    const i = y * W + x; if (!d[i]) continue;
    const { col, lum } = holo(px, i * 4);
    const edge = Math.max(0, 1 - d[i] / 3.5);
    if (lum < 0.13 && edge < 0.5 && Math.random() < 0.6) continue;
    const T = 0.005 + Math.sqrt(d[i] / max) * 0.19;
    const X = (x - ACT.cx) / ACT.unit, Y = (y - H) / ACT.unit + 1;
    const mouth = Math.hypot(X - (ACT.mouth[0] - ACT.cx) / ACT.unit, Y - ((ACT.mouth[1] - H) / ACT.unit + 1));
    const bright = 0.1 + Math.pow(lum, 1.3) * 1.3 + edge * 0.6;
    front.push({ x: X, y: Y, z: T, col, bright, edge, mouth });
    back.push({ x: X, y: Y, z: -T, col, bright: bright * 0.45, edge, mouth: 9 });
  }
  return { front, back };
}

/** Accoppia i punti di due pose (testa con testa, piedi con piedi). */
function pair(a, b) {
  const key = (p) => Math.round(p.y * 40) * 1000 + p.x;
  const as = [...a].sort((p, q) => key(p) - key(q)), bs = [...b].sort((p, q) => key(p) - key(q));
  return as.map((p, i) => [p, bs[Math.min(bs.length - 1, Math.floor(i * bs.length / as.length))]]);
}

function buildCloud(imgs) {
  const F = pixels(imgs.front), Bk = pixels(imgs.back), Sd = pixels(imgs.side), A = pixels(imgs.act);
  const body = buildBody(F, Bk, Sd);
  const act = actShells(A);
  const pairs = [...pair(body.front, act.front), ...pair(body.back, act.back)];
  const n = pairs.length;
  const f32 = () => new Float32Array(n);
  const c = { n, ax: f32(), ay: f32(), az: f32(), bx: f32(), by: f32(), bz: f32(), ar: f32(), ag: f32(), ab: f32(), br: f32(), bg: f32(), bb: f32(),
    abr: f32(), bbr: f32(), edge: f32(), am: f32(), bm: f32(), lane: f32(), seed: f32(), sx: f32(), sy: f32(), sz: f32(),
    b0: new Uint8Array(n), b1: new Uint8Array(n), w0: f32(), jaw: f32(), px: f32(), py: f32(), pz: f32() };
  pairs.forEach(([p, q], i) => {
    c.ax[i] = p.x; c.ay[i] = p.y; c.az[i] = p.z; c.bx[i] = q.x; c.by[i] = q.y; c.bz[i] = q.z;
    c.ar[i] = p.col[0]; c.ag[i] = p.col[1]; c.ab[i] = p.col[2]; c.br[i] = q.col[0]; c.bg[i] = q.col[1]; c.bb[i] = q.col[2];
    c.abr[i] = p.bright; c.bbr[i] = q.bright; c.edge[i] = (p.edge + q.edge) / 2; c.am[i] = p.mouth; c.bm[i] = q.mouth;
    c.b0[i] = p.b0; c.b1[i] = p.b1; c.w0[i] = p.w0; c.jaw[i] = p.jaw;
    c.lane[i] = Math.floor((p.x + 1) * 26) * 0.6180339 % 1;
    c.seed[i] = Math.random();
    const th = Math.random() * TAU, ph = Math.random() * Math.PI;
    c.sx[i] = Math.cos(th) * Math.sin(ph); c.sy[i] = Math.cos(ph) * 0.6 - 0.25; c.sz[i] = Math.sin(th) * Math.sin(ph);
  });
  c.bones = body.bones;
  c.tex = texture(A);
  return c;
}

// ------------------------------------------------------------------ Scheletro: matrici e pose

/** Rotazione Ry·Rx·Rz (prima nel piano frontale, poi avanti/indietro, poi torsione) come matrice 3×3. */
function rot(rx, ry, rz) {
  const cx = Math.cos(rx), sx = Math.sin(rx), cy = Math.cos(ry), sy = Math.sin(ry), cz = Math.cos(rz), sz = Math.sin(rz);
  const z = [cz, -sz, 0, sz, cz, 0, 0, 0, 1];          // nel piano dello schermo
  const x = [1, 0, 0, 0, cx, -sx, 0, sx, cx];          // avanti/indietro
  const y = [cy, 0, sy, 0, 1, 0, -sy, 0, cy];          // torsione
  return mul(y, mul(x, z));
}
function mul(a, b) {
  return [
    a[0] * b[0] + a[1] * b[3] + a[2] * b[6], a[0] * b[1] + a[1] * b[4] + a[2] * b[7], a[0] * b[2] + a[1] * b[5] + a[2] * b[8],
    a[3] * b[0] + a[4] * b[3] + a[5] * b[6], a[3] * b[1] + a[4] * b[4] + a[5] * b[7], a[3] * b[2] + a[4] * b[5] + a[5] * b[8],
    a[6] * b[0] + a[7] * b[3] + a[8] * b[6], a[6] * b[1] + a[7] * b[4] + a[8] * b[7], a[6] * b[2] + a[7] * b[5] + a[8] * b[8],
  ];
}
const app3 = (m, x, y, z) => [m[0] * x + m[1] * y + m[2] * z, m[3] * x + m[4] * y + m[5] * z, m[6] * x + m[7] * y + m[8] * z];

/** Angoli per osso: [rx, ry, rz]; la radice si sposta anche con tx, ty. */
function emptyPose() { return { a: Array.from({ length: NB }, () => [0, 0, 0]), tx: 0, ty: 0, jaw: 0 }; }
function add(pose, bone, rx, ry, rz, k = 1) { const v = pose.a[B[bone]]; v[0] += rx * k; v[1] += ry * k; v[2] += rz * k; }

// Durate dei gesti (secondi).
const GESTURES = { saluto: 3.2, gioia: 1.6, si: 1.2, no: 1.4, sorpresa: 1.6 };

export function createAvatar() {
  const canvas = document.createElement('canvas');
  const label = document.createElement('span');
  label.className = 'orb-label';
  const el = document.createElement('div');
  el.className = 'orb avatar';
  el.setAttribute('role', 'img');
  el.append(canvas, label);
  const ctx = canvas.getContext('2d');
  const buf = document.createElement('canvas');
  const bctx = buf.getContext('2d');
  const glow = document.createElement('canvas');
  const gctx = glow.getContext('2d');
  let img = null, data = null, u32 = null, bw = 0, bh = 0;
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  let cloud = null, mode = 'idle', raf = 0, last = 0, w = 0, hgt = 0;
  const cur = { ...MODES.idle };
  let listenAmt = 0, speakAmt = 0, thinkAmt = 0, offAmt = 0, t = 0, yaw = 0, spinV = 0.14;
  let voice = 0, voiceTo = 0, voiceNext = 0, level = 0, levelAt = -1e9;
  let glitchUntil = 0, glitchY = 0, glitchH = 0, glitchDx = 0, nextGlitch = 2;
  let tint = [40, 255, 110], tintA = 0, moodTop = '';
  let pose = 0, poseTo = 0, poseAt = -1e9;
  let dragging = false;
  const gestures = [];                                  // { kind, t0 }
  let lastWave = -1e9, lastMs = 0, lastJaw = 0, slowAvg = 0, dirty = [0, 0, 0, 0], scanPat = null;
  const ripples = [];
  const motes = [];
  const mats = Array.from({ length: NB }, () => ({ m: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [0, 0, 0] }));

  const imgs = {};
  let loaded = 0;
  for (const [k, src] of Object.entries(SRC)) {
    const im = new Image(); im.decoding = 'async';
    im.onload = () => { imgs[k] = im; if (++loaded === Object.keys(SRC).length) { try { cloud = buildCloud(imgs); gesture('saluto'); } catch (e) { cloud = null; console.warn('ologramma', e); } } };
    im.src = src;
  }

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const r = canvas.getBoundingClientRect();
    if (!r.width || !r.height) return;
    w = r.width; hgt = r.height;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(hgt * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    bw = Math.max(1, Math.round(w)); bh = Math.max(1, Math.round(hgt));
    buf.width = bw; buf.height = bh;
    glow.width = Math.max(1, Math.round(bw / 5)); glow.height = Math.max(1, Math.round(bh / 5));
    img = bctx.createImageData(bw, bh); data = img.data; u32 = new Uint32Array(data.buffer); dirty = [0, 0, 0, 0];
  }

  const toward = (v, to, k, dt) => v + (to - v) * (1 - Math.exp(-dt * k));
  const mixc = (a, b, k) => [0, 1, 2].map(i => a[i] + (b[i] - a[i]) * k);
  /** Inviluppo morbido di un gesto: entra in 0.35 s, esce negli ultimi 0.5 s. */
  const env = (g) => {
    const e = t - g.t0, D = GESTURES[g.kind];
    if (e < 0 || e > D) return 0;
    const s = (v) => v * v * (3 - 2 * v);
    return s(Math.min(1, e / 0.35)) * s(Math.min(1, (D - e) / 0.5));
  };

  function gesture(kind) {
    if (!GESTURES[kind]) return;
    if (gestures.some(g => g.kind === kind)) return;
    gestures.push({ kind, t0: t });
    if (kind === 'saluto') lastWave = t;
  }

  /** La posa di questo istante: somma di respiro, stato e gesti. */
  function animate() {
    const P = emptyPose();
    // A riposo: respiro, peso che si sposta, testa che si guarda intorno, braccia appena staccate dal corpo.
    const br = Math.sin(t * 1.7);
    add(P, 'busto', br * 0.012, Math.sin(t * 0.23) * 0.05, Math.sin(t * 0.5) * 0.015);
    add(P, 'testa', Math.sin(t * 0.6) * 0.03, Math.sin(t * 0.31) * 0.18 * Math.max(0, 1 - listenAmt - speakAmt * 0.6 - thinkAmt), Math.sin(t * 0.4) * 0.035);
    add(P, 'braccio_sx', 0, 0, -0.05 + br * 0.015); add(P, 'braccio_dx', 0, 0, 0.05 - br * 0.015);
    add(P, 'avambraccio_sx', 0.12 + Math.sin(t * 0.7) * 0.04, 0, 0); add(P, 'avambraccio_dx', 0.12 + Math.sin(t * 0.8 + 1) * 0.04, 0, 0);
    P.tx += Math.sin(t * 0.5) * 0.006;
    P.ty += br * 0.002;
    // Ascolta: testa inclinata verso di te, busto appena in avanti.
    if (listenAmt > 0.01) {
      const k = listenAmt;
      add(P, 'testa', -0.05, 0, 0.14, k); add(P, 'busto', 0.05, 0, 0, k);
      add(P, 'avambraccio_sx', 0.3, 0, 0, k); add(P, 'avambraccio_dx', 0.3, 0, 0, k);
    }
    // Pensa: mano (lato destro dell'immagine) al mento, l'altro braccio piegato sotto, sguardo di lato.
    if (thinkAmt > 0.01) {
      const k = thinkAmt;
      add(P, 'braccio_dx', 0.95, 0, 0.42, k); add(P, 'avambraccio_dx', 1.95, 0, 0.3, k); add(P, 'mano_dx', 0.3, 0, 0.2, k);
      add(P, 'braccio_sx', 0.45, 0, -0.25, k); add(P, 'avambraccio_sx', 1.35, 0, -0.55, k);
      add(P, 'testa', 0.12 + Math.sin(t * 0.9) * 0.03, 0.28, -0.1, k);
    }
    // Parla: mascella sulle sillabe, piccoli cenni, mani che accompagnano.
    if (speakAmt > 0.01) {
      const k = speakAmt;
      P.jaw += voice * k;
      add(P, 'testa', -voice * 0.06 + Math.sin(t * 2.1) * 0.03, Math.sin(t * 0.7) * 0.08, Math.sin(t * 1.3) * 0.04, k);
      add(P, 'braccio_sx', 0.2 + Math.sin(t * 1.1) * 0.08, 0, -0.08, k); add(P, 'avambraccio_sx', 0.55 + Math.sin(t * 1.3) * 0.35, 0, -0.15, k);
      add(P, 'braccio_dx', 0.15 + Math.sin(t * 0.9 + 2) * 0.08, 0, 0.08, k); add(P, 'avambraccio_dx', 0.45 + Math.sin(t * 1.1 + 2) * 0.35, 0, 0.15, k);
      add(P, 'mano_sx', 0, 0, Math.sin(t * 2.3) * 0.15, k); add(P, 'mano_dx', 0, 0, Math.sin(t * 2.1 + 1) * 0.15, k);
    }
    // Gesti a tempo.
    for (let i = gestures.length - 1; i >= 0; i--) {
      const g = gestures[i], e = env(g), s = t - g.t0;
      if (s > GESTURES[g.kind]) { gestures.splice(i, 1); continue; }
      if (g.kind === 'saluto') {
        // Braccio (lato sinistro dell'immagine) alzato di lato, avambraccio in su, la mano oscilla.
        add(P, 'braccio_sx', 0.2, 0, 1.25, e); add(P, 'avambraccio_sx', 0.1, 0, 1.4 + Math.sin(s * 9) * 0.32, e);
        add(P, 'mano_sx', 0, 0, Math.sin(s * 9 + 0.6) * 0.22, e);
        add(P, 'testa', 0.04, -0.12, 0.1, e); add(P, 'busto', 0, 0, -0.04, e);
      } else if (g.kind === 'gioia') {
        P.ty -= Math.abs(Math.sin(s * 7)) * 0.035 * e;
        add(P, 'braccio_sx', 0.3, 0, 0.38, e); add(P, 'braccio_dx', 0.3, 0, -0.38, e);
        add(P, 'avambraccio_sx', 0.5, 0, 0.9, e); add(P, 'avambraccio_dx', 0.5, 0, -0.9, e);
        add(P, 'testa', 0.12, 0, 0, e);
      } else if (g.kind === 'si') {
        add(P, 'testa', -Math.abs(Math.sin(s * 8)) * 0.16, 0, 0, e);
      } else if (g.kind === 'no') {
        add(P, 'testa', 0, Math.sin(s * 10) * 0.32, 0, e);
      } else if (g.kind === 'sorpresa') {
        add(P, 'busto', -0.1, 0, 0, e); P.ty -= 0.01 * e;
        add(P, 'braccio_sx', 0.5, 0, 0.3, e); add(P, 'braccio_dx', 0.5, 0, -0.3, e);
        add(P, 'avambraccio_sx', 1.5, 0, 0.2, e); add(P, 'avambraccio_dx', 1.5, 0, -0.2, e);
        add(P, 'testa', 0.12, 0, 0, e);
      }
    }
    return P;
  }

  /** Matrici del mondo per ogni osso (il padre viene sempre prima del figlio). */
  function solve(P) {
    const J = cloud.bones;
    for (let k = 0; k < NB; k++) {
      const [rx, ry, rz] = P.a[k];
      const m = rot(rx, ry, rz), p = J[k];
      const rp = app3(m, p[0], p[1], p[2]);
      const tl = [p[0] - rp[0], p[1] - rp[1], p[2] - rp[2]];
      if (k === 0) { tl[0] += P.tx; tl[1] += P.ty; }
      const par = BONES[k][1];
      if (par < 0) { mats[k].m = m; mats[k].t = tl; continue; }
      const pm = mats[par];
      const tt = app3(pm.m, tl[0], tl[1], tl[2]);
      mats[k].m = mul(pm.m, m); mats[k].t = [tt[0] + pm.t[0], tt[1] + pm.t[1], tt[2] + pm.t[2]];
    }
  }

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
    thinkAmt = toward(thinkAmt, mode === 'thinking' ? 1 : 0, 2.5, dt);
    offAmt = toward(offAmt, mode === 'off' ? 1 : 0, 2, dt);

    if (poseTo === 1 && now - poseAt > POSE_BACK_S * 1000) { poseTo = 0; poseAt = now; }
    pose += Math.sign(poseTo - pose) * Math.min(Math.abs(poseTo - pose), dt * 1000 / POSE_MS);

    // Rotazione: a riposo gira tutta intorno; quando ascolta, pensa, parla o fa un gesto si volta verso di te.
    if (!dragging) {
      const face = (mode !== 'idle' && mode !== 'off') || pose > 0.02 || gestures.length > 0;
      if (face) {
        const home = Math.round(yaw / TAU) * TAU + Math.sin(t * 0.4) * (pose > 0.5 ? 0.3 : 0.1);
        yaw = toward(yaw, home, 2.4, dt); spinV = 0;
      } else {
        spinV = toward(spinV, target.spin, 1.5, dt);
        yaw += spinV * dt * slow;
      }
    }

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
    const tStart = performance.now();
    const AP = animate();
    solve(AP);
    const jawOpen = AP.jaw * 0.022; lastJaw = jawOpen;

    const S = Math.min(hgt * 0.44, w * 0.5);
    const cx = w / 2, feetY = hgt * 0.47 + S, cy = feetY - S;
    const cs = Math.cos(yaw), sn = Math.sin(yaw), FOV = 3.2;
    const flicker = 1 - cur.flick * (Math.random() * 0.6 + (Math.sin(t * 37) > 0.97 ? 1.5 : 0)) - offAmt * 0.2;
    const G = cur.glow * flicker;
    const scanY = ((t * (0.35 + thinkAmt * 0.9)) % 1.6) * 2 - 1.3;
    const listenWave = ((t * 0.8) % 1.4) * 2 - 1.2;
    if (t > nextGlitch) { glitchUntil = t + 0.06 + Math.random() * 0.08; glitchY = Math.random() * 2 - 1; glitchH = 0.02 + Math.random() * 0.06; glitchDx = (Math.random() - 0.5) * 0.08; nextGlitch = t + 1.5 + Math.random() * (thinkAmt > 0.5 ? 1.5 : 5); }
    const glitching = t < glitchUntil;
    for (const rp of ripples) rp.r += dt * 1.6;
    while (ripples.length && ripples[0].r > 2.2) ripples.shift();

    // Si pulisce e si ridisegna solo il riquadro dove c'è la figura (molto meno lavoro della tela intera).
    for (let y = dirty[1]; y < dirty[3]; y++) u32.fill(0, y * bw + dirty[0], y * bw + dirty[2]);
    let mx0 = bw, my0 = bh, mx1 = 0, my1 = 0;
    const tr = tint[0], tg = tint[1], tb = tint[2], tk = tintA * 0.25;
    const moving = pose > 0.001 && pose < 0.999;
    const P = pose;
    const M = mats;
    // Qualità adattiva: se il telefono fatica, si disegna un punto su due (più luminoso), così resta fluida.
    const stride = slowAvg > 14 ? 2 : 1, boost = stride === 2 ? 1.45 : 1;
    for (let i = (t * 60 | 0) % stride; i < c.n; i += stride) {
      // Corpo con le ossa (fino a due ossa per punto).
      let x = 0, y = 0, z = 0, k = P;
      if (P < 0.999) {
        const rx = c.ax[i], ry = c.ay[i] + c.jaw[i] * jawOpen, rz = c.az[i];
        const A0 = M[c.b0[i]], m0 = A0.m, t0 = A0.t, w0 = c.w0[i];
        x = m0[0] * rx + m0[1] * ry + m0[2] * rz + t0[0];
        y = m0[3] * rx + m0[4] * ry + m0[5] * rz + t0[1];
        z = m0[6] * rx + m0[7] * ry + m0[8] * rz + t0[2];
        if (w0 < 0.95) {
          const A1 = M[c.b1[i]], m1 = A1.m, t1 = A1.t, w1 = 1 - w0;
          x = x * w0 + (m1[0] * rx + m1[1] * ry + m1[2] * rz + t1[0]) * w1;
          y = y * w0 + (m1[3] * rx + m1[4] * ry + m1[5] * rz + t1[1]) * w1;
          z = z * w0 + (m1[6] * rx + m1[7] * ry + m1[8] * rz + t1[2]) * w1;
        }
        // Cambio di posa: ogni particella parte con un piccolo ritardo, vola via e si ricompone.
        if (moving) {
          k = Math.max(0, Math.min(1, P * 1.6 - c.seed[i] * 0.6));
          k = k * k * (3 - 2 * k);
          const fly = Math.sin(Math.PI * k) * 0.38;
          x += (c.bx[i] - x) * k + c.sx[i] * fly;
          y += (c.by[i] - y) * k + c.sy[i] * fly;
          z += (c.bz[i] - z) * k + c.sz[i] * fly;
        }
      } else { x = c.bx[i]; y = c.by[i]; z = c.bz[i]; k = 1; }
      c.px[i] = x; c.py[i] = y; c.pz[i] = z;
      if (glitching && Math.abs(y - glitchY) < glitchH) x += glitchDx;
      const xr = x * cs + z * sn, zr = -x * sn + z * cs;
      const p = FOV / (FOV - zr);
      const sx = (cx + xr * S * p) | 0, sy = (cy + y * S * p) | 0;
      if (sx < 0 || sy < 0 || sx >= bw - 1 || sy >= bh - 1) continue;
      if (sx < mx0) mx0 = sx; if (sx > mx1) mx1 = sx; if (sy < my0) my0 = sy; if (sy > my1) my1 = sy;
      let b = c.abr[i] + (c.bbr[i] - c.abr[i]) * k;
      if (zr < 0) b *= 0.55;                              // i punti di là si vedono attraverso, più tenui
      b += c.edge[i] * (0.3 + Math.abs(sn) * 0.8);
      const dy = y - scanY; b += Math.exp(-dy * dy * 220) * 1.1;
      if (listenAmt > 0.01) { const dl = y + listenWave; b += listenAmt * Math.exp(-dl * dl * 60) * 0.9; }
      if (thinkAmt > 0.01) {
        const f = (c.lane[i] * 7 - y * 2.2 - t * 1.8) % 1;
        const ff = f < 0 ? f + 1 : f;
        b += thinkAmt * (ff < 0.12 ? (0.12 - ff) * 14 : 0);
      }
      if (speakAmt > 0.01) {
        const dm = c.am[i] + (c.bm[i] - c.am[i]) * k;
        b += speakAmt * voice * (Math.exp(-dm * dm * 260) * 1.1 + 0.08);
        for (const rp of ripples) { const dd = dm - rp.r; b += speakAmt * rp.a * Math.exp(-dd * dd * 300) * (1 - rp.r / 2.2) * 0.6; }
      }
      if (moving) b += Math.sin(Math.PI * k) * 0.8;
      b *= 0.82 + 0.18 * Math.sin(t * 6 + c.seed[i] * 40);
      b *= G * (0.7 + p * 0.3);
      if (b < 0.04) continue;
      let r = c.ar[i] + (c.br[i] - c.ar[i]) * k, g = c.ag[i] + (c.bg[i] - c.ag[i]) * k, bl = c.ab[i] + (c.bb[i] - c.ab[i]) * k;
      if (thinkAmt > 0.01) { const q = thinkAmt * 0.3; r += (VIOLET[0] - r) * q; g += (VIOLET[1] - g) * q; bl += (VIOLET[2] - bl) * q; }
      if (tk > 0.01) { r += (tr - r) * tk; g += (tg - g) * tk; bl += (tb - bl) * tk; }
      const a = Math.min(1.4, b) * 0.34 * boost;
      const o = (sy * bw + sx) * 4;
      data[o] += r * a; data[o + 1] += g * a; data[o + 2] += bl * a; data[o + 3] += 255 * Math.min(1, a * 1.3);
      data[o + 4] += r * a * 0.5; data[o + 5] += g * a * 0.5; data[o + 6] += bl * a * 0.5; data[o + 7] += 255 * Math.min(1, a * 0.8);
    }
    // Riquadro di questo fotogramma unito al precedente (che va cancellato anche sulla tela).
    const nd = mx1 >= mx0 ? [Math.max(0, mx0 - 2), Math.max(0, my0 - 2), Math.min(bw, mx1 + 3), Math.min(bh, my1 + 2)] : [0, 0, 0, 0];
    const ux0 = Math.min(nd[0], dirty[0] || nd[0]), uy0 = Math.min(nd[1], dirty[1] || nd[1]);
    const ux1 = Math.max(nd[2], dirty[2]), uy1 = Math.max(nd[3], dirty[3]);
    if (ux1 > ux0 && uy1 > uy0) bctx.putImageData(img, 0, 0, ux0, uy0, ux1 - ux0, uy1 - uy0);
    dirty = nd;

    const footW = S * 0.32;
    const tc = mixc([57, 255, 120], tint, tintA * 0.6).map(Math.round).join(',');
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    // Nella posa col pugnale il disegno stesso, tenue, sotto i punti (si vede di fronte, sparisce di profilo).
    const texA = 0.3 * G * cs * cs * Math.max(0, P * 2 - 1) ** 2;
    if (texA > 0.02) {
      const pm = FOV / (FOV - 0.1);
      ctx.globalAlpha = texA;
      ctx.save();
      ctx.translate(cx + 0.1 * Math.sign(cs) * sn * S * pm, feetY);
      ctx.scale(cs * pm * S / ACT.unit, pm * S / ACT.unit);
      ctx.drawImage(c.tex, -ACT.cx, -c.tex.height);
      ctx.restore();
    }
    gctx.clearRect(0, 0, glow.width, glow.height);
    if (ux1 > ux0 && uy1 > uy0) {
      const gx = glow.width / bw, gy = glow.height / bh;
      gctx.drawImage(buf, ux0, uy0, ux1 - ux0, uy1 - uy0, ux0 * gx, uy0 * gy, (ux1 - ux0) * gx, (uy1 - uy0) * gy);
    }
    ctx.globalAlpha = 0.9;
    ctx.drawImage(glow, 0, 0, w, hgt);
    ctx.globalAlpha = 1;
    ctx.drawImage(buf, 0, 0, w, hgt);

    // Piattaforma del proiettore.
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

    // Particelle che si staccano dal corpo (da dove è adesso) e salgono.
    const want = (reduced ? 10 : 46) + thinkAmt * 40 + (moving ? 60 : 0);
    while (motes.length < want) {
      const j = (Math.random() * c.n) | 0;
      motes.push({ x: c.px[j], y: c.py[j], z: c.pz[j], vy: -(0.05 + Math.random() * 0.14), vx: (Math.random() - 0.5) * 0.03, life: 0, max: 1.5 + Math.random() * 2.5, violet: c.ar[j] > 150 && c.ag[j] < 150 });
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

    // Linee di scansione: un motivo disegnato una volta sola, fatto scorrere.
    if (!scanPat) { const sc = document.createElement('canvas'); sc.width = 4; sc.height = 3; const sg = sc.getContext('2d'); sg.fillStyle = 'rgb(5,2,10)'; sg.fillRect(0, 0, 4, 1); scanPat = sc; }
    ctx.save();
    ctx.globalAlpha = 0.22 + offAmt * 0.2;
    ctx.translate(0, (t * 12) % 3);
    ctx.fillStyle = ctx.createPattern(scanPat, 'repeat');
    ctx.fillRect(0, -3, w, hgt + 3);
    ctx.restore();
    lastMs = performance.now() - tStart;
    slowAvg += (lastMs * (slowAvg > 14 ? 1.6 : 1) - slowAvg) * 0.05; // con un punto su due il costo pieno è circa 1,6 volte
  }

  function start() { if (!raf) { last = performance.now(); raf = requestAnimationFrame(frame); } }
  function stop() { cancelAnimationFrame(raf); raf = 0; }
  new ResizeObserver(() => resize()).observe(canvas);
  document.addEventListener('visibilitychange', () => (document.hidden ? stop() : el.isConnected && start()));

  // Dito: trascinare la gira; un tocco la fa salutare; tenere premuto cambia posa (pugnale ↔ in piedi).
  let px0 = null, moved = 0, downAt = 0;
  canvas.addEventListener('pointerdown', (e) => { px0 = e.clientX; moved = 0; downAt = performance.now(); dragging = true; });
  canvas.addEventListener('pointermove', (e) => {
    if (px0 === null) return;
    const dx = e.clientX - px0; moved += Math.abs(dx); px0 = e.clientX;
    yaw += dx / 120;
  });
  const up = () => {
    if (px0 !== null && moved < 6) {
      if (performance.now() - downAt > 450) setPose(poseTo ? 0 : 1);
      else if (poseTo) setPose(0);
      else gesture('saluto');
    }
    px0 = null; dragging = false;
  };
  canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', () => { px0 = null; dragging = false; });
  canvas.addEventListener('pointerleave', () => { px0 = null; dragging = false; });

  function setPose(v) { poseTo = v ? 1 : 0; poseAt = performance.now(); }

  function setState(next) {
    if (!MODES[next]) next = 'idle';
    if (next !== mode) {
      if (next === 'thinking') nextGlitch = t;
      // Quando la chiami ti saluta (al massimo una volta al minuto); quando inizia a rispondere fa un cenno.
      if (next === 'listening' && t - lastWave > 60) gesture('saluto');
      if (next === 'speaking') gesture('si');
    }
    mode = next;
    el.dataset.state = next;
    label.textContent = MODES[next].label;
    el.setAttribute('aria-label', 'Kestra (ologramma): ' + MODES[next].label.toLowerCase());
  }
  setState('idle');

  return {
    el, setState,
    setLevel(v) { level = Math.max(0, Math.min(1, Number(v) || 0)); levelAt = performance.now(); },
    /** Umore: colora appena luce e punti; se cambia l'emozione principale reagisce col corpo. */
    setTint(rgb, amount, list = []) {
      tint = rgb.map(v => Math.round(v)); tintA = Math.max(0, Math.min(1, Number(amount) || 0));
      const top = list[0] && list[0].w > 0.45 ? list[0].rgb : null;
      const key = top ? String(top) : '';
      if (key && moodTop && key !== moodTop && tintA > 0.3) {
        // Rabbia/tensione (rosso magenta) → no con la testa; gioia (azzurro) → saltello; confusione (arancio) → sorpresa.
        const [r, g, b] = top;
        gesture(b > 200 && r < 120 ? 'gioia' : r > 200 && g < 80 ? 'no' : r > 200 ? 'sorpresa' : 'si');
      }
      if (key) moodTop = key;
    },
    /** Posa: 'piedi' o 'azione' (col pugnale). */
    setPose(name) { setPose(name === 'azione'); },
    /** Gesto: 'saluto', 'gioia', 'si', 'no', 'sorpresa'. */
    gesture,
    /** Stato interno per le prove e la diagnostica: punti, gesti in corso, apertura della bocca, mano alzata. */
    stats() {
      if (!cloud) return { pronta: false };
      let hand = null;
      // Mano del saluto: il punto più alto tra quelli legati alla mano (lato sinistro dell'immagine).
      for (let i = 0; i < cloud.n; i++) if (cloud.b0[i] === B.mano_sx && cloud.w0[i] > 0.9 && (hand === null || cloud.py[i] < hand)) hand = cloud.py[i];
      let head = null;
      for (let i = 0; i < cloud.n; i++) if (cloud.b0[i] === B.testa && (head === null || cloud.py[i] < head)) head = cloud.py[i];
      return { pronta: true, punti: cloud.n, gesti: gestures.map(g => g.kind), stato: mode, posa: pose, voce: voice, bocca: lastJaw, qualita: slowAvg > 14 ? 'ridotta' : 'piena', manoSx: hand, testa: head, ultimoFotogramma: lastMs };
    },
    sync() { if (el.isConnected && !document.hidden) { resize(); start(); } else stop(); },
  };
}
