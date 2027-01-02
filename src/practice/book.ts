/**
 * Position arithmetic and what sold options tie up. Ported from the older `positions.py` and
 * `cover.py`, priced per share. Pure.
 */
import { keyOf, multiplierOf } from './instruments.ts';
import type { Instrument, Position, Side } from './types.ts';

export const fee = 1;
/** 0.02% against you on an order filled now */
export const slippage = 0.0002;

const flat = 1e-9;
/** Rounding noise, so that an order exactly at a limit passes */
export const noise = 1e-6;

export const round4 = (n: number) => Math.round(n * 10_000) / 10_000;
/** What an option gives per share when it ends at this share price. After a split a strike can have more decimals than a booked price: a put is never worth more than its strike. */
export const endWorth = (i: Instrument & { kind: 'option' }, spot: number) =>
  i.right === 'call' ? round4(Math.max(0, spot - i.strike)) : Math.min(i.strike, round4(Math.max(0, i.strike - spot)));
export const withSlippage = (price: number, side: Side) => round4(price * (side === 'buy' ? 1 + slippage : 1 - slippage));

/** New quantity, average price and what the closed part made, per share. */
export function applyFill(qty: number, average: number, signed: number, price: number) {
  if (qty === 0 || qty > 0 === signed > 0) {
    const next = qty + signed;
    return { qty: next, average: (Math.abs(qty) * average + Math.abs(signed) * price) / Math.abs(next), realized: 0 };
  }
  const closing = Math.min(Math.abs(signed), Math.abs(qty));
  const realized = closing * (price - average) * (qty > 0 ? 1 : -1);
  const next = qty + signed;
  if (Math.abs(next) < flat) return { qty: 0, average: 0, realized };
  return { qty: next, average: next > 0 === qty > 0 ? average : price, realized };
}

export interface Waiting {
  instrument: Instrument;
  side: Side;
  qty: number;
  limit: number;
}

/** One account: its cash, positions and waiting orders (oldest first). */
export interface Account {
  cash: number;
  positions: Position[];
  waiting: Waiting[];
}

const find = (account: Account, key: string) => account.positions.find((p) => keyOf(p.instrument) === key);
export const held = (account: Account, i: Instrument) => find(account, keyOf(i))?.qty ?? 0;
export const waitingQty = (waiting: Waiting[], i: Instrument, side: Side) =>
  waiting.reduce((all, w) => all + (w.side === side && keyOf(w.instrument) === keyOf(i) ? w.qty : 0), 0);

/** Contracts already sold, plus waiting sales beyond what is held. */
export function owedContracts(account: Account): { instrument: Instrument & { kind: 'option' }; contracts: number }[] {
  const options = new Map<string, Instrument & { kind: 'option' }>();
  for (const { instrument } of account.positions) if (instrument.kind === 'option') options.set(keyOf(instrument), instrument);
  for (const w of account.waiting) if (w.side === 'sell' && w.instrument.kind === 'option') options.set(keyOf(w.instrument), w.instrument);
  return [...options.values()].flatMap((instrument) => {
    const position = held(account, instrument);
    const contracts = Math.max(0, -position) + Math.max(0, waitingQty(account.waiting, instrument, 'sell') - Math.max(0, position));
    return contracts > flat ? [{ instrument, contracts }] : [];
  });
}

/** Cash tied up behind sold puts */
export const setAside = (account: Account) =>
  owedContracts(account).reduce((all, o) => all + (o.instrument.right === 'put' ? o.instrument.strike * 100 * o.contracts : 0), 0);

/** Shares tied up behind sold calls */
export const promisedShares = (account: Account, symbol: string) =>
  owedContracts(account).reduce((all, o) => all + (o.instrument.right === 'call' && o.instrument.symbol === symbol ? 100 * o.contracts : 0), 0);

/** What shorting shares brought in. It is owed back, so it isn't free. */
export const shortSaleMoney = (account: Account) =>
  account.positions.reduce((all, p) => all + (p.instrument.kind === 'share' && p.qty < -flat ? -p.qty * p.average : 0), 0);

/**
 * What waiting buys will take. Buying back a sold put or shorted shares frees the money held for
 * them, once each, the oldest order first.
 */
export function waitingBuyCost(account: Account) {
  const unreleased = new Map<string, number>();
  let total = 0;
  for (const order of account.waiting) {
    if (order.side !== 'buy') continue;
    const i = order.instrument;
    const key = keyOf(i);
    const cost = order.limit * order.qty * multiplierOf(i) + fee;
    const position = find(account, key);
    const short = Math.max(0, -(position?.qty ?? 0));
    const heldEach = i.kind === 'share' ? (position && short > flat ? position.average : 0) : i.right === 'put' ? i.strike * 100 : 0;
    const left = unreleased.get(key) ?? short;
    const released = Math.min(order.qty, left);
    unreleased.set(key, left - released);
    total += Math.max(0, cost - heldEach * released);
  }
  return total;
}

export function totalsOf(account: Account) {
  const aside = setAside(account);
  return { cash: account.cash, setAside: aside, freeCash: account.cash - aside - waitingBuyCost(account) - shortSaleMoney(account) };
}

export const freeShares = (account: Account, symbol: string) => {
  const share: Instrument = { kind: 'share', symbol };
  return held(account, share) - waitingQty(account.waiting, share, 'sell') - promisedShares(account, symbol);
};

/** How much of an option sale opens a sold position; 0 for anything else. */
export function openingContracts(account: Account, i: Instrument, side: Side, qty: number) {
  if (side !== 'sell' || i.kind !== 'option') return 0;
  const closable = Math.max(0, Math.max(0, held(account, i)) - waitingQty(account.waiting, i, 'sell'));
  return Math.max(0, qty - closable);
}

/** Whether the order can do nothing but shrink a position, counting waiting orders on the same side. */
export function onlyShrinks(account: Account, i: Instrument, side: Side, qty: number) {
  const position = held(account, i);
  const opposite = side === 'sell' ? position : -position;
  return qty <= Math.max(0, opposite - waitingQty(account.waiting, i, side)) + flat;
}

export interface Proposed {
  instrument: Instrument;
  side: Side;
  qty: number;
  /** Per share, as it would fill */
  price: number;
}

/**
 * The account if the order had filled completely. The premium of the part that opens a sold option
 * is not counted as cash.
 */
export function afterFill(account: Account, order: Proposed): Account {
  const i = order.instrument;
  const key = keyOf(i);
  const amount = round4(order.price) * multiplierOf(i);
  const counted = order.side === 'buy' ? order.qty : order.qty - openingContracts(account, i, order.side, order.qty);
  const position = find(account, key);
  const next = applyFill(position?.qty ?? 0, position?.average ?? 0, order.side === 'buy' ? order.qty : -order.qty, round4(order.price));
  const others = account.positions.filter((p) => keyOf(p.instrument) !== key);
  return {
    cash: account.cash + (order.side === 'buy' ? -amount * order.qty : amount * counted) - fee,
    positions: next.qty === 0 ? others : [...others, { instrument: i, qty: next.qty, average: next.average }],
    waiting: account.waiting,
  };
}
