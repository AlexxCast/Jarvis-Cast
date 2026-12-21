// Animazioni dei video brevi delle Notizie: motion graphics disegnate su canvas, una per categoria
// (globo con rotte, grafico che si disegna, circuiti, pennellate, passerella, pellicola, griglia arcade,
// retino dei fumetti), con movimento di camera, particelle e transizioni tra le scene.
// Disegna solo il video visibile, a 60 fps finché la pagina è aperta; si ferma quando non si vede.

const TAU = Math.PI * 2;
const ease = (x) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);
const rnd = (seed) => () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;

function rgba(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
}

// ── Scene per categoria: draw(ctx, w, h, t, s) ─ s = { k, p, c1, c2, hl, r } ─────────────────────
const SCENES = {
  mondo(ctx, w, h, t, s) {
    const R = Math.min(w, h) * 0.34, cx = w * 0.5, cy = h * 0.36;
    const rot = t * 0.25 + s.k * 0.9;
    const glow = ctx.createRadialGradient(cx, cy, R * 0.2, cx, cy, R * 1.5);
    glow.addColorStop(0, rgba(s.c1, 0.45)); glow.addColorStop(1, 'transparent');
    ctx.fillStyle = glow; ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = rgba(s.hl, 0.35); ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, TAU); ctx.stroke();
    const proj = (lat, lon) => {
      const x = Math.cos(lat) * Math.sin(lon + rot), z = Math.cos(lat) * Math.cos(lon + rot);
      return [cx + x * R, cy - Math.sin(lat) * R * 0.98, z];
    };
    for (let la = -78; la <= 78; la += 5) {
      for (let lo = 0; lo < 360; lo += 5) {
        const lat = la * Math.PI / 180, lon = lo * Math.PI / 180;
        // continenti stilizzati: macchie di rumore fisso, sempre le stesse
        const n = Math.sin(lat * 2.3 + 0.8) * Math.cos(lon * 1.9 - 0.4) + 0.7 * Math.sin(lon * 3.3 + lat * 2.9) + 0.4 * Math.cos(lat * 5.1 - lon * 1.3);
        const land = n > 0.25;
        const [x, y, z] = proj(lat, lon);
        if (z <= 0) continue;
        const r = land ? 1.3 + z * 1.4 : 0.8;
        ctx.fillStyle = land ? rgba(s.hl, 0.3 + z * 0.65) : rgba(s.c2, 0.1 + z * 0.12);
        ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
      }
    }
    // rotte tra le città visibili, con impulsi che viaggiano
    const cities = [[45, 9], [48, 2], [40, -74], [35, 139], [-23, -46], [52, 13], [55, 37], [-33, 151], [31, 121], [19, 72], [1, 103], [-1, 36], [30, 31], [34, -118], [64, -21], [-34, 18]]
      .map(([a, b]) => proj(a * Math.PI / 180, b * Math.PI / 180)).filter(c => c[2] > 0.15);
    cities.forEach((c, i) => { dot(ctx, c[0], c[1], 3, '#fff', 10, s.hl); ping(ctx, c[0], c[1], t + i * 0.37, s.hl); });
    for (let i = 0; i + 1 < cities.length && i < 6; i++) {
      const A = cities[i], B = cities[(i * 3 + 2) % cities.length];
      if (A === B) continue;
      const mx = (A[0] + B[0]) / 2, my = (A[1] + B[1]) / 2 - R * 0.4;
      const grow = ease(s.p * 2.5 - i * 0.12);
      const at = (q) => [(1 - q) ** 2 * A[0] + 2 * (1 - q) * q * mx + q * q * B[0], (1 - q) ** 2 * A[1] + 2 * (1 - q) * q * my + q * q * B[1]];
      ctx.save(); ctx.strokeStyle = rgba(s.hl, 0.85); ctx.lineWidth = 2; ctx.shadowBlur = 8; ctx.shadowColor = s.hl;
      ctx.beginPath();
      for (let q = 0; q <= grow + 1e-6; q += 0.03) { const [x, y] = at(Math.min(q, grow)); q === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y); }
      ctx.stroke(); ctx.restore();
      if (grow >= 1) { const [x, y] = at((t * 0.5 + i * 0.21) % 1); dot(ctx, x, y, 4, '#fff', 16, s.hl); }
    }
  },

  finanza(ctx, w, h, t, s) {
    const x0 = w * 0.08, x1 = w * 0.92, y0 = h * 0.16, y1 = h * 0.5;
    ctx.strokeStyle = 'rgba(255,255,255,.07)'; ctx.lineWidth = 1;
    for (let i = 0; i <= 6; i++) { const y = y0 + (y1 - y0) * i / 6; ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke(); }
    const g = rnd(31 + s.k * 13);
    const pts = []; let v = 0.55;
    for (let i = 0; i < 26; i++) { v = Math.min(0.92, Math.max(0.08, v + (g() - 0.42) * 0.16)); pts.push(v); }
    const n = pts.length, show = ease(s.p * 1.6) * (n - 1);
    // candele
    for (let i = 0; i < n - 1; i++) {
      if (i > show) break;
      const x = x0 + (x1 - x0) * i / (n - 1), a = pts[i], b = pts[i + 1];
      const up = b >= a, top = y1 - (y1 - y0) * Math.max(a, b), bot = y1 - (y1 - y0) * Math.min(a, b);
      ctx.fillStyle = up ? rgba(s.hl, 0.55) : 'rgba(248,113,113,.5)';
      ctx.fillRect(x - 3, top, 6, Math.max(2, bot - top));
    }
    // linea che si disegna con bagliore
    ctx.save(); ctx.shadowBlur = 18; ctx.shadowColor = s.hl; ctx.strokeStyle = s.hl; ctx.lineWidth = 3.2; ctx.lineJoin = 'round';
    ctx.beginPath();
    let lx = x0, ly = y1;
    for (let i = 0; i <= show; i++) {
      const fi = Math.min(i, show), j = Math.floor(fi), f = fi - j, val = pts[j] + ((pts[j + 1] ?? pts[j]) - pts[j]) * f;
      lx = x0 + (x1 - x0) * fi / (n - 1); ly = y1 - (y1 - y0) * val;
      i === 0 ? ctx.moveTo(lx, ly) : ctx.lineTo(lx, ly);
    }
    const j = Math.floor(show), f = show - j, val = pts[j] + ((pts[j + 1] ?? pts[j]) - pts[j]) * f;
    lx = x0 + (x1 - x0) * show / (n - 1); ly = y1 - (y1 - y0) * val; ctx.lineTo(lx, ly);
    ctx.stroke(); ctx.restore();
    const fill = ctx.createLinearGradient(0, y0, 0, y1);
    fill.addColorStop(0, rgba(s.hl, 0.25)); fill.addColorStop(1, 'transparent');
    dot(ctx, lx, ly, 6, '#fff', 22, s.hl); ping(ctx, lx, ly, t, s.hl);
    // monete che salgono
    for (let i = 0; i < 14; i++) {
      const y = h - ((t * 60 + i * 97) % (h * 0.9)), x = (i * 73 + Math.sin(t + i) * 20) % w;
      ctx.fillStyle = rgba(s.c2, 0.35); ctx.beginPath(); ctx.ellipse(x, y, 7 * Math.abs(Math.cos(t * 2 + i)) + 1, 7, 0, 0, TAU); ctx.fill();
    }
  },

  tecnologia(ctx, w, h, t, s) {
    const cx = w / 2, cy = h * 0.34, S = Math.min(w, h) * 0.13;
    const g = rnd(5 + s.k);
    ctx.lineWidth = 2;
    for (let i = 0; i < 18; i++) {
      const side = i % 4, off = (g() - 0.5) * S * 1.6;
      const sx = side === 0 ? cx - S : side === 1 ? cx + S : cx + off, sy = side === 2 ? cy - S : side === 3 ? cy + S : cy + off;
      const dx = side === 0 ? -1 : side === 1 ? 1 : 0, dy = side === 2 ? -1 : side === 3 ? 1 : 0;
      const L1 = S * (0.6 + g() * 1.2), L2 = S * (0.4 + g() * 1.5) * (g() > 0.5 ? 1 : -1);
      const path = [[sx, sy], [sx + dx * L1, sy + dy * L1], [sx + dx * L1 + (dy ? L2 : 0), sy + dy * L1 + (dx ? L2 : 0)]];
      const grow = ease(s.p * 2 - i * 0.04);
      ctx.strokeStyle = rgba(s.hl, 0.45);
      ctx.beginPath(); ctx.moveTo(...path[0]);
      const mid = Math.min(1, grow * 2), end = Math.max(0, grow * 2 - 1);
      ctx.lineTo(path[0][0] + (path[1][0] - path[0][0]) * mid, path[0][1] + (path[1][1] - path[0][1]) * mid);
      if (end > 0) ctx.lineTo(path[1][0] + (path[2][0] - path[1][0]) * end, path[1][1] + (path[2][1] - path[1][1]) * end);
      ctx.stroke();
      if (grow >= 1) {
        ctx.fillStyle = s.hl; ctx.beginPath(); ctx.arc(path[2][0], path[2][1], 3.5, 0, TAU); ctx.fill();
        const q = (t * 0.8 + i * 0.13) % 1, seg = q < 0.5 ? 0 : 1, qq = (q % 0.5) * 2;
        dot(ctx, path[seg][0] + (path[seg + 1][0] - path[seg][0]) * qq, path[seg][1] + (path[seg + 1][1] - path[seg][1]) * qq, 3, '#fff', 12, s.hl);
      }
    }
    // chip centrale che pulsa
    const pulse = 1 + Math.sin(t * 4) * 0.03;
    ctx.save(); ctx.translate(cx, cy); ctx.scale(pulse, pulse); ctx.rotate(Math.sin(t * 0.7) * 0.05);
    ctx.shadowBlur = 30; ctx.shadowColor = s.c1;
    roundRect(ctx, -S, -S, S * 2, S * 2, S * 0.2); ctx.fillStyle = 'rgba(10,12,30,.85)'; ctx.fill();
    ctx.strokeStyle = s.hl; ctx.lineWidth = 2.5; ctx.stroke();
    ctx.shadowBlur = 0; ctx.fillStyle = rgba(s.hl, 0.2 + 0.2 * Math.sin(t * 5));
    roundRect(ctx, -S * 0.55, -S * 0.55, S * 1.1, S * 1.1, S * 0.1); ctx.fill();
    ctx.fillStyle = s.hl; ctx.font = `700 ${S * 0.42}px system-ui`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('AI', 0, 0);
    ctx.restore();
    // pioggia di bit
    ctx.font = '12px monospace'; ctx.fillStyle = rgba(s.hl, 0.25);
    for (let i = 0; i < 22; i++) { const x = (i * 53) % w, y = (t * (40 + i * 3) + i * 131) % h; ctx.fillText((i + Math.floor(t * 4)) % 2 ? '1' : '0', x, y); }
  },

  arte(ctx, w, h, t, s) {
    const g = rnd(11 + s.k * 7);
    const cols = [s.c1, s.c2, s.hl, '#ffffff'];
    for (let i = 0; i < 9; i++) {
      const y = h * (0.1 + g() * 0.45), x0 = -w * 0.1, len = w * (0.7 + g() * 0.5), wid = 16 + g() * 34;
      const grow = ease(s.p * 1.8 - i * 0.1), col = cols[i % cols.length];
      ctx.save(); ctx.globalAlpha = 0.55;
      for (let q = 0; q < grow * len; q += 4) {
        const yy = y + Math.sin((q + i * 40) / 70) * 24, ww = wid * (0.6 + 0.4 * Math.sin(q / 23 + i));
        ctx.fillStyle = col; ctx.beginPath(); ctx.ellipse(x0 + q, yy, 3, ww / 2, 0.3, 0, TAU); ctx.fill();
      }
      ctx.restore();
    }
    // schizzi
    for (let i = 0; i < 26; i++) {
      const a = g() * TAU, d = (g() * 0.35 + 0.05) * w * ease(s.p * 2), x = w * 0.5 + Math.cos(a) * d, y = h * 0.32 + Math.sin(a) * d * 0.7;
      ctx.fillStyle = rgba(cols[i % 3], 0.7); ctx.beginPath(); ctx.arc(x, y, 2 + g() * 6, 0, TAU); ctx.fill();
    }
    // cornice dorata che si disegna
    const fw = w * 0.5, fh = h * 0.24, fx = w * 0.25, fy = h * 0.2, per = 2 * (fw + fh), L = per * ease(s.p * 1.4);
    ctx.strokeStyle = '#facc15'; ctx.lineWidth = 5; ctx.shadowBlur = 16; ctx.shadowColor = '#facc15';
    ctx.setLineDash([L, per]); ctx.lineDashOffset = 0; ctx.strokeRect(fx, fy, fw, fh); ctx.setLineDash([]); ctx.shadowBlur = 0;
  },

  moda(ctx, w, h, t, s) {
    // passerella in prospettiva
    const hz = h * 0.18, bottom = h * 0.62;
    ctx.fillStyle = 'rgba(255,255,255,.05)';
    ctx.beginPath(); ctx.moveTo(w * 0.46, hz); ctx.lineTo(w * 0.54, hz); ctx.lineTo(w * 0.85, bottom); ctx.lineTo(w * 0.15, bottom); ctx.fill();
    for (let i = 0; i < 12; i++) {
      const z = ((i / 12) + t * 0.15) % 1, y = hz + (bottom - hz) * z * z, half = (0.04 + 0.31 * z * z) * w;
      ctx.fillStyle = rgba(s.hl, 0.15 + z * 0.6);
      ctx.beginPath(); ctx.arc(w / 2 - half, y, 1 + z * 3, 0, TAU); ctx.arc(w / 2 + half, y, 1 + z * 3, 0, TAU); ctx.fill();
    }
    // fari che spazzano
    for (let i = 0; i < 3; i++) {
      const ang = Math.sin(t * 0.9 + i * 2.1) * 0.5 + Math.PI / 2, sx = w * (0.2 + i * 0.3);
      const gr = ctx.createLinearGradient(sx, 0, sx + Math.cos(ang) * h * 0.6, Math.sin(ang) * h * 0.6);
      gr.addColorStop(0, rgba(i === 1 ? s.hl : s.c2, 0.4)); gr.addColorStop(1, 'transparent');
      ctx.fillStyle = gr; ctx.beginPath(); ctx.moveTo(sx, 0);
      ctx.lineTo(sx + Math.cos(ang - 0.12) * h * 0.7, Math.sin(ang - 0.12) * h * 0.7);
      ctx.lineTo(sx + Math.cos(ang + 0.12) * h * 0.7, Math.sin(ang + 0.12) * h * 0.7); ctx.fill();
    }
    // flash dei fotografi
    const g = rnd(Math.floor(t * 3) + s.k);
    for (let i = 0; i < 3; i++) { const x = g() * w, y = bottom + g() * h * 0.08; flare(ctx, x, y, 20 + g() * 30, 0.5 + g() * 0.5); }
    // modella stilizzata che avanza sulla passerella
    const z = 0.35 + 0.55 * ((t * 0.12 + s.k * 0.3) % 1), y = hz + (bottom - hz) * z * z, sc = 0.25 + z * 1.1, sway = Math.sin(t * 5) * 6 * sc;
    ctx.save(); ctx.translate(w / 2 + sway, y); ctx.scale(sc, sc);
    ctx.shadowBlur = 24; ctx.shadowColor = s.hl; ctx.fillStyle = 'rgba(8,6,14,.95)'; ctx.strokeStyle = s.hl; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.moveTo(-8, -150); ctx.lineTo(8, -150); ctx.lineTo(14, -95); ctx.lineTo(48, -10); ctx.lineTo(-48, -10); ctx.lineTo(-14, -95); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.arc(0, -168, 14, 0, TAU); ctx.fill(); ctx.stroke();
    const step = Math.sin(t * 5);
    ctx.beginPath(); ctx.moveTo(-10, -10); ctx.lineTo(-10 + step * 8, 30); ctx.moveTo(10, -10); ctx.lineTo(10 - step * 8, 30); ctx.stroke();
    ctx.restore();
    sparkles(ctx, w, h * 0.6, t, s.hl, 30);
  },

  cinema(ctx, w, h, t, s) {
    // fascio del proiettore con polvere
    const px = w * 0.92, py = h * 0.08;
    const beam = ctx.createRadialGradient(px, py, 10, px, py, h * 0.7);
    beam.addColorStop(0, 'rgba(255,240,210,.45)'); beam.addColorStop(1, 'transparent');
    ctx.fillStyle = beam; ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(-w * 0.1, h * 0.12); ctx.lineTo(-w * 0.1, h * 0.62); ctx.fill();
    for (let i = 0; i < 40; i++) {
      const x = (i * 97 + t * 12 * (i % 3 + 1)) % w, y = h * 0.15 + ((i * 53 + Math.sin(t + i) * 15) % (h * 0.4));
      ctx.fillStyle = `rgba(255,245,220,${0.15 + (i % 5) * 0.08})`; ctx.fillRect(x, y, 2, 2);
    }
    // pellicola che scorre in diagonale
    ctx.save(); ctx.translate(w * 0.5, h * 0.34); ctx.rotate(-0.22);
    const fw = w * 0.32, fh = fw * 0.75, off = (t * 90) % (fw + 14);
    for (let i = -4; i < 4; i++) {
      const x = i * (fw + 14) + off;
      ctx.fillStyle = '#0b0b0f'; ctx.fillRect(x - 7, -fh / 2 - 22, fw + 14, fh + 44);
      const fr = ctx.createLinearGradient(x, -fh / 2, x + fw, fh / 2);
      fr.addColorStop(0, rgba(s.c1, 0.9)); fr.addColorStop(1, rgba(s.c2, 0.9));
      ctx.fillStyle = fr; ctx.fillRect(x, -fh / 2, fw, fh);
      ctx.fillStyle = 'rgba(255,255,255,.8)';
      for (let k = 0; k < 6; k++) { ctx.fillRect(x + k * fw / 6 + 4, -fh / 2 - 16, 8, 9); ctx.fillRect(x + k * fw / 6 + 4, fh / 2 + 7, 8, 9); }
    }
    ctx.restore();
  },

  videogiochi(ctx, w, h, t, s) {
    // griglia synthwave che corre verso l'orizzonte
    const hz = h * 0.3;
    const sun = ctx.createLinearGradient(0, hz - w * 0.3, 0, hz);
    sun.addColorStop(0, '#fde047'); sun.addColorStop(1, s.c1);
    ctx.fillStyle = sun; ctx.beginPath(); ctx.arc(w / 2, hz, w * 0.24, Math.PI, TAU); ctx.fill();
    ctx.fillStyle = 'rgba(5,6,10,1)';
    for (let i = 0; i < 6; i++) ctx.fillRect(w * 0.2, hz - (i + 1) * 9 - ((t * 10) % 9), w * 0.6, 2 + i * 0.6);
    ctx.strokeStyle = rgba(s.hl, 0.7); ctx.lineWidth = 1.6; ctx.shadowBlur = 10; ctx.shadowColor = s.hl;
    for (let i = 0; i < 14; i++) {
      const z = ((i / 14) + t * 0.35) % 1, y = hz + (h * 0.7 - hz) * z * z;
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
    }
    for (let i = -10; i <= 10; i++) { ctx.beginPath(); ctx.moveTo(w / 2 + i * 6, hz); ctx.lineTo(w / 2 + i * w * 0.14, h * 0.72); ctx.stroke(); }
    ctx.shadowBlur = 0;
    // pixel che esplodono a inizio scena
    const g = rnd(3 + s.k), burst = ease(s.p * 1.5);
    for (let i = 0; i < 40; i++) {
      const a = g() * TAU, d = g() * w * 0.5 * burst, x = w / 2 + Math.cos(a) * d, y = h * 0.4 + Math.sin(a) * d * 0.6;
      ctx.fillStyle = [s.hl, s.c1, '#fde047', '#fff'][i % 4]; ctx.globalAlpha = 1 - burst * 0.6; ctx.fillRect(Math.round(x / 6) * 6, Math.round(y / 6) * 6, 6, 6);
    }
    ctx.globalAlpha = 1;
  },

  fumetti(ctx, w, h, t, s) {
    // retino che pulsa
    const step = 16;
    for (let y = 0; y < h * 0.7; y += step) for (let x = (y / step % 2) * step / 2; x < w; x += step) {
      const r = 1 + 3.5 * (0.5 + 0.5 * Math.sin(x * 0.02 + y * 0.015 - t * 2));
      ctx.fillStyle = rgba(s.c1, 0.35); ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
    }
    // linee cinetiche
    ctx.strokeStyle = 'rgba(255,255,255,.25)'; ctx.lineWidth = 2;
    for (let i = 0; i < 36; i++) {
      const a = i / 36 * TAU + t * 0.1, r0 = w * 0.25, r1 = w * 0.9;
      ctx.beginPath(); ctx.moveTo(w / 2 + Math.cos(a) * r0, h * 0.34 + Math.sin(a) * r0); ctx.lineTo(w / 2 + Math.cos(a) * r1, h * 0.34 + Math.sin(a) * r1); ctx.stroke();
    }
    // esplosione con onomatopea che entra a scatto
    const pop = s.p < 0.15 ? ease(s.p / 0.15) * 1.15 : 1 + Math.sin(t * 6) * 0.03;
    const words = ['POW!', 'BAM!', 'WOW!', 'ZAP!'];
    ctx.save(); ctx.translate(w / 2, h * 0.32); ctx.rotate(-0.12); ctx.scale(pop, pop);
    ctx.beginPath();
    for (let i = 0; i < 24; i++) { const r = i % 2 ? w * 0.16 : w * 0.27; const a = i / 24 * TAU; ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r * 0.8); }
    ctx.closePath(); ctx.fillStyle = '#fde047'; ctx.fill(); ctx.lineWidth = 5; ctx.strokeStyle = '#111'; ctx.stroke();
    ctx.font = `900 ${w * 0.12}px Impact, system-ui`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.lineWidth = 8; ctx.strokeStyle = '#111'; ctx.strokeText(words[s.k % 4], 0, 0); ctx.fillStyle = s.c2; ctx.fillText(words[s.k % 4], 0, 0);
    ctx.restore();
  },
};

