import assert from 'node:assert/strict';
import test from 'node:test';
import { memoryDatabase } from '../book/memory-db.ts';
import { createSavedBook } from '../book/sql-book.ts';
import { checkCopy, makeCopy } from '../copies/format.ts';
import { account, file, holding, sale } from './fixtures.ts';
import { createTaxService } from './service.ts';
import { createTaxStore } from './store.ts';

const now = new Date('2026-12-15T12:00:00Z');
const asked: string[] = [];

function setup() {
  const { db } = memoryDatabase();
  const book = createSavedBook(db, () => now);
  const store = createTaxStore(db);
  let told = 0;
  const service = createTaxService({
    book,
    store: () => store,
    now: () => now,
    changed: async () => void told++,
    addHistory: (trades, dividends, asOf) => book.addHistory(account({ source: 'typed', asOf }), trades, dividends),
    prices: {
      async leiFor(currency, year) {
        asked.push(`${currency}:${year}`);
        return currency === 'USD' ? { ok: true, value: { average: 4, from: `${year}-01-01`, to: `${year}-12-31` } } : { ok: false, problem: 'offline' };
      },
      quote: async () => ({ ok: false, problem: 'offline' }),
      facts: async () => ({ ok: false, problem: 'offline' }),
      rate: async () => ({ ok: false, problem: 'offline' }),
    },
  });
  return { db, book, store, service, told: () => told };
}

test('the year from the saved book, with rates for it and for the years a loss was used in', async () => {
  const { book, service, told } = setup();
  await book.save(account({ covered: [{ from: '2024-12-01', to: '2026-12-30' }] }), [sale({ realized: 1000 }), sale({ at: '2025-03-02', realized: 100, form: 'option', holding: 'ibkr:7' })]);
  await service.setLoss(2024, 'US', { amount: 5000 });
  const result = await service.year(2026, 'issuer');
  assert.ok(result.kind === 'real' && result.known);
  // 2025 used 70% of 400 lei, 2026 then 70% of 4000
  assert.deepEqual([result.carried[0].usedBefore, result.carried[0].usedNow, result.totals.taxable], [280, 2800, 1200]);
  assert.ok(asked.includes('USD:2025'));
  assert.deepEqual(result.leiRates, [{ currency: 'USD', rate: 4, typed: false }]);
  assert.deepEqual([result.rulesDiffer, result.other.rule, told()], [true, 'broker', 1]);
  assert.deepEqual(await service.year(2028, 'issuer'), { kind: 'real', year: 2028, currency: 'RON', rule: 'issuer', known: false });
});

test('what is typed is checked before it is saved', async () => {
  const { service, store } = setup();
  for (const bad of [
    () => service.setLoss(2025, 'USA', { amount: 10 }),
    () => service.setLoss(2025, 'US', { amount: -10 }),
    () => service.setLoss(2025, 'US', { amount: 10, leftAtStartOf: 2025 }),
    () => service.setOtherIncome(2026, Number.NaN),
    () => service.setRate(2026, 'EUR', 0),
    () => service.setRate(2026, 'RON', 2),
    () => service.setEtoroDividends(2026, 'US', 'usd', { gross: 1, withheld: 0 }),
  ]) {
    await assert.rejects(bad(), /isn’t valid/);
  }
  assert.deepEqual((await store.read()).losses, []);
  await service.setOtherIncome(2026, 0);
  await service.setOtherIncome(2026, 500);
  await service.setRate(2026, 'EUR', 5);
  await service.setRate(2026, 'EUR', null);
  assert.deepEqual([(await store.read()).otherIncome, (await store.read()).rates], [[{ year: 2026, amount: 500 }], []]);
});

test('a statement is shown first, then saved beside the holdings, once', async () => {
  const { book, store, service } = setup();
  const preview = await service.previewStatement(file);
  assert.deepEqual([preview.newTrades.length, (await book.trades()).length], [3, 0]);
  await service.saveStatement(preview);
  await service.saveStatement(preview);
  assert.equal((await book.trades()).length, 3);
  assert.deepEqual((await book.accounts()).map((a) => [a.broker, a.source]), [['ibkr', 'typed']]);
  const [span] = (await store.read()).statements;
  assert.deepEqual([span.from, span.to, span.trades], ['2026-01-01', '2026-12-24', 3]);
  assert.deepEqual((await book.trades()).filter((t) => !span.ids!.includes(t.id)), []);

  await book.save(account({ holdings: [holding()] }));
  await service.saveStatement(preview);
  assert.equal((await book.accounts())[0].holdings.length, 1);
});

test('a restore replaces the book and the tax figures together, or neither', async () => {
  const { book, store, service } = setup();
  await book.save(account(), [sale()]);
  await service.setOtherIncome(2026, 100);
  const parts = [store.part];
  const restore = async (text: string, write = store.write) => {
    const copy = checkCopy(text, parts);
    await book.replace(copy.book, (tx) => write(tx, copy.parts.tax));
    return copy;
  };

  const withTax = makeCopy(await book.everything(), now.toISOString(), { tax: await store.read() }, parts);
  const beforeTax = makeCopy({ accounts: [account({ broker: 'etoro' })], trades: [], dividends: [], totals: [] }, now.toISOString(), {}, []);

  const copy = await restore(beforeTax);
  assert.deepEqual([copy.missingParts, (await store.read()).otherIncome, (await book.accounts())[0].broker], [['tax details'], [], 'etoro']);
  await restore(withTax);
  assert.deepEqual([(await store.read()).otherIncome.length, (await book.trades()).length], [1, 1]);

  await assert.rejects(restore(beforeTax, async () => { throw new Error('disk full'); }), /disk full/);
  assert.deepEqual([(await store.read()).otherIncome.length, (await book.accounts())[0].broker], [1, 'ibkr']);
  const damaged = JSON.parse(withTax);
  damaged.parts.tax.losses = [{ year: 2025, country: 'US', amount: -1, leftAtStartOf: null }];
  assert.throws(() => checkCopy(JSON.stringify(damaged), parts), /tax details/);
});

test('unreadable rows are kept with the saved file, in copies too, and older copies still open', async () => {
  const { book, store, service } = setup();
  const damaged = file.replaceAll(',-10,200,', ',x,200,').replaceAll(',10,80,', ',x,80,');
  await service.saveStatement(await service.previewStatement(damaged));
  const [span] = (await store.read()).statements;
  assert.deepEqual({ ...span, ids: undefined }, { from: '2026-01-01', to: '2026-12-24', trades: 1, unreadable: 2, ids: undefined });
  const year = await service.year(2026, 'issuer');
  assert.ok(year.kind === 'real' && year.known);
  assert.equal(year.gaps.find((g) => g.code === 'coverage' && g.status === 'part')?.code, 'coverage');

  const parts = [store.part];
  const copy = makeCopy(await book.everything(), now.toISOString(), { tax: await store.read() }, parts);
  assert.deepEqual((checkCopy(copy, parts).parts.tax as { statements: unknown }).statements, [span]);
  const covered = account({ covered: [{ from: '2026-01-01', to: '2026-12-30' }] });
  await book.save(covered);
  const withDates = makeCopy(await book.everything(), now.toISOString(), { tax: await store.read() }, parts);
  assert.deepEqual(checkCopy(withDates, parts).book.accounts[0].covered, covered.covered);
  // A copy made before dates were kept
  const { covered: _, ...before } = account();
  const older = makeCopy({ accounts: [before], trades: [], dividends: [], totals: [] }, now.toISOString(), {}, []);
  assert.ok(checkCopy(older, parts));
});
