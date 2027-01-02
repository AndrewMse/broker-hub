import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BookAccount, BookHolding } from '../book/types.ts';
import { quoteOf, readChart } from '../prices/parse.ts';
import type { StockFacts } from '../prices/types.ts';
import { knownFrom, leading, movesOf, partly } from './moves.ts';
import type { Known } from './types.ts';
import { dayName, optionsLine, phoneDay, reason, untilTomorrow } from './words.ts';

// All invented

const holding = (h: Partial<BookHolding> = {}): BookHolding => ({
  id: 'a', broker: 'ibkr', code: 'AAA', isin: null, name: 'Invented A', form: 'share', qty: 10,
  currency: 'USD', lots: [], moneyIn: null, option: null, stated: null, ...h,
});
const account = (holdings: BookHolding[], a: Partial<BookAccount> = {}): BookAccount => ({
  broker: 'ibkr', source: 'connected', asOf: '2027-01-08', cash: [], holdings, ...a,
});
const known = (k: Partial<Known> = {}): Known => ({
  price: 110, at: '2027-01-08T20:00:00Z', previousClose: 100, previousDay: '2027-01-07', currency: 'USD',
  timezone: 'America/New_York', coin: false, splits: [], ...k,
});
const prices = (k: Partial<Known> = {}) => new Map([['AAA', known(k)]]);
const rates = new Map([['USD', 0.9]]);
const one = (accounts: BookAccount[], map = prices(), r = rates) => movesOf(accounts, map, r);

test('quantity x change x rate, summed per stock across brokers', () => {
  const m = one([account([holding()]), account([holding({ id: 'b', broker: 'etoro', qty: 5 })], { broker: 'etoro' })]);
  assert.equal(m.days.length, 1);
  assert.equal(m.days[0].rows.length, 1);
  assert.equal(m.days[0].total, 135);
  assert.deepEqual(m.days[0].rows[0].brokers, ['ibkr', 'etoro']);
  assert.ok(Math.abs(m.days[0].rows[0].change! - 0.1) < 1e-9);
  assert.equal(partly(m), false);
});

test('a short position and a CFD count with their sign and full size', () => {
  const m = one([account([holding({ qty: -3, form: 'cfd', moneyIn: 20 })])]);
  assert.equal(m.days[0].total, -27);
});

test('biggest effect first, down as well as up', () => {
  const map = new Map([['AAA', known()], ['BBB', known({ price: 50 })]]);
  const m = one([account([holding(), holding({ id: 'b', code: 'BBB', name: 'Invented B' })])], map);
  assert.deepEqual(m.days[0].rows.map((r) => r.amount), [-450, 90]);
});

test('options and anything without a figure are left out, never counted as 0', () => {
  const m = one(
    [account([
      holding({ id: 'o', option: { kind: 'put', strike: 1, expiry: '2027-02-01', multiplier: 100 }, qty: -1 }),
      holding({ id: 'n', code: null, name: 'No code' }),
      holding({ id: 'p', code: 'NOPREV', name: 'No close' }),
      holding({ id: 'r', code: 'EUR', name: 'No rate', currency: 'EUR' }),
      holding({ id: 'c', code: 'GBP', name: 'Other money' }),
    ])],
    new Map([['NOPREV', known({ previousClose: null })], ['EUR', known({ currency: 'EUR' })], ['GBP', known({ currency: 'GBP' })]]),
  );
  assert.equal(m.days.length, 0);
  assert.equal(m.options, 1);
  assert.deepEqual(m.left.map((l) => l.why).sort(), ['currency', 'noPrevious', 'noPrice', 'noRate']);
  assert.equal(m.held, 5);
  assert.equal(partly(m), true);
});

test('each day has its own total', () => {
  const map = new Map([['AAA', known()], ['BBB', known({ at: '2027-01-11T12:00:00Z', previousDay: '2027-01-08', timezone: 'Europe/London' })]]);
  const m = one([account([holding(), holding({ id: 'b', code: 'BBB', name: 'Invented B' })])], map);
  assert.deepEqual(m.days.map((d) => [d.day, d.total]), [['2027-01-11', 90], ['2027-01-08', 90]]);
});

