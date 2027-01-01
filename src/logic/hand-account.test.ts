import assert from 'node:assert/strict';
import { test } from 'node:test';
import { memoryDatabase } from '../book/memory-db.ts';
import { applySplit } from '../book/splits.ts';
import { createSavedBook } from '../book/sql-book.ts';
import { createStandInAnswers } from '../book/standin/answers.ts';
import { createStandInBook } from '../book/standin/book.ts';
import type { BookAccount } from '../book/types.ts';
import { checkCopy, makeCopy } from '../copies/format.ts';
import {
  draftFromHolding,
  localIsoDate,
  validateCashEntry,
  validateCurrencyCode,
  validateHoldingDraft,
  validatePurchaseDate,
  type HoldingDraft,
} from './hand-account.ts';

const today = '2026-12-31';

const baseDraft = (): HoldingDraft => ({
  id: 'hold-1',
  code: 'TLV.RO',
  isin: null,
  name: 'Banca Transilvania',
  exchange: 'Bucharest',
  currency: 'RON',
  listingType: 'stock',
  exposureKind: 'real',
  direction: 'long',
  moneyIn: '',
  lots: [
    { id: 'lot-1', shares: '60', price: '25,50', boughtOn: '2025-08-01' },
    { id: 'lot-2', shares: '40', price: '28.00', boughtOn: '' },
  ],
  stated: { price: 33, on: today },
});

test('purchase date is optional at every broker (including XTB) and refuses future or invalid dates', () => {
  assert.deepEqual(validatePurchaseDate('', 'xtb', today), { ok: true, date: null });
  assert.deepEqual(validatePurchaseDate('', 'ibkr', today), { ok: true, date: null });
  assert.deepEqual(validatePurchaseDate('', 'etoro', today), { ok: true, date: null });

  assert.deepEqual(validatePurchaseDate('2026-12-31', 'xtb', today), { ok: true, date: '2026-12-31' });
  assert.equal(validatePurchaseDate('2027-01-01', 'xtb', today).ok, false);
  assert.equal(validatePurchaseDate('2027-01-01', 'ibkr', today).ok, false);
  assert.equal(validatePurchaseDate('2026-02-29', 'xtb', today).ok, false);
  assert.deepEqual(validatePurchaseDate('2024-02-29', 'xtb', today), { ok: true, date: '2024-02-29' });
});

test('builds a multi-lot holding, supports offline saving without a price, and refuses bad numbers', () => {
  const offlineDraft: HoldingDraft = { ...baseDraft(), stated: null };
  const result = validateHoldingDraft(offlineDraft, 'xtb', today);
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.holding.qty, 100);
    assert.equal(result.holding.stated, null);
    assert.equal(result.holding.lots.length, 2);
    assert.equal(result.holding.lots[0].price, 25.5);
    assert.equal(result.holding.lots[1].boughtOn, null);
  }

  // Zero shares, negative price and future date all fail together
  const broken: HoldingDraft = {
    ...baseDraft(),
    lots: [{ id: 'lot-1', shares: '0', price: '-12', boughtOn: '2027-02-01' }],
  };
  const failed = validateHoldingDraft(broken, 'xtb', today);
  assert.equal(failed.ok, false);
  if (!failed.ok) {
    assert.ok(failed.errors.lots['lot-1'].shares);
    assert.ok(failed.errors.lots['lot-1'].price);
    assert.ok(failed.errors.lots['lot-1'].boughtOn);
  }

  // Ambiguous number reports choices instead of guessing
  const unclear: HoldingDraft = {
    ...baseDraft(),
    lots: [{ id: 'lot-1', shares: '1,234', price: '25', boughtOn: '2026-01-10' }],
  };
  const asked = validateHoldingDraft(unclear, 'xtb', today);
  assert.equal(asked.ok, false);
  if (!asked.ok) {
    assert.deepEqual(asked.errors.lots['lot-1'].sharesChoices, [1.234, 1234]);
  }
});

test('editing a holding after an applied split keeps its split-marked id unchanged', () => {
  const initial = validateHoldingDraft(baseDraft(), 'xtb', '2026-05-01');
  assert.ok(initial.ok);
  const splitAccount = applySplit(
    { broker: 'xtb', source: 'typed', asOf: '2026-05-01', cash: [], holdings: [initial.holding] },
    { holding: 'hold-1', date: '2026-06-09', ratio: 4, splits: [{ date: '2026-06-09', ratio: 4 }] },
  );
  const afterSplit = splitAccount.holdings[0];
  assert.equal(afterSplit.id, 'hold-1~2026-06-09');
  assert.equal(afterSplit.qty, 400);

  const editedDraft = draftFromHolding(afterSplit);
  editedDraft.lots.push({ id: 'lot-3', shares: '20', price: '8,50', boughtOn: '2026-10-01' });
  const saved = validateHoldingDraft(editedDraft, 'xtb', today);
  assert.ok(saved.ok);
  assert.equal(saved.holding.id, 'hold-1~2026-06-09');
  assert.equal(saved.holding.qty, 420);
});

