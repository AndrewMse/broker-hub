import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Market } from '../book/market.ts';
import type { BookAccount, BookHolding } from '../book/types.ts';
import { estimateOption } from '../logic/options.ts';
import type { Quote, StockFacts } from '../prices/types.ts';
import { moveFrom, stressOf } from './stress.ts';

const now = new Date('2026-12-30T17:00:00Z');
const holding = (more: Partial<BookHolding> & Pick<BookHolding, 'id' | 'form' | 'qty'>): BookHolding => ({
  broker: 'ibkr', code: 'ACME', isin: null, name: 'Acme', currency: 'USD', lots: [], moneyIn: null, option: null, stated: { price: 100, on: '2026-12-29' }, ...more,
});
const option = (id: string, kind: 'put' | 'call', strike: number, qty: number, more: Partial<BookHolding> = {}) =>
  holding({ id, name: `Acme ${kind}`, form: 'option', qty, option: { kind, strike, expiry: '2027-02-19', multiplier: 100 }, stated: { price: 3, on: '2026-12-29' }, ...more });
const facts = { listing: { currency: 'USD' }, price: 100, volatility1y: 0.3, splits: [] } as unknown as StockFacts;
const market: Market = { quotes: new Map(), rates: new Map([['USD', 1]]), facts: new Map([['ACME', facts]]), unreached: false };
const account = (holdings: BookHolding[], cash = 1000): BookAccount => ({
  broker: 'ibkr', source: 'connected', asOf: '2026-12-29', cash: [{ currency: 'USD', amount: cash }], holdings,
});

test('shares move with the market, cash stays, CFDs by their result', () => {
  const cfd = holding({ id: 'c', form: 'cfd', qty: -2, code: 'OTHER', name: 'Other', moneyIn: 50, lots: [{ boughtOn: null, qty: -2, price: 110 }], stated: { price: 100, on: '2026-12-29' } });
  const got = stressOf([account([holding({ id: 's', form: 'share', qty: 10 }), cfd])], 'USD', market, now, -0.1, null);
  // 1000 cash + 1000 shares + 50 in + 20 profit
  assert.equal(got.totalNow, 2070);
  assert.equal(got.change, -80);
  assert.equal(got.totalAfter, 1990);
  assert.deepEqual(got.biggest.map((b) => [b.name, b.change]), [['Acme', -100], ['Other', 20]]);
});

test('one stock alone leaves the others where they are', () => {
  const other = holding({ id: 'o', form: 'share', qty: 1, code: 'OTHER', name: 'Other' });
  const list = [account([holding({ id: 's', form: 'share', qty: 10 }), other])];
  assert.equal(stressOf(list, 'USD', market, now, -0.5, 'OTHER').change, -50);
  assert.deepEqual(stressOf(list, 'USD', market, now, -0.5, null).choices.map((c) => c.name), ['Acme', 'Other']);
});

test('a sold put is estimated again and listed once the price is past it', () => {
  const put = option('p', 'put', 90, -2);
  const list = [account([put])];
  const calm = stressOf(list, 'USD', market, now, 0, null);
  assert.equal(calm.change, 0);
  assert.deepEqual(calm.past, []);

  const got = stressOf(list, 'USD', market, now, -0.2, null);
  const at = (spot: number) => estimateOption({ right: 'put', strike: 90, expiry: '2027-02-19', spot, volatility: 0.3, now })!.price;
  assert.ok(Math.abs(got.change! - -(Math.max(10, 3 + at(80) - at(100)) - 3) * 200) < 1e-9);
  assert.deepEqual([got.past[0].shares, got.past[0].money, got.past[0].already, got.past[0].cash], [200, 18000, false, 1000]);
  assert.equal(got.moneyNeeded, 18000);
});

test('a sold call past its price names the shares held for it', () => {
  const got = stressOf([account([holding({ id: 's', form: 'share', qty: 60 }), option('c', 'call', 105, -1)])], 'USD', market, now, 0.1, null);
  assert.deepEqual([got.past[0].shares, got.past[0].held, got.moneyNeeded], [100, 60, 0]);
});

