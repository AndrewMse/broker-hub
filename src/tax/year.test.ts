import assert from 'node:assert/strict';
import test from 'node:test';
import type { RealTaxFigures, TaxGap, TaxInputs } from '../api/types.ts';
import { account, dividend, holding, sale, yearData } from './fixtures.ts';
import { emptyInputs } from './inputs.ts';
import { countedTrades, resultsOf } from './trades.ts';
import { computeYear, type YearData } from './year.ts';

const run = (more: Partial<YearData> = {}) => computeYear(yearData(more))!;
const country = (f: RealTaxFigures, code: string) => f.countries.find((c) => c.country === code)!;
const gap = <C extends TaxGap['code']>(f: RealTaxFigures, code: C) => f.gaps.find((g) => g.code === code) as Extract<TaxGap, { code: C }> | undefined;
const typed = (more: Partial<TaxInputs>) => ({ ...emptyInputs(), otherIncome: [{ year: 2026, amount: 0 }], ...more });

test('countries stay apart: a loss in one does not lower the gain in another', () => {
  const f = run({ trades: [sale({ realized: 30000 }), sale({ holding: 'ibkr:2', realized: -10000, country: 'IE' })] });
  assert.deepEqual([country(f, 'US').taxable, country(f, 'US').tax, country(f, 'IE').taxable, country(f, 'IE').newLoss], [30000, 4800, 0, 10000]);
  assert.deepEqual([f.totals.gainsTax, f.totals.newLosses, f.cass.contribution], [4800, 10000, 2430]);
});

test('a loss larger than the gain: no tax, the rest is a loss to declare', () => {
  const f = run({ trades: [sale({ realized: 500 }), sale({ holding: 'ibkr:2', realized: -2000 })] });
  const us = country(f, 'US');
  assert.deepEqual([us.gains, us.losses, us.net, us.taxable, us.tax, us.newLoss, us.lossLeft], [500, 2000, -1500, 0, 0, 1500, 1500]);
  assert.equal(f.cass.income, 0);
});

test('each CASS step at, just under and just over', () => {
  const at = (amount: number, year = 2026) => run({ year, today: `${year}-06-01`, trades: [sale({ at: `${year}-03-02`, realized: amount })] }).cass;
  for (const [year, steps] of [[2026, [24300, 48600, 97200]], [2027, [25950, 51900, 103800]]] as const) {
    steps.forEach((from, i) => {
      assert.deepEqual([at(from - 0.01, year).reached, at(from, year).reached, at(from + 0.01, year).reached], [i - 1, i, i], `${year} ${from}`);
      assert.equal(at(from, year).contribution, from / 10);
    });
  }
  assert.equal(at(97200).toNext, null);
  assert.equal(at(24000).toNext, 300);
});

test('dividends and other income count toward CASS', () => {
  const f = run({ trades: [sale({ realized: 20000 })], dividends: [dividend({ gross: 3000 })], inputs: typed({ otherIncome: [{ year: 2026, amount: 1300 }] }) });
  assert.deepEqual(f.cass.parts, { gains: 20000, crypto: 0, dividends: 3000, other: 1300 });
  assert.equal(f.cass.contribution, 2430);
});