// Scena finale "info utile": lampadina con raggi.
function tipScene(ctx, w, h, t, s) {
  const cx = w / 2, cy = h * 0.3, R = Math.min(w, h) * 0.1;
  for (let i = 0; i < 16; i++) {
    const a = i / 16 * TAU + t * 0.4, l = R * (2.2 + 0.4 * Math.sin(t * 3 + i)) * ease(s.p * 3);
    ctx.strokeStyle = rgba(s.hl, 0.55); ctx.lineWidth = 3; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(cx + Math.cos(a) * R * 1.4, cy + Math.sin(a) * R * 1.4); ctx.lineTo(cx + Math.cos(a) * l, cy + Math.sin(a) * l); ctx.stroke();
  }
  const gl = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 3);
  gl.addColorStop(0, rgba(s.hl, 0.6)); gl.addColorStop(1, 'transparent'); ctx.fillStyle = gl; ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#fff9c4'; ctx.shadowBlur = 40; ctx.shadowColor = s.hl;
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, TAU); ctx.fill(); ctx.shadowBlur = 0;
  ctx.fillStyle = '#9ca3af'; roundRect(ctx, cx - R * 0.45, cy + R * 0.85, R * 0.9, R * 0.6, 4); ctx.fill();
  sparkles(ctx, w, h * 0.6, t, s.hl, 24);
}

