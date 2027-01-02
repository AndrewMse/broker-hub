import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TaxInputs } from '../api/types.ts';
import type { BookAccount, BookDividend } from '../book/types.ts';
import { heldSpans, receivedOf, type ReceivedData } from './received.ts';

const account = (more: Partial<BookAccount> = {}): BookAccount => ({
  broker: 'ibkr', source: 'connected', asOf: '2027-03-10', cash: [], holdings: [], covered: [{ from: '2026-03-11', to: '2027-03-10' }], ...more,
});
const paid = (id: string, paidOn: string, gross: number, withheld = 0, more: Partial<BookDividend> = {}): BookDividend => ({
  id, broker: 'ibkr', holding: 'ibkr:1', paidOn, gross, withheld, currency: 'USD', country: 'US', name: 'Invented', ...more,
});
const inputs = (more: Partial<TaxInputs> = {}): TaxInputs => ({ losses: [], otherIncome: [], dividends: [], rates: [], instruments: [], statements: [], ...more });
const data = (more: Partial<ReceivedData> = {}): ReceivedData => ({
  accounts: [account()], trades: [], dividends: [], inputs: inputs(), ...more,
});
const of = (more: Partial<ReceivedData>, today = '2027-03-11') => receivedOf(data(more), 'USD', new Map([['EUR', 1.1]]), today);
const month = (r: ReturnType<typeof of>, m: string) => r.months.find((x) => x.month === m)!;

test('a covered month with nothing is 0, and one outside the history is unknown', () => {
  const r = of({ dividends: [paid('a', '2027-02-05', 10, 1.5)] });
  assert.deepEqual(month(r, '2027-02').amounts, { gross: 10, withheld: 1.5, net: 8.5 });
  assert.deepEqual(month(r, '2027-01').amounts, { gross: 0, withheld: 0, net: 0 });
  assert.equal(month(r, '2027-03').held, 'soFar');
  assert.equal(r.months.at(-1)!.month, '2026-04');
  assert.equal(r.until, '2027-03-10');

  const short = of({ accounts: [account({ covered: [{ from: '2027-01-15', to: '2027-03-10' }] })] });
  assert.equal(month(short, '2026-12').held, 'none');
  assert.equal(month(short, '2026-12').amounts, null);
  assert.equal(month(short, '2027-01').held, 'part');
  assert.equal(month(short, '2027-01').amounts, null);
  assert.equal(short.thisYear.amounts, null);
  assert.equal(short.last12m.amounts, null);
});

test('on a month’s first days, a history up to the last trading day is up to date', () => {
  const upTo = (to: string, today: string) => of({ accounts: [account({ covered: [{ from: '2025-12-01', to }] })] }, today);
  assert.equal(month(upTo('2026-12-31', '2027-01-01'), '2027-01').held, 'soFar');
  assert.equal(upTo('2026-12-31', '2027-01-01').last12m.amounts!.net, 0);
  assert.equal(month(upTo('2027-01-29', '2027-02-01'), '2027-02').held, 'soFar');
  assert.equal(month(upTo('2027-01-29', '2027-02-02'), '2027-02').held, 'none');
  assert.equal(month(upTo('2026-12-30', '2027-01-01'), '2027-01').held, 'none');
});

test('a total over months that aren’t all held is marked as partial', () => {
  const r = of({ accounts: [account({ covered: [{ from: '2027-01-15', to: '2027-03-10' }] })], dividends: [paid('a', '2027-02-05', 10)] });
  assert.deepEqual(r.thisYear, { amounts: { gross: 10, withheld: 0, net: 10 }, partial: true });
  assert.equal(r.stocks[0].thisYear.partial, true);
});

