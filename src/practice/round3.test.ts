/** The third round of testing: what Yahoo answers, stocks worth almost nothing, and copies with impossible figures. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { closeStoppedText, settleText, stoppedStocks } from '../components/practice/present.ts';
import { createPrices } from '../prices/yahoo.ts';
import { desk, put, share } from './fixtures.ts';

type Desk = ReturnType<typeof desk>;

const seconds = (day: string) => Date.parse(`${day}T14:30:00Z`) / 1000;
const body = (days: string[]) => ({
  chart: {
    result: [
      {
        meta: { symbol: 'AAPL', currency: 'USD', instrumentType: 'EQUITY', exchangeTimezoneName: 'America/New_York', regularMarketPrice: 90, regularMarketTime: seconds(days.at(-1) ?? '2026-03-03') },
        timestamp: days.map(seconds),
        indicators: { quote: [{ close: days.map((_, i) => 100 + i) }] },
      },
    ],
  },
});
const answering = (status: number, json: () => Promise<unknown>, at = '2026-05-01T15:00:00Z') => {
  const urls: string[] = [];
  const prices = createPrices({ fetch: async (url) => (urls.push(url), { status, json, text: async () => '' }), now: () => Date.parse(at) });
  return { prices, urls };
};
const reply = (code: string, description: string) => async () => ({ chart: { result: null, error: { code, description } } });

test('a halt long before expiry still leaves the by-hand close after trading resumes', async () => {
  const days = ['2025-03-19', '2026-03-03', '2026-04-06', '2026-04-07'];
  const urls: string[] = [];
  const prices = createPrices({
    fetch: async (url) => {
      urls.push(url);
      const query = new URL(url).searchParams;
      const from = Number(query.get('period1'));
      return { status: 200, json: async () => body(days.filter((d) => seconds(d) >= from && seconds(d) < Number(query.get('period2')))) };
    },
    now: () => Date.parse('2026-05-01T15:00:00Z'),
  });
  const answer = await prices.closeOn('AAPL', '2026-03-20');
  // The old close is offered by hand, and is never taken for the expiry's own
  assert.equal(answer.ok, false);
  assert.deepEqual('byHand' in answer && answer.byHand, { date: '2026-03-03', close: 101 });
  assert.ok(Number(new URL(urls[0]).searchParams.get('period1')) <= seconds('2025-03-21'));
});

test('no prices in the range is an answer, and only that 400 is', async () => {
  const none = reply('Bad Request', "Data doesn't exist for startDate = 1, endDate = 2");
  assert.deepEqual(await answering(400, none).prices.closeOn('AAPL', '2026-03-20'), { ok: false, problem: 'notYet' });
  assert.equal(((await answering(400, none).prices.leiFor('USD', 2025)) as { problem: string }).problem, 'notFound');
  for (const read of [answering(400, none).prices.quote('AAPL'), answering(400, none).prices.facts('AAPL')]) {
    assert.equal(((await read) as { problem: string }).problem, 'unreadable');
  }
  const other = answering(400, reply('Bad Request', 'Invalid input'));
  assert.equal(((await other.prices.closeOn('AAPL', '2026-03-20')) as { problem: string }).problem, 'unreadable');
});

test('only Yahoo’s own "Not Found" says a stock is unknown', async () => {
  const problemOf = async (json: () => Promise<unknown>) => ((await answering(404, json).prices.facts('AAPL')) as { problem: string }).problem;
  assert.equal(await problemOf(reply('Not Found', 'No data found, symbol may be delisted')), 'notFound');
  assert.equal(await problemOf(async () => JSON.parse('<html>Not here</html>')), 'busy');
  assert.equal(await problemOf(async () => ({})), 'busy');
});

const look = async (d: Desk, at: string) => {
  d.at(at);
  await d.practice.catchUp();
  return d.practice.view();
};
const restores = async (d: Desk) => assert.ok(d.practice.part.check(await d.state()), 'what the engine made passes the copy check');

test('a share that collapsed can still be closed by hand', async () => {
  const d = desk();
  d.world.stock('AAPL', 250);
  await d.filled(share('AAPL'), 'buy', 10);
  d.world.stock('AAPL', 0.01, { at: '2026-03-03T15:00:00Z' });
  const [held] = (await look(d, '2026-04-06T15:00:00Z')).positions;
  assert.deepEqual(await d.practice.closeStopped('AAPL', held.stopped!), { ok: true });
  assert.equal((await d.state()).fills.at(-1)!.price, 0.01);
  await restores(d);
});

test('and after a one for ten reverse split', async () => {
  const d = desk();
  d.world.stock('AAPL', 250);
  await d.filled(share('AAPL'), 'buy', 10);
  d.world.stock('AAPL', 0.01, { at: '2026-03-09T15:00:00Z', splits: [{ date: '2026-03-09', ratio: 0.1 }] });
  assert.equal((await look(d, '2026-03-09T16:00:00Z')).positions[0].frozen, true);
  const [held] = (await look(d, '2026-04-20T15:00:00Z')).positions;
  assert.deepEqual(await d.practice.closeStopped('AAPL', held.stopped!), { ok: true });
  await restores(d);
});

test('a share worth less than a hundredth of a cent blocks nothing, and can be closed', async () => {
  const d = desk();
  d.world.stock('MSFT', 100);
  await d.filled(share('AAPL'), 'buy', 10);
  d.world.stock('AAPL', 0.00003);
  const view = await look(d, '2026-03-03T15:00:00Z');
  await d.filled(share('MSFT'), 'buy', 1);
  await restores(d);
  assert.equal((await d.state()).stocks.find((s) => s.symbol === 'AAPL')!.last!.price, 200);
  assert.notEqual(view.total, null);
  const [stock] = stoppedStocks(view);
  assert.deepEqual(stock.last, { date: '2026-03-03', price: 0, worthless: true });
  assert.match(closeStoppedText(stock, '3 Mar 2026'), /less than \$0\.0001 a share/);
  await d.refused('noPrices', share('AAPL'), 'sell', 10);
  assert.deepEqual(await d.practice.closeStopped('AAPL', stock.last), { ok: true });
  assert.equal((await d.state()).fills.at(-1)!.price, 0);
  await restores(d);
  await d.balanced();
});

test('a split that leaves the remembered price at nothing doesn’t stop saving', async () => {
  const d = desk();
  d.world.stock('AAPL', 0.0001);
  await d.limitsOff();
  await d.filled(share('AAPL'), 'buy', 10);
  d.world.stock('AAPL', 0.00002, { splits: [{ date: '2026-03-03', ratio: 4 }] });
  await look(d, '2026-03-03T15:00:00Z');
  await restores(d);
  assert.equal((await d.state()).positions[0].qty, 40);
});

test('a copy can’t reuse a number or hold a date the engine couldn’t have written', async () => {
  const d = desk();
  await d.filled(share('AAPL'), 'buy', 10);
  assert.equal((await d.place(share('AAPL'), 'buy', 1, { limit: 100 })).status, 'waiting');
  d.world.stock('AAPL', 100, { splits: [{ date: '2026-03-09', ratio: 2 }] });
  await look(d, '2026-03-09T15:00:00Z');
  const good = await d.state();
  await restores(d);
  const refused = (damage: (s: typeof good) => void) => {
    const s = structuredClone(good);
    damage(s);
    assert.equal(d.practice.part.check(s), false, String(damage));
  };
  // The last number went to the notice about the split
  assert.equal(good.notices.at(-1)!.id, `n${good.nextSeq - 1}`);
  refused((s) => void s.nextSeq--);
  refused((s) => void (s.notices[0].id = 'x'));
  refused((s) => void (s.stocks[0].splitsThrough = '2026-12-31'));
  refused((s) => void ((s.stocks[0].splitsThrough = '2026-12-31'), (s.stocks[0].checkedOn = '2026-12-31')));
  refused((s) => void (s.fills[0].effectiveOn = '2026-12-31'));
  refused((s) => void (s.stocks[0].frozen = { date: '2026-12-31', ratio: 2 }));
});

test('a phone clock moved back leaves an account that still saves and restores', async () => {
  const d = desk();
  await d.filled(share('AAPL'), 'buy', 10);
  d.world.stock('AAPL', 100, { splits: [{ date: '2026-03-09', ratio: 2 }] });
  await look(d, '2026-03-09T15:00:00Z');
  await look(d, '2026-03-04T15:00:00Z');
  await restores(d);
  // And one frozen for going unchecked too long
  await look(d, '2027-04-01T15:00:00Z');
  await restores(d);
});

test('the confirmations show the price that is booked', () => {
  const positions = [{ name: 'AAPL', instrument: share('AAPL'), qty: 200, stopped: { date: '2026-03-04', price: 0.0142 } }] as never;
  assert.match(closeStoppedText({ symbol: 'AAPL', last: { date: '2026-03-04', price: 0.0142 }, positions }, '4 Mar'), /\$0\.0142 a share/);
  const byHand = { date: '2026-03-04', close: 0.0142, assigned: false, price: 0.0042 };
  const text = settleText({ name: 'AAPL put', qty: -1, instrument: put(0.0184), byHand }, '4 Mar');
  assert.match(text, /\$0\.0142/);
  assert.match(text, /\$0\.42, \$0\.0042 a share/);
});

test('a worthless stock with a put whose strike rounds up can be closed, and settles', async () => {
  const start = async () => {
    const d = desk();
    await d.limitsOff();
    await d.filled(share('AAPL'), 'buy', 10);
    await d.filled(put(200, '2026-06-19'), 'buy', 1);
    d.world.stock('AAPL', 66, { splits: [{ date: '2026-03-09', ratio: 3 }] });
    await look(d, '2026-03-09T15:00:00Z');
    d.world.stock('AAPL', 0.00003);
    return d;
  };
  const d = await start();
  const [stock] = stoppedStocks(await look(d, '2026-03-10T15:00:00Z'));
  assert.deepEqual(await d.practice.closeStopped('AAPL', stock.last), { ok: true });
  await restores(d);
  const later = await start();
  later.world.close('AAPL', '2026-06-19', 0.00003);
  await look(later, '2026-06-22T15:00:00Z');
  assert.ok((await later.state()).positions.every((p) => p.instrument.kind === 'share'));
  await restores(later);
});

test('a stock answered with a price of 0 has a way out at the last price seen', async () => {
  const d = desk();
  await d.filled(share('AAPL'), 'buy', 10);
  d.world.stock('AAPL', 0);
  assert.equal((await look(d, '2026-03-20T15:00:00Z')).positions[0].stopped, null);
  const [held] = (await look(d, '2026-04-06T15:00:00Z')).positions;
  assert.equal(held.stopped!.price, 200);
  assert.deepEqual(await d.practice.closeStopped('AAPL', held.stopped!), { ok: true });
  await restores(d);
});

test('closing by hand says what a sold put costs', () => {
  const last = { date: '2026-03-04', price: 0, worthless: true as const };
  const positions = [{ name: 'DUST put', instrument: put(25), qty: -1, stopped: last }, { name: 'DUST call', instrument: { ...put(25), right: 'call' }, qty: -1, stopped: last }] as never;
  const text = closeStoppedText({ symbol: 'DUST', last, positions }, '4 Mar');
  assert.match(text, /DUST put: you pay \$2,500\.00, \$25\.00 a share\./);
  assert.match(text, /DUST call for nothing\./);
});

test('a price kept while the phone’s clock was ahead isn’t used once it is right again', async () => {
  let now = Date.parse('2026-04-12T15:00:00Z');
  let asked = 0;
  const prices = createPrices({ fetch: async () => (asked++, { status: 200, json: async () => body(['2026-03-03']) }), now: () => now });
  await prices.quote('AAPL');
  await prices.quote('AAPL');
  assert.equal(asked, 1);
  now = Date.parse('2026-03-03T15:00:00Z');
  await prices.quote('AAPL');
  assert.equal(asked, 2);
});

test('a daily close of 0 is no close: the last real one is offered by hand', async () => {
  const closes: Record<string, number> = { '2026-03-18': 101, '2026-03-19': 100, '2026-03-20': 0, '2026-03-23': 99, '2026-03-24': 98 };
  const answer = (skip: string, zero: string) => {
    const days = Object.keys(closes).filter((d) => d !== skip);
    const json = body(days);
    json.chart.result[0].indicators.quote[0].close = days.map((d) => (d === zero ? 0 : closes[d] || 97));
    return answering(200, async () => json).prices.closeOn('AAPL', '2026-03-20');
  };
  const byHand = async (a: ReturnType<typeof answer>) => { const r = await a; return 'byHand' in r ? r.byHand : r; };
  assert.deepEqual(await byHand(answer('', '2026-03-20')), { date: '2026-03-19', close: 100 });
  assert.deepEqual(await byHand(answer('2026-03-20', '2026-03-19')), { date: '2026-03-18', close: 101 });
});
