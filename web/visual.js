// Grafiche di Jarvis: grafici, elenchi, numeri grandi, disegni SVG e immagini, con animazioni d'entrata.
// Le usa sia l'app sia la finestra che compare sopra le altre app. Niente HTML del modello: costruiamo noi
// ogni elemento, e i disegni SVG passano da <img>, dove gli script non girano.

const NS = 'http://www.w3.org/2000/svg';
// Solo verde e viola (stile cyberpunk di Kestra): tonalità diverse perché le serie restino distinguibili.
const PALETTE = ['#4ade80', '#a855f7', '#bbf7d0', '#d8b4fe', '#22c55e', '#7c3aed', '#86efac', '#e879f9'];

function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) k === 'style' ? (e.style.cssText = v) : e.setAttribute(k, v);
  for (const k of kids.flat()) if (k != null) e.append(k.nodeType ? k : document.createTextNode(String(k)));
  return e;
}
function svg(tag, attrs = {}, ...kids) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, v);
  for (const k of kids) if (k) e.append(k);
  return e;
}
const fmt = (v, unit) => `${Number(v).toLocaleString('it-IT', { maximumFractionDigits: 1 })}${unit ? ' ' + unit : ''}`;

function bars(v) {
  const max = Math.max(...v.items.map(i => Math.abs(i.value)), 1);
  return el('div', { class: 'v-bars' }, v.items.map((it, k) => el('div', { class: 'v-bar', style: `--d:${k * 90}ms` },
    el('span', { class: 'v-label' }, it.label),
    el('span', { class: 'v-track' }, el('span', { class: 'v-fill', style: `--w:${Math.max(2, Math.abs(it.value) / max * 100)}%;--c:${PALETTE[k % PALETTE.length]}` })),
    el('span', { class: 'v-val' }, fmt(it.value, v.unit)))));
}

function line(v) {
  const W = 300, H = 140, P = 18;
  const vals = v.items.map(i => i.value);
  const lo = Math.min(...vals), hi = Math.max(...vals), span = hi - lo || 1;
  const pts = vals.map((y, i) => [P + (vals.length < 2 ? 0 : i * (W - 2 * P) / (vals.length - 1)), H - P - (y - lo) / span * (H - 2 * P)]);
  const d = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');
  const s = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'v-line', role: 'img', 'aria-label': v.title || 'grafico' },
    svg('path', { d: d + ` L${pts.at(-1)[0]} ${H - P} L${pts[0][0]} ${H - P} Z`, class: 'v-area' }),
    svg('path', { d, class: 'v-stroke', pathLength: '1' }));
  pts.forEach((p, i) => s.append(svg('circle', { cx: p[0], cy: p[1], r: 3.5, class: 'v-dot', style: `--d:${400 + i * 80}ms` })));
  const labels = el('div', { class: 'v-axis' }, v.items.map(i => el('span', {}, i.label)));
  return el('div', {}, s, labels, el('div', { class: 'v-range muted' }, `min ${fmt(lo, v.unit)} · max ${fmt(hi, v.unit)}`));
}

function pie(v) {
  const total = v.items.reduce((a, i) => a + Math.max(0, i.value), 0) || 1;
  const R = 15.9155; // circonferenza 100: le percentuali diventano lunghezze
  const s = svg('svg', { viewBox: '0 0 42 42', class: 'v-pie', role: 'img', 'aria-label': v.title || 'grafico a torta' });
  let acc = 0;
  v.items.forEach((it, k) => {
    const pct = Math.max(0, it.value) / total * 100;
    s.append(svg('circle', { cx: 21, cy: 21, r: R, fill: 'none', stroke: PALETTE[k % PALETTE.length], 'stroke-width': 6,
      'stroke-dasharray': `${pct} ${100 - pct}`, 'stroke-dashoffset': 25 - acc, class: 'v-slice', style: `--d:${k * 120}ms` }));
    acc += pct;
  });
  const legend = el('div', { class: 'v-legend' }, v.items.map((it, k) => el('span', {}, el('i', { style: `background:${PALETTE[k % PALETTE.length]}` }), `${it.label} ${Math.round(Math.max(0, it.value) / total * 100)}%`)));
  return el('div', { class: 'v-pierow' }, s, legend);
}

