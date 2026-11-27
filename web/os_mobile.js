// Kestra OS Mobile: cassetto App, cartelle automatiche, dock preferite e stato Launcher
// integrati con l'estetica cyberpunk attuale di Kestra (#05020a, #39ff14, #a855f7).

const CAT_ICONS = {
  'Social e chat': '💬',
  'Internet': '🌐',
  'Musica e film': '🎵',
  'Giochi': '🎮',
  'Studio e ufficio': '📚',
  'Grafica e video': '🎨',
  'Vita quotidiana': '☀',
  'Sistema': '⚙',
  'Altro': '▣',
};
const CAT_ORDER = Object.keys(CAT_ICONS);
const PINS_KEY = 'kestra_os_mobile_pins';
// Fila della Home quando non ci sono ancora Preferite: le app di tutti i giorni, se installate.
const DEFAULT_FAVS = [/telefono|phone|dialer/i, /messaggi|messages/i, /whatsapp/i, /chrome|internet|browser/i, /fotocamera|camera/i, /impostazioni|settings/i];

export const OS_MOBILE_CSS = `
.kos-meta { font-family: var(--mono, monospace); font-size: .72rem; letter-spacing: .08em; color: var(--neon, #39ff14);
  display: inline-flex; align-items: center; gap: 8px; white-space: nowrap; }
.kos-meta .kos-bat { color: var(--lilla, #d8b4fe); }

/* ── Cassetto Tutte le App (Liquid Glass + Cyberpunk HUD) ── */
@keyframes kosDrawerUp { from { opacity: 0; transform: translateY(26px) scale(.985); } to { opacity: 1; transform: none; } }
.kos-overlay { position: fixed; inset: 0; z-index: 95;
  background: radial-gradient(120% 55% at 50% 0%, rgba(168,85,247,.16), transparent 55%), rgba(6, 4, 14, .92);
  backdrop-filter: blur(24px) saturate(1.4); -webkit-backdrop-filter: blur(24px) saturate(1.4);
  display: flex; flex-direction: column; padding: calc(8px + env(safe-area-inset-top)) 14px calc(12px + env(safe-area-inset-bottom));
  gap: 10px; overflow: hidden; animation: kosDrawerUp .22s cubic-bezier(.2,.85,.25,1); }
.kos-overlay[hidden] { display: none; }
.kos-drawer-grip { align-self: center; width: 42px; height: 4px; border-radius: 99px; flex: none;
  background: linear-gradient(90deg, rgba(168,85,247,.45), rgba(57,255,20,.6), rgba(168,85,247,.45)); opacity: .8; margin-bottom: -2px; }
.kos-head { display: flex; align-items: center; gap: 8px; padding-bottom: 8px;
  border-bottom: 1px solid rgba(168,85,247,.26); }
.kos-head b { font-family: var(--mono, monospace); font-size: .88rem; letter-spacing: .14em; color: #f3efff;
  text-shadow: 0 0 12px rgba(168,85,247,.55); flex: 1; }
.kos-search { width: 100%; min-height: 44px; padding: 10px 16px;
  background: linear-gradient(135deg, rgba(255,255,255,.08), rgba(168,85,247,.10) 55%, rgba(57,255,20,.05));
  color: var(--text, #eef7f1); border: 1px solid rgba(216,180,254,.32); border-radius: 22px;
  box-shadow: inset 0 1px 0 rgba(255,255,255,.22), 0 6px 20px rgba(0,0,0,.35);
  font-family: var(--mono, monospace); font-size: .88rem; transition: border-color .2s, box-shadow .2s; }
.kos-search::placeholder { color: rgba(216,180,254,.62); }
.kos-search:focus { outline: none; border-color: var(--neon, #39ff14);
  box-shadow: 0 0 0 3px rgba(57,255,20,.14), inset 0 1px 0 rgba(255,255,255,.28); }
.kos-cats { display: flex; gap: 7px; overflow-x: auto; flex: none; padding: 2px 0; scrollbar-width: none; }
.kos-cats::-webkit-scrollbar { display: none; }
.kos-cat { flex: none; padding: 7px 13px; font-family: var(--mono, monospace); font-size: .73rem; letter-spacing: .04em;
  background: linear-gradient(180deg, rgba(255,255,255,.07), rgba(16,8,30,.72)); color: var(--text, #eef7f1);
  border: 1px solid rgba(168,85,247,.32); border-radius: 999px; cursor: pointer;
  box-shadow: inset 0 1px 0 rgba(255,255,255,.16); transition: transform .15s, border-color .2s, background .2s; }
.kos-cat:active { transform: scale(.95); }
.kos-cat.on { background: linear-gradient(135deg, rgba(57,255,20,.22), rgba(14,34,24,.78));
  border-color: var(--neon, #39ff14); color: var(--neon, #39ff14);
  box-shadow: 0 0 14px rgba(57,255,20,.22), inset 0 1px 0 rgba(255,255,255,.24); }
.kos-section-lbl { font-family: var(--mono, monospace); font-size: .66rem; letter-spacing: .18em; color: var(--lilla, #d8b4fe);
  text-transform: uppercase; margin: 4px 4px 6px; display: flex; align-items: center; gap: 6px; }
.kos-section-lbl::after { content: ''; flex: 1; height: 1px; background: linear-gradient(90deg, rgba(168,85,247,.32), transparent); }
.kos-scroll { flex: 1; min-height: 0; overflow-y: auto; -webkit-overflow-scrolling: touch; padding-bottom: 12px; }
.kos-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px 8px; }
.kos-tile { position: relative; display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 9px 4px 8px;
  background: linear-gradient(180deg, rgba(255,255,255,.06), rgba(16, 8, 30, .66));
  border: 1px solid rgba(168,85,247,.22); border-radius: 16px;
  box-shadow: inset 0 1px 0 rgba(255,255,255,.14), 0 4px 12px rgba(0,0,0,.28);
  color: var(--text, #eef7f1); cursor: pointer; text-align: center;
  transition: transform .15s cubic-bezier(.2,.8,.2,1), border-color .2s, background .2s; }
.kos-tile:active { transform: scale(.93); border-color: var(--neon, #39ff14); background: rgba(57,255,20,.12); }
.kos-tile img { width: 44px; height: 44px; object-fit: contain; border-radius: 12px; filter: drop-shadow(0 3px 6px rgba(0,0,0,.45)); }
.kos-tile .kos-ini { width: 44px; height: 44px; display: grid; place-items: center; font-family: var(--mono, monospace);
  font-weight: 700; font-size: .92rem; color: var(--neon, #39ff14);
  background: linear-gradient(145deg, rgba(57,255,20,.12), rgba(168,85,247,.12));
  border: 1px solid rgba(57,255,20,.34); border-radius: 12px; box-shadow: inset 0 1px 0 rgba(255,255,255,.18); }
.kos-tile span { font-size: .71rem; line-height: 1.2; max-width: 100%; overflow: hidden;
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; word-break: break-word; }
.kos-pin { position: absolute; top: 4px; right: 5px; font-size: .72rem; color: var(--muted, #86c9a4); opacity: .65; padding: 2px; }
.kos-pin.on { color: var(--neon, #39ff14); opacity: 1; text-shadow: 0 0 6px rgba(57,255,20,.6); }
.kos-foot { display: flex; gap: 8px; flex-wrap: wrap; padding-top: 8px; border-top: 1px solid rgba(168,85,247,.24); }
.kos-foot .btn { flex: 1; min-width: 104px; min-height: 38px; font-size: .76rem; padding: 6px 10px; border-radius: 999px; }
.kos-favs { display: flex; justify-content: safe center; align-items: flex-start; gap: 6px; padding: 6px 4px 2px; flex: none; z-index: 15; overflow-x: auto; scrollbar-width: none; }
.kos-favs::-webkit-scrollbar { display: none; }
.kos-favs .kos-tile { flex: 0 0 50px; padding: 5px 1px; gap: 3px; }
.kos-favs .kos-tile img, .kos-favs .kos-tile .kos-ini { width: 34px; height: 34px; }
.kos-favs .kos-tile span { font-size: .58rem; -webkit-line-clamp: 1; }

/* ── Home Kestra OS Mobile: estetica Liquid Glass + sfera persistente + ricerca app ── */
#app.kos-home-on > header.top { display: none; }
#app.kos-home-on main { overflow: hidden; padding-bottom: 0; }
main > .kos-h2 { flex: 1 1 0; min-height: 0; flex-shrink: 1; }
.kos-h2 { position: relative; flex: none !important; display: flex; flex-direction: column; min-height: 0; margin: -4px -12px 0;
  background: radial-gradient(90% 42% at 50% 24%, rgba(168,85,247,.14), transparent 62%),
              radial-gradient(75% 35% at 50% 82%, rgba(57,255,20,.06), transparent 65%); }
.kos-status { position: relative; z-index: 12; display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding: 6px 14px 6px; font-family: var(--mono, monospace); font-size: .7rem; color: var(--text, #eef7f1); flex: none; letter-spacing: .04em;
  background: linear-gradient(180deg, rgba(10, 6, 22, .84), rgba(10, 6, 22, .22));
  border-bottom: 1px solid rgba(168,85,247,.16); }
.kos-status b { font-size: .92rem; color: #f6f3ff; letter-spacing: .12em;
  text-shadow: 0 0 12px rgba(57,255,20,.45), 0 0 20px rgba(168,85,247,.35); }
.kos-st-l, .kos-st-r { display: inline-flex; align-items: center; gap: 6px; min-width: 0; color: var(--lilla, #d8b4fe); }
.kos-st-r { gap: 7px; }
.kos-st-pill { display: inline-flex; align-items: center; gap: 4px; padding: 2px 7px; border-radius: 999px;
  background: rgba(168,85,247,.14); border: 1px solid rgba(168,85,247,.26); font-size: .66rem; color: #e9d5ff; }
.kos-st-l img { width: 18px; height: 18px; border-radius: 5px; box-shadow: 0 0 8px rgba(168,85,247,.45); }
.kos-st-l i { width: 6px; height: 6px; border-radius: 50%; background: #555; display: inline-block; }
.kos-st-l i.on { background: var(--neon, #39ff14); box-shadow: 0 0 8px var(--neon, #39ff14); animation: kosPulseDot 2s ease-in-out infinite; }
@keyframes kosPulseDot { 0%, 100% { opacity: 1; transform: scale(1); } 50% { opacity: .55; transform: scale(.82); } }

/* Layer persistente della Sfera di Kestra: resta sempre visibile a ogni scorrimento */
.kos-orb-layer { position: absolute; inset: 0; pointer-events: none; z-index: 6; display: flex; justify-content: center; align-items: flex-start; overflow: hidden; }
.kos-orb-stage { position: relative; pointer-events: auto; transform-origin: top center; will-change: transform; }
.kos-orb-stage::before { content: ''; position: absolute; inset: 6%; border-radius: 50%; pointer-events: none;
  background: radial-gradient(circle, rgba(168,85,247,.20) 0%, rgba(57,255,20,.08) 46%, transparent 72%);
  filter: blur(8px); }

.kos-pages { position: relative; z-index: 3; flex: 1; min-height: 0; display: flex; overflow-x: auto; overflow-y: hidden; scroll-snap-type: x mandatory;
  scrollbar-width: none; -webkit-overflow-scrolling: touch; overscroll-behavior-x: contain; }
.kos-pages::-webkit-scrollbar { display: none; }
.kos-page { flex: 0 0 100%; min-width: 0; scroll-snap-align: start; scroll-snap-stop: always; overflow-y: auto; overflow-x: hidden;
  padding: 6px 12px 10px; scrollbar-width: none; }
.kos-page::-webkit-scrollbar { display: none; }
.kos-page-in { display: flex; flex-direction: column; gap: 10px; transform-origin: center; will-change: transform; }
.kos-pg-spacer { flex: none; height: 118px; pointer-events: none; }
.kos-row4 { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px 8px; }
.kos-rows { align-content: start; }
.kos-h2 .kos-tile { background: transparent; border: 0; box-shadow: none; padding: 4px 2px; border-radius: 14px;
  touch-action: pan-x pan-y; user-select: none; -webkit-user-select: none; }
.kos-h2 .kos-tile:active { background: rgba(168,85,247,.12); transform: scale(.92); }
.kos-h2 .kos-tile img, .kos-h2 .kos-tile .kos-ini, .kos-h2 .kos-folder-ico { width: 48px; height: 48px; border-radius: 14px; }
.kos-h2 .kos-tile img { background: rgba(14, 9, 28, .55); padding: 3px; border: 1px solid rgba(255,255,255,.10);
  box-shadow: 0 5px 14px rgba(0,0,0,.45), inset 0 1px 0 rgba(255,255,255,.16); }
.kos-h2 .kos-tile span { font-size: .67rem; font-weight: 500; -webkit-line-clamp: 1; color: #f2ecff;
  text-shadow: 0 1px 4px rgba(0,0,0,.95); }
.kos-h2 .kos-pin { display: none; }
.kos-empty { min-height: 66px; }
.kos-folder-ico { display: grid; grid-template-columns: 1fr 1fr; gap: 3px; padding: 5px; border-radius: 15px;
  background: linear-gradient(145deg, rgba(255,255,255,.12), rgba(168,85,247,.20) 55%, rgba(16,8,34,.75));
  border: 1px solid rgba(216,180,254,.38);
  box-shadow: inset 0 1px 0 rgba(255,255,255,.28), inset 0 0 12px rgba(168,85,247,.25), 0 6px 16px rgba(0,0,0,.42);
  backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px); }
.kos-h2 .kos-tile .kos-folder-ico img, .kos-folder-ico i { min-width: 0; min-height: 0; width: 100%; height: 100%;
  border-radius: 5px; object-fit: contain; display: block; background: rgba(57,255,20,.08); padding: 0; border: 0; box-shadow: none; }
.kos-dash { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.55fr) minmax(0, 1fr); gap: 6px; align-items: center; }
.kos-col { display: flex; flex-direction: column; gap: 8px; }
.kos-mid { min-width: 0; aspect-ratio: 1 / 1.08; pointer-events: none; }
.kos-brain2 { display: flex; flex-direction: column; aspect-ratio: 1 / 1.08; width: 100%; }
.kos-brain2 .hud-core { flex: 1; min-height: 0; }
.kos-brain2 .caption { flex: none; margin: 0; font-size: .7rem; line-height: 1.25; max-height: 2.5em; overflow: hidden; text-align: center; }
.kos-w { display: flex; flex-direction: column; align-items: center; gap: 4px; background: none; border: 0; padding: 0;
  color: var(--text, #eef7f1); cursor: pointer; touch-action: pan-x pan-y; user-select: none; -webkit-user-select: none;
  transition: transform .15s; }
.kos-w:active { transform: scale(.94); }
.kos-w-circle { position: relative; width: 100%; max-width: 106px; aspect-ratio: 1; border-radius: 50%;
  background: radial-gradient(circle, rgba(8,4,18,.92) 52%, rgba(168,85,247,.14) 70%, rgba(57,255,20,.04) 78%, transparent 80%);
  border: 1px solid rgba(168,85,247,.22);
  box-shadow: 0 6px 20px rgba(0,0,0,.42), 0 0 18px rgba(168,85,247,.18), inset 0 1px 0 rgba(255,255,255,.16); }
.kos-scan { transform-origin: 50px 50px; animation: kosScan 6s linear infinite; }
@keyframes kosScan { to { transform: rotate(360deg); } }
.kos-seg { animation: kosSegIn .5s ease-out both; }
@keyframes kosSegIn { from { opacity: 0; } }
.kos-w-svg { position: absolute; inset: 0; width: 100%; height: 100%; }
.kos-w-in { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; font-family: var(--mono, monospace); line-height: 1.05; }
.kos-w-in b { font-size: .95rem; color: var(--neon, #39ff14); text-shadow: 0 0 6px rgba(57,255,20,.55); letter-spacing: .02em; }
.kos-w-in b.pink { color: var(--primary, #a855f7); font-size: .82rem; text-shadow: 0 0 6px rgba(168,85,247,.7); }
.kos-w-in small { font-size: .52rem; color: var(--lilla, #d8b4fe); letter-spacing: .06em; }
.kos-w-in.act { justify-content: space-between; padding: 14% 0 12%; }
.kos-w-in.top { justify-content: flex-start; padding-top: 20%; }
.kos-w-lbl { font-family: var(--mono, monospace); font-size: .54rem; color: #c4b5fd; text-align: center; line-height: 1.25;
  width: 100%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; text-shadow: 0 1px 3px rgba(0,0,0,.85); }
.kos-w-lbl i { font-style: normal; margin: 0 1px 0 3px; }
.kos-bar-grow { transform-box: fill-box; transform-origin: bottom; animation: kosGrow .9s cubic-bezier(.2,.8,.2,1) both; }
@keyframes kosGrow { from { transform: scaleY(0); } }

/* Barra Liquid Glass principale (cerca app + chiedi a Kestra) */
.kos-glass-wrap { position: relative; z-index: 14; width: 84%; max-width: 380px; align-self: center; margin: 0 auto; }
.kos-glass { position: relative; width: 100%; border-radius: 24px; padding: 3px 4px;
  background: linear-gradient(135deg, rgba(255,255,255,.16), rgba(168,85,247,.14) 48%, rgba(57,255,20,.10));
  border: 1px solid rgba(233,213,255,.28);
  box-shadow: inset 0 1px 0 rgba(255,255,255,.40), inset 0 -8px 18px rgba(168,85,247,.18), 0 10px 28px rgba(0,0,0,.48);
  backdrop-filter: blur(20px) saturate(1.65); -webkit-backdrop-filter: blur(20px) saturate(1.65);
  transition: border-color .2s, box-shadow .2s; }
.kos-glass:focus-within { border-color: rgba(57,255,20,.65);
  box-shadow: inset 0 1px 0 rgba(255,255,255,.42), 0 0 0 3px rgba(57,255,20,.14), 0 10px 28px rgba(0,0,0,.52); }
.kos-glass .composer { margin: 0; padding: 0; background: transparent; border: 0; box-shadow: none; flex-wrap: nowrap; gap: 4px; align-items: center; }
.kos-glass .composer > button:not([aria-label="Invia"]):not([aria-pressed]) { display: none; }
.kos-glass .composer textarea { background: transparent; border: 0; box-shadow: none; min-height: 34px; padding: 7px 10px; font-size: .82rem; color: #f6f3ff; }
.kos-glass .composer textarea::placeholder { color: rgba(233,213,255,.68); }
.kos-glass .composer .btn.icon { width: 34px; height: 34px; min-width: 34px; min-height: 34px; padding: 0; border-radius: 50%; }
.kos-glass .composer .btn.icon svg { width: 16px; height: 16px; }

/* Pannello risultati app live sotto la barra principale */
.kos-quick-apps { margin-top: 8px; padding: 10px 10px 8px; border-radius: 20px;
  background: linear-gradient(160deg, rgba(18, 10, 36, .94), rgba(7, 5, 16, .96));
  border: 1px solid rgba(168,85,247,.42);
  box-shadow: inset 0 1px 0 rgba(255,255,255,.22), 0 14px 36px rgba(0,0,0,.65), 0 0 24px rgba(168,85,247,.18);
  backdrop-filter: blur(22px); -webkit-backdrop-filter: blur(22px);
  display: flex; flex-direction: column; gap: 8px; animation: kosDrawerUp .16s ease-out; }
.kos-quick-apps[hidden] { display: none; }
.kos-qa-head { display: flex; align-items: center; justify-content: space-between; font-family: var(--mono, monospace);
  font-size: .64rem; letter-spacing: .16em; color: var(--lilla, #d8b4fe); text-transform: uppercase; padding: 0 2px; }
.kos-qa-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; }
.kos-qa-grid .kos-tile { padding: 6px 2px; gap: 4px; background: rgba(255,255,255,.04); border: 1px solid rgba(168,85,247,.20); border-radius: 13px; }
.kos-qa-grid .kos-tile img, .kos-qa-grid .kos-tile .kos-ini { width: 36px; height: 36px; border-radius: 10px; padding: 0; border: 0; }
.kos-qa-grid .kos-tile span { font-size: .64rem; -webkit-line-clamp: 1; }
.kos-qa-ask { width: 100%; display: flex; align-items: center; justify-content: center; gap: 6px;
  padding: 7px 12px; border-radius: 12px; font-family: var(--mono, monospace); font-size: .72rem;
  background: linear-gradient(135deg, rgba(168,85,247,.24), rgba(57,255,20,.14));
  border: 1px solid rgba(57,255,20,.38); color: #eef7f1; cursor: pointer; }
.kos-qa-ask:active { transform: scale(.97); }

.kos-wins { display: flex; flex-direction: column; gap: 8px; }
.kos-wins:empty { display: none; }
.kos-wins .hud-win { position: relative !important; left: auto !important; top: auto !important; width: auto !important; max-width: none; margin: 0; transform: none; }
.kos-dots { position: relative; z-index: 8; display: flex; justify-content: center; gap: 6px; padding: 3px 0 1px; flex: none; }
.kos-dots i { width: 6px; height: 6px; border-radius: 50%; background: rgba(168,85,247,.38); transition: all .25s; }
.kos-dots i.on { width: 20px; border-radius: 99px; background: linear-gradient(90deg, var(--primary, #a855f7), var(--neon, #39ff14));
  box-shadow: 0 0 8px rgba(57,255,20,.55); }
.kos-handle { position: relative; z-index: 8; flex: none; display: flex; flex-direction: column; align-items: center; gap: 3px;
  padding: 4px 0 6px; background: none; border: 0;
  color: rgba(216,180,254,.78); font-family: var(--mono, monospace); font-size: .58rem; letter-spacing: .16em; text-transform: uppercase; cursor: pointer;
  transition: transform .18s ease-out, color .18s; }
.kos-handle i { width: 42px; height: 4px; border-radius: 99px;
  background: linear-gradient(90deg, rgba(168,85,247,.5), rgba(57,255,20,.65), rgba(168,85,247,.5));
  box-shadow: 0 0 8px rgba(168,85,247,.35); transition: width .18s, box-shadow .18s; }
.kos-handle.pulling { color: var(--neon, #39ff14); }
.kos-handle.pulling i { width: 56px; box-shadow: 0 0 12px rgba(57,255,20,.75); }
.kos-editing [data-slot] { animation: kosWiggle .32s ease-in-out infinite alternate; }
.kos-editing [data-slot]:nth-child(2n) { animation-delay: -.16s; }
@keyframes kosWiggle { from { transform: rotate(-1.6deg); } to { transform: rotate(1.6deg); } }
.kos-lift { outline: 2px dashed var(--neon, #39ff14); outline-offset: 2px; animation: none !important; transform: scale(1.06); }
.kos-done { position: absolute; top: 6px; right: 50%; transform: translateX(50%); z-index: 30; }
.kos-ask { width: 100%; margin-top: 6px; }
.kos-caption { margin: -2px 8px 0 !important; font-size: .76rem !important; line-height: 1.3; max-height: 2.7em; overflow: hidden; text-align: center;
  color: rgba(238,247,241,.86); text-shadow: 0 1px 4px rgba(0,0,0,.75); }
`;

