import type { BrokerId } from '../api/types.ts';

/** Real holdings, as connected or typed in. Currencies are ISO codes in whole units (GBP, not pence). */

export interface Lot {
  boughtOn: string | null;
  /** With the time, when the broker gives one: purchases of one day have an order */
  boughtAt?: string;
  qty: number;
  /** Per share, fees included */
  price: number;
}

export interface BookHolding {
  id: string;
  broker: BrokerId;
  /** The stock code used for prices; for an option, its underlying stock's */
  code: string | null;
  isin: string | null;
  name: string;
  form: 'share' | 'etf' | 'cfd' | 'option' | 'crypto' | 'bond' | 'other';
  /** Shares or units; contracts for options. Negative when sold short. */
  qty: number;
  currency: string;
  lots: Lot[];
  /** CFDs only: the money put in */
  moneyIn: number | null;
  option: { kind: 'put' | 'call'; strike: number; expiry: string; multiplier: number } | null;
  /** The broker's own price */
  stated: { price: number; on: string } | null;
}

export interface BookAccount {
  broker: BrokerId;
  source: 'connected' | 'typed';
  /** ISO date or time of the data */
  asOf: string;
  /**
   * The days whose history the broker's answers really held, every one of them together. Missing on
   * typed accounts and on ones saved before this was kept: nothing is then known to be covered.
   */
  covered?: { from: string; to: string }[];
  cash: { currency: string; amount: number }[];
  holdings: BookHolding[];
}

/** What an option trade was on. Needed once the option is no longer held. */
export interface TradeOption {
  /** The id its shares have as a holding, when the broker gives one */
  underlying: string | null;
  /** The underlying's stock code used for prices */
  code: string | null;
  /** The underlying's name as the broker writes it */
  symbol: string | null;
  kind: 'put' | 'call';
  strike: number;
  expiry: string;
  multiplier: number;
}

export interface BookTrade {
  id: string;
  broker: BrokerId;
  holding: string;
  /** What was traded: still needed once it is no longer held. Null when the broker doesn't say. */
  form: BookHolding['form'] | null;
  at: string;
  qty: number;
  price: number;
  /** Null when the broker's answer doesn't make it known */
  fee: number | null;
  currency: string;
  realized: number | null;
  country: string | null;
  /** As the broker calls it: still needed once it is no longer held */
  name?: string;
  /** Options only. Missing on trades saved before this was read. */
  option?: TradeOption;
  /** Closed something for a result of nought, when the broker says so: an opening trade has nought too */
  closes?: true;
  /** Booked by the broker itself, when it says how */
  how?: 'assigned' | 'exercised' | 'expired';
}

export interface BookDividend {
  id: string;
  broker: BrokerId;
  holding: string;
  paidOn: string;
  gross: number;
  withheld: number;
  currency: string;
  country: string | null;
  name?: string;
  /** What the figures add up. Missing on dividends saved before this was kept. */
  rows?: PaymentRow[];
  /** What is saved doesn't tell whether a correction is counted already */
  unsure?: true;
}

/** One line of a report about a dividend: the payment, its tax, or a correction of either */
export interface PaymentRow {
  gross: number;
  withheld: number;
  /** The dates of the report that listed it */
  from: string;
  to: string;
  /** The day it was booked, when the report says */
  on?: string;
}

/** The total of one day the app was opened, for the chart. */
export interface DayTotal {
  day: string;
  currency: string;
  total: number;
  /** Holdings or cash were changed that day, so a jump isn't a gain */
  changed: boolean;
}

/** Everything a copy holds. Keys are never part of it. */
export interface BookData {
  accounts: BookAccount[];
  trades: BookTrade[];
  dividends: BookDividend[];
  totals: DayTotal[];
}

/** What `update` saves: the account as it should be, and any history to add. */
export interface BookChange {
  account: BookAccount;
  trades?: BookTrade[];
  dividends?: BookDividend[];
}

export interface Book {
  accounts(): Promise<BookAccount[]>;
  trades(year?: number): Promise<BookTrade[]>;
  /**
   * Replaces that broker's holdings and cash in one step. Trades and dividends are added by their id,
   * so the same one sent twice counts once.
   */
  save(account: BookAccount, trades?: BookTrade[], dividends?: BookDividend[]): Promise<void>;
  /**
   * Reads the broker's account and saves what `change` makes of it, in one step of the write queue,
   * so nothing can happen in between. False when `change` returned null and nothing was saved.
   */
  update(broker: BrokerId, change: (before: BookAccount | null) => BookChange | null): Promise<boolean>;
  /** Changes whenever this broker's account is removed, or everything is replaced by a copy */
  discards(broker: BrokerId): number;
  remove(broker: BrokerId): Promise<void>;
  /** For saving a copy */
  everything(): Promise<BookData>;
  /** For restoring a copy: replaces everything in one step */
  replace(data: BookData): Promise<void>;
}
