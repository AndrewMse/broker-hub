import { inZone } from '../prices/parse.ts';

/** Which day, and which year, a sale counts for. Pure. */

const zones: Record<string, string> = {
  USD: 'America/New_York', CAD: 'America/Toronto', GBP: 'Europe/London', EUR: 'Europe/Berlin', CHF: 'Europe/Zurich',
  SEK: 'Europe/Stockholm', NOK: 'Europe/Oslo', DKK: 'Europe/Copenhagen', RON: 'Europe/Bucharest', HKD: 'Asia/Hong_Kong', JPY: 'Asia/Tokyo',
};

/** The exchange is guessed from the currency. Crypto has none, so the owner's own day counts. */
export const zoneOf = (currency: string, crypto = false) => (crypto ? 'Europe/Bucharest' : (zones[currency] ?? 'America/New_York'));

export const dayIn = (now: Date, zone: string) => inZone(now.getTime() / 1000, zone).date;

/** A time with a zone is moved to the exchange's day. Without one it already is the broker's own day. */
export function exchangeDay(at: string, zone: string) {
  return /T.*(Z|[+-]\d\d:?\d\d)$/.test(at) ? dayIn(new Date(at), zone) : at.slice(0, 10);
}

const weekend = (d: Date) => d.getUTCDay() === 0 || d.getUTCDay() === 6;
const before = (d: Date) => {
  do d = new Date(d.getTime() - 86_400_000);
  while (weekend(d));
  return d;
};

export function lastBusinessDay(year: number) {
  const end = new Date(Date.UTC(year, 11, 31));
  return (weekend(end) ? before(end) : end).toISOString().slice(0, 10);
}

/**
 * The last day a share sale is still paid for in that year. Payment takes one working day in the US and
 * Canada, and two in Europe until 2027. Holidays other than weekends aren't counted.
 */
export function lastSellDay(year: number, currency = 'USD') {
  let day = new Date(`${lastBusinessDay(year)}T00:00:00Z`);
  const days = currency === 'USD' || currency === 'CAD' || year >= 2027 ? 1 : 2;
  for (let i = 0; i < days; i++) day = before(day);
  return day.toISOString().slice(0, 10);
}
