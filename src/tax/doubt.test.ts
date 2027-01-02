import assert from 'node:assert/strict';
import test from 'node:test';
import type { RealTaxFigures, TaxGap } from '../api/types.ts';
import { createSavedBook } from '../book/sql-book.ts';
import { memoryDatabase } from '../book/memory-db.ts';
import { checkCopy, makeCopy } from '../copies/format.ts';
import { closeLoss } from './close-loss.ts';
import { account, holding, sale, yearData } from './fixtures.ts';
import { emptyInputs } from './inputs.ts';
import { computeYear, type YearData } from './year.ts';

/** What isn't sure must not look sure further on: in CASS, in what is left of a loss, in "Close a loss" */

const run = (more: Partial<YearData> = {}) => computeYear(yearData(more))!;
const gap = <C extends TaxGap['code']>(f: RealTaxFigures, code: C) => f.gaps.find((g) => g.code === code) as Extract<TaxGap, { code: C }> | undefined;
const option = { form: 'option' as const, holding: 'ibkr:7' };
const loss = (amount: number) => ({ ...emptyInputs(), otherIncome: [{ year: 2025, amount: 0 }, { year: 2026, amount: 0 }], losses: [{ year: 2024, country: 'US', amount, leftAtStartOf: null }] });
const long = [account({ covered: [{ from: '2024-12-01', to: '2026-12-30' }] })];

/* ---------- Days covered ---------- */

const weekend = [{ from: '2025-12-01', to: '2026-07-17' }, { from: '2026-07-20', to: '2026-12-31' }];

test('a weekend isn’t quiet where coins are traded', () => {
  const status = (more: Partial<YearData>) => gap(run({ today: '2027-01-02', ...more }), 'coverage')!.status;
  const etoro = (covered: typeof weekend) => ({ accounts: [account({ broker: 'etoro', asOf: '2026-12-31', covered })] });
  assert.equal(status(etoro(weekend)), 'part');
  assert.equal(status(etoro([{ from: '2025-12-01', to: '2026-12-31' }])), 'whole');
  const newYear = [{ from: '2025-12-01', to: '2025-12-31' }, { from: '2026-01-02', to: '2026-12-31' }];
  assert.equal(status(etoro(newYear)), 'part');
  const ibkr = (more: Partial<Parameters<typeof account>[0]> = {}) => ({ accounts: [account({ asOf: '2026-12-31', covered: weekend, ...more })] });
  assert.equal(status(ibkr()), 'whole');
  assert.equal(status(ibkr({ covered: newYear })), 'whole');
  assert.equal(status(ibkr({ holdings: [holding({ form: 'crypto' })] })), 'part');
  assert.equal(status({ ...ibkr(), trades: [sale({ form: 'crypto', holding: 'ibkr:9' })] }), 'part');
});

test('a year ending on a weekend is whole for shares on its last business day, for coins on its last day', () => {
  const status = (broker: 'ibkr' | 'etoro', to: string) =>
    gap(run({ year: 2027, today: '2028-02-01', accounts: [account({ broker, asOf: to, covered: [{ from: '2026-12-01', to }] })] }), 'coverage')!.status;
  const friday = '2027-12-31';
  assert.deepEqual([status('ibkr', friday), status('etoro', friday), status('etoro', '2027-12-30')], ['whole', 'whole', 'part']);
});

/* ---------- CASS ---------- */

const split = (other = 0): Partial<YearData> => ({
  rate: () => 4,
  accounts: [account({ holdings: [holding({ qty: 300, lots: [{ boughtOn: '2026-01-05', qty: 100, price: 50 }, { boughtOn: '2026-02-05', qty: 200, price: 150 }] })] })],
  trades: [
    sale({ at: '2026-01-05T10:00:00', qty: 100, price: 100, realized: 0 }),
    sale({ at: '2026-02-05T10:00:00', qty: 100, price: 300, realized: 0 }),
    sale({ at: '2026-09-10T10:00:00', qty: -100, price: 150, realized: 10000 }),
  ],
  inputs: { ...emptyInputs(), otherIncome: [{ year: 2026, amount: other }] },
});

