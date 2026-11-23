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

function frame(now) {
  const dt = Math.max(0, Math.min(0.05, (now - last) / 1000)); last = now;
  t += dt;
  const targetAgit = Math.min(1, Math.max(0, (moodTension - 0.18) * 1.6) + (modeName === 'THINKING' ? 0.65 : modeName === 'LISTENING' ? 0.25 : 0));
  agitation += (targetAgit - agitation) * Math.min(1, dt * 3);
  const autoCol = mix(AUTO_CALM, AUTO_AGITATED, agitation);

  const W = canvas.width, C = W / 2, R = W * 0.43;
  ctx.clearRect(0, 0, W, W);
  for (const [id, h] of heat) { const v = h - dt * 0.04; if (v <= 0) heat.delete(id); else heat.set(id, v); }

  // Alone radiale morbido e contenuto dentro il raggio (zero ritagli ai bordi della finestra trasparente)
  const glow = ctx.createRadialGradient(C, C, 2, C, C, R * 0.96);
  glow.addColorStop(0, rgba(GREEN, 0.09 + mode.pulse * 0.09));
  glow.addColorStop(0.65, rgba(PURPLE, 0.05 * mode.glow));
  glow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(C, C, R * 0.96, 0, Math.PI * 2); ctx.fill();

  const beat = 1 + Math.sin(t * (3 + mode.speed * 2)) * 0.045 * mode.pulse;
  const cr = W * 0.125 * beat;
  const g = mode.glow;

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
    const rIn = cr * (1.26 + ringIdx * 0.54);
    const rOut = rIn + cr * 0.38;
    const rMid = (rIn + rOut) * 0.5;
    const group = cells.filter((_, k) => k % ringsCount === ringIdx);
    const slotIdx = group.indexOf(b);
    const slotSpan = (Math.PI * 2) / Math.max(1, group.length);
    const pad = 0.14;
    const arcLen = Math.max(0.45, slotSpan - pad * 2);
    const rot = steppedAngle(t + ringIdx * 0.35, hudFreq * (1 + ringIdx * 0.2), 0.34, ringIdx % 2 === 0 ? 1 : -1);
    const a0 = slotIdx * slotSpan + pad + rot;
    const a1 = a0 + arcLen;
    const bCol = b.auto ? autoCol : ((i % 2 === 0) ? GREEN : PURPLE);
    const alpha = (0.48 + hb * 0.45 + (modeName === 'THINKING' ? 0.2 : 0)) * g;

    // Cella curva semitrasparente attorno al nucleo
    ctx.beginPath();
    ctx.arc(C, C, rOut, a0, a1);
    ctx.arc(C, C, rIn, a1, a0, true);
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
      const kx = C + Math.cos(ka) * rMid;
      const ky = C + Math.sin(ka) * rMid;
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

  // Nucleo centrale con il simbolo ufficiale di Kestra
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
  ctx.strokeStyle = '#39ff14'; ctx.lineWidth = 1.75;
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
