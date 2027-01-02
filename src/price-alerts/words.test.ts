import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PriceAlert } from './model.ts';
import { splitHint } from './words.ts';

test('a price far past the line mentions that it may be a split', () => {
  const at = (price: number, direction: 'above' | 'below' = 'below') =>
    splitHint({ price: 80, direction, status: { is: 'reached', price, priceAt: '2027-01-04T15:00:00Z' } } as PriceAlert);
  assert.match(at(50), /split/);
  assert.match(at(800, 'above'), /split/);
  assert.equal(at(75), '');
});
