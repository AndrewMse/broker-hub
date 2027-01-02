/** What the prices said, and what it makes of the positions. Pure: fetched before, read here. */
import { isTradingDay, previousTradingDay } from '../logic/market-calendar.ts';
import { estimateOption, newYork, newYorkDay } from '../logic/options.ts';
import { inZone } from '../prices/parse.ts';
import type { Close } from '../prices/parse.ts';
import type { StockFacts } from '../prices/types.ts';
import { daysBetween, today } from './instruments.ts';
import { round4 } from './book.ts';
import { appliedThrough } from './replay.ts';
import type { Instrument, PracticeState } from './types.ts';

export interface StockData {
  /** Per share, as quoted now (so after every split) */
  price: number | null;
  /** When that price is from */
  at: string;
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
  /** Closes that were asked for and answered, whether or not there was one */
  answered: Set<string>;
}

export const noMarket = (): Market => ({ stocks: new Map(), closes: new Map(), byHand: new Map(), answered: new Set() });

export const closeKey = (symbol: string, expiry: string) => `${symbol} ${expiry}`;

export const stockData = (facts: StockFacts): StockData => ({
  price: Number.isFinite(facts.price) && facts.price > 0 ? facts.price : null,
  at: facts.at,
  supported:
    facts.listing.currency === 'USD' &&
    facts.listing.timezone === 'America/New_York' &&
    (facts.listing.type === 'stock' || facts.listing.type === 'etf'),
  volatility: facts.volatility1y,
  splits: facts.splits,
});

/** By 10:00 in New York, half an hour after the open, delayed prices are in */
const pricesInBy = 10 * 3600;

/** The New York day a price must at least be from to be traded at: today's, or the last one before today's has prices. */
export function latestSession(now: Date) {
  const day = today(now);
  return isTradingDay(day) && inZone(now.getTime() / 1000, newYork).time >= pricesInBy ? day : previousTradingDay(day);
}

/** The day an old price is from; null when it is from the latest session. */
export function oldSince(data: StockData, now: Date): string | null {
  const day = newYorkDay(data.at);
  return day < latestSession(now) ? day : null;
}

/** Further ahead of the phone's clock than two clocks can reasonably differ */
export const fromFuture = (data: StockData, now: Date) => Date.parse(data.at) - now.getTime() > 5 * 60_000;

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
  const through = appliedThrough(state, terms);
  return data.splits.reduce((all, s) => (s.date > through && s.date <= day && s.ratio > 0 ? all * s.ratio : all), 1);
}

/** The price in the state's terms, rounded as it is booked: 0 for one too small to book. */
function spotOf(state: PracticeState, market: Market, symbol: string, now: Date): number | null {
  const data = dataFor(market, symbol);
  return data && data.price !== null ? round4(data.price * termsFactor(state, data, symbol, now)) : null;
}

/** The share price to trade at and remember; a price that rounds to 0 is neither. */
export const sharePrice = (state: PracticeState, market: Market, symbol: string, now: Date) => spotOf(state, market, symbol, now) || null;

/** Quoted just now at less than can be booked: as good as nothing. */
export const worthless = (state: PracticeState, market: Market, symbol: string, now: Date) =>
  spotOf(state, market, symbol, now) === 0 && !fromFuture(dataFor(market, symbol)!, now);

/** What one share or contract unit counts as in totals and limits: unlike `priceOf`, known for a worthless stock. */
export function worthOf(state: PracticeState, market: Market, i: Instrument, now: Date): number | null {
  if (!worthless(state, market, i.symbol, now)) return priceOf(state, market, i, now);
  return i.kind === 'option' && i.right === 'put' ? i.strike : 0;
}

/**
 * The last share price of a stock that has had no newer one for `days`: it stopped trading. Only
 * ever from an answer given in the last few minutes, so being offline never counts. `day` is when the
 * price is from.
 */
export function stoppedSince(state: PracticeState, market: Market, symbol: string, now: Date, days: number) {
  const raw = market.stocks.get(symbol);
  // No longer listed, or answered without a usable price: what was seen last is all there is
  const gone = raw === 'unknown' || (!!raw && raw.price === null);
  const last = gone ? state.stocks.find((s) => s.symbol === symbol)?.last : undefined;
  const price = gone ? (last?.price ?? null) : spotOf(state, market, symbol, now);
  const at = gone ? last?.at : dataFor(market, symbol)?.at;
  if (price === null || at === undefined) return null;
  const day = newYorkDay(at);
  return daysBetween(day, today(now)) >= days ? { date: day, price } : null;
}

/** The price per share to trade or value at, in the state's terms. Null when it isn't known. */
export function priceOf(state: PracticeState, market: Market, i: Instrument, now: Date): number | null {
  const spot = sharePrice(state, market, i.symbol, now);
  if (i.kind === 'share') return spot;
  const estimate = estimateOption({ ...i, spot, volatility: dataFor(market, i.symbol)?.volatility ?? null, now });
  return estimate ? round4(estimate.price) : null;
}
