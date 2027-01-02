import type { BrokerId } from '../api/types.ts';

/** A stock's latest price with the close before it. Saved on the phone for when Yahoo can't be reached. */
export interface Known {
  price: number;
  /** ISO time of the price */
  at: string;
  previousClose: number | null;
  /** The day of that close, on the exchange's calendar */
  previousDay: string | null;
  currency: string | null;
  timezone: string;
  coin: boolean;
  splits: { date: string; ratio: number }[];
  /** The closes that tell whether a broker has counted a split: the last month's, and those around splits */
  closes?: { date: string; close: number }[];
}

export type Why = 'noPrice' | 'noMarket' | 'noPrevious' | 'noRate' | 'currency' | 'mismatch' | 'split' | 'jump' | 'boughtSince' | 'someBoughtSince';

export interface Row {
  id: string;
  symbol: string;
  name: string;
  brokers: BrokerId[];
  /** What it added (or took, when negative), in the currency asked for */
  amount: number;
  /** The stock's price change as a fraction. Null when the parts don't share one. */
  change: number | null;
  /** Some or all of it was bought that day, and counts from the price paid */
  bought: boolean;
  /** A purchase since the last close couldn't be placed, so everything counts from that close */
  unplaced: boolean;
  coin: boolean;
  /** Some was bought after the latest price and isn't counted */
  later: boolean;
  /** Counted here although the total has no value for it */
  outside: 'all' | 'part' | null;
}

/** The moves of one day. Days are never added together. */
export interface DayMove {
  /** The day of the prices, on the exchange's calendar */
  day: string;
  total: number;
  /** How much of `total` comes from holdings that aren't in Overview's total. Null when all are. */
  outside: number | null;
  /** Biggest effect first */
  rows: Row[];
}

export interface Left {
  id: string;
  name: string;
  brokers: BrokerId[];
  why: Why;
}

export interface Moves {
  /** Newest first */
  days: DayMove[];
  /** Options held, whose change is never known */
  options: number;
  /** Everything else that couldn't be worked out */
  left: Left[];
  /** Holdings of all kinds */
  held: number;
}
