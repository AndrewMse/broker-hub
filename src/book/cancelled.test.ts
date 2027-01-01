import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BookTrade } from './types.ts';
import { withoutCancelled } from './cancelled.ts';

const trade = (id: string, qty: number, over: Partial<BookTrade> = {}): BookTrade => ({
  id, broker: 'ibkr', holding: 'ibkr:1', form: 'share', at: '2026-03-02T15:00:00', qty, price: 10, fee: 1, currency: 'USD', realized: 0, country: 'US', ...over,
});
const ids = (trades: BookTrade[]) => withoutCancelled(trades).map((t) => t.id);

test('a cancellation goes with the trade it undoes, and only that one', () => {
  assert.deepEqual(ids([trade('1', 5), trade('2', 5), trade('2:cancel', -5)]).length, 1);
  assert.deepEqual(ids([trade('1', 5), trade('2', -5), trade('2:cancel', 5, { at: '2026-03-03' })]), ['1']);
});

test('a cancellation stays when nothing matches it', () => {
  assert.deepEqual(ids([trade('1', 5, { price: 11 }), trade('2:cancel', -5)]), ['1', '2:cancel']);
  assert.deepEqual(ids([trade('1', 5, { at: '2026-03-04' }), trade('2:cancel', -5)]), ['1', '2:cancel']);
});

test('a cancellation takes the copies in a file with it', () => {
  assert.deepEqual(ids([trade('csv:1', 5), trade('2:cancel', -5)]), []);
  assert.deepEqual(ids([trade('1', 5), trade('csv:1', 5), trade('1:cancel', -5)]), []);
  assert.deepEqual(ids([trade('1', 5), trade('1:cancel', -5), trade('csv:1', 5), trade('csv:2:cancel', -5)]), []);
  assert.deepEqual(ids([trade('1', 5), trade('csv:1', 5), trade('csv:2:cancel', -5)]), []);
});
