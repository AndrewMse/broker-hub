import assert from 'node:assert/strict';
import test from 'node:test';
import type { RealTaxFigures, TaxGap } from '../api/types.ts';
import { declarationLines, describeGap, splitGaps, taxHeadline, unsettled, type KnownYear } from '../components/tax/presentation.ts';
import { closeLoss } from './close-loss.ts';
import { account, holding, sale, yearData } from './fixtures.ts';
import { emptyInputs } from './inputs.ts';
import { round2 } from './round.ts';
import { computeYear, type YearData } from './year.ts';

/** What is settled must look settled, and what isn't must not */

const run = (more: Partial<YearData> = {}) => computeYear(yearData({ today: '2027-02-01', ...more }))!;
const gap = <C extends TaxGap['code']>(f: RealTaxFigures, code: C) => f.gaps.find((g) => g.code === code) as Extract<TaxGap, { code: C }> | undefined;
const shown = (f: RealTaxFigures) => ({ kind: 'real', known: true, year: 2026, complete: true, rule: 'issuer', leiRates: [], ...f }) as unknown as KnownYear;
const option = { form: 'option' as const, holding: 'ibkr:7' };
const over = (from: string, more: Parameters<typeof account>[0] = {}) => [account({ asOf: '2026-12-31', covered: [{ from, to: '2026-12-31' }], ...more })];
const loss = (year: number, amount = 1000, leftAtStartOf: number | null = null) => ({ ...emptyInputs(), otherIncome: [{ year: 2025, amount: 0 }, { year: 2026, amount: 0 }], losses: [{ year, country: 'US', amount, leftAtStartOf }] });
const market = { quotes: new Map(), rates: new Map(), facts: new Map(), unreached: false };

/* ---------- CFDs ---------- */

test('a closed CFD has the broker’s own result, and that is final', () => {
  const trades = [sale({ form: 'cfd', holding: 'ibkr:5', at: '2026-02-05T10:00:00', qty: -1, price: 200, realized: 0 }), sale({ form: 'cfd', holding: 'ibkr:5', qty: 1, price: 190, realized: 10 })];
  const f = run({ accounts: over('2025-12-01'), trades });
  assert.deepEqual(f.results.map((r) => [r.lei, r.basis]), [[10, 'broker']]);
  assert.deepEqual([gap(f, 'brokerFigures'), f.cass.certainty, f.countries[0].unsure], [undefined, 'estimate', undefined]);
  assert.equal(taxHeadline(shown(f)).value, '2 lei');
  // One plain note, and nothing to check
  assert.deepEqual([splitGaps(shown(f)).toCheck, gap(f, 'cfdFigures')], [[], { code: 'cfdFigures', count: 1 }]);
  assert.ok(unsettled(shown(f)).includes(describeGap(gap(f, 'cfdFigures')!)));
  assert.equal(gap(run({ trades: [sale(option)] }), 'cfdFigures'), undefined);
});

test('an earlier year’s CFD leaves an old loss known', () => {
  const cfd = sale({ form: 'cfd', holding: 'ibkr:5', at: '2025-03-02T10:00:00', realized: 100 });
  const inputs = { ...loss(2024), losses: [{ year: 2024, country: 'IE', amount: 1000, leftAtStartOf: null }] };
  const f = run({ accounts: over('2024-12-01'), trades: [cfd], inputs });
  assert.deepEqual([f.carried[0].usedBefore, f.carried[0].unknown], [70, undefined]);
});

test('closing a CFD at a loss is final too', () => {
  const held = holding({ form: 'cfd', qty: 10, lots: [{ boughtOn: '2026-01-05', qty: 10, price: 150 }], stated: { price: 100, on: '2026-12-14' } });
  const data = yearData({ accounts: [account({ asOf: '2026-12-14', holdings: [held] })], trades: [sale({ form: 'cfd', holding: 'ibkr:5', realized: 1000 })] });
  const found = closeLoss(data, market, new Date('2026-12-15T12:00:00Z'), { 'ibkr:ibkr:1': 10 })!;
  assert.deepEqual([found.after.taxDue, found.after.unsure, found.after.cassCertainty], [80, false, 'estimate']);
});

