import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { BookAccount, BookHolding, BookTrade, TradeOption } from '../book/types.ts';
import { optionBook } from './events.ts';
import { incomeOf } from './income.ts';
import { wheelsOf } from './wheel.ts';
import { optionWords } from './words.ts';

const now = new Date('2026-12-30T17:00:00Z');
const put: TradeOption = { underlying: 'ibkr:1', code: 'ACME', symbol: 'ACME', kind: 'put', strike: 90, expiry: '2026-03-20', multiplier: 100 };
const call: TradeOption = { ...put, kind: 'call', strike: 100, expiry: '2026-05-15' };

const trade = (id: string, at: string, qty: number, price: number, more: Partial<BookTrade> = {}): BookTrade => ({
  id, broker: 'ibkr', holding: `ibkr:o${id}`, form: 'option', at, qty, price, fee: 1, currency: 'USD', realized: 0, country: null, option: put, ...more,
});
const shares = (more: Partial<BookHolding> = {}): BookHolding => ({
  id: 'ibkr:1', broker: 'ibkr', code: 'ACME', isin: null, name: 'Acme', form: 'share', qty: 100, currency: 'USD',
  lots: [{ boughtOn: '2026-03-20', qty: 100, price: 88 }], moneyIn: null, option: null, stated: null, ...more,
});
const ibkr = (holdings: BookHolding[], more: Partial<BookAccount> = {}): BookAccount => ({ broker: 'ibkr', source: 'connected', asOf: '2026-12-29', cash: [], holdings, ...more });
const stockTrade = (id: string, at: string, qty: number, price: number, more: Partial<BookTrade> = {}) =>
  trade(id, at, qty, price, { holding: 'ibkr:1', form: 'share', option: undefined, ...more });

// A put assigned, then a call sold and bought back, and another sold in its place
const trades: BookTrade[] = [
  trade('1', '2026-02-10T10:00:00', -1, 2),
  trade('2', '2026-03-20T16:20:00', 1, 0, { how: 'assigned' }),
  stockTrade('3', '2026-03-20T16:20:00', 100, 90, { how: 'assigned' }),
  trade('4', '2026-04-01T10:00:00', -1, 1.5, { option: call }),
  trade('5', '2026-05-04T10:00:00', 1, 0.5, { option: call, realized: 98 }),
  trade('6', '2026-05-04T10:01:00', -1, 2, { option: { ...call, strike: 105, expiry: '2026-06-19' } }),
  trade('7', '2026-06-22T00:00:00', 1, 0, { option: { ...call, strike: 105, expiry: '2026-06-19' }, how: 'expired', realized: 199 }),
];

const read = (list = trades, holdings = [shares()]) => optionBook([ibkr(holdings)], list, now);
const income = (list = trades, holdings = [shares()]) => incomeOf(read(list, holdings), 'USD', new Map([['USD', 1]]), now);

test('assignment, expiry and rolls are read from what the broker says', () => {
  const [stock] = read().stocks;
  assert.deepEqual(stock.options.map((e) => [e.what, e.roll]), [
    ['sold', false], ['assigned', false], ['sold', false], ['boughtBack', true], ['sold', true], ['expired', false],
  ]);
  // Booked after the weekend, it belongs to the day it expired
  assert.equal(stock.options.at(-1)!.on, '2026-06-19');
  assert.equal(stock.options[0].cash, 199);
});

test('income by month counts results, and unknown months are not shown as 0', () => {
  const got = income();
  assert.deepEqual(got.months.map((m) => m.month)[0], '2026-02');
  assert.deepEqual(got.months.find((m) => m.month === '2026-05'), { month: '2026-05', calls: 98, puts: 0, other: 0, total: 98, partial: false });
  assert.equal(got.last12m, 297);
  assert.equal(got.thisMonth, 0);
});

test('a month after the broker’s data is unknown', () => {
  const got = incomeOf(optionBook([ibkr([shares()], { asOf: '2026-10-30' })], trades, now), 'USD', new Map(), now);
  assert.equal(got.thisMonth, null);
  assert.equal(got.months.at(-1)!.month, '2026-10');
});

test('cost after option income counts only options since the shares were bought', () => {
  const [stock] = income().stocks;
  // The assigned put's money is already in the price paid
  assert.equal(stock.after!.income, 297);
  assert.equal(stock.after!.after, 88 - 2.97);
  assert.deepEqual(stock.after!.missing, []);
  const older = income([...trades, trade('8', '2026-01-15T10:00:00', 1, 0.1, { realized: 50 })]);
  assert.equal(older.stocks[0].after!.income, 297);
});

test('a history that does not reach the purchase is said, and so are unknown results and fees', () => {
  const cut = income(trades.filter((t) => t.id !== '3'));
  assert.match(cut.stocks[0].after!.missing.join(' '), /doesn’t reach back/);
  const noResult = income(trades.map((t) => (t.id === '5' ? { ...t, realized: null } : t)));
  assert.equal(noResult.unknownResults, 1);
  assert.equal(noResult.stocks[0].after!.after, null);
  const noFee = income(trades.map((t) => (t.id === '5' ? { ...t, fee: null } : t)));
  assert.equal(noFee.feeUnknown, true);
});

test('another broker’s options never count on these shares', () => {
  const etoroShares = shares({ id: 'etoro:1', broker: 'etoro' });
  const got = incomeOf(optionBook([ibkr([]), { broker: 'etoro', source: 'connected', asOf: '2026-12-29', cash: [], holdings: [etoroShares] }], trades, now), 'USD', new Map(), now);
  assert.equal(got.stocks.length, 1);
  assert.equal(got.stocks[0].after, null);
  assert.match(got.notes.join(' '), /eToro has no options/);
});

