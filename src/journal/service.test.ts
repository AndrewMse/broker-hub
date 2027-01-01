import assert from 'node:assert/strict';
import { test } from 'node:test';
import { memoryDatabase } from '../book/memory-db.ts';
import { createSavedBook } from '../book/sql-book.ts';
import type { BookAccount, BookTrade } from '../book/types.ts';
import { checkCopy, makeCopy } from '../copies/format.ts';
import { resultsOf } from '../tax/trades.ts';
import { realJournal, type RealNote } from './model.ts';
import { createRealNotes, isNotes } from './service.ts';

const account: BookAccount = { broker: 'ibkr', source: 'connected', asOf: '2026-12-30', cash: [], holdings: [] };
const sale = (id: string, over: Partial<BookTrade> = {}): BookTrade => ({
  id, broker: 'ibkr', holding: 'ibkr:1', form: 'share', at: '2026-03-04T10:00:00', qty: -2, price: 100, fee: 1,
  currency: 'USD', realized: 20, country: 'US', ...over,
});
const noInputs = { losses: [], otherIncome: [], dividends: [], rates: [], instruments: [], statements: [] };
const emptyBook = { accounts: [], trades: [], dividends: [], totals: [] };
const now = () => new Date('2026-12-31T12:00:00Z');

async function setup() {
  const { db } = memoryDatabase();
  const book = createSavedBook(db, now);
  const notes = createRealNotes(db);
  const journal = async () => {
    const all = await book.everything();
    return realJournal(resultsOf(all.trades, all.accounts, 'issuer', noInputs), [], await notes.list());
  };
  await book.save(account, [sale('1')]);
  const [trade] = (await journal()).trades;
  await notes.set({ key: trade.key, reason: '  Good price  ', note: 'Sold too early', name: trade.name, on: trade.on });
  return { db, book, notes, journal };
}
const written = async (s: Awaited<ReturnType<typeof setup>>) => (await s.journal()).trades.map((t) => [t.on, t.reason, t.note]);

test('a refresh, with the sale sent again or numbered differently, keeps the note on its trade', async () => {
  const s = await setup();
  await s.book.save(account, [sale('1'), sale('2', { at: '2026-06-01T10:00:00' })]);
  assert.deepEqual(await written(s), [['2026-06-01', '', ''], ['2026-03-04', 'Good price', 'Sold too early']]);
  await s.book.save(account, [sale('csv:9:2026-03-04:-2:100', { qty: -3 })]);
  assert.deepEqual((await written(s))[1], ['2026-03-04', 'Good price', 'Sold too early']);
});

test('removing the broker empties the journal but keeps the note for when it comes back', async () => {
  const s = await setup();
  await s.book.remove('ibkr');
  const gone = await s.journal();
  assert.deepEqual([gone.trades, gone.orphans.map((n) => n.reason)], [[], ['Good price']]);
  await s.book.save(account, [sale('1')]);
  assert.deepEqual(await written(s), [['2026-03-04', 'Good price', 'Sold too early']]);
});

test('emptying both fields removes a note', async () => {
  const s = await setup();
  const [own] = await s.notes.list();
  await s.notes.set({ ...own, reason: ' ', note: '' });
  assert.deepEqual(await s.notes.list(), []);
});

test('notes go into a copy and back, and a copy without them leaves none', async () => {
  const s = await setup();
  const { part } = s.notes;
  const before = await s.notes.list();
  const copy = checkCopy(makeCopy(emptyBook, '2026-12-31T12:00:00Z', { journal: await part.read() }, [part]), [part]);
  await s.notes.set({ ...before[0], reason: 'Changed since' });
  await s.db.write((tx) => part.write(tx, copy.parts.journal));
  assert.deepEqual(await s.notes.list(), before);
  const old = checkCopy(makeCopy(emptyBook, '2026-12-31T12:00:00Z', {}, []), [part]);
  await s.db.write((tx) => part.write(tx, old.parts.journal));
  assert.deepEqual(await s.notes.list(), []);
});

test('a copy with odd notes is refused', () => {
  const good: RealNote = { key: 'real:a', reason: 'x', note: '', name: 'A', on: '2026-01-01' };
  assert.equal(isNotes([good]), true);
  for (const bad of [[good, good], [{ ...good, key: 'trade:a' }], [{ ...good, account: 'U1' }], [{ ...good, reason: '' }], [{ ...good, note: 'x'.repeat(1001) }], 'no']) {
    assert.equal(isNotes(bad), false);
  }
});