test('the day is the exchange’s, and coins have one at weekends', () => {
  const map = new Map([['AAA', known({ at: '2027-01-08T23:30:00Z', timezone: 'Asia/Tokyo' })], ['BTC', known({ at: '2027-01-09T08:00:00Z', timezone: 'UTC', coin: true })]]);
  const m = one([account([holding(), holding({ id: 'b', code: 'BTC', name: 'Coin', form: 'crypto' })])], map);
  assert.deepEqual(m.days.map((d) => d.day), ['2027-01-09']);
  assert.equal(m.days[0].rows.filter((r) => r.coin).length, 1);
});

test('a split since the close leaves the stock out', () => {
  for (const date of ['2027-01-08', '2027-01-11']) {
    const m = one([account([holding()])], prices({ splits: [{ date, ratio: 2 }], previousClose: 220 }));
    assert.equal(m.days.length, 0);
    assert.equal(m.left[0].why, 'split');
  }
});

test('an unanswered split of typed shares is applied to both prices', () => {
  const typed = account([holding()], { source: 'typed', asOf: '2026-12-01' });
  const m = one([typed], prices({ splits: [{ date: '2026-12-15', ratio: 4 }] }));
  assert.equal(m.days[0].total, 10 * 40 * 0.9);
});

test('a connected price far from the broker’s is left out', () => {
  const m = one([account([holding({ stated: { price: 400, on: '2027-01-07' } })])]);
  assert.equal(m.left[0].why, 'mismatch');
});

test('pence are turned into pounds for both prices', () => {
  const chart = readChart({ chart: { result: [{
    meta: { symbol: 'X.L', currency: 'GBp', exchangeTimezoneName: 'Europe/London', regularMarketPrice: 510, regularMarketTime: Date.parse('2027-01-08T16:00:00Z') / 1000 },
    timestamp: [Date.parse('2027-01-07T08:00:00Z') / 1000, Date.parse('2027-01-08T08:00:00Z') / 1000],
    indicators: { quote: [{ close: [500, 510] }] },
  }] } });
  assert.ok(chart.ok);
  const quote = quoteOf(chart.value);
  assert.ok(quote.ok);
  const facts = { ...quote.value, points: [{ date: '2027-01-07', close: 5 }], splits: [] } as unknown as StockFacts;
  const k = knownFrom(facts);
  assert.equal(k.previousDay, '2027-01-07');
  const m = movesOf([account([holding({ code: 'X.L', currency: 'GBP', qty: 100 })])], new Map([['X.L', k]]), new Map([['GBP', 1]]));
  assert.ok(Math.abs(m.days[0].total - 10) < 1e-9);
});

test('shares bought that day move only from the price paid', () => {
  const lots = [{ boughtOn: '2026-03-01', qty: 6, price: 50 }, { boughtOn: '2027-01-08', qty: 4, price: 108 }];
  const m = one([account([holding({ lots })])], prices(), new Map([['USD', 1]]));
  assert.equal(m.days[0].total, 6 * 10 + 4 * 2);
  assert.equal(m.days[0].rows[0].bought, true);
});

test('all bought that day needs no earlier close', () => {
  const m = one([account([holding({ lots: [{ boughtOn: '2027-01-08', qty: 10, price: 100 }] })])], prices({ previousClose: null, previousDay: null }));
  assert.equal(m.days[0].total, 90);
  assert.equal(m.days[0].rows[0].change, null);
});

test('shares bought after the latest price did not move with it', () => {
  const m = one([account([holding({ lots: [{ boughtOn: '2027-01-09', qty: 10, price: 100 }] })])]);
  assert.equal(m.left[0].why, 'boughtSince');
});

test('purchases that don’t add up count from the close, and say so', () => {
  const m = one([account([holding({ lots: [{ boughtOn: '2027-01-08', qty: 4, price: 108 }] })])]);
  assert.equal(m.days[0].total, 90);
  assert.equal(m.days[0].rows[0].unplaced, true);
});