test('what can’t be moved or valued is listed, never guessed', () => {
  const noPrice = holding({ id: 'n', form: 'share', qty: 1, code: null, name: 'No price', stated: null });
  const noHistory = option('x', 'put', 90, -1, { code: 'NONE', name: 'Unpriced put' });
  const noRate = holding({ id: 'e', form: 'share', qty: 1, code: null, name: 'Euro', currency: 'EUR' });
  const got = stressOf([account([noPrice, noHistory, noRate])], 'USD', market, now, -0.1, null);
  assert.deepEqual(got.leftOut, ['No price', 'Euro']);
  assert.deepEqual(got.still, [{ name: 'Unpriced put', why: 'noEstimate' }]);
  assert.deepEqual(got.cannotTell, ['Unpriced put']);
});

test('typed amounts', () => {
  assert.equal(moveFrom(20, true), -0.2);
  assert.equal(moveFrom(10, false), 0.1);
  assert.equal(moveFrom(100, true), null);
  assert.equal(moveFrom(0, false), null);
});

test('a broker price below what using the option would bring is counted at that value, and said', () => {
  const call = option('c', 'call', 50, -1, { stated: { price: 10, on: '2026-12-29' } });
  const list = [account([call], 10_000)];
  // Overview counts 9,000. Using the call today costs 5,000, so What if starts from 5,000.
  const calm = stressOf(list, 'USD', market, now, 0, null);
  assert.deepEqual([calm.totalNow, calm.change, calm.totalAfter], [5000, 0, 5000]);
  assert.deepEqual(calm.outOfDate, ['Acme call']);
  const got = stressOf(list, 'USD', market, now, -0.1, null);
  assert.ok(Math.abs(got.change! - 1000) < 1, String(got.change));
  assert.equal(got.totalAfter, got.totalNow! + got.change!);
  assert.deepEqual(got.still, []);
  assert.equal(got.past[0].already, true);
  // The same starting total when another stock is picked to move
  assert.equal(stressOf(list, 'USD', market, now, -0.1, 'OTHER').totalNow, 5000);
});

test('a price a cent out of date still moves, without a note', () => {
  const at80: Market = { ...market, facts: new Map([['ACME', { ...facts, price: 80 } as StockFacts]]) };
  const put = option('p', 'put', 100, -1, { stated: { price: 19.99, on: '2026-12-29' } });
  const got = stressOf([account([put])], 'USD', at80, now, -0.1, null);
  assert.ok(got.change! < -750 && got.change! > -850, String(got.change));
  assert.deepEqual(got.outOfDate, []);
  assert.equal(stressOf([account([put])], 'USD', at80, now, 0, null).change, 0);
});

test('shares and the options on them use the price the total counts', () => {
  const quote = { price: 130, at: '2026-12-30T16:00:00Z', previousClose: null, listing: { currency: 'USD' } } as unknown as Quote;
  const newer: Market = { ...market, quotes: new Map([['ACME', quote]]) };
  const call = option('c', 'call', 100, -1, { stated: { price: 5, on: '2026-12-29' } });
  const list = [account([holding({ id: 's', form: 'share', qty: 100 }), call], 10_000)];
  const got = stressOf(list, 'USD', newer, now, -0.1, null);
  // 10,000 cash + 13,000 shares - 3,000 for the call
  assert.equal(got.totalNow, 20_000);
  assert.deepEqual(got.outOfDate, ['Acme call']);
  // 130 falls to 117: the shares lose 1,300, and the call still costs at least 1,700 of its 3,000
  const callChange = got.change! + 1300;
  assert.ok(callChange > 0 && callChange <= 1300, String(callChange));
  assert.equal(got.past[0].already, true);

  // The broker's own share price, when that is the one the total counts
  const stated = stressOf(list, 'USD', { ...market, facts: new Map([['ACME', { ...facts, price: 130 } as StockFacts]]) }, now, 0, null);
  assert.deepEqual([stated.outOfDate, stated.past.map((p) => p.already)], [[], []]);
});

test('an option left unmoved says when using it after the move would come to more', () => {
  const put = option('p', 'put', 90, 1);
  const noHistory: Market = { ...market, facts: new Map([['ACME', { ...facts, volatility1y: null } as StockFacts]]) };
  const got = stressOf([account([put])], 'USD', noHistory, now, -0.2, null);
  assert.deepEqual(got.still, [{ name: 'Acme put', why: 'noEstimate', short: { using: 1000, counted: 300, currency: 'USD', sold: false } }]);
});

