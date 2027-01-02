import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Prices, Problem, Quote, StockFacts } from '../prices/types.ts';
import { exposureOf } from './exposure.ts';
import { loadMarket } from './market.ts';
import { brokerAccountsOf, portfolioOf } from './portfolio.ts';
import { pendingSplits } from './splits.ts';
import { todaysTotals } from './totals.ts';
import type { BookAccount, BookHolding } from './types.ts';
import { subtotalOf } from '../logic/overview.ts';

const now = new Date('2026-12-31T18:00:00Z');
const apple: BookHolding = {
  id: 'a', broker: 'xtb', code: 'AAPL', isin: null, name: 'Apple', form: 'share', qty: 10, currency: 'USD',
  lots: [], moneyIn: null, option: null, stated: { price: 200, on: '2026-01-10' },
};
const typed = (holdings: BookHolding[], cash: BookAccount['cash'] = []): BookAccount => ({ broker: 'xtb', source: 'typed', asOf: '2026-12-01', cash, holdings });
const empty: BookAccount = { broker: 'etoro', source: 'connected', asOf: '2026-12-31', cash: [], holdings: [] };
// Friday's price, asked for at a weekend or holiday
const quote = { price: 50, at: '2026-12-24T17:00:00Z', previousClose: null, listing: { code: 'AAPL', currency: 'USD' } } as Quote;

const prices = (failing: Partial<Record<'quote' | 'facts' | 'rate', Problem>> = {}) => {
  const answer = <T>(what: 'quote' | 'facts' | 'rate', value: T) => async () =>
    failing[what] ? { ok: false as const, problem: failing[what] } : { ok: true as const, value };
  return { quote: answer('quote', quote), facts: answer('facts', { splits: [] } as unknown as StockFacts), rate: answer('rate', { rate: 1, at: '' }) } as unknown as Prices;
};
const usd = async (accounts: BookAccount[], failing = {}) => (await todaysTotals(accounts, prices(failing), now)).find((t) => t.currency === 'USD')?.total;

test('no total is saved when something couldn’t be reached, whatever price could stand in', async () => {
  assert.equal(await usd([typed([apple])]), 500);
  for (const failing of [{ quote: 'offline' }, { quote: 'busy' }, { facts: 'busy' }, { quote: 'unreadable' }]) {
    assert.equal(await usd([typed([apple])], failing), undefined, JSON.stringify(failing));
  }
  // A rate: only the currencies that need it wait
  const totals = await todaysTotals([typed([apple])], prices({ rate: 'offline' }), now);
  assert.deepEqual(totals.map((t) => t.currency), ['USD']);
});

test('a holding that never has a price is left out without stopping the chart', async () => {
  const uncoded = { ...apple, id: 'n', code: null, stated: null };
  assert.equal(await usd([typed([apple, uncoded])]), 500);
  assert.equal(await usd([typed([apple, { ...apple, id: 'u', code: 'UNKNOWN', stated: null }])], {}), 1000);
  assert.equal(await usd([typed([uncoded], [{ currency: 'USD', amount: 7 }])]), 7);
});

test('nothing known is unknown, never 0, and real zero cash is 0', async () => {
  const unpriced = typed([{ ...apple, code: null, stated: null }]);
  assert.equal(portfolioOf([unpriced, empty], 'USD', { quotes: new Map(), rates: new Map([['USD', 1]]), facts: new Map(), unreached: false }, now).totalBase, null);
  assert.equal(await usd([unpriced, empty]), undefined);
  assert.equal(await usd([typed([], [{ currency: 'USD', amount: 0 }])]), 0);
  assert.equal(await usd([empty]), 0);

  const market = { quotes: new Map(), rates: new Map([['USD', 1]]), facts: new Map(), unreached: false };
  const unknownBroker = brokerAccountsOf([{ ...unpriced, broker: 'ibkr', holdings: [{ ...unpriced.holdings[0], broker: 'ibkr' }] }, empty], 'USD', market, now);
  assert.equal(subtotalOf(unknownBroker), null);
  assert.equal(subtotalOf(brokerAccountsOf([empty], 'USD', market, now)), 0);
});

test('a missing exchange rate or split lookup saves nothing, but a code Yahoo doesn’t know doesn’t stop the chart', async () => {
  const lei = { ...apple, id: 'l', code: null, currency: 'RON' };
  assert.equal(await usd([typed([apple, lei])], { rate: 'notFound' }), undefined);
  assert.equal(await usd([typed([apple], [{ currency: 'RON', amount: 5 }])], { rate: 'notFound' }), undefined);
  assert.equal(await usd([typed([apple], [{ currency: 'RON', amount: 0 }])], { rate: 'notFound' }), 500);
  // A new price with an old number of shares
  assert.equal(await usd([typed([apple])], { facts: 'notFound' }), undefined);
  // Neither found: the broker's own price, as always
  assert.equal(await usd([typed([apple])], { quote: 'notFound', facts: 'notFound' }), 2000);
});

