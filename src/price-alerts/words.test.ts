import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { StockFacts } from '../prices/types.ts';
import { decide, isAlerts, type PriceAlert } from './model.ts';
import { splitHint } from './words.ts';

test('a price that may be half of a split says so, whatever the line, and a coin never does', () => {
  const now = Date.parse('2027-01-04T18:00:00Z');
  const reach = (line: number, previousClose: number, price: number, type = 'stock') => {
    const alert: PriceAlert = { id: 'a', code: 'INV', name: 'Invented', currency: 'USD', direction: 'below', price: line, basis: '2026-12-30', until: null, status: { is: 'on' } };
    const facts = { price, previousClose, at: '2027-01-04T17:59:00Z', splits: [], points: [], listing: { code: 'INV', name: 'Invented', currency: 'USD', timezone: 'America/New_York', type } } as unknown as StockFacts;
    const next = decide(alert, facts, now)!;
    assert.equal(next.status.is, 'reached');
    assert.ok(isAlerts([next]));
    return splitHint(next);
  };
  assert.match(reach(80, 100, 50), /split/);
  assert.match(reach(60, 100, 50), /split/);
  assert.equal(reach(99, 100, 75), '');
  assert.equal(reach(59_000, 100_000, 45_000, 'crypto'), '');
});