/* ---------- Old losses ---------- */

test('a loss that passes through a year without rules isn’t used as if nothing had happened', () => {
  const gain = (year: number, realized: number) => sale({ ...option, at: `${year}-06-15T12:00:00`, realized });
  const more = { accounts: over('2023-12-01'), trades: [gain(2024, 5000), gain(2026, 1000)] };
  const f = run({ ...more, inputs: loss(2023) });
  assert.deepEqual([f.totals.taxDue, f.carried[0].unknown, f.countries[0].carryUnknown, gap(f, 'carriedUnchecked')], [160, true, true, { code: 'carriedUnchecked', years: [2024] }]);
  assert.deepEqual(declarationLines(shown(f), f.countries[0]).filter(([label]) => /Earlier|Tax on/.test(label)).map(([, value]) => value), [null, null]);
  const closed = closeLoss(yearData({ ...more, trades: more.trades, inputs: loss(2023), accounts: over('2023-12-01', { asOf: '2026-12-14', holdings: [holding({ qty: 10, lots: [{ boughtOn: '2026-01-05', qty: 10, price: 150 }], stated: { price: 100, on: '2026-12-14' } })] }) }), market, new Date('2026-12-15T12:00:00Z'))!;
  assert.deepEqual([closed.before.certainty, closed.positions], ['unknown', []]);
  // Typing what was left settles it
  const typed = run({ ...more, inputs: loss(2023, 300, 2025) });
  assert.deepEqual([typed.carried[0].usedNow, typed.carried[0].unknown, gap(typed, 'carriedUnchecked')], [300, undefined, undefined]);
  // A year known to have had no gain used nothing, whatever its rules were
  const quiet = run({ ...more, trades: [gain(2024, -50), gain(2026, 1000)], inputs: loss(2023) });
  assert.deepEqual([quiet.carried[0].usedNow, gap(quiet, 'carriedUnchecked')], [700, undefined]);
});

test('an assigned option without its shares in an earlier year makes the older loss unknown', () => {
  const put = { ...option, option: { underlying: 'ibkr:99', code: 'ZZZ', symbol: 'ZZZ', kind: 'put' as const, strike: 100, expiry: '2025-06-20', multiplier: 100 } };
  const trades = [sale({ ...put, at: '2025-05-01T10:00:00', price: 50, realized: 0 }), sale({ ...put, at: '2025-06-20T16:00:00', qty: 1, price: 0, realized: 0, how: 'assigned' }), sale({ ...option, holding: 'ibkr:8', realized: 1000 })];
  const f = run({ accounts: over('2024-12-01'), trades, inputs: loss(2024) });
  assert.deepEqual([f.carried[0].unknown, gap(f, 'carriedUnknown')], [true, { code: 'carriedUnknown', years: [2025], countries: ['US'], assignedAlone: true }]);
  assert.match(describeGap(gap(f, 'carriedUnknown')!), /an option in 2025 ended in buying or selling shares/);
});

/* ---------- Short sales ---------- */

test('each short sale, from nothing held to nothing held, is judged by itself', () => {
  const at = (on: string, qty: number, price: number, realized = 0) => sale({ at: `${on}T10:00:00`, qty, price, realized });
  const first = [at('2025-01-06', -10, 100), at('2025-02-05', -10, 200), at('2025-03-05', 10, 120, -200), at('2025-04-07', 10, 120, 800)];
  const simple = [at('2026-02-05', -10, 150), at('2026-05-05', 10, 100, 500)];
  const both = { accounts: over('2024-12-01'), trades: [...first, ...simple] };
  const f = run(both);
  assert.deepEqual([f.results.map((r) => [r.lei, r.basis]), gap(f, 'brokerFigures'), f.countries[0].unsure], [[[500, 'average']], undefined, undefined]);
  assert.equal(gap(run({ ...both, year: 2025 }), 'brokerFigures')!.short, 2);
  // The other way round too
  const later = run({ accounts: over('2025-12-01'), trades: [at('2026-01-06', -10, 150), at('2026-01-08', 10, 100, 500), at('2026-02-05', -10, 100), at('2026-02-06', -10, 200), at('2026-03-05', 10, 120, -200), at('2026-04-07', 10, 120, 800)] });
  assert.deepEqual(later.results.map((r) => r.basis).toSorted(), ['average', 'broker', 'broker']);
});

