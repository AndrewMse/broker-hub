import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkCopy, makeCopy } from '../copies/format.ts';
import { call, desk, put, share } from './fixtures.ts';
import { emptyState } from './state.ts';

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
