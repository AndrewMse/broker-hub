import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Prices, Quote, StockFacts } from '../prices/types.ts';
import { exposureOf } from './exposure.ts';
import { callDelta, optionDelta } from './greeks.ts';
import { loadMarket, type Market } from './market.ts';
import { brokerAccountsOf, portfolioOf } from './portfolio.ts';
import { applySplit, pendingSplits, typedAccount } from './splits.ts';
import { seriesOf } from './history.ts';
import { todaysTotals } from './totals.ts';
import type { BookAccount, BookHolding } from './types.ts';

const now = new Date('2026-12-31T18:00:00Z');
const near = (a: number | null | undefined, b: number) => assert.ok(a != null && Math.abs(a - b) < 1e-6, `${a} != ${b}`);

const holding = (h: Partial<BookHolding> & Pick<BookHolding, 'id' | 'broker' | 'qty'>): BookHolding => ({
  code: null, isin: null, name: h.id, form: 'share', currency: 'USD', lots: [], moneyIn: null, option: null, stated: null, ...h,
});
const account = (broker: BookAccount['broker'], holdings: BookHolding[], cash: BookAccount['cash'] = [], over: Partial<BookAccount> = {}): BookAccount => ({
  broker, source: 'connected', asOf: '2026-12-30', cash, holdings, ...over,
});
const quote = (code: string, price: number, over: { currency?: string; at?: string; type?: Quote['listing']['type']; previousClose?: number } = {}): [string, Quote] => [
  code,
  {
    price,
    at: over.at ?? '2026-12-31T17:00:00.000Z',
    previousClose: over.previousClose ?? null,
    listing: { code, name: code, exchange: 'x', timezone: 'America/New_York', currency: over.currency ?? 'USD', type: over.type ?? 'stock' },
  },
];
const market = (quotes: [string, Quote][] = [], over: Partial<Market> = {}): Market => ({
  quotes: new Map(quotes),
  rates: new Map([['USD', 1], ['EUR', 1.1], ['RON', 0.22]]),
  // Typed shares need their splits known before today's price counts
  facts: new Map([['TLV.RO', { splits: [] } as unknown as StockFacts]]),
  unreached: false,
  ...over,
});

const apple = (broker: BookAccount['broker'], qty: number, over: Partial<BookHolding> = {}) =>
  holding({ id: `${broker}-aapl`, broker, qty, code: 'AAPL', name: 'Apple', lots: [{ boughtOn: '2025-01-02', qty, price: 80 }], stated: { price: 100, on: '2026-12-31' }, ...over });

const book = (): BookAccount[] => [
  account('ibkr', [
    apple('ibkr', 10, { isin: 'US0378331005' }),
    holding({ id: 'put', broker: 'ibkr', qty: -1, form: 'option', code: 'AAPL', name: 'Apple put', lots: [{ boughtOn: null, qty: -1, price: 4 }], option: { kind: 'put', strike: 90, expiry: '2027-03-19', multiplier: 100 }, stated: { price: 2, on: '2026-12-30' } }),
    holding({ id: 'noprice', broker: 'ibkr', qty: 5, currency: 'EUR', lots: [{ boughtOn: null, qty: 5, price: 3 }] }),
  ], [{ currency: 'EUR', amount: 1000 }, { currency: 'CHF', amount: 50 }]),
  account('etoro', [
    apple('etoro', 2),
    holding({ id: 'cfd', broker: 'etoro', qty: -4, form: 'cfd', code: 'NVDA', name: 'Nvidia', moneyIn: 300, lots: [{ boughtOn: null, qty: -4, price: 200 }], stated: { price: 180, on: '2026-12-31' } }),
  ], [{ currency: 'USD', amount: 410 }]),
  account('xtb', [holding({ id: 'tlv', broker: 'xtb', qty: 100, currency: 'RON', code: 'TLV.RO', lots: [{ boughtOn: '2026-01-01', qty: 100, price: 25 }] })], [{ currency: 'RON', amount: 900 }], { source: 'typed' }),
];
const quotes = [quote('AAPL', 100, { previousClose: 80 }), quote('TLV.RO', 30, { currency: 'RON' })];

