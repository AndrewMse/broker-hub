import assert from 'node:assert/strict';
import { test } from 'node:test';
import { call, desk, put, share } from './fixtures.ts';

test('a purchase fills at once, 0.02% against you, with a 1 dollar fee', async () => {
  const d = desk();
  const outcome = await d.filled(share('AAPL'), 'buy', 10, { reason: 'Good price' });
  const state = await d.state();
  assert.equal(state.fills[0].price, 200.04);
  assert.equal(state.cash, 100_000 - 2000.4 - 1);
  assert.deepEqual(state.positions, [{ instrument: share('AAPL'), qty: 10, average: 200.04 }]);
  assert.equal(state.notes[0].key, `trade:${outcome.order!.id}`);
  assert.equal(state.fills[0].effectiveOn, '2026-03-02');
  await d.balanced();
});

test('the same id places once and answers the same, after a restart too', async () => {
  const d = desk();
  const input = await d.confirm(d.order(share('AAPL'), 'buy', 10));
  const first = await d.practice.place(input);
  d.restart();
  d.world.stock('AAPL', 300);
  const again = await d.practice.place(input);
  assert.deepEqual(again.order, first.order);
  assert.equal(again.status, 'filled');
  // Even sent with something else in it
  assert.deepEqual((await d.practice.place({ ...input, qty: 99 })).order, first.order);
  assert.equal((await d.state()).fills.length, 1);
});

test('a refused order stays refused under its id', async () => {
  const d = desk();
  const input = await d.confirm(d.order(share('AAPL'), 'buy', 200));
  const first = await d.practice.place(input);
  assert.equal(first.status, 'refused');
  assert.equal(first.problem!.code, 'orderTooBig');
  await d.limitsOff();
  assert.deepEqual(await d.practice.place(input), first);
});

test('two orders at the same moment: one id books once, and two puts that do not fit together are refused once', async () => {
  const d = desk();
  await d.cash(20_000);
  await d.limitsOff();
  const input = await d.confirm(d.order(share('AAPL'), 'buy', 1));
  const [a, b] = await Promise.all([d.practice.place(input), d.practice.place(input)]);
  assert.deepEqual(a.order, b.order);
  assert.equal((await d.state()).fills.length, 1);

  const one = await d.confirm(d.order(put(180), 'sell', 1));
  const two = await d.confirm(d.order(put(180, '2026-04-17'), 'sell', 1));
  const results = await Promise.all([d.practice.place(one), d.practice.place(two), d.practice.catchUp()]);
  assert.deepEqual([results[0].status, results[1].status].sort(), ['filled', 'refused']);
  await d.balanced();
});

test('no prices: nothing is saved as refused, and the same id works later', async () => {
  const d = desk();
  const input = await d.confirm(d.order(share('AAPL'), 'buy', 1));
  d.world.down = true;
  const first = await d.practice.place(input);
  assert.equal(first.status, 'notPlaced');
  assert.equal(first.problem!.code, 'noPrices');
  assert.deepEqual((await d.state()).orders, []);
  d.world.down = false;
  assert.equal((await d.practice.place(input)).status, 'filled');
});

test('a share price that moved 1% either way asks again', async () => {
  const d = desk();
  for (const [price, status] of [[201.99, 'filled'], [202, 'notPlaced'], [198.01, 'filled'], [198, 'notPlaced']] as const) {
    d.world.stock('AAPL', price);
    const outcome = await d.practice.place(d.order(share('AAPL'), 'buy', 1, { seenPrice: 200 }));
    assert.equal(outcome.status, status, String(price));
    if (status === 'notPlaced') {
      assert.equal(outcome.problem!.code, 'priceMoved');
      assert.equal(outcome.price, price);
    }
  }
  assert.equal((await d.state()).orders.length, 2);
});

