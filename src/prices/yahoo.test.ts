import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { closeFrom, factsOf, quoteOf, readChart, readSearch, type Chart } from './parse.ts';
import { createPrices } from './yahoo.ts';

const saved = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'));
const chart = (body: unknown): Chart => {
  const c = readChart(body);
  assert.ok(c.ok);
  return c.value;
};
const at = (iso: string) => Date.parse(iso);

/** An invented chart for one week in New York. 2026-03-11 is left out, though it was an ordinary day. */
function week({ closes = {}, marketTime = '2026-03-13T16:00:01-04:00', price = 105 }: { closes?: Record<string, number | null>; marketTime?: string; price?: number } = {}) {
  const days: Record<string, number | null> = { '2026-03-09': 101, '2026-03-10': 102, '2026-03-12': 104, '2026-03-13': 105, ...closes };
  const seconds = (iso: string) => at(iso) / 1000;
  const session = marketTime.slice(0, 10);
  return {
    chart: {
      result: [
        {
          meta: {
            symbol: 'TEST',
            currency: 'USD',
            instrumentType: 'EQUITY',
            exchangeTimezoneName: 'America/New_York',
            regularMarketPrice: price,
            regularMarketTime: seconds(marketTime),
            currentTradingPeriod: { regular: { start: seconds(`${session}T09:30:00-04:00`), end: seconds(`${session}T16:00:00-04:00`) } },
          },
          timestamp: Object.keys(days).map((d) => seconds(`${d}T09:30:00-04:00`)),
          indicators: { quote: [{ close: Object.values(days) }] },
        },
      ],
    },
  };
}
const later = at('2026-03-20T12:00:00Z');
const close = (body: unknown, date: string, now = later) => closeFrom(chart(body), date, now);

test('a finished day gives its close', () => {
  assert.deepEqual(close(week(), '2026-03-10'), { ok: true, value: { date: '2026-03-10', close: 102 } });
});

/** A chart of only these days, the last price being that of the last one. */
function days(closes: Record<string, number | null>) {
  const body = week();
  const result = body.chart.result[0];
  result.meta.regularMarketTime = at(`${Object.keys(closes).at(-1)}T20:00:00Z`) / 1000;
  result.timestamp = Object.keys(closes).map((d) => at(`${d}T14:30:00Z`) / 1000);
  result.indicators.quote[0].close = Object.values(closes);
  return body;
}

test('an ordinary day without a price is not a shut market, whatever came later', () => {
  assert.deepEqual(close(days({ '2026-03-10': 102 }), '2026-03-11'), { ok: false, problem: 'notYet' });
  assert.deepEqual(close(days({ '2026-03-10': 102, '2026-03-12': 104 }), '2026-03-11'), { ok: false, problem: 'notYet' });
  // Thursday and Monday, Friday left out
  assert.deepEqual(close(days({ '2026-03-19': 120, '2026-03-23': 90 }), '2026-03-20', at('2026-03-24T12:00:00Z')), {
    ok: false,
    problem: 'notYet',
  });
});

test('two later sessions offer the last close before the day, to settle by hand', () => {
  const offer = { ok: false, problem: 'notYet', byHand: { date: '2026-03-10', close: 102 } };
  assert.deepEqual(close(week(), '2026-03-11'), offer);
  assert.deepEqual(close(days({ '2026-03-10': 102, '2026-03-11': null, '2026-03-12': 104, '2026-03-13': 105 }), '2026-03-11'), offer);
  // Nothing before the day to offer
  assert.deepEqual(close(days({ '2026-03-12': 104, '2026-03-13': 105 }), '2026-03-11'), { ok: false, problem: 'notYet' });
});