function list(v) {
  return el('ol', { class: 'v-list' }, v.items.map((it, k) => el('li', { style: `--d:${k * 110}ms` }, it.label, it.value != null && it.value !== '' ? el('b', {}, ' ' + fmt(it.value, v.unit)) : null)));
}

function bigText(v) {
  return el('div', { class: 'v-text' }, v.text);
}

/** Un disegno SVG fatto da Jarvis: mostrato come immagine, così eventuali script non partono. */
function drawing(v) {
  return el('img', { class: 'v-img', alt: v.title || 'disegno', src: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(v.svg) });
}

function image(v) {
  const img = el('img', { class: 'v-img', alt: v.title || 'immagine', referrerpolicy: 'no-referrer', style: 'width:100%;border-radius:10px;border:1px solid #39ff14' });
  if (String(v.url || '').startsWith('/api/devices/screen')) {
    const loadScreen = (attempt = 0) => {
      let tok = localStorage.getItem('jarvis_token') || '';
      try { if (!tok && window.JarvisNative) tok = JSON.parse(window.JarvisNative.getConfig() || '{}').token || ''; } catch {}
      fetch('/api/devices/screen', { headers: tok ? { Authorization: 'Bearer ' + tok } : {} })
        .then(r => r.json())
        .then(d => {
          if (d?.image) img.src = 'data:image/jpeg;base64,' + d.image;
          if (attempt < 2) setTimeout(() => loadScreen(attempt + 1), 2600);
        }).catch(() => {});
    };
    loadScreen(0);
  } else {
    img.src = v.url;
  }
  return img;
}

// ───────── Grafiche ricche (27/11): pagina strutturata, galleria, linea del tempo, schema disegnato ─────────

/** Apre un link fuori da Kestra: browser del telefono, del PC (HUD) o una nuova scheda. */
function openLink(url) {
  if (!/^https:\/\//i.test(url)) return;
  try { if (typeof window.kestraOpenLink === 'function') return window.kestraOpenLink(url); } catch {}
  try { if (window.JarvisNative?.openUrl) return window.JarvisNative.openUrl(url); } catch {}
  try { if (window.pywebview?.api?.open) return window.pywebview.api.open(url); } catch {}
  window.open(url, '_blank', 'noopener');
}
const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, '').replace(/^(it|en)\.wikipedia\.org$/, 'Wikipedia').replace(/^commons\.wikimedia\.org$/, 'Commons').replace(/^wikidata\.org$/, 'Wikidata'); } catch { return 'link'; } };
const link = (url, label) => el("a", { class: "v-link", href: url, rel: "noopener" }, label || `↗ ${host(url)}`);
const initials = (name) => String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase();

/** Una foto vera; se non si carica, al suo posto le iniziali (mai un'immagine inventata). */
function photo(src, name, cls) {
  const ph = el('div', { class: `v-ph ${cls}` }, initials(name));
  if (!src) return ph;
  const img = el('img', { class: `v-photo ${cls}`, src, alt: name || '', loading: 'lazy', referrerpolicy: 'no-referrer' });
  img.addEventListener('error', () => img.replaceWith(ph), { once: true });
  return img;
}

function cards(items, shape = 'people') {
  return el('div', { class: `v-cards v-cards-${shape}` }, items.map((it, k) => {
    // Una voce senza foto in una galleria: niente riquadro vuoto grande, solo il testo.
    const pic = shape === 'people' || it.image ? photo(it.image, it.name || it.label, shape === 'people' ? 'round' : 'square') : null;
    const card = el('div', { class: 'v-card' + (pic ? '' : ' nopic'), style: `--d:${Math.min(k, 16) * 50}ms` },
      pic,
      el('b', { class: 'v-name' }, it.name || it.label),
      it.role ? el('span', { class: 'v-role' }, it.role) : null,
      it.url ? link(it.url) : null);
    return card;
  }));
}

