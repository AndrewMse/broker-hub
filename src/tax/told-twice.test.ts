import assert from 'node:assert/strict';
import test from 'node:test';
import type { RealTaxYear, TaxGap } from '../api/types.ts';
import { memoryDatabase } from '../book/memory-db.ts';
import { createSavedBook } from '../book/sql-book.ts';
import type { BookAccount, BookTrade } from '../book/types.ts';
import { statement } from '../brokers/ibkr/fixtures.ts';
import { readStatement } from '../brokers/ibkr/statement.ts';
import { readXml } from '../brokers/xml.ts';
import { correctionLine, describeGap } from '../components/tax/presentation.ts';
import { checkCopy, makeCopy } from '../copies/format.ts';
import { dividend, holding, sale } from './fixtures.ts';
import { createTaxService } from './service.ts';
import { readActivityStatement } from './statement.ts';
import { createTaxStore } from './store.ts';

/** What the connection and added files say together, through the saved book */

const now = () => new Date('2027-03-01T12:00:00Z');

async function setup() {
  const { db } = memoryDatabase();
  const book = createSavedBook(db, now);
  const store = createTaxStore(db);
  const tax = createTaxService({
    book, store: () => store, now, changed: async () => {},
    prices: { leiFor: async () => ({ ok: true, value: { average: 1 } }) } as never,
    addHistory: (trades, dividends, asOf) => book.addHistory({ broker: 'ibkr', source: 'typed', asOf, cash: [], holdings: [] }, trades, dividends),
  });
  await tax.setOtherIncome(2026, 0);
  const add = async (text: string) => {
    const preview = await tax.previewStatement(text);
    await tax.saveStatement(preview);
    return preview;
  };
  const year = async (y = 2026) => known(await tax.year(y, 'issuer'));
  return { book, tax, add, year };
}
const known = (year: RealTaxYear) => {
  assert.ok(year.kind === 'real' && year.known);
  return year;
};
type Year = ReturnType<typeof known>;
const gap = <C extends TaxGap['code']>(year: Year, code: C) => year.gaps.find((g) => g.code === code) as Extract<TaxGap, { code: C }> | undefined;
const connected = (from = '2025-01-01', more: Partial<BookAccount> = {}): BookAccount => ({
  broker: 'ibkr', source: 'connected', asOf: '2026-12-31', covered: [{ from, to: '2026-12-31' }], cash: [], holdings: [], ...more,
});

const head = 'Trades,Header,DataDiscriminator,Asset Category,Currency,Symbol,Date/Time,Quantity,T. Price,Comm/Fee,Realized P/L,Code';
const line = (at: string, qty: number, price: number, result: number, { code = 'C', symbol = 'AAPL', currency = 'USD', category = 'Stocks' } = {}) =>
  `Trades,Data,Order,${category},${currency},${symbol},"${at}",${qty},${price},0,${result},${code}`;
const about = ['Stocks,AAPL,APPLE INC,1,US0378331005,,COMMON'];
const csv = (period: string, rows: string[], info = about, more: string[] = []) =>
  ['Statement,Header,Field Name,Field Value', 'Statement,Data,Title,Activity Statement', `Statement,Data,Period,"${period}"`, head, ...rows,
    'Financial Instrument Information,Header,Asset Category,Symbol,Description,Conid,Security ID,Listing Exch,Type', ...info.map((i) => `Financial Instrument Information,Data,${i}`), ...more].join('\n');
const all = (year: number) => `January 1, ${year} - December 31, ${year}`;

const option = { underlying: 'ibkr:1', code: null, symbol: 'AAPL', kind: 'put' as const, strike: 100, expiry: '2026-03-20', multiplier: 100 };
const put = (id: string, at: string, qty: number, price: number, more: Partial<BookTrade> = {}) => sale({ id, at, qty, price, realized: 0, holding: 'ibkr:7', form: 'option', option, ...more });
/** A put sold for 300, assigned: 100 shares bought at 100 and sold at 110 */
const assigned = [
  put('1', '2026-03-03T10:00:00', -1, 3),
  put('2', '2026-03-20T16:20:00', 1, 0, { how: 'assigned' }),
  sale({ id: '3', at: '2026-03-20T16:20:00', qty: 100, price: 100, realized: 0, how: 'assigned' }),
  sale({ id: '4', at: '2026-04-20T10:00:00', qty: -100, price: 110, realized: 1300 }),
];

