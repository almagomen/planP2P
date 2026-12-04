import test from 'node:test';
import assert from 'node:assert/strict';
import { copyNumber } from './format';
import { parseAmount } from '../client/format';

test('copyNumber formatea decimales con coma para el portapapeles', () => {
  assert.equal(copyNumber(1086.99), '1086,99');
  assert.equal(copyNumber(112.5), '112,50');
  assert.equal(copyNumber(85000, 0), '85000');
  assert.equal(copyNumber(Number.NaN), '');
});

test('parseAmount acepta montos en Bs escritos a la venezolana o planos', () => {
  assert.equal(parseAmount('390.000'), 390000);
  assert.equal(parseAmount('390000'), 390000);
  assert.equal(parseAmount('390.000,50'), 390000.5);
  assert.equal(parseAmount('390,50'), 390.5);
  assert.equal(parseAmount('1.086,99'), 1086.99);
  assert.equal(parseAmount('1,234.56'), 1234.56);
  assert.equal(parseAmount('1.234.567,89'), 1234567.89);
  assert.equal(parseAmount(''), null);
  assert.equal(parseAmount('abc'), null);
});
