import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPrices } from '../prices/yahoo.ts';
import { call, desk, option, put, share } from './fixtures.ts';
import { createPractice } from './engine.ts';

/** AAPL at 200 on 2 March; expiry on Friday 20 March 2026; then the next Monday. */
const after = '2026-03-23T15:00:00Z';

async function expire(d: ReturnType<typeof desk>, close: number, symbol = 'AAPL') {
  d.world.close(symbol, '2026-03-20', close);
  d.at(after);
  await d.practice.catchUp();
  return d.state();
}

test('a held option is paid what it is past the strike', async () => {
  const d = desk();
  await d.filled(call(190), 'buy', 2);
  const cash = (await d.state()).cash;
  const state = await expire(d, 195.5);
  assert.equal(state.cash, cash + 2 * 100 * 5.5);
  assert.deepEqual(state.positions, []);
  const fill = state.fills.at(-1)!;
  assert.deepEqual([fill.source, fill.price, fill.fee, fill.effectiveOn, fill.orderId], ['expiry', 5.5, 0, '2026-03-20', null]);
});

test('past the strike means a cent a share, compared without floating point error', async () => {
  for (const [kind, strike, close, assigned] of [
    ['put', 200, 199.99, true],
    ['put', 200, 199.991, false],
    ['call', 200, 200.01, true],
    ['call', 200, 200.0099945068, true],
    ['call', 200, 200.009, false],
    ['put', 200, 200, false],
  ] as const) {
    const d = desk();
    await d.limitsOff();
    await d.filled(share('AAPL'), 'buy', 100);
    await d.filled(option('AAPL', kind, strike, '2026-03-20'), 'sell', 1);
    const state = await expire(d, close);
    assert.equal(state.fills.some((f) => f.source === 'assignment'), assigned, `${kind} ${close}`);
    assert.equal(await d.held(share('AAPL')), assigned ? (kind === 'put' ? 200 : 0) : 100);
  }
});

test('a put assigned, then a call sold on those shares and called away', async () => {
  const d = desk();
  await d.limitsOff();
  await d.filled(put(190), 'sell', 1);
  let state = await expire(d, 170);
  assert.equal(await d.held(share('AAPL')), 100);
  const [closed, bought] = state.fills.slice(-2);
  assert.equal(closed.link, bought.link);
  assert.deepEqual([closed.price, bought.price, bought.qty, bought.source], [0, 190, 100, 'assignment']);
  // The premium is profit, and the shares come in at the strike
  assert.ok(closed.realized > 0);
  assert.equal(state.positions[0].average, 190);

  d.world.stock('AAPL', 185);
  await d.filled(call(195, '2026-04-17'), 'sell', 1);
  await d.refused('sharesPromised', share('AAPL'), 'sell', 100);
  d.world.close('AAPL', '2026-04-17', 210);
  d.at('2026-04-20T15:00:00Z');
  await d.practice.catchUp();
  state = await d.state();
  assert.deepEqual(state.positions, []);
  assert.equal(state.fills.at(-1)!.price, 195);
  assert.equal(state.fills.at(-1)!.realized, 500);
  await d.balanced();
});

test('two calls on one stock with shares for only one', async () => {
  const d = desk();
  await d.limitsOff();
  await d.filled(share('AAPL'), 'buy', 200);
  await d.filled(call(210), 'sell', 1);
  await d.filled(call(220), 'sell', 1);
  // Shares gone some other way, as with an older account
  await d.practice.closeFrozen('AAPL');
  const state = await d.state();
  state.positions[0].qty = 100;
  state.fills[0].qty = 100;
  state.orders[0].qty = 100;
  state.cash += 100 * state.fills[0].price;
  await d.db.write((tx) => d.practice.part.write(tx, state));
  const done = await expire(d, 230);
  assert.deepEqual(done.positions, []);
  assert.deepEqual(
    done.fills.slice(-3).map((f) => [f.source, f.instrument.kind, f.price]),
    [['assignment', 'option', 0], ['assignment', 'share', 210], ['expiry', 'option', 10]],
  );
  await d.balanced();
});

