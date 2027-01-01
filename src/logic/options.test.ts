import assert from 'node:assert/strict';
import { test } from 'node:test';
import { estimateOption, expiryMoment, newYorkDay, yearsLeft } from './options.ts';

const now = new Date('2026-01-02T21:00:00Z');
const base = { strike: 100, expiry: '2027-01-02', spot: 100, volatility: 0.2, now } as const;

test('expiry is 16:00 in New York, summer and winter', () => {
  assert.equal(expiryMoment('2026-06-19').toISOString(), '2026-06-19T20:00:00.000Z');
  assert.equal(expiryMoment('2026-12-18').toISOString(), '2026-12-18T21:00:00.000Z');
  // The days the clocks change
  assert.equal(expiryMoment('2026-03-06').toISOString(), '2026-03-06T21:00:00.000Z');
  assert.equal(expiryMoment('2026-03-09').toISOString(), '2026-03-09T20:00:00.000Z');
  assert.equal(expiryMoment('2026-11-02').toISOString(), '2026-11-02T21:00:00.000Z');
});

test('the day in New York', () => {
  assert.equal(newYorkDay('2026-03-10T03:59:00Z'), '2026-03-09');
  assert.equal(newYorkDay('2026-03-10T04:00:00Z'), '2026-03-10');
});

test('at the money over one year with no interest', () => {
  const put = estimateOption({ ...base, right: 'put' })!;
  const call = estimateOption({ ...base, right: 'call' })!;
  // N(0.1) - N(-0.1) = 0.0797, times 100
  assert.ok(Math.abs(put.price - 7.97) < 0.01, String(put.price));
  assert.ok(Math.abs(call.price - put.price) < 1e-9);
  assert.ok(Math.abs(call.delta - put.delta - 1) < 1e-9);
  assert.ok(Math.abs(call.chance + put.chance - 1) < 1e-9);
});

test('put and call keep parity away from the money', () => {
  const put = estimateOption({ ...base, right: 'put', strike: 80 })!;
  const call = estimateOption({ ...base, right: 'call', strike: 80 })!;
  assert.ok(Math.abs(call.price - put.price - 20) < 1e-5);
});

test('never free before expiry, only what it is past the strike from then on', () => {
  assert.equal(estimateOption({ ...base, right: 'put', strike: 1 })!.price, 0.01);
  const after = new Date('2027-01-02T21:00:00Z');
  assert.equal(yearsLeft(base.expiry, after), 0);
  assert.equal(estimateOption({ ...base, right: 'put', now: after })!.price, 0);
  assert.equal(estimateOption({ ...base, right: 'call', spot: 110, now: after })!.price, 10);
  assert.ok(estimateOption({ ...base, right: 'call', now: new Date(after.getTime() - 60_000) })!.price > 0.01);
});

test('nothing without a price or enough history', () => {
  assert.equal(estimateOption({ ...base, right: 'put', spot: null }), null);
  assert.equal(estimateOption({ ...base, right: 'put', volatility: null }), null);
  assert.equal(estimateOption({ ...base, right: 'put', volatility: 0 }), null);
  assert.equal(estimateOption({ ...base, right: 'put', strike: 0 }), null);
  assert.equal(estimateOption({ ...base, right: 'put', expiry: 'nonsense' }), null);
});
