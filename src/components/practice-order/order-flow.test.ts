import assert from 'node:assert/strict';
import { test } from 'node:test';
import { desk, put, share } from '../../practice/fixtures.ts';
import { createOrderFlow, type Draft, type OrderDeps } from './order-flow.ts';

const draft = (more: Partial<Draft> = {}): Draft => ({ instrument: share('AAPL'), side: 'buy', qty: 1, limit: null, closeOnly: false, reason: '', ...more });

function sheet(edit: (engine: OrderDeps['engine'], d: ReturnType<typeof desk>) => Partial<OrderDeps['engine']> = () => ({})) {
  const d = desk();
  const engine: OrderDeps['engine'] = {
    preview: (input) => d.practice.preview(input),
    place: (input) => d.practice.place(input),
    state: () => d.practice.state(),
    cancel: (id) => d.practice.cancel(id),
  };
  const sent: string[] = [];
  const own = edit({ ...engine }, d);
  const place = own.place ?? engine.place;
  let clock = 0;
  let next = 1;
  const flow = createOrderFlow({
    engine: { ...engine, ...own, place: (input) => (sent.push(input.id), place(input)) },
    priceTime: async () => ({ price: 200, at: '2026-03-02T15:00:00Z' }),
    newId: () => `id${next++}`,
    now: () => clock,
  });
  const self = {
    d,
    flow,
    sent,
    /** Past the short pause that a double tap can't beat */
    later: () => (clock += 1000),
    async confirm(input = draft()) {
      await flow.review(input);
      self.later();
      await flow.confirm();
      return flow.get();
    },
    fills: async () => (await d.state()).fills.length,
  };
  return self;
}

function reviewOf(flow: ReturnType<typeof sheet>['flow']) {
  const at = flow.get();
  assert.equal(at.step, 'review');
  return at.step === 'review' ? at.review : null!;
}

test('review, then confirm, places once; a second and third tap do nothing', async () => {
  const s = sheet();
  await s.flow.review(draft({ qty: 10 }));
  assert.equal(reviewOf(s.flow).preview.price, 200);
  assert.equal(reviewOf(s.flow).at, '2026-03-02T15:00:00Z');
  // The tap that opened the review can't also confirm it
  await s.flow.confirm();
  assert.equal(s.flow.get().step, 'review');
  s.later();
  await Promise.all([s.flow.confirm(), s.flow.confirm()]);
  await s.flow.confirm();
  assert.equal(s.flow.get().step, 'done');
  assert.deepEqual(s.sent, ['id1']);
  assert.equal(await s.fills(), 1);
});

test('a retry of the same order keeps its id; a changed order gets a new one', async () => {
  const s = sheet();
  let down = false;
  const inner = s.d.deps.prices.facts;
  s.d.deps.prices.facts = (symbol) => (down ? Promise.resolve({ ok: false, problem: 'offline' }) : inner(symbol));
  const tryOffline = async (input: Draft) => {
    await s.flow.review(input);
    s.later();
    down = true;
    await s.flow.confirm();
    down = false;
    const at = s.flow.get();
    assert.equal(at.step === 'stopped' && at.problem.code, 'noPrices');
  };
  await tryOffline(draft());
  await tryOffline(draft());
  await tryOffline(draft({ qty: 2 }));
  assert.deepEqual(s.sent, ['id1', 'id1', 'id2']);
  assert.equal((await s.confirm(draft({ qty: 2 }))).step, 'done');
  assert.deepEqual(s.sent, ['id1', 'id1', 'id2', 'id2']);
  assert.equal(await s.fills(), 1);
});

test('a price that moved shows the old and new one and asks again', async () => {
  const s = sheet();
  await s.flow.review(draft());
  s.d.world.stock('AAPL', 210);
  s.later();
  await s.flow.confirm();
  assert.deepEqual(reviewOf(s.flow).moved, { from: 200, to: 210 });
  assert.equal(await s.fills(), 0);
  s.later();
  await s.flow.confirm();
  assert.equal(s.flow.get().step, 'done');
  assert.deepEqual(s.sent, ['id1', 'id1']);
});