test('carried losses: oldest first, 70% of the gain, over several years, gone after five', () => {
  const inputs = typed({ losses: [{ year: 2025, country: 'US', amount: 1000, leftAtStartOf: null }, { year: 2024, country: 'US', amount: 500, leftAtStartOf: 2025 }] });
  const trades = [sale({ at: '2025-03-02', realized: 1000, form: 'option', holding: 'ibkr:7' }), sale({ realized: 800, form: 'option', holding: 'ibkr:8' })];
  const accounts = [account({ covered: [{ from: '2024-12-01', to: '2026-12-30' }] })];
  const f = run({ accounts, trades, inputs });
  // 2025 gain 1000: 500 of the 2024 loss used then. 2026 gain 800: 560 of the 2025 loss, 440 left.
  assert.deepEqual(f.carried.map((l) => [l.lossYear, l.usedBefore, l.usedNow, l.left, l.lastYear]), [[2024, 500, 0, 0, 2029], [2025, 0, 560, 440, 2030]]);
  assert.deepEqual([country(f, 'US').carriedUsed, country(f, 'US').taxable, country(f, 'US').tax, country(f, 'US').lossLeft], [560, 240, 38, 440]);
  // Its CASS would differ only if a step were crossed
  assert.equal(gap(f, 'carriedAndCass'), undefined);

  const longer = [account({ asOf: '2027-06-01', covered: [{ from: '2024-12-01', to: '2027-06-01' }] })];
  const in2027 = run({ accounts: longer, year: 2027, today: '2027-06-01', trades: [...trades, sale({ at: '2027-02-01', realized: 100, form: 'option', holding: 'ibkr:9' })], inputs });
  assert.deepEqual(in2027.carried.map((l) => [l.lossYear, l.usedBefore, l.usedNow, l.left]), [[2024, 500, 0, 0], [2025, 560, 70, 370]]);

  const old = typed({ losses: [{ year: 2020, country: 'US', amount: 900, leftAtStartOf: 2026 }, { year: 2021, country: 'US', amount: 100, leftAtStartOf: 2026 }] });
  const aged = run({ trades: [sale({ realized: 1000 })], inputs: old });
  assert.deepEqual(aged.carried.map((l) => [l.lossYear, l.usedNow]), [[2021, 100]]); // 2020 ran out in 2025
});

test('carried losses only meet their own country, and the app says which years it could not check', () => {
  const old = sale({ at: '2024-03-04T10:00:00', realized: 10, form: 'option', holding: 'ibkr:7' });
  const accounts = [account({ covered: [{ from: '2023-12-01', to: '2026-12-30' }] })];
  const f = run({ accounts, trades: [sale({ realized: 1000 })], inputs: typed({ losses: [{ year: 2024, country: 'IE', amount: 900, leftAtStartOf: null }, { year: 2023, country: 'US', amount: 50, leftAtStartOf: null }] }) });
  assert.equal(country(f, 'US').carriedUsed, 50);
  assert.deepEqual([country(f, 'IE').carriedUsed, country(f, 'IE').lossLeft], [0, 900]);
  // There are no rules for 2024 here, which matters only with a gain in it
  assert.equal(gap(f, 'carriedUnchecked'), undefined);
  const g = run({ accounts, trades: [old, sale({ realized: 1000 })], inputs: typed({ losses: [{ year: 2023, country: 'US', amount: 50, leftAtStartOf: null }] }) });
  assert.deepEqual([gap(g, 'carriedUnchecked')!.years, country(g, 'US').carriedUsed, country(g, 'US').carryUnknown], [[2024], 0, true]);
});

test('both country rules', () => {
  const trades = [sale({ realized: 1000 }), sale({ holding: 'ibkr:2', realized: -400, country: 'NL' }), sale({ broker: 'etoro', holding: 'etoro:3:cfd', form: 'cfd', realized: 50, country: null })];
  const company = run({ trades });
  assert.deepEqual(company.countries.map((c) => [c.country, c.net]), [['CY', 50], ['NL', -400], ['US', 1000]]);
  const broker = run({ trades, rule: 'broker' });
  assert.deepEqual(broker.countries.map((c) => [c.country, c.net]), [['CY', 50], ['IE', 600]]);
});

test('an unknown country is never netted, and can be typed in', () => {
  const trades = [sale({ broker: 'etoro', holding: 'etoro:1', realized: 1000, country: null }), sale({ broker: 'etoro', holding: 'etoro:2', realized: -600, country: null })];
  const f = run({ trades });
  assert.deepEqual([country(f, '?').taxable, country(f, '?').newLoss], [1000, 0]);
  assert.equal(gap(f, 'unknownCountry')!.count, 2);
  const told = run({ trades, inputs: typed({ instruments: ['etoro:1', 'etoro:2'].map((h) => ({ holding: h, kind: null, country: 'US' })) }) });
  assert.equal(country(told, 'US').taxable, 400);
});

