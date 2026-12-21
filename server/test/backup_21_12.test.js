// Analisi del backup del 21/12/2026 (chat dal 03/12 al 21/12): le frasi vere che Kestra ha sbagliato.
// - contesto affamato: con Groq (TPM 6.000 → budget 4.800) il nucleo da ~4.300 token lasciava fuori
//   diario, regole e TUTTI gli scambi ("history 0"): "Aggiungi" dopo una domanda non sapeva a cosa riferirsi;
// - "Sono 168 call la fanta al limone": "call" non era letto come kcal, la Fanta restava a 99;
// - "Il ranzo e più su 250 call" finiva al cervello locale, che rispondeva "da qui non ho eseguito nessuna azione";
// - "Totale sono 1000 call": Kestra chiedeva "l'ID preciso del pasto".
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMessages } from '../src/context.js';
import * as router from '../src/router.js';
import { DEFAULT_MODELS } from '../src/models.js';
import { localReplyLooksWrong } from '../src/brain.js';
import { EMPTY_DIARY, DIET_KEYWORDS, kcalCorrectionTarget, applyKcalCorrection } from '../src/diet.js';
import { makeDb } from './helpers.js';

const groq = DEFAULT_MODELS.find(m => m.provider === 'groq' && m.model === 'qwen/qwen3.8-27b');
const core = 'x'.repeat(13100); // ~4.300 token come il nucleo vero

test('contesto stretto: le ultime 2 battute entrano sempre, anche col nucleo che riempie il budget', () => {
  const report = {};
  const history = [
    { role: 'user', text: 'Una coppetta di gelato al caramello' },
    { role: 'assistant', text: 'Circa 200 calorie. Se vuoi lo registro subito come spuntino?' },
  ];
  const msgs = buildMessages(groq, { core, userText: 'Si aggiungi', history, report });
  assert.equal(report.history, 2);
  const text = msgs.map(m => (typeof m.content === 'string' ? m.content : '')).join('\n');
  assert.match(text, /gelato al caramello/);
  assert.match(text, /lo registro subito/);
});

test('router: i modelli col contesto stretto (Groq gratis) sono l\'ultima riserva, non la prima scelta', () => {
  const db = makeDb();
  const env = { GROQ_API_KEY: 'q', CEREBRAS_API_KEY: 'c', OPENROUTER_API_KEY: 'o', CF_ACCOUNT_ID: 'a', CF_API_TOKEN: 't' };
  const ms = Date.UTC(2026, 11, 21, 12, 11);
  assert.ok(router.liveBudget(groq) < router.ROOMY_BUDGET);
  const list = router.rank(db, env, { tier: 'fast', ms, preferKey: 'groq:qwen/qwen3.8-27b' });
  const firstTight = list.findIndex(c => router.liveBudget(c.model) < router.ROOMY_BUDGET);
  const lastRoomy = list.map(c => router.liveBudget(c.model) >= router.ROOMY_BUDGET && c.status === 'ok').lastIndexOf(true);
  assert.ok(list.length > 1);
  assert.ok(firstTight === -1 || firstTight > lastRoomy, list.map(c => c.key).join(', '));
});

const at = { nowIso: '2026-12-17T13:51' };
const pranzo = () => ({ id: 'mP', date: '2026-12-17', meal: 'pranzo', description: 'Verdure, pollo, gelatina', loggedAt: '2026-12-17T13:48',
  items: [{ name: 'Verdure asiatiche', grams: 300, kcal: 75, protein: 3, carbs: 10, fat: 1 }, { name: 'Pollo marinato', grams: 120, kcal: 73, protein: 20, carbs: 0, fat: 2 }, { name: 'Gelatina alla frutta', grams: 77, kcal: 22, protein: 0, carbs: 5, fat: 0 }] });
const colazione = () => ({ id: 'mC', date: '2026-12-17', meal: 'colazione', description: 'Colazione', loggedAt: '2026-12-17T13:47',
  items: [{ name: 'White Chocolate Mocha', grams: 300, kcal: 186 }] });

test('"Il ranzo e più su 250 call": tutto il pranzo diventa 250 kcal, grammi invariati, colazione intatta', () => {
  const d = { ...EMPTY_DIARY(), meals: [colazione(), pranzo()] };
  assert.ok(DIET_KEYWORDS.test('Il ranzo e più su 250 call'));
  const t = kcalCorrectionTarget(d, 'Il ranzo e più su 250 call', at);
  assert.equal(t?.meal.id, 'mP');
  assert.equal(t.items.length, 3);
  applyKcalCorrection(t);
  assert.equal(d.meals[1].items.reduce((a, i) => a + i.kcal, 0), 250);
  assert.equal(d.meals[1].items[0].grams, 300);
  assert.equal(d.meals[0].items[0].kcal, 186);
});

test('"Sono 168 call la fanta al limone" corregge la Fanta, non il resto', () => {
  const fanta = { id: 'mF', date: '2026-12-10', meal: 'pranzo', description: 'Fanta', loggedAt: '2026-12-10T14:09', items: [{ name: 'Fanta al limone', grams: 330, kcal: 99 }] };
  const burger = { id: 'mB', date: '2026-12-10', meal: 'pranzo', description: 'Snack Burger', loggedAt: '2026-12-10T14:06', items: [{ name: 'Snack Burger', grams: 260, kcal: 762 }] };
  const d = { ...EMPTY_DIARY(), meals: [burger, fanta] };
  const t = kcalCorrectionTarget(d, 'Sono 168 call la fanta al limone', { nowIso: '2026-12-10T14:10' });
  assert.equal(t?.meal.id, 'mF');
  applyKcalCorrection(t);
  assert.equal(fanta.items[0].kcal, 168);
  assert.equal(burger.items[0].kcal, 762);
});

test('"Totale sono 1000 call": l\'ultimo pasto segnato diventa 1000, senza chiedere l\'id', () => {
  const d = { ...EMPTY_DIARY(), meals: [colazione(), pranzo()] };
  const t = kcalCorrectionTarget(d, 'Totale sono 1000 call', { nowIso: '2026-12-17T13:55' });
  assert.equal(t?.meal.id, 'mP');
});

test('un cibo nuovo a pranzo non sovrascrive il pranzo già segnato', () => {
  const d = { ...EMPTY_DIARY(), meals: [pranzo()] };
  assert.equal(kcalCorrectionTarget(d, 'per pranzo 400 kcal di pasta', at), null);
  assert.equal(kcalCorrectionTarget(d, 'Aggiungi 4000 call', at), null);
});

test('la risposta "da qui non ho eseguito nessuna azione" del cervello locale passa ai modelli cloud', () => {
  const guard = "Attenzione Capo: da qui non ho eseguito nessuna azione, quindi non è salvato niente. Dimmelo dall'app di Kestra.";
  assert.equal(localReplyLooksWrong(guard, 'Il ranzo e più su 250 call', 2026), true);
  assert.equal(localReplyLooksWrong('Buongiorno Capo, oggi c\'è il sole.', 'come va', 2026), false);
});
