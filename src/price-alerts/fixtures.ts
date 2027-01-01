/** Invented figures for tests. */
import type { StockFacts } from '../prices/types.ts';
import type { PriceAlert } from './model.ts';

export const facts = (price: number, over: Partial<StockFacts> & { day?: string } = {}): StockFacts => ({
  listing: { code: 'AAPL', name: 'Apple', exchange: 'NASDAQ', timezone: 'America/New_York', currency: 'USD', type: 'stock' },
  price, at: `${over.day ?? '2026-12-31'}T20:00:00.000Z`, previousClose: null, low52w: null, high52w: null, average50d: null, average200d: null,
  volatility30d: null, volatility1y: null, biggestDay: null, dividendLast: null, dividendYear: null, dividendNextGuess: null,
  splits: [], points: [], ...over,
});
export const alert = (over: Partial<PriceAlert> = {}): PriceAlert => ({
  id: 'a', code: 'AAPL', name: 'Apple', currency: 'USD', direction: 'above', price: 200, basis: '2026-12-30', until: null, status: { is: 'on' }, ...over,
});
