import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readTrades } from './read.ts';

test('an explicitly zero CFD fee is known even when the close price is in euros', () => {
  const instruments = new Map([[1, { symbol: 'DAX', name: 'Germany 40', exchange: 'Index', type: 'Indices' }]]);
  const currencies = new Map([[1, 'EUR']]);
  const row = {
    positionId: 2, instrumentId: 1, isBuy: true, leverage: 1, units: 1,
    openRate: 1000, closeRate: 1100, closeTimestamp: '2026-06-15T14:00:00Z', netProfit: 100,
  };
  const [free, charged, unspecified] = readTrades([
    { ...row, fees: 0 },
    { ...row, fees: 7 },
    row,
  ], instruments, currencies);

  assert.equal(free.form, 'cfd');
  assert.equal(free.currency, 'EUR');
  assert.equal(free.price, 1100);
  assert.equal(free.fee, 0);
  assert.equal(free.realized, null);
  assert.equal(charged.fee, null);
  assert.equal(unspecified.fee, null);
});