test('31 December and 1 January: shares count when paid, funds and options on the day', () => {
  const trades = [
    sale({ at: '2025-12-31T10:00:00', realized: 1 }), // paid in January 2026
    sale({ at: '2026-12-30T10:00:00', realized: 2 }),
    sale({ at: '2026-12-31T10:00:00', realized: 4 }), // 2027
    sale({ holding: 'ibkr:f', form: 'etf', at: '2026-12-31T10:00:00', realized: 8 }),
    sale({ holding: 'ibkr:o', form: 'option', at: '2026-12-31T10:00:00', realized: 16 }),
    sale({ holding: 'ibkr:j', form: 'etf', at: '2027-01-01T10:00:00', realized: 32 }),
    sale({ broker: 'etoro', holding: 'etoro:1', form: 'etf', at: '2027-01-01T03:00:00Z', realized: 64 }),
  ];
  assert.equal(run({ trades }).totals.net, 1 + 2 + 8 + 16 + 64);
  assert.equal(run({ year: 2027, trades }).totals.net, 4 + 32);
});

test('the average price paid, fees in it, when the whole history is there', () => {
  const t = (qty: number, price: number, at: string) => sale({ qty, price, at, fee: 1, realized: qty < 0 ? 798 : 0 });
  const trades = [t(10, 100, '2026-01-02'), t(10, 200, '2026-01-03'), t(-10, 180, '2026-02-02')];
  const accounts = [account({ holdings: [holding({ qty: 10 })] })];
  const [result] = resultsOf(trades, accounts, 'issuer', emptyInputs());
  // Average (10*100+1 + 10*200+1)/20 = 150.1; sold 10 at 180, less the fee
  assert.deepEqual([result.basis, Math.round(result.amount! * 100) / 100], ['average', 298]);

  for (const [why, other] of [
    ['bought before the history starts', resultsOf(trades, [account({ holdings: [holding({ qty: 15 })] })], 'issuer', emptyInputs())],
    ['typed account', resultsOf(trades, [account({ source: 'typed' })], 'issuer', emptyInputs())],
    ['fee unknown', resultsOf([...trades.slice(0, 2), { ...trades[2], fee: null }], accounts, 'issuer', emptyInputs())],
  ] as const) {
    assert.deepEqual([other[0].basis, other[0].amount], ['broker', 798], why);
  }
  assert.deepEqual(gap(run({ trades, accounts: [account()] }), 'brokerFigures'), { code: 'brokerFigures', count: 1 });
});

test('unknown results and fees are counted, never taken as zero', () => {
  const f = run({ accounts: [account({ broker: 'etoro' })], trades: [sale({ broker: 'etoro', holding: 'etoro:1', realized: null, fee: null })] });
  assert.deepEqual(gap(f, 'unknownResult'), { code: 'unknownResult', broker: 'etoro', count: 1 });
  assert.deepEqual(gap(f, 'unknownFee'), { code: 'unknownFee', broker: 'etoro', count: 1 });
  assert.deepEqual([country(f, 'US').unknown, f.results[0].lei, f.cass.certainty], [1, null, 'unknown']);
});

test('several currencies, missing rates listed and left out, typed rates win', () => {
  const trades = [sale({ realized: 100 }), sale({ holding: 'ibkr:2', currency: 'EUR', realized: 200, country: 'DE' }), sale({ holding: 'ibkr:3', currency: 'XXX', realized: -50 })];
  const rate = (c: string) => (c === 'USD' ? 4 : null);
  const f = run({ trades, rate });
  assert.deepEqual(f.leftOut, [{ what: 'gain', currency: 'EUR', amount: 200 }, { what: 'loss', currency: 'XXX', amount: 50 }]);
  assert.deepEqual(gap(f, 'missingRate')!.currencies, ['EUR', 'XXX']);
  assert.deepEqual([f.totals.net, f.cass.certainty], [400, 'unknown']);
  const told = run({ trades, rate, inputs: typed({ rates: [{ year: 2026, currency: 'EUR', rate: 5 }, { year: 2026, currency: 'USD', rate: 5 }] }) });
  assert.equal(told.totals.net, 1500);
});

test('a dividend without a country counts in the one typed for its holding', () => {
  const dividends = [dividend({ gross: 1000, withheld: 100, country: null })];
  assert.equal(gap(run({ dividends }), 'unknownCountry')?.count, 1);
  const f = run({ dividends, inputs: typed({ instruments: [{ holding: 'ibkr:1', kind: null, country: 'US' }] }) });
  assert.equal(gap(f, 'unknownCountry'), undefined);
  assert.deepEqual([country(f, 'US').dividends.gross, country(f, 'US').dividends.due], [1000, 60]);
});

