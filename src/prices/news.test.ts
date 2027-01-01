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
  assert.equal(result.value.length, 2);
  assert.equal(result.value[0].code, 'AAPL');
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
