// Un token incollato sul telefono con uno spazio o un a capo finale non deve dare "Token non valido".
import test from 'node:test';
import assert from 'node:assert/strict';
import { tokenFromHeader } from '../src/auth.js';

test('spazi e a capo intorno al token vengono tolti', () => {
  assert.equal(tokenFromHeader('Bearer segreto '), 'segreto');
  assert.equal(tokenFromHeader('Bearer segreto\n'), 'segreto');
  assert.equal(tokenFromHeader('bearer   segreto'), 'segreto');
});
test('senza intestazione il token è vuoto', () => {
  assert.equal(tokenFromHeader(null), '');
  assert.equal(tokenFromHeader('Bearer '), '');
});