/* ---------- CASS ---------- */

test('the money of an assigned call counts in the most a sale can have made, in every unsure case', () => {
  const call = { ...option, option: { underlying: 'ibkr:1', code: 'AAA', symbol: 'AAA', kind: 'call' as const, strike: 50, expiry: '2026-06-19', multiplier: 100 } };
  const of = (details: boolean, sold = true) => {
    const o = details ? call : option;
    return run({
      rate: () => 4, accounts: over('2025-12-01', { holdings: [holding({ qty: 1000, lots: [] })] }),
      trades: [
        sale({ at: '2026-01-10T10:00:00', qty: 100, price: 100, realized: 0 }),
        ...(sold ? [sale({ ...o, at: '2026-05-01T10:00:00', price: 20, realized: 0 })] : []),
        sale({ ...o, at: '2026-06-19T16:00:00', qty: 1, price: 0, realized: 0, how: 'assigned' }),
        sale({ at: '2026-06-19T16:00:00', qty: -100, price: 50, realized: -3000, how: 'assigned' }),
      ],
      inputs: { ...emptyInputs(), otherIncome: [{ year: 2026, amount: 4000 }] },
    }).cass;
  };
  for (const details of [true, false]) for (const sold of [true, false]) assert.deepEqual([of(details, sold).certainty, of(details, sold).gainsOnly], ['unknown', true]);
});

test('an option sold on something else doesn’t make a small sale’s CASS unknown', () => {
  const trades = [sale({ realized: 50 }), sale({ ...option, price: 300, qty: -1, realized: 0, at: '2026-05-01T10:00:00' }), sale({ ...option, qty: 1, price: 299, realized: 100, at: '2026-05-02T10:00:00' })];
  assert.equal(run({ accounts: over('2025-12-01'), trades }).cass.certainty, 'estimate');
});

/* ---------- Small ones ---------- */

test('something typed as crypto and only held needs every day covered', () => {
  const covered = [{ from: '2025-12-01', to: '2026-07-17' }, { from: '2026-07-20', to: '2026-12-31' }];
  const accounts = [account({ asOf: '2026-12-31', covered, holdings: [holding({ id: 'ibkr:99', form: 'other' })] })];
  const inputs = { ...emptyInputs(), instruments: [{ holding: 'ibkr:99', kind: 'crypto' as const, country: null }] };
  assert.deepEqual([gap(run({ accounts }), 'coverage')!.status, gap(run({ accounts, inputs }), 'coverage')!.status], ['whole', 'part']);
});

test('no statement is asked for at eToro, which has none to add', () => {
  const etoro = [account({ broker: 'etoro', asOf: '2026-12-31', covered: [{ from: '2025-12-31', to: '2026-12-31' }] })];
  const late = gap(run({ accounts: etoro }), 'coverage')!;
  assert.ok(late.late);
  assert.doesNotMatch(describeGap(late), /statement/);
  assert.match(describeGap({ ...late, broker: 'ibkr' }), /Add the statement for 2025/);
  const old = gap(run({ accounts: etoro, inputs: loss(2024) }), 'carriedUnknown')!;
  assert.doesNotMatch(describeGap(old), /statement/);
  assert.match(describeGap(old), /enter what was left/i);
});

test('big round amounts stay as they are', () => {
  for (const x of [1e9, 1e12, 123456789012.34, -1e12]) assert.equal(round2(x), x);
});

test('a sale of no known type stops suggestions at either broker', () => {
  const held = holding({ qty: 10, lots: [{ boughtOn: '2026-01-05', qty: 10, price: 150 }], stated: { price: 100, on: '2026-12-14' } });
  const found = (more: object) => closeLoss(yearData({ accounts: [account({ asOf: '2026-12-14', holdings: [held] })], trades: [sale({ ...option, realized: 1000, ...more })] }), market, new Date('2026-12-15T12:00:00Z'))!;
  assert.deepEqual([found({}).positions.length, found({ form: undefined }).positions.length], [1, 0]);
});
