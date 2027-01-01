import assert from 'node:assert/strict';
import test from 'node:test';
import type { Market } from '../book/market.ts';
import { closeLoss } from './close-loss.ts';
import { account, holding, sale, yearData } from './fixtures.ts';

const market: Market = { quotes: new Map(), rates: new Map(), facts: new Map(), unreached: false };
const now = new Date('2026-12-15T12:00:00Z');
const lot = (qty: number, price: number) => [{ boughtOn: '2026-01-05', qty, price }];
const msft = holding({ id: 'ibkr:msft', name: 'M', qty: 100, lots: lot(100, 420), stated: { price: 400, on: '2026-12-14' } });
const vwce = holding({ id: 'ibkr:vwce', name: 'V', isin: 'IE0000000001', form: 'etf', qty: 10, lots: lot(10, 1000), stated: { price: 500, on: '2026-12-14' } });
const put = holding({ id: 'ibkr:put', name: 'P', code: 'AAA', isin: null, form: 'option', qty: -2, lots: lot(-2, 1), option: { kind: 'put', strike: 10, expiry: '2027-01-15', multiplier: 100 }, stated: { price: 1.5, on: '2026-12-14' } });
const data = (gain: number, holdings = [msft, vwce, put]) =>
  yearData({ accounts: [account({ holdings, asOf: '2026-12-14' })], trades: [sale({ holding: 'ibkr:x', realized: gain })], rate: () => 4, today: '2026-12-15' });

test('just enough units to bring the gain to nothing, only against the same country', () => {
  const found = closeLoss(data(1349), market, now)!;
  assert.deepEqual(found.positions.map((p) => [p.name, p.country, p.loss]), [['V', 'IE', 20000], ['M', 'US', 8000], ['P', 'US', 400]]);
  assert.deepEqual(found.toZero, { 'ibkr:ibkr:msft': 68 });
  assert.deepEqual(closeLoss(data(99999), market, now)!.toZero, { 'ibkr:ibkr:msft': 100, 'ibkr:ibkr:put': 2 });
});

test('tax and CASS before and after, and what is more than needed', () => {
  const found = closeLoss(data(6500), market, now, { 'ibkr:ibkr:msft': 50, 'ibkr:ibkr:vwce': 10, 'ibkr:ibkr:put': 9 })!;
  // Gain 26,000 lei; US losses picked 4,000 + 400. The Irish loss changes nothing.
  assert.deepEqual([found.before.taxDue, found.before.cass, found.after.taxDue, found.after.cass], [4160, 2430, 3456, 0]);
  assert.deepEqual([found.saved, found.delay, found.unusedLoss], [{ tax: 704, cass: 2430 }, 704, 20000]);
  assert.equal(found.picks['ibkr:ibkr:put'], 2);
});

test('nothing is suggested after the last day that counts: shares earlier than funds', () => {
  const on = (day: string) => closeLoss({ ...data(1000), today: day }, market, new Date(`${day}T15:00:00Z`))!;
  assert.deepEqual(on('2026-12-30').positions.map((p) => p.name), ['V', 'M', 'P']);
  const last = on('2026-12-31');
  assert.deepEqual(last.positions.map((p) => p.name), ['V', 'P']); // fund and option count on the day
  assert.deepEqual(last.excluded.map((e) => [e.name, e.reason]), [['M', 'tooLate']]);
});

test('nothing is suggested from unknown figures', () => {
  const noPrice = holding({ id: 'ibkr:n', name: 'N', stated: null });
  const noCost = holding({ id: 'ibkr:c', name: 'C', lots: [] });
  const found = closeLoss(data(1000, [noPrice, noCost]), market, now)!;
  assert.deepEqual(found.excluded.map((e) => e.reason), ['unknownPrice', 'unknownCost']);

  const unsure = data(1000);
  unsure.trades.push(sale({ holding: 'ibkr:y', realized: null }));
  const blocked = closeLoss(unsure, market, now)!;
  assert.deepEqual([blocked.positions.map((p) => p.country), blocked.toZero], [['IE'], {}]);

  const typedOnly = { ...data(1000), accounts: [account({ source: 'typed' as const, holdings: [msft] })] };
  assert.deepEqual(closeLoss(typedOnly, market, now)!.excluded.map((e) => e.reason), ['unknownFigures']);
});

test('XTB and crypto are not offered', () => {
  const coin = holding({ id: 'etoro:1', broker: 'etoro', name: 'Coin', form: 'crypto', stated: { price: 1, on: '2026-12-14' } });
  const found = closeLoss({ ...data(1000, []), accounts: [account(), account({ broker: 'etoro', holdings: [coin] }), account({ broker: 'xtb', holdings: [holding({ id: 'xtb:1', broker: 'xtb' })] })] }, market, now)!;
  assert.deepEqual([found.positions, found.excluded.map((e) => e.reason)], [[], ['crypto']]);
});
