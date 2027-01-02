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

/** With a small Irish gain too, so that the Irish fund's loss has something to lower */
const both = (gain: number, holdings?: Parameters<typeof data>[1]) => {
  const made = data(gain, holdings);
  made.trades.push(sale({ holding: 'ibkr:i', realized: 100, country: 'IE' }));
  return made;
};

test('just enough units to bring the gain to nothing, only against the same country', () => {
  const found = closeLoss(both(1349), market, now)!;
  assert.deepEqual(found.positions.map((p) => [p.name, p.country, p.loss]), [['V', 'IE', 20000], ['M', 'US', 8000], ['P', 'US', 400]]);
  assert.deepEqual(found.toZero, { 'ibkr:ibkr:vwce': 1, 'ibkr:ibkr:msft': 68 });
  assert.deepEqual(closeLoss(both(99999), market, now)!.toZero, { 'ibkr:ibkr:vwce': 1, 'ibkr:ibkr:msft': 100, 'ibkr:ibkr:put': 2 });
});

test('tax and CASS before and after, and what is more than needed', () => {
  const found = closeLoss(both(6500), market, now, { 'ibkr:ibkr:msft': 50, 'ibkr:ibkr:vwce': 10, 'ibkr:ibkr:put': 9 })!;
  // Gains of 26,000 and 400 lei; US losses picked 4,000 + 400, and far more than enough in Ireland
  assert.deepEqual([found.before.taxDue, found.before.cass, found.after.taxDue, found.after.cass], [4224, 2430, 3456, 0]);
  assert.deepEqual([found.saved, found.delay, found.unusedLoss], [{ tax: 768, cass: 2430 }, 768, 19600]);
  assert.equal(found.picks['ibkr:ibkr:put'], 2);
});

test('nothing is suggested after the last day that counts: shares earlier than funds', () => {
  const on = (day: string) => closeLoss({ ...both(1000), today: day }, market, new Date(`${day}T15:00:00Z`))!;
  assert.deepEqual(on('2026-12-30').positions.map((p) => p.name), ['V', 'M', 'P']);
  const last = on('2026-12-31');
  assert.deepEqual(last.positions.map((p) => p.name), ['P']); // an option counts on the day
  assert.deepEqual(last.excluded.map((e) => [e.name, e.reason]), [['M', 'tooLate'], ['V', 'tooLate']]);
});

test('nothing is suggested from unknown figures', () => {
  const noPrice = holding({ id: 'ibkr:n', name: 'N', stated: null });
  const noCost = holding({ id: 'ibkr:c', name: 'C', lots: [] });
  const found = closeLoss(data(1000, [noPrice, noCost]), market, now)!;
  assert.deepEqual(found.excluded.map((e) => e.reason), ['unknownPrice', 'unknownCost']);

  const unsure = both(1000);
  unsure.trades.push(sale({ holding: 'ibkr:y', realized: null }));
  const blocked = closeLoss(unsure, market, now)!;
  assert.deepEqual([blocked.positions.map((p) => p.country), blocked.toZero], [['IE'], { 'ibkr:ibkr:vwce': 1 }]);

  const typedOnly = { ...data(1000), accounts: [account({ source: 'typed' as const, holdings: [msft] })] };
  assert.deepEqual(closeLoss(typedOnly, market, now)!.excluded.map((e) => e.reason), ['unknownFigures']);
});

test('XTB and crypto are not offered', () => {
  const coin = holding({ id: 'etoro:1', broker: 'etoro', name: 'Coin', form: 'crypto', stated: { price: 1, on: '2026-12-14' } });
  const found = closeLoss({ ...data(1000, []), accounts: [account(), account({ broker: 'etoro', holdings: [coin] }), account({ broker: 'xtb', holdings: [holding({ id: 'xtb:1', broker: 'xtb' })] })] }, market, now)!;
  assert.deepEqual([found.positions, found.excluded.map((e) => e.reason)], [[], ['crypto']]);
});

test('the cost is the one the tax year uses: a loss only the broker shows is no loss', () => {
  const acme = holding({ id: 'ibkr:a', name: 'A', qty: 10, lots: [{ boughtOn: '2026-01-06', qty: 10, price: 200 }], stated: { price: 160, on: '2026-12-14' } });
  const trades = [
    sale({ holding: 'ibkr:a', at: '2026-01-05', qty: 10, price: 100, realized: 0 }),
    sale({ holding: 'ibkr:a', at: '2026-01-06', qty: 10, price: 200, realized: 0 }),
    sale({ holding: 'ibkr:a', at: '2026-02-05', qty: -10, price: 150, realized: 500 }),
    sale({ holding: 'ibkr:x', realized: 1000 }),
  ];
  const found = closeLoss({ ...data(0, [acme]), trades }, market, now, { 'ibkr:ibkr:a': 10 })!;
  assert.deepEqual([found.positions, found.toZero, found.picks], [[], {}, {}]);
  assert.deepEqual(found.excluded.map((e) => e.reason), ['notALoss']);
});

