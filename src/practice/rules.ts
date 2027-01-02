/**
 * Every check on one order, the same for the preview, for placing and for a waiting order about to
 * fill. Ported from the older `cover.py` and the risk service's `/check`. Pure.
 */
import { expiryMoment } from '../logic/options.ts';
import {
  afterFill,
  fee,
  freeShares,
  held,
  noise,
  onlyShrinks,
  openingContracts,
  promisedShares,
  round4,
  totalsOf,
  waitingQty,
  withSlippage,
  type Account,
  type Proposed,
} from './book.ts';
import { amountText, dayName, instrumentName, isWeekend, keyOf, moneyText, multiplierOf, quantityText, today, validInstrument } from './instruments.ts';
import { dataFor, fromFuture, oldSince, priceOf, sharePrice, worthless, worthOf, type Market, type StockData } from './market.ts';
import type { Code, OrderInput, PracticeState, Problem } from './types.ts';

export const problem = (code: Code, message: string): Problem => ({ code, message });

export const retryCodes: Code[] = ['noPrices', 'oldPrice', 'noEstimate', 'priceMoved', 'waitingForExpiry', 'split'];

const noPrices = (name: string) => problem('noPrices', `The price of ${name} couldn’t be reached. Nothing was placed; try again.`);

/** Why the price on file can't be traded at: from an earlier session, or stamped in the future. Null when it can. */
export function priceProblem(symbol: string, data: StockData, now: Date, nothing = 'Nothing was placed'): Problem | null {
  const since = oldSince(data, now);
  if (since) return problem('oldPrice', `The last price of ${symbol} is from ${dayName(since)}, too old to trade on. ${nothing}; try again later.`);
  return fromFuture(data, now)
    ? problem('oldPrice', `The price of ${symbol} is stamped later than your phone’s time. ${nothing}; check the time on your phone and try again.`)
    : null;
}

export const isExpired = (expiry: string, now: Date) => now.getTime() >= expiryMoment(expiry).getTime();

/** Whether anything held has expired and waits for its closing price: what it is worth isn't known. */
export const awaitingClose = (state: PracticeState, now: Date) =>
  state.positions.some((p) => p.instrument.kind === 'option' && isExpired(p.instrument.expiry, now));

/** Whether the stock still has an expired option waiting for its closing price. */
export const unsettled = (state: PracticeState, symbol: string, now: Date) =>
  state.positions.some((p) => p.instrument.symbol === symbol && p.instrument.kind === 'option' && isExpired(p.instrument.expiry, now));

/** What is wrong with the order as written, before looking at the account. */
export function shapeProblem(input: OrderInput): Problem | null {
  const bad = problem('badOrder', 'Check the order: something in it isn’t valid.');
  if (typeof input.id !== 'string' || !input.id.trim() || input.id.length > 100) return bad;
  if (!validInstrument(input.instrument) || (input.side !== 'buy' && input.side !== 'sell')) return bad;
  if (!(Number.isFinite(input.qty) && input.qty >= 1e-6 && input.qty <= 1e7)) return problem('badOrder', 'Enter how many, more than 0.');
  if (input.limit !== null && !(Number.isFinite(input.limit) && input.limit >= 0.0001 && input.limit <= 1e7)) {
    return problem('badOrder', 'Enter a price above 0.');
  }
  if (input.instrument.kind === 'option') {
    if (!Number.isInteger(input.qty)) return problem('wholeContracts', 'Options are traded in whole contracts.');
    if (isWeekend(input.instrument.expiry)) return problem('badOrder', 'Markets are shut at weekends. Pick a weekday for the expiry.');
  }
  return null;
}

/** The account as the cover rules see it: without pending orders, and without the order checked. */
export function accountOf(state: PracticeState, except?: string): Account {
  return {
    cash: state.cash,
    positions: state.positions,
    waiting: state.orders.flatMap((o) =>
      o.status === 'waiting' && o.id !== except ? [{ instrument: o.instrument, side: o.side, qty: o.qty, limit: o.limit! }] : [],
    ),
  };
}

/** Only the waiting orders confirmed before this one: what "counting waiting orders" means for it. */
function olderOnly(state: PracticeState, id: string): Account {
  const index = state.orders.findIndex((o) => o.id === id);
  return accountOf(index < 0 ? state : { ...state, orders: state.orders.slice(0, index) });
}

