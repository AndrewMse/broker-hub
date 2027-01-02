import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BookTrade } from './types.ts';
import { matchSources, settleCancelled, withoutCancelled } from './cancelled.ts';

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

test('a cancellation with a number takes its own trade first, whatever the order', () => {
  const sold = (id: string, hour: number, realized: number) => trade(id, -1, { at: `2026-06-15T${hour}:00:00`, realized });
  const trades = [sold('a', 10, 100), sold('b', 11, 400), sold('c', 12, 800)];
  const undo = [trade('z:cancel', 1, { at: '2026-06-15T11:30:00', fee: -1, realized: -100 }), trade('b:cancel', 1, { at: '2026-06-15T13:00:00', fee: -1, realized: -400 })];
  for (const cancels of [undo, undo.toReversed()]) assert.deepEqual(ids([...trades, ...cancels]), ['c']);
  // One that says nothing about its result has the only trade left
  assert.deepEqual(ids([...trades.slice(0, 2), { ...undo[0], realized: null }, undo[1]]), []);
});

test('a cancellation that could be about trades with different results stays, and is told', () => {
  const sold = (id: string, realized: number) => trade(id, -1, { at: '2026-06-15', realized });
  const cancel = trade('z:cancel', 1, { at: '2026-06-16', realized: null, fee: null });
  const found = settleCancelled([sold('a', 100), sold('b', 400), cancel]);
  assert.deepEqual([found.standing.length, found.unclear.map((u) => [u.cancel.id, u.maybe.length])], [3, [['z:cancel', 2]]]);
  // With the same result it doesn't matter which one goes
  assert.deepEqual(settleCancelled([sold('a', 100), sold('b', 100), cancel]).unclear, []);
  // A result no trade has is not taken for one of them
  assert.equal(settleCancelled([sold('a', 100), { ...cancel, realized: -300 }]).unclear.length, 1);
});

test('different parts on both sides, across midnight or without times, are one trade to check', () => {
  const sides = (at: string[], parts: number[][]) => matchSources([
    ...parts[0].map((q, i) => trade(`c${i}`, q, { at: at[i] })), ...parts[1].map((q, i) => trade(`csv:${i}`, q, { at: at[2 + i] })),
  ]);
  const clocks = ['2026-02-04T23:11:30', '2026-02-04T23:12:04', '2026-02-05T03:11:53', '2026-02-05T03:12:25'];
  for (const at of [clocks, ['2026-02-04', '2026-02-04', '2026-02-05', '2026-02-05']]) {
    const found = sides(at, [[44, 3], [40, 7]]);
    assert.deepEqual([found.unsure.length, [...found.copies].map((t) => t.id)], [1, ['csv:0', 'csv:1']]);
  }
  // Other totals, or clocks that aren't whole hours apart, are other trades
  assert.equal(sides(clocks, [[44, 3], [40, 8]]).unsure.length, 0);
  assert.equal(sides([...clocks.slice(0, 2), '2026-02-05T03:31:53', '2026-02-05T03:32:25'], [[44, 3], [40, 7]]).unsure.length, 0);
});
