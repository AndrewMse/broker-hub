import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createStandInAnswers } from '../book/standin/answers.ts';
import { createStandInBook } from '../book/standin/book.ts';
import {
  draftFromHolding,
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
    { id: 'lot-2', shares: '40', price: '28.00', boughtOn: '2026-03-10' },
  ],
  stated: { price: 33, on: today },
});

test('purchase date is required at XTB, optional elsewhere, and refuses future or invalid dates', () => {
  assert.equal(validatePurchaseDate('', 'xtb', today).ok, false);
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
    stated: { price: 150, on: today }, // fell $10/share -> +$40 gain on 4 short shares -> $360 value
  };
  const checked = validateHoldingDraft(shortCfd, 'xtb', today);
  assert.equal(checked.ok, true);
  if (!checked.ok) return;

  assert.equal(checked.holding.qty, -4);
  assert.equal(checked.holding.lots[0].qty, -4);
  assert.equal(checked.holding.moneyIn, 320);

  // Round-trip back into draft keeps positive display shares and 'short' direction
  const reopened = draftFromHolding(checked.holding);
  assert.equal(reopened.exposureKind, 'cfd');
  assert.equal(reopened.direction, 'short');
  assert.equal(reopened.lots[0].shares, '4');

  // Verify with the book answers formula: value = 320 + (-4)*(150 - 160) = 360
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