/** The cover rules: cash behind sold puts, shares behind sold calls, and no borrowing. */
function coverProblem(account: Account, order: Proposed, shrinks: boolean): Problem | null {
  const after = afterFill(account, order);
  const i = order.instrument;
  const opening = openingContracts(account, i, order.side, order.qty);
  const was = totalsOf(account);
  const would = totalsOf(after);

  // Closing something may overdraw, unless the money is spoken for by a sold put
  if ((would.setAside > noise || !shrinks) && would.freeCash < -noise && would.freeCash < was.freeCash - noise) {
    const free = moneyText(Math.max(0, was.freeCash));
    const drop = was.freeCash - would.freeCash;
    if (i.kind === 'option' && i.right === 'put' && opening > 0) {
      return problem('notEnoughCash', `Selling ${quantityText(i, opening)} sets aside ${moneyText(drop)}. You have ${free} free.`);
    }
    const cost = moneyText(order.side === 'buy' ? order.price * order.qty * multiplierOf(i) + fee : drop);
    return would.setAside > noise
      ? problem('cashSetAside', `This order costs ${cost}. You have ${free} that isn’t set aside for sold puts.`)
      : problem('notEnoughCash', `This order costs ${cost}. You have ${free} free.`);
  }

  const were = freeShares(account, i.symbol);
  const left = freeShares(after, i.symbol);
  if (promisedShares(after, i.symbol) > 0 && left < -1e-9 && left < were - 1e-9) {
    const free = amountText(Math.max(0, were));
    return i.kind === 'option'
      ? problem('notEnoughShares', `Selling ${quantityText(i, opening)} needs ${amountText(100 * opening)} ${i.symbol} shares. You have ${free} free.`)
      : problem('sharesPromised', `Selling ${amountText(order.qty)} ${i.symbol} would leave sold calls without shares. You can sell at most ${free}.`);
  }
  return null;
}

/** What closed positions made today in New York, before fees. An expiry booked late doesn't count. */
export function lossToday(state: PracticeState, now: Date) {
  const day = today(now);
  return state.fills.reduce((all, f) => (f.effectiveOn === day && today(new Date(f.at)) === day ? all - f.realized : all), 0);
}

/** Cash and every position's value at these prices. Null when a price is missing. */
export function valuesOf(state: PracticeState, market: Market, now: Date) {
  const values = new Map<string, number>();
  for (const p of state.positions) {
    const price = worthOf(state, market, p.instrument, now);
    if (price === null) return null;
    values.set(keyOf(p.instrument), p.qty * price * multiplierOf(p.instrument));
  }
  const all = [...values.values()];
  return {
    values,
    total: state.cash + all.reduce((s, v) => s + v, 0),
    gross: all.reduce((s, v) => s + Math.abs(v), 0),
    net: all.reduce((s, v) => s + v, 0),
  };
}

const percent = (fraction: number) => `${(fraction * 100).toFixed(1)}%`;

/** The safety limits and the pause. Not for orders that only shrink a position. */
function limitProblem(state: PracticeState, market: Market, order: Proposed, now: Date): Problem | null {
  if (state.paused) return problem('paused', 'Practice trading is paused. Only orders that close something you hold are accepted.');
  const limits = state.limits;
  if (!limits.on) return null;
  const i = order.instrument;
  const size = order.qty * order.price * multiplierOf(i);
  if (size > limits.orderAmount + noise) {
    return problem('orderTooBig', `This order is ${moneyText(size)}. Your limit for one order is ${moneyText(limits.orderAmount)}.`);
  }
  const holding = held(accountOf(state), i);
  const resulting = holding + (order.side === 'buy' ? order.qty : -order.qty);
  if (Math.abs(resulting) > limits.positionQty + 1e-9) {
    return problem(
      'positionTooBig',
      `You would have ${quantityText(i, Math.abs(resulting))}. Your limit is ${amountText(limits.positionQty)}.`,
    );
  }
  const loss = lossToday(state, now);
  if (loss > limits.dailyLoss + noise) {
    return problem('dailyLoss', `You lost ${moneyText(loss)} today, more than your limit of ${moneyText(limits.dailyLoss)}. Try again tomorrow.`);
  }
  const worth = valuesOf(state, market, now);
  if (!worth) return noPrices('something you hold');
  if (worth.total <= 0) return problem('noMoneyLeft', 'The practice account has nothing left. Start it again to carry on.');
  const before = worth.values.get(keyOf(i)) ?? 0;
  const after = resulting * order.price * multiplierOf(i);
  const share = Math.abs(after) / worth.total;
  const invested = (worth.gross - Math.abs(before) + Math.abs(after)) / worth.total;
  const direction = Math.abs(worth.net - before + after) / worth.total;
  if (share > limits.stockShare + 1e-9) {
    return problem('stockShare', `${instrumentName(i)} would be ${percent(share)} of your total. Your limit is ${percent(limits.stockShare)}.`);
  }
  if (invested > limits.invested + 1e-9) {
    return problem('totalInvested', `You would have ${percent(invested)} of your total invested. Your limit is ${percent(limits.invested)}.`);
  }
  if (direction > limits.direction + 1e-9) {
    return problem('oneDirection', `${percent(direction)} of your total would ride on prices going one way. Your limit is ${percent(limits.direction)}.`);
  }
  return null;
}

