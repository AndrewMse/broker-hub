import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyFill } from './book.ts';
import { historyCsv, perReason, reopened, trades } from './replay.ts';
import type { Fill, Instrument } from './types.ts';

const T0 = Date.parse('2026-01-05T15:00:00Z');
const A: Instrument = { kind: 'share', symbol: 'A' };

/** Fills as they are booked, from [seconds, signed quantity, price]. */
function book(list: [number, number, number][], fee = 1, instrument: Instrument = A, links?: string[]) {
  let qty = 0;
  let average = 0;
  const fills = list.map(([seconds, signed, price], index): Fill => {
    const next = applyFill(qty, average, signed, price);
    ({ qty, average } = next);
    const at = new Date(T0 + seconds * 1000).toISOString();
    const link = links?.[index] ?? `f${index}`;
    return {
      seq: index + 1, at, effectiveOn: at.slice(0, 10), orderId: link, link, source: 'order', instrument,
      side: signed > 0 ? 'buy' : 'sell', qty: Math.abs(signed), price, fee, realized: next.realized * (instrument.kind === 'option' ? 100 : 1),
    };
  });
  return { fills, splits: [], notes: [], qty };
}
const pair = (list: [number, number, number][], fee = 1) => reopened(book(list, fee)).get('A');
const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);

test('a position reopened after a loss, long and short', () => {
  const long = pair([[0, 10, 100], [60, -10, 95], [90, 10, 96]])!;
  close(long.closedResult, -52);
  close(long.bankedResult, -53);
  close(long.breakEven!, 101.3);
  assert.equal(long.closedAt, new Date(T0 + 60_000).toISOString());
  const short = pair([[0, -10, 100], [60, 10, 105], [90, -10, 104]])!;
  close(short.closedResult, -52);
  close(short.breakEven!, 98.7);
});

test('the pair is worth nothing at the break-even price', () => {
  const cases: [number, number, number][][] = [
    [[0, 10, 100], [60, -10, 95], [90, 10, 96]],
    [[0, -10, 100], [60, 10, 105], [90, -10, 104]],
    [[0, 10, 100], [60, -10, 95], [90, -5, 94]],
    [[0, 10, 100], [60, -15, 95]],
    [[0, -10, 100], [60, 25, 103]],
    [[0, 10, 100], [20, -4, 97], [60, -6, 95], [90, 10, 96]],
    [[0, 10, 100], [60, -10, 95], [90, 10, 96], [900, -4, 99]],
    [[0, 10, 100], [60, -10, 95], [90, 10, 96], [900, 10, 90]],
  ];
  for (const list of cases) {
    const price = pair(list)!.breakEven!;
    const qty = list.reduce((all, [, q]) => all + q, 0);
    close(list.reduce((all, [, q, p]) => all - q * p, 0) - list.length + qty * price, 0);
  }
});

test('a flip shares its fee, and only the last closed position is carried', () => {
  const flip = pair([[0, 10, 100], [60, -40, 95]], 4)!;
  close(flip.closedResult, -50 - 4 - 1);
  close(flip.bankedResult, -50 - 8);
  close(pair([[0, 10, 100], [10, -10, 50], [20, 10, 60], [30, -10, 59], [40, 10, 60]])!.closedResult, -12);
});

test('the window runs from the close to the reopening', () => {
  const first: [number, number, number][] = [[0, 10, 100], [60, -10, 95]];
  assert.ok(pair([...first, [360, 10, 96]]));
  assert.equal(pair([...first, [361, 10, 96]]), undefined);
  assert.ok(pair([...first, [90, 10, 96], [90_000, 5, 97]]));
});

test('no pair without an earlier position, while flat, or with a break-even at or below nothing', () => {
  assert.equal(pair([[0, 10, 100], [30, 5, 101], [60, -3, 102]]), undefined);
  assert.equal(pair([[0, 10, 100], [60, -10, 95]]), undefined);
  assert.equal(pair([[0, 100, 10], [60, -100, 20], [90, 1, 20]])!.breakEven, null);
  assert.equal(pair([[0, 100, 20], [60, -100, 10], [90, -1, 10]])!.breakEven, null);
});

test('a sold option reopened: the break-even is per share', () => {
  const put: Instrument = { kind: 'option', symbol: 'A', right: 'put', strike: 90, expiry: '2026-03-20' };
  const state = book([[0, -1, 2], [60, 1, 3], [90, -1, 4]], 1, put);
  close([...reopened(state).values()][0].breakEven!, 4 - 1.03);
});

test('trades run from opening to flat, fees in', () => {
  const [one, two] = trades(book([[0, 10, 100], [1, 10, 110], [2, -5, 120], [3, -15, 120], [4, 1, 50]]));
  close(one.result, 2400 - 2100 - 4);
  assert.deepEqual([one.key, one.entries, one.exits, one.size, !!one.closed], ['trade:f0', ['f0', 'f1'], ['f2', 'f3'], 20, true]);
  assert.deepEqual([two.cost, two.closed, two.short], [51, null, false]);
});

test('selling more than you hold ends one trade and starts another', () => {
  const [one, two] = trades(book([[0, 1, 100], [1, -3, 110], [2, 2, 100]]));
  assert.deepEqual([[one.short, !!one.closed], [two.short, !!two.closed]], [[false, true], [true, true]]);
  close(one.result + two.result, 10 + 20 - 3);
});

test('the first note while opening counts, an exit note stays apart', () => {
  const state = book([[0, 1, 10], [1, 1, 10], [2, -2, 11]]);
  const [one] = trades({
    ...state,
    notes: [{ key: 'trade:f1', reason: 'Good price', note: 'why' }, { key: 'trade:f2', reason: 'Took profit', note: '' }],
  });
  assert.deepEqual([one.key, one.reason, one.note, one.exitNote], ['trade:f1', 'Good price', 'why', 'Took profit']);
});

test('a split carries an open trade into its new terms', () => {
  const state = book([[0, 10, 100]]);
  const after = book([[10, -20, 60]]).fills[0];
  const [one] = trades({ ...state, fills: [...state.fills, { ...after, seq: 3, link: 'g' }], splits: [{ seq: 2, at: after.at, symbol: 'A', date: '2026-01-05', ratio: 2 }] });
  assert.deepEqual([one.size, !!one.closed], [20, true]);
  close(one.result, 20 * 60 - 1000 - 2);
});

test('reasons add up whatever the case, finished trades only', () => {
  const [income, ...rest] = perReason([
    { reason: 'Income', result: 50, closed: 'x' },
    { reason: 'income', result: -20, closed: 'x' },
    { reason: 'Income', result: 99, closed: null },
  ]);
  assert.deepEqual([income.count, income.won, income.total, income.average, income.worst, income.few, rest.length], [2, 1, 30, 15, -20, true, 0]);
});

test('the history file lists every fill in the order booked', () => {
  const csv = historyCsv(book([[0, 10, 100], [60, -10, 95]])).trim().split('\n');
  assert.equal(csv.length, 3);
  assert.equal(csv[2], '"2026-01-05","2026-01-05T15:01:00.000Z","Order","Sell","A",10,95,950,1,-50');
});
