/**
 * Whether saved practice data is whole and consistent. Used when a copy is read and before every
 * write, so what is saved can always be restored. Pure.
 */
import { fee } from './book.ts';
import { isDay, isSymbol, keyOf, today, validInstrument } from './instruments.ts';
import { rebuild } from './replay.ts';
import { startingCashRange } from './state.ts';
import type { Fill, PracticeState } from './types.ts';

type Check = (value: unknown) => boolean;
const record = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const shape =
  (fields: Record<string, Check>): Check =>
  (v) =>
    record(v) && Object.keys(v).length === Object.keys(fields).length && Object.entries(fields).every(([k, check]) => Object.hasOwn(v, k) && check(v[k]));
const array =
  (check: Check): Check =>
  (v) =>
    Array.isArray(v) && v.every(check);
const oneOf =
  (...values: unknown[]): Check =>
  (v) =>
    values.includes(v);
const nullable =
  (check: Check): Check =>
  (v) =>
    v === null || check(v);
const string: Check = (v) => typeof v === 'string';
const text: Check = (v) => typeof v === 'string' && v.length > 0;
const bool: Check = (v) => typeof v === 'boolean';
const finite: Check = (v) => typeof v === 'number' && Number.isFinite(v);
const positive: Check = (v) => finite(v) && (v as number) > 0;
const nonNegative: Check = (v) => finite(v) && (v as number) >= 0;
const count: Check = (v) => Number.isSafeInteger(v) && (v as number) > 0;
const day: Check = isDay;
const moment: Check = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/.test(v) && Number.isFinite(Date.parse(v));

const instrument: Check = (v) => {
  if (!record(v)) return false;
  const kind = v.kind === 'share' ? shape({ kind: string, symbol: string }) : shape({ kind: string, symbol: string, right: string, strike: finite, expiry: day });
  return kind(v) && validInstrument(v as PracticeState['positions'][number]['instrument']);
};
const side = oneOf('buy', 'sell');
const orderFields = {
  id: text,
  instrument,
  side,
  qty: positive,
  limit: nullable(positive),
  closeOnly: bool,
  seenPrice: nullable(finite),
  reason: string,
};
const order = shape({
  ...orderFields,
  status: oneOf('pending', 'waiting', 'filled', 'refused', 'cancelled'),
  at: moment,
  problem: nullable(shape({ code: text, message: text })),
});
const fill = shape({
  seq: count,
  at: moment,
  effectiveOn: day,
  orderId: nullable(text),
  link: text,
  source: oneOf('order', 'expiry', 'assignment', 'frozen', 'stopped'),
  instrument,
  side,
  qty: positive,
  price: nonNegative,
  fee: nonNegative,
  realized: finite,
});
const limits = shape({
  on: bool,
  orderAmount: positive,
  positionQty: positive,
  dailyLoss: positive,
  stockShare: positive,
  invested: positive,
  direction: positive,
});
const state = shape({
  version: oneOf(1),
  startingCash: (v) => finite(v) && (v as number) >= startingCashRange.min && (v as number) <= startingCashRange.max,
  cash: finite,
  nextSeq: count,
  positions: array(shape({ instrument, qty: (v) => finite(v) && v !== 0, average: nonNegative })),
  stocks: array((v) => {
    if (!record(v)) return false;
    const terms = { symbol: isSymbol, splitsThrough: day, checkedOn: day, frozen: nullable(shape({ date: day, ratio: positive })) };
    return shape(Object.hasOwn(v, 'last') ? { ...terms, last: shape({ price: positive, at: moment }) } : terms)(v);
  }),
  orders: array(order),
  fills: array(fill),
  splits: array(shape({ seq: count, at: moment, symbol: isSymbol, date: day, ratio: positive })),
  rolls: array(shape({ id: text, buyId: text, sell: shape({ ...orderFields }), left: bool, at: moment })),
  notes: array(shape({ key: text, reason: (v) => string(v) && (v as string).length <= 40, note: (v) => string(v) && (v as string).length <= 1000 })),
  notices: array(shape({ id: text, at: moment, code: oneOf('cancelled', 'assigned', 'expired', 'split', 'frozen'), symbol: isSymbol, message: text })),
  totals: array(shape({ day, total: finite })),
  limits,
  paused: bool,
});

