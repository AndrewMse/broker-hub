import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSavedBook } from '../book/sql-book.ts';
import { standInAccounts } from '../book/standin/book.ts';
import type { BookAccount } from '../book/types.ts';
import { memoryDatabase } from '../book/memory-db.ts';
import { createConnectionsWith, isDue } from './connections.ts';
import { createStates } from './state.ts';
import type { Connection, ConnectProblem, Credentials } from './types.ts';

const start = new Date(2026, 11, 31, 12);
const [ibkrAccount, etoroAccount] = standInAccounts(start);
const keys = { broker: 'ibkr' as const, queryNumber: '123456', token: 'TOKEN-secret' };
type Fetched = Awaited<ReturnType<Connection['fetch']>>;

function app() {
  const memory = memoryDatabase();
  let time = start;
  const book = createSavedBook(memory.db, () => time);
  const states = createStates(memory.db);
  const kept = new Map<string, string>();
  const secrets = {
    get: async (name: string) => kept.get(name) ?? null,
    set: async (name: string, value: string) => void kept.set(name, value),
    remove: async (name: string) => void kept.delete(name),
  };
  /** Each fetch waits here until the test answers it */
  const pending: ((answer: Fetched) => void)[] = [];
  const used: Credentials[] = [];
  const asked: (string | null)[] = [];
  const connections = createConnectionsWith({
    book,
    secrets,
    states,
    now: () => time,
    client: (credentials) => ({
      broker: credentials.broker,
      test: async () => ({ ok: true }),
      fetch: (since) => {
        used.push(credentials);
        asked.push(since);
        return new Promise<Fetched>((resolve) => pending.push(resolve));
      },
    }),
  });
  const answer = async (value: Fetched) => {
    while (!pending.length) await new Promise((r) => setImmediate(r));
    pending.shift()!(value);
  };
  return { ...memory, book, states, kept, connections, answer, pending, used, asked, later: (ms: number) => (time = new Date(time.getTime() + ms)) };
}

const ok = (account: BookAccount = ibkrAccount): Fetched => ({ ok: true, account, trades: [], dividends: [] });
const no = (problem: ConnectProblem): Fetched => ({ ok: false, problem });

async function connected() {
  const a = app();
  const done = a.connections.connect(keys);
  await a.answer(ok());
  assert.deepEqual(await done, { ok: true });
  return a;
}

test('connect saves keys and holdings only after a complete answer', async () => {
  const a = app();
  const failed = a.connections.connect(keys);
  await a.answer(no('incomplete'));
  assert.deepEqual(await failed, { ok: false, problem: 'incomplete' });
  assert.equal(a.kept.size, 0);
  assert.deepEqual(await a.book.accounts(), []);

  const done = await connected();
  assert.deepEqual(await done.book.accounts(), [ibkrAccount]);
  assert.deepEqual(await done.connections.status('ibkr'), { connected: true, problem: null });
});

test('no key is in the database or in a copy', async () => {
  const a = await connected();
  const refresh = a.connections.refresh('ibkr');
  await a.answer(no('expiredKey'));
  await refresh;
  for (const text of [a.dump(), JSON.stringify(await a.book.everything())]) {
    assert.ok(!text.includes('TOKEN-secret') && !text.includes('123456'));
  }
});

test('a failed refresh keeps the last good data and remembers why', async () => {
  const a = await connected();
  const refresh = a.connections.refresh('ibkr');
  await a.answer(no('expiredKey'));
  assert.deepEqual(await refresh, { ok: false, problem: 'expiredKey' });
  assert.deepEqual(await a.book.accounts(), [ibkrAccount]);
  assert.deepEqual(await a.connections.status('ibkr'), { connected: true, problem: 'expiredKey' });
  const again = a.connections.refresh('ibkr');
  await a.answer(ok());
  await again;
  assert.deepEqual(await a.connections.status('ibkr'), { connected: true, problem: null });
});

test('two refreshes at once become one', async () => {
  const a = await connected();
  const first = a.connections.refresh('ibkr');
  const second = a.connections.refresh('ibkr');
  await a.answer(ok());
  assert.deepEqual(await Promise.all([first, second]), [{ ok: true }, { ok: true }]);
  assert.equal(a.used.length, 2); // the connect and one refresh
  assert.equal(a.pending.length, 0);
});

test('an older answer never replaces a newer one', async () => {
  const a = await connected();
  const refresh = a.connections.refresh('ibkr');
  await a.answer(ok({ ...ibkrAccount, asOf: '2026-01-01', holdings: [] }));
  assert.deepEqual(await refresh, { ok: true });
  assert.deepEqual(await a.book.accounts(), [ibkrAccount]);
});

