// Finestra di Kestra sopra le altre app e nucleo dell'HUD trasparente su PC:
// simbolo ufficiale di Kestra, celle curve concentriche a scatti sulla rete vera + goniometro e mirini FUI in trasparenza.

import { renderVisual, VISUAL_CSS } from './visual.js';
import { layout2d } from './net2d.js';

document.head.append(Object.assign(document.createElement('style'), { textContent: VISUAL_CSS }));

const canvas = document.getElementById('orb');
const ctx = canvas.getContext('2d');
const box = document.getElementById('orbbox');
const say = document.getElementById('say');
const card = document.getElementById('card');

const MODES = {
  WAITING:   { speed: 0.5, pulse: 0.22, glow: 0.78, label: '' },
  LISTENING: { speed: 1.1, pulse: 0.72, glow: 1.00, label: 'Ti ascolto…' },
  THINKING:  { speed: 2.6, pulse: 0.50, glow: 1.00, label: 'Sto pensando…' },
  SPEAKING:  { speed: 1.6, pulse: 0.90, glow: 1.00, label: '' },
  OFF:       { speed: 0.2, pulse: 0.05, glow: 0.42, label: '' },
};
let mode = MODES.WAITING, modeName = 'WAITING';

const token = new URLSearchParams(location.hash.slice(1)).get('t') || '';
// Dentro l'HUD del PC (#hud=1): solo il nucleo FUI animato in trasparenza, sempre visibile.
const IN_HUD = new URLSearchParams(location.hash.slice(1)).has('hud');
if (IN_HUD) { document.documentElement.classList.add('hud'); box.classList.remove('hide'); }
let net = [], fetchedAt = 0, loading = false;
let moodTension = 0.15, agitation = 0;
const heat = new Map();
let seenTouch = '';

async function loadGraph(force = false) {
  if (!token || loading || (!force && Date.now() - fetchedAt < 30000)) return;
  loading = true;
  try {
    const res = await fetch('/api/graph', { headers: { authorization: 'Bearer ' + token }, cache: 'no-store' });
    if (!res.ok) return;
    const g = await res.json();
    net = layout2d(g.branches || [], { sketch: true });
    if (g.mood && Number.isFinite(g.mood.tensione)) moodTension = g.mood.tensione;
    fetchedAt = Date.now();
    const at = g.last?.at || '';
    if (at && at !== seenTouch) {
      seenTouch = at;
      for (const id of [...(g.last.touched || []), ...(g.last.leaves || [])]) heat.set(id, 1);
    }
  } catch { /* senza rete resta la rete già disegnata */ } finally { loading = false; }
}