export interface Warning {
  code: 'assignmentAboveLimit' | 'assignmentUnknown';
  message: string;
  /** What share of the total the stock would become, as a fraction */
  share: number | null;
}

/** Selling a put: what the stock would become if every sold put on it were assigned. Warns, never refuses. */
function assignmentWarning(state: PracticeState, market: Market, order: Proposed, opening: number, now: Date): Warning | null {
  const i = order.instrument;
  if (i.kind !== 'option' || i.right !== 'put' || !opening || !state.limits.on) return null;
  const spot = sharePrice(state, market, i.symbol, now);
  const worth = valuesOf(state, market, now);
  if (spot === null || !worth || worth.total <= 0) {
    return { code: 'assignmentUnknown', message: 'It couldn’t be checked how big this stock would become if you were assigned.', share: null };
  }
  const shares = Math.max(0, held(accountOf(state), { kind: 'share', symbol: i.symbol }));
  const atStrikes = state.positions.reduce(
    (all, { instrument, qty }) =>
      instrument.kind === 'option' && instrument.right === 'put' && instrument.symbol === i.symbol && qty < 0 ? all - qty * 100 * instrument.strike : all,
    opening * 100 * i.strike,
  );
  const share = (shares * spot + atStrikes) / worth.total;
  if (share <= state.limits.stockShare) return null;
  return {
    code: 'assignmentAboveLimit',
    message: `If you are assigned, ${i.symbol} would be ${percent(share)} of your total, above your limit of ${percent(state.limits.stockShare)}. Selling only part of it may then be refused.`,
    share,
  };
}

export interface Preview {
  problem: Problem | null;
  /** The price per share now: send it back as `seenPrice` */
  price: number | null;
  /** What it would fill at: the limit, or now's price with 0.02% against you */
  fillPrice: number | null;
  /** quantity x fill price x multiplier, without the fee */
  amount: number | null;
  fee: number;
  /** Contracts that open a sold position */
  openingQty: number;
  /** Only closes something, so limits and the pause don't apply */
  shrinks: boolean;
  cash: number;
  setAside: number;
  setAsideAfter: number | null;
  freeCash: number;
  freeCashAfter: number | null;
  sharePrice: number | null;
  sharesHeld: number;
  /** Shares not promised to a sold call or a waiting sale */
  freeShares: number;
  warning: Warning | null;
}

const priceMoved = (seen: number | null, price: number, input: OrderInput) => {
  if (seen === null || !(seen > 0)) return true;
  if (input.instrument.kind === 'share') return Math.abs(price - seen) >= seen * 0.01 - 1e-9;
  const against = input.side === 'buy' ? price - seen : seen - price;
  return against > Math.max(seen * 0.05, 0.05) + 1e-9;
};