const unique = <T>(items: T[], key: (item: T) => unknown) => new Set(items.map(key)).size === items.length;
const near = (a: number, b: number) => Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a), Math.abs(b));
const sameMoney = (a: number, b: number) => Math.abs(a - b) <= 0.005;

/** The two halves of one assignment: the option closed at 0, and its shares at the strike. */
function assigned(pair: Fill[]) {
  const [option, shares] = pair;
  const i = option?.instrument;
  return (
    pair.length === 2 &&
    i.kind === 'option' &&
    option.side === 'buy' &&
    option.price === 0 &&
    shares.instrument.kind === 'share' &&
    shares.instrument.symbol === i.symbol &&
    shares.side === (i.right === 'put' ? 'buy' : 'sell') &&
    near(shares.qty, 100 * option.qty) &&
    shares.price === i.strike
  );
}

/**
 * Every fill is one the engine books: an order's own, exactly once, or one of the kinds without an
 * order. A filled order has its fill; any other order has none.
 */
function fillsMatch(s: PracticeState) {
  const orders = new Map(s.orders.map((o) => [o.id, o]));
  const booked = new Set<string>();
  const assignments = new Map<string, Fill[]>();
  for (const f of s.fills) {
    if (f.source === 'order') {
      const o = f.orderId === null ? undefined : orders.get(f.orderId);
      if (!o || o.status !== 'filled' || booked.has(o.id) || f.link !== o.id || f.fee !== fee) return false;
      if (keyOf(f.instrument) !== keyOf(o.instrument) || f.side !== o.side || f.qty !== o.qty) return false;
      booked.add(o.id);
      continue;
    }
    if (f.orderId !== null || f.fee !== 0) return false;
    if (f.source === 'expiry' && f.instrument.kind !== 'option') return false;
    if (f.source === 'assignment') assignments.set(f.link, [...(assignments.get(f.link) ?? []), f]);
  }
  return s.orders.every((o) => (o.status === 'filled') === booked.has(o.id)) && [...assignments.values()].every(assigned);
}

/** A roll's buy back is an order, and so is its sale once one was tried. */
function rollsMatch(s: PracticeState) {
  const orders = new Map(s.orders.map((o) => [o.id, o]));
  return s.rolls.every((r) => {
    const buy = orders.get(r.buyId);
    const sell = orders.get(r.sell.id);
    const symbol = r.sell.instrument.symbol;
    return (
      !!buy &&
      buy.side === 'buy' &&
      buy.closeOnly &&
      buy.instrument.kind === 'option' &&
      buy.instrument.symbol === symbol &&
      r.sell.side === 'sell' &&
      r.sell.instrument.kind === 'option' &&
      r.sell.id !== r.buyId &&
      // The saved sale and the order under its number are one and the same
      (!sell ||
        (keyOf(sell.instrument) === keyOf(r.sell.instrument) &&
          sell.side === r.sell.side &&
          sell.qty === r.sell.qty &&
          sell.limit === r.sell.limit &&
          sell.closeOnly === r.sell.closeOnly))
    );
  });
}

/** A price the engine could have closed at: no put above its strike, no share wildly above what was paid. */
function plausible(f: Fill, average: number | undefined) {
  const i = f.instrument;
  if (f.price > 1e7) return false;
  if (i.kind === 'option') return i.right === 'call' || f.price <= i.strike;
  // Any low price: shares can collapse to nearly nothing, and a worthless one is closed at 0. Only an
  // absurdly high one is refused.
  if (f.price === 0) return f.source === 'stopped';
  return average === undefined || f.price <= Math.max(average * 10_000, 1_000);
}

/**
 * Expiry and closing by hand only ever shrink what is held. The one fill without an order that may
 * open something is the shares of an assignment.
 */
