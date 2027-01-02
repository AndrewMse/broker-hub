/** Changes to the saved account. Each function edits a fresh copy inside one transaction. Pure. */
import { previousTradingDay, isTradingDay } from '../logic/market-calendar.ts';
import { newYorkDay } from '../logic/options.ts';
import { applyFill, fee, round4 } from './book.ts';
import { amountText, dayName, daysBetween, instrumentName, keyOf, multiplierOf, quantityText, today, validInstrument } from './instruments.ts';
import { closeKey, dataFor, stoppedSince, termsFactor, worthless, type Market, type StockData } from './market.ts';
import { appliedThrough } from './replay.ts';
import { describeOrder, isExpired, unsettled } from './rules.ts';
import type { ByHand, Fill, Instrument, Limits, NoticeCode, PracticeOrder, PracticeState, Problem, StockTerms } from './types.ts';

export const startingCashRange = { min: 100, max: 100_000_000, usual: 100_000 };

export const defaultLimits: Limits = {
  on: true,
  orderAmount: 25_000,
  positionQty: 1_000,
  dailyLoss: 5_000,
  stockShare: 0.2,
  invested: 1.5,
  direction: 1,
};

export const emptyState = (startingCash = startingCashRange.usual): PracticeState => ({
  version: 1,
  startingCash,
  cash: startingCash,
  nextSeq: 1,
  positions: [],
  stocks: [],
  orders: [],
  fills: [],
  splits: [],
  rolls: [],
  notes: [],
  notices: [],
  totals: [],
  limits: { ...defaultLimits },
  paused: false,
});

export const isLive = (o: PracticeOrder) => o.status === 'waiting' || o.status === 'pending';

export function notice(state: PracticeState, now: Date, code: NoticeCode, symbol: string, message: string) {
  state.notices.push({ id: `n${state.nextSeq++}`, at: now.toISOString(), code, symbol, message });
  if (state.notices.length > 50) state.notices.splice(0, state.notices.length - 50);
}

const latestDay = (...days: (string | undefined)[]) => days.filter((d) => d !== undefined).sort().at(-1)!;

export function termsFor(state: PracticeState, symbol: string, now: Date): StockTerms {
  let terms = state.stocks.find((s) => s.symbol === symbol);
  if (!terms) {
    terms = { symbol, splitsThrough: today(now), checkedOn: today(now), frozen: null };
    state.stocks.push(terms);
  }
  return terms;
}

/**
 * Forgets the terms of stocks with nothing held and nothing waiting, so a later purchase starts
 * afresh, and rolls whose buy back was never placed.
 */
export function tidy(state: PracticeState) {
  // Saved terms from before a recorded split are put right, so that the account can go on being saved
  for (const terms of state.stocks) {
    for (const s of state.splits) if (s.symbol === terms.symbol && s.date > terms.splitsThrough) terms.splitsThrough = s.date;
    terms.checkedOn = latestDay(terms.checkedOn, terms.splitsThrough, terms.frozen?.date);
  }
  state.rolls = state.rolls.filter((r) => state.orders.some((o) => o.id === r.buyId));
  state.stocks = state.stocks.filter(
    (s) => state.positions.some((p) => p.instrument.symbol === s.symbol) || state.orders.some((o) => isLive(o) && o.instrument.symbol === s.symbol),
  );
}

export function cancelOrder(state: PracticeState, order: PracticeOrder, why: Problem | null, now: Date) {
  order.status = 'cancelled';
  order.problem = why;
  if (why) notice(state, now, 'cancelled', order.instrument.symbol, `Your order to ${describeOrder(order)} was cancelled. ${why.message}`);
}

export function cancelExpired(state: PracticeState, now: Date, except: string | null) {
  for (const order of state.orders) {
    const i = order.instrument;
    if (isLive(order) && order.id !== except && i.kind === 'option' && isExpired(i.expiry, now)) {
      cancelOrder(state, order, { code: 'expired', message: 'The option has expired.' }, now);
    }
  }
}

