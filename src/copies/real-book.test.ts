import assert from 'node:assert/strict';
import test from 'node:test';
import { createSavedBook } from '../book/sql-book.ts';
import { memoryDatabase } from '../book/memory-db.ts';
import { createEtoro } from '../brokers/etoro/client.ts';
import { fakeEtoro } from '../brokers/etoro/fixtures.ts';
import { statement } from '../brokers/ibkr/fixtures.ts';
import { readStatement } from '../brokers/ibkr/statement.ts';
import { readXml } from '../brokers/xml.ts';
import { checkCopy, makeCopy } from './format.ts';

const now = new Date('2026-12-31T12:00:00Z');

test('what the brokers send can be saved, copied and restored unchanged', async () => {
  const book = createSavedBook(memoryDatabase().db, () => now);
  const ibkr = readStatement(readXml(statement())!)!;
  await book.save(ibkr.account, ibkr.trades, ibkr.dividends);
  const etoro = await createEtoro({ fetch: fakeEtoro().fetch, now: () => now })({ broker: 'etoro', userKey: 'invented', publicKey: null }).fetch(null);
  assert.ok(etoro.ok);
  await book.save(etoro.account, etoro.trades, etoro.dividends);
  await book.saveTotals([{ currency: 'USD', total: 10 }, { currency: 'RON', total: 50 }]);

  const before = await book.everything();
  assert.ok(before.trades.length > 1 && before.dividends.length > 0);
  const copy = checkCopy(makeCopy(before, now.toISOString(), {}, []), []);
  const other = createSavedBook(memoryDatabase().db, () => now);
  await other.replace(copy.book);
  assert.deepEqual(await other.everything(), before);
});
