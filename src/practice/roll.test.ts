import assert from 'node:assert/strict';
import { test } from 'node:test';
import { memoryDatabase } from '../book/memory-db.ts';
import type { createDatabase, Tx } from '../lib/database.ts';
import { desk, put, share } from './fixtures.ts';

const old = put(200);
const next = put(190, '2026-04-17');

async function ready(db?: ReturnType<typeof createDatabase>) {
  const d = desk('2026-03-02T15:00:00Z', db);
  await d.limitsOff();
  await d.cash(25_000);
  await d.filled(old, 'sell', 1);
  const prices = { buy: (await d.practice.preview(d.order(old, 'buy', 1))).price!, sell: (await d.practice.preview(d.order(next, 'sell', 1))).price! };
  const roll = {
    id: 'roll-1',
    buy: d.order(old, 'buy', 1, { id: 'back', seenPrice: prices.buy, closeOnly: true }),
    sell: d.order(next, 'sell', 1, { id: 'again', seenPrice: prices.sell }),
  };
  return { d, roll, prices };
}

const filled = async (d: ReturnType<typeof desk>) => (await d.state()).fills.map((f) => f.orderId);

test('a roll buys back and sells, and sent again does neither twice', async () => {
  const { d, roll } = await ready();
  const result = await d.practice.startRoll(roll);
  assert.deepEqual([result.step, result.buy!.status, result.sell!.status], ['done', 'filled', 'filled']);
  assert.equal((await d.practice.startRoll(roll)).step, 'done');
  assert.equal((await d.restart().startRoll(roll)).step, 'done');
  assert.deepEqual((await filled(d)).slice(1), ['back', 'again']);
  assert.deepEqual((await d.practice.view()).rolls, []);
  await d.balanced();
});

test('a sale that would be refused stops the roll before anything is bought back', async () => {
  const { d, roll } = await ready();
  const result = await d.practice.startRoll({ ...roll, sell: { ...roll.sell, qty: 2 } });
  assert.deepEqual([result.step, result.buy, result.sell!.problem!.code], ['notStarted', null, 'notEnoughCash']);
  assert.equal((await filled(d)).length, 1);
  assert.deepEqual((await d.state()).rolls, []);
  // The same ids can be used once it is put right
  assert.equal((await d.practice.startRoll(roll)).step, 'done');
});

test('a sale price that moved against you is asked about before anything is bought back', async () => {
  const { d, roll, prices } = await ready();
  const result = await d.practice.startRoll({ ...roll, sell: { ...roll.sell, seenPrice: prices.sell * 2 } });
  assert.deepEqual([result.sell!.status, result.sell!.problem!.code, result.sell!.price], ['notPlaced', 'priceMoved', prices.sell]);
  assert.equal((await filled(d)).length, 1);
});

/** A database that stops working after `writes` changes, either before a change or inside it. */
function killable(inside: boolean) {
  const { db } = memoryDatabase();
  let writes = Infinity;
  const proxy: ReturnType<typeof createDatabase> = {
    register: db.register,
    read: db.read,
    write: <T>(task: (tx: Tx) => Promise<T>) => {
      if (writes-- > 0) return db.write(task);
      if (!inside) return Promise.reject(new Error('killed'));
      return db.write(async (tx) => {
        await task(tx);
        throw new Error('killed');
      });
    },
  };
  return { db: proxy, killAfter: (n: number) => void (writes = n), alive: () => void (writes = Infinity) };
}

test('a roll cut off between any two steps is resumed to exactly one buy back and one sale', async () => {
  const seen = new Set<string>();
  for (const inside of [false, true]) {
    for (let n = 0; n < 40; n++) {
      const k = killable(inside);
      const { d, roll } = await ready(k.db);
      k.killAfter(n);
      let died = false;
      await d.practice.startRoll(roll).catch(() => (died = true));
      k.alive();
      d.restart();
      const [left] = (await d.practice.view()).rolls;
      const bought = (await filled(d)).includes('back');
      const sold = (await filled(d)).includes('again');
      if (bought && !sold) {
        // The state the screen shows
        assert.equal(left.step, 'boughtBack');
        seen.add('boughtBack');
        assert.equal((await d.practice.resumeRoll(roll.id, roll.sell)).step, 'done');
      } else {
        if (left) seen.add(left.step);
        assert.equal((await d.practice.startRoll(roll)).step, 'done');
      }
      assert.deepEqual((await filled(d)).slice(1), ['back', 'again'], `${inside} ${n}`);
      await d.balanced();
      if (!died) break;
    }
  }
  assert.deepEqual([...seen].sort(), ['boughtBack', 'notStarted']);
});