export const splitStrike = (strike: number, ratio: number) => Math.round((strike / ratio) * 1e6) / 1e6;

export function splitInstrument(i: Instrument, ratio: number): Instrument {
  return i.kind === 'option' ? { ...i, strike: splitStrike(i.strike, ratio) } : i;
}

function freeze(state: PracticeState, terms: StockTerms, date: string, ratio: number, now: Date, message: string, except: string | null) {
  terms.frozen = { date, ratio };
  for (const order of state.orders) {
    if (isLive(order) && order.id !== except && order.instrument.symbol === terms.symbol) {
      cancelOrder(state, order, { code: 'frozen', message }, now);
    }
  }
  notice(state, now, 'frozen', terms.symbol, message);
}

/**
 * Applies the stock's splits dated up to `upTo`. Whole ones change quantities, prices and strikes
 * together; any other freezes the stock. True when something happened to the stock.
 */
export function syncSplits(state: PracticeState, market: Market, symbol: string, upTo: string, now: Date, except: string | null): boolean {
  const terms = state.stocks.find((s) => s.symbol === symbol);
  const data = dataFor(market, symbol);
  if (!terms || !data || terms.frozen) return false;
  const day = today(now);
  // Yahoo's history goes back a year, so a longer gap can hide a split
  const unchecked = daysBetween(terms.checkedOn, day) > 360;
  // Never before a day the terms already hold, even with the phone's clock moved back
  terms.checkedOn = latestDay(day, terms.splitsThrough);
  if (unchecked && state.positions.some((p) => p.instrument.symbol === symbol)) {
    freeze(state, terms, day, 1, now, `${symbol} is frozen: it was too long to check for splits. Close it at the latest price to trade it again.`, except);
    return true;
  }
  let changed = false;
  const through = appliedThrough(state, terms);
  const due = data.splits.filter((s) => s.date > through && s.date <= upTo && s.date <= day && s.ratio > 0 && s.ratio !== 1);
  for (const { date, ratio } of due.sort((a, b) => (a.date < b.date ? -1 : 1))) {
    changed = true;
    // Two strikes that round into one can't be told apart afterwards, so that split can't be applied either
    const after = state.positions.filter((p) => p.instrument.symbol === symbol).map((p) => splitInstrument(p.instrument, ratio));
    const apart = new Set(after.map(keyOf)).size === after.length && after.every(validInstrument);
    if (!(Number.isInteger(ratio) && ratio > 1 && apart)) {
      freeze(state, terms, date, ratio, now, `${symbol} split in a way that can’t be applied, so it is frozen. You can close it at the latest price.`, except);
      break;
    }
    for (const p of state.positions) {
      if (p.instrument.symbol !== symbol) continue;
      p.instrument = splitInstrument(p.instrument, ratio);
      p.qty *= ratio;
      p.average /= ratio;
    }
    for (const order of state.orders) {
      if (isLive(order) && order.id !== except && order.instrument.symbol === symbol) {
        cancelOrder(state, order, { code: 'split', message: `${symbol} split, so its price and strikes changed.` }, now);
      }
    }
    if (terms.last) {
      const price = round4(terms.last.price / ratio);
      if (price > 0) terms.last.price = price;
      else delete terms.last;
    }
    state.splits.push({ seq: state.nextSeq++, at: now.toISOString(), symbol, date, ratio });
    terms.splitsThrough = date;
    notice(state, now, 'split', symbol, `${symbol} split: one share became ${amountText(ratio)}. Your shares, contracts, average price and strikes were adjusted.`);
  }
  return changed;
}

export type NewFill = Omit<Fill, 'seq' | 'at' | 'realized'>;

const hasFill = (state: PracticeState, orderId: string) => state.fills.some((f) => f.orderId === orderId);