test('a moved option is never worth less than using it then would bring', () => {
  for (const move of [-0.9, -0.5, -0.1, 0.1, 0.5, 3]) {
    for (const [kind, strike, qty] of [['put', 90, -1], ['call', 110, -1], ['put', 90, 1], ['call', 110, 1]] as const) {
      const got = stressOf([account([option('o', kind, strike, qty)])], 'USD', market, now, move, null);
      const after = (3 * 100 * qty) + got.change!;
      const using = Math.max(0, kind === 'put' ? strike - 100 * (1 + move) : 100 * (1 + move) - strike) * 100;
      assert.ok(after * Math.sign(qty) >= using - 1e-6, `${kind} ${qty} ${move}`);
    }
  }
});

test('from the New York close on the expiry day an option is expired, not assignable', () => {
  const ending = option('a', 'call', 90, -1, { option: { kind: 'call', strike: 90, expiry: '2026-12-30', multiplier: 100 }, stated: { price: 12, on: '2026-12-29' } });
  const later = option('b', 'call', 95, -1, { stated: { price: 12, on: '2026-12-29' } });
  const list = [account([holding({ id: 's', form: 'share', qty: 100 }), ending, later])];
  const open = stressOf(list, 'USD', market, new Date('2026-12-30T20:59:00Z'), 0.1, null);
  assert.deepEqual(open.past.map((p) => p.key), ['ibkr:a', 'ibkr:b']);
  const closed = stressOf(list, 'USD', market, new Date('2026-12-30T21:00:00Z'), 0.1, null);
  // The expired call no longer holds on to the shares either
  assert.deepEqual(closed.past.map((p) => [p.key, p.held]), [['ibkr:b', 100]]);
  assert.deepEqual(closed.still, [{ name: 'Acme call', why: 'expired' }]);
});

test('an option isn’t compared across a split its broker hasn’t counted yet', () => {
  const split = { ...market, facts: new Map([['ACME', { ...facts, price: 50, splits: [{ date: '2026-12-30', ratio: 4 }] } as unknown as StockFacts]]) };
  const put = option('p', 'put', 190, -1, { stated: { price: 5, on: '2026-12-29' } });
  const got = stressOf([account([put], 10_000)], 'USD', split, now, 0, null);
  assert.deepEqual([got.totalNow, got.past, got.outOfDate], [9500, [], []]);
  // With shares: the old number of them at the old price
  const shares = holding({ id: 's', form: 'share', qty: 100, stated: { price: 200, on: '2026-12-29' } });
  const quote = { price: 50, at: '2026-12-30T16:00:00Z', previousClose: null, listing: { code: 'ACME', currency: 'USD' } } as Quote;
  const both = stressOf([account([shares, put], 10_000)], 'USD', { ...split, quotes: new Map([['ACME', quote]]) }, now, 0, null);
  assert.deepEqual([both.totalNow, both.past], [29_500, []]);
});

test('on the morning of a split the starting total is the portfolio’s', () => {
  const old = { price: 50.5, previousClose: 200, at: '2026-12-31T16:00:00Z', listing: { currency: 'USD' }, splits: [{ date: '2026-12-31', ratio: 4 }], points: [{ date: '2026-12-30', close: 200 }], volatility1y: 0.3 } as unknown as StockFacts;
  const option = (id: string, kind: 'put' | 'call', strike: number): BookHolding => ({ id, broker: 'ibkr', code: 'ACME', isin: null, name: id, form: 'option', qty: -1, currency: 'USD', lots: [], moneyIn: null, option: { kind, strike, expiry: '2027-03-19', multiplier: 100 }, stated: { price: 3, on: '2026-12-30' } });
  const shares: BookHolding = { ...option('s', 'put', 1), form: 'share', qty: 100, option: null, stated: { price: 200, on: '2026-12-30' } };
  const accounts: BookAccount[] = [{ broker: 'ibkr', source: 'connected', asOf: '2026-12-30', cash: [], holdings: [shares, option('p', 'put', 190), option('c', 'call', 210)] }];
  const both = { ...market, quotes: new Map([['ACME', old]]), facts: new Map([['ACME', old]]) };
  const r = stressOf(accounts, 'USD', both, new Date('2026-12-31T16:00:00Z'), 0, null);
  assert.ok(Math.abs(r.totalNow! - 19_400) < 1, String(r.totalNow));
  assert.ok(r.past.every((p) => !p.already));
});
