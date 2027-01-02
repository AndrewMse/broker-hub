import assert from 'node:assert/strict';
import test from 'node:test';
import { memoryDatabase } from '../book/memory-db.ts';
import { createSavedBook } from '../book/sql-book.ts';
import type { BookTrade } from '../book/types.ts';
import { declarationTotals, taxHeadline } from '../components/tax/presentation.ts';
import { checkCopy, makeCopy } from '../copies/format.ts';
import { closeLoss } from './close-loss.ts';
import { account, file, holding, sale, yearData } from './fixtures.ts';
import { createTaxService } from './service.ts';
import { createTaxStore } from './store.ts';
import { averagePrice } from './trades.ts';
import { computeYear } from './year.ts';

const now = () => new Date('2027-02-01T12:00:00Z');
const complete = account({ asOf: '2026-12-31', covered: [{ from: '2025-12-01', to: '2026-12-31' }] });
const compute = (over: Parameters<typeof yearData>[0]) => computeYear(yearData({ accounts: [complete], today: '2027-02-01', ...over }))!;

function testBook() {
  const { db } = memoryDatabase();
  const book = createSavedBook(db, now);
  const store = createTaxStore(db);
  const tax = createTaxService({
    book, store: () => store, now, changed: async () => {},
    prices: {
      leiFor: async () => ({ ok: true, value: { average: 1, from: '2026-01-01', to: '2026-12-31' } }),
      quote: async () => ({ ok: false, problem: 'offline' }),
      facts: async () => ({ ok: false, problem: 'offline' }),
      rate: async () => ({ ok: false, problem: 'offline' }),
    },
    addHistory: (trades, dividends, asOf) => book.addHistory({ broker: 'ibkr', source: 'typed', asOf, cash: [], holdings: [] }, trades, dividends),
  });
  return { book, tax };
}

async function view(trades: BookTrade[]) {
  const { book, tax } = testBook();
  await book.save(complete, trades);
  await tax.setOtherIncome(2026, 0);
  const year = await tax.year(2026, 'issuer');
  assert.ok(year.known);
  return year;
}

test('a cancelled trade’s possible statement copy stays provisional throughout the tax figures', async () => {
  const sold = sale({ id: '1', at: '2026-06-16T03:10:20', qty: -1, price: 4, form: 'option' });
  const copy = { ...sold, id: 'csv:1', at: '2026-06-15T23:10:00' };
  const undo = { ...sold, id: '1:cancel', at: '2026-06-16T07:00:00', qty: 1, realized: -100 };
  for (const trades of [[copy, sold, undo], [sold, undo, copy]]) {
    const year = await view(trades);
    assert.deepEqual(year.results.map((r) => r.lei), [100]);
    assert.equal(taxHeadline(year).value, 'Not final');
    assert.equal(declarationTotals(year).tax.value, 'Unknown');
    assert.equal(year.cass.certainty, 'unknown');
    const pair = year.gaps.flatMap((g) => (g.code === 'tradesToCheck' ? g.items : []))[0];
    for (const [same, left] of [[true, []], [false, [100]]] as const) {
      const settled = compute({ trades, inputs: { ...yearData().inputs, answers: [{ key: pair.key, same }] } });
      assert.deepEqual([settled.results.map((r) => r.lei), settled.cass.certainty, settled.answered.map((a) => a.key)], [left, 'estimate', [pair.key]]);
    }
  }
});

test('a zero-price option close with a close mark stays in the results', async () => {
  const open = sale({ at: '2026-08-04T13:00:00', qty: -1, price: 0.01, fee: 1, realized: 0, form: 'option' });
  const close = sale({ at: '2026-09-18T13:00:00', qty: 1, price: 0, realized: 0, form: 'option', closes: true });
  for (const how of [undefined, 'expired'] as const) {
    const year = await view([open, { ...close, how }]);
    assert.deepEqual(year.results.map((r) => r.lei), [0]);
    assert.equal(taxHeadline(year).value, '0 lei');
  }
  for (const how of ['assigned', 'exercised'] as const) {
    const year = compute({ trades: [open, { ...close, how }] });
    assert.deepEqual(year.results, []);
    assert.ok(year.gaps.some((g) => g.code === 'assignedAlone'));
  }
});

