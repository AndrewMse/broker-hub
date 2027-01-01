import assert from 'node:assert/strict';
import test from 'node:test';
import type { LosingPosition } from '../../tax/close-loss.ts';
import { pickAmounts, readAmount, suggestedEntries } from './amount.ts';

test('accepts whole amounts and decimal fractions when less than one is held', () => {
  assert.deepEqual(readAmount('3', 3.5), { amount: 3 });
  assert.deepEqual(readAmount('0,25', 0.5), { amount: 0.25 });
  assert.deepEqual(readAmount('.25', 0.5), { amount: 0.25 });
  assert.deepEqual(readAmount('', 3), { amount: 0 });
  assert.deepEqual(readAmount('2,5', 2.5), { amount: 2.5 });
});

test('rejects malformed, oversized and non-whole entries', () => {
  for (const [text, held] of [['1,', 5], ['1,2.3', 5], ['1e2', 200], ['-1', 2], ['3', 2], ['1.5', 2.5], ['0.6', 0.5]] as const) {
    assert.ok('error' in readAmount(text, held), text);
  }
});

test('reports invalid fields and suggests whole units or the whole holding', () => {
  const positions = [{ key: 'mixed', qty: -2.5 }, { key: 'fraction', qty: 0.5 }] as LosingPosition[];
  assert.deepEqual(suggestedEntries(positions, { mixed: 2.5, fraction: 0.5, stale: 5 }), { mixed: '2.5', fraction: '0.5' });
  assert.deepEqual(pickAmounts(positions, { mixed: 'no', fraction: ',2', stale: '5' }), {
    picks: { fraction: 0.2 },
    errors: { mixed: 'Enter an amount using a comma or a point for decimals.' },
  });
});
