import { money } from '@/lib/format';
import type { Period } from '@/journal/model';

/** "Made $20.00", "Lost $4.00". Unknown stays unknown. */
export function resultText(amount: number | null, currency: string) {
  if (amount === null) return 'Result unknown';
  if (amount > 0.005) return `Made ${money(amount, currency)}`;
  if (amount < -0.005) return `Lost ${money(-amount, currency)}`;
  return 'Broke even';
}

export const resultTone = (amount: number | null) => (amount === null || Math.abs(amount) <= 0.005 ? 'ink' : amount > 0 ? 'gain' : 'loss');

export const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

export const monthName = (month: string) =>
  new Date(`${month}-15T12:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });

/** "Made $20.00 from 3 trades", saying how many aren't counted */
export function periodText(period: Period, currency: string) {
  const known = period.count - period.unknown;
  if (period.total === null) return `Result unknown for ${count(period.unknown, 'trade')}`;
  const made = `${resultText(period.total, currency)} from ${count(known, 'trade')}`;
  return period.unknown ? `${made}, not counting ${period.unknown} with an unknown result` : made;
}
