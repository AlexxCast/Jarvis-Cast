// La "mente" di Jarvis: al centro c'è solo il nodo Jarvis. Ogni argomento di cui si parla diventa un nodo
// sulla superficie di una sfera, collegato al centro; i sotto-argomenti sono nodi vicini, uniti da piste
// di circuito stampato che corrono sulla superficie curva (prima lungo un parallelo, poi lungo un meridiano).
// La sfera quindi non è finta: si compone piano piano, un nodo alla volta.
// Quando si parla di un argomento il suo ramo si accende; toccando un ramo la sfera ruota verso di lui e fa zoom.
// Velocità, impulsi e respiro cambiano con lo stato (in attesa, in ascolto, sta pensando, sta parlando).

const ZOOM = 2;           // ingrandimento quando un ramo è aperto
const SPREAD = 0.56;      // distanza (in radianti) delle foglie dal loro ramo: ampia e ariosa
const STEPS = 7;          // punti per tratto di pista curva
const SHELL_MIN = 0.34;   // raggio del guscio più interno (ben separato dal nucleo)
const LEVEL_STEP = 0.88;  // ampio respiro tra un layer e l'altro (sfera molto più distribuita)

// wobble = quanto la sfera ondeggia come un organismo, wspd = quanto in fretta, syn = sinapsi al secondo tra nodi vicini.
const MODES = {
  idle:      { spin: 0.12, rate: 1.2, glow: 0.6,  breathe: 0.03, wobble: 0.022, wspd: 0.5, syn: 0.5, label: 'Pronto' },
  listening: { spin: 0.2,  rate: 3,   glow: 0.85, breathe: 0.08, wobble: 0.03,  wspd: 0.9, syn: 1,   label: 'In ascolto' },
  thinking:  { spin: 0.7,  rate: 12,  glow: 1,    breathe: 0.04, wobble: 0.045, wspd: 1.9, syn: 7,   label: 'Sto pensando' },
  speaking:  { spin: 0.28, rate: 5,   glow: 0.95, breathe: 0.14, wobble: 0.03,  wspd: 1.1, syn: 1.5, label: 'Sto parlando' },
  off:       { spin: 0.05, rate: 0.3, glow: 0.35, breathe: 0.01, wobble: 0.01,  wspd: 0.2, syn: 0,   label: 'Ascolto spento' },
};

