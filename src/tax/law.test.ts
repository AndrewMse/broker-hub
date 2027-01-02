import assert from 'node:assert/strict';
import test from 'node:test';
import { cassHeadline, closeTax, type KnownYear } from '../components/tax/presentation.ts';
import { closeLoss } from './close-loss.ts';
import { account, dividend, holding, sale, yearData } from './fixtures.ts';
import { lossYears, rulesFor } from './rules.ts';
import { computeYear, type YearData } from './year.ts';

const run = (more: Partial<YearData> = {}) => computeYear(yearData(more))!;
const typed = (more: Partial<YearData['inputs']>) => ({ ...yearData().inputs, ...more });
const shown = (f: ReturnType<typeof run>) => cassHeadline(f as unknown as KnownYear);
const loss = (year: number, amount = 1000, leftAtStartOf: number | null = null, country = 'US') => ({ year, amount, leftAtStartOf, country });
const gain = (year: number, realized: number) => sale({ at: `${year}-03-02T10:00:00`, form: 'option', holding: `ibkr:${year}`, realized });
const since = (from: string, to = '2026-12-30') => [account({ asOf: to, covered: [{ from, to }] })];

test('CASS counts dividends after the tax withheld', () => {
  const f = run({ trades: [gain(2026, 23500)], dividends: [dividend({ gross: 850, withheld: 85 })] });
  assert.deepEqual([f.cass.parts.dividends, f.cass.income, f.cass.contribution, f.cass.toNext], [765, 24265, 0, 35]);
  assert.equal(shown(f).value, '0 lei');
  // What eToro's totals say was withheld counts the same way, and the dividend tax stays on the full amount
  const e = run({ trades: [gain(2026, 23500)], inputs: typed({ dividends: [{ year: 2026, country: 'US', currency: 'USD', gross: 850, withheld: 85 }] }) });
  assert.deepEqual([e.cass.income, e.totals.dividendsGross, e.totals.dividendTaxDue], [24265, 850, 51]);
});

test('CASS isn’t known when two listings disagree on the tax withheld', () => {
  const one = dividend({ gross: 850, withheld: 85, name: 'Invented' });
  const two = { ...one, id: 'csv', holding: 'ibkr:csv-AAA', withheld: 0 };
  assert.equal(run({ trades: [gain(2026, 23500)], dividends: [one, two] }).cass.certainty, 'unknown');
});

test('a loss from before 2024 lasts seven years, a later one five', () => {
  const rules = rulesFor(2027)!;
  assert.deepEqual([2021, 2023, 2024, 2025].map((y) => lossYears(rules, y)), [7, 7, 5, 5]);
  const f = run({ year: 2027, today: '2027-12-31', accounts: since('2026-12-01', '2027-12-31'), trades: [gain(2027, 1000)], inputs: typed({ losses: [loss(2021, 1000, 2027)] }) });
  assert.deepEqual([f.carried[0].usedNow, f.carried[0].left, f.carried[0].lastYear, f.totals.taxDue], [700, 300, 2028, 48]);
  // The last year it can be used, and the year after
  const in2026 = (year: number) => run({ trades: [gain(2026, 1000)], inputs: typed({ losses: [loss(year, 1000, 2026)] }) }).carried.map((l) => l.lastYear);
  assert.deepEqual([in2026(2019), in2026(2018)], [[2026], []]);
  // Together with later losses, still 70% of the gain
  const both = run({ trades: [gain(2026, 1000)], inputs: typed({ losses: [loss(2020, 500, 2026), loss(2025, 500, 2026)] }) });
  assert.deepEqual(both.carried.map((l) => [l.usedNow, l.left, l.lastYear]), [[500, 0, 2027], [200, 300, 2030]]);
});

test('a loss typed as left later isn’t hidden by an older one that couldn’t be checked', () => {
  const f = run({ accounts: since('2021-12-01'), trades: [gain(2024, 5000), gain(2026, 1000)], inputs: typed({ losses: [loss(2022), loss(2023, 400, 2026)] }) });
  assert.deepEqual(f.carried.map((l) => [l.lossYear, l.unknown, l.usedNow]), [[2022, true, 0], [2023, undefined, 400]]);
  // What the older one has left would go first, so what remains of this one isn't certain
  assert.deepEqual([f.totals.taxDue, f.countries[0].carryUnknown, f.carried[1].leftUnsure], [96, true, true]);
  // The older one is the certain one here
  const g = run({ accounts: since('2024-12-01'), trades: [{ ...gain(2025, 5000), realized: null }, gain(2026, 1000)], inputs: typed({ losses: [loss(2023, 300, 2026), loss(2024)] }) });
  assert.deepEqual(g.carried.map((l) => [l.lossYear, l.unknown, l.usedNow, l.leftUnsure]), [[2023, undefined, 300, undefined], [2024, true, 0, undefined]]);
});

test('losses that share a doubt are all unknown', () => {
  const at = (earlier: number, more: Partial<YearData> = {}) =>
    run({ accounts: since('2023-12-01'), trades: [gain(2024, 5000), gain(2025, earlier), gain(2026, 1000)], inputs: typed({ losses: [loss(2022), loss(2023, 400, 2025)] }), ...more }).carried.map((l) => !!l.unknown);
  // 2025 had room for 700 lei: the older loss may have taken it all
  assert.deepEqual(at(1000), [true, true]);
  // Room for both, or for neither
  assert.deepEqual([at(5000), at(-100)], [[true, false], [true, false]]);
  assert.deepEqual(at(0, { inputs: typed({ losses: [loss(2022), loss(2023, 400)] }) }), [true, true]);
});