/** Everything about an order that hasn't been booked yet. Placing and the preview both use this. */
export function evaluate(state: PracticeState, market: Market, input: OrderInput, now: Date, confirming: boolean): Preview {
  const account = accountOf(state, input.id);
  const totals = totalsOf(account);
  const i = input.instrument;
  const result: Preview = {
    problem: shapeProblem({ ...input, id: input.id || 'preview' }),
    price: null,
    fillPrice: input.limit,
    amount: null,
    fee,
    openingQty: 0,
    shrinks: false,
    ...totals,
    setAsideAfter: null,
    freeCashAfter: null,
    sharePrice: null,
    sharesHeld: 0,
    freeShares: 0,
    warning: null,
  };
  if (result.problem) return result;
  const stop = (p: Problem) => ({ ...result, problem: p });

  result.sharesHeld = held(account, { kind: 'share', symbol: i.symbol });
  result.freeShares = freeShares(account, i.symbol);
  result.openingQty = openingContracts(account, i, input.side, input.qty);
  result.shrinks = onlyShrinks(account, i, input.side, input.qty);

  if (i.kind === 'option' && isExpired(i.expiry, now)) return stop(problem('expired', `${instrumentName(i)} has expired.`));
  if (state.stocks.find((s) => s.symbol === i.symbol)?.frozen) {
    return stop(problem('frozen', `${i.symbol} is frozen after a split that couldn’t be applied. Close it to trade it again.`));
  }
  const raw = market.stocks.get(i.symbol);
  if (raw === 'unknown') return stop(problem('unknownStock', `There is no stock with the code ${i.symbol}.`));
  const data = dataFor(market, i.symbol);
  if (!data) return stop(noPrices(i.symbol));
  if (!data.supported && !state.positions.some((p) => p.instrument.symbol === i.symbol)) {
    return stop(problem('notSupported', 'Practice trading has US shares, funds and their options, priced in dollars.'));
  }
  if (unsettled(state, i.symbol, now)) {
    return stop(problem('waitingForExpiry', `An ${i.symbol} option has expired and its closing price isn’t known yet. Try again once it is settled.`));
  }
  if (worthless(state, market, i.symbol, now)) {
    return stop(problem('noPrices', `${i.symbol} is priced below $0.0001 a share, too little to trade. Nothing was placed.`));
  }
  result.sharePrice = sharePrice(state, market, i.symbol, now);
  result.price = priceOf(state, market, i, now);
  if (result.price === null) {
    return stop(
      result.sharePrice === null
        ? noPrices(i.symbol)
        : problem('noEstimate', `${i.symbol} hasn’t enough price history to estimate an option price.`),
    );
  }
  const unusable = priceProblem(i.symbol, data, now);
  if (unusable) return stop(unusable);
  result.fillPrice = input.limit ?? withSlippage(result.price, input.side);
  result.amount = input.qty * result.fillPrice * multiplierOf(i);
  const order: Proposed = { instrument: i, side: input.side, qty: input.qty, price: round4(result.fillPrice) };
  const after = totalsOf(afterFill(account, order));
  result.setAsideAfter = after.setAside;
  result.freeCashAfter = after.freeCash;
  result.warning = assignmentWarning(state, market, order, result.openingQty, now);

  if (confirming && input.limit === null && priceMoved(input.seenPrice, result.price, input)) {
    return stop(
      problem('priceMoved', `The price is now ${moneyText(result.price)} a share. Check the order and confirm it again.`),
    );
  }
  if (input.closeOnly) {
    const position = held(account, i);
    const most = Math.max(0, (input.side === 'sell' ? position : -position) - waitingQty(account.waiting, i, input.side));
    if (input.qty > most + 1e-9) {
      return stop(problem('moreThanHeld', most > 0 ? `Only ${quantityText(i, most)} can be closed.` : `There is nothing left of ${instrumentName(i)} to close.`));
    }
  }
  const refused = coverProblem(account, order, result.shrinks) ?? (result.shrinks ? null : limitProblem(state, market, order, now));
  return refused ? stop(refused) : result;
}

/** What to do with a waiting order whose price has been reached. */
export function checkWaiting(state: PracticeState, market: Market, id: string, price: number, now: Date): 'fill' | 'hold' | Problem {
  const order = state.orders.find((o) => o.id === id)!;
  const i = order.instrument;
  const data = dataFor(market, i.symbol);
  if (!data || priceProblem(i.symbol, data, now)) return 'hold';
  const account = accountOf(state, id);
  const older = olderOnly(state, id);
  const shrinks = onlyShrinks(older, i, order.side, order.qty);
  if (state.paused && !shrinks) return 'hold';
  const proposed: Proposed = { instrument: i, side: order.side, qty: order.qty, price: round4(price) };
  const opening = openingContracts(account, i, order.side, order.qty);
  if (Math.abs(opening - Math.round(opening)) > 1e-9) return problem('wholeContracts', 'Options are traded in whole contracts.');
  if (order.closeOnly) {
    const position = held(older, i);
    const most = (order.side === 'sell' ? position : -position) - waitingQty(older.waiting, i, order.side);
    if (order.qty > most + 1e-9) return problem('moreThanHeld', 'There is no longer enough to close.');
  }
  const refused = coverProblem(account, proposed, shrinks) ?? (shrinks ? null : limitProblem({ ...state, orders: state.orders.filter((o) => o.id !== id) }, market, proposed, now));
  if (!refused) return 'fill';
  return retryCodes.includes(refused.code) ? 'hold' : refused;
}

export const describeOrder = (o: { side: string; qty: number; instrument: OrderInput['instrument'] }) =>
  `${o.side === 'buy' ? 'buy' : 'sell'} ${quantityText(o.instrument, o.qty)}`;