function dot(ctx, x, y, r, col, blur, glow) {
  ctx.save(); ctx.shadowBlur = blur; ctx.shadowColor = glow; ctx.fillStyle = col; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill(); ctx.restore();
}
function ping(ctx, x, y, t, col) {
  const q = (t * 0.8) % 1;
  ctx.strokeStyle = rgba(col, 1 - q); ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x, y, 4 + q * 22, 0, TAU); ctx.stroke();
}
function flare(ctx, x, y, r, a) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, `rgba(255,255,255,${a})`); g.addColorStop(1, 'transparent'); ctx.fillStyle = g; ctx.fillRect(x - r, y - r, r * 2, r * 2);
}
function sparkles(ctx, w, h, t, col, n) {
  for (let i = 0; i < n; i++) {
    const x = (i * 137.5) % w, y = (i * 71.3 + Math.sin(t + i) * 10) % h, a = 0.5 + 0.5 * Math.sin(t * 3 + i * 1.7);
    ctx.fillStyle = rgba(col, a * 0.8); ctx.save(); ctx.translate(x, y); ctx.rotate(Math.PI / 4);
    ctx.fillRect(-1, -5 * a, 2, 10 * a); ctx.fillRect(-5 * a, -1, 10 * a, 2); ctx.restore();
  }
}
function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

