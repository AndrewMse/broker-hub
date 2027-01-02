import assert from 'node:assert/strict';
import test from 'node:test';
import { round2, wholeLei } from './round.ts';

test('halves round away from zero, though the computer keeps them a hair short', () => {
  for (const [x, want] of [[1.005, 1.01], [-1.005, -1.01], [8.575, 8.58], [1.255, 1.26], [0.25125 * 4, 1.01], [24299.995, 24300], [1.00499, 1], [-0.001, 0], [1e9 + 0.005, 1e9 + 0.01]]) assert.equal(round2(x), want, String(x));
  for (const [x, want] of [[0.16 * 3.125, 1], [2.5, 3], [-2.5, -3], [2.4999, 2]]) assert.equal(wholeLei(x), want, String(x));
  assert.ok(Object.is(round2(-0.001), 0));
});

test('every half cent up to a thousand', () => {
  for (let n = 0; n < 100_000; n++) assert.equal(round2(Number(`${Math.floor(n / 100)}.${String(n % 100).padStart(2, '0')}5`)), (n + 1) / 100);
});