test('an option price asks again only when it moved against you by more than 5% and 0.05', async () => {
  const d = desk();
  const instrument = put(200);
  const price = (await d.practice.preview(d.order(instrument, 'sell', 1))).price!;
  assert.ok(price > 1.2, String(price));
  const sell = (seenPrice: number) => d.practice.place(d.order(instrument, 'sell', 1, { seenPrice }));
  // Selling: a lower price is against you
  assert.equal((await sell(price / 0.95 + 0.01)).problem?.code, 'priceMoved');
  assert.equal((await sell(price / 0.95 - 0.01)).status, 'filled');
  assert.equal((await sell(price / 2)).status, 'filled');
  const buy = (seenPrice: number) => d.practice.place(d.order(instrument, 'buy', 1, { seenPrice, closeOnly: true }));
  assert.equal((await buy(price / 1.05 - 0.02)).problem?.code, 'priceMoved');
  assert.equal((await buy(price * 2)).status, 'filled');
});

test('a sold put needs exactly the cash behind it, and the premium does not count', async () => {
  const d = desk();
  await d.limitsOff();
  await d.cash(18_000);
  await d.refused('notEnoughCash', put(180), 'sell', 1);
  await d.cash(18_001);
  await d.filled(put(180), 'sell', 1);
  const view = await d.balanced();
  assert.equal(view.setAside, 18_000);
  // 18 001 less the fee, plus the premium
  assert.ok(view.freeCash > 0);
});

test('a waiting put sale already ties up its cash, and buying back a call cannot spend it', async () => {
  const d = desk();
  await d.limitsOff();
  await d.cash(38_100);
  await d.filled(share('AAPL'), 'buy', 100);
  await d.filled(call(220), 'sell', 1);
  const waiting = await d.place(put(180), 'sell', 1, { limit: 50 });
  assert.equal(waiting.status, 'waiting');
  await d.refused('notEnoughCash', put(180, '2026-04-17'), 'sell', 1);
  d.world.stock('AAPL', 400);
  await d.refused('cashSetAside', call(220), 'buy', 1, { closeOnly: true });
});

test('buying back a put releases its own cash, each sold contract once', async () => {
  const d = desk();
  await d.limitsOff();
  await d.cash(20_001);
  await d.filled(put(200), 'sell', 1);
  assert.equal((await d.place(put(200), 'buy', 1, { limit: 0.5 })).status, 'waiting');
  const free = async () => (await d.practice.view()).freeCash;
  const afterFirst = await free();
  // Nothing left to release for the second
  assert.equal((await d.place(put(200), 'buy', 1, { limit: 2 })).status, 'waiting');
  assert.ok(Math.abs(afterFirst - (await free()) - 201) < 1e-9);
  await d.refused('cashSetAside', share('AAPL'), 'buy', 2);
});

test('calls need the shares, and shares behind a call cannot be sold', async () => {
  const d = desk();
  await d.limitsOff();
  await d.filled(share('AAPL'), 'buy', 99);
  await d.refused('notEnoughShares', call(220), 'sell', 1);
  await d.filled(share('AAPL'), 'buy', 101);
  await d.filled(call(220), 'sell', 1);
  await d.filled(share('AAPL'), 'sell', 100);
  await d.refused('sharesPromised', share('AAPL'), 'sell', 1);
  await d.refused('sharesPromised', share('AAPL'), 'sell', 100, { closeOnly: true });
});

test('a waiting share sale takes the shares a call would need, and a second one cannot promise them again', async () => {
  const d = desk();
  await d.limitsOff();
  await d.filled(share('AAPL'), 'buy', 100);
  assert.equal((await d.place(share('AAPL'), 'sell', 1, { limit: 500 })).status, 'waiting');
  await d.refused('notEnoughShares', call(220), 'sell', 1);
  await d.filled(share('AAPL'), 'buy', 1);
  assert.equal((await d.place(call(220), 'sell', 1, { limit: 500 })).status, 'waiting');
  await d.refused('sharesPromised', share('AAPL'), 'sell', 1, { limit: 400 });
});

test('selling a long option needs nothing, and one long, one waiting and one new sale are covered', async () => {
  const d = desk();
  await d.limitsOff();
  await d.cash(10_000);
  await d.filled(put(180), 'buy', 1);
  assert.equal((await d.place(put(180), 'sell', 1, { limit: 500 })).status, 'waiting');
  await d.refused('notEnoughCash', put(180), 'sell', 1);
});

