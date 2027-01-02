import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createEtoro } from './client.ts';
import { fakeEtoro, history, instruments, portfolio, type Answers } from './fixtures.ts';

const keys = { broker: 'etoro' as const, userKey: 'USERKEY-secret-value', publicKey: 'PUBLICKEY-secret-value' };
const now = () => new Date('2026-12-31T12:00:00Z');
const near = (a: number | null | undefined, b: number) => assert.ok(a != null && Math.abs(a - b) < 1e-6, `${a} != ${b}`);

const connect = (over: Answers = {}, more: Partial<typeof keys> | { publicKey: null } = {}) => {
  const fake = fakeEtoro(over);
  return { ...fake, connection: createEtoro({ fetch: fake.fetch, now })({ ...keys, ...more }) };
};

async function read(over: Answers = {}) {
  const got = await connect(over).connection.fetch(null);
  assert.ok(got.ok, JSON.stringify(got));
  return { ...got, by: Object.fromEntries(got.account.holdings.map((h) => [h.id, h])) };
}

test('holdings are gathered per stock, direction and kind, copies included', async () => {
  const { by, account } = await read();
  assert.deepEqual(Object.keys(by).sort(), ['etoro:101', 'etoro:101:cfd:short', 'etoro:102', 'etoro:103']);
  const real = by['etoro:101'];
  assert.equal(real.form, 'share');
  assert.equal(real.qty, 4); // 2 + 1 of one's own, 1 in the copy
  assert.equal(real.lots.length, 3);
  assert.deepEqual(real.lots[1], { boughtOn: '2025-05-05', boughtAt: '2025-05-05T10:00:00Z', qty: 1, price: 90 });
  assert.equal(real.code, 'ACME');
  assert.equal(real.currency, 'USD');
  assert.equal(real.moneyIn, null);
  assert.deepEqual(real.stated, { price: 110, on: '2026-12-31T12:00:00.000Z' });

  const short = by['etoro:101:cfd:short'];
  assert.equal(short.form, 'cfd');
  assert.equal(short.qty, -3);
  assert.equal(short.moneyIn, 66);
  assert.equal(short.lots[0].qty, -3);

  assert.equal(by['etoro:102'].currency, 'EUR');
  assert.equal(by['etoro:102'].code, 'MUS.DE');
  assert.equal(by['etoro:102'].stated?.price, 55);
  assert.equal(by['etoro:103'].form, 'crypto');
  assert.equal(by['etoro:103'].code, 'BTC-USD');
  // Waiting orders haven't taken the money yet; the copy has its own cash
  assert.deepEqual(account.cash, [{ currency: 'USD', amount: 325 }]);
  assert.equal(account.asOf, '2026-12-31T12:00:00.000Z');
});

test('closed trades: money is in dollars, and unknown for other currencies', async () => {
  const { trades, dividends } = await read();
  assert.deepEqual(trades[0], {
    id: '50:2026-02-02T10:00:00Z', broker: 'etoro', holding: 'etoro:101', form: 'share', at: '2026-02-02T10:00:00Z',
    qty: -2, price: 95, fee: 1, currency: 'USD', realized: 30, country: null, name: 'Acme Corp',
  });
  // Closing a sale is a buy. 12.5 put into 1 unit at 10: not a dollar price.
  assert.equal(trades[1].qty, 1);
  assert.equal(trades[1].form, 'cfd');
  assert.equal(trades[1].realized, null);
  assert.equal(trades[1].currency, 'XXX');
  // eToro's interface has no dividends or tax withheld: none are returned, which is not "no income"
  assert.deepEqual(dividends, []);
});

test('only reads, with the keys in headers, and only the account number from "me"', async () => {
  const { calls, connection } = connect();
  const got = await connection.fetch(null);
  assert.ok(calls.every((c) => c.method === 'GET' && c.url.startsWith('https://public-api.etoro.com/api/')));
  assert.ok(calls.every((c) => c.headers['x-user-key'] === keys.userKey && c.headers['x-api-key'] === keys.publicKey));
  assert.equal(new Set(calls.map((c) => c.headers['x-request-id'])).size, calls.length);
  assert.ok(calls.every((c) => /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(c.headers['x-request-id'])));
  assert.equal(calls.find((c) => c.url.includes('breakdown'))?.headers.CID, '4242');
  assert.ok(calls.find((c) => c.url.includes('history'))!.url.includes('minDate=2026-01-01'));
  for (const personal of ['Invented', '1990-01-01', '4242', 'invented_trader', 'secret']) {
    assert.ok(!JSON.stringify(got).includes(personal), personal);
  }
});

