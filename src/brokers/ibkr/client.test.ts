import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Fetch } from '../http.ts';
import { createIbkr } from './client.ts';
import { failed, sent, statement } from './fixtures.ts';

const keys = { broker: 'ibkr' as const, queryNumber: '123456', token: '999888777666555' };

function fake(...answers: (string | Error | number)[]) {
  const calls: { url: string; method: string; agent: string }[] = [];
  const waits: number[] = [];
  let at = 0;
  const fetch: Fetch = async (url, init) => {
    calls.push({ url, method: init.method, agent: init.headers['User-Agent'] });
    const answer = answers[Math.min(at++, answers.length - 1)];
    if (answer instanceof Error) throw answer;
    return typeof answer === 'number' ? { status: answer, text: async () => '' } : { status: 200, text: async () => answer };
  };
  let time = 0;
  const ibkr = createIbkr({
    fetch,
    sleep: async (ms) => {
      waits.push(ms);
      time += ms;
    },
    time: () => time,
  });
  return { calls, waits, connection: ibkr(keys) };
}

test('two requests, read only, and the address in the answer is not followed', async () => {
  const { calls, connection, waits } = fake(sent(), statement());
  const got = await connection.fetch(null);
  assert.ok(got.ok);
  assert.equal(got.account.holdings.length, 5);
  assert.deepEqual(calls.map((c) => c.method), ['GET', 'GET']);
  const base = 'https://ndcdyn.interactivebrokers.com/AccountManagement/FlexWebService/';
  assert.equal(calls[0].url, `${base}SendRequest?t=${keys.token}&q=123456&v=3`);
  assert.equal(calls[1].url, `${base}GetStatement?t=${keys.token}&q=900000001&v=3`);
  assert.ok(calls.every((c) => c.agent));
  assert.ok(waits.reduce((s, w) => s + w, 0) >= 1000);
});

test('a report that isn’t ready is asked for again, slowly, and then given up', async () => {
  const ready = fake(sent(), failed(1019), failed(1019), statement());
  assert.ok((await ready.connection.fetch(null)).ok);
  assert.equal(ready.calls.length, 4);
  assert.ok(ready.waits.some((w) => w >= 5000));

  const never = fake(sent(), failed(1019));
  assert.deepEqual(await never.connection.fetch(null), { ok: false, problem: 'notReady' });
  assert.ok(never.calls.length >= 4 && never.calls.length <= 8, String(never.calls.length));
});

test('every error code is a plain problem', async () => {
  const expected: Record<number, string> = {
    1001: 'notReady', 1003: 'notReady', 1004: 'notReady', 1005: 'notReady', 1006: 'notReady', 1007: 'notReady', 1008: 'notReady',
    1009: 'notReady', 1010: 'incomplete', 1011: 'notAllowed', 1012: 'expiredKey', 1013: 'notAllowed', 1014: 'badKey',
    1015: 'badKey', 1016: 'notAllowed', 1017: 'notReady', 1018: 'busy', 1019: 'notReady', 1020: 'badKey', 1021: 'notReady', 1002: 'incomplete',
  };
  for (const [code, problem] of Object.entries(expected)) {
    for (const answers of [[failed(Number(code))], [sent(), failed(Number(code))]]) {
      assert.deepEqual(await fake(...answers).connection.fetch(null), { ok: false, problem }, code);
      assert.deepEqual(await fake(...answers).connection.test(), { ok: false, problem }, code);
    }
  }
});

test('an unusable reference code starts again from the first step, once', async () => {
  const { calls, connection } = fake(sent('1'), failed(1017), sent('2'), statement());
  assert.ok((await connection.fetch(null)).ok);
  assert.ok(calls[3].url.includes('q=2&'));
});

test('network and server trouble, half answers and damaged answers save nothing', async () => {
  const leak = new Error(`Network request failed: ?t=${keys.token}`);
  assert.deepEqual(await fake(leak).connection.fetch(null), { ok: false, problem: 'offline' });
  assert.deepEqual(await fake(sent(), leak).connection.fetch(null), { ok: false, problem: 'offline' });
  assert.deepEqual(await fake(500).connection.fetch(null), { ok: false, problem: 'busy' });
  assert.deepEqual(await fake(429).connection.fetch(null), { ok: false, problem: 'busy' });
  assert.deepEqual(await fake(403).connection.fetch(null), { ok: false, problem: 'incomplete' });
  const whole = statement();
  for (const cut of [0, 40, whole.length / 2, whole.length - 5]) {
    assert.deepEqual(await fake(sent(), whole.slice(0, cut)).connection.fetch(null), { ok: false, problem: 'incomplete' });
  }
  assert.deepEqual(await fake('<FlexStatementResponse><Status>Success</Status></FlexStatementResponse>').connection.fetch(null), {
    ok: false,
    problem: 'incomplete',
  });
  assert.deepEqual(await fake(sent('x&amp;t=1')).connection.fetch(null), { ok: false, problem: 'incomplete' });
});

test('keys that can’t be keys are refused without a request', async () => {
  for (const bad of [{ token: 'a b' }, { token: '' }, { queryNumber: 'x&p=1' }, { queryNumber: '' }]) {
    const calls: string[] = [];
    const ibkr = createIbkr({ fetch: async (url) => (calls.push(url), { status: 200, text: async () => '' }), sleep: async () => {}, time: () => 0 });
    assert.deepEqual(await ibkr({ ...keys, ...bad }).fetch(null), { ok: false, problem: 'badKey' });
    assert.deepEqual(calls, []);
  }
});
