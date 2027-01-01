import assert from 'node:assert/strict';
import test from 'node:test';
import { breakdownIsKnown } from './exposure-breakdown.ts';

test('the exposure breakdown shows percentages only when every holding and category is accounted for', () => {
  const known = [{ label: 'Technology', value: 20, share: 1 }];
  assert.equal(breakdownIsKnown(20, 0, known), true);
  assert.equal(breakdownIsKnown(20, 1, known), false);
  assert.equal(breakdownIsKnown(20, 0, [{ ...known[0], label: 'Unknown' }]), false);
  assert.equal(breakdownIsKnown(null, 0, known), false);
  assert.equal(breakdownIsKnown(0, 0, []), false);
});