test('on a day the market is shut by rule, the session before counts at once', () => {
  // Good Friday
  const body = days({ '2026-04-01': 195, '2026-04-02': 180 });
  const found = { ok: true, value: { date: '2026-04-02', close: 180 } };
  assert.deepEqual(close(body, '2026-04-03', at('2026-04-03T21:00:00Z')), found);
  // Not a day further back, when that session's price is the one missing
  assert.deepEqual(close(days({ '2026-04-01': 195 }), '2026-04-03', at('2026-04-03T21:00:00Z')), { ok: false, problem: 'notYet' });
});

test('an empty close is never replaced by an older day', () => {
  const offer = { date: '2026-03-09', close: 101 };
  assert.deepEqual(close(week({ closes: { '2026-03-10': null } }), '2026-03-10'), { ok: false, problem: 'notYet', byHand: offer });
  assert.deepEqual(close(week({ closes: { '2026-03-10': null } }), '2026-03-11'), { ok: false, problem: 'notYet', byHand: offer });
});

test('an empty close takes the last price only from that day, at or after the end', () => {
  const body = (marketTime: string) => week({ closes: { '2026-03-13': null }, marketTime, price: 106 });
  assert.deepEqual(close(body('2026-03-13T16:00:01-04:00'), '2026-03-13'), { ok: true, value: { date: '2026-03-13', close: 106 } });
  assert.deepEqual(close(body('2026-03-13T15:59:00-04:00'), '2026-03-13'), { ok: false, problem: 'notYet' });
});

test('a session still running has no close yet, and neither has a future day', () => {
  const body = week({ marketTime: '2026-03-13T11:00:00-04:00' });
  assert.deepEqual(close(body, '2026-03-13', at('2026-03-13T15:00:00Z')), { ok: false, problem: 'notYet' });
  assert.deepEqual(close(week(), '2026-03-16', at('2026-03-13T22:00:00Z')), { ok: false, problem: 'notYet' });
});

test('the saved Apple answer: today is empty after the close, so the last price is used', () => {
  const apple = chart(saved('aapl'));
  assert.equal(apple.bars.at(-1)?.close, null);
  assert.deepEqual(closeFrom(apple, '2026-12-31', at('2026-12-31T23:00:00Z')), { ok: true, value: { date: '2026-12-31', close: 337.33 } });
  const quote = quoteOf(apple);
  assert.ok(quote.ok);
  assert.equal(quote.value.previousClose, 339.98);
  assert.equal(quote.value.listing.timezone, 'America/New_York');
  const facts = factsOf(apple, at('2026-12-31T23:00:00Z'));
  assert.ok(facts.ok);
  assert.equal(facts.value.points.length, 11);
  assert.equal(facts.value.dividendLast?.amount, 0.27);
  assert.equal(Number(facts.value.dividendYear?.toFixed(2)), 1.07);
  assert.equal(facts.value.average200d, null);
});

test('a payment a year before the latest one isn’t counted with it', () => {
  const now = at('2027-03-10T17:00:00Z');
  const yearOf = (...days: string[]) => {
    const dividends = days.map((date) => ({ date, amount: 1 }));
    const facts = factsOf({ ...chart(week()), dividends, bars: [], price: 10, priceTime: now / 1000 }, now);
    assert.ok(facts.ok);
    return facts.value.dividendYear;
  };
  assert.equal(yearOf('2026-03-11', '2026-06-10', '2026-09-09', '2026-12-09', '2027-03-10'), 4);
  assert.equal(yearOf('2026-03-16', '2027-03-10'), 1);
  assert.equal(yearOf('2026-03-11', '2027-03-08'), 1);
  assert.equal(yearOf('2026-03-20'), 1);
  assert.equal(yearOf('2026-04-10', '2027-03-10'), 1);
  assert.equal(yearOf('2026-05-20', '2027-03-10'), 2);
  // The day can move by more than a week
  assert.equal(yearOf('2026-03-20', '2027-03-08'), 1);
  assert.equal(yearOf('2026-03-15', '2026-08-15', '2027-03-04'), 2);
  // Every month, and every week: 12 or 13 and 52 payments stay one year's
  assert.equal(yearOf(...[...Array(13)].map((_, i) => new Date(Date.UTC(2026, 2 + i, 10)).toISOString().slice(0, 10))), 12);
  assert.equal(yearOf(...[...Array(53)].map((_, i) => new Date(Date.UTC(2026, 2, 11 + i * 7)).toISOString().slice(0, 10))), 52);
});