test('a close with no code for how it ended, and money left in the option, isn’t taken for even', () => {
  // A report without codes: the premium of 200 went into shares that aren't here
  const open = sale({ at: '2026-08-04T13:00:00', qty: -1, price: 2, realized: 0, form: 'option' });
  const close = sale({ at: '2026-09-18T13:00:00', qty: 1, price: 0, realized: 0, form: 'option', closes: true });
  const year = compute({ trades: [open, close] });
  assert.deepEqual(year.results, []);
  assert.ok(year.gaps.some((g) => g.code === 'assignedAlone'));
});

test('reimporting a statement after restoring a legacy copy saves its missing close mark', async () => {
  const { book, tax } = testBook();
  const csv = file.replace('January 1, 2026 - December 24, 2026', 'December 1, 2025 - December 31, 2026')
    .replace('"1,199",0,C', '0,0,C')
    .split('\n').filter((line) => !line.startsWith('Trades,Data,Order,Stocks,USD,AAPL,"2026-02-02')).join('\n');
  const add = async () => tax.saveStatement(await tax.previewStatement(csv));
  await add();
  const saved = await book.everything();
  const marked = saved.trades.find((t) => t.closes);
  assert.ok(marked);
  const legacy = { ...saved, trades: saved.trades.map(({ closes: _, ...t }) => t) };
  await book.replace(checkCopy(makeCopy(legacy, now().toISOString(), {}, []), []).book);
  assert.equal((await book.everything()).trades.find((t) => t.id === marked.id)?.closes, undefined);

  const again = await tax.previewStatement(csv);
  assert.deepEqual([again.newTrades.length, again.completed.map((t) => t.id)], [0, [marked.id]]);
  await add();
  const restored = await book.everything();
  assert.deepEqual(restored.trades, saved.trades);
  assert.ok(compute({ accounts: restored.accounts, trades: restored.trades }).results.some((r) => r.holding === marked.holding && r.lei === 0));
  assert.equal((await tax.previewStatement(csv)).newTrades.length, 0);
});

test('a documented opening short and buyback produce a firm gain, net of both fees', async () => {
  const open = sale({ at: '2026-02-05T12:30:00', qty: -10, price: 150, fee: 2, realized: 0 });
  const cover = sale({ at: '2026-05-05T12:30:00', qty: 10, price: 100, fee: 2, realized: 496 });
  const year = await view([cover, open]);
  assert.deepEqual(year.results.map((r) => [r.on, r.lei, r.basis]), [['2026-05-05', 496, 'average']]);
  assert.equal(taxHeadline(year).value, '79 lei');
  assert.equal(declarationTotals(year).tax.value, '79 lei');
  assert.ok(!year.gaps.some((g) => g.code === 'brokerFigures'));

  for (const trades of [[cover], [open, { ...cover, realized: 450 }]]) {
    assert.equal(taxHeadline(await view(trades)).value, 'Not final');
  }
});

test('sold short at two prices, the broker’s own result stands and isn’t final', () => {
  const trades = [
    sale({ at: '2026-02-02', qty: -10, price: 150, fee: 10, realized: 0 }),
    sale({ at: '2026-02-03', qty: -10, price: 130, fee: 10, realized: 0 }),
    sale({ at: '2026-02-04', qty: 10, price: 100, fee: 10, realized: 480 }),
  ];
  const held = holding({
    qty: -10, lots: [{ boughtOn: '2026-02-03', qty: -10, price: 129 }],
    stated: { price: 160, on: '2026-12-30' },
  });
  const accounts = [{ ...complete, holdings: [held] }];
  const year = compute({ trades, accounts });
  assert.deepEqual(year.results.map((r) => [r.lei, r.basis]), [[480, 'broker']]);
  assert.deepEqual(year.gaps.find((g) => g.code === 'brokerFigures'), { code: 'brokerFigures', count: 1, short: 1 });
  assert.equal(averagePrice(trades, accounts, yearData().inputs, held), null);
  const market = { quotes: new Map(), rates: new Map(), facts: new Map(), unreached: false };
  const close = closeLoss(yearData({ trades, accounts, today: '2026-12-31' }), market, new Date('2026-12-31T15:00:00Z'))!;
  assert.deepEqual(close.positions.map((p) => [p.loss, p.basis]), [[310, 'broker']]);

  // Once the two agree for every buyback, the result is firm
  const even = compute({ trades: [trades[0], { ...trades[1], price: 150 }, { ...trades[2], realized: 480 }], accounts: [{ ...complete, holdings: [{ ...held, lots: [{ boughtOn: '2026-02-03', qty: -10, price: 149 }] }] }] });
  assert.deepEqual([even.results.map((r) => [r.lei, r.basis]), even.countries[0].unsure], [[[480, 'average']], undefined]);
});