test('the money of an assigned option counts once, with the shares', async () => {
  const { book, year } = await setup();
  await book.save(connected(), assigned);
  const f = await year();
  assert.deepEqual(f.results.map((r) => [r.amount, r.basis]), [[1300, 'average']]);
  assert.deepEqual([gap(f, 'brokerFigures'), gap(f, 'assignedPremium'), gap(f, 'assignedAlone')], [undefined, undefined, undefined]);
});

test('an assigned call adds to what the shares were sold for, an exercised one to their cost', async () => {
  const { book, year } = await setup();
  const call = { ...option, kind: 'call' as const };
  await book.save(connected(), [
    // Bought for 250 and exercised
    put('1', '2026-03-03T10:00:00', 1, 2.5, { option: call }),
    put('2', '2026-03-20T16:20:00', -1, 0, { option: call, how: 'exercised' }),
    sale({ id: '3', at: '2026-03-20T16:20:00', qty: 100, price: 100, realized: 0, how: 'exercised' }),
    // Sold for 200 less a fee of 1, and assigned
    put('4', '2026-04-03T10:00:00', -1, 2, { holding: 'ibkr:8', fee: 1, option: { ...call, strike: 105 } }),
    put('5', '2026-04-20T16:20:00', 1, 0, { holding: 'ibkr:8', option: { ...call, strike: 105 }, how: 'assigned' }),
    sale({ id: '6', at: '2026-04-20T16:20:00', qty: -100, price: 105, realized: 449, how: 'assigned' }),
  ]);
  assert.deepEqual((await year()).results.map((r) => [r.amount, r.basis]), [[449, 'average']]);
});

test('an assignment that can’t be tied to its option leaves the broker’s own result, and says so', async () => {
  for (const [why, trades] of [
    // As trades were saved before the details were kept
    ['no details', assigned.map(({ option: _, how: __, ...t }) => t)],
    ['the option’s sale is missing', assigned.slice(1)],
    ['other shares than it delivers', assigned.map((t) => (t.id === '3' ? { ...t, qty: 40 } : t.id === '4' ? { ...t, qty: -40 } : t))],
  ] as const) {
    const { book, year } = await setup();
    await book.save(connected(), [...trades]);
    const f = await year();
    assert.deepEqual(f.results.map((r) => [r.amount, r.basis]), [[1300, 'broker']], why);
    assert.deepEqual(gap(f, 'brokerFigures'), { code: 'brokerFigures', count: 1, assigned: 1 }, why);
  }
  const { book, year } = await setup();
  await book.save(connected(), assigned.slice(0, 2));
  const f = await year();
  assert.deepEqual([gap(f, 'assignedAlone')?.count, f.cass.certainty], [1, 'unknown']);
});

test('a premium of another year than the shares’ sale is said not to be settled', async () => {
  const { book, year } = await setup();
  await book.save(connected('2024-12-01'), assigned.map((t) => (t.id === '4' ? t : { ...t, at: t.at.replace('2026', '2025') })));
  assert.deepEqual((await year()).results.map((r) => r.amount), [1300]);
  assert.ok(gap(await year(), 'assignedPremium') && gap(await year(2025), 'assignedPremium'));
});

test('a file reads the trade codes and what an option is on', () => {
  const info = [
    'Financial Instrument Information,Header,Asset Category,Symbol,Description,Conid,Underlying,Listing Exch,Multiplier,Expiry,Type,Strike',
    'Financial Instrument Information,Data,Equity and Index Options,AAPL 20MAR26 100 P,PUT,7,AAPL,CBOE,100,2026-03-20,P,100',
    'Financial Instrument Information,Data,Equity and Index Options,AAPL 17APR26 105 C,CALL,8,AAPL,CBOE,100,,,',
  ];
  const on = (symbol: string) => ({ symbol, category: 'Equity and Index Options' });
  const { trades } = readActivityStatement(csv(all(2026), [
    line('2026-03-20, 16:20:00', 1, 0, 0, { ...on('AAPL 20MAR26 100 P'), code: 'A;C' }),
    line('2026-03-20, 16:20:00', 100, 100, 0, { code: 'A;O' }),
    line('2026-04-17, 16:20:00', 1, 0, 150, { ...on('AAPL 17APR26 105 C'), code: 'C;Ep' }),
    line('2026-04-20, 10:00:00', 1, 100, 0, { code: 'O;P' }),
  ], about, info));
  assert.deepEqual(trades.map((t) => t.how), ['assigned', 'assigned', 'expired', undefined]);
  assert.deepEqual(trades[0].option, option);
  assert.deepEqual(trades[2].option, { ...option, kind: 'call', strike: 105, expiry: '2026-04-17' });
});