test('CASS isn’t known when the broker’s own gain could be on another step', () => {
  const f = run(split());
  assert.equal(gap(f, 'brokerFigures')!.count, 1);
  assert.deepEqual([f.cass.certainty, f.cass.gainsOnly], ['unknown', true]);
  assert.equal(f.countries[0].unsure, true);
});

test('doubt that can’t reach another step leaves CASS as it is', () => {
  // Past the last step already
  assert.deepEqual([run(split(97200)).cass.certainty, run(split(97200)).cass.contribution], ['estimate', 9720]);
  // Sold for 100 in all, so it can't have gained more
  const small = run({ trades: [sale()] });
  assert.ok(gap(small, 'brokerFigures'));
  assert.deepEqual([small.cass.certainty, small.cass.gainsOnly], ['estimate', undefined]);
});

test('CASS with a country or kind that isn’t known', () => {
  const of = (...trades: Parameters<typeof sale>[0][]) => run({ trades: trades.map((t) => sale({ ...option, ...t })) }).cass.certainty;
  // The loss may be in the same country as the gain
  assert.equal(of({ realized: 25000 }, { holding: 'ibkr:8', realized: -2000, country: null }), 'unknown');
  assert.equal(of({ realized: 25000 }, { holding: 'ibkr:8', realized: -500, country: null }), 'estimate');
  // Or it may be crypto, whose loss lowers nothing
  assert.equal(of({ realized: 25000 }, { holding: 'ibkr:8', realized: -2000, form: undefined }), 'unknown');
});

test('a whole history of ordinary purchases keeps CASS and the tax firm', () => {
  const f = run({ trades: [sale({ at: '2026-01-05T10:00:00', qty: 10, price: 100, realized: 0 }), sale({ qty: -10, price: 4000, realized: 39000 })] });
  assert.deepEqual([f.cass.certainty, f.cass.contribution, f.countries[0].unsure, gap(f, 'brokerFigures')], ['estimate', 2430, undefined, undefined]);
});

/* ---------- Losses of earlier years ---------- */

test('how much of an old loss a gain used isn’t known when the gain itself isn’t', () => {
  const now = sale({ ...option, realized: 1000 });
  const f = run({ accounts: long, trades: [sale({ at: '2025-03-02T10:00:00' }), now], inputs: loss(5000) });
  assert.deepEqual([f.carried[0].unknown, f.countries[0].carryUnknown, gap(f, 'carriedUnknown')], [true, true, { code: 'carriedUnknown', years: [2025], countries: ['US'], brokerFigures: true }]);
  // An option's own result is whole at the broker
  const g = run({ accounts: long, trades: [sale({ ...option, at: '2025-03-02T10:00:00' }), now], inputs: loss(5000) });
  assert.deepEqual([g.carried[0].usedBefore, gap(g, 'carriedUnknown')], [70, undefined]);
});

test('an old loss uses the same total of a year as that year’s own page', () => {
  const trades = [...Array.from({ length: 1000 }, () => sale({ ...option, at: '2025-06-04T13:00:00', realized: 0.001 })), sale({ ...option, at: '2026-06-16T13:00:00', realized: 1000 })];
  const more = { accounts: long, trades, inputs: loss(200), rate: (_: string, year: number) => (year === 2025 ? 4.9 : 1) };
  const [before, after] = [run({ ...more, year: 2025 }), run(more)];
  assert.equal(after.carried[0].usedBefore, before.carried[0].usedNow);
});

test('half a cent at the edge of a CASS step', () => {
  const f = run({ rate: () => 4, trades: [sale({ ...option, realized: 0.25125 })], inputs: { ...emptyInputs(), otherIncome: [{ year: 2026, amount: 24298.99 }] } });
  assert.deepEqual([f.cass.income, f.cass.contribution], [24300, 2430]);
});

/* ---------- Close a loss ---------- */

