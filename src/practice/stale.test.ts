/** A price from an earlier session is shown, but nothing is ever traded at it. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { desk, put, share } from './fixtures.ts';
import { latestSession } from './market.ts';

const march2 = '2026-03-02T21:00:00Z';

test('the session a price must be from', () => {
  for (const [now, session] of [
    // Tuesday before the open, just after it, and once today has prices
    ['2026-03-24T12:00:00Z', '2026-03-23'],
    ['2026-03-24T13:45:00Z', '2026-03-23'],
    ['2026-03-24T14:00:00Z', '2026-03-24'],
    ['2026-03-24T23:00:00Z', '2026-03-24'],
    // A weekend, and Good Friday with its weekend
    ['2026-03-22T15:00:00Z', '2026-03-20'],
    ['2026-04-03T18:00:00Z', '2026-04-02'],
    ['2026-04-06T12:00:00Z', '2026-04-02'],
  ]) {
    assert.equal(latestSession(new Date(now)), session, now);
  }
});

test('an old price fills nothing, says from when, and the same id fills once later', async () => {
  const d = desk('2026-03-24T15:00:00Z');
  d.world.stock('AAPL', 200, { at: march2 });
  const input = d.order(share('AAPL'), 'buy', 1, { seenPrice: 200 });
  const preview = await d.practice.preview(input);
  assert.equal(preview.problem?.code, 'oldPrice');
  assert.equal(preview.problem?.message, 'The last price of AAPL is from 2 Mar 2026, too old to trade on. Nothing was placed; try again later.');
  const first = await d.practice.place(input);
  assert.deepEqual([first.status, first.problem?.code], ['notPlaced', 'oldPrice']);
  assert.deepEqual([(await d.state()).orders, (await d.state()).fills], [[], []]);
  d.world.stock('AAPL', 200, { at: '2026-03-24T14:59:00Z' });
  assert.equal((await d.practice.place(input)).status, 'filled');
  assert.equal((await d.practice.place(input)).status, 'filled');
  assert.equal((await d.state()).fills.length, 1);
});

test('yesterday’s price is good until today has prices', async () => {
  const d = desk('2026-03-24T12:00:00Z');
  d.world.stock('AAPL', 200, { at: '2026-03-23T20:00:00Z' });
  await d.filled(share('AAPL'), 'buy', 1);
});

test('a waiting order is not filled from an old price', async () => {
  const d = desk();
  assert.equal((await d.place(share('AAPL'), 'buy', 1, { limit: 190 })).status, 'waiting');
  d.world.stock('AAPL', 180, { at: march2 });
  d.at('2026-03-24T15:00:00Z');
  await d.practice.catchUp();
  assert.equal((await d.state()).fills.length, 0);
  const [waiting] = (await d.practice.view()).waiting;
  assert.equal(waiting.oldSince, '2026-03-02');
  d.world.stock('AAPL', 180, { at: '2026-03-24T14:59:00Z' });
  await d.practice.catchUp();
  assert.equal((await d.state()).fills.length, 1);
});

test('a new order waiting for its price is not saved on an old one', async () => {
  const d = desk('2026-03-24T15:00:00Z');
  d.world.stock('AAPL', 200, { at: march2 });
  const outcome = await d.place(share('AAPL'), 'buy', 1, { limit: 150 });
  assert.deepEqual([outcome.status, outcome.problem?.code], ['notPlaced', 'oldPrice']);
  assert.deepEqual((await d.state()).orders, []);
});

test('neither step of a roll trades on an old price', async () => {
  const d = desk();
  await d.limitsOff();
  await d.filled(put(190), 'sell', 1);
  const buy = await d.confirm(d.order(put(190), 'buy', 1, { closeOnly: true }));
  const sell = await d.confirm(d.order(put(190, '2026-04-17'), 'sell', 1));
  d.at('2026-03-03T15:00:00Z');
  d.world.stock('AAPL', 200, { at: march2 });
  const result = await d.practice.startRoll({ id: 'r', buy, sell });
  assert.deepEqual([result.step, result.buy?.problem?.code], ['notStarted', 'oldPrice']);
  assert.equal((await d.state()).fills.length, 1);

  // The price goes old between the two steps: old from the moment the buy back is booked
  const facts = d.world.prices.facts;
  d.world.prices.facts = async (symbol) => {
    d.world.stock('AAPL', 200, { at: (await d.state()).fills.length > 1 ? march2 : d.now().toISOString() });
    return facts(symbol);
  };
  const half = await d.practice.startRoll({ id: 'r', buy, sell });
  assert.deepEqual([half.step, half.buy?.status, half.sell?.problem?.code], ['boughtBack', 'filled', 'oldPrice']);
  assert.equal((await d.state()).fills.length, 2);
  d.world.prices.facts = facts;
  d.world.stock('AAPL', 200, { at: d.now().toISOString() });
  assert.equal((await d.practice.startRoll({ id: 'r', buy, sell })).step, 'done');
  assert.equal((await d.practice.startRoll({ id: 'r', buy, sell })).step, 'done');
  assert.equal((await d.state()).fills.length, 3);
});

test('a frozen stock is not closed at an old price', async () => {
  const d = desk();
  await d.filled(share('AAPL'), 'buy', 10);
  d.world.stock('AAPL', 130, { splits: [{ date: '2026-03-09', ratio: 1.5 }] });
  d.at('2026-03-09T15:00:00Z');
  await d.practice.catchUp();
  d.world.stock('AAPL', 130, { at: march2 });
  const closed = await d.practice.closeFrozen('AAPL');
  assert.equal(closed.ok ? '' : closed.problem.code, 'oldPrice');
  assert.equal((await d.state()).positions.length, 1);
});

test('expiry waits while the latest price is old', async () => {
  const d = desk();
  await d.filled(put(190), 'sell', 1);
  d.world.close('AAPL', '2026-03-20', 200);
  d.world.stock('AAPL', 200, { at: march2 });
  d.at('2026-03-23T15:00:00Z');
  await d.practice.catchUp();
  assert.equal((await d.state()).positions.length, 1);
  d.world.stock('AAPL', 200, { at: '2026-03-23T14:59:00Z' });
  await d.practice.catchUp();
  assert.equal((await d.state()).positions.length, 0);
});
