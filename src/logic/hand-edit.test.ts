import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BookHolding } from '../book/types.ts';
import { draftFromHolding, editProblem, validateCashEntry, validateHoldingDraft } from './hand-account.ts';

const today = '2026-12-31';
const base: BookHolding = {
  id: 'x', broker: 'ibkr', code: 'ACME', isin: 'US0000000001', name: 'Acme', form: 'share', qty: 10, currency: 'USD',
  lots: [{ boughtOn: null, qty: 10, price: 120 }], moneyIn: null, option: null, stated: { price: 100, on: '2026-12-30' },
};
const of = (over: Partial<BookHolding>): BookHolding => ({ ...base, ...over });
const lots = (...sizes: [number, number][]) => sizes.map(([qty, price]) => ({ boughtOn: '2026-01-05', qty, price }));

const kinds: Record<string, BookHolding> = {
  share: base,
  'stated price and none': of({ stated: null }),
  etf: of({ form: 'etf' }),
  bond: of({ form: 'bond', code: null, qty: 1000, lots: lots([1000, 0.99]) }),
  crypto: of({ broker: 'etoro', form: 'crypto', code: 'BTC-USD', qty: 0.123456789, lots: lots([0.123456789, 80000]) }),
  future: of({ form: 'other', code: null, isin: null, qty: 2, stated: null, lots: lots([2, 5012.25]) }),
  'copied, in several purchases': of({ broker: 'etoro', qty: 0.1 + 0.2 + 0.7, lots: lots([0.1, 90], [0.2, 100], [0.7, 601 / 6]) }),
  'two accounts, added in another order': of({ qty: 0.1 + (0.2 + 0.7), lots: lots([0.1, 90], [0.2, 100], [0.7, 110]) }),
  'three decimals': of({ qty: 1.234, lots: lots([1.234, 1.125]) }),
  cfd: of({ broker: 'etoro', form: 'cfd', moneyIn: 200 }),
  'short cfd': of({ broker: 'etoro', form: 'cfd', qty: -3, moneyIn: 66, lots: lots([-3, 100]) }),
  'sold short': of({ qty: -10, lots: lots([-10, 120]) }),
  'borrowed, not a cfd': of({ broker: 'etoro', form: 'other', qty: 50, moneyIn: 1000, lots: lots([50, 100]) }),
  'cfd with unknown money in': of({ form: 'cfd' }),
  option: of({ form: 'option', qty: -2, lots: lots([-2, 3]), option: { kind: 'put', strike: 90, expiry: '2027-01-15', multiplier: 100 } }),
  'without purchases': of({ lots: [] }),
  'purchases for only part': of({ lots: lots([4, 120]) }),
  'purchases both ways': of({ lots: lots([15, 100], [-5, 110]) }),
};
const onlyRemovable = ['sold short', 'borrowed, not a cfd', 'cfd with unknown money in', 'option', 'without purchases', 'purchases for only part', 'purchases both ways'];

test('an unchanged edit saves exactly the same holding, or editing isn’t offered', () => {
  for (const [kind, holding] of Object.entries(kinds)) {
    const problem = editProblem(holding, today);
    assert.equal(problem !== null, onlyRemovable.includes(kind), `${kind}: ${problem}`);
    if (problem) continue;
    const saved = validateHoldingDraft(draftFromHolding(holding), holding.broker, today);
    assert.ok(saved.ok, kind);
    assert.deepEqual(saved.holding, holding, kind);
  }
});

test('a changed number of shares is saved', () => {
  const draft = draftFromHolding(kinds['copied, in several purchases']);
  draft.lots[0] = { ...draft.lots[0], shares: '5', sharesConfirmed: null };
  const saved = validateHoldingDraft(draft, 'etoro', today);
  assert.ok(saved.ok && Math.abs(saved.holding.qty - 5.9) < 1e-9);
});

test('cash can be borrowed or nothing at all', () => {
  assert.deepEqual(validateCashEntry('EUR', '-500'), { ok: true, entry: { currency: 'EUR', amount: -500 } });
  assert.deepEqual(validateCashEntry('EUR', '0'), { ok: true, entry: { currency: 'EUR', amount: 0 } });
  assert.deepEqual(validateCashEntry('EUR', '1.234', { forText: '1.234', value: 1.234 }), { ok: true, entry: { currency: 'EUR', amount: 1.234 } });
  const unclear = validateCashEntry('EUR', '-1,234');
  assert.ok(!unclear.ok && unclear.amountChoices?.[0] === -1.234);
  assert.ok(!validateCashEntry('EUR', '').ok && !validateCashEntry('EUR', 'lots').ok);
});