test('either way of counting a short decides CASS and old losses only when they differ enough', () => {
  const trades = [sale({ at: '2026-02-02', qty: -10, price: 150, realized: 0 }), sale({ at: '2026-02-03', qty: -10, price: 130, realized: 0 }), sale({ at: '2026-02-04', qty: 10, price: 100, realized: 500 })];
  const accounts = [{ ...complete, holdings: [holding({ qty: -10, lots: [{ boughtOn: '2026-02-03', qty: -10, price: 130 }] })] }];
  const cass = (other: number) => compute({ trades, accounts, inputs: { ...yearData().inputs, otherIncome: [{ year: 2026, amount: other }] } }).cass.certainty;
  // 500 or 400 lei
  assert.deepEqual([23700, 23850, 23950].map(cass), ['estimate', 'unknown', 'estimate']);
});

test('a long position keeps the average price though the same share was once short at two prices', () => {
  const trades = [
    sale({ at: '2026-02-02', qty: -10, price: 150, realized: 0 }), sale({ at: '2026-02-03', qty: -10, price: 130, realized: 0 }),
    sale({ at: '2026-02-04', qty: 10, price: 100, realized: 500 }), sale({ at: '2026-02-05', qty: 10, price: 100, realized: 300 }),
    sale({ at: '2026-03-02', qty: 10, price: 100, realized: 0 }), sale({ at: '2026-03-03', qty: 10, price: 120, realized: 0 }), sale({ at: '2026-03-04', qty: -10, price: 130, realized: 300 }),
  ];
  const accounts = [{ ...complete, holdings: [holding({ qty: 10, lots: [{ boughtOn: '2026-03-03', qty: 10, price: 120 }] })] }];
  const results = compute({ trades, accounts }).results.toSorted((a, b) => a.on.localeCompare(b.on));
  assert.deepEqual(results.map((r) => [r.lei, r.basis]), [[500, 'broker'], [300, 'broker'], [200, 'average']]);
});

test('a dividend cancelled in full in both listings is no question', () => {
  const made = (id: string, name: string, more = {}) => ({ id, broker: 'ibkr' as const, holding: id, paidOn: '2026-06-01', gross: 0, withheld: 0, currency: 'USD', country: 'US', name, ...more });
  const gaps = (more = {}) => compute({ dividends: [made('ibkr:csv-AAA', 'AAA', more), made('ibkr:5', 'BBB', more)] }).gaps.map((g) => g.code);
  assert.ok(!gaps().includes('dividendsToCheck'));
  assert.ok(gaps({ gross: 10 }).includes('dividendsToCheck'));
});

test('a buyback that also opens a long position divides its fee between the two', () => {
  const trades = [
    sale({ at: '2026-02-02', qty: -10, price: 150, fee: 10, realized: 0 }),
    sale({ at: '2026-02-03', qty: 15, price: 100, fee: 15, realized: 480 }),
    sale({ at: '2026-02-04', qty: -5, price: 120, fee: 5, realized: 90 }),
  ];
  const results = compute({ trades }).results.toSorted((a, b) => a.on.localeCompare(b.on));
  assert.deepEqual(results.map((r) => [r.lei, r.basis]), [[480, 'average'], [90, 'average']]);
});