// ── Motore: un solo canvas attivo alla volta ─────────────────────────────────────────────
const state = { canvas: null, cat: 'mondo', colors: null, k: 0, tip: false, sceneAt: 0, dur: 4000, raf: 0, paused: false, pausedAt: 0 };

function frame(now) {
  state.raf = requestAnimationFrame(frame);
  const c = state.canvas;
  if (!c || state.paused || document.hidden) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const W = c.clientWidth, H = c.clientHeight;
  if (!W || !H) return;
  if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
  const ctx = c.getContext('2d');
  const t = now / 1000, el = Math.max(0, now - state.sceneAt), p = Math.min(1, el / state.dur);
  const [c1, c2, hl] = state.colors;
  const s = { k: state.k, p, c1, c2, hl };
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);
  // camera: zoom lento e leggera deriva, diversa a ogni scena (effetto Ken Burns)
  const zoom = 1.04 + 0.08 * ease(p), dx = Math.sin(state.k * 1.7) * 14 * p, dy = Math.cos(state.k * 1.3) * 10 * p;
  ctx.save();
  ctx.translate(W / 2 + dx, H / 2 + dy); ctx.scale(zoom, zoom); ctx.translate(-W / 2, -H / 2);
  try { (state.tip ? tipScene : (SCENES[state.cat] || SCENES.mondo))(ctx, W, H, t, s); } catch { /* una scena rotta non ferma il feed */ }
  ctx.restore();
  // transizione d'ingresso: lampo e cerchio che si apre
  if (el < 450) {
    const q = el / 450;
    ctx.fillStyle = `rgba(255,255,255,${0.35 * (1 - q)})`; ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = rgba(hl, 1 - q); ctx.lineWidth = 6 * (1 - q);
    ctx.beginPath(); ctx.arc(W / 2, H * 0.35, q * Math.hypot(W, H) * 0.6, 0, TAU); ctx.stroke();
  }
}

export const anim = {
  /** Collega il canvas del video visibile e i suoi colori. */
  attach(canvas, cat, colors) {
    state.canvas = canvas; state.cat = cat; state.colors = colors; state.paused = false;
    if (!state.raf) state.raf = requestAnimationFrame(frame);
  },
  /** Nuova scena: k = indice, tip = scena finale con l'info utile, dur = durata in ms. */
  scene(k, tip, dur) { state.k = k; state.tip = !!tip; state.dur = dur; state.sceneAt = performance.now(); },
  pause(on) {
    if (on) { state.paused = true; state.pausedAt = performance.now(); }
    else if (state.paused) { state.paused = false; state.sceneAt += performance.now() - state.pausedAt; }
  },
  stop() { state.canvas = null; cancelAnimationFrame(state.raf); state.raf = 0; },
};