test('money from shorting shares is not free cash', async () => {
  const d = desk();
  await d.limitsOff();
  await d.cash(10_000);
  await d.filled(share('AAPL'), 'sell', 60);
  await d.refused('notEnoughCash', put(110), 'sell', 1);
  await d.refused('notEnoughCash', share('AAPL'), 'buy', 111);
  await d.filled(put(90), 'sell', 1);
  await d.filled(share('AAPL'), 'buy', 60);
  await d.balanced();
});

test('nothing is borrowed, but closing is not held up by an empty purse', async () => {
  const d = desk();
  await d.limitsOff();
  await d.cash(1000);
  await d.refused('notEnoughCash', share('AAPL'), 'buy', 5);
  await d.filled(share('AAPL'), 'sell', 5);
  d.world.stock('AAPL', 500);
  await d.filled(share('AAPL'), 'buy', 5, { closeOnly: true });
  assert.ok((await d.state()).cash < 0);
  await d.balanced();
});

test('close only cannot open, and counts waiting orders', async () => {
  const d = desk();
  await d.filled(put(180), 'sell', 2);
  await d.refused('moreThanHeld', put(180), 'buy', 3, { closeOnly: true });
  assert.equal((await d.place(put(180), 'buy', 1, { limit: 0.01, closeOnly: true })).status, 'waiting');
  await d.refused('moreThanHeld', put(180), 'buy', 2, { closeOnly: true });
  assert.deepEqual(await d.practice.closable(put(180)), { held: -2, side: 'buy', qty: 1 });
  await d.refused('moreThanHeld', share('AAPL'), 'sell', 1, { closeOnly: true });
});

test('orders that are not valid are turned down without being saved', async () => {
  const d = desk();
  d.world.stock('VOD.L', 70, { currency: 'GBP' });
  d.world.stock('FUND', 10, { type: 'other' });
  d.world.stock('NEW', 10, { volatility: null });
  assert.equal((await d.practice.place(d.order(put(180), 'sell', 0.5))).problem?.code, 'wholeContracts');
  assert.equal((await d.practice.place(d.order(put(180, '2026-03-21'), 'sell', 1))).problem?.code, 'badOrder');
  assert.equal((await d.practice.place(d.order(share('AAPL'), 'buy', 0))).problem?.code, 'badOrder');
  assert.equal((await d.practice.place(d.order(share('AAPL'), 'buy', NaN))).problem?.code, 'badOrder');
  assert.deepEqual((await d.state()).orders, []);
  await d.refused('notSupported', share('VOD.L'), 'buy', 1, { seenPrice: 70 });
  await d.refused('notSupported', share('FUND'), 'buy', 1, { seenPrice: 10 });
  await d.refused('unknownStock', share('NOPE'), 'buy', 1, { seenPrice: 10 });
  await d.refused('expired', put(180, '2026-02-20'), 'sell', 1, { seenPrice: 1 });
  const noHistory = await d.place(put(9, '2026-03-20', 'NEW'), 'sell', 1, { seenPrice: 1 });
  assert.deepEqual([noHistory.status, noHistory.problem?.code], ['notPlaced', 'noEstimate']);
  assert.deepEqual((await d.state()).stocks, []);
});

test('safety limits', async () => {
  const d = desk();
  await d.refused('orderTooBig', share('AAPL'), 'buy', 126);
  await d.practice.setLimits({ orderAmount: 1e9 });
  await d.refused('stockShare', share('AAPL'), 'buy', 101);
  await d.filled(share('AAPL'), 'buy', 99);
  await d.refused('stockShare', share('AAPL'), 'buy', 2);
  await d.practice.setLimits({ stockShare: 10, positionQty: 100 });
  await d.refused('positionTooBig', share('AAPL'), 'buy', 2);
  await d.practice.setLimits({ positionQty: 1e6, invested: 0.25 });
  await d.refused('totalInvested', share('AAPL'), 'buy', 100);
  await d.practice.setLimits({ invested: 10, direction: 0.25 });
  await d.refused('oneDirection', share('AAPL'), 'buy', 100);
  assert.equal(await d.practice.setLimits({ dailyLoss: 0 }), false);
});

