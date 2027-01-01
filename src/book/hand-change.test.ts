import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkCopy, makeCopy } from '../copies/format.ts';
import type { Quote, StockFacts } from '../prices/types.ts';
import { changeByHand } from './hand-change.ts';
import type { Market } from './market.ts';
import { memoryDatabase } from './memory-db.ts';
import { portfolioOf } from './portfolio.ts';
import { keepChange, pendingSplits } from './splits.ts';
import { createSavedBook } from './sql-book.ts';
import type { BookAccount, BookHolding } from './types.ts';

const now = new Date('2026-12-31T18:00:00Z');
const apple: BookHolding = {
  id: 'a', broker: 'xtb', code: 'AAPL', isin: null, name: 'Apple', form: 'share', qty: 10, currency: 'USD',
  lots: [{ boughtOn: null, qty: 10, price: 180 }], moneyIn: null, option: null, stated: { price: 200, on: '2026-01-10' },
};
const account: BookAccount = { broker: 'xtb', source: 'typed', asOf: '2026-01-10', cash: [], holdings: [apple] };
const facts = new Map([['AAPL', { splits: [{ date: '2026-06-09', ratio: 4 }] } as StockFacts]]);
const quote = { price: 50, at: '2026-12-31T17:00:00Z', previousClose: null, listing: { code: 'AAPL', currency: 'USD' } } as Quote;
const market = (quotes: [string, Quote][]): Market => ({ quotes: new Map(quotes), rates: new Map([['USD', 1]]), facts, unreached: false });

test('“Keep 10” is saved: 10 shares are valued at once and it is never asked again', async () => {
  const book = createSavedBook(memoryDatabase().db, () => now);
  await book.save(account);
  const [pending] = pendingSplits([account], facts);
  assert.equal(await book.update('xtb', keepChange(pending)), true);

  const [kept] = (await book.accounts())[0].holdings;
  assert.equal(kept.qty, 10);
  assert.deepEqual(kept.lots, apple.lots);
  assert.equal(portfolioOf(await book.accounts(), 'USD', market([['AAPL', quote]]), now).totalBase, 500);
  // The price typed before the split is for the new shares
  assert.equal(portfolioOf(await book.accounts(), 'USD', market([]), now).totalBase, 500);
  assert.deepEqual(pendingSplits(await book.accounts(), facts), []);
  assert.equal(await book.update('xtb', keepChange(pending)), false);

  const restored = createSavedBook(memoryDatabase().db, () => now);
  await restored.replace(checkCopy(makeCopy(await book.everything(), now.toISOString(), {}, []), []).book);
  assert.deepEqual(pendingSplits(await restored.accounts(), facts), []);
});

const ctx = { today: '2026-12-31', checked: ['a'] };

test('a change typed by hand is applied to the account as it is now', () => {
  // A split confirmed on another screen is still there after adding cash
  const split = { ...account, holdings: [{ ...apple, id: 'a~2026-06-09', qty: 40 }] };
  const next = changeByHand(split, 'xtb', { kind: 'saveCash', entry: { currency: 'USD', amount: -5 }, replaces: null }, ctx);
  assert.ok(typeof next !== 'string');
  assert.deepEqual([next.holdings[0].qty, next.cash, next.source], [40, [{ currency: 'USD', amount: -5 }], 'typed']);
  // Splits weren't looked up for this holding, so the date doesn't move past them
  assert.equal(next.asOf, account.asOf);
  // The holding being edited has changed under the editor
  assert.equal(changeByHand(split, 'xtb', { kind: 'saveHolding', holding: apple, editing: true }, ctx), 'gone');
  assert.equal(changeByHand(null, 'xtb', { kind: 'saveHolding', holding: apple, editing: true }, ctx), 'gone');
});

test('a connected account is never changed by hand', () => {
  const connected: BookAccount = { ...account, broker: 'ibkr', source: 'connected' };
  for (const change of [{ kind: 'upToDate' }, { kind: 'removeHolding', id: 'a' }, { kind: 'saveHolding', holding: apple, editing: false }] as const) {
    assert.equal(changeByHand(connected, 'ibkr', change, ctx), 'connected');
  }
});

test('adding, removing and marking up to date', () => {
  const first = changeByHand(null, 'xtb', { kind: 'saveHolding', holding: apple, editing: false }, { ...ctx, checked: null });
  assert.ok(typeof first !== 'string' && first.asOf === '2026-12-31' && first.holdings.length === 1);
  const removed = changeByHand(account, 'xtb', { kind: 'removeHolding', id: 'a' }, ctx);
  assert.ok(typeof removed !== 'string' && !removed.holdings.length && removed.asOf === '2026-12-31');
  const marked = changeByHand(account, 'xtb', { kind: 'upToDate' }, { ...ctx, checked: null });
  assert.ok(typeof marked !== 'string' && marked.asOf === '2026-12-31');
});
