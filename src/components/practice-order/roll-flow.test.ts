import assert from 'node:assert/strict';
import { test } from 'node:test';
import { desk, put } from '../../practice/fixtures.ts';
import { createRollFlow, type RollDeps, type RollDraft, type RollFlow } from './roll-flow.ts';

const old = put(180);
const next = put(180, '2026-04-17');
const draft: RollDraft = { old, next, qty: 1, reason: '' };

async function sheet(edit: (engine: RollDeps['engine']) => Partial<RollDeps['engine']> = () => ({})) {
  const d = desk();
  await d.limitsOff();
  await d.filled(old, 'sell', 1);
  const engine: RollDeps['engine'] = {
    preview: (a, b) => d.practice.preview(a, b),
    state: () => d.practice.state(),
    startRoll: (input) => d.practice.startRoll(input),
    resumeRoll: (id, sell) => d.practice.resumeRoll(id, sell),
    leaveRoll: (id) => d.practice.leaveRoll(id),
  };
  let clock = 0;
  let n = 1;
  const deps: RollDeps = { engine: { ...engine, ...edit(engine) }, priceTime: async () => null, newId: () => `r${n++}`, now: () => clock };
  const self = {
    d,
    deps,
    flow: createRollFlow(deps),
    later: () => (clock += 1000),
    async confirm(given?: RollFlow, input = draft) {
      const flow: RollFlow = given ?? self.flow;
      await flow.review(input);
      self.later();
      await flow.confirm();
      return flow.get();
    },
    fills: async () => (await d.state()).fills.map((f) => `${f.side} ${f.instrument.kind === 'option' && f.instrument.expiry}`),
  };
  return self;
}

const both = ['sell 2026-03-20', 'buy 2026-03-20', 'sell 2026-04-17'];

test('one confirmation buys back and sells, and a second tap does nothing', async () => {
  const s = await sheet();
  await s.flow.review(draft);
  const at = s.flow.get();
  assert.ok(at.step === 'review' && at.review.buy!.price! > 0 && at.review.sell.price! > at.review.buy!.price!);
  s.later();
  await Promise.all([s.flow.confirm(), s.flow.confirm()]);
  assert.equal(s.flow.get().step, 'done');
  assert.deepEqual(await s.fills(), both);
});

test('a sale price that moved against you asks again before anything is bought back', async () => {
  const s = await sheet();
  await s.flow.review(draft);
  s.d.world.stock('AAPL', 240);
  s.later();
  await s.flow.confirm();
  const at = s.flow.get();
  assert.ok(at.step === 'review' && at.review.moved);
  assert.equal((await s.fills()).length, 1);
  s.later();
  await s.flow.confirm();
  assert.equal(s.flow.get().step, 'done');
  assert.deepEqual(await s.fills(), both);
});

/** The next roll buys back, then loses the prices before it can sell */
function cutSale(s: Awaited<ReturnType<typeof sheet>>) {
  const inner = s.deps.engine.startRoll;
  s.deps.engine.startRoll = async (input) => {
    const facts = s.d.deps.prices.facts;
    let calls = 0;
    // Both previews and the buy back get a price; the sale doesn't
    s.d.deps.prices.facts = async (symbol) => (++calls > 4 ? { ok: false, problem: 'offline' } : facts(symbol));
    try {
      return await inner(input);
    } finally {
      s.d.deps.prices.facts = facts;
    }
  };
}

test('only the buy back went through: the sale is tried again, and carried on after reopening', async () => {
  const d = await sheet();
  cutSale(d);
  const at = await d.confirm();
  assert.equal(at.step, 'half', JSON.stringify(at));
  assert.equal((await d.fills()).length, 2);

  const carried = createRollFlow(d.deps, 'r1');
  await new Promise((done) => setTimeout(done, 20));
  assert.equal(carried.get().step, 'half');
  assert.equal((await d.confirm(carried, { ...draft, old: null })).step, 'done');
  assert.deepEqual(await d.fills(), both);
});

test('only the buy back went through: it can be left', async () => {
  const s = await sheet();
  cutSale(s);
  assert.equal((await s.confirm()).step, 'half');
  await s.flow.leave();
  assert.equal(s.flow.get().step, 'left');
  assert.equal((await s.fills()).length, 2);
});

test('a lost answer is settled by the saved roll, not guessed', async () => {
  const s = await sheet((engine) => ({
    startRoll: async (input) => {
      await engine.startRoll(input);
      throw new Error('lost');
    },
  }));
  assert.equal((await s.confirm()).step, 'done');
  assert.deepEqual(await s.fills(), both);
});

test('nothing ran: says so, and the next try places it once', async () => {
  let cut = true;
  const s = await sheet((engine) => ({
    startRoll: (input) => {
      if (!cut) return engine.startRoll(input);
      cut = false;
      return Promise.reject(new Error('disk'));
    },
  }));
  assert.equal((await s.confirm()).step, 'stopped');
  assert.equal((await s.fills()).length, 1);
  assert.equal((await s.confirm()).step, 'done');
  assert.deepEqual(await s.fills(), both);
});

test('a roll that doesn’t exist', async () => {
  const s = await sheet();
  const carried = createRollFlow(s.deps, 'nothing');
  await new Promise((done) => setTimeout(done, 20));
  assert.equal(carried.get().step, 'gone');
});