test('a refresh still running when new keys connect, or the account is disconnected, saves nothing', async () => {
  const a = await connected();
  const old = a.connections.refresh('ibkr');
  while (!a.pending.length) await new Promise((r) => setImmediate(r));
  const fresh = a.connections.connect({ ...keys, token: 'NEW' });
  while (a.pending.length < 2) await new Promise((r) => setImmediate(r));
  const [answerOld, answerNew] = a.pending.splice(0);
  answerNew(ok({ ...ibkrAccount, cash: [] }));
  await fresh;
  answerOld(ok({ ...ibkrAccount, asOf: '2027-01-01', holdings: [] }));
  await old;
  assert.deepEqual(await a.book.accounts(), [{ ...ibkrAccount, cash: [] }]);

  const running = a.connections.refresh('ibkr');
  while (!a.pending.length) await new Promise((r) => setImmediate(r));
  await a.connections.disconnect('ibkr', true);
  await a.answer(ok());
  await running;
  assert.deepEqual(await a.book.accounts(), []);
  assert.equal(a.kept.size, 0);
});

test('disconnect deletes the key; kept holdings become typed in', async () => {
  const a = await connected();
  await a.connections.disconnect('ibkr', false);
  assert.equal(a.kept.size, 0);
  assert.deepEqual(await a.book.accounts(), [{ ...ibkrAccount, source: 'typed' }]);
  assert.deepEqual(await a.connections.status('ibkr'), { connected: false, problem: null });
});

test('a key left from a deleted app is cleared, never used', async () => {
  const a = app();
  a.kept.set('brokers.ibkr', JSON.stringify(keys));
  assert.deepEqual(await a.connections.status('ibkr'), { connected: false, problem: null });
  assert.equal(a.kept.size, 0);

  a.kept.set('brokers.etoro', JSON.stringify({ broker: 'etoro', userKey: 'u', publicKey: null }));
  assert.deepEqual(await a.connections.refresh('etoro'), { ok: false, problem: 'badKey' });
  assert.equal(a.kept.size, 0);
  assert.equal(a.used.length, 0);
});

test('holdings without a key are not connected, and a damaged saved key asks for a new one', async () => {
  const a = app();
  await a.book.save(etoroAccount);
  assert.deepEqual(await a.connections.status('etoro'), { connected: false, problem: null });
  a.kept.set('brokers.etoro', '{');
  assert.deepEqual(await a.connections.refresh('etoro'), { ok: false, problem: 'badKey' });
});

test('if the holdings can’t be saved the new keys aren’t kept', async () => {
  const a = app();
  const done = a.connections.connect(keys);
  await a.answer(ok({ ...ibkrAccount, holdings: [ibkrAccount.holdings[0], ibkrAccount.holdings[0]] }));
  await assert.rejects(done, (error: Error) => !error.message.includes('TOKEN'));
  assert.equal(a.kept.size, 0);
});

test('a client that breaks gives a plain problem', async () => {
  const a = await connected();
  const broken = createConnectionsWith({
    book: a.book,
    secrets: { get: async () => JSON.stringify(keys), set: async () => {}, remove: async () => {} },
    states: a.states,
    now: () => start,
    client: () => ({ broker: 'ibkr', test: async () => ({ ok: true }), fetch: async () => Promise.reject(new Error('url?t=TOKEN-secret')) }),
  });
  assert.deepEqual(await broken.refresh('ibkr'), { ok: false, problem: 'incomplete' });
});

test('an unfinished trade history is kept in view and read again in full', async () => {
  const a = app();
  const keys = { broker: 'etoro' as const, userKey: 'u', publicKey: null };
  const answer = ok(etoroAccount);
  const done = a.connections.connect(keys);
  await a.answer({ ...answer, tradesIncomplete: true } as Fetched);
  assert.deepEqual(await done, { ok: true, tradesIncomplete: true });
  assert.deepEqual(await a.connections.status('etoro'), { connected: true, problem: null, tradesIncomplete: true });
  // A failed update doesn't make the trades any more complete
  const failed = a.connections.refresh('etoro');
  await a.answer(no('offline'));
  await failed;
  assert.deepEqual(await a.connections.status('etoro'), { connected: true, problem: 'offline', tradesIncomplete: true });

  const complete = a.connections.refresh('etoro');
  await a.answer(answer);
  assert.deepEqual(await complete, { ok: true });
  assert.deepEqual(await a.connections.status('etoro'), { connected: true, problem: null });
  // From the start each time until it is whole
  assert.deepEqual(a.asked, [null, null, null]);
});

