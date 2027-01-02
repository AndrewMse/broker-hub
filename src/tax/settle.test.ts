import assert from 'node:assert/strict';
import test from 'node:test';
import type { RealTaxYear } from '../api/types.ts';
import { memoryDatabase } from '../book/memory-db.ts';
import { createSavedBook } from '../book/sql-book.ts';
import { sale } from './fixtures.ts';
import { checkInputs } from './inputs.ts';
import { createTaxService } from './service.ts';
import { createTaxStore } from './store.ts';

const now = () => new Date('2027-01-05T12:00:00Z');

/** The real book and store, on a database in memory. `service` again is the app restarted. */
function saved() {
  const { db } = memoryDatabase();
  const service = () => {
    const book = createSavedBook(db, now);
    const store = createTaxStore(db);
    const tax = createTaxService({
      book, store: () => store, now, changed: async () => {},
      prices: { leiFor: async () => ({ ok: true, value: { average: 1 } }) } as never,
      addHistory: async (trades, dividends, asOf) => book.addHistory({ broker: 'ibkr', source: 'typed', asOf, cash: [], holdings: [] }, trades, dividends),
    });
    return { book, store, tax };
  };
  return service;
}

const csv = (rows: string[], year = 2025) => `Statement,Header,Field Name,Field Value
Statement,Data,Period,"December 1, ${year - 1} - December 31, ${year}"
Trades,Header,DataDiscriminator,Asset Category,Currency,Symbol,Date/Time,Quantity,T. Price,Comm/Fee,Realized P/L,Code
${rows.join('\n')}
Financial Instrument Information,Header,Asset Category,Symbol,Description,Conid,Security ID,Type
Financial Instrument Information,Data,Stocks,AAPL,APPLE INC,265598,US0378331005,COMMON
`;
const row = (at: string, realized: number, price = 100) => `Trades,Data,Order,Stocks,USD,AAPL,"${at}",-1,${price},0,${realized},C`;
const known = (year: RealTaxYear) => {
  assert.ok(year.kind === 'real' && year.known);
  return year;
};
const covered = (year: RealTaxYear) => known(year).gaps.flatMap((g) => (g.code === 'coverage' ? [g.status] : []));
const checks = (year: RealTaxYear) => known(year).gaps.flatMap((g) => (g.code === 'tradesToCheck' ? g.items : []));

test('a statement covers its dates only while every trade it brought is still saved', async () => {
  const start = saved();
  const { book, tax } = start();
  const text = csv([row('2025-02-03, 10:00:00', 500), row('2025-12-03, 10:00:00', 5)]);
  await tax.saveStatement(await tax.previewStatement(text));
  assert.deepEqual(covered(await tax.year(2025, 'issuer')), ['whole']);

  await book.remove('ibkr');
  const one = sale({ id: 'c1', holding: 'ibkr:265598', at: '2025-12-03T10:00:00', realized: 5 });
  await book.save({ broker: 'ibkr', source: 'connected', asOf: '2027-01-04', covered: [{ from: '2025-12-01', to: '2027-01-04' }], cash: [], holdings: [] }, [one]);
  assert.deepEqual(covered(await tax.year(2025, 'issuer')), ['part']);
  // Adding the file again brings the trades back
  await tax.saveStatement(await tax.previewStatement(text));
  assert.deepEqual(covered(await start().tax.year(2025, 'issuer')), ['whole']);
});

test('a second file’s doubtful row stays flagged after saving and a restart, and can be settled', async () => {
  for (const other of [row('2025-02-03, 10:00:05', 450), row('2025-02-03, 10:00:00', 450, 100.00001)]) {
    const start = saved();
    const { tax } = start();
    await tax.saveStatement(await tax.previewStatement(csv([row('2025-02-03, 10:00:00', 500)])));
    await tax.saveStatement(await tax.previewStatement(csv([other])));
    const after = start().tax;
    const year = known(await after.year(2025, 'issuer'));
    assert.deepEqual([year.results.length, checks(year).length], [1, 1], other);
    // Adding either file again adds nothing
    assert.equal((await after.previewStatement(csv([other]))).newTrades.length, 0);

    await after.settle(checks(year)[0].key, false);
    const two = known(await start().tax.year(2025, 'issuer'));
    assert.deepEqual([two.results.length, checks(two).length, two.answered.map((a) => a.same)], [2, 0, [false]]);
    await after.settle(checks(year)[0].key, true);
    assert.equal(known(await after.year(2025, 'issuer')).results.length, 1);
    await after.settle(checks(year)[0].key, null);
    assert.equal(checks(await after.year(2025, 'issuer')).length, 1);
  }
});

test('the same row with another result in a second file is not dropped silently', async () => {
  const { tax } = saved()();
  await tax.saveStatement(await tax.previewStatement(csv([row('2025-02-03, 10:00:00', 500)])));
  await tax.saveStatement(await tax.previewStatement(csv([row('2025-02-03, 10:00:00', 450)])));
  assert.equal(checks(await tax.year(2025, 'issuer')).length, 1);
});

test('what was saved before answers and ids still passes the checks', () => {
  const old = { losses: [], otherIncome: [], dividends: [], rates: [], instruments: [], statements: [{ from: '2025-01-01', to: '2025-12-31', trades: 2 }] };
  assert.ok(checkInputs(old));
  assert.ok(checkInputs({ ...old, answers: [{ key: 'a b', same: true }], statements: [{ ...old.statements[0], ids: ['a', 'b'], unreadable: 1 }] }));
  assert.ok(!checkInputs({ ...old, answers: [{ key: 'a', same: 'yes' }] }));
  assert.ok(!checkInputs({ ...old, extra: [] }));
});

test('a second file on another clock, and a third listing of one trade, count it once', async () => {
  const { tax } = saved()();
  await tax.saveStatement(await tax.previewStatement(csv([row('2025-02-03, 20:00:00', 500)])));
  await tax.saveStatement(await tax.previewStatement(csv([row('2025-02-04, 01:00:00', 500)])));
  const two = known(await tax.year(2025, 'issuer'));
  assert.deepEqual([two.results.length, checks(two).length], [1, 1]);
  await tax.saveStatement(await tax.previewStatement(csv([row('2025-02-03, 20:00:04', 490)])));
  const three = known(await tax.year(2025, 'issuer'));
  assert.deepEqual([three.results.length, checks(three).length], [1, 2]);
});
