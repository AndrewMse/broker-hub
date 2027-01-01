import assert from 'node:assert/strict';
import test from 'node:test';
import type { StockFacts } from '../../prices/types.ts';
import type { BookAccount, BookHolding } from '../types.ts';
import { calendarEvents, dividendCodes } from './calendar.ts';
import { optionDays } from './option-dates.ts';
import { openOptions } from './options.ts';

const expiry = '2027-02-19';
const now = new Date('2027-01-22T15:00:00Z');
const holding: BookHolding = {
  id: 'shares', broker: 'ibkr', code: 'ABC', isin: 'US1234567890', name: 'Invented stock',
  form: 'share', qty: 150, currency: 'USD', lots: [], moneyIn: null, option: null, stated: null,
};
const option = (id: string, kind: 'call' | 'put', qty: number): BookHolding => ({
  ...holding, id, qty, isin: null, form: 'option',
  option: { kind, expiry, strike: 100, multiplier: 100 },
  lots: [{ boughtOn: '2027-01-05', qty, price: 5 }],
  stated: { price: 2, on: '2027-01-21' },
});
const account = (...holdings: BookHolding[]): BookAccount => ({
  broker: 'ibkr', source: 'connected', asOf: '2027-01-21', holdings,
  cash: [{ currency: 'USD', amount: 12_000 }, { currency: 'EUR', amount: 90_000 }],
});

test('New York calendar rolls over at midnight, including month end and both DST changes', () => {
  for (const [on, before, after] of [
    ['2027-02-01', '2027-02-01T04:59:59Z', '2027-02-01T05:00:00Z'],
    ['2027-03-14', '2027-03-14T04:59:59Z', '2027-03-14T05:00:00Z'],
    ['2027-03-15', '2027-03-15T03:59:59Z', '2027-03-15T04:00:00Z'],
    ['2027-11-07', '2027-11-07T03:59:59Z', '2027-11-07T04:00:00Z'],
    ['2027-11-08', '2027-11-08T04:59:59Z', '2027-11-08T05:00:00Z'],
  ]) {
    const leg = option('leg', 'call', -1);
    leg.option!.expiry = on;
    assert.equal(optionDays(leg, new Date(before)), 1);
    assert.equal(optionDays(leg, new Date(after)), 0);
  }
});

test('allocates shares and cash once per broker and currency, in expiry order', () => {
  const laterCall = option('call-2', 'call', -1);
  laterCall.option!.expiry = '2027-03-19';
  const otherBroker = { ...account({ ...holding, broker: 'etoro', qty: 500 }), broker: 'etoro' as const };
  const positions = openOptions([otherBroker, account(laterCall, holding, option('call-1', 'call', -1),
    option('put-1', 'put', -1), option('put-2', 'put', -1))], 'RON', now).openPositions;
  const byId = Object.fromEntries(positions.map((p) => [p.id, p]));
  assert.deepEqual(byId['call-1'].cover, { by: 'shares', required: 100, covered: 100 });
  assert.deepEqual(byId['call-2'].cover, { by: 'shares', required: 100, covered: 50 });
  assert.deepEqual(byId['put-1'].cover, { by: 'cash', required: 10_000, covered: 10_000 });
  assert.deepEqual(byId['put-2'].cover, { by: 'cash', required: 10_000, covered: 2_000 });
});

test('bought options need no cover; missing or incomplete prices leave results unknown', () => {
  const short = option('sold', 'put', -2);
  const long = option('bought', 'call', 3);
  const missing = { ...option('missing', 'put', 1), stated: null };
  const partial = { ...option('partial', 'put', -2), lots: short.lots.map((l) => ({ ...l, qty: -1 })) };
  const a = account(short, long, missing, partial);
  a.cash = [{ currency: 'EUR', amount: 90_000 }];
  const byId = Object.fromEntries(openOptions([a], 'RON', now).openPositions.map((p) => [p.id, p]));
  assert.equal(byId.sold.result, 600);
  assert.equal(byId.sold.currency, 'USD');
  assert.equal(byId.sold.markOn, '2027-01-21');
  assert.equal(byId.sold.cover, null);
  assert.equal(byId.bought.result, -900);
  assert.equal(byId.bought.cover, null);
  assert.equal(byId.missing.mark, null);
  assert.equal(byId.missing.markOn, null);
  assert.equal(byId.missing.result, null);
  assert.equal(byId.partial.result, null);
});

test('calendar uses upcoming expiries and known dividend date estimates only', () => {
  const old = option('expired', 'put', 1);
  old.option!.expiry = '2027-01-10';
  const accounts = [account(old, option('later', 'call', 2), holding, { ...holding, id: 'also-shares' },
    { ...holding, id: 'cfd', code: 'CFD', form: 'cfd' }, { ...holding, id: 'no-code', code: null })];
  assert.deepEqual(dividendCodes(accounts), ['ABC']);
  const facts: StockFacts = {
    listing: { code: 'ABC', name: 'Invented stock', exchange: 'Example', timezone: 'America/New_York', currency: 'USD', type: 'stock' },
    price: 1, at: '2027-01-21', previousClose: null, low52w: null, high52w: null,
    average50d: null, average200d: null, volatility30d: null, volatility1y: null, biggestDay: null,
    dividendLast: null, dividendYear: null, dividendNextGuess: '2027-01-25', splits: [], points: [],
  };
  const events = calendarEvents(accounts, [facts], now);
  assert.deepEqual(events.map((e) => [e.kind, e.date]), [['exDividend', '2027-01-25'], ['expiry', expiry]]);
  assert.equal(events[0].estimated, true);
  assert.equal(events[0].yourNet, undefined);
  assert.equal(events[1].option?.quantity, 2);
  assert.deepEqual(calendarEvents(accounts, [{ ...facts, dividendNextGuess: null }], now).map((e) => e.kind), ['expiry']);
});

test('an option that expired after the New York close no longer uses up shares or cash', () => {
  const held = account(holding, { ...option('over', 'call', -1), option: { ...option('over', 'call', -1).option!, expiry: '2027-01-22' } }, option('later', 'call', -1));
  const cover = (at: string) => openOptions([held], 'USD', new Date(at)).openPositions.map((p) => [p.id, p.cover && p.cover.covered]);
  assert.deepEqual(cover('2027-01-22T20:59:00Z'), [['over', 100], ['later', 50]]);
  assert.deepEqual(cover('2027-01-22T21:00:00Z'), [['over', null], ['later', 100]]);
});
