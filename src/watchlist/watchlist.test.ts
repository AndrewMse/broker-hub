import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { checkCopy, makeCopy } from '../copies/format.ts';
import type { CopyPart } from '../copies/format.ts';
import { createDatabase } from '../lib/database.ts';
import type { SqlValue } from '../lib/database.ts';
import { editWatchlist, isWatchlist, whyNot } from './model.ts';
import { readWatchlistFrom, watchlistSchema, writeWatchlistPart } from './sql.ts';

const stock = (code: string) => ({ code, name: code, exchange: 'NASDAQ' });

test('cleans codes and rejects malformed, duplicate and excess entries', () => {
  const list = editWatchlist([], { kind: 'add', stock: stock(' aapl ') });
  assert.equal(list[0].code, 'AAPL');
  assert.equal(whyNot(list, 'NVDA'), null);
  assert.match(whyNot(list, 'AAPL')!, /already/);
  assert.match(whyNot(list, 'A B')!, /not a stock code/);
  assert.match(whyNot(Array.from({ length: 30 }, (_, index) => stock(`S${index}`)), 'NVDA')!, /up to 30/);
});

test('rejects damaged or unexpected data in copies and restores missing parts as empty', () => {
  const module: CopyPart = { name: 'watchlist', label: 'watchlist', read: async () => [], check: isWatchlist, empty: () => [] };
  const book = { accounts: [], trades: [], dividends: [], totals: [] };
  const date = '2026-12-31T12:30:00Z';
  const saved = [stock('VOD.L'), stock('AAPL')];
  const copy = makeCopy(book, date, { watchlist: saved }, [module]);
  assert.deepEqual(checkCopy(copy, [module]).parts.watchlist, saved);
  assert.deepEqual(checkCopy(makeCopy(book, date, {}, []), [module]).parts.watchlist, []);
  assert.equal(isWatchlist([stock('aapl')]), false);
  assert.equal(isWatchlist([stock('AAPL'), stock('AAPL')]), false);
  assert.equal(isWatchlist([{ ...stock('AAPL'), unexpected: 'extra' }]), false);
  assert.equal(isWatchlist(Array.from({ length: 31 }, (_, i) => stock(`S${i}`))), false);
});

test('SQLite keeps list order and an empty list, and restores roll back with their transaction', async (t) => {
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => sqlite.close());
  const reader = {
    getAllAsync: async <T>(sql: string, params: SqlValue[]) => sqlite.prepare(sql).all(...params) as T[],
    getFirstAsync: async <T>(sql: string, params: SqlValue[]) => (sqlite.prepare(sql).get(...params) as T) ?? null,
  };
  const db = createDatabase(async () => ({
    ...reader,
    async transaction(task) {
      sqlite.exec('BEGIN');
      try {
        await task({
          ...reader,
          runAsync: async (sql, params) => sqlite.prepare(sql).run(...params),
          execAsync: async (sql) => sqlite.exec(sql),
        });
        sqlite.exec('COMMIT');
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  }));
  db.register(watchlistSchema);
  const codes = async () => (await db.read(readWatchlistFrom)).map((item) => item.code);
  const change = (edit: Parameters<typeof editWatchlist>[1]) => db.write(async (tx) => {
    await writeWatchlistPart(tx, editWatchlist(await readWatchlistFrom(tx), edit));
  });
  assert.deepEqual(await codes(), []);
  await Promise.all([change({ kind: 'add', stock: stock('AAPL') }), change({ kind: 'add', stock: stock('VOD.L') })]);
  assert.deepEqual(await codes(), ['AAPL', 'VOD.L']);
  await change({ kind: 'up', code: 'VOD.L' });
  assert.deepEqual(await codes(), ['VOD.L', 'AAPL']);
  await assert.rejects(db.write(async (tx) => {
    await writeWatchlistPart(tx, []);
    throw new Error('Another part failed.');
  }));
  assert.deepEqual(await codes(), ['VOD.L', 'AAPL']);
  await change({ kind: 'remove', code: 'VOD.L' });
  await change({ kind: 'remove', code: 'AAPL' });
  assert.deepEqual(await codes(), []);
});
