/** The second round of testing: every way a position could wait for ever, and what a copy can't do. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { closeFrom, type Chart } from '../prices/parse.ts';
import { createPrices } from '../prices/yahoo.ts';
import { createPractice } from './engine.ts';
import { call, desk, put, share } from './fixtures.ts';

type Desk = ReturnType<typeof desk>;

const chart = (bars: [string, number][], more: Partial<Chart> = {}): Chart => ({
  timezone: 'America/New_York', currency: 'USD', code: 'AAPL', name: 'Invented', exchange: 'NYSE', type: 'stock',
  price: null, priceTime: null, session: null, dividends: [], splits: [], low52w: null, high52w: null,
  bars: bars.map(([date, close]) => ({ date, close })),
  ...more,
});
const seconds = (iso: string) => Date.parse(iso) / 1000;
const lastTrade = '2026-03-20T20:00:00Z';

async function soldPut() {
  const d = desk();
  await d.filled(put(190), 'sell', 1);
  return d;
}
const look = async (d: Desk, at: string) => {
  d.at(at);
  await d.practice.catchUp();
  return d.practice.view();
};
const restores = async (d: Desk) => assert.ok(d.practice.part.check(await d.state()), 'what the engine made passes the copy check');

test('close known, stock stopped trading: it settles by itself', async () => {
  const d = await soldPut();
  d.world.close('AAPL', '2026-03-20', 180);
  d.world.stock('AAPL', 180, { at: lastTrade });
  const view = await look(d, '2026-05-01T15:00:00Z');
  assert.deepEqual(view.positions.map((p) => [p.instrument.kind, p.qty]), [['share', 100]]);
  await restores(d);
});

test('trading stopped before expiry: after 7 days, by hand at the last known price', async () => {
  const d = await soldPut();
  d.world.stock('AAPL', 150, { at: '2026-03-10T20:00:00Z' });
  assert.equal((await look(d, '2026-03-26T15:00:00Z')).positions[0].byHand, null);
  const view = await look(d, '2026-03-27T15:00:00Z');
  const [waiting] = view.positions;
  assert.deepEqual(waiting.byHand, { date: '2026-03-10', close: 150, assigned: true, price: 0, stopped: true });
  assert.deepEqual(await d.practice.settleByHand(waiting.key, waiting.byHand!), { ok: true });
  assert.match((await d.state()).notices.at(-1)!.message, /last known price, from 10 Mar 2026/);
  await restores(d);

  // The shares it left have a way out too, after 30 days without a newer price
  assert.equal((await look(d, '2026-04-08T15:00:00Z')).positions[0].stopped, null);
  const [held] = (await look(d, '2026-04-09T15:00:00Z')).positions;
  assert.deepEqual(held.stopped, { date: '2026-03-10', price: 150 });
  assert.equal((await d.practice.closeStopped('AAPL', { date: '2026-03-10', price: 151 })).ok, false);
  assert.deepEqual(await d.practice.closeStopped('AAPL', held.stopped!), { ok: true });
  assert.equal((await d.practice.closeStopped('AAPL', held.stopped!)).ok, false);
  const state = await d.state();
  assert.deepEqual([state.positions, state.fills.at(-1)!.source, state.fills.at(-1)!.price], [[], 'stopped', 150]);
  await restores(d);
  await d.balanced();
});

test('the stock is no longer listed at all: the last price seen is the way out', async () => {
  const d = await soldPut();
  await d.filled(share('AAPL'), 'buy', 10);
  assert.equal((await d.place(share('AAPL'), 'buy', 1, { limit: 100 })).status, 'waiting');
  d.at('2026-03-03T15:00:00Z');
  d.world.stock('AAPL', 160);
  await d.practice.catchUp();
  d.world.stocks.delete('AAPL');
  const view = await look(d, '2026-03-27T15:00:00Z');
  const option = view.positions.find((p) => p.instrument.kind === 'option')!;
  assert.deepEqual(option.byHand, { date: '2026-03-03', close: 160, assigned: true, price: 0, stopped: true });
  assert.deepEqual(await d.practice.settleByHand(option.key, option.byHand!), { ok: true });
  const [held] = (await look(d, '2026-04-02T15:00:00Z')).positions;
  assert.deepEqual(await d.practice.closeStopped('AAPL', held.stopped!), { ok: true });
  const state = await d.state();
  assert.deepEqual([state.positions, state.orders.at(-1)!.status], [[], 'cancelled']);
  await restores(d);
});

test('offline or Yahoo down, however long, offers nothing by hand', async () => {
  const d = await soldPut();
  await d.filled(share('AAPL'), 'buy', 10);
  d.world.stock('AAPL', 150, { at: '2026-03-10T20:00:00Z' });
  d.world.down = true;
  const view = await look(d, '2026-09-01T15:00:00Z');
  assert.deepEqual(view.positions.map((p) => [p.byHand, p.stopped]), [[null, null], [null, null]]);
  assert.equal((await d.practice.closeStopped('AAPL', { date: '2026-03-10', price: 150 })).ok, false);
  // Nor when only the closing price can't be asked for
  d.world.down = false;
  d.world.prices.closeOn = async () => ({ ok: false, problem: 'busy' });
  assert.equal((await d.practice.view()).positions[1].byHand ?? (await d.practice.view()).positions[0].byHand, null);
});

test('a frozen stock that stopped trading, and options not yet expired, close by hand', async () => {
  const d = desk();
  await d.limitsOff();
  await d.filled(share('AAPL'), 'buy', 100);
  await d.filled(call(220, '2026-12-18'), 'sell', 1);
  d.world.stock('AAPL', 130, { splits: [{ date: '2026-03-09', ratio: 1.5 }] });
  d.at('2026-03-09T15:00:00Z');
  await d.practice.catchUp();
  d.world.stock('AAPL', 130, { at: '2026-03-09T15:00:00Z', volatility: null });
  const [held] = (await look(d, '2026-05-01T15:00:00Z')).positions;
  assert.deepEqual(held.stopped, { date: '2026-03-09', price: 195 });
  assert.deepEqual(await d.practice.closeStopped('AAPL', held.stopped!), { ok: true });
  assert.deepEqual((await d.state()).positions, []);
  await restores(d);
});

test('waiting, unfinished and half-rolled orders can always be given up', async () => {
  const d = desk();
  await d.limitsOff();
  assert.equal((await d.place(share('AAPL'), 'buy', 1, { limit: 100 })).status, 'waiting');
  d.world.stocks.delete('AAPL');
  const [waiting] = (await look(d, '2026-05-01T15:00:00Z')).waiting;
  assert.equal((await d.practice.cancel(waiting.id))!.status, 'cancelled');
});

test('the Yahoo reader offers by hand when trading resumes long after the expiry', async () => {
  const d = await soldPut();
  const days: [string, number][] = [['2026-03-19', 195], ['2026-04-06', 85], ['2026-04-07', 86]];
  const real = createPrices({
    now: () => d.now().getTime(),
    fetch: async (url) => {
      const q = new URL(url).searchParams;
      const within = days.filter(([day]) => seconds(`${day}T14:00:00Z`) >= Number(q.get('period1')) && seconds(`${day}T14:00:00Z`) < Number(q.get('period2')));
      return {
        status: 200,
        json: async () => ({ chart: { result: [{ meta: { symbol: 'AAPL', currency: 'USD', exchangeTimezoneName: 'America/New_York' }, timestamp: within.map(([day]) => seconds(`${day}T14:00:00Z`)), indicators: { quote: [{ close: within.map(([, c]) => c) }] } }] } }),
      };
    },
  });
  const practice = createPractice({ ...d.deps, prices: { facts: d.world.prices.facts, closeOn: real.closeOn } });
  d.at('2026-04-07T21:00:00Z');
  assert.deepEqual((await practice.view()).positions[0].byHand, { date: '2026-03-19', close: 195, assigned: false, price: 0 });
});

const session = { start: seconds('2026-03-20T13:30:00Z'), end: seconds(lastTrade) };
const quoted = (time: string, price: number) => ({ price, priceTime: seconds(time), session });

test('a day’s bar is its close only once the market time in the answer has reached the close', () => {
  const now = Date.parse('2026-03-20T20:01:00Z');
  const bars: [string, number][] = [['2026-03-19', 110], ['2026-03-20', 120]];
  assert.deepEqual(closeFrom(chart(bars, quoted('2026-03-20T19:50:00Z', 120)), '2026-03-20', now), { ok: false, problem: 'notYet' });
  assert.deepEqual(closeFrom(chart(bars), '2026-03-20', now), { ok: false, problem: 'notYet' });
  assert.deepEqual(closeFrom(chart(bars, quoted(lastTrade, 120)), '2026-03-20', now), { ok: true, value: { date: '2026-03-20', close: 120 } });
});

test('with no bar for the day, a market price from its close or later that day is the close', () => {
  const thursday: [string, number][] = [['2026-03-19', 120]];
  const now = Date.parse('2026-03-20T20:01:00Z');
  assert.deepEqual(closeFrom(chart(thursday, quoted(lastTrade, 80)), '2026-03-20', now), { ok: true, value: { date: '2026-03-20', close: 80 } });
  assert.deepEqual(closeFrom(chart(thursday, quoted('2026-03-20T19:59:00Z', 80)), '2026-03-20', now), { ok: false, problem: 'notYet' });
});

test('a price stamped in the future never fills, a few minutes of clock difference aside', async () => {
  const d = desk('2026-03-24T15:00:00Z');
  d.world.stock('AAPL', 200, { at: '2026-03-25T20:00:00Z' });
  const refused = await d.place(share('AAPL'), 'buy', 1, { seenPrice: 200 });
  assert.deepEqual([refused.status, refused.problem?.code], ['notPlaced', 'oldPrice']);
  d.world.stock('AAPL', 200, { at: '2026-03-24T15:04:00Z' });
  await d.filled(share('AAPL'), 'buy', 1);
});

test('a split already recorded, or from before the shares were bought, is never applied again', async () => {
  const d = desk();
  await d.filled(share('AAPL'), 'buy', 10);
  const splits = [{ date: '2026-03-09', ratio: 2 }];
  d.world.stock('AAPL', 100, { splits });
  await look(d, '2026-03-09T15:00:00Z');
  const moved = await d.state();
  moved.stocks[0].splitsThrough = '2026-03-02';
  assert.equal(d.practice.part.check(moved), false);
  const damage = () => d.db.write((tx) => tx.runAsync('UPDATE practice_state SET data = ? WHERE id = 1', [JSON.stringify(moved)]));
  await damage();
  const view = await look(d, '2026-03-09T16:00:00Z');
  assert.deepEqual([view.positions[0].qty, view.positions[0].price, (await d.state()).splits.length], [20, 100, 1]);

  // Bought after the split: nothing is recorded, and the fill itself shows the split is in the price
  const e = desk('2026-03-10T15:00:00Z');
  e.world.stock('AAPL', 100, { splits });
  await e.filled(share('AAPL'), 'buy', 10);
  const early = await e.state();
  early.stocks[0].splitsThrough = '2026-03-02';
  await e.db.write((tx) => tx.runAsync('UPDATE practice_state SET data = ? WHERE id = 1', [JSON.stringify(early)]));
  const after = await look(e, '2026-03-10T16:00:00Z');
  assert.deepEqual([after.positions[0].qty, after.positions[0].price, (await e.state()).splits.length], [10, 100, 0]);
});

test('two strikes that a split would round into one freeze the stock instead', async () => {
  const d = desk();
  await d.limitsOff();
  await d.filled(put(100.000003), 'sell', 1);
  await d.filled(put(100.000004), 'sell', 1);
  d.world.stock('AAPL', 50, { splits: [{ date: '2026-03-09', ratio: 4 }] });
  const view = await look(d, '2026-03-09T15:00:00Z');
  assert.ok(view.positions.length === 2 && view.positions.every((p) => p.frozen));
  await restores(d);
  assert.deepEqual(await d.practice.closeFrozen('AAPL'), { ok: true });
  await d.balanced();
});

test('a copy can’t hold a close that opens, enlarges or has an impossible price', async () => {
  const d = desk();
  await d.filled(share('AAPL'), 'buy', 1);
  const good = await d.state();
  const add = (side: 'buy' | 'sell', qty: number, price: number) => {
    const s = structuredClone(good);
    const signed = side === 'buy' ? qty : -qty;
    const next = 1 + signed;
    const realized = side === 'sell' ? Math.min(qty, 1) * (price - s.positions[0].average) : 0;
    s.fills.push({ seq: s.nextSeq++, at: d.now().toISOString(), effectiveOn: '2026-03-02', orderId: null, link: 'frozen-9', source: 'frozen', instrument: share('AAPL'), side, qty, price, fee: 0, realized });
    s.cash -= signed * price;
    if (next === 0) s.positions = [];
    else s.positions[0] = { ...s.positions[0], qty: next, average: side === 'buy' ? (s.positions[0].average + qty * price) / next : next < 0 ? price : s.positions[0].average };
    return d.practice.part.check(s);
  };
  assert.equal(add('sell', 1, 200), true);
  assert.equal(add('buy', 1, 200), false);
  assert.equal(add('sell', 2, 200), false);
  assert.equal(add('sell', 1, 0), false);
  assert.equal(add('sell', 1, 9_000_000), false);
});

test('a roll’s saved sale is the order it names, and money adds up to half a cent', async () => {
  const d = desk();
  await d.limitsOff();
  await d.filled(put(190), 'sell', 1);
  const buy = await d.confirm(d.order(put(190), 'buy', 1, { closeOnly: true }));
  const sell = await d.confirm(d.order(put(185, '2026-04-17'), 'sell', 1));
  assert.equal((await d.practice.startRoll({ id: 'r', buy, sell })).step, 'done');
  const good = await d.state();
  for (const change of [
    (s: typeof good) => (s.rolls[0].sell.qty = 2),
    (s: typeof good) => (s.rolls[0].sell.instrument = put(150, '2026-04-17')),
    (s: typeof good) => (s.rolls[0].sell.limit = 5),
    (s: typeof good) => (s.cash += 0.05),
    (s: typeof good) => (s.fills[1].realized += 0.05),
  ]) {
    const bad = structuredClone(good);
    change(bad);
    assert.equal(d.practice.part.check(bad), false, String(change));
  }
  assert.equal(d.practice.part.check(good), true);
});

test('carrying on a roll can’t give its sale’s number to something else', async () => {
  const d = desk();
  await d.limitsOff();
  await d.filled(put(190), 'sell', 1);
  const buy = await d.confirm(d.order(put(190), 'buy', 1, { closeOnly: true }));
  const sell = await d.confirm(d.order(put(185, '2026-04-17'), 'sell', 1));
  // As saved when the sale was refused and the app closed
  const state = await d.state();
  state.rolls.push({ id: 'r', buyId: buy.id, sell, left: false, at: d.now().toISOString() });
  state.orders.push({ ...buy, status: 'pending', at: d.now().toISOString(), problem: null });
  state.orders.push({ ...sell, status: 'refused', at: d.now().toISOString(), problem: { code: 'paused', message: 'Paused.' } });
  await d.db.write((tx) => d.practice.part.write(tx, state));
  await d.practice.startRoll({ id: 'r', buy, sell });
  const other = await d.practice.resumeRoll('r', { ...sell, instrument: put(180, '2026-04-17') });
  assert.equal(other.sell!.problem!.code, 'idReused');
  await restores(d);
});

test('an order saved but never run, and a roll stopped half way, can be given up', async () => {
  const d = desk();
  await d.limitsOff();
  await d.filled(put(190), 'sell', 1);
  const state = await d.state();
  const buy = d.order(put(190), 'buy', 1, { closeOnly: true, seenPrice: 1 });
  const sell = d.order(put(185, '2026-04-17'), 'sell', 1);
  const loose = d.order(share('AAPL'), 'buy', 1);
  const at = d.now().toISOString();
  state.orders.push({ ...buy, status: 'pending', at, problem: null }, { ...loose, status: 'pending', at, problem: null });
  state.rolls.push({ id: 'r', buyId: buy.id, sell, left: false, at });
  await d.db.write((tx) => d.practice.part.write(tx, state));
  d.world.stocks.delete('AAPL');
  await d.practice.leaveRoll('r');
  assert.equal((await d.practice.cancel(loose.id))!.status, 'cancelled');
  const view = await d.practice.view();
  assert.deepEqual([view.unfinished, view.rolls], [[], []]);
});

test('an option not looked at for over a year is settled by hand, not by itself', async () => {
  const d = await soldPut();
  d.world.close('AAPL', '2026-03-20', 180);
  const view = await look(d, '2027-06-01T15:00:00Z');
  const [waiting] = view.positions;
  assert.deepEqual(waiting.byHand, { date: '2026-03-20', close: 180, assigned: true, price: 0 });
  assert.deepEqual(await d.practice.settleByHand(waiting.key, waiting.byHand!), { ok: true });
  await restores(d);
});
