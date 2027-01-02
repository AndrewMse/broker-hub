import type { Why } from './types.ts';

/** Plain words for the day's moves. Pure. */

const two = (n: number) => String(n).padStart(2, '0');
/** The day on the phone's own calendar */
export const phoneDay = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;

/** How long until the phone's date changes, and a second more to be safely past it */
export const untilTomorrow = (now: Date) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime() - now.getTime() + 1000;

/** "Today", or the day by name: an older day's move is never today's. */
export const dayName = (day: string, today: string) =>
  day === today ? 'Today' : new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

const reasons: Record<Why, string> = {
  noPrice: 'No price',
  noMarket: 'No market price found',
  noPrevious: 'No earlier price to compare with',
  noRate: 'No exchange rate',
  currency: 'The price is in another currency',
  mismatch: 'The price found doesn’t match your broker’s',
  split: 'The share was just split',
  jump: 'A move this big may be a share split',
  boughtSince: 'Bought after the latest price',
  someBoughtSince: 'The part bought after the latest price is left out',
};
export const reason = (why: Why) => reasons[why];

export const optionsLine = (n: number) =>
  n === 1
    ? '1 option isn’t counted: your broker gives only its latest price, so its change isn’t known.'
    : `${n} options aren’t counted: your brokers give only their latest prices, so their changes aren’t known.`;

export const holdingCount = (n: number) => (n === 1 ? '1 holding' : `${n} holdings`);
