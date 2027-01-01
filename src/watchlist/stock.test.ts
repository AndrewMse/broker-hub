import assert from 'node:assert/strict';
import { test } from 'node:test';
import { exposureOf } from '../book/exposure.ts';
import type { BookAccount, BookHolding } from '../book/types.ts';
import { readSearch } from '../prices/parse.ts';
import type { Quote, StockFacts } from '../prices/types.ts';
import { holdingsFor } from './holdings.ts';
import { paceRequests } from './requests.ts';
import { sectorLookup } from './sectors.ts';
import { dayMove, historyFor, isOldPrice } from './stock.ts';

test('day move is a fraction from the previous close and unknown without both prices', () => {
  assert.ok(Math.abs(dayMove(110, 100)! - 0.1) < 1e-9);
  assert.equal(dayMove(75, 100), -0.25);
  assert.equal(dayMove(100, 100), 0);
  assert.equal(dayMove(null, 100), null);
  assert.equal(dayMove(100, null), null);
  assert.equal(dayMove(100, 0), null);
});

test('watchlist price date uses the exchange time zone', () => {
  const quote: Quote = {
    price: 100, at: '2026-12-30T23:00:00Z', previousClose: 99,
    listing: { code: 'AAPL', name: 'Apple', exchange: 'NASDAQ', currency: 'USD', type: 'stock', timezone: 'America/New_York' },
  };
  assert.equal(isOldPrice(quote, Date.parse('2026-12-31T02:00:00Z')), false);
  assert.equal(isOldPrice(quote, Date.parse('2026-12-31T08:00:00Z')), true);
});

test('chart spans calendar months and leaves a short history short', () => {
  const points = ['2025-05-01', '2025-08-31', '2026-02-28', '2026-03-31'].map((date) => ({ date, close: 30 }));
  assert.deepEqual(historyFor(points, '1 month', '2026-03-31'), points.slice(2));
  assert.deepEqual(historyFor(points, '6 months', '2026-03-31'), points.slice(2));
  assert.deepEqual(historyFor(points, '1 year', '2026-03-31'), points);
  assert.deepEqual(historyFor(points.slice(-1), '1 year', '2026-03-31'), points.slice(-1));
  assert.deepEqual(historyFor([], '1 year', '2026-03-31'), []);
});

test('simultaneous requests enter in order and stay under the concurrency limit', async () => {
  const pace = paceRequests(0, 2);
  const started: number[] = [];
  const waiting: (() => void)[] = [];
  const tick = () => new Promise((resolve) => setTimeout(resolve, 10));
  const tasks = [1, 2, 3].map((id) => pace(() => new Promise<void>((resolve) => {
    started.push(id);
    waiting.push(resolve);
  })));
  await tick();
  assert.deepEqual(started, [1, 2]);
  waiting.shift()!();
  await tick();
  assert.deepEqual(started, [1, 2, 3]);
  for (const release of waiting) release();
  await Promise.all(tasks);
});

test('sectors use only exact stocks, keep successful and empty answers, and retry failures', async () => {
  let now = 0;
  let calls = 0;
  const sectorFor = sectorLookup(async (code) => {
    calls++;
    if (code === 'OFFLINE') return { ok: false, problem: 'offline' };
    return readSearch({ quotes: [
      { symbol: 'AAPL.DE', quoteType: 'EQUITY', sector: 'Other' },
      { symbol: 'AAPL', quoteType: 'EQUITY', sector: ' Technology ', industry: 'Consumer Electronics' },
      { symbol: 'FUND', quoteType: 'ETF', sector: 'Technology' },
    ] });
  }, () => now);
  assert.deepEqual(await Promise.all([sectorFor('AAPL'), sectorFor('aapl')]), ['Technology', 'Technology']);
  assert.equal(calls, 1);
  assert.equal(await sectorFor('AAP'), null);
  assert.equal(await sectorFor('FUND'), null);
  assert.equal(await sectorFor('OFFLINE'), null);
  now += 6 * 60_000;
  assert.equal(await sectorFor('AAPL'), 'Technology');
  assert.equal(await sectorFor('AAP'), null);
  assert.equal(calls, 4);
  assert.equal(await sectorFor('OFFLINE'), null);
  assert.equal(calls, 5);
  now += 31 * 86_400_000;
  assert.equal(await sectorFor('AAPL'), 'Technology');
  assert.equal(calls, 6);
});

test('Exposure values shares under their sector and keeps funds and countries unknown', () => {
  const held = (code: string, form: BookHolding['form'] = 'share'): BookHolding => ({
    id: code, code, form, broker: 'xtb', isin: null, name: code, qty: 1, currency: 'USD', lots: [],
    moneyIn: null, option: null, stated: { price: 100, on: '2026-12-30' },
  });
  const accounts: BookAccount[] = [{
    broker: 'xtb', asOf: '2026-12-30', source: 'typed', cash: [],
    holdings: [held('AAPL'), held('AAPL.DE'), held('FUND', 'etf')],
  }];
  const market = { quotes: new Map(), facts: new Map(), rates: new Map([['USD', 1]]), unreached: false };
  const result = exposureOf(accounts, 'USD', market, new Date('2026-12-31'), new Map([['AAPL', 'Technology'], ['FUND', 'Other']]));
  assert.deepEqual(result.bySector.map(({ label, value }) => [label, value]), [['Unknown', 200], ['Technology', 100]]);
  assert.deepEqual(result.byCountry.map(({ label, value }) => [label, value]), [['Unknown', 300]]);
});

test('stock holdings group exact and same-company listings while valuing each in its own currency', () => {
  const primary: BookHolding = {
    id: 'one', code: 'TEST', isin: 'ID1', form: 'share', broker: 'ibkr', name: 'Test',
    qty: 2, currency: 'USD', lots: [{ qty: 2, price: 8, boughtOn: null }],
    moneyIn: null, option: null, stated: null,
  };
  const second: BookHolding = { ...primary, id: 'two', code: 'TEST.DE', currency: 'EUR', broker: 'xtb', stated: { price: 9, on: '2026-12-29' } };
  const option: BookHolding = {
    ...primary, id: 'put', isin: null, form: 'option', qty: -1, lots: [{ qty: -1, price: 2, boughtOn: null }],
    option: { kind: 'put', strike: 8, expiry: '2027-02-01', multiplier: 100 }, stated: { price: 0.5, on: '2026-12-29' },
  };
  const facts: StockFacts = {
    price: 11, at: '2026-12-31T18:00:00Z', previousClose: 10,
    listing: { code: 'TEST', name: 'Test', type: 'stock', exchange: '', currency: 'USD', timezone: 'UTC' },
    low52w: null, high52w: null, average50d: null, average200d: null, volatility30d: null, volatility1y: null,
    biggestDay: null, dividendLast: null, dividendYear: null, dividendNextGuess: null, points: [], splits: [],
  };
  const accounts: BookAccount[] = [
    { broker: 'ibkr', source: 'connected', asOf: '2026-12-31', cash: [], holdings: [primary, option] },
    { broker: 'xtb', source: 'typed', asOf: '2026-12-29', cash: [], holdings: [second, { ...second, id: 'other', isin: 'ID2' }] },
  ];
  const values = holdingsFor(accounts, 'TEST', facts).flatMap((row) => row.values);
  assert.deepEqual(values.map((value) => [value.holding.id, value.value, value.cost]), [
    ['one', 22, 16], ['put', -50, -200], ['two', 18, 16],
  ]);
});