test('assignment is worth the same as settling in cash', async () => {
  const d = desk();
  await d.limitsOff();
  await d.filled(put(190), 'sell', 1);
  const cash = (await d.state()).cash;
  await expire(d, 170);
  d.world.stock('AAPL', 170);
  const view = await d.balanced();
  assert.equal(view.total, cash - 100 * 20);
});

test('running catch-up twice, even at once, settles once', async () => {
  const d = desk();
  await d.filled(put(190), 'sell', 1);
  d.world.close('AAPL', '2026-03-20', 170);
  d.at(after);
  await Promise.all([d.practice.catchUp(), d.practice.catchUp()]);
  await d.practice.catchUp();
  assert.equal((await d.state()).fills.length, 3);
});

test('without the close the option waits and says so, and orders on that stock wait', async () => {
  const d = desk();
  d.world.stock('MSFT', 100);
  await d.filled(put(190), 'sell', 1);
  await d.filled(share('AAPL'), 'buy', 1);
  assert.equal((await d.place(share('AAPL'), 'sell', 1, { limit: 250 })).status, 'waiting');
  d.at(after);
  d.world.stock('AAPL', 260);
  await d.practice.catchUp();
  let view = await d.practice.view();
  assert.equal(view.positions.find((p) => p.instrument.kind === 'option')!.waitingForClose, true);
  assert.equal(view.waiting.length, 1);
  const blocked = await d.place(share('AAPL'), 'buy', 1, { seenPrice: 260 });
  assert.deepEqual([blocked.status, blocked.problem?.code], ['notPlaced', 'waitingForExpiry']);
  await d.filled(share('MSFT'), 'buy', 1);

  d.world.close('AAPL', '2026-03-20', 200);
  await d.practice.catchUp();
  view = await d.practice.view();
  assert.equal(view.waiting.length, 0);
  assert.equal(view.positions.some((p) => p.instrument.kind === 'option'), false);
});

test('waiting orders on an expired option are cancelled before anything fills', async () => {
  const d = desk();
  await d.filled(put(190), 'sell', 1);
  assert.equal((await d.place(put(190), 'buy', 1, { limit: 0.02 })).status, 'waiting');
  const state = await expire(d, 200);
  const order = state.orders.at(-1)!;
  assert.deepEqual([order.status, order.problem?.code], ['cancelled', 'expired']);
  assert.equal(state.fills.length, 2);
});

test('expiry is at 16:00 New York, on both sides of the clocks changing', async () => {
  for (const [expiry, before, from] of [
    ['2026-03-06', '2026-03-06T20:59:00Z', '2026-03-06T21:00:00Z'],
    ['2026-03-09', '2026-03-09T19:59:00Z', '2026-03-09T20:00:00Z'],
  ]) {
    const d = desk('2026-03-02T15:00:00Z');
    await d.filled(put(190, expiry), 'sell', 1);
    d.world.close('AAPL', expiry, 200);
    d.at(before);
    await d.practice.catchUp();
    assert.equal((await d.state()).positions.length, 1, before);
    d.at(from);
    await d.practice.catchUp();
    assert.equal((await d.state()).positions.length, 0, from);
  }
});

/** Yahoo's own answer shape, so that a holiday goes through the real reader. */
const chart = (days: Record<string, number>) => ({
  chart: {
    result: [
      {
        meta: { symbol: 'AAPL', currency: 'USD', instrumentType: 'EQUITY', exchangeTimezoneName: 'America/New_York' },
        timestamp: Object.keys(days).map((day) => Date.parse(`${day}T14:30:00Z`) / 1000),
        indicators: { quote: [{ close: Object.values(days) }] },
      },
    ],
  },
});

/** A practice account reading closes from Yahoo's own answer shape, through the real reader. */
function realCloses(d: ReturnType<typeof desk>, days: () => Record<string, number>) {
  const real = createPrices({
    fetch: async () => ({ status: 200, json: async () => chart(days()) }),
    now: () => d.now().getTime(),
  });
  return createPractice({ ...d.deps, prices: { facts: d.world.prices.facts, closeOn: real.closeOn } });
}