test('brokers and rows add up to the same total, across currencies', () => {
  const p = portfolioOf(book(), 'USD', market(quotes), now);
  const total = 1000 - 200 + 1100 + 200 + (300 + 80) + 410 + 660 + 198;
  near(p.totalBase, total);
  near(p.byBroker.reduce((s, b) => s + b.valueBase!, 0), total);
  near(p.groups.reduce((s, g) => s + (g.valueBase ?? 0), 0) + p.cashBase!, total);
  near(p.byBroker.reduce((s, b) => s + b.share!, 0), 1);
  assert.equal(p.leftOut, 1);
  assert.equal(p.cashLeftOut, 1);
  assert.deepEqual(p.byBroker.map((b) => [b.broker.id, b.leftOut, b.source, b.asOf]), [['ibkr', 1, 'connected', '2026-12-30'], ['etoro', 0, 'connected', '2026-12-30'], ['xtb', 0, 'typed', '2026-12-30']]);
});

test('the same company at two brokers is one row', () => {
  const p = portfolioOf(book(), 'USD', market(quotes), now);
  const row = p.groups.find((g) => g.instrument.name === 'Apple')!;
  assert.deepEqual(row.holdings.map((h) => h.id).sort(), ['etoro-aapl', 'ibkr-aapl', 'put']);
  near(row.valueBase, 1000 + 200 - 200);
  near(row.instrument.price, 100);
  near(row.instrument.change1D, 0.25);
  assert.equal(row.instrument.symbol, 'AAPL');
  assert.equal(new Set(p.groups.map((g) => g.instrument.id)).size, p.groups.length);
  // The same ISIN on two exchanges is one company; different ISINs never merge
  const two = portfolioOf([
    account('ibkr', [holding({ id: 'a', broker: 'ibkr', qty: 1, isin: 'DE0000000001', code: 'X.DE' }), holding({ id: 'c', broker: 'ibkr', qty: 1, isin: 'US0000000009', code: 'X' })]),
    account('xtb', [holding({ id: 'b', broker: 'xtb', qty: 1, isin: 'DE0000000001', code: 'X' })]),
  ], 'USD', market(), now);
  assert.equal(two.groups.length, 2);
});

test('options, short positions and contracts bought and sold', () => {
  const p = portfolioOf(book(), 'USD', market(quotes), now);
  const put = p.groups.flatMap((g) => g.holdings).find((h) => h.id === 'put')!;
  assert.equal(put.quantity, -1);
  assert.equal(put.unitLabel, 'contracts');
  near(put.valueBase, -200);
  near(put.costBase, -400);
  assert.deepEqual(put.option, { right: 'put', strike: 90, expiry: '2027-03-19', multiplier: 100, currency: 'USD' });
  const short = portfolioOf([account('ibkr', [holding({ id: 's', broker: 'ibkr', qty: -2, lots: [{ boughtOn: null, qty: -2, price: 50 }], stated: { price: 40, on: '2026-12-31' } })])], 'USD', market(), now);
  near(short.groups[0].valueBase, -80);
  near(short.groups[0].returnPct, 0.2);
});

test('a CFD is the money put in plus its profit, and unknown without either', () => {
  const p = portfolioOf(book(), 'USD', market(quotes), now);
  const cfd = p.groups.flatMap((g) => g.holdings).find((h) => h.id === 'cfd')!;
  near(cfd.valueBase, 300 + -4 * (180 - 200));
  near(cfd.costBase, 300);
  const unknown = portfolioOf([account('ibkr', [holding({ id: 'c', broker: 'ibkr', qty: 1, form: 'cfd', lots: [{ boughtOn: null, qty: 1, price: 5 }], stated: { price: 6, on: '2026-12-31' } })])], 'USD', market(), now);
  assert.equal(unknown.totalBase, null);
  assert.equal(unknown.leftOut, 1);
});

test('a cost known for only part of a holding is not a cost', () => {
  const p = portfolioOf([account('xtb', [holding({ id: 'p', broker: 'xtb', qty: 10, lots: [{ boughtOn: null, qty: 4, price: 5 }], stated: { price: 6, on: '2026-12-31' } })])], 'USD', market(), now);
  assert.equal(p.groups[0].holdings[0].costBase, null);
  assert.equal(p.groups[0].returnPct, null);
});