function timelineBody(items) {
  return el('ol', { class: 'v-tl' }, items.map((it, k) => el('li', { style: `--d:${k * 80}ms` },
    el('span', { class: 'v-tl-date' }, it.date || ''), el('b', {}, it.name || it.label), it.role || it.text ? el('span', { class: 'v-role' }, it.role || it.text) : null,
    it.url ? link(it.url) : null)));
}

function section(s) {
  const asChart = (fn) => fn({ items: s.items.map(i => ({ label: i.name, value: i.value })), unit: s.unit, title: s.title });
  const body = s.kind === 'people' || s.kind === 'gallery' ? cards(s.items, s.kind)
    : s.kind === 'timeline' ? timelineBody(s.items)
      : s.kind === 'bars' ? asChart(bars) : s.kind === 'line' ? asChart(line) : s.kind === 'pie' ? asChart(pie)
        : s.kind === 'text' ? el('p', { class: 'v-para' }, s.text)
          : s.kind === 'links' ? el('div', { class: 'v-links' }, s.items.filter(i => i.url).map(i => link(i.url, `↗ ${i.name}`)))
            : el('ol', { class: 'v-list' }, s.items.map((it, k) => el('li', { style: `--d:${k * 80}ms` }, it.name, it.role ? el('span', { class: 'v-role' }, ' · ' + it.role) : null, it.url ? link(it.url) : null)));
  return el('section', { class: 'v-sec' }, s.title ? el('h4', {}, s.title, s.items?.length > 3 ? el('small', {}, ` ${s.items.length}`) : null) : null, body);
}

function sourcesRow(src) {
  return src?.length ? el('div', { class: 'v-src' }, 'Fonti: ', src.map(x => link(x.url, x.title || host(x.url)))) : null;
}

function page(v) {
  const hero = el('div', { class: 'v-hero' + (v.image ? '' : ' noimg') },
    v.image ? photo(v.image, v.title, 'hero') : null,
    el('div', { class: 'v-hero-t' },
      el('h3', {}, v.title),
      v.subtitle ? el('span', { class: 'v-sub' }, v.subtitle) : null,
      v.text ? el('p', { class: 'v-para' }, v.text) : null,
      v.url ? link(v.url, `↗ Leggi tutto su ${host(v.url)}`) : null));
  const facts = v.facts?.length ? el('dl', { class: 'v-facts' }, v.facts.map(f => el('div', {}, el('dt', {}, f.label), el('dd', {}, f.value)))) : null;
  return el('div', { class: 'v-page' }, hero, facts, (v.sections || []).map(section), sourcesRow(v.sources));
}

function gallery(v) { return el('div', {}, cards(v.items, 'gallery'), sourcesRow(v.sources)); }
function timeline(v) { return el('div', {}, timelineBody(v.items), sourcesRow(v.sources)); }

const STATUS_COLOR = { ok: '#4ade80', warn: '#d8b4fe', bad: '#ff4fd8', info: '#a855f7' };
const STATUS_TXT = { ok: 'a posto', warn: 'da controllare', bad: 'problema', info: '' };
// Sagome leggere dietro le parti, così "il robottino" si riconosce anche con poche parti.
const SILHOUETTE = {
  robot: 'M120 18h60v40h-60z M135 58h30v10h-30z M105 68h90v70h-90z M105 78l-35 40 M195 78l35 40 M125 138v36 M175 138v36 M112 174h26 M162 174h26',
  pc: 'M60 20h180v110h-180z M130 130h40v20h-40z M100 150h100 M70 170h160v14h-160z',
  auto: 'M30 120l25-40h110l40 40h65v35h-240z M70 160a16 16 0 1 0 1 0 M220 160a16 16 0 1 0 1 0',
  corpo: 'M150 14a18 18 0 1 0 1 0 M150 50v70 M150 64l-45 40 M150 64l45 40 M150 120l-30 64 M150 120l30 64',
  generico: '',
};

