import assert from 'node:assert/strict';
import { test } from 'node:test';
import { memoryDatabase } from '../book/memory-db.ts';
import { checkCopy, makeCopy } from '../copies/format.ts';
import type { Result, StockFacts } from '../prices/types.ts';
import { alert, facts } from './fixtures.ts';
import { createPriceAlerts } from './service.ts';

function setup(over: { notify?: () => Promise<void> } = {}) {
  const { db } = memoryDatabase();
  let answer: Result<StockFacts> = { ok: true, value: facts(210) };
  let on = true;
  const told: string[] = [];
  const service = createPriceAlerts({
    db, now: () => new Date('2026-12-31T21:00:00Z'), enabled: () => on, facts: async () => answer,
    notify: over.notify ?? (async (a) => void told.push(a.id)),
  });
  return { db, service, told, answer: (next: Result<StockFacts>) => (answer = next), turn: (next: boolean) => (on = next) };
}
const states = async (s: ReturnType<typeof setup>) => (await s.service.list()).map((a) => a.status.is);

test('two checks at once fire one alert once', async () => {
  const s = setup();
  await s.service.save(alert());
  await Promise.all([s.service.check(), s.service.check()]);
  await s.service.check();
  assert.deepEqual([s.told, await states(s)], [['a'], ['reached']]);
});

test('killed between saving and notifying: it shows in the app and is not told again', async () => {
  const s = setup({ notify: async () => { throw new Error('killed'); } });
  await s.service.save(alert());
  await s.service.check();
  assert.deepEqual(await states(s), ['reached']);
});

test('no price, or switched off: nothing fires and the stock is named', async () => {
  const s = setup();
  await s.service.save(alert());
  s.answer({ ok: false, problem: 'offline' });
  assert.deepEqual(await s.service.check(), ['AAPL']);
  s.answer({ ok: true, value: facts(300, { day: '2026-12-01' }) });
  assert.deepEqual(await s.service.check(), ['AAPL']);
  s.turn(false);
  s.answer({ ok: true, value: facts(300) });
  await s.service.check();
  assert.deepEqual([s.told, await states(s)], [[], ['on']]);
});

test('a change made while prices are on their way wins', async () => {
  const s = setup();
  await s.service.save(alert());
  const checking = s.service.check();
  await s.service.save(alert({ price: 500 }));
  await checking;
  assert.deepEqual(await states(s), ['on']);
});

test('saving the same line twice is refused, adding many skips it, and remove removes', async () => {
  const s = setup();
  assert.equal(await s.service.save(alert()), true);
  assert.equal(await s.service.save(alert({ id: 'b' })), false);
  assert.equal(await s.service.addMany([alert({ id: 'c', until: '2027-01-15' }), alert({ id: 'd', price: 220 }), alert({ id: 'e', price: 220 })]), 1);
  assert.deepEqual((await s.service.list()).map((a) => [a.id, a.until]), [['a', null], ['d', null]]);
  await s.service.remove('a');
  assert.deepEqual((await s.service.list()).map((a) => a.id), ['d']);
});

test('alerts go into a copy and back, and a copy from before them has none', async () => {
  const s = setup();
  await s.service.save(alert());
  const book = { accounts: [], trades: [], dividends: [], totals: [] };
  const { part } = s.service;
  const copy = checkCopy(makeCopy(book, '2026-12-31T12:00:00Z', { priceAlerts: await part.read() }, [part]), [part]);
  const other = setup();
  await other.db.write((tx) => other.service.part.write(tx, copy.parts.priceAlerts));
  assert.deepEqual(await other.service.list(), [alert()]);
  const old = checkCopy(makeCopy(book, '2026-12-31T12:00:00Z', {}, []), [part]);
  await other.db.write((tx) => other.service.part.write(tx, old.parts.priceAlerts));
  assert.deepEqual(await other.service.list(), []);
});

