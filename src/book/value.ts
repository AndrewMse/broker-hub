import { inZone } from '../prices/parse.ts';
import type { Quote } from '../prices/types.ts';
import type { Market } from './market.ts';
import { closesAt, oldShares, splitsIn, splitsKnown, type SplitSource } from './splits.ts';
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
/** Within this of a broker's price, or of the close on its day, Yahoo means the same thing */
const close = 0.15;

const size = (ratio: number) => Math.abs(Math.log(ratio));
const real = (s: { ratio: number }) => s.ratio > 0 && s.ratio !== 1;
type Latest = Pick<Quote, 'price' | 'previousClose' | 'at' | 'listing'>;
/** The day of a price on its exchange's calendar, as for its closes and splits */
export const dayOf = (q: Pick<Quote, 'at' | 'listing'>) => inZone(Date.parse(q.at) / 1000, q.listing.timezone ?? 'UTC').date;
type Info = ReturnType<SplitSource['get']>;

/** The close before a price, also when Yahoo leaves it out */
const before = (q: Latest, info: Info) => q.previousClose || (info?.points?.filter((p) => p.date < dayOf(q)).at(-1)?.close ?? null);
const splitToday = (q: Latest, info: Info) => (info?.splits ?? []).filter((s) => real(s) && s.date === dayOf(q)).reduce((all, s) => all * s.ratio, 1);
/** How far a price can move in a day before it may be a split instead: on the day of one, halfway to it */
const limit = (q: Latest, info: Info) => Math.min(0.3, splitToday(q, info) === 1 ? Infinity : size(splitToday(q, info)) / 2);

/**
 * On the morning of a split Yahoo can show the new price beside the old closes, or the other way round.
 * A price that far from the last close isn't relied on that day.
 */
export function halfSplit(q: Latest, info: Info) {
  const last = before(q, info);
  return last !== null && size(q.price / last) > limit(q, info);
}

/** Whether the closes since a day still jump at a listed split, so weren't adjusted for it */
function unadjusted(info: Info, since: string) {
  const points = (info?.points ?? []).filter((p) => p.date >= since.slice(0, 10));
  return (info?.splits ?? []).filter(real).some((s) => {
    const next = points.findIndex((p) => p.date >= s.date);
    if (next < 1) return false;
    const fell = Math.log(points[next - 1].close / points[next].close);
    return Math.abs(fell) > close && Math.abs(fell - Math.log(s.ratio)) < size(s.ratio) / 2;
  });
}

/** Whether a price is from after the broker's. A date alone means that day's close. */
export const newer = (quote: Pick<Quote, 'at' | 'listing'>, on: string) => (on.length === 10 ? dayOf(quote) > on : Date.parse(quote.at) > Date.parse(on));

function priceOf(account: BookAccount, h: BookHolding, market: Market): Pick<Valued, 'price' | 'quote' | 'live' | 'unsettled'> {
  const stated = h.stated?.price ?? null;
  // Options always use the broker's price
  const found = h.option || !h.code ? undefined : market.quotes.get(h.code);
  const quote = found && found.listing.currency === h.currency && found.price > 0 ? found : null;
  if (!quote) return { price: stated, quote: null, live: false, unsettled: false };
  const brokers = { price: stated, quote, live: false, unsettled: false };
  if (h.stated && !newer(quote, h.stated.on)) return brokers;
  const known = splitsKnown(account, h.code!, market);
  // Typed numbers can be old: without the splits since, today's price may not fit them
  if (account.source === 'typed' && !known) return brokers;
  const splits = splitsIn(market);
  const info = splits.get(h.code!);
  const unsettled = halfSplit(quote, info);
  // While a split waits to be confirmed the shares are the old ones, so the price must be too
  const old = oldShares(account, h, splits);
  const live = { price: quote.price * old, quote, live: true, unsettled };
  if (!h.stated || account.source === 'typed') {
    const split = splitToday(quote, info);
    // On the day of a split a price beyond the adjusted close, by about the split, is still the old one
    const late = unsettled && split !== 1 && Math.sign(Math.log(quote.price / before(quote, info)!)) === Math.sign(Math.log(split));
    return late ? { ...live, price: live.price / split } : live;
  }
  const off = (price: number) => size((price * old) / h.stated!.price);
  // The broker has seen this price too, whatever yesterday's was
  if (h.stated.price > 0 && off(quote.price) <= Math.min(close, limit(quote, info))) return { ...live, unsettled: false };
  if (unsettled) return { ...brokers, unsettled };
  // Perhaps a split the broker hasn't counted yet, and nothing to tell by
  if (!known && off(quote.price) > close) return brokers;
  // The close on the day of the broker's price tells whether both mean the same thing, also after a crash
  const closes = closesAt(h.stated.on, info?.points);
  if (!closes.length) return Math.abs((quote.price * old) / h.stated.price - 1) <= furthest ? live : brokers;
  if (unadjusted(info, h.stated.on)) return { ...brokers, unsettled: true };
  return closes.some((c) => off(c) <= close) ? live : brokers;
}

export function valueOf(account: BookAccount, h: BookHolding, market: Market): Valued {
  const found = priceOf(account, h, market);
  const { price } = found;
  const each = h.option?.multiplier ?? 1;
  const covered = h.lots.length > 0 && Math.abs(h.lots.reduce((s, l) => s + l.qty, 0) - h.qty) <= 1e-12 + 1e-6 * Math.abs(h.qty);
  const paid = covered ? h.lots.reduce((s, l) => s + l.qty * l.price, 0) * each : null;
  // A CFD is the money put in plus its profit so far
  if (h.form === 'cfd' || h.moneyIn !== null) {
    const known = price !== null && paid !== null && h.moneyIn !== null;
    return { holding: h, ...found, value: known ? h.moneyIn! + h.qty * price! - paid! : null, cost: h.moneyIn, size: price === null ? null : h.qty * price };
  }
  const value = price === null ? null : h.qty * price * each;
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