test('a one-off doesn’t replace a payment of a year before, and a leap year loses none', () => {
  const yearOf = (day: string, ...payments: [string, number][]) => {
    const now = at(`${day}T17:00:00Z`);
    const facts = factsOf({ ...chart(week()), dividends: payments.map(([date, amount]) => ({ date, amount })), bars: [], price: 10, priceTime: now / 1000 }, now);
    assert.ok(facts.ok);
    return facts.value.dividendYear;
  };
  assert.equal(yearOf('2027-03-10', ['2026-03-15', 4], ['2027-03-10', 0.5]), 4.5);
  assert.equal(yearOf('2027-03-10', ['2026-03-15', 1], ['2026-06-15', 1], ['2026-09-15', 1], ['2026-12-15', 1], ['2027-03-10', 5]), 9);
  assert.equal(yearOf('2028-05-14', ['2027-05-15', 4]), 4);
  assert.equal(yearOf('2028-05-14', ['2027-05-15', 0.7], ['2027-11-15', 0.3]), 1);
  assert.equal(yearOf('2028-05-15', ['2027-05-15', 4]), 4);
  // Cut, raised, and paid more often
  const near = (got: number | null, want: number) => assert.ok(got !== null && Math.abs(got - want) < 1e-9, `${got} should be ${want}`);
  near(yearOf('2027-03-10', ['2026-03-10', 1], ['2026-06-10', 1], ['2026-09-10', 0.4], ['2026-12-10', 0.4], ['2027-03-09', 0.4]), 2.2);
  near(yearOf('2027-03-10', ['2026-03-10', 4], ['2027-03-10', 2]), 2);
  near(yearOf('2027-03-10', ['2026-03-10', 0.5], ['2026-06-10', 0.5], ['2026-09-10', 1], ['2026-12-10', 1], ['2027-03-09', 1]), 3.5);
  const monthly = ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12', '2027-01', '2027-02'].map((m): [string, number] => [`${m}-15`, 0.1]);
  near(yearOf('2027-03-15', ['2026-03-15', 0.3], ['2026-06-15', 0.3], ...monthly, ['2027-03-10', 0.1]), 1.2);
  // Weeks earlier than last year's
  near(yearOf('2027-04-28', ['2026-05-25', 2], ['2027-04-28', 2.1]), 2.1);
  near(yearOf('2027-02-20', ['2026-03-17', 1], ['2026-09-17', 1], ['2027-02-20', 1]), 2);
  near(yearOf('2027-02-18', ['2026-03-15', 1], ['2026-06-15', 1], ['2026-09-15', 1], ['2026-12-15', 1], ['2027-02-18', 1]), 4);
  // A regular payment and a one-off on the same day
  near(yearOf('2027-03-10', ['2026-03-15', 1], ['2026-03-15', 5], ['2027-03-10', 1], ['2027-03-10', 5]), 6);
  near(yearOf('2027-03-10', ['2026-03-15', 1.5], ['2026-03-15', 1], ['2027-03-10', 1]), 2.5);
});

test('pence are turned into pounds', () => {
  const quote = quoteOf(chart(saved('vod')));
  assert.ok(quote.ok);
  assert.equal(quote.value.listing.currency, 'GBP');
  assert.equal(quote.value.price, 1.264);
  assert.equal(quote.value.previousClose, 1.265);
});