test('turning on again never compares across a split, or goes off at once', async () => {
  const s = setup();
  await s.service.save(alert());
  await s.service.check();
  assert.equal(await s.service.turnOn('a'), 'stillThere');
  s.answer({ ok: false, problem: 'offline' });
  assert.equal(await s.service.turnOn('a'), 'noPrice');
  s.answer({ ok: true, value: facts(52, { splits: [{ date: '2026-12-31', ratio: 4 }] }) });
  assert.equal(await s.service.turnOn('a'), 'stopped');
  assert.deepEqual(await states(s), ['split']);
  await s.service.save(alert({ price: 60, basis: '2026-12-31' }));
  await s.service.check();
  s.answer({ ok: true, value: facts(55, { splits: [{ date: '2026-12-31', ratio: 4 }] }) });
  await s.service.save(alert({ price: 60, basis: '2026-12-31', status: { is: 'reached', price: 61, priceAt: '2026-12-31T20:00:00.000Z' } }));
  assert.equal(await s.service.turnOn('a'), 'on');
  assert.deepEqual(await states(s), ['on']);
});

test('an alert removed or changed while turning on again is left as the owner put it', async () => {
  const s = setup();
  const reached = alert({ price: 300, status: { is: 'reached', price: 301, priceAt: '2026-12-31T20:00:00.000Z' } });
  await s.service.save(reached);
  let turning = s.service.turnOn('a');
  await s.service.remove('a');
  assert.equal(await turning, 'gone');
  assert.deepEqual(await s.service.list(), []);
  await s.service.save(reached);
  turning = s.service.turnOn('a');
  await s.service.save(alert({ price: 400 }));
  assert.equal(await turning, 'gone');
  assert.deepEqual((await s.service.list()).map((a) => a.price), [400]);
});

const lines = async (s: ReturnType<typeof setup>) => (await s.service.list()).map((a) => [a.id, a.basis, a.until, a.status.is]);
const reachedStatus = { is: 'reached' as const, price: 201, priceAt: '2026-12-30T20:00:00.000Z' };

test('a rolled strike extends a waiting alert, and restarts one that has ended', async () => {
  const s = setup();
  const rolled = alert({ id: 'new', basis: '2026-12-31', until: '2027-03-05' });
  await s.service.save(alert({ until: '2027-02-05' }));
  assert.equal(await s.service.addMany([rolled]), 1);
  assert.deepEqual(await lines(s), [['a', '2026-12-30', '2027-03-05', 'on']]);
  assert.equal(await s.service.addMany([rolled]), 0);
  for (const status of [reachedStatus, { is: 'expired' as const }, { is: 'split' as const, on: '2026-12-31' }]) {
    await s.service.save(alert({ until: '2026-12-30', status }));
    assert.equal(await s.service.addMany([rolled]), 1);
    assert.deepEqual(await lines(s), [['a', '2026-12-31', '2027-03-05', 'on']]);
  }
  // Ran out before today's price without having been checked
  await s.service.save(alert({ basis: '2026-10-01', until: '2026-12-30' }));
  assert.equal(await s.service.addMany([rolled]), 1);
  assert.deepEqual(await lines(s), [['a', '2026-12-31', '2027-03-05', 'on']]);
});

test('turning on again is refused while the same line waits, or with an old price', async () => {
  const s = setup();
  s.answer({ ok: true, value: facts(150) });
  await s.service.save(alert({ status: reachedStatus }));
  await s.service.save(alert({ id: 'b' }));
  assert.equal(await s.service.turnOn('a'), 'waiting');
  assert.deepEqual(await states(s), ['reached', 'on']);
  await s.service.remove('b');
  s.answer({ ok: true, value: facts(150, { day: '2026-12-24' }) });
  assert.equal(await s.service.turnOn('a'), 'oldPrice');
  assert.deepEqual(await states(s), ['reached']);

  // Added while the price was on its way
  s.answer({ ok: true, value: facts(150) });
  const turning = s.service.turnOn('a');
  await s.service.save(alert({ id: 'b' }));
  assert.equal(await turning, 'waiting');
  assert.deepEqual(await states(s), ['reached', 'on']);
});

test('a sold option on a line still waiting from before a split starts afresh', async () => {
  const s = setup();
  await s.service.save(alert({ basis: '2026-12-01', until: '2027-02-05' }));
  const f = facts(150);
  s.answer({ ok: true, value: { ...f, splits: [{ date: '2026-12-10', ratio: 2 }] } });
  const added = alert({ id: 'new', basis: '2026-12-31', until: '2027-03-05' });
  assert.equal(await s.service.addMany([added]), 1);
  await s.service.check();
  assert.deepEqual(await lines(s), [['a', '2026-12-31', '2027-03-05', 'on']]);
});