test('the average price paid is used for a loss when the history is whole', () => {
  const acme = holding({ id: 'ibkr:a', name: 'A', qty: 10, lots: [{ boughtOn: '2026-01-06', qty: 10, price: 100 }], stated: { price: 140, on: '2026-12-14' } });
  const trades = [
    sale({ holding: 'ibkr:a', at: '2026-01-05', qty: 10, price: 200, realized: 0 }),
    sale({ holding: 'ibkr:a', at: '2026-01-06', qty: 10, price: 100, realized: 0 }),
    sale({ holding: 'ibkr:a', at: '2026-02-05', qty: -10, price: 150, realized: -500 }),
    sale({ holding: 'ibkr:x', realized: 1000 }),
  ];
  const found = closeLoss({ ...data(0, [acme]), trades }, market, now)!;
  // The broker shows a gain of 400 dollars; on the average of 150 it is a loss of 100, at 4 lei
  assert.deepEqual(found.positions.map((p) => [p.loss, p.basis]), [[400, 'average']]);
});

test('without the whole history, the broker’s oldest purchases first, never into a higher bill', () => {
  const lots = [{ boughtOn: '2025-01-05', qty: 4, price: 200 }, { boughtOn: '2026-01-05', qty: 6, price: 20 }];
  const mixed = holding({ id: 'ibkr:m', name: 'M', qty: 10, lots, stated: { price: 100, on: '2026-12-14' } });
  const found = closeLoss(data(6500, [mixed]), market, now)!;
  // Selling all of it would be a gain; the first 4 units alone are a loss of 400 dollars
  assert.deepEqual(found.positions.map((p) => [p.units, p.loss, p.basis]), [[4, 1600, 'broker']]);
  assert.deepEqual(found.toZero, { 'ibkr:ibkr:m': 4 });
  const all = closeLoss(data(6500, [mixed]), market, now, { 'ibkr:ibkr:m': 10 })!;
  assert.ok(all.after.taxDue > all.before.taxDue);
});

test('a loss that lowers neither the tax nor CASS isn’t offered', () => {
  const found = closeLoss(data(1000), market, now)!;
  // No Irish gain for the Irish fund to lower
  assert.deepEqual(found.positions.map((p) => p.name), ['M', 'P']);
  assert.deepEqual(found.excluded.map((e) => [e.name, e.reason]), [['V', 'savesNothing']]);
});

test('a fund isn’t offered after the last day that surely counts', () => {
  const fund = { ...vwce, id: 'ibkr:f', isin: 'US0000000009' };
  const on = (day: string) => closeLoss({ ...data(1000, [fund]), today: day }, market, new Date(`${day}T15:00:00Z`))!;
  assert.deepEqual(on('2026-12-30').positions.map((p) => p.lastDay), ['2026-12-30']);
  assert.deepEqual(on('2026-12-31').excluded.map((e) => e.reason), ['tooLate']);
});

test('a position is offered only for an amount the page takes', () => {
  const held = (lots: { boughtOn: string; qty: number; price: number }[]) =>
    data(25, [holding({ id: 'ibkr:f', name: 'F', qty: lots.reduce((s, l) => s + l.qty, 0), lots, stated: { price: 100, on: '2026-12-14' } })]);
  // The loss is in the first quarter alone, which can't be closed by itself
  const quarter = closeLoss(held([{ boughtOn: '2024-01-05', qty: 0.25, price: 200 }, { boughtOn: '2025-01-06', qty: 1.75, price: 10 }]), market, now)!;
  assert.deepEqual(quarter.positions, []);
  // One and a quarter at a loss: one whole unit is the most that helps
  const part = closeLoss(held([{ boughtOn: '2024-01-05', qty: 1.25, price: 200 }, { boughtOn: '2025-01-06', qty: 2, price: 10 }]), market, now)!;
  assert.deepEqual([part.positions.map((p) => [p.units, p.loss]), part.toZero], [[[1, 400]], { 'ibkr:ibkr:f': 1 }]);
});