test('a holding says whether its price or its exchange rate is missing, and the broker counts its left-out cash', () => {
  const market = { quotes: new Map(), rates: new Map([['USD', 1]]), facts: new Map(), unreached: false };
  const accounts = [typed([{ ...apple, currency: 'RON' }, { ...apple, id: 'b', code: 'MSFT', stated: null }], [{ currency: 'RON', amount: 5 }])];
  const missing = portfolioOf(accounts, 'USD', market, now).groups.flatMap((g) => g.holdings).map((h) => h.missing);
  assert.deepEqual(missing.sort(), ['price', 'rate']);
  assert.equal(brokerAccountsOf(accounts, 'USD', market, now)[0].baseLeftOut!.cash, 1);
});

test('exposure of a stock with only an option that can’t be estimated is unknown, not 0', () => {
  const put: BookHolding = { ...apple, form: 'option', qty: -1, option: { kind: 'put', strike: 150, expiry: '2027-03-19', multiplier: 100 } };
  const market = { quotes: new Map(), rates: new Map([['USD', 1]]), facts: new Map(), unreached: false };
  const [row] = exposureOf([typed([put])], 'USD', market, now).stocks;
  assert.deepEqual([row.total, row.share, row.options], [null, null, null]);
});

test('a broker’s own currency needs no rate through the display currency, and nothing owed or held is 0 anywhere', () => {
  const market = { quotes: new Map(), rates: new Map([['USD', 1]]), facts: new Map(), unreached: false };
  const lei = { ...apple, code: null, currency: 'RON', qty: 100, stated: { price: 30, on: '2026-12-01' } };
  const [xtb] = brokerAccountsOf([typed([lei], [{ currency: 'RON', amount: 5000 }])], 'USD', market, now);
  assert.deepEqual([xtb.value, xtb.cash, xtb.leftOut, xtb.cashLeftOut], [8000, 5000, 0, 0]);
  assert.deepEqual([xtb.valueBase, xtb.baseLeftOut], [null, { holdings: 1, cash: 1 }]);
  const empty = portfolioOf([typed([apple], [{ currency: 'RON', amount: 0 }])], 'USD', market, now);
  assert.deepEqual([empty.totalBase, empty.cashLeftOut], [2000, 0]);
});

test('a split the broker hasn’t counted yet never halves the total', async () => {
  const held: BookAccount = {
    broker: 'ibkr', source: 'connected', asOf: '2026-12-30', cash: [],
    holdings: [{ ...apple, broker: 'ibkr', qty: 100, stated: { price: 200, on: '2026-12-30' } }],
  };
  const at = (price: number, splits: { date: string; ratio: number }[] | null) => ({
    ...prices(),
    quote: async () => ({ ok: true, value: { ...quote, price, at: '2026-12-31T17:00:00Z' } }),
    facts: async () => (splits ? { ok: true, value: { splits } } : { ok: false, problem: 'notFound' }),
  }) as unknown as Prices;
  const total = async (p: Prices, account = held) => (await todaysTotals([account], p, now)).find((t) => t.currency === 'USD')?.total;
  const split = [{ date: '2026-12-31', ratio: 2 }];
  assert.equal(await total(at(101, split)), 20_200);
  assert.equal(await total(at(134, [{ date: '2026-12-31', ratio: 1.5 }])), 20_100);
  // A real fall, then one nothing is known about: the broker's own price
  assert.equal(await total(at(150, [])), 15_000);
  assert.equal(await total(at(101, null)), 20_000);
  // Once the broker has counted it
  const after = { ...held, asOf: '2026-12-31', holdings: [{ ...held.holdings[0], qty: 200, stated: { price: 100, on: '2026-12-31T10:00:00Z' } }] };
  assert.equal(await total(at(101, split), after), 20_200);
});

