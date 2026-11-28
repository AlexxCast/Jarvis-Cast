// Il busto di Kestra (Alessio, 28/11/2026): stile del video di riferimento (una figura fatta di linee di livello
// luminose, blu elettrico, col volto che brucia d'ambra dall'interno, capelli di particelle e venature d'oro sul
// collo), ma con le fattezze di Kestra dalla sua scheda del personaggio: taglio corto e sbarazzino con la frangia
// che scende di lato, ciocche petrolio e viola, orecchini sull'orecchio, collo alto, spallaccio d'armatura sulla
// spalla destra, mantello viola dietro le spalle, fasce sul petto. Il volto ha il suo rilievo (naso, zigomi, labbra
// piene, mento) disegnato dalle stesse linee che ci passano sopra, come in una mappa topografica.
// Stesse funzioni della sfera (setState, setLevel, setTint, sync...), così l'app li scambia senza altro codice.
// Stati: in attesa respira; in ascolto gli anelli arrivano verso di lei e piega appena la testa; pensando le
// venature si accendono a impulsi e le particelle le girano attorno; parlando le linee del volto vibrano con la
// voce, la bocca si apre e gli anelli partono da lei.

const MODES = {
  idle:      { glow: 0.75, label: 'Pronta' },
  listening: { glow: 0.95, label: 'In ascolto' },
  thinking:  { glow: 1,    label: 'Sto pensando' },
  speaking:  { glow: 1,    label: 'Sto parlando' },
  off:       { glow: 0.4,  label: 'Ascolto spento' },
};

const BLUE = [40, 150, 255];
const ICE = [150, 215, 255];
const AMBER = [255, 150, 40];
const GOLD = [255, 190, 90];
const TEAL = [40, 215, 190];
const PURPLE = [165, 80, 255];
const VIOLET = [150, 60, 220];
const STEEL = [170, 195, 235];
const CREAM = [235, 225, 200];