function diagram(v) {
  const W = 300, H = 200;
  const pos = new Map(v.parts.map(p => [p.id, [p.x / 100 * W, p.y / 100 * H]]));
  const s = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'v-diag', role: 'img', 'aria-label': v.title || 'schema' });
  const sil = SILHOUETTE[v.shape] || '';
  if (sil) s.append(svg('path', { d: sil, class: 'v-sil' }));
  for (const [a, b] of v.links || []) {
    const [x1, y1] = pos.get(a), [x2, y2] = pos.get(b);
    s.append(svg('path', { d: `M${x1} ${y1} L${x2} ${y1} L${x2} ${y2}`, class: 'v-trace', pathLength: '1' }));
  }
  v.parts.forEach((p, k) => {
    const [x, y] = pos.get(p.id);
    const c = STATUS_COLOR[p.status] || STATUS_COLOR.info;
    const w = Math.max(34, Math.min(96, p.label.length * 5.6 + 14));
    const g = svg('g', { class: 'v-part v-' + p.status, style: `--c:${c};--d:${k * 90}ms` });
    if (p.status === 'bad') g.append(svg('circle', { cx: x, cy: y, r: 20, class: 'v-alarm' }));
    g.append(svg('rect', { x: x - w / 2, y: y - 9, width: w, height: 18, rx: 8 }));
    const t = svg('text', { x, y: y + 3.6, 'text-anchor': 'middle' }); t.textContent = p.label; g.append(t);
    s.append(g);
  });
  const notes = v.parts.filter(p => p.note || p.status !== 'info')
    .sort((a, b) => ['bad', 'warn', 'info', 'ok'].indexOf(a.status) - ['bad', 'warn', 'info', 'ok'].indexOf(b.status));
  return el('div', {}, s, notes.length ? el('ul', { class: 'v-notes' }, notes.map(p => el('li', { style: `--c:${STATUS_COLOR[p.status]}` },
    el('i', {}), el('b', {}, p.label), STATUS_TXT[p.status] ? el('em', {}, ` ${STATUS_TXT[p.status]}`) : null, p.note ? ` — ${p.note}` : ''))) : null);
}

const KINDS = { bars, line, pie, list, text: bigText, svg: drawing, image, page, gallery, timeline, diagram };

/** Ritorna l'elemento della grafica, oppure null se i dati non bastano. */
export function renderVisual(v) {
  if (!v || !KINDS[v.kind]) return null;
  if (['bars', 'line', 'pie', 'list', 'gallery', 'timeline'].includes(v.kind) && !(v.items || []).length) return null;
  if (v.kind === 'diagram' && !(v.parts || []).length) return null;
  if (v.kind === 'page' && !v.title) return null;
  const body = KINDS[v.kind](v);
  const fig = el('figure', { class: 'visual v-' + v.kind },
    v.title && v.kind !== 'page' ? el('figcaption', {}, v.title) : null, body,
    v.text && !['text', 'page'].includes(v.kind) ? el('p', { class: 'v-note' }, v.text) : null);
  // I link delle schede si aprono fuori da Kestra (browser), senza perdere la pagina.
  fig.addEventListener('click', (e) => {
    const a = e.target.closest?.('a.v-link');
    if (!a) return;
    e.preventDefault(); e.stopPropagation();
    openLink(a.getAttribute('href'));
  });
  return fig;
}

