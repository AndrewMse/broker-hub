import assert from 'node:assert/strict';
import { test } from 'node:test';
import { closeness, limitRules, loosens, savedOf, show, typedOf, typedProblem, type LimitKey } from './rules.ts';

const rule = (key: LimitKey) => limitRules.find((r) => r.key === key)!;
const usage = { lossToday: 0, largestQty: 800, largestShare: null, invested: 1.5, direction: 1.2 };

test('percentages are typed as percentages and saved as fractions', () => {
  const r = rule('stockShare');
  assert.deepEqual([typedOf(r, 0.2), savedOf(r, 25), show(r, 0.2)], ['20', 0.25, '20%']);
  assert.equal(show(rule('orderAmount'), 25000), '$25,000.00');
});

test('a figure must be above 0 and not absurd', () => {
  for (const bad of [0, -1, Number.NaN, 1001]) assert.notEqual(typedProblem(rule('invested'), bad), null);
  assert.equal(typedProblem(rule('invested'), 150), null);
});

test('only raising a limit loosens it', () => {
  assert.deepEqual([loosens(1, 2), loosens(2, 1), loosens(1, 1)], [true, false, false]);
});

test('how close: unknown is never 0', () => {
  assert.deepEqual(closeness(rule('stockShare'), 0.2, usage), { text: 'Now: unknown, because a price is missing or nothing is left in the account.', word: '' });
  assert.equal(closeness(rule('positionQty'), 1000, usage).word, 'Close to your limit');
  assert.equal(closeness(rule('invested'), 1.5, usage).word, 'At your limit');
  assert.deepEqual(closeness(rule('direction'), 1, usage), { text: 'Now: 120%', word: 'Over your limit' });
  assert.equal(closeness(rule('dailyLoss'), 5000, usage).word, 'Within your limit');
});