test('the distance to the next CASS step isn’t firm while a gain isn’t', () => {
  const bought = holding({ id: 'etoro:4', broker: 'etoro', lots: [{ qty: 10, price: 110, boughtOn: '2026-01-12' }] });
  const trades = [sale({ broker: 'etoro', holding: 'etoro:4', qty: -10, price: 170, realized: 200 })];
  const inputs = typed({ dividends: [{ year: 2026, country: 'US', currency: 'USD', gross: 0, withheld: 0 }] });
  const f = run({ accounts: [account({ broker: 'etoro', holdings: [bought] })], trades, inputs });
  assert.deepEqual([f.cass.certainty, f.cass.unsure], ['estimate', true]);
  assert.equal(shown(f).value, '0 lei');
  assert.match(shown(f).income, /^Income counted from what’s known: 200 lei/);
  assert.match(shown(f).next, /^24,100 lei more income from what’s known reaches/);
  const firm = run({ trades: [gain(2026, 200)] });
  assert.equal(firm.cass.unsure, undefined);
  assert.match(shown(firm).next, /^24,100 lei more income reaches/);
});

test('Close a loss says "At least" while eToro dividends are unanswered', () => {
  const held = holding({ id: 'etoro:9', broker: 'etoro', form: 'cfd', qty: 5, lots: [{ qty: 5, price: 200, boughtOn: '2026-03-12' }], stated: { price: 100, on: '2026-12-30' } });
  const market = { quotes: new Map(), rates: new Map(), facts: new Map(), unreached: false } as Parameters<typeof closeLoss>[1];
  const of = (more: Partial<YearData['inputs']>) => {
    const data = yearData({ accounts: [account({ broker: 'etoro', holdings: [held] })], trades: [sale({ broker: 'etoro', holding: 'etoro:1', form: 'cfd', realized: 1000 })], inputs: typed(more) });
    const { before, after, saved } = closeLoss(data, market, new Date('2026-12-15T14:00:00Z'), { 'etoro:etoro:9': 5 })!;
    return [closeTax(before), closeTax(after), saved.tax];
  };
  const none = [{ year: 2026, country: 'US', currency: 'USD', gross: 0, withheld: 0 }];
  assert.deepEqual(of({}), ['At least 160 lei', 'At least 80 lei', 80]);
  assert.deepEqual(of({ dividends: none }), ['160 lei', '80 lei', 80]);
  // Other income touches CASS alone
  assert.deepEqual(of({ dividends: none, otherIncome: [] }), ['160 lei', '80 lei', 80]);
});

test('an open eToro CFD on gold or a currency is known by its number, and can be closed for its loss', () => {
  const gold = holding({ id: 'etoro:3:cfd', broker: 'etoro', form: 'other', isin: null, qty: 1, lots: [{ qty: 1, price: 2000, boughtOn: '2026-03-05' }], stated: { price: 1900, on: '2026-12-14' } });
  const market = { quotes: new Map(), rates: new Map(), facts: new Map(), unreached: false } as Parameters<typeof closeLoss>[1];
  const of = (id: string) => {
    const data = yearData({
      accounts: [account({ broker: 'etoro', holdings: [{ ...gold, id }] })],
      trades: [sale({ broker: 'etoro', holding: 'etoro:1:cfd', form: 'cfd', realized: 1000 })],
      inputs: typed({ dividends: [{ year: 2026, country: 'US', currency: 'USD', gross: 0, withheld: 0 }] }),
    });
    return closeLoss(data, market, new Date('2026-12-15T14:00:00Z'), { [`etoro:${id}`]: 1 })!;
  };
  for (const id of ['etoro:3:cfd', 'etoro:3:cfd:short']) {
    const f = of(id);
    assert.deepEqual([f.positions.map((p) => [p.kind, p.country]), f.before.taxDue, f.after.taxDue], [[['cfd', 'CY']], 160, 144]);
  }
  assert.equal(of('etoro:3').excluded[0].reason, 'unknownKind');
});

test('a loss that has run out by now still went before the newer ones while it lasted', () => {
  const f = run({ accounts: since('2024-12-01'), trades: [gain(2025, 1000), gain(2026, 1000)], inputs: typed({ losses: [loss(2018, 1000, 2025), loss(2024, 1000, 2025)] }) });
  // 2025's room of 700 lei went to the 2018 loss, in its last year, so all of the 2024 one is left
  assert.deepEqual(f.carried.map((l) => [l.lossYear, l.usedBefore, l.usedNow, l.left]), [[2024, 0, 700, 300]]);
  assert.equal(f.totals.taxDue, 48);
  // One that was over before the newer one could be used says nothing about it
  const g = run({ accounts: since('2025-12-01'), trades: [gain(2026, 1000)], inputs: typed({ losses: [loss(2018), loss(2024, 1000, 2026)] }) });
  assert.deepEqual([g.carried.map((l) => [l.lossYear, l.usedNow, l.unknown]), g.totals.taxDue], [[[2024, 700, undefined]], 48]);
});