export const VISUAL_CSS = `
.visual, .visual * { box-sizing: border-box; }
.visual > * { min-width: 0; }
.visual { margin: 0; max-width: 100%; overflow: hidden; background: rgba(0,0,0,.95); border: 1px solid #39ff14; border-radius: 16px; padding: 14px; display: flex; flex-direction: column; gap: 10px;
  color: #e5ffe5; animation: v-in .45s cubic-bezier(.2,.9,.3,1.2) both; box-shadow: 0 0 24px rgba(57,255,20,.22); }
.visual figcaption { font-weight: 650; font-size: 1rem; }
.v-note { color: #8fb08f; font-size: .88rem; margin: 0; }
@keyframes v-in { from { opacity: 0; transform: translateY(14px) scale(.96); } to { opacity: 1; transform: none; } }
.v-bars { display: flex; flex-direction: column; gap: 8px; }
.v-bar { display: grid; grid-template-columns: minmax(60px, 32%) 1fr auto; gap: 8px; align-items: center; font-size: .9rem; animation: v-in .4s both; animation-delay: var(--d); }
.v-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.v-track { height: 12px; background: #152a15; border-radius: 6px; overflow: hidden; }
.v-fill { display: block; height: 100%; width: var(--w); background: var(--c); border-radius: 6px; box-shadow: 0 0 10px var(--c); transform-origin: left; animation: v-grow .9s cubic-bezier(.2,.8,.2,1) both; animation-delay: calc(var(--d) + 150ms); }
@keyframes v-grow { from { transform: scaleX(0); } }
.v-val { font-variant-numeric: tabular-nums; color: #8fb08f; }
.v-line { width: 100%; height: auto; }
.v-stroke { fill: none; stroke: #39ff14; stroke-width: 2.5; stroke-linejoin: round; stroke-dasharray: 1; stroke-dashoffset: 1; animation: v-draw 1.2s ease-out forwards; filter: drop-shadow(0 0 4px #39ff14); }
.v-area { fill: rgba(57,255,20,.12); animation: v-fade 1.2s ease-out both; }
.v-dot { fill: #d8b4fe; opacity: 0; animation: v-fade .3s forwards; animation-delay: var(--d); }
@keyframes v-draw { to { stroke-dashoffset: 0; } }
@keyframes v-fade { from { opacity: 0; } to { opacity: 1; } }
.v-axis { display: flex; justify-content: space-between; gap: 4px; font-size: .72rem; color: #8fb08f; }
.v-axis span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.v-range { font-size: .78rem; color: #8fb08f; }
.v-pierow { display: flex; align-items: center; gap: 14px; }
.v-pie { width: 120px; height: 120px; flex: none; transform: rotate(-90deg); }
.v-slice { animation: v-fade .5s both; animation-delay: var(--d); }
.v-legend { display: flex; flex-direction: column; gap: 4px; font-size: .85rem; }
.v-legend i { display: inline-block; width: 10px; height: 10px; border-radius: 3px; margin-right: 6px; }
.v-list { margin: 0; padding-left: 22px; display: flex; flex-direction: column; gap: 6px; }
.v-list li { animation: v-in .4s both; animation-delay: var(--d); }
.v-list b { color: #39ff14; font-weight: 600; }
.v-text { font-size: 1.6rem; font-weight: 700; line-height: 1.25; text-align: center; background: linear-gradient(90deg, #39ff14, #a855f7, #39ff14); background-size: 200% 100%;
  -webkit-background-clip: text; background-clip: text; color: transparent; animation: v-shine 3s linear infinite; }
@keyframes v-shine { to { background-position: -200% 0; } }
/* Stile cyberpunk: angoli tagliati, didascalia in font tecnico, barre squadrate. */
.visual { border-radius: 0; clip-path: polygon(0 0, calc(100% - 12px) 0, 100% 12px, 100% 100%, 12px 100%, 0 calc(100% - 12px));
  background: repeating-linear-gradient(0deg, rgba(57,255,20,.04) 0 1px, transparent 1px 3px), rgba(0,0,0,.92); box-shadow: inset 2px 0 0 #a855f7; }
.visual figcaption { font-family: 'Cascadia Code', 'JetBrains Mono', Consolas, 'Roboto Mono', monospace; text-transform: uppercase; letter-spacing: .06em; font-size: .85rem; color: #39ff14; text-shadow: 0 0 8px rgba(57,255,20,.6); }
.visual figcaption::before { content: '▍'; color: #a855f7; margin-right: 4px; }
.v-track, .v-fill, .v-img, .v-legend i { border-radius: 0; }
.v-val { font-family: 'Cascadia Code', Consolas, 'Roboto Mono', monospace; }
.v-img { width: 100%; max-height: 60vh; object-fit: contain; border-radius: 10px; animation: v-fade .6s both; }
/* Pagina strutturata, galleria, linea del tempo, schema. */
.visual.v-page { max-height: min(78vh, 900px); overflow-y: auto; overscroll-behavior: contain; scrollbar-width: thin; scrollbar-color: #a855f7 transparent; }
.v-page { display: flex; flex-direction: column; gap: 14px; }
.v-hero { display: grid; grid-template-columns: minmax(90px, 34%) 1fr; gap: 12px; align-items: start; }
.v-hero.noimg { grid-template-columns: 1fr; }
.v-hero h3 { margin: 0; font-family: 'Cascadia Code', 'JetBrains Mono', Consolas, monospace; text-transform: uppercase; letter-spacing: .05em; font-size: 1.05rem; color: #39ff14; text-shadow: 0 0 10px rgba(57,255,20,.55); }
.v-hero-t { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.v-sub { color: #d8b4fe; font-size: .82rem; }
.v-para { margin: 0; font-size: .9rem; line-height: 1.45; color: #d6f5d6; }
.v-photo.hero, .v-ph.hero { width: 100%; aspect-ratio: 3/4; object-fit: cover; border: 1px solid #39ff14; box-shadow: 0 0 16px rgba(57,255,20,.25), inset 0 0 0 1px #000; }
.v-facts { margin: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(130px, 1fr)); gap: 6px; }
.v-facts > div { border-left: 2px solid #a855f7; padding: 3px 8px; background: rgba(168,85,247,.06); min-width: 0; }
.v-facts dt { font-size: .68rem; text-transform: uppercase; letter-spacing: .06em; color: #8fb08f; }
.v-facts dd { margin: 0; font-size: .86rem; color: #e5ffe5; overflow-wrap: anywhere; }
.v-sec h4 { margin: 0 0 8px; font-family: 'Cascadia Code', Consolas, monospace; font-size: .78rem; text-transform: uppercase; letter-spacing: .08em; color: #d8b4fe; border-bottom: 1px solid rgba(168,85,247,.35); padding-bottom: 4px; }
.v-sec h4 small { color: #39ff14; }
.v-cards { display: grid; gap: 10px; grid-template-columns: repeat(auto-fill, minmax(92px, 1fr)); }
.v-cards-gallery { grid-template-columns: repeat(auto-fill, minmax(120px, 1fr)); }
.v-card { display: flex; flex-direction: column; align-items: center; text-align: center; gap: 3px; min-width: 0; padding: 6px 4px; background: rgba(57,255,20,.035); border: 1px solid rgba(57,255,20,.18); animation: v-in .4s both; animation-delay: var(--d); }
.v-card.nopic { justify-content: center; border-style: dashed; border-color: rgba(168,85,247,.4); }
.v-photo, .v-ph { display: block; flex: none; }
.v-photo.round, .v-ph.round { width: 70px; height: 70px; border-radius: 50%; object-fit: cover; object-position: 50% 20%; border: 2px solid #39ff14; box-shadow: 0 0 12px rgba(57,255,20,.35); }
.v-photo.square, .v-ph.square { width: 100%; aspect-ratio: 4/3; object-fit: cover; border: 1px solid #a855f7; }
.v-ph { display: grid; place-items: center; background: repeating-linear-gradient(45deg, #0b160b 0 6px, #101f10 6px 12px); color: #39ff14; font-family: Consolas, monospace; font-weight: 700; }
.v-name { font-size: .8rem; line-height: 1.15; color: #e5ffe5; overflow-wrap: anywhere; }
.v-role { font-size: .72rem; color: #8fb08f; line-height: 1.15; overflow-wrap: anywhere; }
.v-link { font-size: .7rem; color: #39ff14; text-decoration: none; border-bottom: 1px dotted rgba(57,255,20,.6); cursor: pointer; white-space: nowrap; }
.v-link:hover { color: #d8b4fe; border-color: #d8b4fe; }
.v-src { display: flex; flex-wrap: wrap; gap: 4px 10px; font-size: .72rem; color: #8fb08f; border-top: 1px dashed rgba(57,255,20,.25); padding-top: 8px; }
.v-links { display: flex; flex-wrap: wrap; gap: 6px 12px; }
.v-tl { list-style: none; margin: 0; padding: 0 0 0 16px; border-left: 2px solid #a855f7; display: flex; flex-direction: column; gap: 10px; }
.v-tl li { position: relative; display: flex; flex-direction: column; gap: 2px; animation: v-in .4s both; animation-delay: var(--d); }
.v-tl li::before { content: ''; position: absolute; left: -22px; top: 4px; width: 9px; height: 9px; background: #39ff14; box-shadow: 0 0 8px #39ff14; }
.v-tl-date { font-family: Consolas, monospace; font-size: .74rem; color: #39ff14; }
.v-diag { width: 100%; height: auto; }
.v-sil { fill: none; stroke: rgba(168,85,247,.35); stroke-width: 1.4; stroke-dasharray: 3 3; }
.v-trace { fill: none; stroke: #1fae0a; stroke-width: 1.2; stroke-dasharray: 1; stroke-dashoffset: 1; animation: v-draw 1s ease-out forwards; }
.v-part { animation: v-fade .4s both; animation-delay: var(--d); }
.v-part rect { fill: rgba(0,0,0,.85); stroke: var(--c); stroke-width: 1.3; filter: drop-shadow(0 0 3px var(--c)); }
.v-part text { fill: var(--c); font: 600 8.5px Consolas, 'Roboto Mono', monospace; }
.v-alarm { fill: none; stroke: #ff4fd8; stroke-width: 1.5; transform-box: fill-box; transform-origin: center; animation: v-alarm 1.2s ease-out infinite; }
@keyframes v-alarm { from { opacity: .9; transform: scale(.5); } to { opacity: 0; transform: scale(1.5); } }
.v-notes { list-style: none; margin: 4px 0 0; padding: 0; display: flex; flex-direction: column; gap: 4px; font-size: .84rem; }
.v-notes i { display: inline-block; width: 9px; height: 9px; background: var(--c); box-shadow: 0 0 6px var(--c); margin-right: 6px; }
.v-notes em { color: var(--c); font-style: normal; font-size: .76rem; }

/* ─── LIQUID GLASS (27/11): stesso vetro lucido viola-verde dell'app, angoli morbidi, niente scanline ─── */
.visual { border-radius: 22px; clip-path: none; padding: 16px; color: #EEEAFB; font-family: "Inter", "Segoe UI", system-ui, -apple-system, sans-serif;
  border: 1px solid rgba(216, 180, 254, .28); border-top-color: rgba(255, 255, 255, .30);
  background: linear-gradient(135deg, rgba(255,255,255,.11) 0%, rgba(168,85,247,.13) 28%, rgba(14,9,32,.54) 66%, rgba(74,222,128,.08) 100%),
    linear-gradient(180deg, rgba(28,17,58,.62) 0%, rgba(10,7,22,.74) 100%);
  box-shadow: 0 16px 40px rgba(4,2,12,.50), 0 0 24px rgba(168,85,247,.14), inset 0 1px 0 rgba(255,255,255,.26), inset 0 -1px 0 rgba(74,222,128,.12);
  backdrop-filter: blur(14px) saturate(140%); -webkit-backdrop-filter: blur(14px) saturate(140%); }
.visual figcaption { font-family: inherit; text-transform: none; letter-spacing: .02em; font-size: 1rem; font-weight: 650; color: #F5F1FF; text-shadow: 0 0 14px rgba(168,85,247,.45); }
.visual figcaption::before { content: '●'; font-size: .6em; vertical-align: middle; color: #4ade80; margin-right: 8px; text-shadow: 0 0 10px #4ade80; }
.v-note, .v-range, .v-axis { color: #B9B0D6; }
.v-track { border-radius: 99px; background: rgba(255,255,255,.07); box-shadow: inset 0 1px 2px rgba(0,0,0,.4); }
.v-fill { border-radius: 99px; }
.v-img { border-radius: 16px; border: 1px solid rgba(216,180,254,.28) !important; }
.v-legend i { border-radius: 50%; }
.v-hero h3 { font-family: inherit; text-transform: none; letter-spacing: .01em; font-size: 1.25rem; font-weight: 700; color: #F5F1FF; text-shadow: 0 0 16px rgba(168,85,247,.55), 0 0 6px rgba(74,222,128,.25); }
.v-sub { color: #C4B5FD; }
.v-para { color: #DCD6F0; }
.v-photo.hero, .v-ph.hero { border-radius: 18px; border: 1px solid rgba(255,255,255,.22); box-shadow: 0 10px 28px rgba(4,2,12,.55), 0 0 22px rgba(168,85,247,.25); }
.v-facts > div { border: 1px solid rgba(216,180,254,.18); border-top-color: rgba(255,255,255,.18); border-radius: 14px; padding: 6px 10px;
  background: linear-gradient(180deg, rgba(255,255,255,.07), rgba(20,12,44,.45)); box-shadow: inset 0 1px 0 rgba(255,255,255,.12); }
.v-facts dt { color: #A99FCC; letter-spacing: .04em; }
.v-sec h4 { font-family: inherit; text-transform: none; letter-spacing: .03em; font-size: .9rem; font-weight: 650; color: #E9D5FF; border-bottom: 0; padding-bottom: 0; }
.v-sec h4::before { content: ''; display: inline-block; width: 6px; height: 6px; border-radius: 50%; background: #4ade80; box-shadow: 0 0 8px #4ade80; margin-right: 8px; vertical-align: middle; }
.v-sec h4 small { color: #4ade80; font-weight: 600; }
.v-card { border-radius: 18px; padding: 10px 6px; border: 1px solid rgba(216,180,254,.20); border-top-color: rgba(255,255,255,.24);
  background: linear-gradient(160deg, rgba(255,255,255,.09) 0%, rgba(139,92,246,.10) 40%, rgba(12,8,28,.50) 100%);
  box-shadow: 0 8px 20px rgba(4,2,12,.35), inset 0 1px 0 rgba(255,255,255,.18); transition: transform .2s, box-shadow .2s, border-color .2s; }
.v-card:hover { transform: translateY(-2px); border-color: rgba(74,222,128,.45); box-shadow: 0 12px 26px rgba(4,2,12,.45), 0 0 18px rgba(74,222,128,.18), inset 0 1px 0 rgba(255,255,255,.26); }
.v-card.nopic { border-style: solid; border-color: rgba(216,180,254,.16); }
.v-photo.round, .v-ph.round { border: 2px solid rgba(255,255,255,.28); box-shadow: 0 0 0 3px rgba(168,85,247,.25), 0 6px 18px rgba(4,2,12,.5), 0 0 16px rgba(74,222,128,.22); }
.v-photo.square, .v-ph.square { border-radius: 12px; border: 1px solid rgba(255,255,255,.18); }
.v-ph { background: radial-gradient(circle at 30% 25%, rgba(255,255,255,.18), rgba(139,92,246,.30) 45%, rgba(14,9,32,.85)); color: #F5F1FF; font-family: inherit; letter-spacing: .04em; }
.v-name { color: #F5F1FF; font-weight: 650; }
.v-role { color: #B9B0D6; }
.v-link { display: inline-block; border: 1px solid rgba(74,222,128,.35); border-radius: 99px; padding: 2px 9px; margin-top: 2px; color: #86efac;
  background: linear-gradient(180deg, rgba(255,255,255,.08), rgba(20,40,30,.35)); box-shadow: inset 0 1px 0 rgba(255,255,255,.14); }
.v-link:hover { color: #F5F1FF; border-color: rgba(216,180,254,.6); background: linear-gradient(180deg, rgba(255,255,255,.12), rgba(139,92,246,.35)); }
.v-src { border-top: 1px solid rgba(216,180,254,.16); color: #A99FCC; }
.v-tl { border-left: 2px solid rgba(168,85,247,.55); }
.v-tl li::before { border-radius: 50%; background: #4ade80; }
.v-tl-date { font-family: inherit; color: #86efac; }
.v-sil { stroke: rgba(196,181,253,.30); stroke-dasharray: none; stroke-width: 1.2; }
.v-trace { stroke: rgba(134,239,172,.7); }
.v-part rect { fill: rgba(20,12,44,.78); }
.v-part text { font: 600 8.5px "Inter", "Segoe UI", system-ui, sans-serif; }
.v-notes i { border-radius: 50%; }
.visual.v-page { scrollbar-color: rgba(168,85,247,.6) transparent; }
`;
