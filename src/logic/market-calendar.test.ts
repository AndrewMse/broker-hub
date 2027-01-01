import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isTradingDay, previousTradingDay } from './market-calendar.ts';

const holidays = (year: number) => {
  const shut: string[] = [];
  for (let t = Date.UTC(year, 0, 1); new Date(t).getUTCFullYear() === year; t += 86_400_000) {
    const day = new Date(t).toISOString().slice(0, 10);
    if (![0, 6].includes(new Date(t).getUTCDay()) && !isTradingDay(day)) shut.push(day.slice(5));
  }
  return shut;
};

test('the exchange’s regular holidays, worked out by rule', () => {
  assert.deepEqual(holidays(2026), ['01-01', '01-19', '02-16', '04-03', '05-25', '06-19', '07-03', '09-07', '11-26', '12-25']);
  // Juneteenth and Christmas move off a Saturday, Independence Day off a Sunday
  assert.deepEqual(holidays(2027), ['01-01', '01-18', '02-15', '03-26', '05-31', '06-18', '07-05', '09-06', '11-25', '12-24']);
  // New Year’s Day on a Saturday is not made up on the Friday before
  assert.deepEqual(holidays(2028), ['01-17', '02-21', '04-14', '05-29', '06-19', '07-04', '09-04', '11-23', '12-25']);
  assert.equal(isTradingDay('2027-12-31'), true);
  // On a Sunday it is the Monday
  assert.equal(isTradingDay('2023-01-02'), false);
  // Juneteenth from 2022
  assert.equal(isTradingDay('2021-06-18'), true);
});

test('weekends, and the session before', () => {
  assert.equal(isTradingDay('2026-03-14'), false);
  assert.equal(previousTradingDay('2026-03-16'), '2026-03-13');
  assert.equal(previousTradingDay('2026-04-06'), '2026-04-02');
  assert.equal(previousTradingDay('2026-04-03'), '2026-04-02');
});