test('a split behind an ordinary looking price, without a broker price, and a real jump', async () => {
  const held: BookAccount = {
    broker: 'ibkr', source: 'connected', asOf: '2026-12-30', cash: [{ currency: 'EUR', amount: 0 }],
    holdings: [{ ...apple, broker: 'ibkr', qty: 100, stated: { price: 200, on: '2026-12-30' } }],
  };
  const at = (price: number, previousClose: number, date: string, ratio: number) => ({
    quote: async () => ({ ok: true, value: { ...quote, price, previousClose, at: '2026-12-31T17:00:00Z' } }),
    facts: async () => ({ ok: true, value: { splits: [{ date, ratio }] } }),
    // An amount of 0 euros needs no rate
    rate: async (from: string) => (from === 'EUR' ? { ok: false, problem: 'offline' } : { ok: true, value: { rate: 1, at: '' } }),
  }) as unknown as Prices;
  const total = async (p: Prices, account = held) => (await todaysTotals([account], p, now)).find((t) => t.currency === 'USD')?.total;
  assert.equal(await total(at(175, 160, '2026-12-31', 1.25)), 21_875);
  assert.equal(await total(at(51, 50, '2026-12-31', 4), { ...held, holdings: [{ ...held.holdings[0], stated: null }] }), 20_400);
  // Up 60% since yesterday's close: real, or half of a split. The broker's price until tomorrow, and nothing is saved.
  const jump = at(320, 200, '2026-12-29', 4);
  assert.equal(await total(jump), undefined);
  assert.equal(portfolioOf([held], 'USD', await loadMarket([held], 'USD', jump), now).totalBase, 20_000);
  // Nothing like the broker's price, today or yesterday: something else
  assert.equal(await total(at(900, 890, '2026-12-29', 4)), 20_000);
  // The day's change stays known while the shares are the old ones
  const shown = portfolioOf([held], 'USD', await loadMarket([held], 'USD', at(51, 50, '2026-12-31', 4)), now).groups[0].instrument;
  assert.equal(shown.price, 204);
  assert.ok(Math.abs(shown.change1D! - 0.02) < 1e-9);
});

const month = (closes: [string, number][], splits: { date: string; ratio: number }[], price: number): Quote =>
  ({ ...quote, price, at: '2026-12-31T17:00:00Z', previousClose: closes.at(-1)![1], splits, closes: closes.map(([date, close]) => ({ date, close })) });
const askedWith = async (held: BookAccount, answer: Quote) => {
  const asked: string[] = [];
  const p = {
    quote: async () => ({ ok: true, value: answer }),
    facts: async (code: string) => (asked.push(code), { ok: false, problem: 'notFound' }),
    rate: async () => ({ ok: true, value: { rate: 1, at: '' } }),
  } as unknown as Prices;
  const value = portfolioOf([held], 'USD', await loadMarket([held], 'USD', p), now).totalBase;
  const saved = (await todaysTotals([held], p, now)).find((t) => t.currency === 'USD')?.total;
  return { value, saved, asked: asked.length };
};
const connected = (qty: number, stated: number, asOf = '2026-12-30'): BookAccount => ({
  broker: 'ibkr', source: 'connected', asOf, cash: [], holdings: [{ ...apple, broker: 'ibkr', qty, stated: { price: stated, on: asOf } }],
});

test('the month that comes with a price is enough to see a split, and only older numbers need a year', async () => {
  const closes: [string, number][] = [['2026-12-01', 95], ['2026-12-29', 99], ['2026-12-30', 100]];
  const split = [{ date: '2026-12-31', ratio: 2 }];
  assert.deepEqual(await askedWith(connected(100, 200), month(closes, split, 101)), { value: 20_200, saved: 20_200, asked: 0 });
  assert.ok((await askedWith(connected(100, 200, '2026-11-20'), month(closes, split, 101))).asked > 0);
});

test('a price and closes from different sides of a split are never saved', async () => {
  const before: [string, number][] = [['2026-12-01', 190], ['2026-12-29', 198], ['2026-12-30', 200]];
  for (const [price, ratio] of [[50.5, 4], [20.2, 10], [2020, 0.1], [101, 2], [161, 1.25]]) {
    for (const splits of ratio === 1.25 ? [[{ date: '2026-12-31', ratio }]] : [[], [{ date: '2026-12-31', ratio }]]) {
      assert.deepEqual(await askedWith(connected(100, 200), month(before, splits, price)), { value: 20_000, saved: undefined, asked: 0 }, `${ratio}`);
    }
  }
  // The closes are new and the price is old
  const after: [string, number][] = [['2026-12-01', 95], ['2026-12-29', 100], ['2026-12-30', 100]];
  const r = await askedWith(connected(100, 200, '2026-12-29'), month(after, [{ date: '2026-12-31', ratio: 2 }], 200));
  assert.deepEqual([r.value, r.saved], [20_000, undefined]);
});