const fresh: BookAccount = { ...ibkrAccount, asOf: '2027-01-02', cash: [{ currency: 'USD', amount: 999 }] };
const restored: BookAccount = { ...ibkrAccount, cash: [{ currency: 'EUR', amount: 1 }] };
const only = (account: BookAccount) => ({ accounts: [account], trades: [], dividends: [], totals: [] });
type App = Awaited<ReturnType<typeof connected>>;

/** What the owner can do while an update is on its way, and what must be left after it. */
const meanwhile: [string, (a: App) => Promise<unknown>, BookAccount[]][] = [
  ['restoring a copy', (a) => a.book.replace(only(restored)), [restored]],
  ['restoring a copy of the same account', (a) => a.book.replace(only(ibkrAccount)), [ibkrAccount]],
  ['removing the account', (a) => a.book.remove('ibkr'), []],
  ['typing the account', (a) => a.book.save({ ...restored, source: 'typed' }), [{ ...restored, source: 'typed' }]],
  ['disconnecting and keeping', (a) => a.connections.disconnect('ibkr', false), [{ ...ibkrAccount, source: 'typed' }]],
  ['disconnecting and removing', (a) => a.connections.disconnect('ibkr', true), []],
];
const onItsWay = async (a: App, count = 1) => {
  while (a.pending.length < count) await new Promise((r) => setImmediate(r));
};

for (const [what, act, left] of meanwhile) {
  test(`an update running while ${what} saves nothing over it`, async () => {
    const a = await connected();
    const running = a.connections.refresh('ibkr');
    await onItsWay(a);
    await act(a);
    await a.answer(ok(fresh));
    await running;
    assert.deepEqual(await a.book.accounts(), left);
  });

  test(`${what} just as the update's answer is saved wins too`, async () => {
    const a = await connected();
    const running = a.connections.refresh('ibkr');
    await onItsWay(a);
    a.pending.shift()!(ok(fresh));
    await Promise.all([act(a), running]);
    assert.deepEqual(await a.book.accounts(), left);
  });
}

test('an update started after a restore brings the newer figures', async () => {
  const a = await connected();
  await a.book.replace(only(restored));
  const running = a.connections.refresh('ibkr');
  await a.answer(ok(fresh));
  await running;
  assert.deepEqual(await a.book.accounts(), [fresh]);
});

for (const [what, act, left] of meanwhile) {
  test(`connecting again while ${what} keeps the newer state and the old keys' fate`, async () => {
    const a = await connected();
    const connecting = a.connections.connect({ ...keys, token: 'NEW' });
    const outcome = connecting.then(() => 'saved', () => 'refused');
    await onItsWay(a);
    await act(a);
    await a.answer(ok(fresh));
    assert.equal(await outcome, 'refused');
    assert.deepEqual(await a.book.accounts(), left);
    assert.ok(!(a.kept.get('brokers.ibkr') ?? '').includes('NEW'));
  });
}

test('the connection asked for last wins, whichever answers first', async () => {
  for (const firstAnswersLast of [true, false]) {
    const a = app();
    const first = a.connections.connect({ ...keys, token: 'FIRST' }).then(() => 'saved', () => 'refused');
    await onItsWay(a);
    const second = a.connections.connect({ ...keys, token: 'SECOND' });
    await onItsWay(a, 2);
    const [one, two] = a.pending.splice(0);
    if (firstAnswersLast) {
      two(ok(fresh));
      await second;
      one(ok(restored));
    } else {
      one(ok(restored));
      await first;
      two(ok(fresh));
    }
    await Promise.all([first, second]);
    assert.deepEqual(await a.book.accounts(), [fresh]);
    assert.ok(a.kept.get('brokers.ibkr')!.includes('SECOND'));
  }
});

test('how often it refreshes by itself', () => {
  const now = 1_000_000_000_000;
  const minutes = (m: number) => now - m * 60_000;
  assert.equal(isDue('etoro', null, now), true);
  assert.equal(isDue('etoro', { triedAt: minutes(59), problem: null }, now), false);
  assert.equal(isDue('etoro', { triedAt: minutes(60), problem: null }, now), true);
  assert.equal(isDue('ibkr', { triedAt: minutes(23 * 60), problem: null }, now), false);
  assert.equal(isDue('ibkr', { triedAt: minutes(24 * 60), problem: null }, now), true);
  // Being offline didn't reach the broker
  assert.equal(isDue('ibkr', { triedAt: minutes(5), problem: 'offline' }, now), true);
  // A key that was refused stays refused until the owner changes it
  for (const problem of ['badKey', 'expiredKey', 'notAllowed'] as const) {
    assert.equal(isDue('etoro', { triedAt: minutes(999_999), problem }, now), false);
  }
  // The clock was set back
  assert.equal(isDue('etoro', { triedAt: now + 10 * 60_000, problem: null }, now), true);
});
