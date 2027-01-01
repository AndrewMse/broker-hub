import assert from 'node:assert/strict';
import test from 'node:test';
import { emptyInputs } from '../../tax/inputs.ts';
import { account, sale, yearData } from '../../tax/fixtures.ts';
import { rulesFor } from '../../tax/rules.ts';
import { computeYear, type YearData } from '../../tax/year.ts';
import { readAmount, readCountry, readCurrency, readYear } from './entry.ts';
import {
  availableYears, byHand, cassHeadline, declarationText, hasForeignFigures, holdingName, romanianYear, shownCountries,
  splitGaps, taxHeadline, taxStatus, dividendLine, entryLine, type KnownYear,
} from './presentation.ts';

const known = (more: Partial<YearData> = {}): KnownYear => {
  const data = yearData(more);
  return {
    kind: 'real', known: true, year: data.year, currency: 'RON', rule: data.rule, complete: false,
    declareBy: rulesFor(data.year)!.declareBy, lastSellDay: `${data.year}-12-30`, rates: { gains: 0.16, dividends: 0.16, crypto: 0.16, cass: 0.1 },
    sources: [], leiRates: [], other: { rule: 'broker', taxDue: 0, cass: 0 }, rulesDiffer: false, ...computeYear(data)!,
  };
};
const typed = account({ source: 'typed' });
const full = { ...emptyInputs(), otherIncome: [{ year: 2026, amount: 0 }], statements: [{ from: '2026-01-01', to: '2026-12-31', trades: 0 }] };

test('the year is the one in Romania', () => {
  assert.equal(romanianYear(new Date('2026-12-31T21:59:00Z')), 2026);
  assert.equal(romanianYear(new Date('2026-12-31T22:00:00Z')), 2027);
});

test('years come from the rules, the trades and what was typed, never past this one', () => {
  const inputs = { ...emptyInputs(), losses: [{ year: 2022, country: 'US', amount: 1, leftAtStartOf: null }] };
  assert.deepEqual(availableYears(2027, [2025, 2026, 2027], ['2024-03-01', '2028-01-01'], inputs), [2027, 2026, 2025, 2024, 2022]);
  assert.deepEqual(availableYears(2026, [2025, 2026, 2027], []), [2026, 2025]);
});

test('a complete history is an estimate, and other income only touches CASS', () => {
  const year = known({ accounts: [typed], trades: [sale()], inputs: { ...full, otherIncome: [] } });
  // The broker's own figure stands in for the average price, so the total isn't final
  assert.equal(taxStatus(year), 'check');
  assert.match(taxHeadline(year).value, /Not final/);
  assert.match(cassHeadline(year).value, /At least/);
  assert.ok(splitGaps(year).covered.some((gap) => gap.code === 'coverage'));
  assert.equal(taxStatus(known({ accounts: [typed], inputs: { ...full, otherIncome: [] } })), 'estimate');
});

test('a missing part of the year leaves the total and CASS unknown', () => {
  const year = known({ accounts: [typed] });
  assert.equal(taxStatus(year), 'unknown');
  assert.equal(taxHeadline(year).value, 'Not final');
  assert.equal(cassHeadline(year).value, 'Not known yet');
});

test('missing eToro dividends make the total a least amount, and "none" clears it without an empty country', () => {
  const accounts = [{ ...account({ broker: 'etoro', source: 'connected', asOf: '2026-12-14' }) }];
  const trades = [sale({ broker: 'etoro', holding: 'etoro:1', at: '2026-01-02T10:00:00', realized: 0 })];
  assert.equal(taxStatus(known({ accounts, trades })), 'atLeast');
  const none = known({ accounts, trades, inputs: { ...full, dividends: [{ year: 2026, country: 'US', currency: 'RON', gross: 0, withheld: 0 }] } });
  assert.equal(taxStatus(none), 'estimate');
  assert.deepEqual(shownCountries(none), []);
});

test('the declaration list names countries, and says what is left to do', () => {
  const year = known({ accounts: [typed], trades: [sale({ realized: 1000 })], inputs: full });
  const text = declarationText(year);
  assert.match(text, /declare by 25 May 2027/);
  assert.match(text, /United States\nGains: 1,000 lei/);
  assert.match(text, /XTB isn’t included/);
  assert.ok(byHand(year).some((line) => line.includes('XTB')));
});