test('dividends: the treaty rate limits the credit', () => {
  const f = run({
    dividends: [
      dividend({ gross: 1000, withheld: 100 }),
      dividend({ gross: 1000, withheld: 260, country: 'DE' }),
      dividend({ gross: 1000, withheld: 101, country: 'FR' }),
      dividend({ gross: 1000, withheld: 300, country: 'NL' }),
      dividend({ paidOn: '2025-12-31', gross: 5000 }),
      dividend({ broker: 'xtb', gross: 5000 }),
    ],
  });
  assert.deepEqual(
    f.countries.map((c) => [c.country, c.dividends.tax, c.dividends.credit, c.dividends.due]),
    [['DE', 160, 150, 10], ['FR', 160, 100, 60], ['NL', 160, 160, 0], ['US', 160, 100, 60]],
  );
  assert.deepEqual(gap(f, 'treatyUnknown')!.countries, ['NL']);
  assert.equal(gap(f, 'usOverWithheld'), undefined);
  assert.equal(run({ year: 2025, dividends: [dividend({ paidOn: '2025-12-31', gross: 1000, withheld: 100 })] }).totals.dividendTaxDue, 0);
});

test('eToro dividends are missing until typed, and CASS is then "at least"', () => {
  const accounts = [account({ broker: 'etoro' })];
  const before = run({ accounts });
  assert.deepEqual(gap(before, 'etoroNoDividends'), { code: 'etoroNoDividends', typed: false });
  assert.equal(before.cass.certainty, 'atLeast');
  const after = run({ accounts, inputs: typed({ dividends: [{ year: 2026, country: 'US', currency: 'USD', gross: 200, withheld: 30 }] }) });
  assert.deepEqual([after.totals.dividendsGross, after.totals.dividendTaxDue, after.cass.certainty], [200, 12, 'estimate']);
});

test('what CASS is certain of: XTB or untyped income make it "at least", missing history "unknown"', () => {
  assert.equal(run().cass.certainty, 'estimate');
  const xtb = run({ accounts: [account(), account({ broker: 'xtb', source: 'typed' })], trades: [sale({ broker: 'xtb', holding: 'xtb:1', realized: 99999 })] });
  assert.deepEqual([xtb.cass.certainty, xtb.totals.net, gap(xtb, 'xtbNotIncluded')!.held], ['atLeast', 0, true]);
  assert.equal(run({ inputs: emptyInputs() }).cass.certainty, 'atLeast');
  assert.equal(run({ accounts: [account({ source: 'typed' })] }).cass.certainty, 'unknown');
});

test('how much of the year the data covers', () => {
  const of = (more: Partial<YearData>) => gap(run(more), 'coverage')!;
  assert.deepEqual([of({}).status, of({}).from, of({}).to], ['soFar', '2026-01-01', '2026-12-30']);
  const covered = (from: string) => [account({ asOf: '2026-12-31', covered: [{ from, to: '2026-12-31' }] })];
  assert.equal(of({ accounts: covered('2025-12-30'), today: '2027-01-01' }).status, 'whole');
  // A European sale of 30 December is paid for in January, whatever currencies are in sight
  const short = of({ accounts: covered('2025-12-31'), today: '2027-01-01' });
  assert.deepEqual([short.status, short.late], ['part', { from: '2025-12-30', to: '2025-12-30' }]);
  assert.equal(of({ year: 2025, today: '2026-12-15' }).status, 'part'); // 365 days back from 30 December 2026
  assert.equal(of({ accounts: [account({ source: 'typed' })] }).status, 'none');
  const statements = [{ from: '2024-12-01', to: '2025-12-31', trades: 0 }];
  const old = of({ year: 2025, inputs: typed({ statements }) });
  assert.deepEqual([old.status, old.statement], ['whole', true]);
  // Its trades were removed with the account: it no longer covers anything
  assert.equal(of({ year: 2025, inputs: typed({ statements: [{ ...statements[0], trades: 3 }] }) }).status, 'part');
});

