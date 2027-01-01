import type { Currency, Range, Series } from '../api/types.ts';
import type { DayTotal } from './types.ts';

/** The chart, from the days a total was saved and nothing else. Empty until there are two. Pure. */
const days: Record<Range, number> = { '1D': 1, '1W': 7, '1M': 31, '6M': 183, '1Y': 366 };

export function seriesOf(totals: DayTotal[], range: Range, currency: Currency, today: string): Series {
  const from = new Date(Date.parse(`${today}T12:00:00Z`) - days[range] * 86_400_000).toISOString().slice(0, 10);
  const shown = totals.filter((t) => t.currency === currency && t.day >= from && t.day <= today).sort((a, b) => (a.day < b.day ? -1 : 1));
  if (shown.length < 2) return { t: [], v: [], volume: [] };
  return {
    t: shown.map((t) => Date.parse(`${t.day}T12:00:00Z`)),
    v: shown.map((t) => t.total),
    // There is no trading volume for a portfolio
    volume: shown.map(() => 0),
  };
}
