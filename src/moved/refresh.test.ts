import assert from 'node:assert/strict';
import { test } from 'node:test';
import { freshFor, refreshFigures, untilStale } from './refresh.ts';

test('the total’s prices are asked for together with the card’s, joining a request already on its way', async () => {
  const asked: unknown[] = [];
  await refreshFigures({ refetchQueries: async (filters, options) => void asked.push([filters.queryKey, filters.type, options?.cancelRefetch]) });
  assert.deepEqual(asked, [
    [['real', 'moves'], 'active', false],
    [['real', 'portfolio'], 'active', false],
    [['real', 'brokers'], 'active', false],
    [['real', 'exposure'], 'active', false],
  ]);
});

test('figures are old five minutes after they arrived', () => {
  assert.equal(untilStale(1000, 1000), freshFor);
  assert.equal(untilStale(1000, 1000 + freshFor + 5), 0);
});
