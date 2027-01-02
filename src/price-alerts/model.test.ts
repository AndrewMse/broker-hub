import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BookAccount, BookHolding } from '../book/types.ts';
import type { StockFacts } from '../prices/types.ts';
import { alert, facts } from './fixtures.ts';
import { covered, decide, editedAlert, isAlerts, strikeAlert, strikesFrom, type PriceAlert } from './model.ts';

const now = Date.parse('2026-12-31T21:00:00Z');
const is = (a: PriceAlert, f: StockFacts) => decide(a, f, now)?.status.is ?? null;

test('reached at the price or past it, each way', () => {
  assert.deepEqual([is(alert(), facts(199.99)), is(alert(), facts(200)), is(alert({ direction: 'below' }), facts(200)), is(alert({ direction: 'below' }), facts(200.01))],
    [null, 'reached', 'reached', null]);
  assert.deepEqual(decide(alert(), facts(210), now)!.status, { is: 'reached', price: 210, priceAt: '2026-12-31T20:00:00.000Z' });
  assert.equal(is(alert({ status: { is: 'reached', price: 201, priceAt: 'x' } }), facts(500)), null);
});

test('an old price, another currency or no real number never fires', () => {
  assert.equal(is(alert({ basis: '2026-12-20' }), facts(300, { day: '2026-12-24' })), null);
  // A long weekend's close is still the current price
  assert.equal(is(alert({ basis: '2026-12-20' }), facts(300, { day: '2026-12-28' })), 'reached');
  assert.equal(is(alert({ currency: 'EUR' }), facts(300)), null);
  assert.equal(is(alert({ direction: 'below' }), facts(0)), null);
});

test('a split after the line was set cancels it instead of comparing', () => {
  const split = facts(50, { splits: [{ date: '2026-12-31', ratio: 4 }] });
  assert.deepEqual(decide(alert({ direction: 'below' }), split, now)!.status, { is: 'split', on: '2026-12-31' });
  // A line set from a price of the split day itself is already in new shares
  assert.equal(is(alert({ basis: '2026-12-31', price: 40 }), split), 'reached');
});

test('an expired option’s alert stops, and one unchecked for most of a year asks to be set again', () => {
  assert.equal(is(alert({ until: '2026-12-30' }), facts(300)), 'expired');
  assert.equal(is(alert({ until: '2026-12-31' }), facts(300)), 'reached');
  assert.equal(is(alert({ basis: '2025-12-31' }), facts(300)), 'tooOld');
  // Checked all along, so the date it was last known good moves with it
  const moved = decide(alert({ basis: '2026-03-01' }), facts(100), now)!;
  assert.deepEqual([moved.status.is, moved.basis], ['on', '2026-12-01']);
});

test('strikes of sold options: puts below, calls above, once each, with the date of the data', () => {
  const option = (id: string, kind: 'put' | 'call', strike: number, expiry: string, qty = -1): BookHolding => ({
    id, broker: 'ibkr', code: 'AAPL', isin: null, name: 'Apple option', form: 'option', qty, currency: 'USD', lots: [], moneyIn: null,
    option: { kind, strike, expiry, multiplier: 100 }, stated: null,
  });
  const account: BookAccount = { broker: 'ibkr', source: 'connected', asOf: '2026-12-30T22:00:00Z', cash: [], holdings: [
    option('1', 'put', 230, '2027-01-15'), option('2', 'put', 230, '2027-03-19'), option('3~2026-12-31', 'call', 300, '2027-01-15'),
    option('4', 'put', 100, '2026-12-01'), option('5', 'call', 400, '2027-01-15', 2),
  ] };
  assert.deepEqual(strikesFrom([account], '2026-12-31').map((s) => [s.direction, s.price, s.until, s.dataDay]),
    [['below', 230, '2027-03-19', '2026-12-30'], ['above', 300, '2027-01-15', '2026-12-31']]);
});

test('alerts in a copy are checked field by field', () => {
  assert.equal(isAlerts([alert(), alert({ id: 'b', status: { is: 'split', on: '2026-12-31' } })]), true);
  for (const bad of [{ ...alert(), price: -1 }, { ...alert(), extra: 1 }, { ...alert(), code: 'A B' }, { ...alert(), status: { is: 'reached' } },
    { ...alert(), basis: 'today' }, { ...alert(), currency: 'usd' }]) assert.equal(isAlerts([bad]), false);
  assert.equal(isAlerts([alert(), alert()]), false);
});