test('a real crash doesn’t bounce back while the broker’s price is old', async () => {
  const closes: [string, number][] = [['2026-12-01', 190], ['2026-12-29', 200], ['2026-12-30', 60]];
  assert.deepEqual(await askedWith(connected(100, 200, '2026-12-29'), month(closes, [], 61)), { value: 6100, saved: 6100, asked: 0 });
});

test('a day’s own close tells a small split from a big move', async () => {
  const closes: [string, number][] = [['2026-12-01', 110], ['2026-12-29', 111.1], ['2026-12-30', 101]];
  // 1.1 for 1 on the 31st, after a fall of 9% the day before
  assert.equal((await askedWith(connected(100, 111.1), month(closes, [{ date: '2026-12-31', ratio: 1.1 }], 101))).value, 11_110);
});

test('closes that don’t match the broker’s price on its own day mean an unlisted split', async () => {
  for (const ratio of [1.5, 2, 4, 10]) {
    const closes: [string, number][] = [['2026-12-01', 190 / ratio], ['2026-12-29', 198 / ratio], ['2026-12-30', 200 / ratio]];
    const r = await askedWith(connected(100, 200), month(closes, [], 202 / ratio));
    assert.deepEqual([r.value, r.saved], [20_000, 20_000], `${ratio}`);
  }
});

test('a split is noticed without yesterday’s close, and the day after while the older closes are still the old ones', async () => {
  const split = [{ date: '2026-12-31', ratio: 10 }];
  const unknown = { ...month([['2026-12-01', 190], ['2026-12-30', 200]], split, 20.2), previousClose: null };
  const r = await askedWith(connected(100, 200), unknown);
  assert.deepEqual([r.value, r.saved], [20_000, undefined]);
  const after = await askedWith(connected(100, 200, '2026-12-29'), month([['2026-12-28', 198], ['2026-12-29', 200], ['2026-12-30', 20.2]], [{ date: '2026-12-30', ratio: 10 }], 20.3));
  assert.deepEqual([after.value, after.saved], [20_000, undefined]);
});

test('a big move the broker has seen too doesn’t stop the history', async () => {
  // No trading since the fall, and the broker's price is newer
  const halted = { ...month([['2026-12-01', 5], ['2026-12-18', 5]], [], 2), at: '2026-12-21T17:00:00Z' };
  assert.deepEqual(await askedWith(connected(100, 2), halted), { value: 200, saved: 200, asked: 0 });
  const fell = month([['2026-12-01', 99], ['2026-12-30', 100]], [], 60);
  const today = connected(100, 61);
  today.holdings[0].stated = { price: 61, on: '2026-12-31T15:00:00Z' };
  assert.deepEqual(await askedWith(today, fell), { value: 6000, saved: 6000, asked: 0 });
});

test('a typed holding is worth the same on the morning of a split, whichever side the price is on', async () => {
  const typed = (price: number, closes: number, ratio = 4) => {
    const answer = month([['2026-12-01', closes], ['2026-12-30', closes]], [{ date: '2026-12-31', ratio }], price);
    const p = { quote: async () => ({ ok: true, value: answer }), facts: async () => ({ ok: true, value: { ...answer, points: answer.closes } }), rate: async () => ({ ok: true, value: { rate: 1, at: '' } }) } as unknown as Prices;
    const held: BookAccount = { ...connected(100, 200), source: 'typed', holdings: [{ ...apple, broker: 'xtb', qty: 100, stated: null }] };
    return loadMarket([held], 'USD', p).then((m) => portfolioOf([held], 'USD', m, now).totalBase);
  };
  assert.equal(await typed(200, 50), 20_000);
  assert.equal(await typed(51, 200), 20_400);
  assert.equal(await typed(51, 50), 20_400);
  assert.equal(await typed(20, 200, 0.1), 2000);
});

test('a price of 0 is no price', async () => {
  const r = await askedWith(connected(100, 200), { ...month([['2026-12-30', 200]], [], 0), previousClose: null });
  assert.equal(r.value, 20_000);
});