test('a currency without a rate is listed on its own', () => {
  const euro = trade('9', '2026-07-01T10:00:00', 1, 0.5, { currency: 'EUR', realized: 40, option: { ...put, underlying: 'ibkr:9', code: 'EU.DE', symbol: 'EU' } });
  const got = income([...trades, euro]);
  assert.equal(got.last12m, 297);
  assert.deepEqual(got.unconverted, [{ currency: 'EUR', amount: 40 }]);
});

test('a trade in the statement and the connection counts once', () => {
  assert.equal(income([...trades, { ...trades[4], id: 'csv:x' }]).last12m, 297);
});

test('open sold options show what was received and what closing would cost', () => {
  const open = shares({
    id: 'ibkr:p', code: 'ACME', form: 'option', qty: -2, lots: [{ boughtOn: '2026-12-01', qty: -2, price: 1.99 }],
    option: { kind: 'put', strike: 80, expiry: '2027-01-15', multiplier: 100 }, stated: { price: 0.5, on: '2026-12-29' },
  });
  const [o] = income([], [shares(), open]).open;
  assert.deepEqual([o.received, o.backCost, o.contracts], [398, 100, 2]);
});

test('older saved trades without option details are kept apart, not guessed', () => {
  const got = income([...trades, trade('10', '2026-08-03T10:00:00', 1, 0.2, { option: undefined, holding: 'ibkr:gone', realized: 30 })]);
  assert.equal(got.stocks.length, 2);
  assert.match(got.stocks.find((s) => s.key.startsWith('ibkr|USD|ibkr'))!.after!.missing.join(' '), /don’t say which stock/);
});

test('typed accounts have no trades, and that is said', () => {
  const got = incomeOf(optionBook([{ broker: 'xtb', source: 'typed', asOf: '2026-12-29', cash: [], holdings: [] }], [], now), 'USD', new Map(), now);
  assert.equal(got.empty, true);
  assert.equal(got.last12m, null);
  assert.match(got.notes.join(' '), /XTB is typed in/);
});

test('the wheel shows the stock’s story, newest first, in plain words', () => {
  const [stock] = wheelsOf(read()).stocks;
  assert.equal(stock.stage, 'shares');
  assert.equal(stock.entries[0].on, '2026-06-19');
  const events = read().stocks[0].options;
  assert.equal(optionWords(events[3], '$100', null), 'Bought back 1 call at $100 and sold another the same day');
});

test('no history is unknown income, never 0', () => {
  const got = income([], [shares()]);
  assert.equal(got.thisYear, null);
  const open = shares({ id: 'ibkr:p', form: 'option', qty: -1, option: { kind: 'put', strike: 80, expiry: '2027-01-15', multiplier: 100 } });
  const [stock] = income([], [shares(), open]).stocks;
  assert.equal(stock.income, null);
  assert.equal(stock.after!.after, null);
});

test('a period with no usable result is unknown, not 0', () => {
  const euro = trade('9', '2026-12-01T10:00:00', 1, 0.5, { currency: 'EUR', realized: 60, option: { ...put, underlying: 'ibkr:9', code: 'EU.DE', symbol: 'EU' } });
  const noRate = income([trades[0], euro]);
  assert.deepEqual([noRate.thisMonth, noRate.thisYear, noRate.last12m], [null, null, null]);
  assert.equal(noRate.months.at(-1)!.total, null);
  // A month the history reaches with no trades is still 0
  assert.equal(noRate.months.at(-2)!.total, 0);

  // The sale that opened it is not a result
  const closed = income([trade('a', '2026-12-01T10:00:00', -1, 2), trade('b', '2026-12-02T10:00:00', 1, 1, { realized: null })]);
  assert.deepEqual([closed.thisMonth, closed.thisYear, closed.last12m], [null, null, null]);
  assert.equal(closed.stocks[0].income, null);
  assert.deepEqual(closed.partial, { thisMonth: false, thisYear: false, last12m: false });
});

test('some known and some unknown is the known part, marked partial', () => {
  const got = income(trades.map((t) => (t.id === '7' ? { ...t, realized: null } : t)));
  assert.deepEqual([got.thisYear, got.last12m, got.thisMonth], [98, 98, 0]);
  assert.deepEqual(got.partial, { thisMonth: false, thisYear: true, last12m: true });
  const june = got.months.find((m) => m.month === '2026-06')!;
  assert.deepEqual([june.total, june.partial], [null, false]);
  const both = income([...trades, trade('8', '2026-05-06T10:00:00', 1, 1, { realized: null })]);
  const may = both.months.find((m) => m.month === '2026-05')!;
  assert.deepEqual([may.total, may.partial], [98, true]);
});

test('a sold option past the New York close on its expiry day is no longer open', () => {
  const open = shares({ id: 'ibkr:p', form: 'option', qty: -1, option: { kind: 'put', strike: 80, expiry: '2026-12-30', multiplier: 100 } });
  assert.equal(income([], [open]).open.length, 1);
  assert.equal(optionBook([ibkr([open])], [], new Date('2026-12-30T21:00:00Z')).stocks.length, 0);
});

test('a result booked in the next month still counts in the month it belongs to', () => {
  const friday = { ...put, expiry: '2026-07-31' };
  const got = income([trade('1', '2026-08-03T10:00:00', 1, 0, { how: 'expired', realized: 60, option: friday })], []);
  assert.deepEqual([got.months[0].month, got.months[0].total, got.months[0].partial, got.months[1].partial], ['2026-07', 60, true, false]);
  assert.deepEqual([got.partial.last12m, got.partial.thisYear], [true, true]);
  assert.deepEqual([got.thisYear, got.last12m], [60, 60]);
});