const day = 'dateTime="20261015;202000"';
const paid = `<CashTransaction type="Dividends" conid="1" symbol="ACME" isin="US0000000001" currency="USD" amount="1000" ${day} description="ACME Cash Dividend USD 1.2 per Share (Ordinary Dividend)" />`;
const taken = (amount: number, booked: string) =>
  `<CashTransaction type="Withholding Tax" conid="1" symbol="ACME" isin="US0000000001" currency="USD" amount="${amount}" ${day} ${booked && `reportDate="${booked}"`} description="ACME Cash Dividend USD 1.2 per Share - US Tax" />`;
const report = (rows: string[], from: string, to: string) =>
  readStatement(readXml(statement({ OpenPositions: [], Trades: [], CashTransactions: rows }, to).replace('fromDate="20260101"', `fromDate="${from}"`))!)!;

test('a later report with only a tax correction changes the saved dividend, once', async () => {
  for (const booked of ['20270215', '']) {
    const { book, year } = await setup();
    const first = report([paid, taken(-100, booked && '20261015')], '20250101', '20261231');
    const correction = report([taken(100, booked), taken(-90, booked)], '20270101', '20270219');
    for (const { account, trades, dividends } of [first, correction, correction, first]) await book.save(account, trades, dividends);
    const f = await year();
    assert.deepEqual([f.totals.dividendsGross, f.totals.withheld, gap(f, 'dividendsUnclear')], [1000, 90, undefined]);
    // A copy keeps the rows, so that a restored book still knows what it has
    const saved = await book.everything();
    await book.replace(checkCopy(makeCopy(saved, now().toISOString(), {}, []), []).book);
    await book.save(correction.account, [], correction.dividends);
    assert.equal((await year()).totals.withheld, 90);
  }
});

test('the correction first, and the payment from an older file after it', async () => {
  const { book, add, year } = await setup();
  const correction = report([taken(100, '20270215'), taken(-90, '20270215')], '20270101', '20270219');
  await book.save(correction.account, [], correction.dividends);
  assert.equal(gap(await year(), 'dividendsUnclear')?.items.length, 1);
  await add(csv(all(2026), [], ['Stocks,ACME,ACME,1,US0000000009,,COMMON'], [
    'Dividends,Header,Currency,Date,Description,Amount', 'Dividends,Data,USD,2026-10-15,ACME(US0000000009) Cash Dividend,1000',
    'Withholding Tax,Header,Currency,Date,Description,Amount', 'Withholding Tax,Data,USD,2026-10-15,ACME(US0000000009) Cash Dividend - US Tax,-100',
  ]));
  const f = await year();
  assert.deepEqual([f.totals.dividendsGross, f.totals.withheld, gap(f, 'dividendsUnclear')], [1000, 90, undefined]);
});

const corrected = csv('January 1, 2027 - February 28, 2027', [], about, [
  'Withholding Tax,Header,Currency,Date,Description,Amount',
  'Withholding Tax,Data,USD,2026-06-01,AAPL(US0378331005) Cash Dividend USD 1 per Share - US Tax,300',
  'Withholding Tax,Data,USD,2026-06-01,AAPL(US0378331005) Cash Dividend USD 1 per Share - US Tax,-100',
]);

