// Istruzioni a moduli (21/12/2026): il catalogo delle azioni entra a gruppi, solo quelli che servono al messaggio.
// Prima ogni messaggio portava ~4.100 token di nucleo; con Groq gratis (budget 4.800) restavano fuori diario e scambi.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CORE_PROMPT, ACTION_GROUPS, ALWAYS_GROUPS, selectActionGroups, actionCatalog } from '../src/context.js';
import { estimateTokens } from '../src/router.js';
import { handleChat } from '../src/brain.js';
import { makeDb, deps, fakeFetch, reply } from './helpers.js';

const ENV = { GEMINI_API_KEY: 'g' };

test('ogni azione del vecchio nucleo sta in un gruppo, e senza gruppi scelti il catalogo è intero', () => {
  const full = CORE_PROMPT('Alessio', 'oggi');
  for (const g of Object.keys(ACTION_GROUPS)) assert.ok(full.includes(ACTION_GROUPS[g]), g);
  assert.doesNotMatch(full, /ALTRE AZIONI/);
  for (const name of ['add_meal', 'phone_task', 'pc_action', 'live_card', 'show', 'calendar_add', 'remember', 'web_search', 'start_job'])
    assert.match(full, new RegExp(`- ${name}\\b`), name);
});

test('scelta dei gruppi con frasi vere del backup', () => {
  const has = (t, g, recent = '') => selectActionGroups(t, recent).includes(g);
  for (const g of ALWAYS_GROUPS) assert.ok(has('come va?', g));
  assert.ok(has('250 gr di salmone', 'dieta'));
  assert.ok(has('Il ranzo e più su 250 call', 'dieta'));
  assert.ok(has('4 * 5 di trazione a corpo libero', 'dieta'));
  assert.ok(has('Apri YouTube', 'dispositivi'));
  assert.ok(has('metti l amore non mi basta di emma', 'dispositivi'));
  assert.ok(has('Timer di 13 minuti', 'schermo'));
  assert.ok(has('ricordami domani alle 9 di chiamare il dentista', 'agenda'));
  assert.ok(!has('come va?', 'dieta'));
  assert.ok(!has('come va?', 'dispositivi'));
  // "Si aggiungi" da solo non dice niente: decide l'ultimo scambio (il gelato proposto da Kestra).
  assert.ok(has('Si aggiungi', 'dieta', 'Una coppetta di gelato al caramello\nCirca 200 calorie, lo registro come spuntino?'));
});

test('un messaggio di dieta porta circa metà del nucleo, e i nomi delle altre azioni restano', () => {
  const full = estimateTokens(CORE_PROMPT('Alessio', 'oggi'));
  const diet = CORE_PROMPT('Alessio', 'oggi', selectActionGroups('250 gr di salmone'));
  assert.ok(estimateTokens(diet) < full * 0.65, `${estimateTokens(diet)} vs ${full}`);
  assert.match(diet, /- add_meal \{/);
  assert.doesNotMatch(diet, /- phone_task \{/);
  assert.match(actionCatalog(['dieta']), /ALTRE AZIONI[^\n]*phone_task/);
});

test('in chat: un pasto manda il gruppo dieta senza il telefono', async () => {
  const db = makeDb();
  const f = fakeFetch(() => reply({ reply: 'Segnato.' }));
  await handleChat(db, ENV, deps(f), { text: '250 gr di salmone a cena' });
  const sys = f.calls[f.calls.length - 1].body.messages.filter(m => m.role === 'system').map(m => m.content).join('\n');
  assert.match(sys, /- add_meal \{/);
  assert.doesNotMatch(sys, /- phone_task \{/);
  assert.match(sys, /ALTRE AZIONI/);
});

test('in chat: chiede di fare qualcosa ma nessun gruppo lo riconosce ("salva questo") → catalogo intero', async () => {
  const db = makeDb();
  const f = fakeFetch(() => reply({ reply: 'Ok.' }));
  await handleChat(db, ENV, deps(f), { text: 'salva questo' });
  const sys = f.calls[f.calls.length - 1].body.messages.filter(m => m.role === 'system').map(m => m.content).join('\n');
  assert.match(sys, /- phone_task \{/);
  assert.doesNotMatch(sys, /ALTRE AZIONI/);
});