test('a holiday expiry settles at the session before, the market being shut by rule', async () => {
  const d = desk('2026-03-25T15:00:00Z');
  await d.limitsOff();
  // Good Friday, 3 April 2026
  await d.filled(put(190, '2026-04-03'), 'sell', 1);
  const practice = realCloses(d, () => ({ '2026-04-01': 195, '2026-04-02': 180 }));
  d.at('2026-04-03T21:00:00Z');
  await practice.catchUp();
  const state = await practice.state();
  assert.equal(state.fills.at(-1)!.price, 190);
  assert.equal(state.fills.at(-1)!.effectiveOn, '2026-04-03');
});

test('a missing price on an ordinary Friday is not settled from Thursday', async () => {
  const d = desk();
  await d.filled(put(100), 'sell', 1);
  let days: Record<string, number> = { '2026-03-19': 120, '2026-03-23': 90 };
  // A new reader each time: answers are kept for five minutes
  d.at(after);
  await realCloses(d, () => days).catchUp();
  assert.equal((await d.state()).positions.length, 1);
  days = { ...days, '2026-03-20': 90 };
  d.at('2026-03-24T15:00:00Z');
  await realCloses(d, () => days).catchUp();
  const state = await d.state();
  assert.deepEqual([state.positions[0].instrument.kind, state.fills.at(-1)!.source], ['share', 'assignment']);
});

test('after two later sessions an option can be settled by hand, once, and only as shown', async () => {
  const d = desk();
  await d.filled(put(190), 'sell', 1);
  const cash = (await d.state()).cash;
  const practice = realCloses(d, () => ({ '2026-03-19': 170, '2026-03-23': 200, '2026-03-24': 200 }));
  d.at('2026-03-24T21:00:00Z');
  await practice.catchUp();
  const view = await practice.view();
  const [waiting] = view.positions;
  assert.deepEqual(waiting.byHand, { date: '2026-03-19', close: 170, assigned: true, price: 0 });
  assert.equal((await d.state()).positions[0].instrument.kind, 'option');

  const other = await practice.settleByHand(waiting.key, { ...waiting.byHand!, close: 171 });
  assert.equal(other.ok, false);
  assert.equal((await d.state()).fills.length, 1);

  const results = await Promise.all([practice.settleByHand(waiting.key, waiting.byHand!), practice.settleByHand(waiting.key, waiting.byHand!)]);
  assert.deepEqual(results.map((r) => r.ok), [true, false]);
  const state = await d.state();
  assert.equal(state.cash, cash - 19_000);
  assert.deepEqual(state.positions.map((p) => [p.instrument.kind, p.qty]), [['share', 100]]);
  assert.deepEqual(state.fills.slice(1).map((f) => [f.source, f.effectiveOn]), [['assignment', '2026-03-20'], ['assignment', '2026-03-20']]);
  assert.match(state.notices.at(-1)!.message, /settled by hand.*19 Mar 2026/);
});

test('one later session offers nothing to settle by hand', async () => {
  const d = desk();
  await d.filled(put(190), 'sell', 1);
  const practice = realCloses(d, () => ({ '2026-03-19': 170, '2026-03-23': 200 }));
  d.at(after);
  await practice.catchUp();
  const [waiting] = (await practice.view()).positions;
  assert.equal(waiting.byHand, null);
  assert.equal((await practice.settleByHand(waiting.key, { date: '2026-03-19', close: 170, assigned: true, price: 0 })).ok, false);
});

test('by hand, the earlier expiry on a stock is offered first, and a held option is paid in cash', async () => {
  const d = desk();
  await d.filled(put(210), 'buy', 1);
  await d.filled(put(150, '2026-03-27'), 'sell', 1);
  const cash = (await d.state()).cash;
  const practice = realCloses(d, () => ({ '2026-03-19': 190, '2026-03-30': 190, '2026-03-31': 190 }));
  d.at('2026-03-31T21:00:00Z');
  await practice.catchUp();
  const view = await practice.view();
  assert.deepEqual(view.positions.map((p) => p.byHand && [p.byHand.price, p.byHand.assigned]), [[20, false], null]);
  assert.deepEqual(await practice.settleByHand(view.positions[0].key, view.positions[0].byHand!), { ok: true });
  assert.equal((await d.state()).cash, cash + 2000);
});

test('a close from long before the expiry is not believed', async () => {
  const d = desk();
  await d.filled(put(190), 'sell', 1);
  d.world.close('AAPL', '2026-03-20', 100, '2026-03-02');
  d.at(after);
  await d.practice.catchUp();
  assert.equal((await d.state()).positions.length, 1);
});

