import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readNumber, readPositiveNumber } from './numbers.ts';

test('comma and point decimals with thousands separators read to the exact same value', () => {
  assert.deepEqual(readNumber('1.234,56'), { status: 'ok', value: 1234.56 });
  assert.deepEqual(readNumber('1,234.56'), { status: 'ok', value: 1234.56 });
  assert.deepEqual(readNumber('1 234,56'), { status: 'ok', value: 1234.56 });
  assert.deepEqual(readNumber('1 234.56'), { status: 'ok', value: 1234.56 });
  assert.deepEqual(readNumber('1.234.567,89'), { status: 'ok', value: 1234567.89 });
  assert.deepEqual(readNumber('1,234,567.89'), { status: 'ok', value: 1234567.89 });
  assert.deepEqual(readNumber('1.234.567'), { status: 'ok', value: 1234567 });
  assert.deepEqual(readNumber('1,234,567'), { status: 'ok', value: 1234567 });
});

test('clear decimal and whole numbers are accepted directly', () => {
  assert.deepEqual(readNumber('100'), { status: 'ok', value: 100 });
  assert.deepEqual(readNumber('12,5'), { status: 'ok', value: 12.5 });
  assert.deepEqual(readNumber('12.5'), { status: 'ok', value: 12.5 });
  assert.deepEqual(readNumber('12,50'), { status: 'ok', value: 12.5 });
  assert.deepEqual(readNumber('12.50'), { status: 'ok', value: 12.5 });
  assert.deepEqual(readNumber('0,125'), { status: 'ok', value: 0.125 });
  assert.deepEqual(readNumber('0.125'), { status: 'ok', value: 0.125 });
  assert.deepEqual(readNumber('0,0125'), { status: 'ok', value: 0.0125 });
  assert.deepEqual(readNumber('1234,567'), { status: 'ok', value: 1234.567 });
});

test('unclear three-digit separator numbers ask instead of guessing, until confirmed', () => {
  assert.deepEqual(readNumber('1.234'), { status: 'ambiguous', choices: [1.234, 1234] });
  assert.deepEqual(readNumber('1,234'), { status: 'ambiguous', choices: [1.234, 1234] });
  assert.deepEqual(readNumber('25.000'), { status: 'ambiguous', choices: [25, 25000] });
  assert.deepEqual(readNumber('12,500'), { status: 'ambiguous', choices: [12.5, 12500] });

  // Once the owner picks one of the two choices for that exact text, it resolves
  assert.deepEqual(readNumber('1.234', { forText: '1.234', value: 1.234 }), { status: 'ok', value: 1.234 });
  assert.deepEqual(readNumber('1.234', { forText: '1.234', value: 1234 }), { status: 'ok', value: 1234 });
  // Editing the text invalidates the old confirmation
  assert.deepEqual(readNumber('2.234', { forText: '1.234', value: 1.234 }), { status: 'ambiguous', choices: [2.234, 2234] });
});

test('broken numbers, zero and negative amounts are refused', () => {
  for (const bad of ['abc', '12..3', '1,23,45', '1.23.45', '12.34,56', '12 34', '.', ',']) {
    assert.equal(readNumber(bad).status, 'invalid', bad);
  }
  assert.equal(readNumber('   ').status, 'empty');

  const zero = readPositiveNumber('0', 'Number of shares');
  assert.equal(zero.ok, false);
  if (!zero.ok) assert.equal(zero.reason, 'nonPositive');

  const negative = readPositiveNumber('-10,5', 'Price paid');
  assert.equal(negative.ok, false);
  if (!negative.ok) assert.equal(negative.reason, 'nonPositive');

  const negativeAmbiguous = readPositiveNumber('-1,234', 'Amount');
  assert.equal(negativeAmbiguous.ok, false);
  if (!negativeAmbiguous.ok) assert.equal(negativeAmbiguous.reason, 'nonPositive');
});