test('the broker’s price is used unless Yahoo’s is newer and of the same thing', () => {
  const value = (stated: BookHolding['stated'], q: [string, Quote], source: BookAccount['source'] = 'connected') =>
    portfolioOf([account('ibkr', [apple('ibkr', 1, { stated })], [], { source })], 'USD', market([q], { facts: new Map(source === 'typed' ? [facts('AAPL')] : []) }), now).totalBase;
  const old = { price: 90, on: '2026-12-29' };
  near(value(old, quote('AAPL', 100)), 100);
  near(value({ price: 90, on: '2026-12-31T17:30:00.000Z' }, quote('AAPL', 100)), 90);
  near(value({ price: 90, on: '2026-12-31' }, quote('AAPL', 100)), 90);
  // Another currency, or far from the broker's price: maybe another listing, or a split
  near(value(old, quote('AAPL', 100, { currency: 'EUR' })), 90);
  near(value(old, quote('AAPL', 400)), 90);
  near(value(null, quote('AAPL', 100)), 100);
  // Typed in long ago: the price has simply moved
  near(value({ price: 10, on: '2026-01-01' }, quote('AAPL', 100), 'typed'), 100);
});

test('a missing rate leaves out, never counts as zero', () => {
  const p = portfolioOf(book(), 'USD', market(quotes, { rates: new Map([['USD', 1]]) }), now);
  assert.equal(p.leftOut, 2);
  assert.equal(p.cashLeftOut, 3);
  near(p.totalBase, p.byBroker.reduce((s, b) => s + (b.valueBase ?? 0), 0));
  assert.equal(p.byBroker.find((b) => b.broker.id === 'xtb')!.valueBase, null);
});

test('each broker in its own currency, with the same value in yours', () => {
  const list = brokerAccountsOf(book(), 'USD', market(quotes), now);
  const p = portfolioOf(book(), 'USD', market(quotes), now);
  const ibkr = list.find((b) => b.broker.id === 'ibkr')!;
  assert.equal(ibkr.currency, 'EUR');
  near(ibkr.value, (800 + 1100) / 1.1);
  near(ibkr.cash, 1000);
  near(ibkr.valueBase, p.byBroker[0].valueBase!);
  assert.deepEqual([ibkr.holdingsCount, ibkr.instrumentsOffered, ibkr.onlyHere, ibkr.leftOut], [3, null, null, 1]);
  const xtb = list.find((b) => b.broker.id === 'xtb')!;
  assert.equal(xtb.currency, 'RON');
  near(xtb.value, 3900);
});

const facts = (code: string, over: Partial<StockFacts> = {}): [string, StockFacts] => [
  code,
  { ...quote(code, 100)[1], low52w: null, high52w: null, average50d: null, average200d: null, volatility30d: null, volatility1y: 0.3, biggestDay: null, dividendLast: null, dividendYear: null, dividendNextGuess: null, splits: [], points: [], ...over },
];

test('option effect on a stock is an estimate only with enough to go on', () => {
  const without = exposureOf(book(), 'USD', market(quotes), now);
  assert.equal(without.stocks.find((s) => s.instrument.name === 'Apple')!.options, null);
  const withFacts = exposureOf(book(), 'USD', market(quotes, { facts: new Map([facts('AAPL'), facts('TLV.RO')]) }), now);
  const row = withFacts.stocks.find((s) => s.instrument.name === 'Apple')!;
  assert.ok(row.options! > 0 && row.options! < 10_000, String(row.options)); // a sold put adds
  near(row.total, row.shares + row.options!);
});

test('exposure counts CFDs at full size and says what it doesn’t know', () => {
  const e = exposureOf(book(), 'USD', market(quotes), now);
  const nvidia = e.stocks.find((s) => s.instrument.name === 'Nvidia')!;
  near(nvidia.cfd, -720);
  assert.deepEqual([nvidia.sector, nvidia.country, nvidia.beta], ['Unknown', 'Unknown', null]);
  assert.deepEqual([e.betaWeighted, e.spxDown1], [null, null]);
  // A total with something missing isn't one to take shares of
  assert.equal(e.netLiquidation, null);
  assert.deepEqual(e.bySector.map((b) => b.label), ['Unknown']);
  near(e.byCurrency.reduce((s, b) => s + b.value, 0), e.equity!);
  // Something is missing from the total, so no share of it is certain
  assert.deepEqual(e.alerts, []);
  assert.equal(e.leftOut, 2); // the holding without a price and the option that can't be estimated
});

