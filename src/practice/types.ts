/**
 * The practice account. Practice money only, kept on the phone; nothing here reaches a broker.
 * Prices are per share, option quantities are contracts, so every amount is
 * quantity x price x multiplier. Fractions: 0.2 is 20%. Null means not known.
 */
import type { Right } from '../logic/options.ts';

export type { Right };

export type Instrument =
  | { kind: 'share'; symbol: string }
  /** `symbol` is the stock's */
  | { kind: 'option'; symbol: string; right: Right; strike: number; expiry: string };

export type Side = 'buy' | 'sell';

export interface OrderInput {
  /** Made by the screen when the order is confirmed (`newId()`); sending it again never places a second order */
  id: string;
  instrument: Instrument;
  side: Side;
  /** Shares, or contracts */
  qty: number;
  /** Null: now, at the current price. A number: waits until the price is at least this good (per share). */
  limit: number | null;
  /** "Close" and "buy back": may only shrink what is held */
  closeOnly: boolean;
  /** The price per share on screen when confirming (`Preview.price`). Needed when `limit` is null. */
  seenPrice: number | null;
  /** Why, for the journal. Empty when not given. */
  reason: string;
}

export type RefusalCode =
  | 'badOrder'
  | 'idReused'
  | 'notSupported'
  | 'unknownStock'
  | 'expired'
  | 'frozen'
  | 'wholeContracts'
  | 'moreThanHeld'
  | 'notEnoughCash'
  | 'cashSetAside'
  | 'notEnoughShares'
  | 'sharesPromised'
  | 'paused'
  | 'orderTooBig'
  | 'positionTooBig'
  | 'dailyLoss'
  | 'noMoneyLeft'
  | 'stockShare'
  | 'totalInvested'
  | 'oneDirection';

/** Not a refusal: nothing is saved, and the same order can be sent again. */
export type RetryCode = 'noPrices' | 'oldPrice' | 'noEstimate' | 'priceMoved' | 'waitingForExpiry' | 'split';

export type Code = RefusalCode | RetryCode;

export interface Problem {
  code: Code;
  /** A plain sentence, ready to show */
  message: string;
}

export type OrderStatus =
  /** Confirmed and saved, but the app closed before it ran. Send it again with its id, or cancel it. */
  | 'pending'
  | 'waiting'
  | 'filled'
  | 'refused'
  | 'cancelled';

export interface PracticeOrder {
  id: string;
  instrument: Instrument;
  side: Side;
  qty: number;
  limit: number | null;
  closeOnly: boolean;
  seenPrice: number | null;
  reason: string;
  status: OrderStatus;
  /** When it was confirmed */
  at: string;
  /** Why it was refused or cancelled */
  problem: Problem | null;
}

export interface Fill {
  /** The order it was booked in. Replays use this, never the times. */
  seq: number;
  at: string;
  /** The New York date it belongs to: the expiry date for an expiry */
  effectiveOn: string;
  /** Null for expiry, assignment and closing a frozen or stopped stock */
  orderId: string | null;
  /** What belongs together: the order's id, or one shared id for both halves of an assignment */
  link: string;
  /** `stopped`: closed by hand after the stock stopped trading */
  source: 'order' | 'expiry' | 'assignment' | 'frozen' | 'stopped';
  instrument: Instrument;
  side: Side;
  qty: number;
  /** Per share */
  price: number;
  fee: number;
  /** What the closed part made, before fees */
  realized: number;
}

/** What settling an expired option by hand would use and do. Shown first, and checked again when it is done. */
export interface ByHand {
  /** The day of the price used */
  date: string;
  /** The share price then */
  close: number;
  assigned: boolean;
  /** Paid per share when settled in cash; 0 when assigned or worth nothing */
  price: number;
  /** The stock stopped trading: the last known price, not a close before expiry */
  stopped?: boolean;
}

export interface Position {
  instrument: Instrument;
  /** Below zero: sold */
  qty: number;
  /** Per share */
  average: number;
}

export interface StockTerms {
  symbol: string;
  /** Splits up to this date are already reflected in quantities, prices and strikes */
  splitsThrough: string;
  /** The last day the split history was looked at */
  checkedOn: string;
  /** A split that can't be applied. No orders; `closeFrozen` is the way out. */
  frozen: { date: string; ratio: number } | null;
  /** The last share price seen, in the state's terms, and when it was from. For a stock that is gone. */
  last?: { price: number; at: string };
}

export interface SplitRecord {
  seq: number;
  at: string;
  symbol: string;
  date: string;
  /** 10: one share became ten */
  ratio: number;
}

export interface Roll {
  id: string;
  buyId: string;
  /** The order to sell the new option, as last asked for */
  sell: OrderInput;
  /** Given up on after the buy back */
  left: boolean;
  at: string;
}

/**
 * `notStarted`: nothing was bought back. `boughtBack`: the old option is closed and no new one is
 * sold or waiting. `done`: the new one is sold, or waiting at its price. `left`: given up on after
 * the buy back.
 */
export type RollStep = 'notStarted' | 'boughtBack' | 'done' | 'left';

export interface Note {
  /** `trade:<order id>` for practice trades; any other key is kept when the account is reset */
  key: string;
  reason: string;
  note: string;
}

export type NoticeCode = 'cancelled' | 'assigned' | 'expired' | 'split' | 'frozen';

export interface Notice {
  id: string;
  at: string;
  code: NoticeCode;
  symbol: string;
  message: string;
}

/** Null switches nothing off: every figure is set, and `on` switches them all. Pause holds either way. */
export interface Limits {
  on: boolean;
  /** Most money in one order */
  orderAmount: number;
  /** Most shares, or contracts, of one thing */
  positionQty: number;
  /** Most lost in a New York day on what was closed, before fees */
  dailyLoss: number;
  /** Most in one stock or option, as a fraction of the total */
  stockShare: number;
  /** Most invested in total, sold positions included */
  invested: number;
  /** Most riding on prices going one way */
  direction: number;
}

export interface DayTotal {
  /** New York date */
  day: string;
  total: number;
}

export interface PracticeState {
  version: 1;
  startingCash: number;
  cash: number;
  nextSeq: number;
  positions: Position[];
  stocks: StockTerms[];
  orders: PracticeOrder[];
  fills: Fill[];
  splits: SplitRecord[];
  rolls: Roll[];
  notes: Note[];
  notices: Notice[];
  totals: DayTotal[];
  limits: Limits;
  paused: boolean;
}