function closesHold(s: PracticeState, rebuilt: ReturnType<typeof rebuild>) {
  return s.fills.every((f) => {
    if (f.source === 'order') return true;
    const shares = f.instrument.kind === 'share';
    // A sold put's shares are bought whatever was held before
    if (f.source === 'assignment' && shares && f.side === 'buy') return true;
    const before = rebuilt.held.get(f.seq)!;
    const closes = (f.side === 'sell' ? before : -before) >= f.qty - 1e-9;
    if (!closes) return false;
    if (f.source === 'assignment') return true;
    if (f.source === 'expiry' && f.effectiveOn !== (f.instrument.kind === 'option' ? f.instrument.expiry : '')) return false;
    return plausible(f, rebuilt.average.get(f.seq));
  });
}

/** New York's day at a moment. Days change on the hour, and every save asks about the whole history, so each hour is worked out once. */
const days = new Map<string, string>();
function dayOf(at: string) {
  const hour = at.slice(0, 13);
  const known = days.get(hour);
  if (known) return known;
  if (days.size > 5000) days.clear();
  const found = today(new Date(at));
  days.set(hour, found);
  return found;
}

/**
 * No date later than the engine could have written it: a fill or a split not after the day it was
 * booked, and a stock's terms not after its last check or the newest moment saved.
 */
function datesHold(s: PracticeState) {
  const last = [s.orders, s.fills, s.splits, s.rolls, s.notices].flatMap((list) => list.map((x) => x.at)).reduce((a, b) => (a > b ? a : b), '');
  const newest = last && dayOf(last);
  return (
    s.fills.every((f) => f.effectiveOn <= dayOf(f.at)) &&
    s.splits.every((x) => x.date <= dayOf(x.at)) &&
    s.stocks.every((t) => t.splitsThrough <= t.checkedOn && t.splitsThrough <= newest && (!t.frozen || t.frozen.date <= t.checkedOn))
  );
}

/** Every number handed out is below `nextSeq`, a notice's `n4` included. */
function numbersHold(s: PracticeState) {
  return (
    [...s.fills, ...s.splits].every((x) => x.seq < s.nextSeq) &&
    s.notices.every((n) => /^n[1-9]\d*$/.test(n.id) && Number(n.id.slice(1)) < s.nextSeq)
  );
}

export function checkState(value: unknown): value is PracticeState {
  if (!state(value)) return false;
  const s = value as PracticeState;
  const seqs = [...s.fills, ...s.splits].map((x) => x.seq);
  if (
    !unique(s.orders, (o) => o.id) ||
    !unique(seqs, (x) => x) ||
    !numbersHold(s) ||
    !datesHold(s) ||
    !unique(s.positions, (p) => keyOf(p.instrument)) ||
    !unique(s.stocks, (x) => x.symbol) ||
    !unique(s.rolls, (r) => r.id) ||
    !unique(s.notes, (n) => n.key) ||
    !unique(s.notices, (n) => n.id) ||
    !unique(s.totals, (t) => t.day)
  ) {
    return false;
  }
  if (s.positions.some((p) => !s.stocks.some((x) => x.symbol === p.instrument.symbol))) return false;
  if (s.orders.some((o) => o.status === 'waiting' && o.limit === null)) return false;
  if (!fillsMatch(s) || !rollsMatch(s)) return false;
  // A recorded split is in the figures already, so the stock's terms can't be from before it
  if (!unique(s.splits, (x) => `${x.symbol} ${x.date}`)) return false;
  if (s.stocks.some((t) => s.splits.some((x) => x.symbol === t.symbol && x.date > t.splitsThrough))) return false;
  // The books must follow from the fills
  const rebuilt = rebuild(s);
  return (
    closesHold(s, rebuilt) &&
    s.fills.every((f) => sameMoney(rebuilt.realized.get(f.seq)!, f.realized)) &&
    sameMoney(rebuilt.cash, s.cash) &&
    rebuilt.positions.size === s.positions.length &&
    s.positions.every((p) => {
      const other = rebuilt.positions.get(keyOf(p.instrument));
      return other !== undefined && near(other.qty, p.qty) && near(other.average, p.average);
    })
  );
}
