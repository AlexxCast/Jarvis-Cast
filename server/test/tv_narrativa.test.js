// Chat 26/11 sera: con un film in TV Kestra rispondeva alle battute ("Sembra un bel thriller!").
import test from 'node:test';
import assert from 'node:assert/strict';
import { followupVerdict, longNarrative } from '../src/brain.js';

test('frase lunga di un film dopo il nome: decide il modello; le richieste vere passano', () => {
  assert.equal(longNarrative('sparano alla famiglia e si danno alla fine il testimone chiama ma David ha già avvisato suo padre lo sceriffo'), true);
  assert.equal(longNarrative('aggiungi 150 gr di straccetti di manzo marinati al diario di oggi per cena'), false);
  assert.equal(longNarrative('quanto cioccolato posso ancora mangiare stasera se mi faccio anche una tisana'), false);
  assert.equal(longNarrative('i piani di oggi'), false, 'le frasi corte restano libere');
});

test('saluti finali di un video sentiti a conversazione aperta: non sono per Kestra', () => {
  assert.equal(followupVerdict('grazie a tutti per avermi seguito e ci vediamo alla prossima'), 'no');
  assert.equal(followupVerdict('iscriviti al canale e attiva la campanella'), 'no');
});
