// Il PC ha un problema e Kestra lo dice da sola (28/11, Alessio: "il computer ha smesso di funzionare per motivo X").
// - Il PC smette di rispondere mentre Kestra ci lavora, senza che nessuno l'abbia spento → avviso subito.
//   (Spento dal menu Start non è un guasto: in quel caso parla solo il motivo lasciato da Windows al riavvio.)
// - Al riavvio il PC dice perché si era spento (desktop/kestra_salute_pc.py, Registro eventi) → avviso col motivo.
// - Disco C: quasi pieno, scheda video troppo calda → avviso.
// Zero modelli: solo regole. Gli avvisi passano da initiative.propose (niente doppioni, ore di silenzio).

import * as devices from './devices.js';
import * as initiative from './initiative.js';
import { memGet, memSet } from './db.js';

export const LIMITS = { diskGb: 5, gpuC: 87, silentMs: 4 * 60_000, inUseMs: 5 * 60_000 };
const hhmm = (ms, tz) => new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit', timeZone: tz }).format(new Date(ms));

/** Dal battito del PC: valori di salute (metrics.health). */
export function onHeartbeat(db, payload, ms, tz) {
  const h = payload?.metrics?.health;
  if (!h || typeof h !== 'object') return [];
  const name = String(payload.name || 'il PC').slice(0, 40);
  const id = String(payload.id || 'desktop').slice(0, 60);
  const out = [];
  const disk = Number(h.diskFreeGb);
  if (Number.isFinite(disk) && disk >= 0 && disk < LIMITS.diskGb) {
    out.push(initiative.propose(db, { key: `pc-disco:${id}`, text: `Capo, su ${name} il disco C: è quasi pieno: restano ${disk} GB. Sotto questa soglia Windows e i programmi iniziano a bloccarsi. Vuoi che ti dica cosa occupa più spazio, così lo spostiamo su D: o E:?`, cooldownMs: 12 * 3600_000 }, ms, tz));
  }
  const gpu = Number(h.gpuTemp);
  if (Number.isFinite(gpu) && gpu >= LIMITS.gpuC) {
    out.push(initiative.propose(db, { key: `pc-gpu:${id}`, text: `Capo, la scheda video di ${name} è a ${gpu} gradi, troppo calda. Se sta addestrando o giocando è sotto sforzo; se no, controlla le ventole e la polvere. Sopra i 90 gradi il PC può spegnersi da solo per proteggersi.`, cooldownMs: 2 * 3600_000, urgent: gpu >= 92 }, ms, tz));
  }
  const crash = h.crash;
  if (crash && crash.kind) {
    const when = String(crash.at || '').replace('T', ' alle ').slice(0, 19);
    out.push(initiative.propose(db, { key: `pc-crash:${id}:${crash.at}`, text: `Capo, ${name} si è riacceso. L'ultima volta si era fermato per questo motivo: ${String(crash.why || 'spegnimento imprevisto').slice(0, 160)}${when ? ` (${when})` : ''}. Se succede spesso può essere l'alimentazione, il calore o un driver: dimmi "controlla il PC" e guardo i dettagli.`, cooldownMs: 30 * 86_400_000 }, ms, tz));
  }
  return out.filter(x => x === 'sent' || x === 'queued');
}

/** Spegnimenti o sonni chiesti da Kestra o dal Capo negli ultimi 30 minuti: non sono un guasto. */
function expectedOff(db, ms) {
  return devices.listCommandHistory(db).some(c => /^(?:system|power)$/i.test(String(c.kind || '')) && /(shutdown|restart|riavvia|spegni|sleep|sospendi|ibern|hibernate|logoff|disconnetti)/i.test(String(c.target || ''))
    && ms - Number(c.createdAt || 0) < 30 * 60_000);
}

/** Kestra stava lavorando su quel PC (comando mandato poco prima che tacesse)? Spegnerlo dal menu Start non è un guasto. */
function wasWorking(db, d, lastSeen) {
  return devices.listCommandHistory(db).some(c => (c.targetDevice === d.id || c.targetDevice === 'desktop') && Number(c.createdAt || 0) > lastSeen - 5 * 60_000
    && Number(c.createdAt || 0) <= lastSeen + 60_000);
}

/** Nel battito del server: il PC che stavi usando ha smesso di rispondere mentre Kestra ci lavorava? */
export function tick(db, ms, tz) {
  const seen = memGet(db, 'pcSaluteSeen', {}) || {};
  const out = [];
  for (const d of devices.listDevices(db, ms)) {
    if (d.kind !== 'desktop') continue;
    const lastSeen = Number(d.lastSeen || 0);
    const inUse = lastSeen - Number(d.lastInputAt || 0) <= LIMITS.inUseMs;
    const silent = ms - lastSeen;
    if (silent < LIMITS.silentMs || silent > 6 * 3600_000 || !inUse || !wasWorking(db, d, lastSeen)) continue;
    if (seen[d.id] === lastSeen || expectedOff(db, ms)) continue;
    seen[d.id] = lastSeen;
    out.push(initiative.propose(db, { key: `pc-muto:${d.id}:${lastSeen}`, text: `Capo, ${d.name || 'il PC'} ha smesso di rispondere alle ${hhmm(lastSeen, tz)} mentre ci stavo lavorando, e nessuno l'ha spento. Può essersi bloccato, spento di colpo o aver perso la rete. Quando si riaccende ti dico il motivo che ha lasciato Windows.`, cooldownMs: 6 * 3600_000 }, ms, tz));
  }
  memSet(db, 'pcSaluteSeen', seen);
  return out.filter(x => x === 'sent' || x === 'queued');
}
