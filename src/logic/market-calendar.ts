/**
 * The days the New York stock exchange is shut, worked out from its rules. One-off closures, such as
 * a day of mourning, can't be known by rule and count as ordinary days. Days are YYYY-MM-DD. Pure.
 */

const dayMs = 86_400_000;
const iso = (time: number) => new Date(time).toISOString().slice(0, 10);
const at = (year: number, month: number, day: number) => Date.UTC(year, month - 1, day);
const weekday = (time: number) => new Date(time).getUTCDay();

/** The nth such weekday of a month: 1 is Monday */
const nth = (year: number, month: number, day: number, n: number) => {
  const first = at(year, month, 1);
  return first + (((day - weekday(first) + 7) % 7) + 7 * (n - 1)) * dayMs;
};

const lastMonday = (year: number, month: number) => {
  const end = at(year, month + 1, 0);
  return end - ((weekday(end) + 6) % 7) * dayMs;
};

/** Western Easter Sunday (the Meeus/Jones/Butcher rule) */
function easter(year: number) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return at(year, Math.floor(n / 31), (n % 31) + 1);
}

/** A holiday on a Saturday is kept the Friday before, one on a Sunday the Monday after */
const moved = (time: number) => time + (weekday(time) === 6 ? -dayMs : weekday(time) === 0 ? dayMs : 0);

function holidays(year: number): string[] {
  const newYear = at(year, 1, 1);
  return [
    // New Year's Day on a Saturday is not made up: the Friday before ends the old year
    ...(weekday(newYear) === 6 ? [] : [moved(newYear)]),
    nth(year, 1, 1, 3), // Martin Luther King Jr. Day
    nth(year, 2, 1, 3), // Washington's Birthday
    easter(year) - 2 * dayMs, // Good Friday
    lastMonday(year, 5), // Memorial Day
    ...(year >= 2022 ? [moved(at(year, 6, 19))] : []), // Juneteenth
    moved(at(year, 7, 4)),
    nth(year, 9, 1, 1), // Labor Day
    nth(year, 11, 4, 4), // Thanksgiving
    moved(at(year, 12, 25)),
  ].map(iso);
}

/** Whether the exchange holds a session that day, a short one included */
export function isTradingDay(day: string) {
  const time = Date.parse(`${day}T00:00:00Z`);
  return weekday(time) !== 0 && weekday(time) !== 6 && !holidays(Number(day.slice(0, 4))).includes(day);
}

export function previousTradingDay(day: string) {
  let time = Date.parse(`${day}T00:00:00Z`);
  do time -= dayMs;
  while (!isTradingDay(iso(time)));
  return iso(time);
}