const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const lerp = (a, b, t) => a + (b - a) * t;
const mixc = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const rgba = (c, a) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${clamp(a).toFixed(3)})`;
const gauss = (x, s) => Math.exp(-(x * x) / (2 * s * s));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };

/** Numeri pseudo-casuali ripetibili: il busto è sempre lo stesso a ogni apertura. */
function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// Misure della figura in "unità figura" (1 = circa l'altezza utile del riquadro). Origine al centro dello schermo.
const HEAD = { cy: -0.2, rx: 0.19, ry: 0.27, depth: 1.18 };  // testa: ellissoide ovale, un po' più profonda che larga
const PITCH = 0.2;          // la guardiamo appena dall'alto: le linee di livello curvano verso il basso al centro
const NECK_TOP = 0.0, NECK_BASE = 0.2;

/** Mezza larghezza della testa alla quota v (-1 cima, +1 punta del mento): ovale, zigomi pieni, mascella che si
 *  stringe verso un mento appena appuntito (come nel primo piano di Kestra). */
function headHalfW(v) {
  const base = Math.sqrt(Math.max(0, 1 - v * v));
  const jaw = v > 0.2 ? 1 - 0.3 * Math.pow((v - 0.2) / 0.8, 1.25) : 1;
  const cheek = 1 + 0.035 * gauss(v - 0.18, 0.18);
  return HEAD.rx * base * jaw * cheek;
}

/** Rilievo del volto (in frazione del raggio) nel punto th (angolo attorno alla testa, 0 = davanti) e v (quota).
 *  jaw 0..1 = bocca aperta mentre parla. */
function faceRelief(th, v, jaw) {
  if (Math.abs(th) > 1.4) return 0;
  let b = 0;
  // Naso: dorso sottile che cresce fino alla punta, poi rientra sotto.
  if (v > -0.12 && v < 0.5) {
    const along = clamp((v + 0.12) / 0.52);
    const cut = v > 0.4 ? gauss(v - 0.4, 0.035) : 1;
    b += (0.02 + 0.14 * along * along) * gauss(th, 0.06 + 0.06 * along) * cut;
  }
  b += 0.045 * (gauss(th - 0.16, 0.055) + gauss(th + 0.16, 0.055)) * gauss(v - 0.4, 0.04);   // ali del naso
  for (const s of [-1, 1]) {
    b -= 0.075 * gauss(th - s * 0.37, 0.13) * gauss(v - 0.08, 0.075);        // orbite
    b += 0.04 * gauss(th - s * 0.37, 0.075) * gauss(v - 0.09, 0.035);        // occhi a mandorla
    b += 0.045 * gauss(th - s * 0.4, 0.2) * gauss(v + 0.07, 0.035);          // arcate (sopracciglia)
    b += 0.045 * gauss(th - s * 0.62, 0.15) * gauss(v - 0.27, 0.1);          // zigomi alti
  }
  const open = jaw * 0.07;
  b += 0.06 * gauss(th, 0.21) * gauss(v - 0.555, 0.033);                     // labbro superiore (pieno)
  b += 0.07 * gauss(th, 0.19) * gauss(v - (0.65 + open), 0.04);              // labbro inferiore (più pieno)
  b -= (0.03 + jaw * 0.1) * gauss(th, 0.2) * gauss(v - (0.6 + open * 0.5), 0.012 + open * 0.35); // rima della bocca
  b += 0.05 * gauss(th, 0.2) * gauss(v - 0.87, 0.07);                        // mento
  return b;
}

/** Ciocche dei capelli di Kestra: corti e spettinati, frangia lunga che scende di lato sulla fronte (sopra
 *  l'occhio sinistro di chi guarda), lati più corti fino all'orecchio, punte in su sulla nuca. Petrolio con
 *  ciocche viola. Ogni ciocca è una curva sulla testa con la punta che si stacca. */
function buildHair(rand) {
  const strands = [];
  const add = (n, f) => { for (let i = 0; i < n; i++) strands.push(f(i / Math.max(1, n - 1))); };
  const col = () => (rand() < 0.36 ? mixc(PURPLE, VIOLET, rand()) : mixc(TEAL, [60, 170, 230], rand() * 0.5));
  // calotta: ciocche che partono dal vortice in cima e ricadono sulla testa, con la punta che si stacca
  add(130, () => {
    const th0 = (rand() - 0.5) * 2 * Math.PI, v0 = -0.99 + rand() * 0.2;
    return { th0, v0, th1: th0 + (rand() - 0.5) * 0.5 + 0.25, v1: v0 + 0.3 + rand() * 0.3,
      lift0: 0.07, lift1: 0.1 + rand() * 0.14, flick: 0.08 + rand() * 0.14, bend: (rand() - 0.5) * 0.3, c: col(), w: 0.9 };
  });
  // ciuffi spettinati che danno volume sopra
  add(50, () => {
    const th0 = (rand() - 0.5) * 2.6, v0 = -0.97 + rand() * 0.25;
    return { th0, v0, th1: th0 + (rand() - 0.5) * 0.6, v1: v0 + 0.12 + rand() * 0.12,
      lift0: 0.1, lift1: 0.22 + rand() * 0.2, flick: 0.1, bend: 0, c: col(), w: 0.8 };
  });
  // frangia lunga: dalla riga (a destra di chi guarda) attraversa la fronte e scende fino allo zigomo opposto
  add(70, (t) => {
    const th0 = lerp(-0.1, 0.75, t) + (rand() - 0.5) * 0.15, v0 = -0.92 + rand() * 0.1;
    return { th0, v0, th1: lerp(-1.15, -0.3, t) + (rand() - 0.5) * 0.2, v1: lerp(0.12, -0.38, t) + (rand() - 0.5) * 0.1,
      lift0: 0.08, lift1: 0.07 + rand() * 0.05, flick: 0.05 + rand() * 0.06, bend: 0.25 + rand() * 0.15, c: col(), w: 1 };
  });
  // lati: ciocche corte fino all'orecchio, punte aperte verso fuori
  for (const s of [-1, 1]) add(44, () => {
    const th0 = s * (0.85 + rand() * 0.75), v0 = -0.75 + rand() * 0.3;
    return { th0, v0, th1: th0 - s * 0.08 + s * rand() * 0.15, v1: lerp(0.0, 0.28, rand()) - (s > 0 ? 0.1 : 0),
      lift0: 0.07, lift1: 0.09 + rand() * 0.08, flick: 0.1 + rand() * 0.12, bend: s * 0.1, c: col(), w: 0.85 };
  });
  for (const s of strands) { s.phase = rand() * 6.28; s.jit = Array.from({ length: 16 }, () => [(rand() - 0.5) * 0.012, (rand() - 0.5) * 0.012]); }
  return strands;
}

/** Venature d'oro sul collo e sul petto (come nel video): alberi che scendono dal mento ramificandosi. */
function buildVeins(rand) {
  const segs = [];
  const grow = (x, y, ang, len, depth) => {
    let px = x, py = y;
    const steps = 5 + (rand() * 4 | 0);
    for (let i = 0; i < steps; i++) {
      ang += (rand() - 0.5) * 0.45 - ang * (depth ? 0.05 : 0.35);
      const nx = px + Math.sin(ang) * len, ny = py + Math.cos(ang) * len;
      segs.push({ x0: px, y0: py, x1: nx, y1: ny, d: depth, off: segs.length });
      px = nx; py = ny;
      if (depth < 3 && py > 0.15 && rand() < 0.3) grow(px, py, ang + (rand() < 0.5 ? -1 : 1) * (0.4 + rand() * 0.4), len * 0.75, depth + 1);
    }
  };
  for (const x of [-0.035, -0.012, 0.012, 0.035]) grow(x * 1.4, 0.06, (x < 0 ? -1 : 1) * 0.05, 0.03, 0);
  return segs;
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

  const rand = rng(20261128);
  const hair = buildHair(rand);
  const veins = buildVeins(rand);
  // particelle che si staccano dai capelli e salgono (la "polvere" luminosa del video)
  let fuzz = [];
  // anelli: in ascolto arrivano verso di lei, parlando partono da lei
  let rings = [];
  // l'apparizione: le particelle girano a spirale dal nucleo sul petto e compongono la figura
  let intro = reduced ? 1 : 0;
  const swirl = Array.from({ length: 420 }, () => ({ a: rand() * 6.28, r: rand(), s: 0.6 + rand() * 0.8, h: rand() }));

  let mode = 'idle', w = 0, hgt = 0, S = 1, ox = 0, oy = 0, raf = 0, last = 0, t = 0;
  let glow = MODES.idle.glow;
  let listenAmt = 0, speakAmt = 0, thinkAmt = 0;
  let voice = 0, voiceTo = 0, voiceNext = 0, level = 0, levelAt = -1e9;
  let yaw = 0, yawTo = 0, roll = 0, nod = 0, dragYaw = 0, greet = 0;
  let tint = AMBER, tintTo = AMBER, tintAmt = 0;
  let quality = 1, slowFrames = 0;
  const bloom = [[document.createElement('canvas'), 3, 0.45], [document.createElement('canvas'), 8, 0.75]];

  const P = (x, y) => [ox + x * S, oy + y * S];

  /** Punto 3D sulla testa (con rilievo e capelli staccati di "lift"), già ruotato e proiettato sullo schermo. */
  function headPoint(th, v, lift, jaw) {
    const vv = clamp(v, -1, 1);
    const a = headHalfW(vv), c = a * HEAD.depth;
    const r = 1 + faceRelief(th, vv, jaw);
    // normale approssimata: i capelli si staccano dalla testa lungo la normale (anche dalla cima)
    const lat = Math.asin(clamp(vv, -1, 1)), cl = Math.cos(lat), L = lift * HEAD.rx;
    let X = a * r * Math.sin(th) + Math.sin(th) * cl * L;
    let Y = vv * HEAD.ry + Math.sin(lat) * L * 1.15;
    let Z = c * r * Math.cos(th) + Math.cos(th) * cl * L;
    if (v < -1) Y += (v + 1) * HEAD.ry;     // punte oltre la cima
    // girata della testa (yaw) e cenno (nod)
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    const X1 = X * cy + Z * sy, Z1 = -X * sy + Z * cy;
    const cn = Math.cos(nod), sn = Math.sin(nod);
    const Y1 = Y * cn - Z1 * sn, Z2 = Y * sn + Z1 * cn;
    // proiezione: vista appena dall'alto + inclinazione (roll) attorno al collo
    // il rilievo del volto piega le linee come in una mappa topografica (esagerato apposta, si legge meglio)
    let sx = X1, sy2 = HEAD.cy + Y1 + Z2 * PITCH + (r - 1) * HEAD.rx * 1.3 * Math.max(0, Math.cos(th));
    const px = 0, py = NECK_TOP + 0.02, cr = Math.cos(roll), sr = Math.sin(roll);
    const dx = sx - px, dy = sy2 - py;
    sx = px + dx * cr - dy * sr; sy2 = py + dx * sr + dy * cr;
    return { x: sx, y: sy2, z: Z2 / c };
  }

  // ---------- disegno ----------
  function strokePath(pts, color, alpha, width) {
    if (pts.length < 2) return;
    ctx.beginPath();
    ctx.moveTo(ox + pts[0][0] * S, oy + pts[0][1] * S);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(ox + pts[i][0] * S, oy + pts[i][1] * S);
    const lw = Math.max(0.6, S * 0.0019) * width;
    ctx.strokeStyle = rgba(color, alpha * 0.18); ctx.lineWidth = lw * 3.6; ctx.stroke();
    ctx.strokeStyle = rgba(color, alpha); ctx.lineWidth = lw; ctx.stroke();
  }
  /** Rivela la figura dal basso in alto durante l'apparizione. */
  const reveal = (y) => (intro >= 1 ? 1 : smooth(0, 0.18, y - (0.7 - intro * 1.55)));

  function drawCape(sway) {
    // mantello viola: drappeggio dietro le spalle che segue il contorno, staccato di poco e sempre più largo in basso
    const n = Math.round(7 * quality + 3);
    for (const sd of [-1, 1]) for (let k = 0; k < n; k++) {
      const f = (k + 1) / n;
      const pts = RIGHT.filter(([x]) => x > 0.2).map(([x, y], i, arr) => {
        const u = i / (arr.length - 1);
        const out = 0.012 + f * 0.05 + u * u * f * 0.12;
        return [sd * (x + out + Math.sin(u * 5 + t * 0.8 + k) * 0.004 * u * sway), y - 0.01 + out * 0.35 + u * f * 0.04];
      });
      strokePath(pts, mixc(VIOLET, PURPLE, f * 0.6), (0.5 - 0.3 * f) * glow * reveal(0.45), 1);
    }
  }

  function bodyOutline() {
    // contorno destro (spalla di Kestra a sinistra di chi guarda: lì c'è lo spallaccio)
    return [[0.112, NECK_BASE - 0.01], [0.22, 0.245], [0.36, 0.28], [0.5, 0.31], [0.6, 0.37], [0.65, 0.47], [0.67, 0.58], [0.675, 0.7]];
  }
  function catmull(pts, n = 6) {
    const out = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
      for (let j = 0; j < n; j++) {
        const u = j / n, u2 = u * u, u3 = u2 * u;
        out.push([0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * u + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * u2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * u3),
          0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * u + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * u2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * u3)]);
      }
    }
    out.push(pts[pts.length - 1]);
    return out;
  }
  const RIGHT = catmull(bodyOutline());
  const RAW = bodyOutline();
  const BODY = catmull([...RAW.slice().reverse().map(([x, y]) => [-x, y]), [0, NECK_BASE + 0.035], ...RAW], 7);

  function drawTorso(breath) {
    // linee concentriche del petto e delle spalle (come nel video): copie del contorno che si stringono verso un
    // punto sotto il petto, così al centro scendono a U sotto il collo.
    const n = Math.round(30 * quality + 6);
    const F = [0, 1.25];
    for (let k = 0; k < n; k++) {
      const s = 1 - k * (0.62 / n) - breath * 0.004 * (k / n);
      const pts = [];
      for (const [x, y] of BODY) {
        const yy = F[1] + (y - F[1]) * s;
        if (yy > 0.7) { if (pts.length > 1) { strokePath(pts, mixc(BLUE, ICE, k === 0 ? 0.6 : 0), (k === 0 ? 0.95 : 0.42 - 0.2 * k / n) * glow * reveal(yy), k === 0 ? 1.5 : 0.85); } pts.length = 0; continue; }
        pts.push([x * s * (1 + 0.04 * (1 - s)), yy]);
      }
      if (pts.length > 1) strokePath(pts, mixc(BLUE, ICE, k === 0 ? 0.6 : 0), (k === 0 ? 0.95 : 0.42 - 0.2 * k / n) * glow * reveal(0.3), k === 0 ? 1.5 : 0.85);
    }
    // fasce incrociate sul petto (bende di Kestra)
    for (let b = 0; b < 2; b++) for (let l = 0; l < 3; l++) {
      const pts = [];
      for (let i = 0; i <= 16; i++) {
        const u = i / 16, x = lerp(-0.4, 0.4, u);
        const y = (b ? lerp(0.56, 0.5, u) : lerp(0.5, 0.57, u)) + l * 0.012 + Math.sin(u * 3.1) * 0.025;
        pts.push([x, y]);
      }
      strokePath(pts, CREAM, 0.16 * glow * reveal(0.4), 0.75);
    }
    // scollo a goccia sotto il colletto
    strokePath([[0, 0.29], [0.035, 0.34], [0, 0.4], [-0.035, 0.34], [0, 0.29]], ICE, 0.45 * glow * reveal(0.25), 0.9);
  }

  function drawPauldron() {
    // spallaccio d'armatura sulla spalla destra di Kestra (a sinistra di chi guarda): quattro lamine curve
    // sovrapposte che abbracciano la spalla, con un rivetto ciascuna
    const seg = RIGHT.filter(([x, y]) => x > 0.3 && y < 0.52);
    for (let i = 0; i < 4; i++) {
      const pts = seg.map(([x, y], j, arr) => {
        const u = j / Math.max(1, arr.length - 1);
        return [-(x + 0.012 - u * i * 0.01), y - 0.012 + i * 0.036 + Math.sin(u * Math.PI) * -0.012 + u * u * 0.02];
      }).filter(([x, y]) => y < 0.52);
      strokePath(pts, mixc(STEEL, ICE, i === 0 ? 0.4 : 0), (0.85 - i * 0.13) * glow * reveal(0.3), i === 0 ? 1.5 : 1.1);
      const m = pts[Math.floor(pts.length * 0.4)];
      if (m) { const [x, y] = P(m[0], m[1] + 0.016); ctx.fillStyle = rgba(STEEL, 0.7 * glow); ctx.fillRect(x - 1.5, y - 1.5, 3, 3); }
    }
  }

  function drawNeck(jaw) {
    const rows = Math.round(16 * quality + 6);
    const chin = headPoint(0, 1, 0, jaw).y;
    for (let r = 0; r < rows; r++) {
      const y = lerp(NECK_TOP, NECK_BASE, r / (rows - 1));
      const collar = y > NECK_BASE - 0.075;
      const rad = 0.1 + 0.03 * smooth(NECK_BASE - 0.03, NECK_BASE, y) + (collar ? 0.012 + 0.006 * smooth(NECK_BASE - 0.075, NECK_BASE - 0.06, y) : 0);
      const pts = [];
      for (let i = 0; i <= 24; i++) {
        const a = -Math.PI / 2 + (i / 24) * Math.PI;
        const X = Math.sin(a) * rad, Z = Math.cos(a) * rad;
        const py = y + Z * PITCH * 1.3;
        // dietro alla mascella non si vede
        if (py < chin + 0.01 && Math.abs(X) < headHalfW(clamp((py - HEAD.cy) / HEAD.ry, -1, 1)) * 0.98) { if (pts.length > 1) strokePath(pts, collar ? TEAL : BLUE, 0.5 * glow, 0.85); pts.length = 0; continue; }
        pts.push([X, py]);
      }
      const top = collar && Math.abs(y - (NECK_BASE - 0.075)) < 0.012;
      strokePath(pts, collar ? mixc(TEAL, ICE, top ? 0.5 : 0) : BLUE, (collar ? (top ? 0.95 : 0.6) : 0.48) * glow * reveal(y), top ? 1.4 : 0.85);
    }
    // contorno del collo
    for (const s of [-1, 1]) strokePath([[s * 0.1, NECK_TOP], [s * 0.102, NECK_BASE - 0.08], [s * 0.112, NECK_BASE - 0.01]], ICE, 0.7 * glow * reveal(0.05), 1.3);
  }

  function drawVeins() {
    const pulse = thinkAmt;
    ctx.lineCap = 'round';
    for (const s of veins) {
      const flick = 0.55 + 0.45 * Math.sin(t * (2 + pulse * 9) + s.off * 0.7);
      const travel = pulse > 0.05 ? Math.max(0, Math.sin(s.y0 * 30 - t * 9)) * pulse : 0;
      const a = (0.32 + 0.35 * flick + travel * 0.8) * glow * reveal(s.y0) * (1 - s.d * 0.18);
      strokePath([[s.x0, s.y0], [s.x1, s.y1]], mixc(GOLD, AMBER, s.d / 3), a, 1.1 - s.d * 0.2);
    }
  }

  function drawHead(jaw) {
    const rows = Math.round(46 * quality + 18);
    const cols = Math.round(40 * quality + 24);
    const wob = speakAmt * (0.25 + voice);
    // bagliore ambra dentro al volto
    const fc = headPoint(0, 0.3, 0, jaw);
    const [gx, gy] = P(fc.x, fc.y);
    const core = mixc(AMBER, tint, tintAmt * 0.7);
    const gr = ctx.createRadialGradient(gx, gy, 0, gx, gy, HEAD.rx * S * 1.25);
    const ga = (0.3 + 0.18 * speakAmt * voice + 0.1 * Math.sin(t * 1.3)) * glow * reveal(-0.2);
    gr.addColorStop(0, rgba(mixc(core, [255, 230, 180], 0.35), ga));
    gr.addColorStop(0.45, rgba(core, ga * 0.55));
    gr.addColorStop(1, rgba(core, 0));
    ctx.fillStyle = gr;
    ctx.fillRect(gx - HEAD.rx * S * 1.4, gy - HEAD.rx * S * 1.6, HEAD.rx * S * 2.8, HEAD.rx * S * 3);

    const BINS = 90, bin = new Float32Array(BINS), hc = HEAD.cy + 0.02;
    for (let r = 0; r < rows; r++) {
      const v = lerp(-0.985, 0.985, r / (rows - 1));
      let run = [], runC = -1;
      const flush = () => {
        if (run.length > 1) {
          const k = runC / 4;
          const c = k > 0 ? mixc(mixc(BLUE, ICE, 0.25), mixc(core, [255, 220, 160], 0.25), k) : BLUE;
          strokePath(run, c, (0.45 + 0.2 * k) * glow * reveal(run[0][1]), 0.85 + 0.25 * k);
        }
      };
      for (let i = 0; i <= cols; i++) {
        const th = -Math.PI + (i / cols) * Math.PI * 2;
        const p = headPoint(th, v, 0, jaw);
        { const dx = p.x, dy = p.y - hc, k = Math.floor(((Math.atan2(dy, dx) + Math.PI) / (Math.PI * 2)) * BINS) % BINS, d = Math.hypot(dx, dy); if (d > bin[k]) bin[k] = d; }
        if (p.z < -0.02) { flush(); run = []; runC = -1; continue; }
        // le linee del volto vibrano con la voce (come nel video quando risponde)
        const fm = gauss(th, 0.55) * gauss(v - 0.32, 0.4);
        p.y += Math.sin(th * 9 + t * 9 + v * 14) * 0.0045 * wob * fm + Math.sin(t * 1.2 + v * 6) * 0.0012;
        const c = Math.min(4, Math.round(fm * p.z * 5.2));
        if (c !== runC && run.length) { const lastPt = run[run.length - 1]; flush(); run = [lastPt]; }
        runC = c;
        run.push([p.x, p.y]);
      }
      flush();
    }
    // contorno luminoso della testa: il bordo vero della sagoma (anche la calotta, che sta dietro)
    const rim = [];
    for (let k = 0; k < BINS; k++) {
      const d = (bin[(k + BINS - 1) % BINS] + bin[k] * 2 + bin[(k + 1) % BINS]) / 4;
      const a = ((k + 0.5) / BINS) * Math.PI * 2 - Math.PI;
      rim.push([Math.cos(a) * d, hc + Math.sin(a) * d]);
    }
    if (rim.length > 3) { rim.push(rim[0]); strokePath(rim, ICE, 0.85 * glow * reveal(-0.3), 1.5); }

    // orecchio e orecchini (Kestra ne ha tre sul lato sinistro di chi guarda)
    for (const s of [-1, 1]) {
      const th = s * Math.PI / 2;
      const a = headPoint(th - s * 0.08, 0.08, 0.02, jaw), b = headPoint(th, 0.2, 0.09, jaw), c = headPoint(th - s * 0.05, 0.36, 0.03, jaw);
      if (b.z < -0.6) continue;
      strokePath([[a.x, a.y], [b.x, b.y], [c.x, c.y]], ICE, 0.6 * glow * reveal(-0.1), 1.1);
      if (s < 0) for (let k = 0; k < 3; k++) {
        const e = headPoint(th + 0.06, 0.12 + k * 0.08, 0.1, jaw);
        const [x, y] = P(e.x, e.y);
        ctx.beginPath(); ctx.arc(x, y + S * 0.006, S * (0.006 + (k === 2 ? 0.003 : 0)), 0, Math.PI * 2);
        ctx.strokeStyle = rgba(GOLD, 0.85 * glow * reveal(-0.1)); ctx.lineWidth = Math.max(0.7, S * 0.002); ctx.stroke();
      }
    }
  }

  function drawHair(jaw) {
    const dot = Math.max(1, S * 0.0032);
    const per = Math.round(9 * quality + 5);
    for (const h of hair) {
      const pts = [];
      for (let i = 0; i <= per; i++) {
        const u = i / per;
        const bend = Math.sin(u * Math.PI) * h.bend;
        const th = lerp(h.th0, h.th1, u) + bend * 0.3 + Math.sin(t * 0.8 + h.phase + u * 2) * 0.015 * u;
        const v = lerp(h.v0, h.v1, u) - Math.abs(bend) * 0.05;
        const lift = lerp(h.lift0, h.lift1, u) + h.flick * Math.pow(u, 4) + Math.sin(t * 1.4 + h.phase) * 0.006 * u + thinkAmt * 0.01 * u;
        const p = headPoint(th, v, lift, jaw);
        pts.push(p);
      }
      const front = pts.reduce((m, p) => Math.max(m, p.z), -1);
      const back = front < -0.05 ? 0.3 : 1;
      const alpha = 0.42 * back * glow * reveal(-0.5);
      strokePath(pts.map(p => [p.x, p.y]), h.c, alpha * 0.55, 0.65 * h.w);
      ctx.fillStyle = rgba(mixc(h.c, [255, 255, 255], 0.2), alpha);
      for (let i = 0; i < pts.length; i += 1) {
        const j = h.jit[i % 16];
        const [x, y] = P(pts[i].x + j[0], pts[i].y + j[1]);
        ctx.fillRect(x - dot / 2, y - dot / 2, dot, dot);
      }
      // ogni tanto una particella si stacca dalla punta e sale
      if (!reduced && fuzz.length < 160 * quality && Math.random() < 0.012 * (1 + thinkAmt * 2)) {
        const tip = pts[pts.length - 1];
        fuzz.push({ x: tip.x, y: tip.y, vx: (Math.random() - 0.5) * 0.02, vy: -0.02 - Math.random() * 0.03, life: 1, c: h.c });
      }
    }
  }

  function drawFuzz(dt) {
    const dot = Math.max(1, S * 0.003);
    fuzz = fuzz.filter(f => (f.life -= dt * 0.5) > 0);
    for (const f of fuzz) {
      f.x += f.vx * dt; f.y += f.vy * dt; f.vx += Math.sin(t * 2 + f.y * 40) * 0.01 * dt;
      // pensando le particelle girano attorno alla testa
      if (thinkAmt > 0.05) { const dx = f.x, dy = f.y - HEAD.cy; f.x -= dy * thinkAmt * dt * 1.2; f.y += dx * thinkAmt * dt * 1.2; }
      const [x, y] = P(f.x, f.y);
      ctx.fillStyle = rgba(f.c, f.life * 0.8 * glow);
      ctx.fillRect(x - dot / 2, y - dot / 2, dot, dot);
    }
  }

  function drawCore() {
    // il nucleo sul petto (da qui nasce la figura quando appare)
    const [x, y] = P(0, 0.52);
    const c = mixc([120, 200, 255], tint, tintAmt * 0.8);
    const r = S * (0.03 + 0.008 * Math.sin(t * 2.2) + 0.01 * thinkAmt);
    const g = ctx.createRadialGradient(x, y, 0, x, y, r * 2.2);
    g.addColorStop(0, rgba([230, 245, 255], 0.7 * glow));
    g.addColorStop(0.3, rgba(c, 0.45 * glow));
    g.addColorStop(1, rgba(c, 0));
    ctx.fillStyle = g; ctx.fillRect(x - r * 2.2, y - r * 2.2, r * 4.4, r * 4.4);
    const dot = Math.max(1, S * 0.0028);
    ctx.fillStyle = rgba(ICE, 0.8 * glow);
    for (let i = 0; i < 40; i++) {
      const a = i * 2.39996 + t * (0.4 + thinkAmt * 2), rr = Math.sqrt(i / 40) * r * 1.4;
      ctx.fillRect(x + Math.cos(a) * rr - dot / 2, y + Math.sin(a) * rr * 0.8 - dot / 2, dot, dot);
    }
  }

  function drawRings(dt) {
    const c = mixc([90, 170, 255], tint, tintAmt * 0.6);
    const head = P(0, HEAD.cy + 0.02);
    rings = rings.filter(r => (r.p += dt * r.sp) < 1);
    for (const r of rings) {
      const rad = (r.dir > 0 ? lerp(0.26, 0.62, r.p) : lerp(0.62, 0.27, r.p)) * S;
      const a = Math.sin(r.p * Math.PI) * r.a * glow;
      ctx.beginPath(); ctx.arc(head[0], head[1], rad, 0, Math.PI * 2);
      ctx.strokeStyle = rgba(c, a * 0.2); ctx.lineWidth = Math.max(1, S * 0.008); ctx.stroke();
      ctx.strokeStyle = rgba(c, a); ctx.lineWidth = Math.max(0.6, S * 0.0018); ctx.stroke();
    }
  }

  function drawIntro() {
    if (intro >= 1) return;
    const dot = Math.max(1, S * 0.003);
    for (const p of swirl) {
      // spirale che sale dal nucleo verso la testa, poi svanisce dentro la figura
      const k = clamp(intro * 1.6 - p.h * 0.5);
      const a = p.a + t * 3 * p.s + k * 6;
      const radius = (0.05 + 0.35 * Math.sin(k * Math.PI)) * (0.5 + p.r);
      const x = Math.cos(a) * radius, y = lerp(0.52, -0.3 - p.r * 0.2, k) + Math.sin(a) * radius * 0.25;
      const [sx, sy] = P(x, y);
      ctx.fillStyle = rgba(mixc(ICE, TEAL, p.h), (1 - intro) * 0.9);
      ctx.fillRect(sx - dot / 2, sy - dot / 2, dot, dot);
    }
  }

  function frame(now) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - last) / 1000 || 0.016);
    last = now; t += dt;
    if (!w) { resize(); if (!w) return; }
    const f0 = performance.now();

    const m = MODES[mode];
    glow = lerp(glow, m.glow, dt * 3);
    listenAmt = lerp(listenAmt, mode === 'listening' ? 1 : 0, dt * 4);
    speakAmt = lerp(speakAmt, mode === 'speaking' ? 1 : 0, dt * 5);
    thinkAmt = lerp(thinkAmt, mode === 'thinking' ? 1 : 0, dt * 3);
    intro = Math.min(1, intro + dt / 2.6);
    tint = mixc(tint, tintTo, dt * 1.5);
    // voce: volume vero se l'app lo passa, altrimenti sillabe verosimili
    if (now - levelAt < 400) voiceTo = level;
    else if (mode === 'speaking' && now > voiceNext) { voiceTo = Math.random() < 0.18 ? 0.05 : 0.35 + Math.random() * 0.65; voiceNext = now + 70 + Math.random() * 120; }
    else if (mode !== 'speaking') voiceTo = 0;
    voice = lerp(voice, voiceTo, dt * 18);
    const jaw = speakAmt * voice;

    // movimenti della testa: respiro, piccole occhiate, in ascolto inclina la testa, il saluto fa un cenno
    if (!reduced) {
      if (Math.random() < dt * 0.25) yawTo = (Math.random() - 0.5) * (mode === 'thinking' ? 0.7 : 0.35);
      yaw = lerp(yaw, yawTo + dragYaw, dt * 1.6);
      roll = lerp(roll, listenAmt * -0.09 + Math.sin(t * 0.5) * 0.015, dt * 2.5);
      greet = Math.max(0, greet - dt);
      nod = Math.sin(greet * 7) * 0.12 * greet + thinkAmt * -0.06 + Math.sin(t * 0.7) * 0.01;
    }
    // anelli
    if (!reduced) {
      if (mode === 'listening' && Math.random() < dt * 1.6) rings.push({ p: 0, sp: 0.55, dir: -1, a: 0.5 });
      if (mode === 'speaking' && voice > 0.45 && Math.random() < dt * 5 && rings.length < 7) rings.push({ p: 0, sp: 0.8, dir: 1, a: 0.3 + voice * 0.5 });
    }

    ctx.clearRect(0, 0, w, hgt);
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineJoin = 'round';
    const breath = Math.sin(t * 1.5);
    const by = breath * 0.003;
    oy += by * S;
    drawRings(dt);
    drawCape(1);
    drawTorso(breath);
    drawPauldron();
    drawCore();
    drawNeck(jaw);
    drawVeins();
    drawHead(jaw);
    drawHair(jaw);
    drawFuzz(dt);
    drawIntro();
    oy -= by * S;
    // sfumatura in basso, come un busto che svanisce
    ctx.globalCompositeOperation = 'destination-out';
    const fy0 = oy + 0.48 * S, fy1 = oy + 0.72 * S;
    const fg = ctx.createLinearGradient(0, fy0, 0, fy1);
    fg.addColorStop(0, 'rgba(0,0,0,0)'); fg.addColorStop(1, 'rgba(0,0,0,1)');
    ctx.fillStyle = fg; ctx.fillRect(0, fy0, w, hgt - fy0);
    // bagliore al neon (bloom economico: la scena rimpicciolita e riallargata sopra se stessa)
    if (quality > 0.4) {
      ctx.globalCompositeOperation = 'lighter';
      for (const [cv, k, a] of bloom) {
        const bw = Math.max(1, Math.round(canvas.width / k)), bh = Math.max(1, Math.round(canvas.height / k));
        if (cv.width !== bw || cv.height !== bh) { cv.width = bw; cv.height = bh; }
        const bc = cv.getContext('2d');
        bc.clearRect(0, 0, bw, bh); bc.drawImage(canvas, 0, 0, bw, bh);
        ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = a * glow; ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(cv, 0, 0, canvas.width, canvas.height); ctx.restore();
      }
    }
    ctx.globalCompositeOperation = 'source-over';

    // qualità adattiva: se il telefono fatica, meno linee
    const cost = performance.now() - f0;
    if (window.KESTRA_BUSTO_Q) quality = window.KESTRA_BUSTO_Q;
    else if (cost > 14) { if (++slowFrames > 20 && quality > 0.35) { quality -= 0.15; slowFrames = 0; } } else slowFrames = Math.max(0, slowFrames - 1);
  }

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, window.KESTRA_CALM ? 1 : 1.75);
    const r = canvas.getBoundingClientRect();
    if (!r.width || !r.height) return;
    w = r.width; hgt = r.height;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(hgt * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    S = Math.min(hgt / 1.08, w / 1.3);
    ox = w / 2; oy = hgt * 0.5;
  }
  function start() { if (!raf && window.KESTRA_VISIBLE !== false) { last = performance.now(); raf = requestAnimationFrame(frame); } }
  function stop() { cancelAnimationFrame(raf); raf = 0; }
  new ResizeObserver(() => resize()).observe(canvas);
  document.addEventListener('visibilitychange', () => (document.hidden ? stop() : el.isConnected && start()));
  window.addEventListener('kestra-visible', (e) => (e.detail === false ? stop() : (!document.hidden && el.isConnected && start())));

  // tocco = cenno di saluto con un anello; trascinare = girarle la testa
  let dragOn = false, dragX = 0, moved = 0;
  canvas.addEventListener('pointerdown', (e) => { dragOn = true; dragX = e.clientX; moved = 0; });
  window.addEventListener('pointermove', (e) => {
    if (!dragOn) return;
    const dx = e.clientX - dragX; dragX = e.clientX; moved += Math.abs(dx);
    dragYaw = clamp(dragYaw + dx / Math.max(200, w) * 1.6, -0.9, 0.9);
  });
  window.addEventListener('pointerup', () => {
    if (!dragOn) return;
    dragOn = false;
    if (moved < 8) { greet = 1; rings.push({ p: 0, sp: 0.7, dir: 1, a: 0.7 }); }
    const back = () => { dragYaw *= 0.9; if (Math.abs(dragYaw) > 0.01 && !dragOn) setTimeout(back, 30); else if (!dragOn) dragYaw = 0; };
    setTimeout(back, 1500);
  });

  function setLabel() {
    label.textContent = MODES[mode].label;
    el.setAttribute('aria-label', 'Kestra: ' + MODES[mode].label.toLowerCase());
  }
  function setState(next) {
    if (!MODES[next]) next = 'idle';
    if (next !== mode && next === 'listening') greet = Math.max(greet, 0.6);
    mode = next;
    el.dataset.state = next;
    setLabel();
  }
  setState('idle');

  return {
    el, setState,
    setLevel(v) { level = clamp(Number(v) || 0); levelAt = performance.now(); },
    /** Umore: colora il bagliore del volto, il nucleo sul petto e gli anelli. */
    setTint(rgb, amount) { if (Array.isArray(rgb) && rgb.length === 3) tintTo = rgb.map(Number); tintAmt = clamp(Number(amount) || 0); },
    setGraph() {},
    highlight() { if (!reduced) rings.push({ p: 0, sp: 0.6, dir: 1, a: 0.5 }); },
    focus() {},
    get focused() { return null; },
    onPick() {},
    /** Fa ripartire l'apparizione (particelle dal nucleo). */
    replay() { intro = 0; },
    get state() { return { mode, quality, intro }; },
    sync() { if (el.isConnected && !document.hidden) { resize(); start(); } else stop(); },
  };
}