test('a history that starts after New Year’s Day covers January, and weekends are no gap', () => {
  const spans = heldSpans(data({ accounts: [account({ covered: [{ from: '2027-01-04', to: '2027-01-08' }, { from: '2027-01-11', to: '2027-01-29' }] })] }));
  assert.deepEqual(spans.map(({ from, to }) => [from, to]), [['2027-01-04', '2027-01-29']]);
  const r = of({ accounts: [account({ covered: spans })] }, '2027-02-02');
  assert.equal(month(r, '2027-01').held, 'whole');
  assert.equal(month(r, '2027-02').held, 'none');
});

test('statements cover their dates only when read whole and their trades are still saved', () => {
  const held = (statement: Partial<TaxInputs['statements'][number]>, more: Partial<ReceivedData> = {}) =>
    heldSpans(data({ accounts: [account({ covered: [] })], inputs: inputs({ statements: [{ from: '2026-01-01', to: '2026-12-31', trades: 0, ...statement }] }), ...more })).length;
  assert.equal(held({}), 1);
  assert.equal(held({ unreadable: 1 }), 0);
  assert.equal(held({ trades: 3 }), 0);
  assert.equal(held({}, { accounts: [] }), 0);
  // A payment the file brought has gone
  assert.equal(held({ ids: ['div:1'] }), 0);
  assert.equal(held({ ids: ['div:1'] }, { dividends: [paid('div:1', '2026-02-05', 10)] }), 1);
});

test('a payment listed by a statement and the connection counts once', () => {
  const r = of({ dividends: [paid('div:1', '2027-02-05', 10), paid('div:csv', '2027-02-05', 10, 0, { holding: 'ibkr:csv-INV' })] });
  assert.equal(r.thisYear.amounts!.gross, 10);
  assert.equal(r.stocks.length, 1);
});

test('stocks are split into this year and the last 12 months', () => {
  const r = of({ dividends: [paid('a', '2026-06-05', 5), paid('b', '2027-02-05', 10), paid('c', '2026-06-05', 7, 0, { holding: 'ibkr:2', name: 'Other' }), paid('old', '2026-03-20', 99)] });
  assert.deepEqual(r.stocks.map((s) => [s.name, s.thisYear.amounts!.gross, s.last12m.amounts!.gross]), [['Invented', 10, 15], ['Other', 0, 7]]);
});

test('a currency without a rate is listed, not counted as 0', () => {
  const r = of({ dividends: [paid('a', '2027-02-05', 10, 0, { currency: 'CHF' }), paid('b', '2027-01-05', 10, 1, { currency: 'EUR' })] });
  assert.equal(month(r, '2027-02').amounts, null);
  assert.deepEqual(r.thisYear, { amounts: { gross: 11, withheld: 1.1, net: 9.9 }, partial: true });
  assert.deepEqual(r.unconverted, [{ currency: 'CHF', gross: 10 }]);
});

test('typed eToro dividends stay apart, by year', () => {
  const r = of({ inputs: inputs({ statements: [], dividends: [{ year: 2026, country: 'US', currency: 'EUR', gross: 100, withheld: 10 }] }) });
  assert.deepEqual(r.typed, [{ year: 2026, amounts: { gross: 110, withheld: 11, net: 99 }, partial: false }]);
  assert.equal(r.hasEtoro, true);
  assert.equal(r.last12m.amounts!.gross, 0);
});

test('with no history at all, everything is unknown', () => {
  const r = of({ accounts: [account({ broker: 'xtb', source: 'typed', covered: undefined })] });
  assert.equal(r.thisYear.amounts, null);
  assert.equal(r.until, null);
  assert.deepEqual(r.typedAccounts, ['xtb']);
});

const upTo = (covered: { from: string; to: string }[], today: string) => month(of({ accounts: [account({ covered })] }, today), today.slice(0, 7)).held;

test('the running month is so far only when its first trading day is held', () => {
  const before = { from: '2026-01-01', to: '2027-01-01' };
  assert.equal(upTo([before], '2027-01-20'), 'none');
  assert.equal(upTo([{ from: '2027-01-04', to: '2027-01-20' }], '2027-01-20'), 'soFar');
  assert.equal(upTo([{ from: '2027-03-01', to: '2027-03-01' }], '2027-03-01'), 'soFar');
  assert.equal(upTo([{ from: '2027-01-05', to: '2027-01-20' }], '2027-01-20'), 'part');
  assert.equal(upTo([{ from: '2026-01-01', to: '2027-03-05' }, { from: '2027-03-15', to: '2027-03-19' }], '2027-03-20'), 'part');
});

