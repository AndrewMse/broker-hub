import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BookAccount } from '../book/types.ts';
import type { Prices, StockFacts } from '../prices/types.ts';
import { keepPrices, loadMoveData, noneSaved, savedKey, type Saved } from './load.ts';

const accounts: BookAccount[] = [{
  broker: 'ibkr', source: 'connected', asOf: '2027-01-08', cash: [],
  holdings: [{ id: 'a', broker: 'ibkr', code: 'AAA', isin: null, name: 'Invented A', form: 'share', qty: 1, currency: 'USD', lots: [], moneyIn: null, option: null, stated: null }],
}];
const facts = {
  listing: { code: 'AAA', name: 'Invented A', exchange: 'x', timezone: 'America/New_York', currency: 'USD', type: 'stock' },
  price: 11, at: '2027-01-08T20:00:00Z', previousClose: 10, points: [{ date: '2027-01-07', close: 10 }], splits: [],
} as unknown as StockFacts;
const source = (problem?: 'offline' | 'notFound', latest: { date: string; ratio: number }[] = []) =>
  ({
    facts: async () => (problem ? { ok: false, problem } : { ok: true, value: facts }),
    quote: async () => (problem ? { ok: false, problem } : { ok: true, value: { ...facts, splits: latest } }),
    rate: async () => (problem ? { ok: false, problem } : { ok: true, value: { rate: 0.9, at: '' } }),
  }) as unknown as Prices;
const now = new Date('2027-01-08T21:00:00Z');
const load = (prices: Prices, saved: Saved) => loadMoveData(accounts, 'EUR', prices, saved, now);

test('saved prices stand in when Yahoo can’t be reached, and their time is told', async () => {
  const first = await load(source(), noneSaved);
  assert.equal(first.savedFrom, null);
  assert.equal(first.unreached, false);
  const later = await load(source('offline'), first.save);
  assert.equal(later.savedFrom, now.toISOString());
  assert.equal(later.known.get('AAA')!.previousClose, 10);
  assert.equal(later.rates.get('USD'), 0.9);
  assert.deepEqual(later.save, first.save);
});

test('with nothing saved it is unreached; an unknown code is not', async () => {
  const offline = await load(source('offline'), noneSaved);
  assert.equal(offline.unreached, true);
  assert.equal(offline.known.size, 0);
  const unknown = await load(source('notFound'), (await load(source(), noneSaved)).save);
  assert.equal(unknown.unreached, false);
  assert.equal(unknown.known.size, 0);
});

const memory = () => {
  const kept = new Map<string, string>();
  return { kept, set: (k: string, v: string) => void kept.set(k, v), remove: (k: string) => void kept.delete(k) };
};

test('saved prices are only of what is held, and go with the last account', async () => {
  const before: Saved = { prices: { GONE: { ...(await load(source(), noneSaved)).save.prices.AAA } }, rates: {} };
  const save = (await load(source('offline'), before)).save;
  assert.deepEqual(Object.keys(save.prices), []);

  const store = memory();
  keepPrices(store, (await load(source(), before)).save, 1);
  assert.deepEqual(Object.keys(JSON.parse(store.kept.get(savedKey)!).prices), ['AAA']);
  keepPrices(store, noneSaved, 0);
  assert.equal(store.kept.size, 0);
});

test('a split only the shorter answer lists is known too', async () => {
  const split = { date: '2027-01-08', ratio: 1.5 };
  assert.deepEqual((await load(source(undefined, [split]), noneSaved)).known.get('AAA')!.splits, [split]);
});

test('the price is the one the total uses', async () => {
  const prices = { ...source(), quote: async () => ({ ok: true, value: { ...facts, price: 12, at: '2027-01-08T20:30:00Z' } }) } as unknown as Prices;
  const k = (await load(prices, noneSaved)).known.get('AAA')!;
  assert.deepEqual([k.price, k.at, k.previousDay], [12, '2027-01-08T20:30:00Z', '2027-01-07']);
});
