/**
 * Whether saved practice data is whole and consistent. Used when a copy is read and before every
 * write, so what is saved can always be restored. Pure.
 */
import { isDay, isSymbol, keyOf, validInstrument } from './instruments.ts';
import { rebuild } from './replay.ts';
import { startingCashRange } from './state.ts';
import type { PracticeState } from './types.ts';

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
  source: oneOf('order', 'expiry', 'assignment', 'frozen'),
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
  stocks: array(shape({ symbol: isSymbol, splitsThrough: day, checkedOn: day, frozen: nullable(shape({ date: day, ratio: positive })) })),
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

export function checkState(value: unknown): value is PracticeState {
  if (!state(value)) return false;
  const s = value as PracticeState;
  const seqs = [...s.fills, ...s.splits].map((x) => x.seq);
  if (
    !unique(s.orders, (o) => o.id) ||
    !unique(seqs, (x) => x) ||
    seqs.some((x) => x >= s.nextSeq) ||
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
  // The books must follow from the fills
  const rebuilt = rebuild(s);
  return (
    near(rebuilt.cash, s.cash) &&
    rebuilt.positions.size === s.positions.length &&
    s.positions.every((p) => {
      const other = rebuilt.positions.get(keyOf(p.instrument));
      return other !== undefined && near(other.qty, p.qty) && near(other.average, p.average);
    })
  );
}
