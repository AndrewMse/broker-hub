import assert from 'node:assert/strict';
import { test } from 'node:test';
import { missingValue, money } from './format.ts';

test('gains have a plus without help from Intl, and nothing that rounds to 0 has a sign', () => {
  const signed = (v: number) => money(v, 'USD', { sign: true });
  assert.deepEqual([12.5, -12.5, 0, 0.001, -0.001].map(signed), ['+$12.50', '-$12.50', '$0.00', '$0.00', '$0.00']);
  assert.equal(money(12.5, 'USD'), '$12.50');
});

test('an unknown value says what is missing', () => {
  assert.equal(missingValue([{ missing: 'rate' }]), 'No exchange rate');
  assert.equal(missingValue([{ missing: 'price' }]), 'No price');
  assert.equal(missingValue([{ missing: 'price' }, { missing: 'rate' }]), 'Value unknown');
});