test('the daily loss stops new orders, not closing ones, until the next New York day', async () => {
  const d = desk();
  await d.practice.setLimits({ dailyLoss: 100 });
  await d.filled(share('AAPL'), 'buy', 10);
  d.world.stock('AAPL', 180);
  await d.filled(share('AAPL'), 'sell', 5);
  await d.refused('dailyLoss', share('AAPL'), 'buy', 1);
  await d.filled(share('AAPL'), 'sell', 5);
  // Still the same day in New York at 3:00 in London the next morning
  d.at('2026-03-03T03:00:00Z');
  await d.refused('dailyLoss', share('AAPL'), 'buy', 1);
  d.at('2026-03-03T06:00:00Z');
  await d.filled(share('AAPL'), 'buy', 1);
});

test('a pause holds waiting orders without cancelling them, and lets closing through', async () => {
  const d = desk();
  await d.filled(share('AAPL'), 'buy', 10);
  assert.equal((await d.place(share('AAPL'), 'buy', 1, { limit: 190 })).status, 'waiting');
  assert.equal((await d.place(share('AAPL'), 'sell', 2, { limit: 210 })).status, 'waiting');
  await d.practice.setPaused(true);
  await d.limitsOff();
  await d.refused('paused', share('AAPL'), 'buy', 1);
  await d.filled(share('AAPL'), 'sell', 1);
  d.world.stock('AAPL', 185);
  await d.practice.catchUp();
  assert.equal((await d.state()).orders.filter((o) => o.status === 'waiting').length, 2);
  d.world.stock('AAPL', 215);
  await d.practice.catchUp();
  assert.equal(await d.held(share('AAPL')), 7);
  d.world.stock('AAPL', 185);
  await d.practice.setPaused(false);
  await d.practice.catchUp();
  assert.equal(await d.held(share('AAPL')), 8);
  await d.balanced();
});

test('a waiting order fills at the market price once reached, without slippage', async () => {
  const d = desk();
  const outcome = await d.place(share('AAPL'), 'buy', 10, { limit: 190 });
  assert.equal(outcome.status, 'waiting');
  await d.practice.catchUp();
  assert.deepEqual((await d.state()).fills, []);
  d.world.stock('AAPL', 188);
  await d.practice.catchUp();
  await d.practice.catchUp();
  const state = await d.state();
  assert.equal(state.fills.length, 1);
  assert.equal(state.fills[0].price, 188);
  assert.equal(state.orders[0].status, 'filled');
  // A limit already reached fills at once
  assert.equal((await d.place(share('AAPL'), 'buy', 1, { limit: 195 })).status, 'filled');
});

test('a waiting order that lost its cover or fails the limits is cancelled, and it is said', async () => {
  const d = desk();
  await d.cash(20_000);
  await d.limitsOff();
  assert.equal((await d.place(share('AAPL'), 'buy', 50, { limit: 190 })).status, 'waiting');
  assert.equal((await d.place(share('AAPL'), 'buy', 50, { limit: 190 })).status, 'waiting');
  await d.filled(share('AAPL'), 'buy', 1);
  await d.practice.setLimits({ on: true, orderAmount: 5000, stockShare: 10 });
  d.world.stock('AAPL', 185);
  await d.practice.catchUp();
  const state = await d.state();
  assert.deepEqual(state.orders.slice(0, 2).map((o) => [o.status, o.problem?.code]), [['cancelled', 'orderTooBig'], ['cancelled', 'orderTooBig']]);
  assert.equal(state.notices.length, 2);
  await d.balanced();
});

test('two waiting orders crossing together with cover for only one', async () => {
  const d = desk();
  await d.limitsOff();
  await d.cash(18_100);
  assert.equal((await d.place(put(180), 'sell', 1, { limit: 20 })).status, 'waiting');
  await d.refused('notEnoughCash', put(180, '2026-04-17'), 'sell', 1, { limit: 20 });
});

test('cancelling', async () => {
  const d = desk();
  const waiting = await d.place(share('AAPL'), 'buy', 1, { limit: 100 });
  assert.equal((await d.practice.cancel(waiting.order!.id))!.status, 'cancelled');
  const filled = await d.filled(share('AAPL'), 'buy', 1);
  assert.equal((await d.practice.cancel(filled.order!.id))!.status, 'filled');
  assert.equal(await d.practice.cancel('nothing'), null);
});