async function twoExpiries(daily: boolean) {
  const d = desk();
  await d.limitsOff();
  await d.filled(put(190), 'sell', 1);
  await d.filled(share('AAPL'), 'buy', 100);
  await d.filled(call(195, '2026-04-17'), 'sell', 2).catch(() => {});
  await d.filled(call(195, '2026-04-17'), 'sell', 1);
  d.world.close('AAPL', '2026-03-20', 170);
  d.world.close('AAPL', '2026-04-17', 199);
  if (daily) {
    for (let t = Date.parse('2026-03-03T22:00:00Z'); t < Date.parse('2026-04-21T00:00:00Z'); t += 86_400_000) {
      d.at(new Date(t).toISOString());
      await d.practice.catchUp();
    }
  } else {
    d.at('2026-04-20T22:00:00Z');
    await d.practice.catchUp();
    await d.practice.catchUp();
  }
  const state = await d.state();
  return { cash: state.cash, positions: state.positions, fills: state.fills.map(({ at, seq, link, ...rest }) => rest) };
}

test('after a month away the result is the same as once a day, oldest expiry first', async () => {
  const once = await twoExpiries(false);
  assert.deepEqual(once, await twoExpiries(true));
  assert.deepEqual(once.positions.map((p) => p.qty), [100]);
});

test('a later expiry waits for an earlier one on the same stock', async () => {
  const d = desk();
  await d.filled(put(150), 'sell', 1);
  await d.filled(put(150, '2026-03-27'), 'sell', 1);
  d.world.close('AAPL', '2026-03-27', 200);
  d.at('2026-03-30T15:00:00Z');
  await d.practice.catchUp();
  assert.equal((await d.state()).positions.length, 2);
  d.world.close('AAPL', '2026-03-20', 200);
  await d.practice.catchUp();
  assert.equal((await d.state()).positions.length, 0);
});

test('an expiry settled late does not count toward the day it is booked', async () => {
  const d = desk();
  await d.practice.setLimits({ dailyLoss: 100, stockShare: 10 });
  await d.filled(put(190), 'buy', 1);
  await expire(d, 300);
  d.world.stock('AAPL', 300);
  await d.filled(share('AAPL'), 'buy', 1);
});

test('a whole number split adjusts shares, average, contracts and strike, and cancels waiting orders', async () => {
  const d = desk();
  await d.limitsOff();
  await d.filled(share('AAPL'), 'buy', 100);
  await d.filled(call(220), 'sell', 1);
  assert.equal((await d.place(share('AAPL'), 'buy', 1, { limit: 150 })).status, 'waiting');
  const cost = 100 * (await d.state()).positions[0].average;
  d.world.stock('AAPL', 50, { splits: [{ date: '2026-03-09', ratio: 4 }] });
  d.at('2026-03-09T15:00:00Z');
  await d.practice.catchUp();
  await d.practice.catchUp();
  const state = await d.state();
  assert.deepEqual(state.positions.map((p) => [p.qty, p.instrument.kind === 'option' ? p.instrument.strike : null]), [[400, null], [-4, 55]]);
  assert.equal(state.positions[0].qty * state.positions[0].average, cost);
  assert.deepEqual([state.orders.at(-1)!.status, state.orders.at(-1)!.problem?.code], ['cancelled', 'split']);
  assert.ok(state.notices.some((n) => n.code === 'split'));
  assert.equal(state.splits.length, 1);
  await d.balanced();
});

test('an order placed across a split is not placed, and asks to be checked', async () => {
  const d = desk();
  await d.filled(share('AAPL'), 'buy', 10);
  d.world.stock('AAPL', 100, { splits: [{ date: '2026-03-09', ratio: 2 }] });
  d.at('2026-03-09T15:00:00Z');
  const outcome = await d.practice.place(d.order(share('AAPL'), 'sell', 10, { seenPrice: 100 }));
  assert.deepEqual([outcome.status, outcome.problem?.code], ['notPlaced', 'split']);
  assert.equal(await d.held(share('AAPL')), 20);
});