test('crypto is apart: its losses are never used, and only small gains within 600 lei are free', () => {
  const coin = (realized: number) => sale({ broker: 'etoro', holding: 'etoro:btc', form: 'crypto', realized, country: null });
  const small = run({ trades: [coin(199), coin(200), coin(150), coin(-500)] });
  assert.deepEqual([small.crypto.gains, small.crypto.losses, small.crypto.exempt, small.crypto.taxable, small.crypto.tax], [549, 500, 349, 200, 32]);
  const over = run({ trades: [coin(199), coin(199), coin(203)] });
  assert.deepEqual([over.crypto.exempt, over.crypto.taxable], [0, 601]);
  // No exemption for shares, and a share loss does not lower a crypto gain
  const f = run({ trades: [coin(1000), sale({ realized: -1000 }), sale({ holding: 'ibkr:2', realized: 100, country: 'DE' })] });
  assert.deepEqual([f.totals.gainsTax, f.crypto.tax, f.cass.income], [16, 160, 1100]);
});

test('a result for something no longer held and of unknown kind is said so', () => {
  const f = run({ trades: [sale({ broker: 'etoro', holding: 'etoro:9', form: undefined })] });
  assert.deepEqual(gap(f, 'unknownKind')!.items, [{ broker: 'etoro', holding: 'etoro:9', sales: 1, lastOn: '2026-03-02' }]);
});

test('a year without rules has no figures', () => {
  assert.equal(computeYear(yearData({ year: 2028 })), null);
});

test('a statement and the connection count a trade once; identical trades in one source both count', () => {
  const parts = [sale({ id: 'a', qty: -4, realized: 40 }), sale({ id: 'b', qty: -6, realized: 60 })];
  const row = sale({ id: 'csv:x:1', qty: -10, realized: 100 });
  assert.deepEqual(countedTrades([row, ...parts]).map((t) => t.id), ['a', 'b']);
  assert.equal(countedTrades([sale({ id: 'csv:y:1' }), sale({ id: 'csv:y:2' })]).length, 2);
});

test('a cancelled sale leaves no gain, and what was bought keeps its average', () => {
  const bought = sale({ at: '2026-01-05', qty: 10, price: 10, realized: 0 });
  const held = [account({ holdings: [holding({ qty: 6 })] })];
  const sold = sale({ at: '2026-03-02', qty: -4, price: 20, realized: 40 });
  const wrong = sale({ id: 'x', at: '2026-02-02', qty: -4, price: 30, realized: 80 });
  const back = sale({ id: 'x:cancel', at: '2026-02-03', qty: 4, price: 30, realized: -80 });
  const plain = resultsOf([bought, sold], held, 'issuer', emptyInputs());
  assert.deepEqual(plain.map((r) => [r.amount, r.basis]), [[40, 'average']]);
  assert.deepEqual(resultsOf([bought, wrong, back, sold], held, 'issuer', emptyInputs()), plain);
  // Without the trade it undoes, only the broker's own figures are used
  assert.deepEqual(resultsOf([bought, back, sold], held, 'issuer', emptyInputs()).map((r) => [r.amount, r.basis]), [[-80, 'broker'], [40, 'broker']]);
});

const ids = (trades: ReturnType<typeof sale>[]) => countedTrades(trades).map((t) => t.id);
const sell = (id: string, qty: number, price: number, realized: number, at = '2026-03-02T10:00:00') => sale({ id, qty, price, realized, at });

test('a file and the connection: matching trades count once, everything else is kept', () => {
  // Two different sales on one day, one known to each source
  assert.deepEqual(ids([sell('a', -1, 100, 1000), sell('csv:b:1', -1, 120, 500, '2026-03-02T15:00:00')]), ['a', 'csv:b:1']);
  // The same figures at another time with another result are another trade
  assert.deepEqual(ids([sell('a', -1, 100, 1000), sell('csv:b:1', -1, 100, 500, '2026-03-02T15:20:00')]), ['a', 'csv:b:1']);
  // A row that adds up two executions, beside a third sale only the file has
  assert.deepEqual(
    ids([sell('a', -4, 100, 40), sell('b', -6, 110, 60), sell('csv:ab:1', -10, 106, 100), sell('csv:c:1', -3, 90, 7, '2026-03-02T16:00:00')]),
    ['a', 'b', 'csv:c:1'],
  );
  assert.equal(gap(run({ trades: [sell('a', -4, 100, 40), sell('b', -6, 110, 60), sell('csv:ab:1', -10, 106, 100)] }), 'tradesToCheck'), undefined);
  // A clock set to another zone is no second trade
  assert.deepEqual(ids([sell('a', -1, 100, 10), sell('csv:a:1', -1, 100, 10, '2026-03-02T15:00:00')]), ['a']);
});