test('a file’s correction changes the saved dividend, and adding it again changes nothing', async () => {
  const { book, add, year } = await setup();
  const span = { from: '2026-01-01', to: '2026-12-31' };
  const saved = dividend({ id: 'div:1:2026-06-01:USD', gross: 1000, withheld: 300, rows: [{ gross: 1000, withheld: 0, ...span }, { gross: 0, withheld: 300, ...span }] });
  await book.save(connected(), [], [saved]);
  const preview = await add(corrected);
  assert.deepEqual([preview.corrections.length, preview.dividendsAlreadyThere], [1, 0]);
  assert.equal(correctionLine(preview.corrections[0].before, preview.corrections[0].after), '1 June 2026: tax withheld 300 becomes 100 USD.');
  const again = await add(corrected);
  assert.deepEqual([again.newDividends, again.dividendsAlreadyThere], [[], 1]);
  const f = await year();
  assert.deepEqual([f.totals.dividendsGross, f.totals.withheld, gap(f, 'dividendsUnclear')], [1000, 100, undefined]);
});

test('a correction of a dividend saved without its rows may be counted already, and that is shown', async () => {
  const { book, add, year } = await setup();
  await book.save(connected(), [], [dividend({ id: 'div:1:2026-06-01:USD', gross: 1000, withheld: 300 })]);
  await add(corrected);
  const f = await year();
  assert.deepEqual([f.totals.dividendsGross, gap(f, 'dividendsUnclear')?.items.length, f.cass.certainty], [1000, 1, 'unknown']);
  // The year's own statement settles it
  await add(csv(all(2026), [], about, [
    'Dividends,Header,Currency,Date,Description,Amount', 'Dividends,Data,USD,2026-06-01,AAPL(US0378331005) Cash Dividend,1000',
    'Withholding Tax,Header,Currency,Date,Description,Amount', 'Withholding Tax,Data,USD,2026-06-01,AAPL(US0378331005) Cash Dividend - US Tax,-300',
  ]));
  assert.deepEqual([(await year()).totals.withheld, gap(await year(), 'dividendsUnclear')], [100, undefined]);
});

test('trades that add up don’t prove the average price when a year between them is missing', async () => {
  const { book, add, year } = await setup();
  // 2025, which isn't here: 10 bought at 200 and 10 sold at 210
  await book.save(connected('2025-12-01'), [sale({ id: '1', at: '2026-03-03T10:00:00', qty: -10, price: 220, realized: 200 })]);
  await add(csv(all(2024), [line('2024-03-02, 10:00:00', 10, 100, 0)]));
  const f = await year();
  assert.deepEqual(f.results.map((r) => [r.amount, r.basis]), [[200, 'broker']]);
  assert.match(describeGap(gap(f, 'brokerFigures')!), /because the full purchase history is missing/);
  await add(csv(all(2025), [line('2025-03-02, 10:00:00', 10, 200, 0), line('2025-04-02, 10:00:00', -10, 210, 1100)]));
  assert.deepEqual((await year()).results.map((r) => [r.amount, r.basis]), [[700, 'average']]);
});

test('a year isn’t whole without the last days of the one before, whose share sales count in it', async () => {
  const { book, add, year } = await setup();
  await book.save(connected('2026-01-01'), [sale({ id: '1', at: '2026-03-03T10:00:00', qty: -10, price: 220, realized: 1000 })]);
  const f = await year();
  const missing = gap(f, 'coverage')!;
  assert.deepEqual([missing.status, missing.late, f.cass.certainty], ['part', { from: '2025-12-30', to: '2025-12-31' }, 'unknown']);
  assert.match(describeGap(missing), /last days of 2025 count in 2026.*30 December 2025 to 31 December 2025\. Add the statement for 2025/);
  await add(csv(all(2025), [line('2025-12-31, 10:00:00', -10, 500, 5000)]));
  const whole = await year();
  assert.deepEqual([gap(whole, 'coverage')?.status, whole.totals.net], ['whole', 6000]);
  // In Europe payment takes two days, so the day before is needed too, whatever is held
  const other = await setup();
  await other.book.save(connected('2025-12-31'));
  assert.deepEqual(gap(await other.year(), 'coverage')?.late, { from: '2025-12-30', to: '2025-12-30' });
});