test('without a public key the header isn’t sent, and a refusal says the key is wrong', async () => {
  const empty = connect({}, { publicKey: null });
  assert.ok((await empty.connection.fetch(null)).ok);
  assert.ok(empty.calls.every((c) => !('x-api-key' in c.headers)));
  for (const status of [400, 401, 403]) {
    assert.deepEqual(await connect({ pnl: status }, { publicKey: null }).connection.fetch(null), { ok: false, problem: 'badKey' });
  }
  assert.deepEqual(await connect({ pnl: 401 }).connection.fetch(null), { ok: false, problem: 'badKey' });
  assert.deepEqual(await connect({ pnl: 403 }).connection.test(), { ok: false, problem: 'notAllowed' });
});

test('both answer shapes are read', async () => {
  const inner = portfolio().clientPortfolio;
  const { credit, ...rest } = inner;
  const flat = await read({ pnl: { ...rest, credits: credit } });
  assert.deepEqual(flat.account.cash, [{ currency: 'USD', amount: 325 }]);
  assert.equal(flat.account.holdings.length, 4);
  assert.equal((await read({ history: { items: history } })).trades.length, 2);
});

test('without the currency a holding is kept in dollars and not matched to Yahoo', async () => {
  for (const over of [{ breakdown: 403 }, { breakdown: { nothing: [] } }, { me: 403 }]) {
    const { by } = await read(over);
    const german = by['etoro:102'];
    assert.equal(german.currency, 'USD');
    assert.equal(german.code, null);
    near(german.stated?.price, 55 * 1.15);
    near(german.lots[0].price, 50 * 1.1);
    // A United States exchange settles the currency anyway
    assert.equal(by['etoro:101'].code, 'ACME');
  }
});

test('London prices in pence are turned into pounds', async () => {
  const pnl = portfolio();
  pnl.clientPortfolio.positions = [
    { ...pnl.clientPortfolio.positions[0], openRate: 400, openConversionRate: 0.0125, amount: 10, unrealizedPnL: { pnL: 1, closeRate: 440, closeConversionRate: 0.0125, exposureInAccountCurrency: 11 } },
  ];
  pnl.clientPortfolio.mirrors = [];
  const { by } = await read({ pnl, breakdown: [{ instrumentID: 101, assetCurrency: 'GBP' }] });
  assert.equal(by['etoro:101'].currency, 'GBP');
  near(by['etoro:101'].stated?.price, 4.4);
  near(by['etoro:101'].lots[0].price, 4);
});

test('no price is no price', async () => {
  const pnl = portfolio();
  delete (pnl.clientPortfolio.positions[4] as { unrealizedPnL?: unknown }).unrealizedPnL;
  const { by } = await read({ pnl });
  assert.equal(by['etoro:103'].stated, null);
});

test('an incomplete or failed answer gives nothing', async () => {
  const broken = (change: (p: ReturnType<typeof portfolio>['clientPortfolio']) => void) => {
    const p = portfolio();
    change(p.clientPortfolio);
    return { pnl: p };
  };
  const cases: Answers[] = [
    { pnl: {} },
    { pnl: '{"clientPortfolio":' },
    { pnl: '<html>' },
    broken((p) => delete (p as { credit?: number }).credit),
    broken((p) => delete (p as { positions?: unknown }).positions),
    broken((p) => delete (p as { mirrors?: unknown }).mirrors),
    broken((p) => delete (p.positions[0] as { units?: number }).units),
    broken((p) => delete (p.positions[0] as { isBuy?: boolean }).isBuy),
    broken((p) => delete (p.positions[0] as { settlementTypeID?: number }).settlementTypeID),
    broken((p) => delete (p.mirrors[0] as { positions?: unknown }).positions),
    broken((p) => delete (p.mirrors[0] as { availableAmount?: number }).availableAmount),
    broken((p) => (p.accountCurrencyId = 2)),
    { history: {} },
    { history: [{ ...history[0], units: undefined }] },
    { instruments: {} },
    { exchanges: 404 },
  ];
  for (const over of cases) assert.deepEqual(await connect(over).connection.fetch(null), { ok: false, problem: 'incomplete' }, JSON.stringify(over).slice(0, 200));
  const leak = new Error(`failed with ${keys.userKey}`);
  assert.deepEqual(await connect({ pnl: leak }).connection.fetch(null), { ok: false, problem: 'offline' });
  assert.deepEqual(await connect({ history: leak }).connection.fetch(null), { ok: false, problem: 'offline' });
  assert.deepEqual(await connect({ breakdown: leak }).connection.fetch(null), { ok: false, problem: 'offline' });
  assert.deepEqual(await connect({ history: 429 }).connection.fetch(null), { ok: false, problem: 'busy' });
  assert.deepEqual(await connect({ instruments: 503 }).connection.fetch(null), { ok: false, problem: 'busy' });
});

