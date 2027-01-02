import assert from 'node:assert/strict';
import test from 'node:test';
import type { StockFacts } from '../prices/types.ts';
import { estimate, payoff, pickStrike, roll, strikeFacts, strikes, supports, usable } from './calculations.ts';
import { expiries } from './dates.ts';

const now = new Date('2026-12-26T12:00:00Z');
const expiry = '2027-01-29';
const facts: StockFacts = {
  listing: { code: 'TEST', name: 'Test', exchange: 'NASDAQ', currency: 'USD', timezone: 'America/New_York', type: 'stock' },
  price: 100, at: now.toISOString(), previousClose: null, low52w: null, high52w: null, average50d: null,
  average200d: null, volatility30d: 0.9, volatility1y: 0.3, biggestDay: null, dividendLast: null,
  dividendYear: null, dividendNextGuess: null, splits: [], points: [],
};

test('suggestions favor the right side and stay positive', () => {
  const p = strikes('put', 345.67), c = strikes('call', 345.67);
  assert.equal(p.length, 9);
  assert.equal(c.length, 9);
  assert.equal(p.filter((k) => k > 345.67).length, 1);
  assert.equal(c.filter((k) => k < 345.67).length, 1);
  assert.ok(strikes('put', 1.2).every((k) => k > 0));
});

test('weekly and monthly expiries move for Friday holidays and stop at the New York close', () => {
  assert.deepEqual(expiries(now).slice(0, 3), ['2026-12-31', '2027-01-08', '2027-01-15']);
  assert.ok(expiries(new Date('2027-03-01')).includes('2027-03-25'));
  assert.ok(expiries(new Date('2027-06-01')).includes('2027-06-17'));
  assert.ok(expiries(new Date('2027-12-20')).includes('2027-12-31'));
  assert.equal(expiries(new Date('2027-01-08T20:59:59Z'))[0], '2027-01-08');
  assert.equal(expiries(new Date('2027-01-08T21:00:00Z'))[0], '2027-01-15');
  assert.equal(expiries(now, '2027-01-08')[0], '2027-01-15');
});

test('estimate uses zero interest and only the year of history', () => {
  const c = estimate(facts, 'call', 95, expiry, now)!;
  const p = estimate(facts, 'put', 95, expiry, now)!;
  assert.ok(Math.abs(c.price - p.price - 5) < 1e-6);
  assert.ok(Math.abs(c.chance + p.chance - 1) < 1e-6);
  assert.equal(estimate({ ...facts, volatility1y: null }, 'put', 95, expiry, now), null);
  assert.equal(estimate(facts, 'put', 95, '2026-12-25', now), null);
  assert.equal(supports({ ...facts.listing, currency: 'EUR' }), false);
  assert.equal(supports({ ...facts.listing, code: 'TEST.TO' }), false);
  assert.equal(supports({ ...facts.listing, type: 'etf' }), true);
});

test('comparison chooses the closest price within the same chance limit', () => {
  const p = pickStrike(facts, 'put', expiry, now)!;
  const c = pickStrike(facts, 'call', expiry, now)!;
  assert.ok(p.strike < 100 && p.chance <= 0.2);
  assert.ok(c.strike > 100 && c.chance <= 0.2);
  assert.ok(pickStrike(facts, 'put', expiry, now, 0.4)!.strike > p.strike);
  assert.equal(pickStrike({ ...facts, volatility1y: null }, 'put', expiry, now), null);
});

test('strikes and payoff convert per-share amounts, including for several contracts', () => {
  const p = strikeFacts('put', 100, 95, 2);
  assert.deepEqual([p.income, p.cash, p.breakEven, p.incomeShare, p.cushion], [200, 9500, 93, 2 / 95, 0.07]);
  const covered = payoff('call', 110, 2, 2, 100);
  assert.deepEqual([covered.best, covered.signedWorst, covered.even, covered.at(150)], [2400, -19600, 98, 2400]);
  assert.equal(covered.at(covered.even!), 0);
  assert.equal(payoff('call', 105, 2, 1, 110).best, -300);
  assert.equal(payoff('call', 105, 2, 1, 110).even, null);
  const put = payoff('put', 100, 2, 1, null);
  assert.deepEqual([put.at(120), put.at(90), put.at(put.even!)], [200, -800, 0]);
  const call = payoff('call', 100, 2, 1, null);
  assert.deepEqual([call.at(call.even!), call.signedWorst], [0, null]);
});

test('roll counts the original sale only in break-even and preserves unknown amounts', () => {
  assert.deepEqual(roll('put', 2, 95, 5, 6, 2), {
    buyBack: 1000, newIncome: 1200, each: 100, total: 200, effective: 92,
  });
  assert.equal(roll('call', 2, 105, 5, 6, 2).effective, 108);
  assert.equal(roll('put', 2, 95, null, 6, 2).total, null);
  assert.equal(roll('put', 2, 95, 5, 6, null).effective, null);
  assert.equal(roll('put', 2, 95, 0, 0, 0).total, 0);
});

test('an estimate under one cent is said, and nothing is built on the floor', () => {
  // A $50 put on a $100 stock with eight days left
  const soon = '2027-01-08';
  const at = new Date('2026-12-31T21:00:00Z');
  const value = estimate(facts, 'put', 50, soon, at)!;
  assert.equal(value.price, 0.01);
  assert.equal(value.belowFloor, true);
  assert.equal(usable(value), null);
  assert.equal(usable(null), null);
  const real = estimate(facts, 'put', 95, expiry, now)!;
  assert.equal(real.belowFloor, false);
  assert.equal(usable(real), real.price);
});