const market = { quotes: new Map(), rates: new Map(), facts: new Map(), unreached: false };
type Lots = NonNullable<Parameters<typeof holding>[0]>['lots'];
const close = (lots: Lots, pick = 0, gain = 100) => {
  const held = holding({ qty: lots!.reduce((s, l) => s + l.qty, 0), lots, stated: { price: 100, on: '2026-12-14' } });
  const data = yearData({ accounts: [account({ asOf: '2026-12-14', holdings: [held] })], trades: [sale({ ...option, realized: gain })] });
  return closeLoss(data, market, new Date('2026-12-15T12:00:00Z'), pick ? { 'ibkr:ibkr:1': pick } : {})!;
};
const same = '2024-01-03';

test('of two purchases on one day, the order is by the time', () => {
  const lots = [{ boughtOn: same, boughtAt: `${same}T15:00:00`, qty: 1, price: 150 }, { boughtOn: same, boughtAt: `${same}T10:00:00`, qty: 1, price: 50 }];
  for (const list of [lots, lots.toReversed()]) {
    const found = close(list, 1);
    assert.deepEqual([found.positions, found.toZero], [[], {}]);
  }
  const other = lots.map((l) => ({ ...l, price: 200 - l.price }));
  for (const list of [other, other.toReversed()]) {
    const found = close(list, 1);
    assert.deepEqual([found.positions[0].units, found.positions[0].orderUnknown, found.after.taxDue], [1, undefined, 8]);
  }
});

test('the time of a purchase is kept in the saved book and in copies, and copies without it still open', async () => {
  const when = () => new Date('2026-12-15T12:00:00Z');
  const lots = [{ boughtOn: same, boughtAt: `${same}T10:00:00.123Z`, qty: 1, price: 50 }, { boughtOn: same, boughtAt: `${same}T15:00:00`, qty: 1, price: 50 }, { boughtOn: same, qty: 1, price: 150 }];
  const book = createSavedBook(memoryDatabase().db, when);
  await book.save(account({ holdings: [holding({ qty: 3, lots })] }), [], []);
  const copy = checkCopy(makeCopy(await book.everything(), when().toISOString(), {} as never, []), []);
  const restored = createSavedBook(memoryDatabase().db, when);
  await restored.replace(copy.book);
  assert.deepEqual((await restored.everything()).accounts[0].holdings[0].lots, lots);
});

test('with no known order, only amounts it makes no difference to are suggested', () => {
  const lots = [{ boughtOn: same, qty: 1, price: 150 }, { boughtOn: same, qty: 1, price: 50 }];
  assert.deepEqual([close(lots).positions, close(lots.toReversed()).positions], [[], []]);
  // All of it loses 50, one share alone loses 90 or gains 40
  const more = [{ boughtOn: same, qty: 1, price: 190 }, { boughtOn: same, qty: 1, price: 60 }];
  for (const list of [more, more.toReversed()]) {
    const found = close(list, 1, 50);
    assert.deepEqual([found.positions[0].units, found.positions[0].loss, found.positions[0].orderUnknown, found.toZero], [2, 50, true, { 'ibkr:ibkr:1': 2 }]);
    // Typed in all the same: the worse of the two, and said not to be final
    assert.deepEqual([found.after.taxDue, found.after.unsure, found.before.unsure], [14, true, false]);
  }
  // A lot with no date can be the oldest
  assert.equal(close([{ boughtOn: null, qty: 1, price: 50 }, { boughtOn: same, qty: 1, price: 150 }]).positions.length, 0);
  // At one price there is nothing to tell apart
  assert.equal(close([{ boughtOn: same, qty: 1, price: 150 }, { boughtOn: same, qty: 1, price: 150 }]).positions[0].orderUnknown, undefined);
});

test('a loss on the broker’s figures leaves the tax not final, and CASS too when it can reach another step', () => {
  const found = close([{ boughtOn: same, qty: 10, price: 150 }], 10, 24400);
  assert.deepEqual([found.before.unsure, found.before.cassCertainty], [false, 'estimate']);
  assert.deepEqual([found.after.certainty, found.after.unsure, found.after.cassCertainty], ['estimate', true, 'unknown']);
});