test('a sold holding is named by its number at the broker', () => {
  assert.equal(holdingName('ibkr:1', [{ id: 'ibkr:1', name: 'Apple' }]), 'Apple');
  assert.equal(holdingName('ibkr:265598', []), 'Interactive Brokers item 265598');
  assert.equal(holdingName('etoro:7:cfd:short', []), 'eToro item 7 (CFD, sold short)');
});

test('XTB alone is not something to estimate', () => {
  assert.equal(hasForeignFigures([{ broker: 'xtb' }], [], emptyInputs()), false);
  assert.equal(hasForeignFigures([{ broker: 'etoro' }], []), true);
});

test('typed amounts: comma, point, doubtful, none and mistakes', () => {
  assert.deepEqual(readAmount('1.234,5'), { status: 'ok', value: 1234.5 });
  assert.deepEqual(readAmount('4,5'), { status: 'ok', value: 4.5 });
  assert.deepEqual(readAmount('1,234'), { status: 'ambiguous', choices: [1.234, 1234] });
  assert.deepEqual(readAmount('1,234', { confirmed: { forText: '1,234', value: 1234 } }), { status: 'ok', value: 1234 });
  assert.deepEqual(readAmount('0'), { status: 'ok', value: 0 });
  assert.deepEqual(readAmount(''), { status: 'empty' });
  assert.equal(readAmount('0', { positive: true }).status, 'error');
  assert.equal(readAmount('-1').status, 'error');
  assert.equal(readAmount('abc').status, 'error');
  assert.equal(readCountry(' us '), 'US');
  assert.equal(readCountry('USA'), null);
  assert.equal(readCurrency('usd'), 'USD');
  assert.equal(readCurrency('XXX'), null);
  assert.equal(readYear('2025', 2026), 2025);
  assert.equal(readYear('2027', 2026), null);
});

test('the declaration list says "Unknown" for what isn’t fully known, never 0 or a part as the whole', () => {
  const trades = [sale({ realized: 500, currency: 'CAD', country: 'CA' }), sale({ holding: 'ibkr:2', realized: 100 })];
  const year = known({ accounts: [typed], trades, inputs: full, rate: (c) => (c === 'CAD' ? null : 4) });
  const text = declarationText(year);
  assert.match(text, /Canada\nGains: Unknown\nLosses: Unknown\nNet: Unknown/);
  assert.match(text, /Tax on gains: Unknown/);
  assert.match(text, /United States\nGains: 400 lei/);
  assert.match(text, /Tax: Unknown/);
  assert.match(text, /CASS: Unknown/);

  const part = declarationText(known({ accounts: [account({ source: 'typed' })] }));
  assert.match(part, /Gains and dividends: Unknown/);
  assert.match(part, /Crypto\nGains taxed: Unknown\nTax: Unknown/);

  // Dividends that weren't given leave the gains whole
  const etoro = declarationText(known({ accounts: [account({ broker: 'etoro' })], trades: [sale({ broker: 'etoro', holding: 'etoro:1' })] }));
  assert.match(etoro, /Dividends before tax: Unknown/);
  assert.match(etoro, /Gains: 100 lei/);
  assert.doesNotMatch(etoro, /Tax: Unknown/);
  assert.match(etoro, /CASS: At least/);
});

test('what isn’t settled is said in the list', () => {
  const year = { ...known({ accounts: [typed], trades: [sale()], inputs: full }), leiRates: [{ currency: 'USD', rate: 4, typed: false }] };
  const text = declarationText(year);
  assert.match(text, /isn’t settled which should/);
  assert.match(text, /average rate. It isn’t settled/);
});

test('each side of a flagged pair reads plainly', () => {
  assert.equal(entryLine({ from: 'statement', at: '2026-03-02T10:00:05', qty: -10, price: 200, realized: 1199 }, 'USD'), 'Statement: sold 10 at 200 USD, 2 March 2026 at 10:00, result 1,199 USD.');
  assert.equal(entryLine({ from: 'connection', at: '2026-03-02', qty: 5, price: 80, realized: null }, 'USD'), 'Connection: bought 5 at 80 USD, 2 March 2026, result unknown.');
  assert.equal(dividendLine({ key: 'k', holding: 'ibkr:csv-AAA', on: '2026-05-01', currency: 'USD', gross: 7, names: ['AAA', 'BBB'] }), '7 USD on 1 May 2026, listed as AAA in your statement and BBB in your connection.');
});
