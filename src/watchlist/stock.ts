import type { Quote, StockFacts } from '../prices/types.ts';
import { inZone } from '../prices/parse.ts';

export const chartRanges = ['1 month', '6 months', '1 year'] as const;
export type ChartRange = typeof chartRanges[number];

export function dayMove(price: number | null, previousClose: number | null) {
  return price !== null && previousClose !== null && previousClose > 0 ? price / previousClose - 1 : null;
}

export const priceDay = (quote: Quote) => inZone(Date.parse(quote.at) / 1000, quote.listing.timezone ?? 'UTC').date;

export function isOldPrice(quote: Quote, now: number) {
  const zone = quote.listing.timezone ?? 'UTC';
  return priceDay(quote) !== inZone(now / 1000, zone).date;
}

export function historyFor(points: StockFacts['points'], range: ChartRange, today: string) {
  const months = range === '1 month' ? 1 : range === '6 months' ? 6 : 12;
  const date = new Date(`${today}T00:00:00Z`);
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() - months);
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(day, lastDay));
  const from = date.toISOString().slice(0, 10);
  return points.filter((point) => point.date >= from && point.date <= today);
}