test('search, missing codes and unreadable answers', () => {
  const found = readSearch(saved('search'));
  assert.ok(found.ok);
  assert.equal(found.value[0].code, 'AAPL');
  assert.equal(found.value[0].type, 'stock');
  assert.equal(found.value[0].currency, null);
  assert.deepEqual(readChart(saved('notfound')), { ok: false, problem: 'notFound' });
  assert.deepEqual(readChart({}), { ok: false, problem: 'unreadable' });
  assert.deepEqual(readSearch('nonsense'), { ok: false, problem: 'unreadable' });
});

/* ---------- requests ---------- */

function service(answer: (url: string) => { status: number; body?: unknown } | 'offline') {
  const asked: { url: string; agent: string }[] = [];
  let time = at('2026-03-20T12:00:00Z');
  const prices = createPrices({
    now: () => time,
    fetch: async (url, init) => {
      asked.push({ url, agent: init.headers['User-Agent'] });
      const a = answer(url);
      if (a === 'offline') throw new Error('no network');
      return { status: a.status, json: async () => a.body };
    },
  });
  return { prices, asked, wait: (ms: number) => (time += ms) };
}

test('identical requests are joined and good answers kept for five minutes', async () => {
  const { prices, asked, wait } = service(() => ({ status: 200, body: week() }));
  await Promise.all([prices.quote('TEST'), prices.quote('TEST')]);
  await prices.quote('TEST');
  assert.equal(asked.length, 1);
  assert.equal(asked[0].agent, 'Mozilla/5.0');
  wait(5 * 60_000 + 1);
  await prices.quote('TEST');
  assert.equal(asked.length, 2);
});

test('problems are named and not kept', async () => {
  let status = 429;
  const { prices, asked } = service((url) => (url.includes('GONE') ? 'offline' : { status, body: week() }));
  assert.deepEqual(await prices.quote('TEST'), { ok: false, problem: 'busy' });
  status = 200;
  assert.equal((await prices.quote('TEST')).ok, true);
  assert.deepEqual(await prices.quote('GONE'), { ok: false, problem: 'offline' });
  // Anything that isn't a code never leaves the phone
  assert.deepEqual(await prices.quote('../x?y=my name'), { ok: false, problem: 'notFound' });
  assert.equal(asked.length, 3);
});

test('a whole year of lei rates is asked for by date, never "ytd"', async () => {
  const days = (dates: string[], closes: (number | null)[]) => {
    const body = week();
    body.chart.result[0].meta.exchangeTimezoneName = 'Europe/London';
    body.chart.result[0].meta.currency = '';
    body.chart.result[0].timestamp = dates.map((d) => at(`${d}T00:00:00Z`) / 1000);
    body.chart.result[0].indicators.quote[0].close = closes;
    return { status: 200, body };
  };
  const { prices, asked } = service(() => days(['2024-12-31', '2025-01-02', '2025-06-02', '2025-12-31', '2026-01-01'], [9, 4, null, 5, 9]));
  assert.deepEqual(await prices.leiFor('EUR', 2025), { ok: true, value: { average: 4.5, from: '2025-01-02', to: '2025-12-31' } });
  assert.match(asked[0].url, /EURRON%3DX\?period1=\d+&period2=\d+/);
  assert.doesNotMatch(asked[0].url, /ytd/);
  assert.deepEqual(await prices.leiFor('RON', 2025), { ok: true, value: { average: 1, from: '2025-01-01', to: '2025-12-31' } });
  assert.deepEqual(await prices.leiFor('EUR', 2027), { ok: false, problem: 'notYet' });
});

test('a rate uses the newer of the live price and the last daily close', async () => {
  const { prices } = service(() => ({ status: 200, body: week({ marketTime: '2026-03-10T16:00:00-04:00', price: 5 }) }));
  assert.deepEqual(await prices.rate('USD', 'RON'), { ok: true, value: { rate: 105, at: '2026-03-13T00:00:00.000Z' } });
  const pence = await prices.rate('GBp', 'GBP');
  assert.ok(pence.ok);
  assert.equal(pence.value.rate, 0.01);
});