test('funds and coins are not stocks, and a certain concentration warns', () => {
  const e = exposureOf([account('ibkr', [
    apple('ibkr', 10),
    holding({ id: 'fund', broker: 'ibkr', qty: 1, form: 'etf', stated: { price: 200, on: '2026-12-31' } }),
    holding({ id: 'coin', broker: 'ibkr', qty: 1, form: 'crypto', stated: { price: 50, on: '2026-12-31' } }),
  ])], 'USD', market(quotes), now);
  near(e.otherEquity, 200);
  near(e.nonEquity, 50);
  assert.deepEqual(e.alerts, [{ label: 'Apple', share: 0.8, limit: 0.15, basis: 'portfolio' }]);
});

test('option delta', () => {
  near(callDelta(100, 100, 1, 0.2), 0.539827837);
  near(optionDelta('put', 100, 100, 1, 0.2), 0.539827837 - 1);
});

test('only what is needed is asked of Yahoo, and failures are left unknown', async () => {
  const asked: string[] = [];
  const prices = {
    quote: async (code: string) => (asked.push(`quote ${code}`), code === 'AAPL' ? { ok: true, value: quotes[0][1] } : { ok: false, problem: 'offline' }),
    facts: async (code: string) => (asked.push(`facts ${code}`), { ok: false, problem: 'notFound' }),
    rate: async (from: string, to: string) => (asked.push(`rate ${from}${to}`), from === 'EUR' ? { ok: true, value: { rate: 1.1, at: '' } } : { ok: false, problem: 'offline' }),
  } as unknown as Prices;
  const m = await loadMarket(book(), 'USD', prices);
  assert.deepEqual(asked.sort(), ['facts AAPL', 'facts NVDA', 'facts TLV.RO', 'quote AAPL', 'quote NVDA', 'quote TLV.RO', 'rate CHFUSD', 'rate EURUSD', 'rate RONUSD']);
  assert.equal(m.unreached, true);
  assert.deepEqual([...m.rates], [['USD', 1], ['EUR', 1.1]]);
});

test('a split after the date of typed-in data is shown, and applied only when confirmed', () => {
  const typed = account('xtb', [
    holding({ id: 'x', broker: 'xtb', qty: 10, code: 'SPL', lots: [{ boughtOn: '2025-01-01', qty: 10, price: 400 }], stated: { price: 500, on: '2026-06-01' } }),
    holding({ id: 'o', broker: 'xtb', qty: 1, form: 'option', code: 'SPL', option: { kind: 'call', strike: 500, expiry: '2027-03-19', multiplier: 100 }, lots: [{ boughtOn: null, qty: 1, price: 10 }] }),
  ], [], { source: 'typed', asOf: '2026-06-01' });
  const m = market([quote('SPL', 55)], { facts: new Map([facts('SPL', { splits: [{ date: '2026-03-01', ratio: 2 }, { date: '2026-09-01', ratio: 10 }] })]) });
  const found = pendingSplits([typed], m.facts);
  assert.deepEqual(found.map((s) => [s.holding, s.date, s.ratio]), [['x', '2026-09-01', 10], ['o', '2026-09-01', 10]]);
  // Not yet confirmed: shares and price stay, and the value is still right
  near(portfolioOf([{ ...typed, holdings: [typed.holdings[0]] }], 'USD', m, now).totalBase, 10 * 55 * 10);

  const done = applySplit(applySplit(typed, found[0]), found[1]);
  const [x, o] = done.holdings;
  assert.equal(x.qty, 100);
  assert.deepEqual(x.lots, [{ boughtOn: '2025-01-01', qty: 100, price: 40 }]);
  assert.deepEqual(x.stated, { price: 50, on: '2026-06-01' });
  assert.equal(o.qty, 10);
  assert.equal(o.option!.strike, 50);
  assert.equal(o.lots[0].price, 1);
  assert.deepEqual(pendingSplits([done], m.facts), []);
  near(portfolioOf([{ ...done, holdings: [x] }], 'USD', m, now).totalBase, 100 * 55);
  // Connected holdings are the broker's business
  assert.deepEqual(pendingSplits([{ ...typed, source: 'connected' }], m.facts), []);
});