export function book(state: PracticeState, fill: NewFill, now: Date): Fill {
  if (fill.orderId !== null && hasFill(state, fill.orderId)) throw new Error('This order has already been filled.');
  const key = keyOf(fill.instrument);
  const at = state.positions.findIndex((p) => keyOf(p.instrument) === key);
  const signed = fill.side === 'buy' ? fill.qty : -fill.qty;
  const before = state.positions[at];
  const next = applyFill(before?.qty ?? 0, before?.average ?? 0, signed, fill.price);
  const multiplier = multiplierOf(fill.instrument);
  if (next.qty === 0) {
    if (at >= 0) state.positions.splice(at, 1);
  } else if (before) {
    before.qty = next.qty;
    before.average = next.average;
  } else {
    state.positions.push({ instrument: fill.instrument, qty: next.qty, average: next.average });
  }
  state.cash += -signed * fill.price * multiplier - fill.fee;
  const booked: Fill = { ...fill, seq: state.nextSeq++, at: now.toISOString(), realized: next.realized * multiplier };
  state.fills.push(booked);
  return booked;
}

/** An order filling now, at this price per share */
export function fillOrder(state: PracticeState, order: PracticeOrder, price: number, now: Date) {
  termsFor(state, order.instrument.symbol, now);
  order.status = 'filled';
  order.problem = null;
  // One order id never fills twice, even if the saved order says it hasn't yet
  if (hasFill(state, order.id)) return;
  book(
    state,
    {
      effectiveOn: today(now),
      orderId: order.id,
      link: order.id,
      source: 'order',
      instrument: order.instrument,
      side: order.side,
      qty: order.qty,
      price: round4(price),
      fee,
    },
    now,
  );
  const key = `trade:${order.id}`;
  if (order.reason && !state.notes.some((n) => n.key === key)) state.notes.push({ key, reason: order.reason, note: '' });
}

/** The close for the option's own day, or of the session before when the market was shut. */
export function usableClose(market: Market, symbol: string, expiry: string) {
  const found = market.closes.get(closeKey(symbol, expiry));
  const session = isTradingDay(expiry) ? expiry : previousTradingDay(expiry);
  return found && found.date === session && found.close > 0 ? found : null;
}

/** A close from Yahoo in the state's terms: Yahoo divides old closes by later splits. */
export const closeInTerms = (state: PracticeState, data: StockData, symbol: string, close: number, now: Date) =>
  round4(close * termsFactor(state, data, symbol, now));

/**
 * What expiry does to a position at this share price. `price` is what is paid per share for an
 * option settled in cash; 0 when it is assigned or ends worth nothing.
 */
export function expiryOutcome(state: PracticeState, i: Instrument & { kind: 'option' }, position: number, close: number) {
  const short = position < 0;
  const past = (i.right === 'call' ? close - i.strike : i.strike - close) >= 0.01 - 1e-9;
  const heldShares = state.positions.find((p) => keyOf(p.instrument) === i.symbol)?.qty ?? 0;
  const assigned = short && past && (i.right === 'put' || heldShares >= 100 * Math.abs(position) - 1e-9);
  // Cash for what is past the strike: a held option, or a sold call without the shares behind it
  const price = !assigned && (!short || past) ? round4(Math.max(0, i.right === 'call' ? close - i.strike : i.strike - close)) : 0;
  return { assigned, price };
}

/** The expired option of each stock that is settled next. The others on that stock wait for it. */
export function nextToSettle(state: PracticeState, now: Date) {
  const next = new Map<string, Instrument & { kind: 'option' }>();
  const expired = state.positions
    .flatMap((p) => (p.instrument.kind === 'option' && isExpired(p.instrument.expiry, now) ? [p.instrument] : []))
    .sort((a, b) => (a.expiry + keyOf(a) < b.expiry + keyOf(b) ? -1 : 1));
  for (const i of expired) if (!next.has(i.symbol)) next.set(i.symbol, i);
  return next;
}

/**
 * A stock whose holdings can be closed by hand: without a newer price for a month, at the last one;
 * or quoted at less than can be booked, at 0. Expired options on it are settled first.
 */