test('on the day of a split the broker’s own price tells whether it was counted', async () => {
  const total = async (ratio: number, qty: number, stated: number, asOf: string, price: number, points: [string, number][]) => {
    const held = { broker: 'etoro', source: 'connected', asOf, cash: [], holdings: [{ ...apple, broker: 'etoro', qty, stated: { price: stated, on: asOf } }] } as BookAccount;
    const p = {
      quote: async () => ({ ok: true, value: { ...quote, price, previousClose: points.at(-1)![1], at: '2026-12-31T17:00:00Z' } }),
      facts: async () => ({ ok: true, value: { price, previousClose: points.at(-1)![1], splits: [{ date: '2026-12-31', ratio }], points: points.map(([date, close]) => ({ date, close })) } }),
      rate: async () => ({ ok: true, value: { rate: 1, at: '' } }),
    } as unknown as Prices;
    return portfolioOf([held], 'USD', await loadMarket([held], 'USD', p), now).totalBase;
  };
  // Asked that morning, before the broker changed anything
  assert.equal(await total(2, 100, 200, '2026-12-31T08:00:00Z', 101, [['2026-12-29', 99], ['2026-12-30', 100]]), 20_200);
  assert.equal(await total(0.75, 100, 200, '2026-12-31T08:00:00Z', 268, [['2026-12-29', 264], ['2026-12-30', 266.67]]), 20_100);
  // Already counted, though it was still the day before in London
  assert.equal(await total(1.5, 150, 100, '2026-12-30T23:30:00Z', 98, [['2026-12-29', 99], ['2026-12-30', 100]]), 14_700);
  assert.equal(await total(2, 200, 100, '2026-12-30T23:30:00Z', 101, [['2026-12-29', 99], ['2026-12-30', 100]]), 20_200);
});

test('exposure: cash or a holding left out means no certain share', () => {
  const market = { quotes: new Map(), rates: new Map([['USD', 1]]), facts: new Map(), unreached: false };
  const held = { ...apple, stated: { price: 100, on: '2026-12-01' } };
  const cash = exposureOf([typed([held], [{ currency: 'CHF', amount: 90_000 }])], 'USD', market, now);
  assert.deepEqual([cash.netLiquidation, cash.stocks[0].share], [null, null]);
  const twice = exposureOf([typed([held, { ...held, id: 'b', stated: null }])], 'USD', market, now);
  assert.deepEqual([twice.stocks.length, twice.stocks[0].total, twice.stocks[0].share], [1, null, null]);
});

test('a typed option is never offered a split that skips an uneven one before it', () => {
  const option = { ...apple, form: 'option', option: { kind: 'call', strike: 300, expiry: '2027-06-18', multiplier: 100 } } as BookHolding;
  const splits = [{ date: '2026-12-10', ratio: 1.5 }, { date: '2026-12-20', ratio: 2 }];
  assert.deepEqual(pendingSplits([typed([option])], new Map([['AAPL', { splits } as unknown as StockFacts]])), []);
});

test('a 0 beside something unknown stays unknown', () => {
  const market = { quotes: new Map(), rates: new Map([['USD', 1]]), facts: new Map(), unreached: false };
  const euro = { ...apple, code: null, currency: 'EUR', stated: { price: 50, on: '2026-12-01' } };
  assert.equal(portfolioOf([typed([euro], [{ currency: 'RON', amount: 0 }])], 'USD', market, now).totalBase, null);
  assert.equal(brokerAccountsOf([typed([euro], [{ currency: 'USD', amount: 0 }])], 'USD', market, now)[0].valueBase, null);
});

test('a stock without a broker price that stopped trading after a fall doesn’t stop the history', async () => {
  const held = connected(100, 5);
  held.holdings[0].stated = null;
  const fell = (at: string) => ({ ...month([['2026-12-01', 5], ['2026-12-18', 5]], [], 2), at });
  assert.equal((await askedWith(held, fell('2026-12-21T17:00:00Z'))).saved, 200);
  assert.equal((await askedWith(held, fell('2026-12-31T17:00:00Z'))).saved, undefined);
});

test('a morning price in Sydney is from that day there, though it is still the day before in London', async () => {
  const held: BookAccount = { ...connected(10, 45, '2027-01-13'), source: 'connected' };
  const sydney = { ...month([['2027-01-12', 44], ['2027-01-13', 45]], [], 50), at: '2027-01-13T23:30:00Z' };
  sydney.listing = { ...sydney.listing, timezone: 'Australia/Sydney' };
  assert.equal((await askedWith(held, sydney)).value, 500);
});

test('a holding typed in during trading follows the price for the rest of that day', async () => {
  const typed: BookAccount = { ...connected(10, 100.5), source: 'typed', asOf: '2026-12-31', holdings: [{ ...apple, broker: 'xtb', qty: 10, stated: { price: 100.5, on: '2026-12-31T14:35:00Z' } }] };
  const answer = month([['2026-12-30', 100]], [], 108);
  const p = { quote: async () => ({ ok: true, value: answer }), facts: async () => ({ ok: true, value: { ...answer, points: answer.closes } }), rate: async () => ({ ok: true, value: { rate: 1, at: '' } }) } as unknown as Prices;
  assert.equal(portfolioOf([typed], 'USD', await loadMarket([typed], 'USD', p), now).totalBase, 1080);
});