test('the preview saves nothing and warns when assignment would pass the limit for one stock', async () => {
  const d = desk();
  const preview = await d.practice.preview(d.order(put(180), 'sell', 2));
  assert.equal(preview.problem, null);
  assert.equal(preview.openingQty, 2);
  assert.equal(preview.setAsideAfter, 36_000);
  assert.equal(preview.warning?.code, 'assignmentAboveLimit');
  assert.ok(Math.abs(preview.warning!.share! - 0.36) < 0.001);
  assert.deepEqual(await d.state(), (await import('./state.ts')).emptyState());
  await d.filled(put(180), 'sell', 2);
});

test('reset keeps the limits and notes on real trades', async () => {
  const d = desk();
  await d.filled(share('AAPL'), 'buy', 1, { reason: 'Gut feeling' });
  await d.practice.setNote('ib:MSFT', 'Long-term hold', '');
  await d.practice.setLimits({ orderAmount: 5 });
  assert.equal(await d.practice.reset(0), false);
  assert.equal(await d.practice.reset(5000), true);
  const state = await d.state();
  assert.deepEqual([state.cash, state.fills.length, state.limits.orderAmount, state.notes.map((n) => n.key)], [5000, 0, 5, ['ib:MSFT']]);
});

test('one total a day for the chart', async () => {
  const d = desk();
  await d.filled(share('AAPL'), 'buy', 10);
  d.world.stock('AAPL', 210);
  await d.practice.catchUp();
  d.at('2026-03-03T15:00:00Z');
  await d.practice.catchUp();
  const { history, total } = await d.practice.view();
  assert.deepEqual(history.map((h) => h.day), ['2026-03-02', '2026-03-03']);
  assert.equal(history[1].total, total);
});

test('without prices the figures are unknown, not zero', async () => {
  const d = desk();
  await d.filled(share('AAPL'), 'buy', 10);
  await d.filled(put(180), 'sell', 1);
  d.world.down = true;
  const view = await d.practice.view();
  assert.deepEqual([view.total, view.unrealized, view.result, view.usage.invested], [null, null, null, null]);
  assert.deepEqual([view.positions[0].price, view.positions[0].value, view.sold[0].buyBack], [null, null, null]);
  assert.equal(view.setAside, 18_000);
});

test('listeners hear of changes only', async () => {
  const d = desk();
  let heard = 0;
  const stop = d.practice.subscribe(() => heard++);
  await d.practice.catchUp();
  assert.equal(heard, 0);
  await d.filled(share('AAPL'), 'buy', 1);
  assert.ok(heard > 0);
  stop();
});

test('an order being placed right now is not shown as unfinished, and neither is its roll', async () => {
  const d = desk();
  await d.limitsOff();
  await d.filled(put(190), 'sell', 1);
  const buy = await d.confirm(d.order(put(190), 'buy', 1, { closeOnly: true }));
  const sell = await d.confirm(d.order(put(190, '2026-04-17'), 'sell', 1));
  const order = await d.confirm(d.order(share('AAPL'), 'buy', 1));
  const facts = d.world.prices.facts;
  const seen: number[][] = [];
  let looking = false;
  // Looks at the page each time prices are asked for, as a refresh in the middle would
  d.world.prices.facts = async (symbol) => {
    if (!looking) {
      looking = true;
      const view = await d.practice.view();
      seen.push([view.unfinished.length, view.rolls.length]);
      looking = false;
    }
    return facts(symbol);
  };
  await d.practice.place(order);
  await d.practice.startRoll({ id: 'r', buy, sell });
  assert.ok(seen.length > 3, String(seen.length));
  assert.deepEqual(seen.filter(([unfinished, rolls]) => unfinished || rolls), []);
});

test('an order saved but never run is shown as unfinished', async () => {
  const d = desk();
  const state = await d.state();
  state.orders.push({ ...d.order(share('AAPL'), 'buy', 1), status: 'pending', at: d.now().toISOString(), problem: null });
  await d.db.write((tx) => d.practice.part.write(tx, state));
  assert.equal((await d.practice.view()).unfinished.length, 1);
});