test('the chart has only the days saved, and nothing until there are two', () => {
  const totals = [
    { day: '2026-01-02', currency: 'USD', total: 90, changed: true },
    { day: '2026-12-30', currency: 'USD', total: 100, changed: false },
    { day: '2026-12-30', currency: 'EUR', total: 91, changed: false },
    { day: '2026-12-31', currency: 'USD', total: 110, changed: true },
  ];
  const series = seriesOf(totals, '1W', 'USD', '2026-12-31');
  assert.deepEqual(series.v, [100, 110]);
  assert.deepEqual(series.t, [Date.parse('2026-12-30T12:00:00Z'), Date.parse('2026-12-31T12:00:00Z')]);
  assert.deepEqual(series.volume, [0, 0]);
  assert.equal(seriesOf(totals, '1Y', 'USD', '2026-12-31').v.length, 3);
  assert.deepEqual(seriesOf(totals, '1Y', 'EUR', '2026-12-31'), { t: [], v: [], volume: [] });
});

test('two splits of one holding are one confirmation, with each price adjusted for those after it', () => {
  const typed = account('xtb', [holding({ id: 'x', broker: 'xtb', qty: 1, code: 'SPL', lots: [{ boughtOn: null, qty: 1, price: 600 }], stated: { price: 300, on: '2026-07-01' } })], [], { source: 'typed', asOf: '2026-06-01' });
  const found = pendingSplits([typed], new Map([facts('SPL', { splits: [{ date: '2026-06-15', ratio: 2 }, { date: '2026-08-01', ratio: 3 }] })]));
  assert.deepEqual(found.map((s) => [s.date, s.ratio]), [['2026-08-01', 6]]);
  const [x] = applySplit(typed, found[0]).holdings;
  assert.equal(x.qty, 6);
  assert.equal(x.lots[0].price, 100);
  // The price of 1 July was entered after the first split, before the second
  assert.deepEqual(x.stated, { price: 100, on: '2026-07-01' });
});

test('no total is saved while Yahoo is out of reach, even with an older price to stand in', async () => {
  const answering = (rates: boolean) =>
    ({
      quote: async () => ({ ok: false, problem: 'notFound' }),
      facts: async () => ({ ok: false, problem: 'notFound' }),
      rate: async () => (rates ? { ok: true, value: { rate: 2, at: '' } } : { ok: false, problem: 'offline' }),
    }) as unknown as Prices;
  const accounts = [account('etoro', [apple('etoro', 1)], [{ currency: 'USD', amount: 5 }])];
  assert.deepEqual((await todaysTotals(accounts, answering(true), now)).map((t) => t.currency), ['USD', 'EUR', 'GBP', 'RON']);
  assert.deepEqual(await todaysTotals(accounts, answering(false), now), [{ currency: 'USD', total: 105 }]);
  assert.deepEqual(await todaysTotals([], answering(true), now), []);
  const offline = { ...answering(true), quote: async () => ({ ok: false, problem: 'offline' }) } as unknown as Prices;
  assert.deepEqual(await todaysTotals(accounts, offline, now), []);
});

test('editing one typed-in holding never hides a split waiting on another', () => {
  const typed = account('xtb', [apple('xtb', 10), holding({ id: 'tesla', broker: 'xtb', qty: 5, code: 'TSLA' })], [], { source: 'typed', asOf: '2026-06-01' });
  const split = new Map([facts('AAPL', { splits: [{ date: '2026-09-01', ratio: 2 }] }), facts('TSLA', { splits: [{ date: '2026-10-01', ratio: 3 }] })]);

  // Yahoo couldn't be reached, so nobody knew about the splits when Tesla was typed again
  const edited = typedAccount(typed, { today: '2026-12-31', splitsChecked: false, changed: 'tesla' });
  assert.equal(edited.asOf, '2026-06-01');
  assert.deepEqual(pendingSplits([edited], split).map((s) => s.name), ['Apple']);

  assert.deepEqual(pendingSplits([typedAccount(typed, { today: '2026-12-31', splitsChecked: true })], split), []);
});