const GREEN = [57, 255, 20], PURPLE = [168, 85, 247];
const AUTO_CALM = [0, 255, 155], AUTO_AGITATED = [190, 65, 255];
const mix = (a, b, k) => [0, 1, 2].map(i => Math.round(a[i] + (b[i] - a[i]) * Math.max(0, Math.min(1, k))));
const rgba = (c, a, h = 0) => `rgba(${c.map(v => Math.round(v + (255 - v) * h * 0.5)).join(',')},${Math.max(0, Math.min(1, a))})`;
let t = 0, last = performance.now();
// Vita organica: voce con sillabe e pause, onde che escono (parla) o entrano (ascolta), scintille che corrono
// tra le celle, celle che respirano e si deformano piano come una membrana.
let voice = 0, voiceTo = 0, voiceNext = 0, flowA = 0;
let ripples = [], sparks = [];
const amt = { LISTENING: 0, THINKING: 0, SPEAKING: 0 };
const warp = (r, a, ph, wob) => r * (1 + wob * (Math.sin(a * 3 + ph) * 0.6 + Math.sin(a * 5 - ph * 1.3) * 0.4));
const wobblyArc = (C, r, a0, a1, ph, wob, ccw = false) => {
  const n = Math.max(6, Math.ceil(Math.abs(a1 - a0) * 9));
  for (let j = 0; j <= n; j++) {
    const a = ccw ? a1 + (a0 - a1) * (j / n) : a0 + (a1 - a0) * (j / n);
    const rr = warp(r, a, ph, wob);
    const x = C + Math.cos(a) * rr, y = C + Math.sin(a) * rr;
    if (j === 0 && !ccw) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
};

function frame(now) {
  const dt = Math.max(0, Math.min(0.05, (now - last) / 1000)); last = now;
  t += dt;
  const targetAgit = Math.min(1, Math.max(0, (moodTension - 0.18) * 1.6) + (modeName === 'THINKING' ? 0.65 : modeName === 'LISTENING' ? 0.25 : 0));
  agitation += (targetAgit - agitation) * Math.min(1, dt * 3);
  const autoCol = mix(AUTO_CALM, AUTO_AGITATED, agitation);
  for (const k in amt) amt[k] += ((modeName === k ? 1 : 0) - amt[k]) * Math.min(1, dt * 4);
  if (modeName === 'SPEAKING' && t >= voiceNext) {
    const pause = Math.random() < 0.16;
    voiceTo = pause ? Math.random() * 0.12 : 0.45 + Math.random() * 0.55;
    voiceNext = t + (pause ? 0.18 + Math.random() * 0.3 : 0.07 + Math.random() * 0.13);
    if (!pause && voiceTo > 0.75 && ripples.length < 5) ripples.push({ f: 0, out: true, a: voiceTo });
  } else if (modeName !== 'SPEAKING') voiceTo = 0;
  voice += (voiceTo - voice) * Math.min(1, dt * (voiceTo > voice ? 28 : 11));
  if (amt.LISTENING > 0.5 && ripples.filter(r => !r.out).length < 3 && Math.random() < dt * 1.8) ripples.push({ f: 0, out: false, a: 0.9 });
  flowA += dt * (0.5 + amt.THINKING * 3.2 + amt.SPEAKING * (0.8 + voice * 2) - amt.LISTENING * 1.6);

  const W = canvas.width, C = W / 2, R = W * 0.43;
  ctx.clearRect(0, 0, W, W);
  for (const [id, h] of heat) { const v = h - dt * 0.04; if (v <= 0) heat.delete(id); else heat.set(id, v); }

  // Alone radiale morbido e contenuto dentro il raggio (zero ritagli ai bordi della finestra trasparente)
  const glow = ctx.createRadialGradient(C, C, 2, C, C, R * 0.96);
  glow.addColorStop(0, rgba(GREEN, 0.09 + mode.pulse * 0.09));
  glow.addColorStop(0.65, rgba(PURPLE, 0.05 * mode.glow));
  glow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(C, C, R * 0.96, 0, Math.PI * 2); ctx.fill();

  const beat = modeName === 'SPEAKING' ? 1 + (voice - 0.3) * 0.11 : 1 + Math.sin(t * (3 + mode.speed * 2)) * 0.045 * mode.pulse;
  const cr = W * 0.125 * beat;
  const g = mode.glow;

  // Onde: escono dal nucleo con la voce, entrano verso il nucleo quando ascolta.
  ripples = ripples.filter(rp => (rp.f += dt * (rp.out ? 0.85 : 0.8)) < 1);
  for (const rp of ripples) {
    const f = rp.out ? rp.f : 1 - rp.f;
    const rr = cr * 1.1 + f * (R * 0.98 - cr * 1.1);
    ctx.lineWidth = rp.out ? 2.6 * (1 - rp.f) + 0.6 : 1.6;
    ctx.strokeStyle = rgba(rp.out ? GREEN : mix(GREEN, PURPLE, 0.35), (rp.out ? 1 - rp.f : rp.f) * 0.55 * rp.a * g, 0.3);
    ctx.beginPath(); ctx.arc(C, C, rr, 0, Math.PI * 2); ctx.stroke();
  }

  // Cornice goniometrica FUI esterna in trasparenza (anello hairline, tacche cardinali e archi controrotanti)
  const outerR = W * 0.435;
  ctx.lineWidth = 0.85;
  ctx.strokeStyle = rgba(PURPLE, 0.36 * g);
  ctx.beginPath(); ctx.arc(C, C, outerR, 0, Math.PI * 2); ctx.stroke();

  const slowCounter = -t * (0.28 + mode.speed * 0.22);
  ctx.lineWidth = 1.25;
  ctx.strokeStyle = rgba(GREEN, 0.52 * g);
  for (let q = 0; q < 4; q++) {
    const a0 = slowCounter + q * (Math.PI / 2) + 0.32;
    ctx.beginPath(); ctx.arc(C, C, outerR + 3.5, a0, a0 + 0.36); ctx.stroke();
  }

  for (let deg = 0; deg < 360; deg += 30) {
    const rad = (deg - 90) * (Math.PI / 180);
    const cardTick = deg % 90 === 0;
    const r0 = outerR - (cardTick ? 5.5 : 2.5);
    const r1 = outerR + (cardTick ? 2 : 0);
    ctx.lineWidth = cardTick ? 1.3 : 0.75;
    ctx.strokeStyle = cardTick ? rgba(GREEN, 0.68 * g) : rgba(PURPLE, 0.34 * g);
    ctx.beginPath();
    ctx.moveTo(C + Math.cos(rad) * r0, C + Math.sin(rad) * r0);
    ctx.lineTo(C + Math.cos(rad) * r1, C + Math.sin(rad) * r1);
    ctx.stroke();
  }

  // Mirini ottici FUI (+) ai 4 angoli quando siamo nell'HUD a schermo
  if (IN_HUD) {
    ctx.lineWidth = 0.9;
    ctx.strokeStyle = rgba(GREEN, 0.38 * g);
    for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const px = C + sx * (W * 0.41), py = C + sy * (W * 0.41);
      ctx.beginPath();
      ctx.moveTo(px - 3, py); ctx.lineTo(px + 3, py);
      ctx.moveTo(px, py - 3); ctx.lineTo(px, py + 3);
      ctx.stroke();
    }
  }

  // Rotazione a scatti cadenzati delle celle curve (rete vera di Kestra)
  const steppedAngle = (timeVal, freq, stepSize, dir = 1) => {
    const p = timeVal * freq;
    const idx = Math.floor(p);
    const frac = p - idx;
    const move = frac < 0.35 ? (frac / 0.35) * (frac / 0.35) * (3 - 2 * (frac / 0.35)) : 1;
    return (idx + move) * stepSize * dir;
  };

  const hudFreq = modeName === 'THINKING' ? 2.6 : modeName === 'LISTENING' ? 1.5 : modeName === 'SPEAKING' ? 1.9 : 0.7;
  const cells = net.length ? net.slice(0, 9) : [
    { id: 'c1', auto: false, leaves: [{}, {}] },
    { id: 'c2', auto: true,  leaves: [{}, {}, {}] },
    { id: 'c3', auto: false, leaves: [{}] },
    { id: 'c4', auto: false, leaves: [{}, {}] },
  ];
  const ringsCount = 3;
  for (let i = 0; i < cells.length; i++) {
    const b = cells[i];
    const hb = heat.get(b.id) || 0;
    const ringIdx = i % ringsCount;
    // Ogni anello respira un attimo dopo quello più interno: un'onda lenta che va verso fuori.
    const swell = 1 + Math.sin(t * (1.3 + amt.LISTENING * 1.5) - ringIdx * 0.9) * (0.025 + amt.LISTENING * 0.02) + voice * amt.SPEAKING * 0.05 * Math.sin(t * 9 - ringIdx * 1.2);
    const rIn = cr * (1.26 + ringIdx * 0.54) * swell;
    const rOut = rIn + cr * 0.38 * (1 + 0.08 * Math.sin(t * 2.1 + i));
    const rMid = (rIn + rOut) * 0.5;
    const group = cells.filter((_, k) => k % ringsCount === ringIdx);
    const slotIdx = group.indexOf(b);
    const slotSpan = (Math.PI * 2) / Math.max(1, group.length);
    const pad = 0.14;
    const arcLen = Math.max(0.45, slotSpan - pad * 2);
    const rot = steppedAngle(t + ringIdx * 0.35, hudFreq * (1 + ringIdx * 0.2), 0.34, ringIdx % 2 === 0 ? 1 : -1) + Math.sin(t * 0.6 + i) * 0.05;
    const a0 = slotIdx * slotSpan + pad + rot;
    const a1 = a0 + arcLen;
    const bCol = b.auto ? autoCol : ((i % 2 === 0) ? GREEN : PURPLE);
    const alpha = (0.48 + hb * 0.45 + (modeName === 'THINKING' ? 0.2 : 0)) * g;

    // Cella curva semitrasparente attorno al nucleo
    const wob = 0.016 + amt.THINKING * 0.018 + amt.LISTENING * 0.006, ph = t * (1.1 + amt.THINKING * 1.8) + i * 1.7;
    ctx.beginPath();
    wobblyArc(C, rOut, a0, a1, ph, wob);
    wobblyArc(C, rIn, a0, a1, ph, wob, true);
    ctx.closePath();
    ctx.fillStyle = rgba(bCol, Math.min(0.22, alpha * 0.24), hb);
    ctx.fill();
    ctx.strokeStyle = rgba(bCol, Math.min(0.94, alpha), hb);
    ctx.lineWidth = 1.45;
    ctx.stroke();

    // Caselle nodi figli incastonate dentro la cella curva
    const kidsCount = Math.min(4, Math.max(1, (b.leaves || []).length));
    const stepK = arcLen / (kidsCount + 1);
    for (let k = 0; k < kidsCount; k++) {
      const ka = a0 + stepK * (k + 1);
      const kx = C + Math.cos(ka) * warp(rMid, ka, ph, wob);
      const ky = C + Math.sin(ka) * warp(rMid, ka, ph, wob);
      ctx.save();
      ctx.translate(kx, ky);
      ctx.rotate(ka + Math.PI / 2);
      ctx.fillStyle = rgba(bCol, Math.min(0.82, 0.36 + hb * 0.5), hb);
      ctx.strokeStyle = rgba(GREEN, Math.min(0.96, 0.72 + g * 0.25), hb);
      ctx.lineWidth = 1.05;
      ctx.beginPath();
      ctx.rect(-4.2, -2.8, 8.4, 5.6);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }

  // Scintille che corrono negli spazi tra gli anelli, con una coda: poche a riposo, tante quando pensa.
  if (Math.random() < dt * (1.2 + amt.THINKING * 9 + amt.SPEAKING * 3) && sparks.length < 14) {
    const lane = Math.floor(Math.random() * 3);
    sparks.push({ lane, a: Math.random() * 6.3, v: (lane % 2 ? -1 : 1) * (1.4 + Math.random() * 1.6), life: 0, max: 0.7 + Math.random() * 0.9, col: Math.random() < 0.6 ? GREEN : PURPLE });
  }
  sparks = sparks.filter(sp => {
    sp.life += dt; if (sp.life >= sp.max) return false;
    sp.a += sp.v * dt * (1 + amt.THINKING * 0.8);
    const lr = cr * (1.2 + sp.lane * 0.54) * (1 + 0.02 * Math.sin(t * 2 + sp.lane));
    const fade = Math.sin(Math.PI * sp.life / sp.max);
    for (let k = 0; k < 6; k++) {
      const a = sp.a - sp.v * k * 0.035;
      ctx.fillStyle = rgba(sp.col, fade * (1 - k / 6) * 0.9 * g, 0.5);
      ctx.beginPath(); ctx.arc(C + Math.cos(a) * lr, C + Math.sin(a) * lr, 2.6 - k * 0.35, 0, Math.PI * 2); ctx.fill();
    }
    return true;
  });
  // Pensa: tre scintille girano attorno al nucleo su orbite inclinate.
  if (amt.THINKING > 0.02) {
    for (let o = 0; o < 3; o++) {
      const rr = cr * (1.08 + o * 0.08), inc = 0.3 + o * 0.55;
      for (let k = 0; k < 7; k++) {
        const a = t * (4 + o) + o * 2.1 - k * 0.12;
        ctx.fillStyle = rgba(o === 1 ? PURPLE : GREEN, amt.THINKING * (1 - k / 7) * 0.95, 0.5);
        ctx.beginPath(); ctx.arc(C + Math.cos(a) * rr, C + Math.sin(a) * rr * Math.cos(inc), 2.8 - k * 0.3, 0, Math.PI * 2); ctx.fill();
      }
    }
  }

  // Nucleo centrale con il simbolo ufficiale di Kestra
  const inner = ctx.createRadialGradient(C, C, 0, C, C, cr * 1.6);
  inner.addColorStop(0, rgba(GREEN, (0.16 + 0.1 * Math.sin(t * 1.6) + voice * 0.35 + amt.LISTENING * 0.12) * g));
  inner.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = inner; ctx.beginPath(); ctx.arc(C, C, cr * 1.6, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = 'rgba(5, 2, 10, 0.88)';
  ctx.beginPath(); ctx.arc(C, C, cr, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = rgba(PURPLE, 0.96 * g); ctx.lineWidth = 2.3;
  ctx.beginPath(); ctx.arc(C, C, cr, 0, Math.PI * 2); ctx.stroke();

  const sr = cr * 0.66;
  const syTop = C - sr * 0.95, syMid = C - sr * 0.18, syBot = C + sr * 0.92;
  const sxL = C - sr * 0.62, sxR = C + sr * 0.62;
  const kx = sr * 0.39, syKnee = syMid + sr * 0.38;
  ctx.strokeStyle = '#c084fc'; ctx.lineWidth = 1.85; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(sxL, syMid); ctx.lineTo(C, syTop); ctx.lineTo(sxR, syMid);
  ctx.moveTo(sxL, syMid); ctx.lineTo(C - kx, syKnee); ctx.lineTo(C - kx, syBot);
  ctx.moveTo(sxR, syMid); ctx.lineTo(C + kx, syKnee); ctx.lineTo(C + kx, syBot);
  ctx.moveTo(sxL, syMid); ctx.lineTo(C + kx, syBot);
  ctx.moveTo(sxR, syMid); ctx.lineTo(C - kx, syBot);
  ctx.moveTo(C - kx, syKnee); ctx.lineTo(C, syBot); ctx.lineTo(C + kx, syKnee);
  ctx.stroke();
  ctx.strokeStyle = rgba(GREEN, 0.75 + 0.25 * Math.sin(t * 2.3) * (1 - amt.SPEAKING) + voice * 0.25, voice * 0.8); ctx.lineWidth = 1.75 + voice * 1.2;
  ctx.beginPath();
  ctx.moveTo(C - sr * 0.17, syTop + sr * 0.40); ctx.lineTo(C - sr * 0.17, syTop + sr * 0.58);
  ctx.moveTo(C + sr * 0.17, syTop + sr * 0.40); ctx.lineTo(C + sr * 0.17, syTop + sr * 0.58);
  ctx.moveTo(C, syTop + sr * 0.64); ctx.lineTo(C, syTop + sr * 0.82);
  ctx.stroke();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
loadGraph(true);

let cardTimer = 0;
window.overlay = {
  state(s) {
    mode = MODES[s] || MODES.WAITING;
    if (s === 'LISTENING' && modeName !== 'LISTENING') loadGraph();
    if (s === 'SPEAKING' && modeName !== 'SPEAKING') loadGraph(true);
    modeName = s;
    const active = s === 'LISTENING' || s === 'THINKING' || s === 'SPEAKING';
    box.classList.toggle('hide', !IN_HUD && !active && !card.firstChild);
    if (mode.label) say.textContent = mode.label;
  },
  caption(text) { say.textContent = String(text || '').slice(0, 220); },
  show(v, seconds = 12) {
    const node = renderVisual(typeof v === 'string' ? JSON.parse(v) : v);
    if (!node) return false;
    clearTimeout(cardTimer);
    card.classList.remove('gone');
    card.replaceChildren(node);
    box.classList.remove('hide');
    cardTimer = setTimeout(() => { card.classList.add('gone'); setTimeout(() => card.replaceChildren(), 400); }, Math.max(4, Math.min(60, seconds)) * 1000);
    return true;
  },
  clear() { clearTimeout(cardTimer); card.replaceChildren(); },
};