test('what can’t be decided between a file and the connection is shown to check', () => {
  for (const trades of [
    // Same figures, another time, nothing to tell them apart
    [sell('a', -1, 100, 10), sell('csv:a:1', -1, 100, 10, '2026-03-02T10:20:00')],
    // Same trade by its figures, but the two results differ
    [sell('a', -1, 100, 1000), sell('csv:a:1', -1, 100, 500)],
    // The file's total may hold the connection's part
    [sell('a', -4, 100, 40), sell('csv:a:1', -10, 106, 100)],
  ]) {
    const f = run({ trades });
    assert.equal(f.results.length, 1);
    assert.deepEqual(gap(f, 'tradesToCheck')?.items.map((i) => [i.broker, i.holding, i.on, i.rows.length]), [['ibkr', 'ibkr:1', '2026-03-02', 2]]);
    assert.equal(f.cass.certainty, 'unknown');
  }
});

test('a sale the connection cancelled leaves nothing, with a copy of it in the file', () => {
  const trades = [sell('x', -10, 100, 50), sell('x:cancel', 10, 100, -50), sell('csv:x:1', -10, 100, 50)];
  assert.deepEqual(run({ trades }).results, []);
  // One execution of a summed row cancelled: the other one stays
  const parts = [sell('a', -4, 100, 40), sell('b', -6, 110, 60), sell('b:cancel', 6, 110, -60), sell('csv:ab:1', -10, 106, 100)];
  assert.deepEqual(run({ trades: parts }).results.map((r) => r.amount), [40]);
});

test('only the dates an answer really covers count as covered', () => {
  const december = account({ asOf: '2026-12-31', covered: [{ from: '2026-12-01', to: '2026-12-31' }] });
  const of = (accounts: YearData['accounts'], more: Partial<YearData> = {}) => gap(run({ accounts, today: '2027-01-02', ...more }), 'coverage')!;
  assert.deepEqual([of([december]).status, of([december]).from], ['part', '2026-12-01']);
  assert.equal(run({ accounts: [december], today: '2027-01-02' }).cass.certainty, 'unknown');
  // Earlier answers still count, when they join up
  const joined = account({ asOf: '2026-12-31', covered: [{ from: '2025-12-30', to: '2026-12-01' }, { from: '2026-12-02', to: '2026-12-31' }] });
  assert.equal(of([joined]).status, 'whole');
  const holed = account({ asOf: '2026-12-31', covered: [{ from: '2026-01-01', to: '2026-06-01' }, { from: '2026-06-05', to: '2026-12-31' }] });
  assert.equal(of([holed]).status, 'part');
  // Nothing says which dates an account saved before covers
  const unknown = account({ asOf: '2026-12-31', covered: undefined });
  assert.deepEqual([of([unknown], { trades: [sale()] }).status, of([unknown], { trades: [sale()] }).from], ['part', null]);
});

test('a file with unreadable rows never covers its dates', () => {
  const damaged = [{ from: '2026-01-01', to: '2026-12-31', trades: 0, unreadable: 3 }];
  const f = run({ accounts: [account({ source: 'typed' })], today: '2027-01-02', inputs: typed({ statements: damaged }) });
  assert.deepEqual([gap(f, 'coverage')?.status, gap(f, 'coverage')?.unreadable, f.cass.certainty], ['part', 3, 'unknown']);
});

test('a carried loss is not known when an earlier year’s gain can’t be worked out', () => {
  const inputs = typed({ losses: [{ year: 2024, country: 'US', amount: 10000, leftAtStartOf: null }] });
  const earlier = sale({ at: '2025-03-02', currency: 'USD', realized: 10000 });
  const now = sale({ currency: 'RON', realized: 10000 });
  const rate = (currency: string) => (currency === 'RON' ? 1 : 4);
  const accounts = [account({ covered: [{ from: '2024-12-01', to: '2026-12-30' }] })];
  assert.equal(run({ accounts, trades: [earlier, now], inputs, rate }).totals.gainsTax, 1600);
  for (const [why, trades, rates] of [
    ['no rate', [earlier, now], (_: string, year: number) => (year === 2025 ? null : 4)],
    ['unknown result', [{ ...earlier, realized: null }, now], rate],
  ] as const) {
    const f = run({ accounts, trades: [...trades], inputs, rate: rates });
    assert.deepEqual([f.totals.gainsTax, f.carried[0].unknown, country(f, 'US').carryUnknown], [1600, true, true], why);
    assert.deepEqual(gap(f, 'carriedUnknown'), { code: 'carriedUnknown', years: [2025], countries: ['US'] }, why);
  }
});