export function createMobileOS({ native, nativeCall, nativeJson, toast, onRender, ask }) {
  const supported = !!(native && typeof native.getInstalledApps === 'function');
  let apps = [];
  let loaded = false;
  let open = false;
  let query = '';
  let activeCat = '';
  let editPins = false;
  let overlayEl = null;

  const loadPins = () => {
    try { return JSON.parse(localStorage.getItem(PINS_KEY) || '[]') || []; } catch { return []; }
  };
  let pins = loadPins();
  const savePins = () => { try { localStorage.setItem(PINS_KEY, JSON.stringify(pins)); } catch {} };

  function loadApps(force = false) {
    if (!supported) return;
    if (loaded && !force) return;
    const raw = nativeJson(force ? 'refreshInstalledApps' : 'getInstalledApps');
    if (Array.isArray(raw)) {
      apps = raw;
      loaded = true;
    }
  }

  function isLauncher() {
    return supported && nativeCall('isLauncher') === true;
  }

  function togglePin(pkg) {
    if (pins.includes(pkg)) pins = pins.filter(p => p !== pkg);
    else pins = [...pins, pkg].slice(0, 12);
    savePins();
    renderDrawer();
  }

  function launchApp(a) {
    closeDrawer();
    const ok = nativeCall('openPackage', a.pkg) === true || nativeCall('openApp', a.name) === true;
    if (!ok) toast(`Non riesco ad aprire ${a.name}.`);
  }

  function tileEl(a) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'kos-tile';
    btn.onclick = () => (editPins ? togglePin(a.pkg) : launchApp(a));
    if (a.icon) {
      const img = document.createElement('img');
      img.src = a.icon;
      img.alt = '';
      img.loading = 'lazy';
      btn.append(img);
    } else {
      const ini = document.createElement('div');
      ini.className = 'kos-ini';
      ini.textContent = String(a.name || '?').slice(0, 2).toUpperCase();
      btn.append(ini);
    }
    const lbl = document.createElement('span');
    lbl.textContent = a.name || a.pkg;
    btn.append(lbl);
    if (editPins || pins.includes(a.pkg)) {
      const star = document.createElement('i');
      star.className = 'kos-pin' + (pins.includes(a.pkg) ? ' on' : '');
      star.textContent = pins.includes(a.pkg) ? '★' : '☆';
      btn.append(star);
    }
    return btn;
  }

  function ensureOverlay() {
    if (overlayEl) return overlayEl;
    overlayEl = document.createElement('div');
    overlayEl.id = 'kos-drawer';
    overlayEl.className = 'kos-overlay';
    overlayEl.hidden = true;
    document.body.append(overlayEl);
    return overlayEl;
  }

  function renderDrawer() {
    const el = ensureOverlay();
    el.hidden = !open;
    if (!open) return;
    el.replaceChildren();

    // Maniglia superiore per tirare giù e chiudere
    const grip = document.createElement('div');
    grip.className = 'kos-drawer-grip';

    // Intestazione
    const head = document.createElement('div');
    head.className = 'kos-head';
    const title = document.createElement('b');
    const now = new Date().toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
    const bat = nativeJson('getBattery') || {};
    const batTxt = bat.level >= 0 ? ` · ${bat.charging ? '⚡' : ''}${bat.level}%` : '';
    title.textContent = homeMode() ? '◆ KESTRA' : `◆ KESTRA OS · ${now}${batTxt}`;

    const pinBtn = document.createElement('button');
    pinBtn.type = 'button';
    pinBtn.className = 'hud-pill' + (editPins ? ' active' : '');
    pinBtn.textContent = editPins ? '★ Fine' : '★ Preferite';
    pinBtn.onclick = () => { editPins = !editPins; renderDrawer(); };

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'hud-pill';
    closeBtn.textContent = '✕';
    closeBtn.setAttribute('aria-label', 'Chiudi cassetto app');
    closeBtn.onclick = closeDrawer;

    head.append(title, pinBtn, closeBtn);

    // Ricerca istantanea
    const search = document.createElement('input');
    search.type = 'search';
    search.className = 'kos-search';
    search.placeholder = homeMode() ? 'Cerca un\'app o chiedi a Kestra…' : 'Cerca un\'app sul telefono…';
    search.value = query;
    search.oninput = () => {
      query = search.value;
      renderGridOnly();
    };
    search.onkeydown = (e) => {
      if (e.key === 'Enter') {
        const list = filteredApps();
        if (list[0]) launchApp(list[0]);
        else if (query.trim() && ask) { const q = query.trim(); closeDrawer(); ask(q); }
      } else if (e.key === 'Escape') {
        closeDrawer();
      }
    };

    // Cartelle / categorie (nella tendina le app sono libere: le cartelle si vedono solo aprendone una dalla Home)
    const catsWrap = document.createElement('div');
    catsWrap.className = 'kos-cats';
    if (homeMode() && !activeCat) catsWrap.style.display = 'none';
    const counts = {};
    for (const a of apps) counts[a.cat || 'Altro'] = (counts[a.cat || 'Altro'] || 0) + 1;
    const catKeys = [''].concat(CAT_ORDER.filter(c => counts[c]));
    for (const c of catKeys) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'kos-cat' + (activeCat === c ? ' on' : '');
      b.textContent = c ? `${CAT_ICONS[c] || '▣'} ${c} (${counts[c]})` : `◈ Tutte (${apps.length})`;
      b.onclick = () => { activeCat = c; query = ''; search.value = ''; renderDrawer(); };
      catsWrap.append(b);
    }

    // Corpo scorrevole (preferite + griglia app)
    const scroll = document.createElement('div');
    scroll.className = 'kos-scroll';

    function filteredApps() {
      const q = query.trim().toLowerCase();
      return apps.filter(a => {
        if (q) return (a.name || '').toLowerCase().includes(q) || (a.cat || '').toLowerCase().includes(q);
        return !activeCat || (a.cat || 'Altro') === activeCat;
      });
    }

    function renderGridOnly() {
      scroll.replaceChildren();
      const q = query.trim();
      if (!q && !activeCat && pins.length) {
        const pinned = pins.map(p => apps.find(a => a.pkg === p)).filter(Boolean);
        if (pinned.length) {
          const lbl = document.createElement('div');
          lbl.className = 'kos-section-lbl';
          lbl.textContent = '★ Preferite';
          const g = document.createElement('div');
          g.className = 'kos-grid';
          for (const a of pinned) g.append(tileEl(a));
          scroll.append(lbl, g);
        }
      }
      const list = filteredApps();
      const lbl = document.createElement('div');
      lbl.className = 'kos-section-lbl';
      lbl.style.marginTop = (!q && !activeCat && pins.length) ? '12px' : '2px';
      lbl.textContent = q ? `Risultati (${list.length})` : (activeCat ? `${CAT_ICONS[activeCat] || '▣'} ${activeCat}` : `Tutte le app (${list.length})`);
      const grid = document.createElement('div');
      grid.className = 'kos-grid';
      if (!list.length && q && ask) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'btn primary kos-ask';
        b.textContent = `◆ Chiedi a Kestra: "${q}"`;
        b.onclick = () => { closeDrawer(); ask(q); };
        scroll.append(lbl, b);
      } else if (!list.length) {
        const empty = document.createElement('p');
        empty.className = 'muted small';
        empty.textContent = 'Nessuna app trovata.';
        scroll.append(lbl, empty);
      } else {
        for (const a of list) grid.append(tileEl(a));
        scroll.append(lbl, grid);
      }
    }
    renderGridOnly();

    // Controlli rapidi sistema in fondo
    const foot = document.createElement('div');
    foot.className = 'kos-foot';
    const bSys = document.createElement('button');
    bSys.type = 'button';
    bSys.className = 'btn';
    bSys.textContent = '⚙ Impostazioni Android';
    bSys.onclick = () => { closeDrawer(); nativeCall('openSystemSettings'); };

    const bHome = document.createElement('button');
    bHome.type = 'button';
    bHome.className = 'btn' + (isLauncher() ? '' : ' primary');
    bHome.textContent = isLauncher() ? '🏠 Cambia Home' : '🏠 Imposta Kestra Home';
    bHome.onclick = () => { closeDrawer(); nativeCall('openLauncherSettings'); setTimeout(() => onRender?.(), 2500); };

    const bRef = document.createElement('button');
    bRef.type = 'button';
    bRef.className = 'btn';
    bRef.textContent = '↻ Rileggi app';
    bRef.onclick = () => { loadApps(true); renderDrawer(); toast(`Caricate ${apps.length} app.`); };

    foot.append(bSys, bHome, bRef);
    el.append(grip, head, search, catsWrap, scroll, foot);

    // Gesto tira giù dalla testata o in cima alla lista per chiudere la tendina
    let dsy = null, dsx = null, dStartScroll = 0;
    el.ontouchstart = (e) => {
      if (e.touches.length !== 1) return;
      dsy = e.touches[0].clientY;
      dsx = e.touches[0].clientX;
      dStartScroll = scroll.scrollTop;
    };
    el.ontouchend = (e) => {
      if (dsy == null) return;
      const t = e.changedTouches[0];
      const dy = t.clientY - dsy, dx = t.clientX - dsx;
      dsy = null;
      if (dy > 75 && Math.abs(dy) > Math.abs(dx) * 1.4 && dStartScroll <= 2 && scroll.scrollTop <= 2) closeDrawer();
    };
  }

  function openDrawer() {
    if (!supported) return;
    loadApps(false);
    open = true;
    editPins = false;
    renderDrawer();
  }

  function closeDrawer() {
    if (!open) return false;
    open = false;
    editPins = false;
    query = '';
    if (overlayEl) overlayEl.hidden = true;
    return true;
  }

  // Tasto Indietro di Android: chiude prima la cartella/cassetto App
  window.kestraBack = () => {
    if (open) {
      if (activeCat) { activeCat = ''; renderDrawer(); return true; }
      return closeDrawer();
    }
    return false;
  };

  function headerMeta(h) {
    if (!supported || !isLauncher()) return null;
    const now = new Date().toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
    const bat = nativeJson('getBattery') || {};
    return h('span', { class: 'kos-meta' },
      now,
      bat.level >= 0 ? h('span', { class: 'kos-bat' }, `${bat.charging ? '⚡' : ''}${bat.level}%`) : null);
  }

  // Fila di app fissa nella schermata principale (come il dock di una Home vera):
  // le ★ Preferite, altrimenti telefono/messaggi/WhatsApp/browser/fotocamera/impostazioni, e "◆" per tutte.
  let favsScheduled = false;
  function favStrip(h) {
    if (!supported || homeMode()) return null;
    if (!loaded) {
      // L'elenco con le icone si prepara in sottofondo all'avvio: lo chiediamo appena è pronto, senza bloccare il primo disegno.
      if (!favsScheduled) { favsScheduled = true; setTimeout(() => { loadApps(false); if (loaded) onRender?.(); }, 1200); }
      return null;
    }
    let list = pins.map(p => apps.find(a => a.pkg === p)).filter(Boolean);
    if (!list.length) {
      for (const re of DEFAULT_FAVS) {
        const a = apps.find(x => re.test(x.name || '') && !list.includes(x));
        if (a) list.push(a);
      }
    }
    list = list.slice(0, 6);
    const all = document.createElement('button');
    all.type = 'button';
    all.className = 'kos-tile';
    all.title = 'Tutte le app e cartelle';
    const ini = document.createElement('div');
    ini.className = 'kos-ini';
    ini.textContent = '◆';
    const lbl = document.createElement('span');
    lbl.textContent = 'App';
    all.append(ini, lbl);
    all.onclick = openDrawer;
    return h('div', { class: 'kos-favs', role: 'toolbar', 'aria-label': 'App preferite' }, ...list.map(tileEl), all);
  }

  // ── Home Kestra OS: attiva da sola quando Kestra è l'App Home di Android; si può forzare da Impostazioni. ──
  const HOME_KEY = 'kestra_os_home';
  function homePref() { try { return localStorage.getItem(HOME_KEY); } catch { return null; } }
  function homeMode() {
    if (!supported) return false;
    const p = homePref();
    if (p === '1') return true;
    if (p === '0') return false;
    return isLauncher();
  }
  function setHomeMode(on) { try { localStorage.setItem(HOME_KEY, on ? '1' : '0'); } catch {} onRender?.(); }

  function favApps() {
    let list = pins.map(p => apps.find(a => a.pkg === p)).filter(Boolean);
    if (!list.length) {
      for (const re of DEFAULT_FAVS) {
        const a = apps.find(x => re.test(x.name || '') && !list.includes(x));
        if (a) list.push(a);
      }
    }
    return list;
  }

  function folderTile(cat, list) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'kos-tile';
    btn.dataset.kosKey = 'cat:' + cat;
    const ico = document.createElement('div');
    ico.className = 'kos-folder-ico';
    for (const a of list.slice(0, 4)) {
      if (a.icon) { const im = document.createElement('img'); im.src = a.icon; im.alt = ''; ico.append(im); }
      else ico.append(document.createElement('i'));
    }
    const lbl = document.createElement('span');
    lbl.textContent = cat;
    btn.append(ico, lbl);
    btn.onclick = () => { activeCat = cat; query = ''; openDrawer(); };
    return btn;
  }

  // Le app e le schede si spostano scivolando (FLIP): ricordiamo dove stava ogni pezzo nella griglia.
  let lastPos = new Map();
  let gridScroll = 0;
  function animateGrid(grid) {
    requestAnimationFrame(() => {
      if (!grid.isConnected) return;
      grid.scrollTop = gridScroll;
      const next = new Map();
      for (const el of grid.querySelectorAll('[data-kos-key]')) {
        const k = el.dataset.kosKey;
        const p = { x: el.offsetLeft, y: el.offsetTop };
        next.set(k, p);
        const old = lastPos.get(k);
        if (!el.animate) continue;
        if (old && (old.x !== p.x || old.y !== p.y)) {
          el.animate([{ transform: `translate(${old.x - p.x}px, ${old.y - p.y}px)` }, { transform: 'none' }],
            { duration: 420, easing: 'cubic-bezier(.2,.8,.2,1)' });
        } else if (!old && lastPos.size) {
          el.animate([{ opacity: 0, transform: 'scale(.92)' }, { opacity: 1, transform: 'none' }], { duration: 320, easing: 'ease-out' });
        }
      }
      lastPos = next;
    });
  }

  // ── Home dallo schizzo di Alessio (26/11/2026 sera) ──
  // Barra di stato · pagine di app che scorrono (1ª pagina: cartelle + cruscotto con il grafo al centro, cerchi ai lati,
  // barra Liquid Glass per scrivere) · su = tendina con tutte le app · tenendo premuto si spostano app e widget.
  const LAYOUT_KEY = 'kestra_os_layout_v2';
  let page = 0;
  let editMode = false;
  let dragFrom = null;
  const WIDGETS = ['cal', 'act', 'next', 'week'];

  function loadLayout() {
    let L = null;
    try { L = JSON.parse(localStorage.getItem(LAYOUT_KEY) || 'null'); } catch {}
    if (!L || !Array.isArray(L.p1) || !Array.isArray(L.pages) || !Array.isArray(L.w)) L = null;
    const byCat = new Map();
    for (const a of apps) { const c = a.cat || 'Altro'; if (!byCat.has(c)) byCat.set(c, []); byCat.get(c).push(a); }
    const validKey = (k) => k === '' || (k?.startsWith('cat:') ? byCat.has(k.slice(4)) : !!apps.find(a => 'app:' + a.pkg === k));
    if (!L) {
      // Prima pagina: le app raggruppate in cartelle secondo logica, poi le app di tutti i giorni.
      const p1 = CAT_ORDER.filter(c => byCat.get(c)?.length).map(c => 'cat:' + c);
      for (const a of favApps()) if (p1.length < 12) p1.push('app:' + a.pkg);
      while (p1.length < 12) p1.push('');
      L = { p1: p1.slice(0, 12), pages: [], w: WIDGETS.slice() };
    }
    L.p1 = L.p1.map(k => (validKey(k) ? k : ''));
    while (L.p1.length < 12) L.p1.push('');
    // Pagine seguenti: tutte le app una per una; le app nuove si aggiungono in fondo, quelle disinstallate spariscono.
    const placed = new Set();
    L.pages = L.pages.map(pg => pg.map(k => (validKey(k) && k.startsWith('app:') && !placed.has(k) ? (placed.add(k), k) : '')));
    const missing = apps.filter(a => !placed.has('app:' + a.pkg)).map(a => 'app:' + a.pkg);
    for (const k of missing) {
      let pg = L.pages.find(x => x.length < 20 || x.includes(''));
      if (!pg) { pg = []; L.pages.push(pg); }
      const hole = pg.indexOf('');
      if (hole >= 0) pg[hole] = k; else pg.push(k);
    }
    L.pages = L.pages.map(pg => { const x = pg.slice(0, 20); while (x.length < 20) x.push(''); return x; }).filter(pg => pg.some(Boolean));
    if (!WIDGETS.every(w => L.w.includes(w)) || L.w.length !== 4) L.w = WIDGETS.slice();
    return L;
  }
  function saveLayout(L) { try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(L)); } catch {} }

  function slotEl(key, slotId) {
    let el;
    if (!key) { el = document.createElement('div'); el.className = 'kos-tile kos-empty'; }
    else if (key.startsWith('cat:')) {
      const cat = key.slice(4);
      el = folderTile(cat, apps.filter(a => (a.cat || 'Altro') === cat));
    } else {
      const a = apps.find(x => 'app:' + x.pkg === key);
      el = a ? tileEl(a) : document.createElement('div');
    }
    el.dataset.slot = slotId;
    el.dataset.kosKey = key || ('empty:' + slotId);
    return el;
  }

  // ── Grafici: cerchi di caricamento con la percentuale dentro ──
  const NS = 'http://www.w3.org/2000/svg';
  const svgEl = (tag, attrs) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; };
  // Anelli HUD: segmenti staccati come un display, punta luminosa sul valore, tacche esterne e un arco che scansiona.
  function ring(svg, r, pct, color, width = 5, from = -90, span = 360) {
    const segs = Math.max(12, Math.round((r * span) / 360 * 1.15));
    const step = span / segs;
    const gap = step * 0.28;
    const v = Math.max(0, Math.min(1, pct / 100));
    const on = Math.round(segs * v);
    const arc = (a0, a1) => {
      const p0 = [50 + r * Math.cos((a0 * Math.PI) / 180), 50 + r * Math.sin((a0 * Math.PI) / 180)];
      const p1 = [50 + r * Math.cos((a1 * Math.PI) / 180), 50 + r * Math.sin((a1 * Math.PI) / 180)];
      return `M${p0[0].toFixed(2)} ${p0[1].toFixed(2)} A${r} ${r} 0 0 1 ${p1[0].toFixed(2)} ${p1[1].toFixed(2)}`;
    };
    const g = svgEl('g', {});
    for (let i = 0; i < segs; i++) {
      const a0 = from + i * step, a1 = a0 + step - gap;
      const lit = i < on;
      g.append(svgEl('path', { d: arc(a0, a1), fill: 'none', stroke: lit ? color : 'rgba(216,180,254,.13)', 'stroke-width': width,
        ...(lit ? { style: `filter: drop-shadow(0 0 2.5px ${color})`, class: 'kos-seg', 'data-i': i } : {}) }));
    }
    if (on > 0) {
      const ae = ((from + on * step - gap / 2) * Math.PI) / 180;
      g.append(svgEl('circle', { cx: 50 + r * Math.cos(ae), cy: 50 + r * Math.sin(ae), r: width * 0.42, fill: '#fff', style: `filter: drop-shadow(0 0 4px ${color})` }));
    }
    svg.append(g);
  }
  function hudFrame(svg, color) {
    // Tacche esterne ogni 6°, più lunghe ogni 30°; arco scanner che gira piano; cerchio interno a puntini.
    for (let i = 0; i < 60; i++) {
      const a = (i * 6 * Math.PI) / 180, long = i % 5 === 0;
      const r0 = long ? 46.2 : 47.4, r1 = 49.2;
      svg.append(svgEl('line', { x1: 50 + r0 * Math.cos(a), y1: 50 + r0 * Math.sin(a), x2: 50 + r1 * Math.cos(a), y2: 50 + r1 * Math.sin(a),
        stroke: long ? color : 'rgba(216,180,254,.28)', 'stroke-width': long ? 0.9 : 0.5 }));
    }
    const scan = svgEl('g', { class: 'kos-scan' });
    scan.append(svgEl('path', { d: 'M50 0.8 A49.2 49.2 0 0 1 84.8 15.2', fill: 'none', stroke: color, 'stroke-width': 1.2, 'stroke-linecap': 'round', opacity: 0.85 }));
    svg.append(scan);
    svg.append(svgEl('circle', { cx: 50, cy: 50, r: 19, fill: 'none', stroke: 'rgba(216,180,254,.22)', 'stroke-width': 0.6, 'stroke-dasharray': '0.6 2.2' }));
  }
  // Testo dentro il cerchio disegnato nell'SVG: centrato al millimetro e ridotto se non ci sta.
  function txt(svg, y, str, size, color, maxW = 50, weight = 700) {
    str = String(str);
    const attrs = { x: 50, y, 'text-anchor': 'middle', 'dominant-baseline': 'middle', 'font-size': size, 'font-weight': weight,
      fill: color, 'font-family': 'ui-monospace, "JetBrains Mono", "Share Tech Mono", monospace', 'letter-spacing': size < 7 ? 0.6 : 0.2 };
    if (str.length * size * 0.62 > maxW) Object.assign(attrs, { textLength: maxW, lengthAdjust: 'spacingAndGlyphs' });
    if (size >= 9) attrs.style = `filter: drop-shadow(0 0 2px ${color})`;
    const e = svgEl('text', attrs);
    e.textContent = str;
    svg.append(e);
  }
  const pctOf = (a, b) => (b > 0 ? Math.round((a / b) * 100) : 0);

  function widgetEl(id, d) {
    const t = d.t || {};
    const box = document.createElement('button');
    box.type = 'button';
    box.className = 'kos-w';
    box.dataset.slot = 'w:' + id;
    box.dataset.kosKey = 'w:' + id;
    const svg = svgEl('svg', { viewBox: '0 0 100 100', class: 'kos-w-svg' });
    const center = document.createElement('div');
    center.className = 'kos-w-in';
    const lbl = document.createElement('span');
    lbl.className = 'kos-w-lbl';
    if (id === 'cal') {
      // Calorie fuori, proteine e carboidrati negli anelli dentro (stile anelli attività).
      const pK = pctOf(t.eaten || 0, t.target || 0);
      const carbT = Math.round(((t.target || 2000) * 0.45) / 4);
      hudFrame(svg, '#39ff14');
      ring(svg, 41, pK, '#39ff14', 5);
      ring(svg, 33, pctOf(t.protein || 0, t.proteinTarget || 0), '#a855f7', 4.5);
      ring(svg, 26, pctOf(t.carbs || 0, carbT), '#d8b4fe', 4);
      txt(svg, 46, `${pK}%`, 12, '#39ff14', 36);
      txt(svg, 57, `${Math.round(t.eaten || 0)} kcal`, 5.4, '#d8b4fe', 34, 500);
      lbl.innerHTML = `<i style="color:#a855f7">◆</i>P ${Math.round(t.protein || 0)}g <i style="color:#d8b4fe">◆</i>C ${Math.round(t.carbs || 0)}g`;
      box.onclick = d.onCal;
    } else if (id === 'act') {
      // Passi sopra e attività sotto, in un emiciclo intorno al cerchio; dentro solo le percentuali e barrette che crescono.
      const pS = pctOf(t.steps || 0, 10000);
      const pA = pctOf(t.burned || 0, 300);
      hudFrame(svg, '#a855f7');
      ring(svg, 41, pS, '#39ff14', 5, 182, 176);
      ring(svg, 41, pA, '#a855f7', 5, 2, 176);
      const bars = (d.days || []).slice(0, 7).reverse();
      const max = Math.max(1, ...bars.map(x => x.steps || 0));
      bars.forEach((x, i) => {
        const hgt = 1.5 + 8 * ((x.steps || 0) / max);
        svg.append(svgEl('rect', { x: 31.5 + i * 5.3, y: 55 - hgt, width: 3.8, height: hgt, rx: 0.8, fill: i === bars.length - 1 ? '#39ff14' : 'rgba(57,255,20,.4)', class: 'kos-bar-grow', style: i === bars.length - 1 ? 'filter: drop-shadow(0 0 2px #39ff14)' : '' }));
      });
      txt(svg, 25, 'PASSI', 4.8, '#d8b4fe', 30, 500);
      txt(svg, 36, `${pS}%`, 10, '#39ff14', 34);
      txt(svg, 66, `${pA}%`, 10, '#a855f7', 34);
      txt(svg, 76, 'ATTIVITÀ', 4.8, '#d8b4fe', 32, 500);
      lbl.textContent = `${Math.round(t.steps || 0)} passi · ${Math.round(t.burned || 0)} kcal`;
      box.onclick = d.onAct;
    } else if (id === 'next') {
      const n = d.nextItem;
      const mins = n?.inMs != null ? Math.max(0, Math.round(n.inMs / 60000)) : null;
      hudFrame(svg, '#39ff14');
      ring(svg, 41, mins != null ? 100 - Math.min(100, (mins / (24 * 60)) * 100) : 0, '#39ff14', 5);
      const rel = mins == null ? '' : mins < 60 ? `${mins} min` : mins < 24 * 60 ? `${Math.floor(mins / 60)} h ${String(mins % 60).padStart(2, '0')}` : `${Math.round(mins / 1440)} gg`;
      txt(svg, 38, n ? 'TRA' : 'AGENDA', 5.4, '#d8b4fe', 34, 500);
      txt(svg, 52, n ? (rel || '—') : 'libero', 11, '#39ff14', 54);
      lbl.textContent = n ? (n.title.length > 22 ? n.title.slice(0, 21) + '…' : n.title) : 'Nessun impegno';
      box.onclick = d.onNext;
    } else {
      // Ultimi 7 giorni: media kcal rispetto all'obiettivo, barrette per giorno.
      const days = (d.days || []).slice(0, 7).reverse();
      const avg = days.length ? days.reduce((a, x) => a + (x.kcal || 0), 0) / days.length : 0;
      const pW = pctOf(avg, t.target || 0);
      hudFrame(svg, '#a855f7');
      ring(svg, 41, pW, '#a855f7', 5);
      const max = Math.max(1, t.target || 1, ...days.map(x => x.kcal || 0));
      days.forEach((x, i) => {
        const hgt = 2 + 16 * ((x.kcal || 0) / max);
        svg.append(svgEl('rect', { x: 31.5 + i * 5.3, y: 72 - hgt, width: 3.8, height: hgt, rx: 1, fill: (x.kcal || 0) > (t.target || 1e9) ? '#d8b4fe' : 'rgba(168,85,247,.8)', class: 'kos-bar-grow' }));
      });
      txt(svg, 33, `${pW}%`, 11, '#a855f7', 36);
      txt(svg, 43, 'MEDIA 7 GG', 4.6, '#d8b4fe', 34, 500);
      lbl.textContent = `${Math.round(avg)} kcal al giorno`;
      box.onclick = d.onWeek;
    }
    const circle = document.createElement('div');
    circle.className = 'kos-w-circle';
    circle.append(svg, center);
    box.append(circle, lbl);
    return box;
  }

  function statusBar(d) {
    const bar = document.createElement('div');
    bar.className = 'kos-status';
    const now = new Date().toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
    const bat = nativeJson('getBattery') || {};
    const nn = nativeJson('getNetwork') || {};
    const net = { online: typeof nn.online === 'boolean' ? nn.online : navigator.onLine, wifi: typeof nn.wifi === 'boolean' ? nn.wifi : null };
    const wifi = !net.online ? '✕ offline' : net.wifi === true ? '◉ Wi-Fi' : net.wifi === false ? '📶 dati' : '◉ online';
    const batHtml = bat.level >= 0 ? `<span class="kos-st-pill">${bat.charging ? '⚡' : ''}${bat.level}%</span>` : '';
    bar.innerHTML = `<span class="kos-st-l"><img src="/logo.png" alt="">${d.listening ? '<i class="on"></i>in ascolto' : '<i></i>muto'}</span>`
      + `<b>${now}</b>`
      + `<span class="kos-st-r"><span class="kos-st-pill">${wifi}</span>${batHtml}</span>`;
    return bar;
  }

  // Movimento: tenendo premuto si entra in modifica; si trascina un'app o un widget sopra un altro e si scambiano.
  function wireEdit(root, L) {
    let timer = null;
    root.addEventListener('pointerdown', (e) => {
      const slot = e.target.closest('[data-slot]');
      if (!slot) return;
      if (editMode) { dragFrom = slot.dataset.slot; slot.classList.add('kos-lift'); return; }
      timer = setTimeout(() => { editMode = true; dragFrom = slot.dataset.slot; onRender?.(); navigator.vibrate?.(25); }, 520);
    });
    const cancel = () => clearTimeout(timer);
    root.addEventListener('pointermove', (e) => { if (Math.abs(e.movementX) + Math.abs(e.movementY) > 6) cancel(); });
    root.addEventListener('pointerup', (e) => {
      cancel();
      if (!editMode || !dragFrom) return;
      const over = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-slot]');
      const to = over?.dataset.slot;
      const from = dragFrom;
      dragFrom = null;
      if (!to || to === from) { root.querySelectorAll('.kos-lift').forEach(x => x.classList.remove('kos-lift')); return; }
      const get = (id) => (id.startsWith('w:') ? ['w', L.w.indexOf(id.slice(2))] : id.startsWith('p1:') ? ['p1', +id.slice(3)] : ['pg', id.slice(3).split('.').map(Number)]);
      const read = ([k, i]) => (k === 'w' ? L.w[i] : k === 'p1' ? L.p1[i] : L.pages[i[0]][i[1]]);
      const write = ([k, i], v) => { if (k === 'w') L.w[i] = v; else if (k === 'p1') L.p1[i] = v; else L.pages[i[0]][i[1]] = v; };
      const A = get(from), B = get(to);
      if ((A[0] === 'w') !== (B[0] === 'w')) return; // i widget si scambiano tra loro, le app tra loro
      const va = read(A), vb = read(B);
      write(A, vb); write(B, va);
      saveLayout(L);
      onRender?.();
    });
    root.addEventListener('click', (e) => { if (editMode && e.target.closest('[data-slot]')) { e.stopPropagation(); e.preventDefault(); } }, true);
  }

  // Ricerca app istantanea ordinata per pertinenza (usata dalla barra principale di Kestra).
  function matchApps(rawQ, limit = 8) {
    const q = String(rawQ || '').trim().toLowerCase();
    if (!q) return [];
    if (!loaded) loadApps(false);
    const scored = [];
    for (const a of apps) {
      const name = String(a.name || '').toLowerCase();
      const cat = String(a.cat || '').toLowerCase();
      let score = 0;
      if (name === q) score = 100;
      else if (name.startsWith(q)) score = 80;
      else if (name.split(/\s+/).some(w => w.startsWith(q))) score = 60;
      else if (name.includes(q)) score = 40;
      else if (cat.includes(q)) score = 20;
      if (score > 0) scored.push({ a, score });
    }
    scored.sort((x, y) => y.score - x.score || String(x.a.name || '').localeCompare(String(y.a.name || ''), 'it'));
    return scored.slice(0, limit).map(x => x.a);
  }

  function home(h, { brain, caption = null, composer, widgets = [], banner = null, dash = {} }) {
    if (!loaded && !favsScheduled) {
      favsScheduled = true;
      setTimeout(() => { loadApps(false); if (loaded) onRender?.(); }, 600);
    }
    const L = loadLayout();
    const root = document.createElement('div');
    root.className = 'kos-h2' + (editMode ? ' kos-editing' : '');
    const statusEl = statusBar(dash);
    root.append(statusEl);

    // Layer persistente della Sfera di Kestra: resta sempre visibile su ogni pagina e a ogni scorrimento.
    const orbLayer = document.createElement('div');
    orbLayer.className = 'kos-orb-layer';
    const orbStage = document.createElement('div');
    orbStage.className = 'kos-orb-stage';
    orbStage.append(brain);
    orbLayer.append(orbStage);

    const pages = document.createElement('div');
    pages.className = 'kos-pages';

    // ── Pagina 1 ──
    const p1 = document.createElement('div');
    p1.className = 'kos-page-in kos-page1';
    const top = document.createElement('div');
    top.className = 'kos-row4';
    L.p1.slice(0, 4).forEach((k, i) => top.append(slotEl(k, 'p1:' + i)));
    const dashEl = document.createElement('div');
    dashEl.className = 'kos-dash';
    const colL = document.createElement('div'); colL.className = 'kos-col';
    const colR = document.createElement('div'); colR.className = 'kos-col';
    colL.append(widgetEl(L.w[0], dash), widgetEl(L.w[1], dash));
    colR.append(widgetEl(L.w[2], dash), widgetEl(L.w[3], dash));
    // Segnaposto centrale nel cruscotto: la sfera persistente si allinea esattamente qui su Pagina 1.
    const mid = document.createElement('div');
    mid.className = 'kos-mid';
    dashEl.append(colL, mid, colR);

    // Barra Liquid Glass principale: cerca le app installate in tempo reale oppure invia a Kestra.
    const glassWrap = document.createElement('div');
    glassWrap.className = 'kos-glass-wrap';
    const glass = document.createElement('div');
    glass.className = 'kos-glass';
    glass.append(composer);
    const quickApps = document.createElement('div');
    quickApps.className = 'kos-quick-apps';
    quickApps.hidden = true;
    glassWrap.append(glass, quickApps);

    const ta = composer.querySelector('textarea');
    if (ta) {
      ta.placeholder = 'Cerca app o chiedi a Kestra…';
      const hideQuick = () => { quickApps.hidden = true; };
      const clearMainInput = () => {
        ta.value = '';
        ta.dispatchEvent(new Event('input', { bubbles: true }));
        hideQuick();
      };
      const renderQuickApps = (val) => {
        const q = String(val || '').trim();
        if (!q || !supported) { hideQuick(); return; }
        const list = matchApps(q, 8);
        if (!list.length) { hideQuick(); return; }
        quickApps.replaceChildren();
        const hd = document.createElement('div');
        hd.className = 'kos-qa-head';
        hd.innerHTML = `<span>◈ App trovate (${list.length})</span><span>tocca per aprire</span>`;
        const grid = document.createElement('div');
        grid.className = 'kos-qa-grid';
        for (const a of list) {
          const tile = tileEl(a);
          tile.onclick = (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            clearMainInput();
            launchApp(a);
          };
          grid.append(tile);
        }
        const askBtn = document.createElement('button');
        askBtn.type = 'button';
        askBtn.className = 'kos-qa-ask';
        askBtn.textContent = `◆ Chiedi a Kestra: "${q.length > 34 ? q.slice(0, 33) + '…' : q}"`;
        askBtn.onclick = (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          clearMainInput();
          ask?.(q);
        };
        quickApps.append(hd, grid, askBtn);
        quickApps.hidden = false;
      };
      ta.addEventListener('focus', () => {
        if (!loaded) loadApps(false);
        if (ta.value.trim()) renderQuickApps(ta.value);
      });
      ta.addEventListener('input', () => renderQuickApps(ta.value));
      ta.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') hideQuick();
        if (e.key === 'Enter' && !e.shiftKey) hideQuick();
      });
      root.addEventListener('pointerdown', (e) => {
        if (!quickApps.hidden && !e.target.closest('.kos-glass-wrap')) hideQuick();
      });
      if (ta.value.trim()) renderQuickApps(ta.value);
    }

    const wins = document.createElement('div');
    wins.className = 'kos-wins';
    for (const w of widgets) {
      if (!w) continue;
      const wrap = document.createElement('div');
      wrap.className = 'kos-widget';
      wrap.dataset.kosKey = 'hud:' + (w.dataset?.hudId || '');
      wrap.append(w);
      wins.append(wrap);
    }
    const bottom = document.createElement('div');
    bottom.className = 'kos-row4 kos-rows';
    L.p1.slice(4, 12).forEach((k, i) => bottom.append(slotEl(k, 'p1:' + (i + 4))));
    if (caption) caption.classList.add('kos-caption');
    p1.append(top, dashEl);
    if (caption) p1.append(caption);
    p1.append(glassWrap);
    if (banner) p1.append(banner);
    p1.append(wins, bottom);
    const p1w = document.createElement('div');
    p1w.className = 'kos-page';
    p1w.append(p1);
    pages.append(p1w);

    // ── Altre pagine: tutte le app (con spazio in alto per la sfera persistente) ──
    const pageSpacers = [];
    L.pages.forEach((pg, pi) => {
      const el = document.createElement('div');
      el.className = 'kos-page';
      const spacer = document.createElement('div');
      spacer.className = 'kos-pg-spacer';
      pageSpacers.push(spacer);
      const g = document.createElement('div');
      g.className = 'kos-row4 kos-rows';
      pg.forEach((k, i) => g.append(slotEl(k, `pg:${pi}.${i}`)));
      const inner = document.createElement('div');
      inner.className = 'kos-page-in';
      inner.append(spacer, g);
      el.append(inner);
      pages.append(el);
    });

    const dots = document.createElement('div');
    dots.className = 'kos-dots';
    const nPages = 1 + L.pages.length;
    for (let i = 0; i < nPages; i++) dots.append(Object.assign(document.createElement('i'), { className: i === page ? 'on' : '' }));

    // Posizionamento dinamico della Sfera di Kestra: allineata al cruscotto su Pagina 1,
    // scivola fluida nella corona superiore su Pagina 2+ e resta sempre visibile a ogni scorrimento.
    const CROWN_SCALE = 0.76;
    let cachedBaseW = 150, cachedBaseH = 162, cachedY0 = 104;
    const measureOrbHome = () => {
      if (!root.isConnected) return;
      const prevT = p1.style.transform;
      p1.style.transform = 'none';
      const rootRect = root.getBoundingClientRect();
      const midRect = mid.getBoundingClientRect();
      p1.style.transform = prevT;
      if (midRect.width > 10) {
        cachedBaseW = midRect.width;
        cachedBaseH = midRect.height || Math.round(cachedBaseW * 1.08);
        cachedY0 = (midRect.top - rootRect.top) + p1w.scrollTop;
      }
      const spH = Math.max(96, Math.round(cachedBaseH * CROWN_SCALE) + 10);
      for (const sp of pageSpacers) sp.style.height = `${spH}px`;
    };
    const positionOrb = () => {
      if (!root.isConnected) return;
      const w = pages.clientWidth || 1;
      const pos = pages.scrollLeft / w;
      const t = Math.max(0, Math.min(1, pos));
      const crownY = (statusEl.offsetHeight || 30) + 4;
      // Su Pagina 1 segue la posizione del cruscotto ma non esce mai dallo schermo scorrendo in verticale.
      const y0 = Math.max(crownY, cachedY0 - p1w.scrollTop);
      const y = y0 * (1 - t) + crownY * t;
      const sc = 1 * (1 - t) + CROWN_SCALE * t;
      orbStage.style.width = `${cachedBaseW.toFixed(1)}px`;
      orbStage.style.transform = `translate3d(0, ${y.toFixed(1)}px, 0) scale(${sc.toFixed(3)})`;
    };

    // Cambio pagina con effetto cubo fluido + aggiornamento continuo della sfera persistente.
    const fx = () => {
      const w = pages.clientWidth || 1;
      const pos = pages.scrollLeft / w;
      [...pages.children].forEach((pgEl, i) => {
        // L'effetto va sul contenuto, non sulla pagina: così l'aggancio dello scorrimento resta esatto.
        const el = pgEl.firstElementChild;
        if (!el) return;
        const dd = i - pos;
        const a = Math.max(-1, Math.min(1, dd));
        el.style.transform = `perspective(1200px) rotateY(${a * -18}deg) scale(${1 - Math.abs(a) * 0.06})`;
        el.style.opacity = String(1 - Math.abs(a) * 0.42);
      });
      positionOrb();
      const cur = Math.round(pos);
      if (cur !== page) { page = cur; [...dots.children].forEach((d, i) => d.className = i === page ? 'on' : ''); }
    };
    pages.addEventListener('scroll', fx, { passive: true });
    p1w.addEventListener('scroll', positionOrb, { passive: true });

    const handle = document.createElement('button');
    handle.type = 'button';
    handle.className = 'kos-handle';
    handle.innerHTML = '<i></i><span>⌃ Tutte le app</span>';
    handle.onclick = () => { activeCat = ''; openDrawer(); };

    // Alzando su la tendina da qualsiasi punto della finestra principale si aprono Tutte le app
    // (non solo toccando in basso), senza interferire con finestre HUD aperte o digitazione.
    let sy = null, sx = null, startScrollTop = 0, startOnHandle = false, blockedTarget = false;
    root.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1 || editMode) { sy = null; return; }
      const t = e.touches[0];
      sy = t.clientY;
      sx = t.clientX;
      const pg = pages.children[page];
      startScrollTop = pg ? pg.scrollTop : 0;
      startOnHandle = !!e.target.closest('.kos-handle, .kos-dots');
      blockedTarget = !!e.target.closest('.hud-win, textarea, input, .kos-quick-apps');
    }, { passive: true });
    root.addEventListener('touchmove', (e) => {
      if (sy == null || editMode || blockedTarget || e.touches.length !== 1) return;
      const t = e.touches[0];
      const dy = t.clientY - sy, dx = t.clientX - sx;
      const pg = pages.children[page];
      const scrolledVert = pg ? Math.abs(pg.scrollTop - startScrollTop) > 10 : false;
      if (dy < -16 && Math.abs(dy) > Math.abs(dx) * 1.2 && (startOnHandle || !scrolledVert)) {
        handle.classList.add('pulling');
        const lift = Math.max(-18, dy * 0.2);
        handle.style.transform = `translateY(${lift.toFixed(1)}px)`;
      } else {
        handle.classList.remove('pulling');
        handle.style.transform = '';
      }
    }, { passive: true });
    const resetPull = () => { handle.classList.remove('pulling'); handle.style.transform = ''; };
    root.addEventListener('touchcancel', () => { sy = null; resetPull(); }, { passive: true });
    root.addEventListener('touchend', (e) => {
      resetPull();
      if (sy == null || editMode || blockedTarget) { sy = null; return; }
      const t = e.changedTouches[0];
      const dy = t.clientY - sy, dx = t.clientX - sx;
      const pg = pages.children[page];
      const scrolledVert = pg ? Math.abs(pg.scrollTop - startScrollTop) > 12 : false;
      const atBottom = !pg || pg.scrollTop + pg.clientHeight >= pg.scrollHeight - 10;
      if (dy < -48 && Math.abs(dy) > Math.abs(dx) * 1.25 && (startOnHandle || !scrolledVert || atBottom)) {
        activeCat = '';
        openDrawer();
      }
      sy = null;
    }, { passive: true });

    const done = editMode ? h('button', { type: 'button', class: 'hud-pill active kos-done', onclick: () => { editMode = false; onRender?.(); } }, '✓ Fine') : null;
    root.append(orbLayer, pages, dots, handle);
    if (done) root.append(done);
    wireEdit(root, L);

    // Altezza esatta dello schermo meno la barra delle schede: la Home non scorre mai tutta insieme, solo le pagine.
    const fit = () => {
      if (!root.isConnected) return window.removeEventListener('resize', fit);
      const nav = document.querySelector('nav');
      const navH = nav ? nav.getBoundingClientRect().height : 0;
      const topY = root.getBoundingClientRect().top;
      root.style.height = Math.max(320, window.innerHeight - navH - Math.max(0, topY)) + 'px';
      measureOrbHome();
      positionOrb();
    };
    window.addEventListener('resize', fit);
    requestAnimationFrame(() => {
      if (!pages.isConnected) return;
      fit();
      pages.scrollLeft = page * pages.clientWidth;
      fx();
      // Le app della prima pagina scivolano quando si apre o chiude una scheda.
      const next = new Map();
      for (const el of p1.querySelectorAll('[data-kos-key]')) {
        const k = el.dataset.kosKey;
        const p = { x: el.offsetLeft, y: el.offsetTop };
        next.set(k, p);
        const old = lastPos.get(k);
        if (!el.animate) continue;
        if (old && (old.x !== p.x || old.y !== p.y)) el.animate([{ transform: `translate(${old.x - p.x}px, ${old.y - p.y}px)` }, { transform: 'none' }], { duration: 420, easing: 'cubic-bezier(.2,.8,.2,1)' });
        else if (!old && lastPos.size && k.startsWith('hud:')) el.animate([{ opacity: 0, transform: 'scale(.92)' }, { opacity: 1, transform: 'none' }], { duration: 320, easing: 'ease-out' });
      }
      lastPos = next;
    });
    return root;
  }
  function dockButton(h) {
    if (!supported || homeMode()) return null;
    return h('button', {
      type: 'button',
      class: 'hud-pill' + (isLauncher() ? ' active' : ''),
      title: 'Apri cassetto App e cartelle (Kestra OS Mobile)',
      onclick: openDrawer,
    }, '◆ App');
  }

  function settingsBlock(h) {
    if (!supported) return null;
    const active = isLauncher();
    return h('div', { class: 'row wrap' },
      h('p', { class: 'grow' }, active
        ? 'Kestra OS Mobile è attiva come schermata Home del telefono: premi Home per tornare qui, usa "◆ App" per aprire le app raggruppate in cartelle.'
        : 'Vuoi usare Kestra come sistema operativo (schermata Home) del telefono mantenendo questa estetica? Impostala come App Home predefinita.'),
      h('button', {
        class: 'btn' + (active ? '' : ' primary'),
        onclick: () => { nativeCall('openLauncherSettings'); setTimeout(() => onRender?.(), 2500); },
      }, active ? 'Cambia Launcher' : 'Attiva Kestra OS Home'),
      h('label', { class: 'row', style: 'gap:8px;width:100%' },
        h('input', { type: 'checkbox', checked: homeMode(), onchange: (e) => setHomeMode(e.target.checked) }),
        h('span', { class: 'small' }, 'Schermata Kestra come Home di Android: cervello in alto, griglia di app e cartelle, schede che si fanno spazio')));
  }

  return { supported, isLauncher, homeMode, setHomeMode, home, openDrawer, closeDrawer, headerMeta, dockButton, favStrip, settingsBlock };
}
