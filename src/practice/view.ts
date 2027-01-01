/** Everything the practice screens show, from the saved account and the prices. Pure. */
import { freeShares, held, totalsOf, waitingQty } from './book.ts';
import { daysBetween, instrumentName, keyOf, multiplierOf, today } from './instruments.ts';
import { closeKey, dataFor, oldSince, priceOf, sharePrice, type Market } from './market.ts';
import { reopened, type Reopened } from './replay.ts';
import { accountOf, awaitingClose, isExpired, lossToday, valuesOf } from './rules.ts';
import { closeInTerms, expiryOutcome, nextToSettle } from './state.ts';
import type { DayTotal, Fill, Instrument, Limits, Notice, PracticeOrder, PracticeState, Roll, RollStep } from './types.ts';

export interface PositionView {
  key: string;
  instrument: Instrument;
  name: string;
  /** Shares or contracts; below zero when sold */
  qty: number;
  /** Per share */
  average: number;
  price: number | null;
  value: number | null;
  unrealized: number | null;
  /** The stock's price; for shares the same as `price` */
  sharePrice: number | null;
  /** Options: at least a cent past the strike */
  pastStrike: boolean | null;
  /** Options: days until expiry, by the New York calendar */
  daysLeft: number | null;
  /** Sold calls: shares needed beyond those held */
  sharesMissing: number;
  /** Expired, and its closing price isn't known yet */
  waitingForClose: boolean;
  frozen: boolean;
  /** Set when it waits and can be settled by hand instead */
  byHand: ByHand | null;
  reopened: Reopened | null;
}

/** What settling by hand would use and do. Shown first, and checked again when it is done. */
export interface ByHand {
  /** The day of the last close before expiry */
  date: string;
  /** The share price then */
  close: number;
  assigned: boolean;
  /** Paid per share when settled in cash; 0 when assigned or worth nothing */
  price: number;
}

export interface SoldView extends PositionView {
  instrument: Extract<Instrument, { kind: 'option' }>;
  /** Contracts sold */
  contracts: number;
  /** Dollars received for the whole position */
  received: number;
  /** Dollars to buy it all back at this price, before the fee */
  buyBack: number | null;
}

export interface RollView {
  roll: Roll;
  step: RollStep;
  buy: PracticeOrder | null;
  sell: PracticeOrder | null;
}

export interface PracticeView {
  asOf: string;
  startingCash: number;
  cash: number;
  setAside: number;
  freeCash: number;
  /** Cash and everything held. Null while a price is missing. */
  total: number | null;
  positionsValue: number | null;
  unrealized: number | null;
  realized: number;
  fees: number;
  /** total - startingCash */
  result: number | null;
  positions: PositionView[];
  sold: SoldView[];
  /** Per stock held or with a sold option: shares held, and those free to sell or cover a call */
  shares: { symbol: string; held: number; free: number }[];
  /** Orders waiting for their price, each with the price per share now, and its day when too old to fill at */
  waiting: (PracticeOrder & { price: number | null; oldSince: string | null })[];
  /** Confirmed but never run: send again with the same id, or cancel */
  unfinished: PracticeOrder[];
  /** Rolls that stopped part way */
  rolls: RollView[];
  /** Every order, oldest first, refused and cancelled ones included */
  orders: PracticeOrder[];
  /** Every buy and sell, in `seq` order */
  fills: Fill[];
  /** One total a day, oldest first */
  history: DayTotal[];
  notices: Notice[];
  limits: Limits;
  paused: boolean;
  /** How close the account is to the limits; null when not known */
  usage: {
    lossToday: number;
    largestQty: number;
    largestShare: number | null;
    invested: number | null;
    direction: number | null;
  };
}

export function rollStep(state: PracticeState, roll: Roll): RollStep {
  const status = (id: string) => state.orders.find((o) => o.id === id)?.status;
  if (status(roll.buyId) !== 'filled') return 'notStarted';
  const sell = status(roll.sell.id);
  if (sell === 'filled' || sell === 'waiting') return 'done';
  return roll.left ? 'left' : 'boughtBack';
}

export const rollView = (state: PracticeState, roll: Roll): RollView => ({
  roll,
  step: rollStep(state, roll),
  buy: state.orders.find((o) => o.id === roll.buyId) ?? null,
  sell: state.orders.find((o) => o.id === roll.sell.id) ?? null,
});

/** Shares each sold call needs beyond those held. Earlier expiries are covered first. */
function missingShares(state: PracticeState) {
  const left = new Map<string, number>();
  const missing = new Map<string, number>();
  const calls = state.positions
    .flatMap((p) => (p.instrument.kind === 'option' && p.instrument.right === 'call' && p.qty < 0 ? [{ i: p.instrument, qty: p.qty }] : []))
    .sort((a, b) => (a.i.expiry + keyOf(a.i) < b.i.expiry + keyOf(b.i) ? -1 : 1));
  for (const { i, qty } of calls) {
    const have = left.get(i.symbol) ?? Math.max(0, held(accountOf(state), { kind: 'share', symbol: i.symbol }));
    const covered = Math.min(-100 * qty, have);
    left.set(i.symbol, have - covered);
    missing.set(keyOf(i), -100 * qty - covered);
  }
  return missing;
}