test('a preview that answers late never replaces a newer one, and editing drops the review', async () => {
  const waiting: (() => void)[] = [];
  const s = sheet((engine) => ({
    preview: (input) => new Promise((done) => waiting.push(() => void engine.preview(input).then(done))),
  }));
  const first = s.flow.review(draft({ qty: 1 }));
  s.flow.edit();
  const second = s.flow.review(draft({ qty: 2 }));
  assert.equal(s.flow.get().step, 'checking');
  waiting[1]();
  await second;
  waiting[0]();
  await first;
  assert.equal(reviewOf(s.flow).draft.qty, 2);
  s.flow.edit();
  assert.equal(s.flow.get().step, 'edit');
  s.later();
  await s.flow.confirm();
  assert.deepEqual(s.sent, []);
});

test('a refusal is shown in the review and can’t be confirmed', async () => {
  const s = sheet();
  await s.flow.review(draft({ qty: 150 }));
  assert.equal(reviewOf(s.flow).preview.problem?.code, 'orderTooBig');
  s.later();
  await s.flow.confirm();
  assert.deepEqual(s.sent, []);
});

test('the answer is lost after the order ran: the engine says it is filled', async () => {
  const s = sheet((engine) => ({
    place: async (input) => {
      await engine.place(input);
      throw new Error('lost');
    },
  }));
  const at = await s.confirm();
  assert.equal(at.step === 'done' && at.outcome.status, 'filled');
  assert.equal(await s.fills(), 1);
});

test('the order fails before it is saved: not placed', async () => {
  const s = sheet(() => ({ place: () => Promise.reject(new Error('disk')) }));
  const at = await s.confirm();
  assert.equal(at.step, 'stopped');
  assert.equal(await s.fills(), 0);
});

test('saved but never run: sent again under the same id, or removed', async () => {
  for (const choice of ['sendAgain', 'discard'] as const) {
    let cut = true;
    const s = sheet((engine, d) => ({
      place: async (input) => {
        if (!cut) return engine.place(input);
        cut = false;
        const prices = d.deps.prices.facts;
        d.deps.prices.facts = () => {
          throw new Error('cut off');
        };
        // The order is saved, then running it fails
        const failing = d.db.write;
        let writes = 0;
        d.db.write = (task) => (++writes > 1 ? Promise.reject(new Error('killed')) : failing(task));
        try {
          return await engine.place(input);
        } finally {
          d.db.write = failing;
          d.deps.prices.facts = prices;
        }
      },
    }));
    assert.equal((await s.confirm()).step, 'pending');
    assert.equal(await s.fills(), 0);
    await s.flow[choice]();
    if (choice === 'sendAgain') {
      assert.equal(s.flow.get().step, 'done');
      assert.equal(await s.fills(), 1);
      assert.deepEqual(s.sent, ['id1', 'id1']);
    } else {
      assert.equal(s.flow.get().step, 'edit');
      assert.equal((await s.d.state()).orders[0].status, 'cancelled');
      assert.equal((await s.confirm()).step, 'done');
      assert.deepEqual(s.sent, ['id1', 'id2']);
    }
  }
});

test('when the engine can’t be asked the result is unknown until it can', async () => {
  let broken = false;
  const s = sheet((engine) => ({
    place: async (input) => {
      await engine.place(input);
      broken = true;
      throw new Error('lost');
    },
    state: () => (broken ? Promise.reject(new Error('disk')) : engine.state()),
  }));
  assert.equal((await s.confirm()).step, 'unknown');
  s.flow.edit();
  await s.flow.review(draft());
  assert.equal(s.flow.get().step, 'unknown');
  broken = false;
  await s.flow.checkResult();
  assert.equal(s.flow.get().step, 'done');
  assert.equal(await s.fills(), 1);
});

test('closing shows what it makes after the fee', async () => {
  const s = sheet();
  await s.d.filled(put(180), 'sell', 2);
  const average = (await s.d.state()).positions[0].average;
  await s.flow.review(draft({ instrument: put(180), side: 'buy', qty: 1, closeOnly: true }));
  const review = reviewOf(s.flow);
  assert.ok(Math.abs(review.result! - ((average - review.preview.fillPrice!) * 100 - 1)) < 1e-9);
});