test('a strike becomes an alert only with a price in the same money and no split since the holdings', () => {
  const strike = { code: 'AAPL', direction: 'below' as const, price: 230, currency: 'USD', until: '2027-01-15', dataDay: '2026-12-30' };
  assert.deepEqual(strikeAlert(strike, facts(250), 'id', now), {
    id: 'id', code: 'AAPL', name: 'Apple', currency: 'USD', direction: 'below', price: 230, basis: '2026-12-31', until: '2027-01-15', status: { is: 'on' },
  });
  assert.equal(strikeAlert({ ...strike, currency: 'EUR' }, facts(250), 'id', now), 'noPrice');
  assert.equal(strikeAlert(strike, facts(60, { splits: [{ date: '2026-12-31', ratio: 4 }] }), 'id', now), 'split');
});

test('a strike rolled to a later date is offered again, unless a waiting alert already lasts that long', () => {
  const strike = { code: 'AAPL', direction: 'above' as const, price: 200, until: '2027-03-05' };
  const old = alert({ until: '2027-02-05' });
  const reached = { is: 'reached' as const, price: 201, priceAt: '2026-12-31T20:00:00.000Z' };
  assert.equal(covered([], strike), false);
  assert.equal(covered([old], strike), false);
  assert.equal(covered([alert({ until: '2027-03-05' })], strike), true);
  assert.equal(covered([alert()], strike), true);
  for (const status of [reached, { is: 'expired' as const }, { is: 'split' as const, on: '2026-12-31' }, { is: 'tooOld' as const }]) {
    assert.equal(covered([{ ...old, status }], strike), false);
  }
  // Already told about this very option
  assert.equal(covered([alert({ until: '2027-03-05', status: reached })], strike), true);
});

test('saving the editor keeps the date of an unchanged line, and a new line needs a current price', () => {
  const before = alert({ price: 150, basis: '2026-06-01', until: '2027-01-15' });
  const line = { id: 'a', code: 'AAPL', direction: 'above' as const, price: 150 };
  const split = facts(52, { splits: [{ date: '2026-12-31', ratio: 4 }] });
  assert.equal(editedAlert(before, line, split, now), 'unchanged');
  const reached = { ...before, status: { is: 'reached' as const, price: 151, priceAt: '2026-12-31T20:00:00.000Z' } };
  assert.equal(editedAlert(reached, line, split, now), 'reached');
  const stale = facts(52, { day: '2026-12-01' });
  assert.equal(editedAlert(before, line, stale, now), 'unchanged');
  assert.equal(editedAlert(before, { ...line, price: 40 }, stale, now), 'oldPrice');
  assert.equal(editedAlert(before, { ...line, direction: 'below' }, stale, now), 'oldPrice');
  assert.deepEqual(editedAlert(before, { ...line, price: 40 }, split, now), {
    ...line, price: 40, name: 'Apple', currency: 'USD', basis: '2026-12-31', until: null, status: { is: 'on' },
  });
  // A stopped line's number means something else now, so typing it again sets it afresh
  const stopped = { ...before, status: { is: 'split' as const, on: '2026-12-31' } };
  assert.equal((editedAlert(stopped, line, split, now) as PriceAlert).basis, '2026-12-31');
  assert.equal((editedAlert(undefined, line, stale, now) as PriceAlert).basis, '2026-12-01');
});

test('a copy with a date or time that doesn’t exist is refused', () => {
  const reached = (priceAt: string) => alert({ status: { is: 'reached', price: 201, priceAt } });
  for (const bad of [alert({ basis: '2026-99-99' }), alert({ until: '2026-02-31' }), alert({ status: { is: 'split', on: '2027-02-29' } }),
    reached('abc'), reached('2026-12-31'), reached('2026-02-31T20:00:00.000Z'), reached('2026-12-31T25:00:00.000Z')]) {
    assert.equal(isAlerts([bad]), false, JSON.stringify(bad));
  }
  assert.equal(isAlerts([reached(new Date(now).toISOString())]), true);
  assert.equal(isAlerts([alert({ basis: '2028-02-29', until: '2028-02-29' })]), true);
});

test('a strike needs a current price, and a copy can’t hold two waiting alerts for one line', () => {
  const strike = { code: 'AAPL', direction: 'below' as const, price: 200, currency: 'USD', until: '2027-01-15', dataDay: '2026-12-30' };
  assert.equal(strikeAlert(strike, facts(250, { day: '2026-12-10' }), 'id', now), 'noPrice');
  assert.equal(strikeAlert(strike, facts(0), 'id', now), 'noPrice');
  assert.equal(isAlerts([alert(), alert({ id: 'b' })]), false);
  assert.equal(isAlerts([alert(), alert({ id: 'b', status: { is: 'expired' } }), alert({ id: 'c', direction: 'below' })]), true);
});
