/** What the prices said, and what it makes of the positions. Pure: fetched before, read here. */
import { estimateOption } from '../logic/options.ts';
import type { Close } from '../prices/parse.ts';
import type { StockFacts } from '../prices/types.ts';
import { today } from './instruments.ts';
import { round4 } from './book.ts';
import type { Instrument, PracticeState } from './types.ts';

export interface StockData {
  /** Per share, as quoted now (so after every split) */
  price: number | null;
  /** A US share or fund priced in dollars */
  supported: boolean;
  /** From one year of prices; null without enough */
  volatility: number | null;
  splits: { date: string; ratio: number }[];
}

export interface Market {
  /** Missing or null: prices couldn't be reached. 'unknown': there is no such stock. */
  stocks: Map<string, StockData | 'unknown' | null>;
  /** The close for an expired option's day, by `closeKey`; absent: not known yet */
  closes: Map<string, Close>;
  /** Where that close isn't known: the last one before, to settle by hand. By `closeKey`. */
  byHand: Map<string, Close>;
}

export const noMarket = (): Market => ({ stocks: new Map(), closes: new Map(), byHand: new Map() });

export const closeKey = (symbol: string, expiry: string) => `${symbol} ${expiry}`;

export const stockData = (facts: StockFacts): StockData => ({
  price: Number.isFinite(facts.price) && facts.price > 0 ? facts.price : null,
  supported:
    facts.listing.currency === 'USD' &&
    facts.listing.timezone === 'America/New_York' &&
    (facts.listing.type === 'stock' || facts.listing.type === 'etf'),
  volatility: facts.volatility1y,
  splits: facts.splits,
});

export const dataFor = (market: Market, symbol: string): StockData | null => {
  const data = market.stocks.get(symbol);
  return data && data !== 'unknown' ? data : null;
};

/**
 * What one share of the state's terms became through splits not yet applied to it: a frozen stock,
 * or a split seen before it could be applied. Multiply a price from Yahoo by this.
 */
export function termsFactor(state: PracticeState, data: StockData, symbol: string, now: Date) {
  const terms = state.stocks.find((s) => s.symbol === symbol);
  if (!terms) return 1;
  const day = today(now);
  return data.splits.reduce((all, s) => (s.date > terms.splitsThrough && s.date <= day && s.ratio > 0 ? all * s.ratio : all), 1);
}

export function sharePrice(state: PracticeState, market: Market, symbol: string, now: Date): number | null {
  const data = dataFor(market, symbol);
  return data && data.price !== null ? round4(data.price * termsFactor(state, data, symbol, now)) : null;
}

/** The price per share to trade or value at, in the state's terms. Null when it isn't known. */
export function priceOf(state: PracticeState, market: Market, i: Instrument, now: Date): number | null {
  const spot = sharePrice(state, market, i.symbol, now);
  if (i.kind === 'share') return spot;
  const estimate = estimateOption({ ...i, spot, volatility: dataFor(market, i.symbol)?.volatility ?? null, now });
  return estimate ? round4(estimate.price) : null;
}