test('one trade on two neighbouring days: in parts, or with clocks a few seconds apart', async () => {
  const at = (id: string, when: string, qty: number) => sale({ id, at: when, qty, price: 100, realized: qty * -100 });
  for (const [why, parts] of [
    ['parts', [at('1', '2026-03-03T01:00:00', -4), at('2', '2026-03-03T01:00:30', -6)]],
    ['seconds', [at('1', '2026-03-03T01:00:03', -10)]],
    ['seconds before', [at('1', '2026-03-03T00:59:20', -10)]],
    ['parts on both sides of midnight', [at('1', '2026-03-02T23:59:30', -4), at('2', '2026-03-03T00:00:10', -6)]],
  ] as const) {
    const { book, add, tax, year } = await setup();
    await book.save(connected(), [...parts]);
    await add(csv(all(2026), [line(why === 'parts on both sides of midnight' ? '2026-03-02, 23:59:30' : '2026-03-02, 20:00:00', -10, 100, 1000)]));
    const f = await year();
    const pairs = gap(f, 'tradesToCheck')?.items ?? [];
    assert.deepEqual([f.totals.net, pairs.length], [1000, 1], why);
    await tax.settle(pairs[0].key, false);
    assert.equal((await year()).totals.net, 2000, why);
  }
  // Ten minutes off is another trade
  const { book, add, year } = await setup();
  await book.save(connected(), [at('1', '2026-03-03T01:10:00', -10)]);
  await add(csv(all(2026), [line('2026-03-02, 20:00:00', -10, 100, 1000)]));
  assert.deepEqual([(await year()).totals.net, gap(await year(), 'tradesToCheck')], [2000, undefined]);
});

test('one symbol for two listings, or for a share and a CFD, is told apart or counted as unreadable', async () => {
  const sales = [line('2026-03-03, 10:00:00', -10, 100, 1000, { symbol: 'VOD', currency: 'GBP' }), line('2026-04-03, 10:00:00', -1, 100, 10, { symbol: 'VOD' })];
  const listings = (a: string, b: string) => [`Stocks,VOD,VODAFONE PLC,11,GB00BH4HKS39,${a},COMMON`, `Stocks,VOD,VODAFONE ADR,12,US92857W3088,${b},ADR`];
  const read = (info: string[], rows = sales) => readActivityStatement(csv(all(2026), rows, info));
  const told = read(listings('LSE', 'NASDAQ'));
  assert.deepEqual([told.trades.map((t) => [t.holding, t.country]), told.skipped.unreadable], [[['ibkr:11', 'GB'], ['ibkr:12', 'US']], 0]);
  assert.deepEqual([read(listings('', '')).trades.length, read(listings('', '')).skipped.unreadable], [0, 2]);

  const both = read([...about, 'CFDs,AAPL,APPLE INC,2,,,'], [line('2026-03-03, 10:00:00', -10, 100, 1000), line('2026-04-03, 10:00:00', -1, 100, 10, { category: 'CFDs' })]);
  assert.deepEqual(both.trades.map((t) => [t.holding, t.form]), [['ibkr:1', 'share'], ['ibkr:2', 'cfd']]);

  // Rows that couldn't be read are shown even where the connection covers the year
  const { book, add, year } = await setup();
  await book.save(connected());
  await add(csv(all(2026), sales, listings('', '')));
  assert.deepEqual([gap(await year(), 'coverage')?.status, gap(await year(), 'coverage')?.unreadable], ['whole', 2]);
  assert.match(describeGap(gap(await year(), 'coverage')!), /2 rows of an added statement couldn’t be read/);
});

test('eToro’s owned and borrowed positions in one thing keep their own types', async () => {
  const closed = (id: string, form: 'cfd' | 'crypto', realized: number, at: string) => sale({ id, form, realized, at, broker: 'etoro', holding: 'etoro:100', country: null });
  for (const trades of [
    [closed('1', 'cfd', -1000, '2026-02-02T10:00:00Z'), closed('2', 'crypto', 1000, '2026-03-02T10:00:00Z')],
    [closed('1', 'crypto', 1000, '2026-02-02T10:00:00Z'), closed('2', 'cfd', -1000, '2026-03-02T10:00:00Z')],
  ]) {
    const { book, year } = await setup();
    await book.save(connected('2025-01-01', { broker: 'etoro' }), trades);
    const f = await year();
    assert.deepEqual([f.crypto.tax, f.countries.map((c) => [c.country, c.newLoss])], [160, [['CY', 1000]]]);
  }
});

