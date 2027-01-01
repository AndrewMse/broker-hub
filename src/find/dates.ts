import { calendarDay } from '../book/answers/option-dates.ts';
import { expiryMoment, newYork } from '../logic/options.ts';

const dayMs = 86_400_000;
const iso = (day: number) => new Date(day).toISOString().slice(0, 10);

function goodFriday(year: number) {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - c % 4) % 7;
  const n = h + l - 7 * Math.floor((a + 11 * h + 22 * l) / 451) + 114;
  return iso(Date.UTC(year, Math.floor(n / 31) - 1, n % 31 - 1));
}

export function expiries(now: Date, after = '') {
  const start = Date.parse(calendarDay(now, newYork));
  const dates: string[] = [];
  for (let offset = 0; offset <= 365; offset++) {
    const day = start + offset * dayMs;
    const friday = new Date(day);
    if (friday.getUTCDay() !== 5) continue;
    if (offset > 49 && (friday.getUTCDate() < 15 || friday.getUTCDate() > 21)) continue;
    const date = iso(day);
    const closed = ['01-01', '06-18', '06-19', '07-03', '07-04', '12-24', '12-25'].includes(date.slice(5))
      || date === goodFriday(friday.getUTCFullYear());
    const expiry = closed ? iso(day - dayMs) : date;
    if (expiry > after && expiryMoment(expiry) > now) dates.push(expiry);
  }
  return dates;
}
