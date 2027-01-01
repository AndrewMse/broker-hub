import assert from 'node:assert/strict';
import { test } from 'node:test';
import { memoryDatabase } from './memory-db.ts';
import { createSavedBook } from './sql-book.ts';
import { standInAccounts } from './standin/book.ts';
import type { BookAccount, BookDividend, BookTrade } from './types.ts';

const now = new Date(2026, 11, 31, 12);
const [ibkr, etoro, xtb] = standInAccounts(now);
const make = () => {
  const memory = memoryDatabase();
  return { ...memory, book: createSavedBook(memory.db, () => now) };
};
const trade = (id: string, over: Partial<BookTrade> = {}): BookTrade => ({
  id, broker: 'ibkr', holding: 'h', form: 'share', at: '2026-03-01T10:00:00', qty: 1, price: 10, fee: 1, currency: 'USD', realized: null, country: 'US', ...over,
});
const dividend: BookDividend = { id: 'd', broker: 'ibkr', holding: 'h', paidOn: '2026-04-01', gross: 10, withheld: 1, currency: 'USD', country: 'US' };

test('what is saved comes back, in a fixed order', async () => {
  const { book } = make();
  await book.save(xtb);
  await book.save(ibkr, [trade('b', { at: '2025-12-01' }), trade('a')], [dividend]);
  await book.save(etoro);
  assert.deepEqual(await book.accounts(), [ibkr, etoro, xtb]);
  assert.deepEqual((await book.trades()).map((t) => t.id), ['b', 'a']);
  assert.deepEqual((await book.trades(2026)).map((t) => t.id), ['a']);
  const all = await book.everything();
  assert.deepEqual(all.dividends, [dividend]);
});

test('a save replaces that broker’s holdings and cash, and adds trades once', async () => {
  const { book } = make();
  await book.save(ibkr, [trade('a')], [dividend]);
  await book.save(etoro);
  const next: BookAccount = { ...ibkr, holdings: ibkr.holdings.slice(0, 1), cash: [] };
  await book.save(next, [trade('a', { price: 11 }), trade('c')], [dividend]);
  assert.deepEqual(await book.accounts(), [next, etoro]);
  assert.deepEqual((await book.trades()).map((t) => [t.id, t.price]), [['a', 11], ['c', 10]]);
  assert.equal((await book.everything()).dividends.length, 1);
});

test('two saves at once: both are kept, and the later one wins for the same broker', async () => {
  const { book } = make();
  const first = { ...ibkr, asOf: '2026-12-29' };
  await Promise.all([book.save(first, [trade('a')]), book.save(etoro), book.save(ibkr, [trade('a')])]);
  assert.deepEqual(await book.accounts(), [ibkr, etoro]);
  assert.equal((await book.trades()).length, 1);
});

test('a save that fails halfway changes nothing', async () => {
  const { book } = make();
  await book.save(ibkr, [trade('a')]);
  const twice = { ...ibkr, cash: [], holdings: [ibkr.holdings[0], ibkr.holdings[0]] };
  await assert.rejects(book.save(twice, [trade('z')]));
  assert.deepEqual(await book.accounts(), [ibkr]);
  assert.deepEqual((await book.trades()).map((t) => t.id), ['a']);
});

test('figures that aren’t numbers, or another broker’s holdings, are refused', async () => {
  const { book } = make();
  const bad: BookAccount[] = [
    { ...ibkr, holdings: [{ ...ibkr.holdings[0], qty: NaN }] },
    { ...ibkr, holdings: [{ ...ibkr.holdings[0], broker: 'xtb' }] },
    { ...ibkr, holdings: [{ ...ibkr.holdings[0], lots: [{ boughtOn: null, qty: 1, price: Infinity }] }] },
    { ...ibkr, cash: [{ currency: 'USD', amount: NaN }] },
    { ...ibkr, broker: 'other' as BookAccount['broker'] },
  ];
  for (const account of bad) await assert.rejects(book.save(account));
  await assert.rejects(book.save(ibkr, [trade('a', { broker: 'etoro' })]));
  await assert.rejects(book.save(ibkr, [trade('a', { price: NaN })]));
  assert.deepEqual(await book.accounts(), []);
});

test('removing a broker takes its trades and dividends too', async () => {
  const { book } = make();
  await book.save(ibkr, [trade('a')], [dividend]);
  await book.save(etoro);
  await book.remove('ibkr');
  assert.deepEqual(await book.accounts(), [etoro]);
  assert.deepEqual(await book.trades(), []);
  assert.deepEqual((await book.everything()).dividends, []);
});

test('replace is all or nothing', async () => {
  const { book } = make();
  await book.save(ibkr, [trade('a')], [dividend]);
  const copy = await book.everything();
  const other = make().book;
  await other.save(xtb);
  await other.replace(copy);
  assert.deepEqual(await other.everything(), copy);

  await assert.rejects(other.replace({ ...copy, accounts: [etoro, etoro] }));
  await assert.rejects(other.replace({ ...copy, trades: [trade('x'), trade('y', { qty: NaN })] }));
  assert.deepEqual(await other.everything(), copy);
});

test('one total a day, marked when holdings or cash changed', async () => {
  let today = new Date(2026, 5, 1, 12);
  const book = createSavedBook(memoryDatabase().db, () => today);
  await book.save(ibkr);
  assert.equal(await book.saveTotals([{ currency: 'USD', total: 100 }]), true);
  assert.equal(await book.saveTotals([{ currency: 'USD', total: 105 }]), false);

  today = new Date(2026, 5, 2, 12);
  // The same holdings again, only the broker's price and date are new
  await book.save({ ...ibkr, asOf: '2026-06-02', holdings: ibkr.holdings.map((h) => ({ ...h, stated: { price: 1, on: '2026-06-02' } })) });
  await book.saveTotals([{ currency: 'USD', total: 90 }, { currency: 'EUR', total: 80 }]);

  today = new Date(2026, 5, 3, 12);
  await book.saveTotals([{ currency: 'USD', total: 90 }]);
  await book.save({ ...ibkr, cash: [{ currency: 'EUR', amount: 9999 }] });
  await book.saveTotals([{ currency: 'USD', total: 9999 }]);

  assert.deepEqual((await book.everything()).totals, [
    { day: '2026-06-01', currency: 'USD', total: 105, changed: true },
    { day: '2026-06-02', currency: 'EUR', total: 80, changed: false },
    { day: '2026-06-02', currency: 'USD', total: 90, changed: false },
    { day: '2026-06-03', currency: 'USD', total: 9999, changed: true },
  ]);
});
