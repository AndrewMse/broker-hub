import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BookAccount, BookHolding } from '../book/types.ts';
import type { Story } from '../prices/types.ts';
import { ageOf, mergeStories, newsStocks, stockCodeFor } from './model.ts';

const holding = (h: Partial<BookHolding> & Pick<BookHolding, 'id' | 'code' | 'qty'>): BookHolding => ({
  broker: 'ibkr', isin: null, name: h.code ?? h.id, form: 'share', currency: 'USD', lots: [], moneyIn: null, option: null, stated: null, ...h,
});
const put = { kind: 'put' as const, strike: 200, expiry: '2027-02-19', multiplier: 100 };
const account = (holdings: BookHolding[], broker: BookAccount['broker'] = 'ibkr'): BookAccount =>
  ({ broker, source: 'connected', asOf: '2026-12-30', cash: [], holdings });

test('held stocks and sold options come first, added up over brokers, then the watchlist', () => {
  const stocks = newsStocks(
    [
      account([holding({ id: 'a', code: 'AAPL', qty: 390, name: 'Apple' }), holding({ id: 'p', code: 'MSFT', qty: -1, form: 'option', option: put, name: 'Microsoft put' }),
        holding({ id: 'bought', code: 'TSLA', qty: 2, form: 'option', option: put }), holding({ id: 'none', code: null, qty: 5 })]),
      account([holding({ id: 'b', broker: 'etoro', code: 'AAPL', qty: 10 }), holding({ id: 'c', code: 'NVDA', qty: 4, form: 'cfd' }),
        holding({ id: 'd', code: 'BTC-USD', qty: 0.01, form: 'crypto' }), holding({ id: 'z', code: 'ZERO', qty: 0 })], 'etoro'),
    ],
    [{ code: 'AAPL', name: 'Apple Inc.', exchange: 'NASDAQ' }, { code: 'SHOP', name: 'Shopify', exchange: 'NASDAQ' }],
  );
  assert.deepEqual(stocks.map((s) => [s.code, s.held]), [
    ['AAPL', 'You own 400 shares'],
    ['BTC-USD', 'You own 0.01 coins'],
    ['MSFT', 'You sold 1 put option'],
    ['NVDA', 'You hold a CFD on 4 shares'],
    ['SHOP', null],
  ]);
  assert.equal(stocks.find((s) => s.code === 'AAPL')!.watched, true);
  // The option's own name isn't the company's
  assert.equal(stocks.find((s) => s.code === 'MSFT')!.name, 'MSFT');
});

test('shares and options on one stock are said together, and short shares are not called owned', () => {
  const [one, two] = newsStocks([account([
    holding({ id: 'a', code: 'AAPL', qty: 1 }), holding({ id: 'c', code: 'AAPL', qty: -2, form: 'option', option: { ...put, kind: 'call' } }),
    holding({ id: 's', code: 'F', qty: -10 }),
  ])], []);
  assert.equal(one.held, 'You own 1 share and sold 2 call options');
  assert.equal(two.held, 'You have 10 shares sold short');
});

const story = (id: string, code: string, at: string, url = `https://example.com/${id}`): Story => ({ id, code, at, url, title: id, source: 'S' });

test('the same story for two stocks appears once, naming both, under what you hold', () => {
  const stocks = newsStocks([account([holding({ id: 'a', code: 'AAPL', qty: 1 })])], [{ code: 'SHOP', name: 'Shopify', exchange: '' }]);
  const merged = mergeStories(stocks, new Map([
    ['SHOP', [story('both', 'SHOP', '2026-12-30T10:00:00Z'), story('shop', 'SHOP', '2026-12-31T10:00:00Z')]],
    ['AAPL', [story('old', 'AAPL', '2026-12-29T10:00:00Z'), story('both', 'AAPL', '2026-12-30T10:00:00Z')]],
  ]));
  assert.deepEqual(merged.held.map((s) => [s.id, s.codes]), [['both', ['AAPL', 'SHOP']], ['old', ['AAPL']]]);
  assert.deepEqual(merged.watched.map((s) => [s.id, s.codes]), [['shop', ['SHOP']]]);
});

test('ages in plain words', () => {
  const now = Date.parse('2026-12-31T12:00:00Z');
  const ago = (ms: number) => ageOf(new Date(now - ms).toISOString(), now);
  assert.deepEqual([ago(-1000), ago(59_000), ago(60_000), ago(3_600_000), ago(7_200_000), ago(86_400_000), ago(40 * 86_400_000)],
    ['Just now', 'Just now', '1 minute ago', '1 hour ago', '2 hours ago', '1 day ago', '40 days ago']);
});

test('the stock page for a holding: the share code first, else the stock under an option', () => {
  const accounts = [account([holding({ id: 'o', code: 'MSFT', qty: -1, form: 'option', option: put }), holding({ id: 's', code: 'aapl', qty: 1 }),
    holding({ id: 'n', code: null, qty: 1 }), holding({ id: 'x', code: 'EURUSD=X', qty: 1 })])];
  const row = (id: string) => ({ brokerId: 'ibkr' as const, id });
  assert.equal(stockCodeFor([row('o'), row('s')], accounts), 'AAPL');
  assert.equal(stockCodeFor([row('o')], accounts), 'MSFT');
  assert.equal(stockCodeFor([row('n')], accounts), null);
  assert.equal(stockCodeFor([row('x')], accounts), null);
  assert.equal(stockCodeFor([{ brokerId: 'etoro', id: 's' }], accounts), null);
});

test('stories joined through any shared link or id are one card, in whatever order they come', () => {
  const stocks = newsStocks([account([holding({ id: 'a', code: 'AAPL', qty: 1 })])],
    [{ code: 'SHOP', name: 'Shopify', exchange: '' }, { code: 'F', name: 'Ford', exchange: '' }]);
  const rows = [
    story('one', 'AAPL', '2026-12-30T10:00:00Z', 'https://example.com/x'),
    story('two', 'SHOP', '2026-12-30T11:00:00Z', 'https://example.com/x'),
    story('two', 'F', '2026-12-30T12:00:00Z', 'https://example.com/y'),
    story('three', 'SHOP', '2026-12-30T09:00:00Z', 'https://example.com/y'),
  ];
  const orders = <T,>(list: T[]): T[][] => (list.length < 2 ? [list]
    : list.flatMap((item, i) => orders([...list.slice(0, i), ...list.slice(i + 1)]).map((rest) => [item, ...rest])));
  const results = orders(rows).map((order) => {
    const byCode = new Map<string, Story[]>();
    for (const row of order) byCode.set(row.code, [...(byCode.get(row.code) ?? []), row]);
    const merged = mergeStories(stocks, byCode);
    return JSON.stringify([merged.held, merged.watched]);
  });
  assert.equal(new Set(results).size, 1);
  const [held, watched] = JSON.parse(results[0]);
  assert.deepEqual([held.length, watched.length, held[0].codes], [1, 0, ['AAPL', 'SHOP', 'F']]);
});
