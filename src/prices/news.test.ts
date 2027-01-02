import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { maxNewsSize, readNews } from './news.ts';
import { createPrices } from './yahoo.ts';

const fixture = readFileSync(new URL('./fixtures/news.json', import.meta.url), 'utf8');
const now = Date.parse('2027-01-01T01:00:00Z');

test('Yahoo search news sends only the listing code and keeps successful stocks', async () => {
  const prices = createPrices({ now: () => now, fetch: async (url, init) => {
    assert.equal(init.credentials, 'omit');
    assert.equal(init.headers['User-Agent'], 'Mozilla/5.0');
    const query = new URL(url).searchParams;
    assert.deepEqual([...query.keys()], ['q', 'quotesCount', 'newsCount']);
    return { status: query.get('q') === 'AAPL' ? 200 : 429, text: async () => fixture, json: async () => null };
  } });
  const result = await prices.news(['AAPL', 'MSFT', 'invalid code']);
  assert.ok(result.ok);
  assert.equal(result.value.stories.length, 2);
  assert.equal(result.value.stories[0].code, 'AAPL');
  assert.deepEqual(result.value.failed, ['MSFT', 'invalid code']);
});

test('a stock with only videos, or nothing, has no stories rather than an unreadable answer', () => {
  const video = { ...JSON.parse(fixture).news[0], type: 'VIDEO' };
  assert.deepEqual(readNews({ news: [video] }, 'AAPL', now), { ok: true, value: [] });
  assert.deepEqual(readNews({ news: [] }, 'TLV.RO', now), { ok: true, value: [] });
  assert.deepEqual(readNews({ news: [null] }, 'AAPL', now), { ok: false, problem: 'unreadable' });
  assert.deepEqual(readNews({}, 'AAPL', now), { ok: false, problem: 'unreadable' });
});

test('when every stock fails, the answer is the failure', async () => {
  const prices = createPrices({ now: () => now, fetch: async () => { throw new Error('no network'); } });
  assert.deepEqual(await prices.news(['AAPL', 'MSFT']), { ok: false, problem: 'offline' });
});

test('bad dates, unsafe links and missing fields are skipped, and entities are decoded', () => {
  const row = JSON.parse(fixture).news[0];
  const result = readNews({ news: [
    { ...row, title: 'A &amp; B &#x1f600;' },
    { ...row, link: 'http://example.com' },
    { ...row, link: 'https://example.com@evil.com/' },
    { ...row, publisher: null },
    { ...row, providerPublishTime: Number.MAX_SAFE_INTEGER },
  ] }, 'AAPL', now);
  assert.ok(result.ok);
  assert.deepEqual(result.value.map((story) => story.title), ['A & B 😀']);
});

test('oversized responses are refused before JSON parsing', async () => {
  const prices = createPrices({ now: () => now, fetch: async () => ({
    status: 200, text: async () => fixture.padEnd(maxNewsSize + 1), json: async () => null,
  }) });
  assert.deepEqual(await prices.news(['AAPL']), { ok: false, problem: 'unreadable' });
});

test('a story only about other stocks isn’t this stock’s news', () => {
  const [story] = JSON.parse(fixture).news.filter((row: { type: string }) => row.type === 'STORY');
  const read = (relatedTickers: unknown) => readNews({ news: [{ ...story, relatedTickers }] }, 'AAPL', now);
  const count = (relatedTickers: unknown) => { const r = read(relatedTickers); return r.ok ? r.value.length : r.problem; };
  assert.deepEqual([['MSFT', 'AAPL'], ['aapl'], undefined, []].map(count), [1, 1, 1, 1]);
  assert.equal(count(['OTHER']), 0);
});

test('an answer that can’t be read isn’t kept, so trying again asks again', async () => {
  let asked = 0;
  const prices = createPrices({ now: () => now, fetch: async () => {
    asked += 1;
    return { status: 200, text: async () => (asked === 1 ? '{"news":"?"}' : fixture), json: async () => ({}) };
  } });
  assert.equal((await prices.news(['AAPL'])).ok, false);
  assert.equal((await prices.news(['AAPL'])).ok, true);
  asked = 0;
  await prices.quote('AAPL');
  await prices.quote('AAPL');
  assert.equal(asked, 2);
});
