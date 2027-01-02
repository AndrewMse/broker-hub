import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Market } from '../book/market.ts';
import type { BookAccount, BookHolding } from '../book/types.ts';
import type { Quote, StockFacts } from '../prices/types.ts';
import { nearYearEnd, worthALook, type WorthInput } from './items.ts';

const now = new Date('2026-12-28T17:00:00Z');
const option = (id: string, code: string, kind: 'put' | 'call', strike: number, expiry: string, qty = -1): BookHolding => ({
  id, broker: 'ibkr', code, isin: null, name: code, form: 'option', qty, currency: 'USD', lots: [], moneyIn: null,
  option: { kind, strike, expiry, multiplier: 100 }, stated: null,
});
const facts = (price: number, dividendNextGuess: string | null = null) => ({ listing: { currency: 'USD' }, price, dividendNextGuess }) as unknown as StockFacts;
const market = (entries: [string, StockFacts][]): Market => ({ quotes: new Map(), rates: new Map(), facts: new Map(entries), unreached: false });
const account = (holdings: BookHolding[], asOf = '2026-12-28'): BookAccount => ({ broker: 'ibkr', source: 'connected', asOf, cash: [], holdings });
const look = (more: Partial<WorthInput>) =>
  worthALook({ accounts: [], market: market([]), now, declaration: null, lossDay: null, money: (n) => `$${n}`, date: (d) => d, ...more });

test('nothing when all is calm', () => {
  assert.deepEqual(look({ accounts: [account([option('p', 'KO', 'put', 90, '2027-03-19')])], market: market([['KO', facts(100)]]) }), []);
});

test('the most urgent comes first', () => {
  const got = look({
    accounts: [account([
      option('a', 'AAA', 'put', 90, '2027-03-19'),
      option('b', 'BBB', 'put', 100, '2026-12-31'),
      option('c', 'CCC', 'call', 10, '2027-03-19'),
      option('d', 'DDD', 'put', 50, '2026-12-30'),
    ])],
    market: market([['AAA', facts(93)], ['BBB', facts(94)], ['CCC', facts(11, '2027-02-01')], ['DDD', facts(80)]]),
  });
  assert.deepEqual(got.map((i) => i.id), ['option:ibkr:b', 'dividend:CCC', 'option:ibkr:c', 'option:ibkr:d', 'option:ibkr:a']);
  assert.equal(got[0].text, 'Your BBB put is past its agreed price of $100 and expires in 3 days.');
  assert.equal(got[3].text, 'Your DDD put at $50 expires in 2 days.');
  assert.match(got[4].text, /close to its agreed price/);
  for (const i of got) assert.doesNotMatch(i.text, /\b(buy|sell)\b/i);
});

test('an unknown price is said, and expired options are left alone', () => {
  const got = look({ accounts: [account([option('a', 'AAA', 'put', 90, '2027-03-19'), option('z', 'AAA', 'put', 90, '2026-12-01')])] });
  assert.deepEqual(got.map((i) => i.text), ['Your AAA put at $90 couldn’t be checked against the share price.']);
});

test('old figures and tax dates, only when they are near', () => {
  assert.deepEqual(look({ accounts: [account([], '2026-11-01')] }).map((i) => [i.to, i.text]), [
    ['brokers', 'Your Interactive Brokers figures are 57 days old.'],
  ]);
  assert.equal(look({ declaration: { year: 2026, by: '2027-05-25' } }).length, 0);
  assert.equal(look({ now: new Date('2027-05-24T12:00:00Z'), declaration: { year: 2026, by: '2027-05-25' } })[0].text, 'Your 2026 tax declaration is due tomorrow.');
  assert.equal(look({ lossDay: { year: 2026, day: '2026-12-28' } })[0].to, 'closeLoss');
  assert.equal(look({ lossDay: { year: 2026, day: '2026-12-27' } }).length, 0);
});

test('close-a-loss is worked out only near the end of the year', () => {
  assert.equal(nearYearEnd('2026-11-16'), true);
  assert.equal(nearYearEnd('2026-11-15'), false);
});

test('from the New York close on the expiry day an option is no longer open', () => {
  const accounts = [account([option('a', 'AAA', 'put', 90, '2026-12-28')])];
  const open = look({ accounts, market: market([['AAA', facts(80)]]), now: new Date('2026-12-28T20:59:00Z') });
  assert.equal(open.length, 1);
  assert.deepEqual(look({ accounts, market: market([['AAA', facts(80)]]), now: new Date('2026-12-28T21:00:00Z') }), []);
});

test('tax dates count days by the Romanian calendar, option dates by New York’s', () => {
  const declaration = { year: 2026, by: '2027-05-25' };
  // 06:00 on 25 May in Bucharest, still the 24th in New York
  assert.equal(look({ now: new Date('2027-05-25T03:00:00Z'), declaration })[0].text, 'Your 2026 tax declaration is due today.');
  assert.deepEqual(look({ now: new Date('2027-05-25T21:00:00Z'), declaration }), []);
  const lossDay = { year: 2026, day: '2026-12-28' };
  assert.deepEqual(look({ now: new Date('2026-12-28T23:00:00Z'), lossDay }), []);
  const got = look({ now: new Date('2026-12-28T23:00:00Z'), accounts: [account([option('b', 'BBB', 'put', 90, '2026-12-30')])], market: market([['BBB', facts(100)]]) });
  assert.equal(got[0].text, 'Your BBB put at $90 expires in 2 days.');
});

test('the agreed price isn’t compared while the stock’s price can’t be relied on', () => {
  const accounts = [account([option('p', 'KO', 'put', 90, '2027-03-19')])];
  const withQuote = (price: number, previousClose: number) =>
    ({ ...market([['KO', { ...facts(price), splits: [{ date: '2026-12-28', ratio: 2 }] } as StockFacts]]), quotes: new Map([['KO', { listing: { currency: 'USD' }, price, previousClose, at: '2026-12-28T17:00:00Z' } as Quote]]) });
  // The price already counts today's split but yesterday's close doesn't
  assert.match(look({ accounts, market: withQuote(50, 100) })[0].text, /couldn’t be checked/);
  // No way to know about splits
  assert.match(look({ accounts, market: { ...market([]), quotes: withQuote(50, 50).quotes } })[0].text, /couldn’t be checked/);
  assert.doesNotMatch(look({ accounts, market: withQuote(44, 45) })[0].text, /couldn’t/);
});