export function stoppedStock(state: PracticeState, market: Market, symbol: string, now: Date) {
  if (unsettled(state, symbol, now)) return null;
  if (worthless(state, market, symbol, now)) return { date: newYorkDay(dataFor(market, symbol)!.at), price: 0, worthless: true as const };
  return stoppedSince(state, market, symbol, now, 30);
}

/** More than a year old: Yahoo's split history may no longer reach back to it. */
const beyondSplitHistory = (expiry: string, now: Date) => daysBetween(expiry, today(now)) > 360;

/**
 * What the owner may settle an expired option at when it can't settle by itself, or null. The last
 * close before expiry once two later sessions have prices; after a week without any newer price,
 * the last one there is.
 */
export function byHandFor(state: PracticeState, market: Market, i: Instrument & { kind: 'option' }, position: number, now: Date): ByHand | null {
  const key = closeKey(i.symbol, i.expiry);
  const data = dataFor(market, i.symbol);
  const known = market.byHand.get(key) ?? (beyondSplitHistory(i.expiry, now) ? usableClose(market, i.symbol, i.expiry) : null);
  if (known && data) {
    const close = closeInTerms(state, data, i.symbol, known.close, now);
    return { date: known.date, close, ...expiryOutcome(state, i, position, close) };
  }
  if (!market.answered.has(key) || daysBetween(i.expiry, today(now)) < 7) return null;
  const last = stoppedSince(state, market, i.symbol, now, 7);
  return last && { date: last.date, close: last.price, ...expiryOutcome(state, i, position, last.price), stopped: true };
}

/**
 * Settles one expired option at the close of its last session, or at what the owner confirmed by
 * hand. False when the close isn't known yet. Expiry skips the limits and the pause, and has no fee
 * or slippage.
 */
export function settle(state: PracticeState, market: Market, key: string, now: Date, byHand: ByHand | null = null): boolean {
  const position = state.positions.find((p) => keyOf(p.instrument) === key);
  if (!position || position.instrument.kind !== 'option') return true;
  const i = position.instrument;
  let close = byHand?.close;
  if (close === undefined) {
    // The close is from its own day, so no newer price is needed. The splits since must be known.
    const data = dataFor(market, i.symbol);
    const found = usableClose(market, i.symbol, i.expiry);
    if (!data || !found || beyondSplitHistory(i.expiry, now)) return false;
    close = closeInTerms(state, data, i.symbol, found.close, now);
  }
  const qty = Math.abs(position.qty);
  const short = position.qty < 0;
  const { assigned, price } = expiryOutcome(state, i, position.qty, close);
  const shares: Instrument = { kind: 'share', symbol: i.symbol };
  const link = `${assigned ? 'assign' : 'expiry'}-${state.nextSeq}`;
  const base = { effectiveOn: i.expiry, orderId: null, link, source: assigned ? ('assignment' as const) : ('expiry' as const), fee: 0 };
  const name = instrumentName(i);
  const how = byHand ? ` It was settled by hand at the ${byHand.stopped ? 'last known price, from' : 'close of'} ${dayName(byHand.date)}.` : '';

  book(state, { ...base, instrument: i, side: short ? 'buy' : 'sell', qty, price }, now);
  if (assigned) {
    const side = i.right === 'put' ? 'buy' : 'sell';
    book(state, { ...base, instrument: shares, side, qty: 100 * qty, price: i.strike }, now);
    notice(state, now, 'assigned', i.symbol, `${name} was assigned: you ${side === 'buy' ? 'bought' : 'sold'} ${quantityText(shares, 100 * qty)} at $${amountText(i.strike)}.${how}`);
  } else {
    notice(state, now, 'expired', i.symbol, `${price > 0 ? `${name} expired and was settled in cash at $${amountText(price)} a share.` : `${name} expired worth nothing.`}${how}`);
  }
  return true;
}