const acme = (more: Partial<BookDividend> = {}) => paid('div:1', '2027-02-05', 100, 30, { name: 'ACME', ...more });
const fromFile = (more: Partial<BookDividend> = {}) => acme({ id: 'div:csv', holding: 'ibkr:csv-ACME', ...more });
const notComplete = (r: ReturnType<typeof of>) =>
  assert.deepEqual([month(r, '2027-02').partial, r.stocks[0].last12m.partial, r.thisYear.partial, r.last12m.partial, r.toCheck], [true, true, true, true, true]);

test('a payment the tax asks about, or taxes differently by source, isn’t complete', () => {
  notComplete(of({ dividends: [acme(), fromFile({ name: 'OTHER' })] }));
  notComplete(of({ dividends: [acme(), fromFile({ withheld: 15 })] }));
  const agreed = of({ dividends: [acme(), fromFile()] });
  assert.deepEqual([agreed.thisYear.partial, agreed.toCheck], [false, false]);
});

test('a doubtful payment isn’t complete', () => {
  notComplete(of({ dividends: [acme({ gross: 0, withheld: -10 })] }));
  notComplete(of({ dividends: [acme({ unsure: true })] }));
});

test('a fully cancelled payment leaves no trace', () => {
  const r = of({
    accounts: [account({ covered: [{ from: '2027-02-15', to: '2027-03-10' }] })],
    dividends: [acme({ gross: 0, withheld: 0 }), paid('b', '2026-12-05', 0, 0, { currency: 'ZZZ' })],
  });
  assert.deepEqual(r.stocks, []);
  assert.equal(month(r, '2027-02').amounts, null);
  assert.equal(month(r, '2026-12').noRate, undefined);
  assert.deepEqual(r.unconverted, []);
});

test('a payment cancelled in full in both listings leaves no trace either', () => {
  const r = of({ dividends: [acme({ gross: 0, withheld: 0 }), fromFile({ gross: 0, withheld: 0, name: 'OTHER' })] });
  assert.deepEqual([r.stocks, r.toCheck, r.thisYear.partial], [[], false, false]);
});

test('a history that starts on the weekend that ends a month holds none of it', () => {
  assert.equal(month(of({ accounts: [account({ covered: [{ from: '2027-01-30', to: '2027-03-10' }] })] }), '2027-01').held, 'none');
});

test('Interactive Brokers with payments or covered dates isn’t named as having none', () => {
  const stub = account({ source: 'typed', covered: undefined });
  assert.deepEqual(of({ accounts: [stub], dividends: [acme()] }).typedAccounts, []);
  assert.deepEqual(of({ accounts: [account({ source: 'typed' })] }).typedAccounts, []);
  assert.deepEqual(of({ accounts: [stub] }).typedAccounts, ['ibkr']);
});

test('a missing exchange rate is told apart from a month that isn’t held', () => {
  const r = of({
    accounts: [account({ covered: [] })], dividends: [acme({ currency: 'CHF' })],
    inputs: inputs({ dividends: [{ year: 2026, country: 'US', currency: 'CHF', gross: 5, withheld: 0 }] }),
  });
  assert.equal(month(r, '2027-02').noRate, true);
  assert.equal(month(r, '2027-01').noRate, undefined);
  assert.equal(r.typed[0].noRate, true);
});

test('only Interactive Brokers’ payments count as received', () => {
  const r = of({ dividends: [paid('x', '2027-02-05', 50, 5, { broker: 'xtb', holding: 'xtb:1' })] });
  assert.equal(r.thisYear.amounts!.gross, 0);
  assert.deepEqual(r.stocks, []);
});