test('a cancellation takes back the trade before it, never a later one', async () => {
  for (const id of ['1:cancel', '9:cancel']) {
    const { book, year } = await setup();
    await book.save(connected(), [
      sale({ id: '1', at: '2026-03-03T10:00:00', qty: -5, realized: 1000 }),
      sale({ id, at: '2026-03-03T10:05:00', qty: 5, realized: -1000 }),
      sale({ id: '2', at: '2026-03-03T15:00:00', qty: -5, realized: 200 }),
    ]);
    assert.deepEqual((await year()).results.map((r) => r.amount), [200]);
  }
});

test('bought and sold on one day without times: no guess at the order when it matters', async () => {
  const trades = (price: number) => [
    sale({ id: '1', at: '2026-01-05', qty: 10, price: 100, realized: 0 }), sale({ id: '2', at: '2026-03-05', qty: -10, price: 150, realized: 500 }),
    sale({ id: '3', at: '2026-03-05', qty: 10, price, realized: 0 }),
  ];
  const held = { holdings: [holding({ qty: 10 })] };
  const { book, year } = await setup();
  await book.save(connected('2025-01-01', held), trades(200));
  const f = await year();
  assert.deepEqual(f.results.map((r) => [r.amount, r.basis]), [[500, 'broker']]);
  assert.match(describeGap(gap(f, 'brokerFigures')!), /^1 sale uses the broker’s own gain or loss, because it isn’t known whether you bought or sold first that day\./);
  // At the price already paid, the order changes nothing
  const same = await setup();
  await same.book.save(connected('2025-01-01', held), trades(100));
  assert.deepEqual((await same.year()).results.map((r) => [r.amount, r.basis]), [[500, 'average']]);
});

const quiet = (more: string[] = []) =>
  ['Statement,Header,Field Name,Field Value', 'Statement,Data,Title,Activity Statement', `Statement,Data,Period,"${all(2025)}"`, 'Cash Report,Header,Currency Summary,Currency,Total,Securities,Futures', ...more].join('\n');

test('a statement for a year without trades is accepted, and covers it', async () => {
  const { book, add, year } = await setup();
  await book.save(connected('2026-01-01'));
  assert.equal(gap(await year(), 'coverage')?.status, 'part');
  await add(quiet(['Cash Report,Data,Starting Cash,Base Currency Summary,5,5,0']));
  assert.equal(gap(await year(), 'coverage')?.status, 'whole');
  // One that had trades but doesn't list them is no quiet year
  assert.throws(() => readActivityStatement(quiet(['Cash Report,Data,Trades (Sales),Base Currency Summary,5,5,0'])), /without its trades/);
  assert.throws(() => readActivityStatement(quiet(['Cash Report,Data,Dividends,Base Currency Summary,5,5,0'])), /without its dividends/);
  assert.throws(() => readActivityStatement(quiet().replace('Activity Statement', 'Realized Summary')), /doesn’t look like/);
});

test('a closed option alone doesn’t say that the purchase history is missing', async () => {
  const { book, year } = await setup();
  await book.save(connected(), [put('1', '2026-03-03T10:00:00', -1, 3), put('2', '2026-03-20T16:20:00', 1, 0, { realized: 300, how: 'expired' })]);
  const f = await year();
  assert.deepEqual([f.totals.net, gap(f, 'brokerFigures')], [300, undefined]);
});

const whole = (qty: number, price: number) => connected('2025-12-01', { holdings: qty ? [holding({ qty, lots: [{ boughtOn: '2026-09-01', qty, price }] })] : [] });

test('two splits that undo each other leave the broker’s own result', async () => {
  const { book, year } = await setup();
  // 100 bought at 100; two for one; 100 sold at 60; 100 bought at 80; one for two
  await book.save(whole(100, 130), [
    sale({ id: '1', at: '2026-01-05T15:00:00', qty: 100, price: 100, realized: 0 }),
    sale({ id: '2', at: '2026-06-15T15:00:00', qty: -100, price: 60, realized: 1000 }),
    sale({ id: '3', at: '2026-09-01T15:00:00', qty: 100, price: 80, realized: 0 }),
  ]);
  const f = await year();
  assert.deepEqual([f.totals.net, f.totals.gainsTax, gap(f, 'brokerFigures')], [1000, 160, { code: 'brokerFigures', count: 1, differs: 1 }]);
  assert.match(describeGap(gap(f, 'brokerFigures')!), /doesn’t follow from your trades alone\. A share split can do that/);
});