function byHandOf(state: PracticeState, market: Market, i: Instrument, qty: number, now: Date): ByHand | null {
  if (i.kind !== 'option' || nextToSettle(state, now).get(i.symbol) !== i) return null;
  const found = market.byHand.get(closeKey(i.symbol, i.expiry));
  const data = dataFor(market, i.symbol);
  if (!found || !data) return null;
  const close = closeInTerms(state, data, i.symbol, found.close, now);
  return { date: found.date, close, ...expiryOutcome(state, i, qty, close) };
}

export function viewOf(state: PracticeState, market: Market, now: Date): PracticeView {
  const account = accountOf(state);
  const pairs = reopened(state);
  const missing = missingShares(state);
  const day = today(now);
  const positions: PositionView[] = state.positions
    .map(({ instrument: i, qty, average }) => {
      const key = keyOf(i);
      // Expired: today's share price says nothing about how it ended
      const waitingForClose = i.kind === 'option' && isExpired(i.expiry, now);
      const price = waitingForClose ? null : priceOf(state, market, i, now);
      const spot = sharePrice(state, market, i.symbol, now);
      const multiplier = multiplierOf(i);
      return {
        key,
        instrument: i,
        name: instrumentName(i),
        qty,
        average,
        price,
        value: price === null ? null : qty * price * multiplier,
        unrealized: price === null ? null : qty * (price - average) * multiplier,
        sharePrice: spot,
        pastStrike: i.kind !== 'option' || spot === null || waitingForClose ? null : (i.right === 'call' ? spot - i.strike : i.strike - spot) >= 0.01 - 1e-9,
        daysLeft: i.kind !== 'option' ? null : daysBetween(day, i.expiry),
        sharesMissing: missing.get(key) ?? 0,
        waitingForClose,
        frozen: !!state.stocks.find((s) => s.symbol === i.symbol)?.frozen,
        byHand: byHandOf(state, market, i, qty, now),
        reopened: pairs.get(key) ?? null,
      };
    })
    .sort((a, b) => (a.key < b.key ? -1 : 1));

  const sold = positions.flatMap((p): SoldView[] =>
    p.instrument.kind === 'option' && p.qty < 0
      ? [{ ...p, instrument: p.instrument, contracts: -p.qty, received: -p.qty * p.average * 100, buyBack: p.price === null ? null : -p.qty * p.price * 100 }]
      : [],
  );

  const worth = awaitingClose(state, now) ? null : valuesOf(state, market, now);
  const share = (value: number) => (worth && worth.total > 0 ? value / worth.total : null);
  const symbols = new Set([...state.positions.map((p) => p.instrument.symbol)]);

  return {
    asOf: now.toISOString(),
    startingCash: state.startingCash,
    ...totalsOf(account),
    total: worth?.total ?? null,
    positionsValue: worth?.net ?? null,
    unrealized: worth ? positions.reduce((all, p) => all + p.unrealized!, 0) : null,
    realized: state.fills.reduce((all, f) => all + f.realized, 0),
    fees: state.fills.reduce((all, f) => all + f.fee, 0),
    result: worth ? worth.total - state.startingCash : null,
    positions,
    sold,
    shares: [...symbols].sort().map((symbol) => ({
      symbol,
      held: held(account, { kind: 'share', symbol }),
      free: freeShares(account, symbol),
    })),
    waiting: state.orders
      .filter((o) => o.status === 'waiting')
      .map((o) => {
        const data = dataFor(market, o.instrument.symbol);
        return { ...o, price: priceOf(state, market, o.instrument, now), oldSince: data && oldSince(data, now) };
      }),
    unfinished: state.orders.filter((o) => o.status === 'pending'),
    rolls: state.rolls.map((r) => rollView(state, r)).filter((r) => r.step === 'notStarted' || r.step === 'boughtBack'),
    orders: state.orders,
    fills: state.fills,
    history: state.totals,
    notices: state.notices,
    limits: state.limits,
    paused: state.paused,
    usage: {
      lossToday: Math.max(0, lossToday(state, now)),
      largestQty: state.positions.reduce((most, p) => Math.max(most, Math.abs(p.qty)), 0),
      largestShare: worth ? share(Math.max(0, ...[...worth.values.values()].map(Math.abs))) : null,
      invested: worth ? share(worth.gross) : null,
      direction: worth ? share(Math.abs(worth.net)) : null,
    },
  };
}

/** For the order sheet: how much of this can be closed now, counting waiting orders. */
export function closable(state: PracticeState, i: Instrument) {
  const account = accountOf(state);
  const position = held(account, i);
  const side = position < 0 ? ('buy' as const) : ('sell' as const);
  return { held: position, side, qty: Math.max(0, Math.abs(position) - waitingQty(account.waiting, i, side)) };
}

