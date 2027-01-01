import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Result } from '../tax/trades.ts';
import { byCurrency, overTime, realJournal, realKey, tradeName, type RealNote } from './model.ts';

const result = (over: Partial<Result> = {}): Result => ({
  broker: 'ibkr', holding: 'ibkr:1', on: '2026-03-04', kind: 'share', country: 'US', currency: 'USD',
  amount: 10, basis: 'average', countYear: 2026, feeUnknown: false, ...over,
});
const note = (key: string, over: Partial<RealNote> = {}): RealNote => ({ key, reason: 'Good price', note: '', name: 'AAPL', on: '2026-03-04', ...over });

test('sales of one thing on one day are one entry, and one unknown part makes it unknown', () => {
  const { trades } = realJournal([result(), result({ amount: 5, basis: 'broker' }), result({ holding: 'ibkr:2' }), result({ holding: 'ibkr:2', amount: null })], [], []);
  assert.deepEqual(trades.map((t) => [t.holding, t.amount, t.sales, t.basis]), [['ibkr:1', 15, 2, 'mixed'], ['ibkr:2', null, 2, 'average']]);
});

test('a note stays with its own trade, whatever else arrives, and is kept when the trade is gone', () => {
  const first = result();
  const kept = note(realKey(first));
  const more = [result({ on: '2026-05-01' }), result({ broker: 'etoro', holding: 'etoro:1' }), result({ currency: 'EUR' }), first];
  const after = realJournal(more, [], [kept]);
  assert.deepEqual(after.trades.filter((t) => t.reason).map((t) => t.key), [kept.key]);
  assert.deepEqual(after.orphans, []);
  assert.deepEqual(realJournal([], [], [kept]).orphans, [kept]);
});

test('names: the code of a holding, a statement’s code, or the broker’s number', () => {
  const held = [{ id: 'ibkr:1', broker: 'ibkr' as const, code: 'AAPL', name: 'Apple' }];
  assert.equal(tradeName('ibkr', 'ibkr:1', held), 'AAPL · Apple');
  assert.equal(tradeName('ibkr', 'ibkr:csv-MSFT', held), 'MSFT');
  assert.equal(tradeName('etoro', 'etoro:1001', held), 'eToro item 1001');
});

test('months and totals leave unknown results out and count them, never as 0', () => {
  const got = overTime([
    { on: '2026-03-04', amount: 10 }, { on: '2026-03-20', amount: null },
    { on: '2026-05-01', amount: -4 }, { on: '2026-07-01', amount: null },
  ]);
  assert.deepEqual(got.all, { month: '', total: 6, count: 4, unknown: 2 });
  assert.deepEqual(got.months.map((m) => [m.month, m.total, m.unknown]), [['2026-07', null, 1], ['2026-05', -4, 0], ['2026-03', 10, 1]]);
});

test('currencies are kept apart', () => {
  assert.deepEqual(byCurrency([{ currency: 'USD' }, { currency: 'EUR' }, { currency: 'USD' }]).map(([c, l]) => [c, l.length]), [['EUR', 1], ['USD', 2]]);
});
