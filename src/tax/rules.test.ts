import assert from 'node:assert/strict';
import test from 'node:test';
import { roTax } from '../mock-server/market.ts';
import { exchangeDay, lastBusinessDay, lastSellDay } from './dates.ts';
import { cassSteps, rulesFor, taxRules } from './rules.ts';

test('the sample data uses the same rules', () => {
  for (const [year, r] of Object.entries(taxRules)) {
    const y = Number(year);
    assert.deepEqual(
      [roTax.capitalGains[y], roTax.dividends[y], roTax.minimumWageRon[y], roTax.cass, roTax.cassMultiples, roTax.lossCarryYears, roTax.lossCarryShare],
      [r.gainsRate, r.dividendRate, r.cass.minimumWage, r.cass.rate, r.cass.multiples, r.lossCarry.years, r.lossCarry.share],
      year,
    );
  }
  assert.deepEqual(Object.keys(roTax.minimumWageRon), Object.keys(taxRules));
});

test('each year has its own figures, and a year that is not listed has none', () => {
  assert.deepEqual(cassSteps(taxRules[2026]).map((s) => [s.from, s.contribution]), [[24300, 2430], [48600, 4860], [97200, 9720]]);
  assert.deepEqual(cassSteps(taxRules[2027]).map((s) => [s.from, s.contribution]), [[25950, 2595], [51900, 5190], [103800, 10380]]);
  assert.deepEqual([taxRules[2025].gainsRate, taxRules[2025].dividendRate, taxRules[2026].gainsRate], [0.1, 0.1, 0.16]);
  assert.equal(taxRules[2026].declareBy, '2027-05-25');
  assert.equal(taxRules[2027].secondary, true);
  assert.equal(rulesFor(2028), null);
  assert.equal(rulesFor(2024), null);
});

test('lastSellDay: paid within the year', () => {
  assert.equal(lastSellDay(2026), '2026-12-30'); // the 31st is a Thursday
  assert.equal(lastSellDay(2027), '2027-12-30');
  assert.equal(lastSellDay(2028), '2028-12-28'); // the 31st is a Sunday
  assert.equal(lastSellDay(2026, 'EUR'), '2026-12-29'); // two working days in Europe until 2027
  assert.equal(lastSellDay(2027, 'EUR'), '2027-12-30');
  assert.equal(lastBusinessDay(2028), '2028-12-29');
});

test('a moment counts on the exchange’s day, not the phone’s or London’s', () => {
  assert.equal(exchangeDay('2027-01-01T02:00:00Z', 'America/New_York'), '2026-12-31');
  assert.equal(exchangeDay('2026-12-31T23:30:00Z', 'Europe/Berlin'), '2027-01-01');
  assert.equal(exchangeDay('2026-12-31T23:30:00', 'Europe/Berlin'), '2026-12-31'); // already the broker's own time
  assert.equal(exchangeDay('2027-01-01', 'America/New_York'), '2027-01-01');
});
