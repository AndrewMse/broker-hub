import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { StockFacts } from '../prices/types.ts';
import { memoryDatabase } from './memory-db.ts';
import { pendingSplits, splitChange } from './splits.ts';
import { createSavedBook } from './sql-book.ts';
import type { BookAccount, BookHolding } from './types.ts';

const now = new Date('2026-12-31T12:00:00Z');
const holding = (id: string): BookHolding => ({ id, broker: 'xtb', code: id, isin: null, name: id, form: 'share', qty: 10, currency: 'USD', lots: [], moneyIn: null, option: null, stated: null });
const typed: BookAccount = { broker: 'xtb', source: 'typed', asOf: '2026-01-01', cash: [], holdings: [holding('A'), holding('B')] };
const facts = new Map(['A', 'B'].map((code) => [code, { splits: [{ date: '2026-06-01', ratio: 2 }] } as StockFacts]));

test('two splits confirmed at once are both applied, and once', async () => {
  const book = createSavedBook(memoryDatabase().db, () => now);
  await book.save(typed);
  const [a, b] = pendingSplits([typed], facts);
  await Promise.all([a, b, a].map((pending) => book.update('xtb', splitChange(pending))));
  assert.deepEqual((await book.accounts())[0].holdings.map((h) => [h.id, h.qty]), [['A~2026-06-01', 20], ['B~2026-06-01', 20]]);
});

test('a day’s total worked out from accounts that have since changed isn’t saved', async () => {
  const book = createSavedBook(memoryDatabase().db, () => now);
  await book.save(typed);
  const read = await book.accounts();
  await book.replace({ accounts: [{ ...typed, holdings: [] }], trades: [], dividends: [], totals: [] });
  assert.equal(await book.saveTotals([{ currency: 'USD', total: 5 }], read), false);
  assert.deepEqual((await book.everything()).totals, []);
  assert.equal(await book.saveTotals([{ currency: 'USD', total: 0 }], await book.accounts()), true);
});