test('Yahoo divides old closes by later splits: that is undone before comparing with the strike', async () => {
  // The split comes after the expiry, seen only a month later
  const d = desk();
  await d.limitsOff();
  await d.filled(put(190), 'sell', 1);
  d.world.stock('AAPL', 45, { splits: [{ date: '2026-04-01', ratio: 4 }] });
  d.world.close('AAPL', '2026-03-20', 48); // 192 at the time: not past 190
  d.at('2026-04-20T15:00:00Z');
  await d.practice.catchUp();
  let state = await d.state();
  assert.deepEqual(state.positions, []);
  assert.equal(state.fills.some((f) => f.source === 'assignment'), false);

  const e = desk();
  await e.limitsOff();
  await e.filled(put(190), 'sell', 1);
  e.world.stock('AAPL', 45, { splits: [{ date: '2026-04-01', ratio: 4 }] });
  e.world.close('AAPL', '2026-03-20', 45); // 180 at the time
  e.at('2026-04-20T15:00:00Z');
  await e.practice.catchUp();
  state = await e.state();
  // Assigned 100 shares at 190, which the later split turned into 400 at 47.50
  assert.deepEqual(state.positions, [{ instrument: share('AAPL'), qty: 400, average: 47.5 }]);
  await e.balanced();
});

test('a split before the expiry changes the strike first', async () => {
  const d = desk();
  await d.limitsOff();
  await d.filled(put(190), 'sell', 1);
  d.world.stock('AAPL', 100, { splits: [{ date: '2026-03-10', ratio: 2 }] });
  d.world.close('AAPL', '2026-03-20', 90);
  d.at(after);
  await d.practice.catchUp();
  const state = await d.state();
  assert.deepEqual(state.positions, [{ instrument: share('AAPL'), qty: 200, average: 95 }]);
  await d.balanced();
});

test('any other split freezes the stock, with a way out at the latest price', async () => {
  for (const ratio of [1.5, 0.1]) {
    const d = desk();
    await d.limitsOff();
    await d.filled(share('AAPL'), 'buy', 100);
    await d.filled(call(220), 'sell', 1);
    assert.equal((await d.place(share('AAPL'), 'buy', 1, { limit: 100 })).status, 'waiting');
    d.world.stock('AAPL', 200 / ratio, { splits: [{ date: '2026-03-09', ratio }] });
    d.at('2026-03-09T15:00:00Z');
    await d.practice.catchUp();
    let view = await d.balanced();
    assert.ok(view.positions.every((p) => p.frozen));
    assert.equal(view.waiting.length, 0);
    // Still worth what it was: priced in the terms it was bought in
    assert.equal(view.positions[0].sharePrice, 200);
    assert.ok(view.notices.some((n) => n.code === 'frozen'));
    await d.refused('frozen', share('AAPL'), 'sell', 1, { seenPrice: 200 });
    assert.deepEqual(await d.practice.closeFrozen('AAPL'), { ok: true });
    view = await d.balanced();
    assert.deepEqual(view.positions, []);
    assert.equal(view.fills.at(-1)!.source, 'frozen');
    // Fresh again, in the new terms
    await d.filled(share('AAPL'), 'buy', 1);
    assert.equal((await d.state()).fills.at(-1)!.price > 200 / ratio, true);
  }
});

test('a stock not looked at for a year is frozen rather than trusted', async () => {
  const d = desk();
  await d.filled(share('AAPL'), 'buy', 1);
  d.at('2027-04-01T15:00:00Z');
  await d.practice.catchUp();
  assert.ok((await d.practice.view()).positions[0].frozen);
});

test('while an expired option waits, its value and the total are unknown, not an estimate', async () => {
  const d = desk();
  await d.filled(put(190), 'sell', 1);
  const recorded = (await d.state()).totals;
  d.at(after);
  d.world.stock('AAPL', 150);
  await d.practice.catchUp();
  const view = await d.practice.view();
  const [waiting] = view.positions;
  assert.deepEqual([waiting.price, waiting.value, waiting.unrealized, waiting.pastStrike], [null, null, null, null]);
  assert.deepEqual([view.total, view.positionsValue, view.unrealized, view.result, view.usage.invested], [null, null, null, null, null]);
  assert.equal(view.sold[0].buyBack, null);
  // No total is written down for the day either
  assert.deepEqual((await d.state()).totals, recorded);
});