/** eToro with a clock that only moves when the connection waits. */
function slow(over: Answers) {
  let time = now().getTime();
  const sent: number[] = [];
  const fake = fakeEtoro(over);
  const connection = createEtoro({
    fetch: (url, init) => {
      sent.push(time);
      return fake.fetch(url, init);
    },
    now: () => new Date(time),
    sleep: async (ms) => void (time += ms),
  })(keys);
  /** The most requests in any one minute */
  const busiest = () => Math.max(...sent.map((at) => sent.filter((other) => other >= at && other < at + 60_000).length));
  return { ...fake, connection, busiest };
}

const pageNumber = (url: string) => Number(/[?&]page=(\d+)/.exec(url)![1]);
const full = (url: string) => Array.from({ length: 100 }, (_, i) => ({ ...history[0], positionId: pageNumber(url) * 1000 + i }));

test('long histories are read page by page, within the request limit', async () => {
  const { calls, connection, busiest } = slow({ history: (url: string) => (pageNumber(url) < 75 ? full(url) : []) });
  const got = await connection.fetch('2026-12-20');
  assert.ok(got.ok);
  assert.equal(got.trades.length, 7400);
  assert.equal(got.tradesIncomplete, undefined);
  assert.ok(busiest() <= 60, `${busiest()} requests in a minute`);
  const pages = calls.filter((c) => c.url.includes('history'));
  assert.ok(pages[1].url.includes('page=2'));
  // Since the last answer, with a week's overlap
  assert.ok(pages[0].url.includes('minDate=2026-12-13'));
});

test('a history too long to finish still gives holdings and cash, and says trades are missing', async () => {
  const { connection, calls } = slow({ history: full });
  const got = await connection.fetch(null);
  assert.ok(got.ok);
  assert.equal(got.tradesIncomplete, true);
  assert.equal(got.account.holdings.length, 4);
  assert.deepEqual(got.account.cash, [{ currency: 'USD', amount: 325 }]);
  assert.equal(got.trades.length, 10_000);
  assert.equal(calls.filter((c) => c.url.includes('history')).length, 100);
});

test('eToro limiting a later page is waited out once, then the history counts as unfinished', async () => {
  let refused = 0;
  const once = slow({ history: (url: string) => (pageNumber(url) === 3 && !refused++ ? 429 : pageNumber(url) < 4 ? full(url) : []) });
  const got = await once.connection.fetch(null);
  assert.ok(got.ok && got.trades.length === 300 && got.tradesIncomplete === undefined);

  const always = slow({ history: (url: string) => (pageNumber(url) === 3 ? 429 : full(url)) });
  const partly = await always.connection.fetch(null);
  assert.ok(partly.ok && partly.trades.length === 200 && partly.tradesIncomplete === true);
});

test('holdings eToro didn’t describe make the answer incomplete', async () => {
  const without = (id: number) => ({ instrumentDisplayDatas: instruments.instrumentDisplayDatas.filter((i) => i.instrumentID !== id) });
  for (const over of [
    { instruments: without(103) },
    { instruments: { instrumentDisplayDatas: [] } },
    { types: { instrumentTypes: [{ instrumentTypeID: 5, instrumentTypeDescription: 'Stocks' }] } },
  ]) {
    assert.deepEqual(await connect(over).connection.fetch(null), { ok: false, problem: 'incomplete' }, JSON.stringify(over));
  }
});

test('a key with a line break is refused without a request', async () => {
  const { calls, connection } = connect({}, { userKey: 'a\nb' });
  assert.deepEqual(await connection.fetch(null), { ok: false, problem: 'badKey' });
  assert.deepEqual(calls, []);
});