test('the foreign tax allowed goes over the treaty rate by rounding alone', () => {
  const of = (withheld: number) => country(run({ dividends: [dividend({ gross: 1000, withheld })] }), 'US').dividends.credit;
  assert.deepEqual([of(100), of(100.01), of(101), of(99)], [100, 100.01, 100, 99]);
});

test('CASS counts dividends before foreign tax, and says when after would change the step', () => {
  const at = (other: number) => run({ dividends: [dividend({ gross: 1000, withheld: 100 })], inputs: typed({ otherIncome: [{ year: 2026, amount: other }] }) });
  assert.deepEqual([at(23350).cass.contribution, gap(at(23350), 'cassDividends')?.contribution], [2430, 0]);
  assert.equal(gap(at(25000), 'cassDividends'), undefined);
});

test('a fund sold in the last days of December counts this year, and is said not to be settled', () => {
  const at = (day: string) => gap(run({ trades: [sale({ form: 'etf', at: `${day}T10:00:00` })] }), 'lateFundSale')?.count;
  assert.deepEqual([at('2026-12-30'), at('2026-12-31')], [undefined, 1]);
});

test('a mismatch in an earlier year matters only when this year’s figure is worked out from it', () => {
  const old = [sell('a', -4, 100, 40, '2025-05-04T10:00:00'), sell('csv:a:1', -10, 106, 100, '2025-05-04T10:00:00')];
  const f = run({ accounts: [account({ source: 'typed' })], trades: [...old, sale({ at: '2026-03-02T10:00:00' })] });
  assert.equal(gap(f, 'tradesToCheck'), undefined);
});

const loss2024 = typed({ losses: [{ year: 2024, country: 'US', amount: 10000, leftAtStartOf: null }] });

test('a carried loss needs every earlier year it passes through covered whole', () => {
  const dec = account({ asOf: '2026-12-15', covered: [{ from: '2025-12-01', to: '2026-12-15' }] });
  const trades = [sale({ at: '2025-12-03T10:00:00', realized: 1, form: 'option', holding: 'ibkr:7' }), sale({ realized: 10000 })];
  const f = run({ accounts: [dec], trades, inputs: loss2024 });
  assert.deepEqual([f.totals.gainsTax, f.carried[0].unknown, country(f, 'US').carryUnknown], [1600, true, true]);
  assert.deepEqual(gap(f, 'carriedUnknown'), { code: 'carriedUnknown', years: [2025], countries: ['US'], uncovered: [2025] });
  // That year's statement settles it, and so does typing what was left later
  const statements = [{ from: '2024-12-01', to: '2025-12-31', trades: 0 }];
  assert.equal(run({ accounts: [dec], trades, inputs: { ...loss2024, statements } }).carried[0].unknown, undefined);
  const left = typed({ losses: [{ year: 2024, country: 'US', amount: 3000, leftAtStartOf: 2026 }] });
  const g = run({ accounts: [dec], trades, inputs: left });
  assert.deepEqual([g.carried[0].usedNow, gap(g, 'carriedUnknown')], [3000, undefined]);
  // A plain connection with the whole year and no old loss says nothing new
  const plain = run({ accounts: [account({ asOf: '2026-12-31' })], today: '2027-01-02', trades: [sale()] });
  assert.deepEqual([gap(plain, 'carriedUnknown'), gap(plain, 'carriedUnchecked'), gap(plain, 'tradesToCheck'), gap(plain, 'dividendsToCheck'), plain.answered], [undefined, undefined, undefined, undefined, []]);
});

const twice = (id: string, realized: number, at = '2026-03-02T10:00:00', more = {}) => sale({ id, qty: -10, price: 100, realized, at, ...more });

