import type { Quote } from '../prices/types.ts';
import type { Market } from './market.ts';
import { closesAt, oldShares, splitsIn, splitsKnown } from './splits.ts';
import type { BookAccount, BookHolding } from './types.ts';

/** What one holding is worth, in its own currency. Null means not known. Pure. */
export interface Valued {
  holding: BookHolding;
  /** Per share or unit (per share for options) */
  price: number | null;
  quote: Quote | null;
  /** The price is Yahoo's, not the broker's */
  live: boolean;
  /** Yahoo's latest price and the close before it may not be for the same kind of share: nothing to keep */
  unsettled: boolean;
  value: number | null;
  cost: number | null;
  /** The whole amount that moves with the price: quantity x price. Not for options. */
  size: number | null;
}

/** Yahoo further than this from a broker's price is taken to be something else, or split since */
const furthest = 0.5;

/** A change that may be a split nobody could look up */
const jumped = (price: number, stated: number) => Math.abs(price / stated - 1) > 0.15;

/**
 * On the morning of a split Yahoo can show the new price beside the old closes, or the other way round.
 * A price far from the last close isn't relied on that day. On the day of a split, "far" is halfway to the split.
 */
export function halfSplit(quote: Quote, splits: { date: string; ratio: number }[]) {
  if (!quote.previousClose) return false;
  const day = quote.at.slice(0, 10);
  const today = splits.filter((s) => s.date === day && s.ratio > 0 && s.ratio !== 1).map((s) => Math.abs(Math.log(s.ratio)) / 2);
  return Math.abs(Math.log(quote.price / quote.previousClose)) > Math.min(0.3, ...today);
}

const newer = (quote: Quote, on: string) => (on.length === 10 ? quote.at.slice(0, 10) > on : Date.parse(quote.at) > Date.parse(on));

function priceOf(account: BookAccount, h: BookHolding, market: Market): Pick<Valued, 'price' | 'quote' | 'live' | 'unsettled'> {
  const stated = h.stated?.price ?? null;
  // Options always use the broker's price
  const found = h.option || !h.code ? undefined : market.quotes.get(h.code);
  const quote = found && found.listing.currency === h.currency ? found : null;
  if (!quote) return { price: stated, quote: null, live: false, unsettled: false };
  const known = splitsKnown(account, h.code!, market);
  // Typed numbers can be old: without the splits since, today's price may not fit them
  if (account.source === 'typed' && !known) return { price: stated, quote, live: false, unsettled: false };
  const splits = splitsIn(market);
  const unsettled = halfSplit(quote, splits.get(h.code!)?.splits ?? []);
  // While a split waits to be confirmed the shares are the old ones, so the price must be too
  const old = oldShares(account, h, splits);
  const live = { price: quote.price * old, quote, live: true, unsettled };
  if (!h.stated || account.source === 'typed') return !h.stated || newer(quote, h.stated.on) ? live : { price: stated, quote, live: false, unsettled: false };
  const brokers = { price: stated, quote, live: false, unsettled };
  if (unsettled || !newer(quote, h.stated.on)) return brokers;
  // Perhaps a split the broker hasn't counted yet, and nothing to tell by
  if (!known && jumped(quote.price, h.stated.price)) return brokers;
  // The same thing when the price is near the broker's, or was on the day the broker's is from
  const near = (price: number, within: number) => Math.abs((price * old) / h.stated!.price - 1) <= within;
  const same = near(quote.price, furthest) || closesAt(h.stated.on, splits.get(h.code!)?.points).some((c) => near(c, 0.15));
  return same ? live : brokers;
}

export function valueOf(account: BookAccount, h: BookHolding, market: Market): Valued {
  const found = priceOf(account, h, market);
  const { price } = found;
  const size = h.option?.multiplier ?? 1;
  const covered = h.lots.length > 0 && Math.abs(h.lots.reduce((s, l) => s + l.qty, 0) - h.qty) <= 1e-6 * Math.max(1, Math.abs(h.qty));
  const paid = covered ? h.lots.reduce((s, l) => s + l.qty * l.price, 0) * size : null;
  // A CFD is the money put in plus its profit so far
  if (h.form === 'cfd' || h.moneyIn !== null) {
    const known = price !== null && paid !== null && h.moneyIn !== null;
    return { holding: h, ...found, value: known ? h.moneyIn! + h.qty * price! - paid! : null, cost: h.moneyIn, size: price === null ? null : h.qty * price };
  }
  const value = price === null ? null : h.qty * price * size;
  return { holding: h, ...found, value, cost: paid, size: h.option ? null : value };
}

export function convert(amount: number | null, currency: string, market: Market): number | null {
  if (amount === 0) return 0;
  const rate = market.rates.get(currency);
  return amount === null || rate === undefined ? null : amount * rate;
}

/** The sum of what is known. Null when nothing is: a 0 beside something unknown says nothing about the sum. */
export function sum(values: (number | null)[]): number | null {
  const known = values.filter((v): v is number => v !== null);
  return known.length < values.length && known.every((v) => v === 0) ? null : known.reduce((s, v) => s + v, 0);
}
