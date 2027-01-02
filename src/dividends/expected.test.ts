import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Market } from '../book/market.ts';
import type { BookAccount, BookHolding } from '../book/types.ts';
import { factsOf, readChart } from '../prices/parse.ts';
import type { Result, StockFacts } from '../prices/types.ts';
import { expectedOf } from './expected.ts';

const holding = (more: Partial<BookHolding> = {}): BookHolding => ({
  id: more.name ?? 'h', broker: 'ibkr', code: 'INV', isin: null, name: 'Invented', form: 'share', qty: 10, currency: 'USD', lots: [], moneyIn: null, option: null,
  stated: { price: 100, on: '2027-03-10' }, ...more,
});
const account = (holdings: BookHolding[], more: Partial<BookAccount> = {}): BookAccount => ({
  broker: 'ibkr', source: 'connected', asOf: '2027-03-10', cash: [], holdings, ...more,
});
const facts = (dividendYear: number | null, more: Partial<StockFacts> = {}, currency = 'USD') =>
  ({ ok: true, value: { listing: { code: 'INV', currency }, dividendYear, splits: [], ...more } }) as unknown as Result<StockFacts>;
const market: Market = { quotes: new Map(), rates: new Map([['USD', 1], ['GBP', 1.25]]), facts: new Map(), unreached: false };

test('payments per share times the shares held now, across brokers, against their value', () => {
  const r = expectedOf(
    [account([holding()]), account([holding({ broker: 'xtb', qty: 5 })], { broker: 'xtb', source: 'typed' })],
    new Map([['INV', facts(2)]]), market, 'USD',
  );
  assert.equal(r.total, 30);
  assert.equal(r.payers[0].shares, 15);
  assert.deepEqual(r.against, { fraction: 0.02, amount: 30, value: 1500, stocks: 1 });
});

test('stocks without the information are named, never 0', () => {
  const r = expectedOf(
    [account([
      holding({ name: 'Pays nothing', code: 'A' }), holding({ name: 'Not found', code: 'B' }), holding({ name: 'Offline', code: 'C' }),
      holding({ name: 'No code', code: null }), holding({ name: 'Other listing', code: 'D' }), holding({ name: 'No rate', code: 'E', currency: 'CHF' }),
      holding({ name: 'A bond', form: 'bond' }),
    ])],
    new Map<string, Result<StockFacts>>([
      ['A', facts(null)], ['B', { ok: false, problem: 'notFound' }], ['C', { ok: false, problem: 'offline' }], ['D', facts(1, {}, 'EUR')], ['E', facts(1, {}, 'CHF')],
    ]),
    market, 'USD',
  );
  assert.equal(r.total, null);
  assert.equal(r.against, null);
  assert.deepEqual(r.leftOut.map((l) => l.why), ['none', 'noHistory', 'failed', 'noCode', 'currency', 'rate', 'notShares']);
});

test('CFDs and short positions aren’t counted', () => {
  const r = expectedOf(
    [account([holding({ name: 'Contract', form: 'cfd', moneyIn: 100 }), holding({ name: 'Short', qty: -3 })])],
    new Map([['INV', facts(2)]]), market, 'USD',
  );
  assert.deepEqual([r.total, r.holds, r.cfds, r.shorts], [null, false, ['Contract'], ['Short']]);
});

test('shares counted before a split are multiplied, for connected and typed accounts', () => {
  const split = new Map([['INV', facts(1, { splits: [{ date: '2027-02-01', ratio: 4 }] })]]);
  const connected = account([holding()], { asOf: '2027-01-15' });
  const typed = account([holding({ broker: 'xtb' })], { broker: 'xtb', source: 'typed', asOf: '2027-01-15' });
  assert.equal(expectedOf([connected], split, market, 'USD').total, 40);
  assert.equal(expectedOf([typed], split, market, 'USD').total, 40);
  assert.equal(expectedOf([account([holding()])], split, market, 'USD').total, 10);
  // Already confirmed by the owner
  const confirmed = account([holding({ id: 'h~2027-02-01', broker: 'xtb', qty: 40 })], { broker: 'xtb', source: 'typed', asOf: '2027-01-15' });
  assert.equal(expectedOf([confirmed], split, market, 'USD').total, 40);
});

test('around the day of a split the broker’s price says whether the shares are old, as for their value', () => {
  const split = new Map([['INV', facts(4, { splits: [{ date: '2027-02-01', ratio: 2 }], points: [{ date: '2027-01-29', close: 99 }, { date: '2027-01-31', close: 100 }] })]]);
  const at = (asOf: string, qty: number, price: number) => expectedOf([account([holding({ qty, stated: { price, on: asOf } })], { asOf })], split, market, 'USD');
  // Not counted yet on the day itself, and already counted the evening before
  assert.equal(at('2027-02-01T08:00:00Z', 100, 200).payers[0].shares, 200);
  assert.equal(at('2027-01-31T23:30:00Z', 200, 100).payers[0].shares, 200);
});

test('no value means no percentage, but the payments stay', () => {
  const r = expectedOf([account([holding({ stated: null })])], new Map([['INV', facts(2)]]), market, 'USD');
  assert.equal(r.total, 20);
  assert.equal(r.against, null);
});

test('a pence-quoted stock’s payments are read in pounds', () => {
  const at = Date.parse('2027-03-10T12:00:00Z') / 1000;
  const chart = readChart({
    chart: { result: [{
      meta: { symbol: 'INV.L', currency: 'GBp', exchangeTimezoneName: 'Europe/London', regularMarketPrice: 500, regularMarketTime: at },
      events: { dividends: { a: { date: at - 30 * 86_400, amount: 20 } } },
    }] },
  });
  assert.ok(chart.ok);
  const read = factsOf(chart.value, at * 1000);
  const r = expectedOf([account([holding({ code: 'INV.L', currency: 'GBP', qty: 100, stated: { price: 5, on: '2027-03-10' } })])], new Map([['INV.L', read]]), market, 'USD');
  assert.equal(r.total, 25);
  assert.equal(r.against!.fraction, 0.04);
});