test('without the broker’s result, only what it says the rest has cost can prove the average', async () => {
  for (const [cost, basis] of [[80, 'average'], [130, 'broker']] as const) {
    const { book, year } = await setup();
    await book.save(whole(100, cost), [
      sale({ id: '1', at: '2026-01-05T15:00:00', qty: 100, price: 100, realized: 0 }),
      sale({ id: '2', at: '2026-06-15T15:00:00', qty: -100, price: 60, realized: null }),
      sale({ id: '3', at: '2026-09-01T15:00:00', qty: 100, price: 80, realized: 0 }),
    ]);
    const f = await year();
    assert.deepEqual([f.results[0].amount, f.results[0].basis, !!gap(f, 'unknownResult')], [basis === 'average' ? -4000 : null, basis, basis === 'broker']);
  }
});

test('a day without times that can have gone short uses the broker’s results', async () => {
  const day = (sold: number, bought: number) => [
    sale({ id: '1', at: '2026-02-02T12:00:00', qty: 5, price: 100, realized: 0 }),
    sale({ id: '2', at: '2026-06-15', qty: -10, price: 175, realized: sold }),
    sale({ id: '3', at: '2026-06-15', qty: 10, price: 200, realized: bought }),
  ];
  const short = await setup();
  await short.book.save(whole(5, 200), day(375, -125));
  const f = await short.year();
  assert.deepEqual([f.totals.net, gap(f, 'brokerFigures')], [250, { code: 'brokerFigures', count: 2, order: 2 }]);
  // The purchase made nothing, so it came first
  const long = await setup();
  await long.book.save(whole(5, 200), day(250, 0));
  const g = await long.year();
  assert.deepEqual(g.results.map((r) => [Math.round(r.amount! * 100) / 100, r.basis]), [[83.33, 'average']]);
});

test('a cancellation that fits two trades with different results is a gap, not a guess', async () => {
  const { book, year } = await setup();
  const sold = (id: string, realized: number) => put(id, '2026-06-15', -1, 2, { realized });
  await book.save(connected('2025-12-01'), [sold('1', 100), sold('2', 400), put('9:cancel', '2026-06-16', 1, 2, { realized: 0 })]);
  const f = await year();
  assert.deepEqual([gap(f, 'cancelUnclear')?.items.length, f.cass.certainty, f.partial.gains], [1, 'unknown', true]);
  assert.match(describeGap(gap(f, 'cancelUnclear')!), /cancelled a trade, but it isn’t clear which: 1 at 2 USD, cancelled 16 June 2026/);
});

test('what was closed for exactly nothing is listed with 0', async () => {
  const { book, year } = await setup();
  await book.save(connected('2025-12-01', { holdings: [holding({ id: 'ibkr:4', qty: -5, lots: [] })] }), [
    put('1', '2026-07-01T15:00:00', -1, 3), put('2', '2026-08-01T15:00:00', 1, 3),
    // Sold short and bought back
    sale({ id: '3', holding: 'ibkr:2', at: '2026-07-01T15:00:00', qty: -5, price: 10, realized: 0 }), sale({ id: '4', holding: 'ibkr:2', at: '2026-08-02T15:00:00', qty: 5, price: 10, realized: 0 }),
    // Opened in another year, which isn't here: the broker says it closes
    sale({ id: '5', holding: 'ibkr:3', at: '2026-08-03T15:00:00', qty: 5, price: 10, realized: 0, closes: true }),
    // Only opened
    sale({ id: '6', holding: 'ibkr:4', at: '2026-08-04T15:00:00', qty: -5, price: 10, realized: 0 }),
  ]);
  assert.deepEqual((await year()).results.map((r) => [r.holding, r.lei]), [['ibkr:3', 0], ['ibkr:2', 0], ['ibkr:7', 0]]);
  const { trades } = readActivityStatement(csv(all(2026), [line('2026-03-02, 10:00:00', -10, 200, 0, { code: 'C;P' }), line('2026-03-03, 10:00:00', 10, 200, 0, { code: 'O' })]));
  assert.deepEqual(trades.map((t) => t.closes), [true, undefined]);
});
