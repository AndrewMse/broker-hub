import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkCopy, makeCopy } from '../copies/format.ts';
import { call, desk, put, share } from './fixtures.ts';
import { emptyState, fillOrder } from './state.ts';

const book = { accounts: [], trades: [], dividends: [], totals: [] };

async function used() {
  const d = desk();
  await d.limitsOff();
  await d.filled(share('AAPL'), 'buy', 100, { reason: 'Good price' });
  await d.filled(call(220), 'sell', 1);
  await d.place(put(150), 'sell', 1, { limit: 50 });
  await d.practice.setNote('trade:o1', 'Good price', 'a note');
  d.world.stock('AAPL', 100, { splits: [{ date: '2026-03-09', ratio: 2 }] });
  d.at('2026-03-09T15:00:00Z');
  await d.practice.catchUp();
  await d.practice.startRoll({
    id: 'r',
    buy: await d.confirm(d.order(call(110), 'buy', 2, { closeOnly: true })),
    sell: await d.confirm(d.order(call(115, '2026-04-17'), 'sell', 2)),
  });
  return d;
}

test('the practice account goes into a copy and comes back whole', async () => {
  const d = await used();
  const part = d.practice.part;
  const saved = await part.read();
  const text = makeCopy(book, '2026-03-09T15:00:00.000Z', { practice: saved }, [part]);
  const read = checkCopy(text, [part]);
  const other = desk();
  await other.db.write((tx) => other.practice.part.write(tx, read.parts.practice));
  assert.deepEqual(await other.state(), saved);
  assert.ok(saved.splits.length && saved.rolls.length && saved.fills.length >= 4);
});

test('a copy from before practice trading leaves it empty', async () => {
  const d = await used();
  const old = JSON.stringify({ format: 'broker-hub-copy', version: 1, madeAt: '2026-01-01T00:00:00.000Z', book, parts: {} });
  const read = checkCopy(old, [d.practice.part]);
  await d.db.write((tx) => d.practice.part.write(tx, read.parts.practice));
  assert.deepEqual(await d.state(), emptyState());
});

test('a damaged or altered practice account is turned down', async () => {
  const d = await used();
  const saved = await d.state();
  const changes: ((s: any) => void)[] = [
    (s) => (s.cash += 1),
    (s) => (s.positions[0].qty += 1),
    (s) => (s.positions[0].average = 1),
    (s) => s.positions.pop(),
    (s) => s.fills.pop(),
    (s) => (s.fills[0].price = null),
    (s) => (s.fills[0].seq = s.fills[1].seq),
    (s) => (s.orders[0].status = 'done'),
    (s) => (s.orders[1].id = s.orders[0].id),
    (s) => (s.orders[0].instrument.symbol = '<x>'),
    (s) => (s.orders[0].key = 'secret'),
    (s) => delete s.limits.on,
    (s) => (s.limits.dailyLoss = -1),
    (s) => (s.version = 2),
    (s) => (s.startingCash = 0),
    (s) => (s.stocks = []),
    (s) => (s.totals = [{ day: '2026-02-30', total: 1 }]),
  ];
  for (const [index, change] of changes.entries()) {
    const damaged = structuredClone(saved);
    change(damaged);
    assert.equal(d.practice.part.check(damaged), false, String(index));
    await assert.rejects(d.db.write((tx) => d.practice.part.write(tx, damaged)));
  }
  for (const bad of [null, [], {}, 'x']) assert.equal(d.practice.part.check(bad), false);
  assert.deepEqual(await d.state(), saved);
});

test('a copy whose orders and fills disagree is turned down', async () => {
  const d = desk();
  await d.limitsOff();
  await d.filled(share('AAPL'), 'buy', 1, { limit: 200 });
  await d.filled(share('AAPL'), 'sell', 1);
  await d.filled(put(190), 'sell', 1);
  d.world.close('AAPL', '2026-03-20', 170);
  d.at('2026-03-23T15:00:00Z');
  await d.practice.catchUp();
  const saved = await d.state();
  const changes: Record<string, (s: any) => void> = {
    'filled order set back to waiting': (s) => (s.orders[0].status = 'waiting'),
    'filled order set back to pending': (s) => (s.orders[0].status = 'pending'),
    'filled order without its fill': (s) => s.orders.push({ ...s.orders[0], id: 'extra' }),
    'fill for another instrument': (s) => (s.orders[0].instrument.symbol = 'MSFT'),
    'fill for the other side': (s) => (s.orders[1].side = 'buy'),
    'fill for another quantity': (s) => (s.orders[0].qty = 2),
    'fill of an order that is not there': (s) => s.orders.shift(),
    'order fill without an order': (s) => (s.fills[0].orderId = null),
    'order fill under another link': (s) => (s.fills[0].link = 'other'),
    'made up kind of fill without an order': (s) => {
      s.fills[0].orderId = null;
      s.fills[0].source = 'frozen';
    },
    'expiry on a share': (s) => (s.fills.at(-1).source = 'expiry'),
    'assignment without its other half': (s) => (s.fills.at(-1).link = 'alone'),
    'another realized': (s) => (s.fills[1].realized += 5),
    'another fee': (s) => {
      s.fills[0].fee = 0;
      s.cash += 1;
    },
    'roll of an order that is not there': (s) => s.rolls.push({ id: 'r', buyId: 'nothing', sell: { ...s.orders[1], id: 'later' }, left: false, at: s.orders[0].at }),
  };
  for (const [what, change] of Object.entries(changes)) {
    const damaged = structuredClone(saved);
    for (const o of damaged.orders as any[]) o.instrument = { ...o.instrument };
    change(damaged);
    if (what === 'roll of an order that is not there') {
      const { status, at, problem, ...sell } = (damaged.rolls[0] as any).sell;
      damaged.rolls[0].sell = sell;
    }
    assert.equal(d.practice.part.check(damaged), false, what);
  }
  assert.equal(d.practice.part.check(saved), true);
});

test('an order that already has a fill is never booked again', async () => {
  const d = desk();
  await d.filled(share('AAPL'), 'buy', 1, { limit: 200 });
  const state = await d.state();
  state.orders[0].status = 'waiting';
  // Past the check, as if the saved account had been damaged on the phone
  await d.db.write((tx) => tx.runAsync('UPDATE practice_state SET data = ? WHERE id = 1', [JSON.stringify(state)]));
  await d.practice.catchUp();
  const after = await d.state();
  assert.equal(after.fills.length, 1);
  assert.equal(after.orders[0].status, 'filled');
  assert.equal(after.cash, state.cash);
  const again = structuredClone(after);
  fillOrder(again, again.orders[0], 190, d.now());
  assert.equal(again.fills.length, 1);
});