test('short CFD stores negative lot quantities so profit rises when the stock price falls', async () => {
  const shortCfd: HoldingDraft = {
    id: 'cfd-short-1',
    code: 'NVDA',
    isin: null,
    name: 'Nvidia',
    exchange: 'NASDAQ',
    currency: 'USD',
    listingType: 'stock',
    exposureKind: 'cfd',
    direction: 'short',
    moneyIn: '320',
    lots: [{ id: 'lot-1', shares: '4', price: '160', boughtOn: '2026-05-02' }],
    stated: { price: 150, on: today },
  };
  const checked = validateHoldingDraft(shortCfd, 'xtb', today);
  assert.equal(checked.ok, true);
  if (!checked.ok) return;

  assert.equal(checked.holding.qty, -4);
  assert.equal(checked.holding.lots[0].qty, -4);
  assert.equal(checked.holding.moneyIn, 320);

  const reopened = draftFromHolding(checked.holding);
  assert.equal(reopened.exposureKind, 'cfd');
  assert.equal(reopened.direction, 'short');
  assert.equal(reopened.lots[0].shares, '4');

  const book = createStandInBook(new Date('2026-12-31T12:00:00Z'), [
    { broker: 'xtb', source: 'typed', asOf: today, cash: [], holdings: [checked.holding] },
  ]);
  const p = await createStandInAnswers(book).portfolio!('USD');
  assert.equal(p.totalBase, 360);
});

test('cash and currency validation rejects unknown codes and zero or negative amounts', () => {
  assert.deepEqual(validateCurrencyCode('ron'), { ok: true, code: 'RON' });
  assert.equal(validateCurrencyCode('ZZZ').ok, false);
  assert.equal(validateCurrencyCode('EURO').ok, false);

  assert.deepEqual(validateCashEntry('EUR', '1.234,56'), {
    ok: true,
    entry: { currency: 'EUR', amount: 1234.56 },
  });
  assert.equal(validateCashEntry('EUR', '0').ok, false);
  assert.equal(validateCashEntry('EUR', '-50').ok, false);
});

test('a typed account produced by the screen saves through createSavedBook and passes the copy check', async () => {
  const now = new Date('2026-12-31T12:00:00Z');
  const asOf = localIsoDate(now);

  const shareCheck = validateHoldingDraft(baseDraft(), 'xtb', asOf);
  assert.ok(shareCheck.ok);

  const offlineCheck = validateHoldingDraft(
    {
      id: 'hold-offline-2',
      code: '',
      isin: '',
      name: 'Unlisted Local Bond',
      exchange: '',
      currency: 'RON',
      listingType: 'other',
      realForm: 'bond',
      exposureKind: 'real',
      direction: 'long',
      moneyIn: '',
      lots: [{ id: 'lot-off', shares: '15', price: '1.000,50', boughtOn: '' }],
      stated: null,
    },
    'xtb',
    asOf,
  );
  assert.ok(offlineCheck.ok);

  const cfdCheck = validateHoldingDraft(
    {
      id: 'hold-cfd-3',
      code: 'AAPL',
      isin: 'US0378331005',
      name: 'Apple Inc.',
      exchange: 'NASDAQ',
      currency: 'USD',
      listingType: 'stock',
      exposureKind: 'cfd',
      direction: 'short',
      moneyIn: '1,234.56',
      lots: [{ id: 'lot-cfd', shares: '5', price: '250,25', boughtOn: '2026-11-12' }],
      stated: { price: 248.1, on: asOf },
    },
    'xtb',
    asOf,
  );
  assert.ok(cfdCheck.ok);

  const ronCash = validateCashEntry('RON', '2.500,75');
  const eurCash = validateCashEntry('EUR', '850.25');
  assert.ok(ronCash.ok && eurCash.ok);

  const typedAccount: BookAccount = {
    broker: 'xtb',
    source: 'typed',
    asOf,
    cash: [ronCash.entry, eurCash.entry],
    holdings: [shareCheck.holding, offlineCheck.holding, cfdCheck.holding],
  };

  const book = createSavedBook(memoryDatabase().db, () => now);
  await book.save(typedAccount);

  const before = await book.everything();
  const copyText = makeCopy(before, now.toISOString(), {}, []);
  const checked = checkCopy(copyText, []);

  const restored = createSavedBook(memoryDatabase().db, () => now);
  await restored.replace(checked.book);
  assert.deepEqual(await restored.everything(), before);
});