test('only today is called today', () => {
  assert.equal(dayName('2027-01-08', '2027-01-08'), 'Today');
  assert.match(dayName('2027-01-08', '2027-01-09'), /Fri/);
  assert.equal(phoneDay(new Date(2027, 0, 9, 0, 5)), '2027-01-09');
  assert.match(optionsLine(2), /^2 options/);
});

test('a newer day of coins alone doesn’t lead', () => {
  const map = new Map([['AAA', known()], ['BTC', known({ at: '2027-01-09T08:00:00Z', timezone: 'UTC', coin: true })]]);
  const coin = holding({ id: 'b', code: 'BTC', name: 'Coin', form: 'crypto' });
  assert.equal(leading(one([account([holding(), coin])], map).days).day, '2027-01-08');
  assert.equal(leading(one([account([coin])], map).days).day, '2027-01-09');
});

const later = (qty: number) => ({ boughtOn: '2027-01-09', qty, price: 108 });

test('a holding with no value in the total still counts, and says it is outside it', () => {
  const m = one([account([holding({ form: 'cfd', lots: [{ boughtOn: '2026-01-05', qty: 10, price: 90 }] })])]);
  assert.equal(m.days[0].total, 90);
  assert.equal(m.days[0].outside, 90);
  assert.equal(m.days[0].rows[0].outside, 'all');
});

test('only the part outside the total is told apart', () => {
  const m = one([account([holding(), holding({ id: 'c', form: 'cfd', qty: 5 })])]);
  assert.equal(m.days[0].total, 135);
  assert.equal(m.days[0].outside, 45);
  assert.equal(m.days[0].rows[0].outside, 'part');
  const inside = one([account([holding()])]);
  assert.equal(inside.days[0].outside, null);
  assert.equal(inside.days[0].rows[0].outside, null);
});

test('purchases after the price are matched with a tolerance', () => {
  for (const [qty, parts] of [[0.3, [0.1, 0.2]], [0.7 + 0.2 + 0.1, [0.1, 0.2, 0.7]]] as const) {
    const m = one([account([holding({ qty, lots: parts.map(later) })])]);
    assert.equal(m.days.length, 0);
    assert.equal(m.left[0].why, 'boughtSince');
  }
});

test('part bought after the price: the old part counts and the rest is named', () => {
  const lots = [{ boughtOn: '2026-01-01', qty: 4, price: 50 }, later(6)];
  const m = one([account([holding({ lots })])]);
  assert.equal(m.days[0].total, 4 * 10 * 0.9);
  assert.equal(m.days[0].rows[0].later, true);
  assert.equal(m.left[0].why, 'someBoughtSince');
  assert.equal(partly(m), true);
});

test('old broker data after a split counts the size the total does', () => {
  const old = account([holding({ stated: { price: 200, on: '2026-12-20' } })], { asOf: '2026-12-20' });
  const m = one([old], prices({ splits: [{ date: '2026-12-28', ratio: 2 }] }));
  assert.equal(m.days[0].total, 10 * 2 * 10 * 0.9);
  assert.equal(m.left.length, 0);
});

test('what the broker prices has no market price rather than no price', () => {
  const stated = { price: 0.98, on: '2027-01-07' };
  const m = one([account([holding({ code: null, form: 'bond', stated }), holding({ id: 'n', code: null, name: 'Bare' })])]);
  assert.deepEqual(m.left.map((l) => [l.name, l.why]), [['Bare', 'noPrice'], ['Invented A', 'noMarket']]);
  assert.equal(reason('noMarket'), 'No market price found');
});

test('the wait until the date changes', () => {
  assert.equal(untilTomorrow(new Date(2027, 0, 8, 23, 59, 0)), 61_000);
  assert.equal(untilTomorrow(new Date(2027, 0, 9, 0, 0, 1)), 86_400_000);
});

