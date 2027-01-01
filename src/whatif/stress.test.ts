import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Market } from '../book/market.ts';
import type { BookAccount, BookHolding } from '../book/types.ts';
import { estimateOption } from '../logic/options.ts';
import type { StockFacts } from '../prices/types.ts';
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