/** Colore [r,g,b] da tonalità (gradi), saturazione e luminosità 0..1. */
const hsl = (h, sat = 0.92, lig = 0.6) => {
  const a = sat * Math.min(lig, 1 - lig);
  const f = (n) => { const k = (n + h / 30) % 12; return Math.round(255 * (lig - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); };
  return [f(0), f(8), f(4)];
};
/** Da [r,g,b] a [tonalità in gradi, saturazione, luminosità]. */
const toHsl = ([r, g, b]) => {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  if (!d) return [0, 0, l];
  const sat = d / (1 - Math.abs(2 * l - 1));
  const h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [(h * 60 + 360) % 360, sat, l];
};
/** Palette presa SOLO dalla figura di Kestra nel disegno di Alessio (pixel del personaggio, niente sfondo né
 *  scritte): stesse tonalità, solo un po' più luminose per staccare dal fondo scuro. */
// Etichette della rete in font tecnico (stile cyberpunk).
const MONO = "'Cascadia Code', 'JetBrains Mono', Consolas, 'Roboto Mono', 'Courier New', monospace";
const KESTRA_PALETTE = [
  hsl(313, 0.62, 0.55), // prugna di pantaloni e ombre del mantello
  hsl(172, 0.5, 0.45),  // verde petrolio di guanti e fasce
  hsl(25, 0.5, 0.52),   // cuoio di stivali e cintura
  hsl(292, 0.5, 0.63),  // viola del mantello alla luce
  hsl(182, 0.28, 0.58), // grigio petrolio del gilet
  hsl(250, 0.42, 0.64), // blu viola dei capelli
  hsl(32, 0.42, 0.64),  // pelle ambrata
  hsl(55, 0.38, 0.55),  // oro della fibbia
  hsl(100, 0.1, 0.76),  // argento di bende e lame
  hsl(305, 0.38, 0.72), // lilla dei riflessi del mantello
];
/** Ogni ramo prende un colore della palette (in ordine sparso, così due rami vicini non si somigliano);
 *  ogni foglia è una sfumatura diversa del colore del suo ramo, sempre dentro il tema. */
const branchColor = (i) => KESTRA_PALETTE[(i * 3) % KESTRA_PALETTE.length];
const leafColor = (base, k) => {
  const [h, sat, l] = toHsl(base);
  const f = (((k + 1) * 0.618034) % 1) - 0.5;          // -0.5..0.5, diverso per ogni foglia
  const g = (((k + 1) * 0.381966 + 0.25) % 1) - 0.5;
  return hsl((h + f * 22 + 360) % 360, Math.min(0.9, sat), Math.max(0.4, Math.min(0.8, l + g * 0.24)));
};

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const clip = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
const clampLat = (v) => Math.max(-1.3, Math.min(1.3, v));
/** Punto sulla sfera di raggio r da latitudine e longitudine. */
const onSphere = (lat, lon, r = 1) => ({ x: Math.cos(lat) * Math.cos(lon) * r, y: Math.sin(lat) * r, z: Math.cos(lat) * Math.sin(lon) * r });

/** Pista 3D curva che collega due nodi anche a raggi diversi (così i nodi che fuoriescono hanno archi fluidi verso l'esterno). */
function surfaceTrace(a, b, rA = 1, rB = rA) {
  const pts = [];
  const dLon = wrap(b.lon - a.lon);
  const total = STEPS * 2;
  for (let i = 0; i <= STEPS; i++) {
    const t = i / total;
    pts.push(onSphere(a.lat, a.lon + dLon * (i / STEPS), rA + (rB - rA) * t));
  }
  for (let i = 1; i <= STEPS; i++) {
    const t = (STEPS + i) / total;
    pts.push(onSphere(a.lat + (b.lat - a.lat) * (i / STEPS), b.lon, rA + (rB - rA) * t));
  }
  return pts;
}

/** Raggio del guscio di un ramo: livello 0 = vicino a Jarvis, livelli superiori ben distanziati verso l'esterno. */
const shellOf = (b) => SHELL_MIN + (Number.isFinite(b.level) ? Math.max(0, b.level) : 0.6) * LEVEL_STEP;
/** Centro di ogni guscio da disegnare: layer ben spaziati tra loro. */
const ringLevel = (k) => (k === 0 ? 0.16 : k === 1 ? 0.56 : 0.96 + (k - 2) * 0.46);

/** Dispone i rami: nodo sulla sfera per ogni argomento, foglie ariose che fuoriescono verso l'esterno e piste 3D. */
function layoutBranches(list, old) {
  const golden = Math.PI * (3 - Math.sqrt(5));
  const n = list.length;
  return list.map((b, i) => {
    const y = n === 1 ? 0.15 : (1 - ((i + 0.5) / n) * 2) * 0.84;
    const lat = Math.asin(y), lon = golden * i + 0.6;
    const prev = old.get(b.id);
    // Livelli ben spaziati + leggera variazione radiale per dare profondità ariosa anche sullo stesso layer
    const r = shellOf(b) * (1 + ((i % 3) - 1) * 0.05);
    const base = branchColor(i);
    const hub = { ...onSphere(lat, lon, r), lat, lon, rad: r, heat: prev ? prev.hub.heat : 0, ph: prev ? prev.hub.ph : Math.random() * 6.3 };
    // Dal centro: linea dritta fino al nodo sulla sfera.
    const spoke = [{ x: 0, y: 0, z: 0 }, hub];
    const all = (b.children || []).slice(0, 32);
    const ids = new Set(all.map(c => c.id));
    // Prima gli argomenti principali attorno al ramo, poi i sotto-argomenti attorno al loro argomento.
    const kids = all.filter(c => !c.parent || !ids.has(c.parent));
    const subs = all.filter(c => c.parent && ids.has(c.parent));
    const leaves = kids.map((c, k) => {
      const a = ((k % 10) / Math.min(10, Math.max(1, kids.length))) * Math.PI * 2 + i * 0.7 + Math.floor(k / 10) * 0.34;
      const turn = Math.floor(k / 10);
      const dist = Math.min(0.88, SPREAD / Math.sqrt(r)) * (k % 2 ? 1.28 : 1.02) * (1 + turn * 0.48);
      const llat = clampLat(lat + Math.sin(a) * dist);
      const llon = lon + (Math.cos(a) * dist) / Math.max(0.35, Math.cos(llat));
      const before = prev?.leaves.find(l => l.id === c.id);
      // I nodi figli si distribuiscono anche in profondità e fuoriescono organicamente oltre il proprio guscio
      const rLeaf = r * (1.06 + (k % 3) * 0.085 + turn * 0.06);
      const pos = { ...onSphere(llat, llon, rLeaf), lat: llat, lon: llon, rad: rLeaf };
      const isAuto = !!(c.auto || c.kind === 'flow' || b.auto || b.kind === 'flow');
      return { id: c.id, label: String(c.label || ''), ...pos, path: surfaceTrace(hub, pos, r, rLeaf), heat: before ? before.heat : 0, auto: isAuto, rgb: leafColor(base, k), ph: before ? before.ph : Math.random() * 6.3 };
    });
    const count = new Map();
    const pendingSubs = [...subs];
    for (let pass = 0; pass < 3 && pendingSubs.length; pass++) {
      for (let idx = pendingSubs.length - 1; idx >= 0; idx--) {
        const c = pendingSubs[idx];
        const host = leaves.find(l => l.id === c.parent);
        if (!host) continue;
        pendingSubs.splice(idx, 1);
        const k = count.get(host.id) || 0;
        count.set(host.id, k + 1);
        // A ventaglio sul lato esterno dell'argomento, sporgendo ancora più verso l'esterno
        const out = Math.atan2(host.lat - lat, (host.lon - lon) * Math.cos(host.lat));
        const a = out + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.62;
        const dist = Math.min(0.5, (SPREAD * 0.6) / Math.sqrt(host.rad)) * (1 + Math.floor(k / 5) * 0.42);
        const llat = clampLat(host.lat + Math.sin(a) * dist);
        const llon = host.lon + (Math.cos(a) * dist) / Math.max(0.35, Math.cos(llat));
        const before = prev?.leaves.find(l => l.id === c.id);
        const rSub = host.rad * (1.11 + (k % 2) * 0.08);
        const pos = { ...onSphere(llat, llon, rSub), lat: llat, lon: llon, rad: rSub };
        const isAuto = !!(c.auto || c.kind === 'flow' || host.auto);
        leaves.push({ id: c.id, label: String(c.label || ''), ...pos, parent: host.id, path: surfaceTrace(host, pos, host.rad, rSub), heat: before ? before.heat : 0, sub: true, auto: isAuto, rgb: leafColor(base, kids.length + leaves.length), ph: before ? before.ph : Math.random() * 6.3 });
      }
    }
    return { id: b.id, label: String(b.label || b.id), kind: b.kind || 'module', auto: !!(b.auto || b.kind === 'flow'), ring: b.ring ?? 1, zone: i, dir: hub, hub, spoke, leaves, fade: prev?.fade ?? 0, rgb: base };
  });
}

export function createOrb() {
  const canvas = document.createElement('canvas');
  const label = document.createElement('span');
  label.className = 'orb-label';
  const el = document.createElement('div');
  el.className = 'orb';
  el.setAttribute('role', 'img');
  el.append(canvas, label);

  const ctx = canvas.getContext('2d');
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const center = { x: 0, y: 0, z: 0, heat: 0 };
  let mode = 'idle';
  let cur = { ...MODES.idle, zoom: 1 };    // valori correnti, che scivolano verso quelli dello stato
  let trails = [];                          // impulsi lungo le piste: { path: [punti], t, speed, then }
  let branches = [];
  let focus = null;
  let onPick = null;
  // Colori: ogni nodo ha il suo colore, preso dalla palette del personaggio Kestra, fisso. L'umore colora SOLO i raggi
  // che partono da Kestra verso i nodi, il nucleo e gli impulsi che corrono sui raggi. Un cambio d'umore
  // parte dal centro e risale i raggi come un'onda. Rabbia/tensione rosso-magenta, calma verde,
  // gioia azzurro, confusione arancione rosato (la mappa è in app.js).
  const BASE = [40, 255, 110];
  let tintFrom = BASE, tintTo = BASE, tintA = 0, wave = 9, parts = [];
  let fit = 1, rings = 3, maxRad = 1;                // la sfera si allontana quando i gusci crescono
  let angle = 0.4, tilt = 0.35, last = 0, spawn = 0, raf = 0, w = 0, hgt = 0, spinRing = 0;
  // Vita organica: la sfera respira e ondeggia, la voce fa vibrare la rete, i nodi vicini si scambiano sinapsi.
  let wt = 0, flow = 0, synAcc = 0, synapses = [], ripples = [];
  let voice = 0, voiceTo = 0, voiceNext = 0, level = 0, levelAt = -1e9; // inviluppo della voce (sillabe e pause)
  let listenAmt = 0, speakAmt = 0, thinkAmt = 0;
  // Pulviscolo che fluttua attorno alla rete e gira con lei.
  const motes = Array.from({ length: 34 }, (_, i) => ({ r: 0.35 + Math.random() * 0.95, lat: (Math.random() - 0.5) * 2.6, lon: Math.random() * 6.3, v: 0.04 + Math.random() * 0.12, ph: Math.random() * 6.3, violet: i % 3 === 0 }));

  let auraGrad = null, auraR = 0;

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, window.KESTRA_CALM ? 1 : 1.5);  // Nitido ma leggero sulla GPU
    const r = canvas.getBoundingClientRect();
    if (!r.width || !r.height) return;
    w = r.width; hgt = r.height;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(hgt * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    // Cache del gradiente ambientale statico con palette del personaggio (prugna + petrolio)
    auraR = Math.min(w, hgt) * 0.415 * 1.18;
    auraGrad = ctx.createRadialGradient(w / 2, hgt / 2, auraR * 0.22, w / 2, hgt / 2, auraR);
    auraGrad.addColorStop(0, 'rgba(168,56,168,0.16)');
    auraGrad.addColorStop(0.55, 'rgba(45,212,191,0.08)');
    auraGrad.addColorStop(1, 'rgba(9,5,13,0)');
  }

  /** Un impulso parte da Jarvis, raggiunge il ramo e, se indicato, prosegue verso le foglie. */
  function fireBranch(b, leafIds = null, speed = 1) {
    if (trails.length > 32) return;
    center.heat = 1;
    trails.push({ path: b.spoke, t: 0, speed, col: pulseColor(), then: () => {
      b.hub.heat = Math.max(b.hub.heat, leafIds ? 1 : 0.6);
      const targets = leafIds === null
        ? (b.leaves.length && Math.random() < 0.6 ? [b.leaves[Math.floor(Math.random() * b.leaves.length)]] : [])
        : b.leaves.filter(l => leafIds.has(l.id));
      // Sui livelli l'impulso prende il colore del nodo che raggiunge.
      const light = (l, sp) => trails.push({ path: l.path, t: 0, speed: sp, col: l.rgb, then: () => {
        l.heat = Math.max(l.heat, leafIds ? 1 : 0.6);
        // Un sotto-argomento acceso riceve l'impulso passando dal suo argomento.
        for (const s of b.leaves) if (s.parent === l.id && (leafIds ? leafIds.has(s.id) : Math.random() < 0.4)) light(s, sp * 0.9);
      } });
      for (const l of targets.filter(t => !t.sub || !leafIds || !b.leaves.some(p => p.id === t.parent && leafIds.has(p.id)))) {
        if (l.sub) { const host = b.leaves.find(p => p.id === l.parent); if (host) { light(host, speed * 0.9); continue; } }
        light(l, speed * 0.9);
      }
    } });
  }

  const mix = (a, b, k) => [0, 1, 2].map(i => a[i] + (b[i] - a[i]) * k);
  /** Colore dell'umore a distanza rad dal centro, lungo i raggi: dietro l'onda il nuovo, davanti il vecchio. */
  const tintAt = (rad) => {
    const k = Math.max(0, Math.min(1, (wave - rad) / 0.3));
    return mix(tintFrom, tintTo, k * k * (3 - 2 * k));
  };
  /** Colore di un impulso sui raggi: di solito l'umore dominante, a volte un'emozione secondaria. */
  function pulseColor() {
    let x = Math.random();
    for (const p of parts) { if ((x -= p.w) <= 0) return p.rgb; }
    return tintAt(0);
  }
  const SHELL = [150, 175, 200]; // i gusci dei livelli restano neutri: il colore lo danno i nodi

  function frame(now) {
    if (!el.isConnected) { raf = 0; return; }
    raf = requestAnimationFrame(frame);
    if (document.hidden) return;
    if (!w) resize();
    if (!w) return;
    // Kestra OS (Alessio, 24/11/2026: "utilizza troppa GPU"): 15 immagini al secondo a riposo, 30 quando ascolta,
    // pensa o parla. Sul telefono resta tutto com'era.
    if (window.KESTRA_CALM && now - last < (mode === 'idle' ? 66 : 33)) return;
    const dt = Math.max(0, Math.min(0.07, (now - last) / 1000 || 0.016));
    last = now;
    const target = MODES[mode];
    const ease = 1 - Math.exp(-dt * 4);
    for (const k of ['spin', 'rate', 'glow', 'breathe', 'wobble', 'wspd', 'syn']) cur[k] += (target[k] - cur[k]) * ease;
    // Su Kestra OS (window.KESTRA_CALM) a riposo la sfera va piano e senza pulviscolo; quando ascolta, pensa o parla
    // si accende come sempre (Alessio, 24/11/2026: "riduci i led mobili, la sfera deve attivarsi quando ci parlo").
    const calmIdle = window.KESTRA_CALM && mode === 'idle';
    const slow = reduced || calmIdle ? 0.25 : 1;
    const focused = focus && branches.find(b => b.id === focus);
    const camEase = 1 - Math.exp(-dt * 3);
    cur.zoom += ((focused ? ZOOM : 1) - cur.zoom) * camEase;
    if (focused) {
      // Ruota finché il ramo aperto guarda verso chi usa il telefono.
      const { x, y, z } = focused.hub;
      angle += wrap(Math.atan2(-x, z) - angle) * camEase;
      tilt += (Math.atan2(y, Math.hypot(x, z)) - tilt) * camEase;
    } else {
      angle += cur.spin * dt * slow;
      tilt += (0.35 - tilt) * (1 - Math.exp(-dt * 2));
    }
    spinRing += dt * (mode === 'thinking' ? 5 : 0.8) * slow;
    flow += dt * (mode === 'thinking' ? 55 : mode === 'speaking' ? 22 + voice * 40 : mode === 'listening' ? -26 : 6) * slow;
    if (wave < maxRad + 0.6) wave += dt * 0.55 * (reduced ? 4 : 1);
    const time = now / 1000;

    const toward = (v, to, k) => v + (to - v) * (1 - Math.exp(-dt * k));
    listenAmt = toward(listenAmt, mode === 'listening' ? 1 : 0, 3);
    speakAmt = toward(speakAmt, mode === 'speaking' ? 1 : 0, 4);
    thinkAmt = toward(thinkAmt, mode === 'thinking' ? 1 : 0, 3);
    wt += dt * cur.wspd * slow;

    // Voce: se l'app passa il volume vero (setLevel) si usa quello, altrimenti sillabe e pause verosimili.
    if (now - levelAt < 400) voiceTo = level;
    else if (mode === 'speaking' && time >= voiceNext) {
      const pause = Math.random() < 0.16;
      voiceTo = pause ? Math.random() * 0.12 : 0.45 + Math.random() * 0.55;
      voiceNext = time + (pause ? 0.18 + Math.random() * 0.3 : 0.07 + Math.random() * 0.13);
      if (!pause && voiceTo > 0.8 && ripples.length < 6) ripples.push({ f: 0, out: true, a: voiceTo });
    } else if (mode !== 'speaking') voiceTo = 0;
    voice = toward(voice, voiceTo, voiceTo > voice ? 28 : 11);
    // Ascolto: onde che arrivano da fuori e si stringono verso il nucleo, come il suono che entra.
    if (listenAmt > 0.5 && ripples.filter(r => !r.out).length < 3 && Math.random() < dt * 1.6) ripples.push({ f: 0, out: false, a: 0.8 });

    // Respiro del nodo centrale: lento in attesa, segue la voce quando parla, onde quando ascolta.
    let pulse;
    if (mode === 'speaking') pulse = voice * 1.6 - 0.4;
    else if (mode === 'listening') pulse = Math.sin(time * 3.2);
    else pulse = Math.sin(time * 1.2);
    const breath = 1 + cur.breathe * pulse * slow;
    // Tutta la sfera respira piano (più profondo quando ascolta), non solo il nucleo.
    const lung = 1 + (0.018 + listenAmt * 0.014) * Math.sin(time * (1.1 + listenAmt * 0.9)) * slow;

    // Impulsi spontanei dal centro verso i rami (più fitti quando pensa).
    spawn += cur.rate * dt * slow;
    while (spawn >= 1) {
      spawn -= 1;
      if (branches.length) fireBranch(branches[Math.floor(Math.random() * branches.length)], null, mode === 'thinking' ? 1.6 : 0.9);
    }

    const compact = hgt < 170;

    // Più gusci e nodi sporgenti = camera più ariosa che lascia spazio tra i layer senza tagliare i nodi esterni.
    const maxNodeRad = branches.reduce((mx, b) => {
      let m = Math.max(mx, b.hub.rad);
      for (const l of b.leaves) if (l.rad > m) m = l.rad;
      return m;
    }, 1);
    fit += (1 / Math.max(1.06, maxNodeRad * 0.96) - fit) * camEase;
    const R = Math.min(w, hgt) * 0.40 * cur.zoom * fit;
    const cx = w / 2, cy = hgt / 2;
    const ca = Math.cos(angle), sa = Math.sin(angle), ct = Math.cos(tilt), st = Math.sin(tilt);
    // Forma viva: ogni punto si gonfia e ondeggia con un campo morbido che scorre nel tempo, la rete si torce
    // un poco (più su che giù) e la voce manda onde dal nucleo verso fuori. Le piste seguono i loro nodi.
    const wob = cur.wobble * slow, va = voice * speakAmt * slow, la = listenAmt * slow;
    const project = (p) => {
      let px = p.x, py = p.y, pz = p.z;
      const rr = Math.hypot(px, py, pz);
      if (rr > 1e-6) {
        const nx = px / rr, ny = py / rr, nz = pz / rr;
        let k = 1 + wob * (Math.sin(nx * 2.7 + wt * 1.1) * Math.sin(ny * 3.1 - wt * 0.8) * 1.3 + Math.sin(nz * 2.3 - nx * 1.7 + wt * 1.4) * 0.7);
        k += va * 0.075 * Math.sin(rr * 9 - time * 11) + la * 0.022 * Math.sin(rr * 8 + time * 6.5);
        k *= lung;
        const tw = wob * 1.6 * Math.sin(ny * 2.2 + wt * 0.7) + thinkAmt * 0.04 * Math.sin(rr * 5 - time * 3);
        const c2 = Math.cos(tw), s2 = Math.sin(tw);
        const tx = px * c2 - pz * s2; pz = (px * s2 + pz * c2) * k; px = tx * k; py *= k;
      }
      const x = px * ca + pz * sa, z0 = -px * sa + pz * ca;
      const y = py * ct - z0 * st, z = py * st + z0 * ct;
      const persp = 1 / (2.1 - z * 0.55);
      p.sx = cx + x * R * persp * 2; p.sy = cy + y * R * persp * 2;
      p.d = Math.max(0, Math.min(1, (z + 1) / 2)); // 0 dietro, 1 davanti
    };
    project(center);
    center.heat = Math.max(0, center.heat - dt * 1.5);
    for (const b of branches) {
      for (const p of b.spoke) project(p);
      b.hub.heat = Math.max(0, b.hub.heat - dt * 0.35);
      b.fade += ((!focused || focused === b ? 1 : 0.12) - b.fade) * ease; // i nodi nuovi compaiono piano
      for (const l of b.leaves) { project(l); for (const p of l.path) project(p); l.heat = Math.max(0, l.heat - dt * 0.3); }
    }

    ctx.clearRect(0, 0, w, hgt);

    // Alone attorno a Jarvis (solo vicino al nucleo, del colore dell'umore)
    const core = tintAt(0).map(Math.round).join(',');
    const halo = ctx.createRadialGradient(center.sx, center.sy, 0, center.sx, center.sy, Math.min(w, hgt) * 0.3);
    halo.addColorStop(0, `rgba(${core},${0.12 * cur.glow})`);
    halo.addColorStop(1, `rgba(${core},0)`);
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, w, hgt);

    // Onde della voce (escono dal nucleo) e dell'ascolto (entrano verso il nucleo), del colore dell'umore.
    const crBase = Math.min(w, hgt) * (compact ? 0.07 : 0.045);
    ripples = ripples.filter(rp => (rp.f += dt * (rp.out ? 0.9 : 0.75) * (reduced ? 0.5 : 1)) < 1);
    for (const rp of ripples) {
      const f = rp.out ? rp.f : 1 - rp.f;
      const rad = crBase * 1.3 + f * (R * 1.02 - crBase * 1.3);
      const al = (rp.out ? (1 - rp.f) : rp.f) * (1 - Math.abs(0.5 - rp.f) * 0.6) * 0.32 * rp.a * cur.glow;
      ctx.lineWidth = rp.out ? 1.6 * (1 - rp.f) + 0.4 : 1.1;
      ctx.strokeStyle = `rgba(${mix(tintAt(rad / R), [255, 255, 255], 0.25).map(Math.round).join(',')},${al})`;
      ctx.beginPath(); ctx.ellipse(center.sx, center.sy, rad, rad * (0.92 + 0.08 * Math.cos(tilt)), 0, 0, Math.PI * 2); ctx.stroke();
    }
    if (!compact && !calmIdle) {
      for (const m of motes) {
        m.lon += m.v * dt * (1 + thinkAmt * 2.5) * slow;
        const p = onSphere(m.lat + Math.sin(time * 0.3 + m.ph) * 0.12, m.lon, m.r * (1 + 0.04 * Math.sin(time * 0.7 + m.ph)) * maxRad);
        project(p);
        const tw = 0.5 + 0.5 * Math.sin(time * 1.3 + m.ph * 3);
        ctx.fillStyle = m.violet ? `rgba(196,140,255,${(0.08 + p.d * 0.22) * tw * cur.glow})` : `rgba(120,255,160,${(0.06 + p.d * 0.2) * tw * cur.glow})`;
        ctx.beginPath(); ctx.arc(p.sx, p.sy, 0.7 + p.d * 1.1, 0, Math.PI * 2); ctx.fill();
      }
    }

    // Gusci dei livelli: cerchi sottili e ariosi ben spaziati, così si vede chiaramente il respiro tra un layer e l'altro.
    if (!compact) {
      ctx.setLineDash([3, 10]); ctx.lineWidth = 0.85;
      for (let k = 0; k < rings; k++) {
        const r = SHELL_MIN + ringLevel(k) * LEVEL_STEP;
        ctx.strokeStyle = k % 2 ? `rgba(74,222,128,${0.12 * cur.glow})` : `rgba(192,132,252,${0.13 * cur.glow})`;
        ctx.beginPath(); ctx.arc(center.sx, center.sy, R * r * 0.94, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.setLineDash([]);

      // Cornice orbitale HUD morbida e futuristica attorno alla sfera 3D (leggermente più interna così i nodi esterni sporgono oltre)
      const fuiR = Math.min(w, hgt) * 0.415;
      if (fuiR > 72) {
        ctx.save();
        ctx.lineCap = 'round';

        // Alone ambientale morbido dietro la sfera (gradiente in cache: 0 allocazioni/frame)
        if (auraGrad) {
          ctx.globalAlpha = Math.max(0.2, Math.min(1, cur.glow));
          ctx.fillStyle = auraGrad;
          ctx.beginPath(); ctx.arc(cx, cy, auraR, 0, Math.PI * 2); ctx.fill();
          ctx.globalAlpha = 1;
        }

        // Due orbite ellittiche inclinate attorno alla sfera (palette personaggio: prugna + petrolio/smeraldo)
        const orbA = spinRing * 0.18;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(-0.26);
        ctx.lineWidth = 1.1;
        ctx.strokeStyle = `rgba(200,80,192,${0.28 * cur.glow})`;
        ctx.beginPath(); ctx.ellipse(0, 0, fuiR * 1.08, fuiR * 0.34, 0, 0, Math.PI * 2); ctx.stroke();
        const nx1 = Math.cos(orbA) * fuiR * 1.08, ny1 = Math.sin(orbA) * fuiR * 0.34;
        ctx.fillStyle = `rgba(233,184,238,${0.88 * cur.glow})`;
        ctx.beginPath(); ctx.arc(nx1, ny1, 2.6, 0, Math.PI * 2); ctx.fill();
        ctx.restore();

        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(0.28);
        ctx.lineWidth = 1;
        ctx.setLineDash([6, 10]);
        ctx.strokeStyle = `rgba(45,212,191,${0.26 * cur.glow})`;
        ctx.beginPath(); ctx.ellipse(0, 0, fuiR * 1.02, fuiR * 0.30, 0, 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);
        const nx2 = Math.cos(-orbA * 1.15 + 2.1) * fuiR * 1.02, ny2 = Math.sin(-orbA * 1.15 + 2.1) * fuiR * 0.30;
        ctx.fillStyle = `rgba(45,212,191,${0.88 * cur.glow})`;
        ctx.beginPath(); ctx.arc(nx2, ny2, 2.4, 0, Math.PI * 2); ctx.fill();
        ctx.restore();

        // Doppio anello HUD morbido esterno
        ctx.lineWidth = 0.85;
        ctx.strokeStyle = `rgba(168,56,168,${0.28 * cur.glow})`;
        ctx.beginPath(); ctx.arc(cx, cy, fuiR, 0, Math.PI * 2); ctx.stroke();

        ctx.setLineDash([2, 10]);
        ctx.lineWidth = 1.2;
        ctx.strokeStyle = `rgba(45,212,191,${0.22 * cur.glow})`;
        ctx.beginPath(); ctx.arc(cx, cy, fuiR * 0.93, 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);

        // Archi olografici arrotondati controrotanti (petrolio attivo + prugna morbido) + 4 micro-tacche cardinali
        const arcRot = -spinRing * 0.22;
        ctx.lineWidth = 2.2;
        ctx.strokeStyle = `rgba(45,212,191,${0.50 * cur.glow})`;
        for (let q = 0; q < 3; q++) {
          const a0 = arcRot + q * ((Math.PI * 2) / 3) + 0.25;
          ctx.beginPath(); ctx.arc(cx, cy, fuiR + 5, a0, a0 + 0.58); ctx.stroke();
        }
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = `rgba(216,130,218,${0.44 * cur.glow})`;
        for (let q = 0; q < 3; q++) {
          const a0 = -arcRot * 0.7 + q * ((Math.PI * 2) / 3) + 1.1;
          ctx.beginPath(); ctx.arc(cx, cy, fuiR + 10, a0, a0 + 0.40); ctx.stroke();
        }
        // 4 micro-tacche cardinali discrete stile HUD
        ctx.lineWidth = 1.3;
        ctx.strokeStyle = `rgba(255,255,255,${0.32 * cur.glow})`;
        for (let q = 0; q < 4; q++) {
          const a = q * (Math.PI / 2);
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(a) * (fuiR - 4), cy + Math.sin(a) * (fuiR - 4));
          ctx.lineTo(cx + Math.cos(a) * (fuiR + 3), cy + Math.sin(a) * (fuiR + 3));
          ctx.stroke();
        }

        if (w >= 260 && hgt >= 220) {
          const leafCnt = branches.reduce((n, x) => n + x.leaves.length, 0);
          ctx.font = '9px ' + MONO;
          ctx.fillStyle = `rgba(216,180,254,${0.48 * cur.glow})`;
          ctx.textAlign = 'right'; ctx.textBaseline = 'top';
          ctx.fillText(`NODI · ${String(branches.length + leafCnt).padStart(2, '0')}`, w - 12, 10);
        }
        ctx.restore();
      }
    }

    // heat schiarisce il colore verso il bianco; rgb = colore della zona.
    const color = (heat, alpha, rgb = BASE) => {
      const c = rgb.map(v => Math.round(v + (255 - v) * heat * 0.55));
      return `rgba(${c[0]},${c[1]},${c[2]},${alpha})`;
    };
    const trace = (pts, alpha, width) => {
      ctx.lineWidth = width; ctx.strokeStyle = alpha;
      ctx.beginPath(); ctx.moveTo(pts[0].sx, pts[0].sy);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].sx, pts[i].sy);
      ctx.stroke();
    };
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';

    // Piste: prima quelle dietro, poi quelle davanti, così la sfera si legge in profondità.
    const order = [...branches].sort((a, b) => a.hub.d - b.hub.d);
    for (const b of order) {
      const hot = b.hub.heat;
      for (const l of b.leaves) {
        const from = l.sub ? (b.leaves.find(p => p.id === l.parent)?.rgb || b.rgb) : b.rgb;
        const lh = Math.max(l.heat, hot * 0.35);
        const depth = (b.hub.d + l.d) / 2;
        const a = ((0.14 + depth * 0.42) * cur.glow + lh * 0.5) * b.fade;
        // Pista sul livello: sfuma dal colore del nodo di partenza a quello della foglia.
        const p0 = l.path[0], p1 = l.path[l.path.length - 1];
        const grad = ctx.createLinearGradient(p0.sx, p0.sy, p1.sx, p1.sy);
        grad.addColorStop(0, color(lh, a, from)); grad.addColorStop(1, color(lh, a, l.rgb));
        trace(l.path, grad, 1 + lh * 1.3 + depth * 0.6);
      }
      // Il raggio dal centro porta l'umore: l'onda di un cambio lo risale dal nucleo al nodo.
      const s0 = b.spoke[0], s1 = b.spoke[1], ra = Math.min(1, ((0.18 + b.hub.d * 0.42) * cur.glow * (0.8 + tintA * 0.4) + hot * 0.5) * b.fade);
      const sg = ctx.createLinearGradient(s0.sx, s0.sy, s1.sx, s1.sy);
      for (const f of [0, 0.25, 0.5, 0.75, 1]) sg.addColorStop(f, color(hot, ra, tintAt(b.hub.rad * f)));
      trace(b.spoke, sg, 1.3 + hot * 1.5 + b.hub.d * 0.7);
      // Energia che scorre nel raggio: verso fuori quando pensa o parla, verso il nucleo quando ascolta.
      ctx.setLineDash([1.5, 9 + b.zone % 3 * 2]); ctx.lineDashOffset = -flow - b.zone * 5;
      trace(b.spoke, color(0.7, Math.min(0.55, ra * (0.35 + thinkAmt * 0.4 + speakAmt * 0.3 + listenAmt * 0.3)), tintAt(b.hub.rad * 0.6)), 1.6 + hot);
      if (thinkAmt > 0.3 || hot > 0.4) {
        for (const l of b.leaves) trace(l.path, color(0.8, Math.min(0.45, (0.1 + thinkAmt * 0.22 + l.heat * 0.3) * b.fade * (0.4 + l.d)), l.rgb), 1.3);
      }
      ctx.setLineDash([]);
    }

    // Sinapsi: due nodi vicini si scambiano un lampo lungo un arco che si gonfia fuori dalla sfera.
    // Poche e lente a riposo, fitte quando pensa: si vede la rete che ragiona.
    synAcc += cur.syn * dt * slow;
    if (synAcc >= 1 && branches.length) {
      synAcc = 0;
      const nodes = [];
      for (const b of branches) if (b.fade > 0.5) { nodes.push({ p: b.hub, rgb: b.rgb }); for (const l of b.leaves) nodes.push({ p: l, rgb: l.rgb }); }
      for (let tries = 0; tries < 6 && nodes.length > 2 && synapses.length < 14; tries++) {
        const a = nodes[Math.floor(Math.random() * nodes.length)], c = nodes[Math.floor(Math.random() * nodes.length)];
        if (a === c) continue;
        const dd = Math.hypot(a.p.x - c.p.x, a.p.y - c.p.y, a.p.z - c.p.z);
        if (dd < 0.15 || dd > 0.95) continue;
        const k = 1.12 + dd * 0.25;
        synapses.push({ a, c, mid: { x: (a.p.x + c.p.x) / 2 * k, y: (a.p.y + c.p.y) / 2 * k, z: (a.p.z + c.p.z) / 2 * k }, t: 0, sp: 0.8 + Math.random() * 0.9 + thinkAmt });
        break;
      }
    }
    synapses = synapses.filter(sy => {
      sy.t += sy.sp * dt * slow;
      if (sy.t >= 1) { sy.c.p.heat = Math.max(sy.c.p.heat || 0, 0.55); return false; }
      project(sy.mid);
      const A = sy.a.p, C = sy.c.p, M = sy.mid, life = Math.sin(Math.PI * sy.t);
      const depth = (A.d + C.d) / 2;
      const g2 = ctx.createLinearGradient(A.sx, A.sy, C.sx, C.sy);
      g2.addColorStop(0, color(0.3, 0.28 * life * (0.3 + depth), sy.a.rgb)); g2.addColorStop(1, color(0.3, 0.28 * life * (0.3 + depth), sy.c.rgb));
      ctx.lineWidth = 0.8; ctx.strokeStyle = g2;
      ctx.beginPath(); ctx.moveTo(A.sx, A.sy); ctx.quadraticCurveTo(2 * M.sx - (A.sx + C.sx) / 2, 2 * M.sy - (A.sy + C.sy) / 2, C.sx, C.sy); ctx.stroke();
      const u = sy.t, qx = 2 * M.sx - (A.sx + C.sx) / 2, qy = 2 * M.sy - (A.sy + C.sy) / 2;
      const x = (1 - u) * (1 - u) * A.sx + 2 * (1 - u) * u * qx + u * u * C.sx, y = (1 - u) * (1 - u) * A.sy + 2 * (1 - u) * u * qy + u * u * C.sy;
      ctx.fillStyle = color(0.8, 0.7 * life * (0.4 + depth), mix(sy.a.rgb, sy.c.rgb, u));
      ctx.beginPath(); ctx.arc(x, y, 1.3 + depth, 0, Math.PI * 2); ctx.fill();
      return true;
    });

    // Impulsi che corrono lungo le piste, con una coda come una cometa.
    const at = (path, t) => {
      const segs = path.length - 1, pos = Math.max(0, Math.min(1, t)) * segs, i = Math.min(segs - 1, Math.floor(pos)), f = pos - i;
      const a = path[i], b = path[i + 1];
      return [a.sx + (b.sx - a.sx) * f, a.sy + (b.sy - a.sy) * f, a.d + (b.d - a.d) * f];
    };
    const TAIL = 7;
    const nextTrails = [];
    for (const tr of trails) {
      tr.t += tr.speed * dt * slow;
      if (tr.t >= 1) { tr.then?.(); continue; }
      const rgb = tr.col || BASE;
      const len = Math.min(tr.t, 0.32 / Math.max(1, tr.path.length / 8));
      let prev = at(tr.path, tr.t);
      const head = prev;
      for (let k = 1; k <= TAIL; k++) {
        const p2 = at(tr.path, tr.t - len * (k / TAIL));
        const fade = 1 - k / (TAIL + 1);
        ctx.lineWidth = (0.6 + head[2] * 1.6) * fade + 0.4;
        ctx.strokeStyle = color(0.6, (0.2 + head[2] * 0.5) * fade, rgb);
        ctx.beginPath(); ctx.moveTo(prev[0], prev[1]); ctx.lineTo(p2[0], p2[1]); ctx.stroke();
        prev = p2;
      }
      const [x, y, depth] = head;
      ctx.fillStyle = color(0.75, 0.55 + depth * 0.45, rgb);
      ctx.beginPath(); ctx.arc(x, y, 1.6 + depth * 1.6, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = color(0, 0.14 + depth * 0.14, rgb);
      ctx.beginPath(); ctx.arc(x, y, 5 + depth * 4, 0, Math.PI * 2); ctx.fill();
      nextTrails.push(tr);
    }
    trails = nextTrails;

    // Nodi: foglie (cerchietti come nel disegno) e nodi dei rami, dal fondo verso il davanti.
    // Ridimensionamento dinamico:
    // 1) viewScale: scala in base alla dimensione della vista e quando la sfera si rimpicciolisce per la chat (compact)
    // 2) densityScale: riduce tutti i nodi quando il grafo diventa molto denso
    // 3) shellScale: i nodi dei gusci più interni (rad minore) sono più piccoli per non affollare il nucleo
    const viewScale = Math.max(0.48, Math.min(1.1, Math.min(w, hgt) / 340)) * (compact ? 0.78 : 1);
    const totalNodes = branches.reduce((n, b) => n + 1 + b.leaves.length, 0);
    const densityScale = Math.max(0.45, 1 / Math.sqrt(1 + Math.max(0, totalNodes - 10) * 0.04));
    const scale = Math.min(1.5, Math.sqrt(cur.zoom)) * viewScale * densityScale;

    ctx.textBaseline = 'middle';
    const ring = (p, r, heat, alpha, fill, rgb = BASE, isAuto = false) => {
      ctx.lineWidth = isAuto ? 1.8 : 1.5;
      ctx.strokeStyle = color(heat, alpha, rgb);
      const dark = rgb.map(v => Math.round(v * (0.12 + heat * 0.45)));
      ctx.fillStyle = `rgba(${dark.join(',')},${Math.min(1, alpha + 0.2)})`;
      ctx.beginPath(); ctx.arc(p.sx, p.sy, r, 0, Math.PI * 2); if (fill) ctx.fill(); ctx.stroke();
      if (isAuto) {
        // Anello esterno per far staccare visivamente i percorsi autonomi (verde calmo / viola agitato)
        ctx.lineWidth = 1;
        ctx.strokeStyle = color(0.4, Math.min(0.85, alpha * 0.75), rgb);
        ctx.beginPath(); ctx.arc(p.sx, p.sy, r * 1.55, 0, Math.PI * 2); ctx.stroke();
      }
      if (heat > 0.2 || isAuto) {
        ctx.fillStyle = color(0, (heat * 0.16 + (isAuto ? 0.12 : 0)) * alpha, rgb);
        ctx.beginPath(); ctx.arc(p.sx, p.sy, r * 2.8, 0, Math.PI * 2); ctx.fill();
      }
    };
    for (const b of order) {
      const shellScale = Math.max(0.52, Math.min(1.08, 0.42 + b.hub.rad * 0.58));
      const leafCrowd = Math.max(0.55, 1 / Math.sqrt(1 + Math.max(0, b.leaves.length - 4) * 0.14));
      const bScale = scale * shellScale * leafCrowd;
      for (const l of b.leaves) {
        const isAuto = !!(b.auto || l.auto);
        const lRgb = l.rgb;
        const beat = 1 + 0.12 * Math.sin(time * (1.4 + thinkAmt * 2) + l.ph) * slow;
        ring(l, (2.6 + l.d * 2 + l.heat * 1.8) * bScale * beat, l.heat, ((0.35 + l.d * 0.6) * cur.glow + l.heat * 0.4) * b.fade, true, lRgb, isAuto);
        if (!compact && b.fade > 0.5 && (focused === b ? cur.zoom > 1.6 : (l.heat > 0.3 && l.d > 0.4))) {
          const right = l.sx >= cx;
          ctx.font = '11px ' + MONO;
          ctx.textAlign = right ? 'left' : 'right';
          ctx.fillStyle = `rgba(${mix(l.rgb, [255, 255, 255], 0.55).map(Math.round).join(',')},${(isAuto ? 0.65 : 0.55) + l.heat * 0.4})`;
          // Il testo resta dentro lo schermo: si accorcia finché ci sta.
          const room = (right ? w - l.sx : l.sx) - 14;
          let text = clip(l.label, 38);
          while (text.length > 4 && ctx.measureText(text).width > room) text = clip(text, text.length - 1);
          ctx.fillText(text, l.sx + (right ? 9 : -9), l.sy);
        }
      }
      const h = b.hub, r = (4 + h.d * 2.8 + h.heat * 2) * bScale * (focused === b ? 1.3 : b.auto ? 1.22 : 1) * (1 + 0.08 * Math.sin(time * 0.9 + (h.ph || 0)) * slow);
      ring(h, r, h.heat, ((0.5 + h.d * 0.5) * cur.glow + h.heat * 0.4 + (b.auto ? 0.25 : 0)) * b.fade, true, b.rgb, !!b.auto);
      ctx.fillStyle = color(h.heat, (0.6 + h.heat * 0.4) * b.fade, b.rgb);
      ctx.beginPath(); ctx.arc(h.sx, h.sy, r * 0.4, 0, Math.PI * 2); ctx.fill();
      if (!compact && b.fade > 0.3 && (focused === b || (!focused && (h.d > (branches.length > 12 ? 0.7 : 0.35) || h.heat > 0.2 || b.auto)))) {
        ctx.font = focused === b ? '700 13px ' + MONO : '700 10px ' + MONO;
        ctx.textAlign = 'center';
        ctx.fillStyle = `rgba(${mix(b.rgb, [255, 255, 255], 0.5).map(Math.round).join(',')},${focused === b ? 0.97 : Math.min(1, ((b.auto ? 0.45 : 0.3) + h.d * 0.5 + h.heat * 0.45) * cur.glow) * b.fade})`;
        ctx.fillText(clip(b.label.toUpperCase(), 22), h.sx, h.sy - r - 9);
      }
    }

    // Nucleo centrale pulito del globo 3D (senza loghetto dentro la sfera, colori dinamici per emozione)
    const fadeCenter = focused ? Math.max(0.25, 1 - (cur.zoom - 1) / (ZOOM - 1) * 0.75) : 1;
    const cr = Math.min(w, hgt) * (compact ? 0.07 : 0.045) * breath * Math.min(1.3, scale);
    const heat = center.heat;
    const g = ctx.createRadialGradient(center.sx, center.sy, 0, center.sx, center.sy, cr * 3.2);
    g.addColorStop(0, `rgba(${core},${(0.35 + heat * 0.2) * cur.glow * fadeCenter})`);
    g.addColorStop(1, `rgba(${core},0)`);
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(center.sx, center.sy, cr * 3.2, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = `rgba(5,2,10,${0.95 * fadeCenter})`;
    ctx.strokeStyle = color(0.4 + heat * 0.3, (0.7 + heat * 0.3) * cur.glow * fadeCenter, tintAt(0));
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(center.sx, center.sy, cr, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.strokeStyle = color(0.55, 0.8 * cur.glow * fadeCenter, tintAt(0));
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(center.sx, center.sy, cr * 1.35, spinRing, spinRing + Math.PI * 0.7); ctx.stroke();
    ctx.beginPath(); ctx.arc(center.sx, center.sy, cr * 1.35, spinRing + Math.PI, spinRing + Math.PI * 1.35); ctx.stroke();
    ctx.fillStyle = `rgba(225,255,220,${(0.75 + heat * 0.25) * fadeCenter})`;
    ctx.beginPath(); ctx.arc(center.sx, center.sy, cr * (0.45 + voice * speakAmt * 0.2), 0, Math.PI * 2); ctx.fill();
    // Pensa: tre scintille girano attorno al nucleo su orbite inclinate, lasciando una scia.
    if (thinkAmt > 0.02) {
      for (let o = 0; o < 3; o++) {
        const inc = 0.35 + o * 0.5, sp = 3.2 + o * 0.9, rr2 = cr * (1.75 + o * 0.35);
        for (let k = 0; k < 6; k++) {
          const a = time * sp + o * 2.1 - k * 0.11;
          const x = center.sx + Math.cos(a) * rr2, y = center.sy + Math.sin(a) * rr2 * Math.cos(inc);
          ctx.fillStyle = color(0.6, thinkAmt * (1 - k / 6) * 0.8 * fadeCenter, o === 1 ? [190, 120, 255] : tintAt(0));
          ctx.beginPath(); ctx.arc(x, y, (1.8 - k * 0.22) * Math.min(1.3, scale + 0.3), 0, Math.PI * 2); ctx.fill();
        }
      }
    }
  }

  function start() { if (!raf && window.KESTRA_VISIBLE !== false) { last = performance.now(); raf = requestAnimationFrame(frame); } }
  function stop() { cancelAnimationFrame(raf); raf = 0; }

  new ResizeObserver(() => resize()).observe(canvas);
  document.addEventListener('visibilitychange', () => (document.hidden ? stop() : el.isConnected && start()));
  window.addEventListener('kestra-visible', (e) => (e.detail === false ? stop() : (!document.hidden && el.isConnected && start())));

  // Tocco: un ramo vicino al dito si apre; toccando altrove si richiude.
  canvas.addEventListener('click', (e) => {
    if (!onPick || !branches.length) return;
    const r = canvas.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    let best = null, bestD = 30 * 30;
    for (const b of branches) {
      if (b.fade < 0.5) continue;
      const d = (b.hub.sx - x) ** 2 + (b.hub.sy - y) ** 2;
      if (d < bestD) { bestD = d; best = b; }
    }
    onPick(best ? best.id : null);
  });

  function setLabel() {
    const b = focus && branches.find(x => x.id === focus);
    label.textContent = b ? `${b.label} · ${b.leaves.length} ${b.leaves.length === 1 ? 'nodo' : 'nodi'}` : MODES[mode].label;
    el.setAttribute('aria-label', 'Jarvis: ' + MODES[mode].label.toLowerCase() + (b ? ', ramo aperto: ' + b.label : ''));
  }

  function setState(next) {
    if (!MODES[next]) next = 'idle';
    if (next !== mode && next === 'thinking') { center.heat = 1; for (const b of branches.slice(0, 6)) fireBranch(b, null, 1.6); }
    mode = next;
    el.dataset.state = next;
    setLabel();
  }
  setState('idle');

  return {
    el, setState,
    /** Volume vero della voce 0..1 (facoltativo): se arriva, la rete vibra con quello invece che con le sillabe finte. */
    setLevel(v) { level = Math.max(0, Math.min(1, Number(v) || 0)); levelAt = performance.now(); },
    /** Umore sui raggi: rgb = colore complessivo, amount 0..1 (quanto è acceso), list = [{rgb, w}] emozioni per peso. */
    setTint(rgb, amount, list = []) {
      const next = rgb.map(v => Math.round(v));
      if (next.some((v, i) => Math.abs(v - tintTo[i]) > 6)) {
        tintFrom = mix(tintFrom, tintTo, Math.max(0, Math.min(1, wave / (maxRad + 0.3)))); // da dove era arrivata l'onda
        tintTo = next; wave = 0;
      }
      tintA = Math.max(0, Math.min(1, amount));
      parts = list.filter(p => p && p.rgb && p.w > 0);
    },
    /** I rami da disegnare: [{ id, label, kind, children: [{ id, label }] }] (da /api/graph). Quelli vuoti non si vedono. */
    setGraph(list) {
      const old = new Map(branches.map(b => [b.id, b]));
      const shown = (Array.isArray(list) ? list : []).filter(b => (b.children || []).length || b.kind !== 'core');
      branches = layoutBranches(shown, old);
      rings = Math.max(3, ...branches.map(b => (Number.isFinite(b.ring) ? b.ring : 1) + 1));
      maxRad = Math.max(1, ...branches.map(b => b.hub.rad));
      if (focus && !branches.some(b => b.id === focus)) focus = null;
      setLabel();
    },
    /** Accende i rami (e le foglie) di cui si sta parlando. */
    highlight(ids = [], leafIds = []) {
      const leaves = new Set(leafIds);
      for (const b of branches) if (ids.includes(b.id)) fireBranch(b, leaves, 1.4);
    },
    /** Apre un ramo (zoom) o, con null, torna alla vista intera. */
    focus(id) { focus = id && branches.some(b => b.id === id) ? id : null; setLabel(); },
    get focused() { return focus; },
    onPick(fn) { onPick = fn; },
    /** Da chiamare dopo aver (ri)messo l'elemento nella pagina, o dopo averlo tolto. */
    sync() { if (el.isConnected && !document.hidden) { resize(); start(); } else stop(); },
  };
}