test('a move the total doesn’t rely on isn’t counted here either, and one it does is', () => {
  const held = (stated: BookHolding['stated']) => one([account([holding({ stated })], { asOf: '2027-01-07' })], prices({ price: 68, previousClose: 100 }));
  const left = held({ price: 100, on: '2027-01-07' });
  assert.deepEqual([left.days.length, left.left[0].why], [0, 'jump']);
  assert.ok(Math.abs(held({ price: 69, on: '2027-01-07' }).days[0].total + 288) < 1e-9);
  assert.ok(Math.abs(held(null).days[0].total + 288) < 1e-9);
});

test('shares the broker counted before a split move by all of it', () => {
  const closes = [{ date: '2027-01-05', close: 97 }, { date: '2027-01-06', close: 100 }, { date: '2027-01-07', close: 105 }];
  const m = one([account([holding({ stated: { price: 200, on: '2027-01-06' } })], { asOf: '2027-01-06' })],
    prices({ previousClose: 105, splits: [{ date: '2027-01-06', ratio: 2 }], closes }));
  assert.ok(Math.abs(m.days[0].total - 90) < 1e-9);
});

test('a purchase on a day without a close leaves the day’s move unknown', () => {
  const m = one([account([holding({ lots: [{ qty: 10, price: 80, boughtOn: '2027-01-07' }] })])], prices({ previousDay: '2027-01-06' }));
  assert.deepEqual([m.days.length, m.left[0].why], [0, 'noPrevious']);
});

test('a very small amount of a coin still counts', () => {
  const m = one([account([holding({ form: 'crypto', qty: 5e-7 })])], prices({ price: 120000, previousClose: 100000, coin: true }));
  assert.ok(Math.abs(m.days[0].total - 0.009) < 1e-9);
});

test('a later broker price of the same day counts, as in the total', () => {
  const at = (on: string) => one([account([holding({ stated: { price: 125, on } })])], prices(), new Map([['USD', 1]])).days[0];
  assert.equal(at('2027-01-08T20:30:00Z').total, 250);
  assert.equal(at('2027-01-08').total, 250);
  assert.ok(Math.abs(at('2027-01-08T20:30:00Z').rows[0].change! - 0.25) < 1e-9);
});

test('the closes around an old broker price are kept', () => {
  const points = [...Array(60)].map((_, i) => ({ date: new Date(Date.UTC(2026, 9, 1 + i)).toISOString().slice(0, 10), close: 100 }));
  const facts = { listing: { currency: 'USD', timezone: 'UTC' }, price: 1, at: '2027-01-08T20:00:00Z', previousClose: 1, points, splits: [] } as unknown as StockFacts;
  assert.ok(!knownFrom(facts).closes!.some((p) => p.date === '2026-10-05'));
  assert.ok(knownFrom(facts, ['2026-10-05']).closes!.some((p) => p.date === '2026-10-05'));
});

test('a price the total rejects as something else is never counted, by the same limit', () => {
  const closes = [{ date: '2027-01-07', close: 74 }];
  const wrong = one([account([holding({ stated: { price: 100, on: '2027-01-08T09:00:00Z' } })])], prices({ price: 75, previousClose: 74, closes }));
  assert.deepEqual([wrong.days.length, wrong.left[0].why], [0, 'mismatch']);
  const edge = one([account([holding({ stated: { price: 100, on: '2027-01-07' } })], { asOf: '2027-01-07' })], prices({ price: 85.5, previousClose: 84, closes: [{ date: '2027-01-07', close: 84 }] }));
  assert.deepEqual([edge.days.length, edge.left[0].why], [0, 'mismatch']);
});

test('a broker price from after hours keeps counting past midnight at the exchange', () => {
  const at = (on: string) => one([account([holding({ stated: { price: 93, on } })])], prices({ price: 101 }), new Map([['USD', 1]])).days[0];
  assert.deepEqual(['2027-01-09T04:00:00Z', '2027-01-09T06:00:00Z', '2027-01-11T08:00:00Z'].map((on) => [at(on).day, at(on).total]), Array(3).fill(['2027-01-08', -70]));
});
