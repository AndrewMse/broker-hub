import type { Quote } from '../prices/types.ts';
import type { Market } from './market.ts';
import { oldShares } from './splits.ts';
import type { BookAccount, BookHolding } from './types.ts';

/** What one holding is worth, in its own currency. Null means not known. Pure. */
export interface Valued {
  holding: BookHolding;
  /** Per share or unit (per share for options) */
  price: number | null;
  quote: Quote | null;
  /** The price is Yahoo's, not the broker's */
  live: boolean;
  value: number | null;
  cost: number | null;
  /** The whole amount that moves with the price: quantity x price. Not for options. */
  size: number | null;
}

/** Yahoo further than this from a broker's price is taken to be something else, or split since */
const furthest = 0.5;

/** A change that may be a split nobody could look up */
const jumped = (price: number, stated: number) => Math.abs(price / stated - 1) > 0.15;

const newer = (quote: Quote, on: string) => (on.length === 10 ? quote.at.slice(0, 10) > on : Date.parse(quote.at) > Date.parse(on));

function priceOf(account: BookAccount, h: BookHolding, market: Market): { price: number | null; quote: Quote | null; live: boolean } {
  const stated = h.stated?.price ?? null;
  // Options always use the broker's price
  const found = h.option || !h.code ? undefined : market.quotes.get(h.code);
  const quote = found && found.listing.currency === h.currency ? found : null;
  if (!quote) return { price: stated, quote: null, live: false };
  // Typed numbers can be old: without the splits since, today's price may not fit them
  if (account.source === 'typed' && !market.facts.has(h.code!)) return { price: stated, quote, live: false };
  // While a split waits to be confirmed the shares are the old ones, so the price must be too
  const old = oldShares(account, h, market.facts);
  const unsplit = quote.price * old;
  if (!h.stated) return { price: unsplit, quote, live: true };
  // Perhaps a split the broker hasn't counted yet, and nothing to tell by
  if (account.source !== 'typed' && jumped(quote.price, h.stated.price) && !market.facts.has(h.code!)) return { price: stated, quote, live: false };
  // A real jump in the price starts from a close that was near the broker's own
  const near = (price: number | null) => price !== null && Math.abs((price * old) / h.stated!.price - 1) <= furthest;
  const same = account.source === 'typed' || near(quote.price) || near(quote.previousClose);
  return newer(quote, h.stated.on) && same ? { price: unsplit, quote, live: true } : { price: stated, quote, live: false };
}

export function valueOf(account: BookAccount, h: BookHolding, market: Market): Valued {
  const { price, quote, live } = priceOf(account, h, market);
  const size = h.option?.multiplier ?? 1;
  const covered = h.lots.length > 0 && Math.abs(h.lots.reduce((s, l) => s + l.qty, 0) - h.qty) <= 1e-6 * Math.max(1, Math.abs(h.qty));
  const paid = covered ? h.lots.reduce((s, l) => s + l.qty * l.price, 0) * size : null;
  // A CFD is the money put in plus its profit so far
  if (h.form === 'cfd' || h.moneyIn !== null) {
    const known = price !== null && paid !== null && h.moneyIn !== null;
    return { holding: h, price, quote, live, value: known ? h.moneyIn! + h.qty * price! - paid! : null, cost: h.moneyIn, size: price === null ? null : h.qty * price };
  }
  const value = price === null ? null : h.qty * price * size;
  return { holding: h, price, quote, live, value, cost: paid, size: h.option ? null : value };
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