test('an order cut off between any two steps never books twice', async () => {
  for (const inside of [false, true]) {
    for (let n = 0; n < 20; n++) {
      const k = killable(inside);
      const d = desk('2026-03-02T15:00:00Z', k.db);
      const input = await d.confirm(d.order(share('AAPL'), 'buy', 3));
      k.killAfter(n);
      let died = false;
      await d.practice.place(input).catch(() => (died = true));
      k.alive();
      d.restart();
      await d.practice.catchUp();
      const view = await d.practice.view();
      // Saved but not run: it is there to be seen, and never runs by itself
      for (const order of view.unfinished) assert.equal(view.fills.length, 0, order.id);
      assert.equal((await d.practice.place(input)).status, 'filled');
      assert.equal(await d.held(share('AAPL')), 3);
      await d.balanced();
      if (!died) break;
    }
  }
});

test('catching up cut off between any two steps ends the same', async () => {
  const run = async (n: number, inside: boolean) => {
    const k = killable(inside);
    const d = desk('2026-03-02T15:00:00Z', k.db);
    d.world.stock('MSFT', 100);
    await d.limitsOff();
    await d.filled(old, 'sell', 1);
    await d.filled(share('MSFT'), 'buy', 10);
    await d.place(share('MSFT'), 'sell', 10, { limit: 40 * 3 });
    d.world.stock('AAPL', 95, { splits: [{ date: '2026-03-23', ratio: 2 }] });
    d.world.stock('MSFT', 130);
    d.world.close('AAPL', '2026-03-20', 90);
    d.at('2026-03-24T15:00:00Z');
    k.killAfter(n);
    let died = false;
    await d.practice.catchUp().catch(() => (died = true));
    k.alive();
    d.restart();
    await d.practice.catchUp();
    const state = await d.state();
    await d.balanced();
    return { died, result: [state.cash, state.positions, state.orders.map((o) => o.status)] };
  };
  const whole = await run(Infinity, false);
  for (const inside of [false, true]) {
    for (let n = 0; n < 30; n++) {
      const { died, result } = await run(n, inside);
      assert.deepEqual(result, whole.result, `${inside} ${n}`);
      if (!died) break;
    }
  }
});

test('a sale that fails after the buy back leaves a clear state, to resume or leave', async () => {
  const { d, roll } = await ready();
  // The sale waits at a price, then the order is cancelled: the old one is closed, no new one sold
  const result = await d.practice.startRoll({ ...roll, sell: { ...roll.sell, limit: 500, seenPrice: null } });
  assert.deepEqual([result.step, result.sell!.status], ['done', 'waiting']);
  await d.practice.cancel('again');
  const [left] = (await d.practice.view()).rolls;
  assert.equal(left.step, 'boughtBack');

  const refused = await d.practice.resumeRoll('roll-1', d.order(next, 'sell', 5, { id: 'many', seenPrice: roll.sell.seenPrice }));
  assert.deepEqual([refused.step, refused.sell!.problem!.code], ['boughtBack', 'notEnoughCash']);
  assert.equal((await d.practice.resumeRoll('roll-1', roll.sell)).sell!.problem!.code, 'idReused');

  await d.practice.leaveRoll('roll-1');
  assert.deepEqual((await d.practice.view()).rolls, []);
  assert.equal((await d.state()).rolls[0].left, true);
  assert.equal((await d.practice.resumeRoll('roll-1', d.order(next, 'sell', 1, { seenPrice: roll.sell.seenPrice }))).step, 'left');
  assert.equal((await filled(d)).length, 2);
});