test('a mismatch in an earlier year that a carried loss rests on is shown, and the loss is not known', () => {
  const trades = [twice('o', 10000, '2025-03-03T10:00:00'), twice('csv:o:1', 2000, '2025-03-03T10:00:00'), sale({ realized: 10000 })];
  const both = account({ asOf: '2026-12-15', covered: [{ from: '2024-12-01', to: '2026-12-15' }] });
  const f = run({ accounts: [both], trades, inputs: loss2024 });
  assert.deepEqual([f.totals.gainsTax, f.carried[0].unknown], [1600, true]);
  assert.equal(gap(f, 'tradesToCheck')?.items[0].on, '2025-03-03');
  assert.deepEqual(gap(f, 'carriedUnknown')?.years, [2025]);
});

test('dividends from a file match the connection one to one, by country', () => {
  const loose = (code: string) => dividend({ id: `div:csv-${code}:2026-05-01:USD`, holding: `ibkr:csv-${code}`, paidOn: '2026-05-01', gross: 7, country: 'DK', name: code });
  const other = dividend({ paidOn: '2026-05-01', gross: 7, name: 'AAA' });
  assert.equal(run({ dividends: [loose('NOVOb'), loose('ORSTEDa'), other] }).totals.dividendsGross, 21);
  // The same country: one of the two is the connection's, and that is said
  const dk = dividend({ paidOn: '2026-05-01', gross: 7, country: 'DK', name: 'A COMPANY' });
  const f = run({ dividends: [loose('NOVOb'), loose('ORSTEDa'), dk] });
  assert.deepEqual([f.totals.dividendsGross, gap(f, 'dividendsToCheck')?.items.length], [14, 1]);
  const same = run({ dividends: [loose('NOVOb'), { ...dk, name: 'NOVOb' }] });
  assert.deepEqual([same.totals.dividendsGross, gap(same, 'dividendsToCheck')], [7, undefined]);
});

test('the same trade on two neighbouring days, whole hours apart, is counted once and shown to check', () => {
  const f = run({ trades: [twice('a', 10, '2026-03-03T01:00:00'), twice('csv:a:1', 10, '2026-03-02T20:00:00')] });
  assert.deepEqual([f.results.length, gap(f, 'tradesToCheck')?.items.length], [1, 1]);
  const apart = run({ trades: [twice('a', 10, '2026-03-03T01:10:00'), twice('csv:a:1', 10, '2026-03-02T20:00:00')] });
  assert.deepEqual([apart.results.length, gap(apart, 'tradesToCheck')], [2, undefined]);
});

test('a flagged pair can be settled either way, until one of the two changes', () => {
  const trades = [twice('a', 1199), twice('csv:a:1', 1150)];
  const first = run({ trades });
  const key = gap(first, 'tradesToCheck')!.items[0].key;
  assert.deepEqual([first.results.length, first.answered], [1, []]);
  const settled = (same: boolean, list = trades) => run({ trades: list, inputs: typed({ answers: [{ key, same }] }) });
  assert.deepEqual([settled(true).results.length, gap(settled(true), 'tradesToCheck'), settled(true).answered[0].same], [1, undefined, true]);
  assert.deepEqual([settled(false).results.length, gap(settled(false), 'tradesToCheck'), settled(false).answered[0].same], [2, undefined, false]);
  assert.equal(countedTrades(trades, [{ key, same: false }]).length, 2);
  assert.equal(resultsOf(trades, [account()], 'issuer', typed({ answers: [{ key, same: false }] })).length, 2);
  // One of the two changed, or went: the answer no longer applies
  assert.equal(gap(settled(false, [twice('a', 1200), trades[1]]), 'tradesToCheck')?.items.length, 1);
  assert.deepEqual(settled(false, [trades[0]]).answered, []);
});

test('a flagged dividend can be settled either way', () => {
  const dividends = [
    dividend({ id: 'div:csv-AAA:2026-05-01:USD', holding: 'ibkr:csv-AAA', paidOn: '2026-05-01', gross: 7, name: 'AAA' }),
    dividend({ paidOn: '2026-05-01', gross: 7, name: 'A COMPANY' }),
  ];
  const key = gap(run({ dividends }), 'dividendsToCheck')!.items[0].key;
  for (const [same, gross] of [[true, 7], [false, 14]] as const) {
    const f = run({ dividends, inputs: typed({ answers: [{ key, same }] }) });
    assert.deepEqual([f.totals.dividendsGross, gap(f, 'dividendsToCheck'), f.answered.map((a) => [a.what, a.same])], [gross, undefined, [['dividend', same]]]);
  }
});
