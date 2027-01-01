/**
 * The journal of real trades, and results over time for both journals. Pure.
 * The sale results are the tax code's; nothing is worked out from prices here.
 */
import type { BrokerId } from '../api/types.ts';
import { holdingName } from '../components/tax/presentation.ts';
import type { Result } from '../tax/trades.ts';

export const reasonLength = 40;
export const noteLength = 1000;

export interface RealNote {
  /** From `realKey`. Never a broker's trade id: a statement and the connection number a sale differently. */
  key: string;
  reason: string;
  note: string;
  /** What the trade was called when the note was saved, for when the trade is gone */
  name: string;
  on: string;
}

export interface RealTrade {
  key: string;
  broker: BrokerId;
  holding: string;
  name: string;
  on: string;
  currency: string;
  /** In `currency`. Null when any part of it isn't known. */
  amount: number | null;
  sales: number;
  /** `average`: on the average price paid. `broker`: the broker's own figure. */
  basis: 'average' | 'broker' | 'mixed';
  feeUnknown: boolean;
  reason: string;
  note: string;
}

/** What one thing made on one day. The same whichever source the sales came from. */
export const realKey = (r: { broker: BrokerId; holding: string; on: string; currency: string }) =>
  `real:${r.broker}|${r.holding}|${r.on}|${r.currency}`;

export interface Held {
  id: string;
  broker: BrokerId;
  code: string | null;
  name: string;
}

export function tradeName(broker: BrokerId, holding: string, held: Held[]) {
  const found = held.find((h) => h.broker === broker && h.id === holding);
  if (found) return found.code && found.code !== found.name ? `${found.code} · ${found.name}` : found.name;
  // A statement names a thing without a number by its code
  const code = /^ibkr:csv-([A-Z][A-Z0-9. -]*)$/.exec(holding)?.[1];
  return code ?? holdingName(holding, []);
}

/** One entry per thing, day and currency, newest first, and the notes that have no trade now. */
export function realJournal(results: Result[], held: Held[], notes: RealNote[]) {
  const byKey = new Map(notes.map((n) => [n.key, n]));
  const trades = new Map<string, RealTrade>();
  for (const r of results) {
    const key = realKey(r);
    const found = trades.get(key);
    if (!found) {
      trades.set(key, {
        key,
        broker: r.broker,
        holding: r.holding,
        name: tradeName(r.broker, r.holding, held),
        on: r.on,
        currency: r.currency,
        amount: r.amount,
        sales: 1,
        basis: r.basis,
        feeUnknown: r.feeUnknown,
        reason: byKey.get(key)?.reason ?? '',
        note: byKey.get(key)?.note ?? '',
      });
      continue;
    }
    found.amount = found.amount === null || r.amount === null ? null : found.amount + r.amount;
    found.sales += 1;
    if (found.basis !== r.basis) found.basis = 'mixed';
    found.feeUnknown ||= r.feeUnknown;
  }
  return {
    trades: [...trades.values()].sort((a, b) => b.on.localeCompare(a.on) || a.key.localeCompare(b.key)),
    orphans: notes.filter((n) => !trades.has(n.key)).sort((a, b) => b.on.localeCompare(a.on)),
  };
}

export interface Finished {
  /** The day it was finished */
  on: string;
  amount: number | null;
}

export interface Period {
  /** "2026-12" */
  month: string;
  /** Of the trades with a known result. Null when none is known. */
  total: number | null;
  count: number;
  /** Trades whose result isn't known, left out of `total` */
  unknown: number;
}

function add(into: Period, amount: number | null) {
  into.count += 1;
  if (amount === null) into.unknown += 1;
  else into.total = (into.total ?? 0) + amount;
}

/** What was made in each month, newest first, and in all. */
export function overTime(list: Finished[]) {
  const all: Period = { month: '', total: null, count: 0, unknown: 0 };
  const months = new Map<string, Period>();
  for (const t of list) {
    const month = t.on.slice(0, 7);
    const period = months.get(month) ?? { month, total: null, count: 0, unknown: 0 };
    months.set(month, period);
    add(period, t.amount);
    add(all, t.amount);
  }
  return { all, months: [...months.values()].sort((a, b) => b.month.localeCompare(a.month)) };
}

/** One list per currency: amounts in different currencies are never added together. */
export function byCurrency<T extends { currency: string }>(list: T[]) {
  const groups = new Map<string, T[]>();
  for (const item of list) groups.set(item.currency, [...(groups.get(item.currency) ?? []), item]);
  return [...groups].sort(([a], [b]) => a.localeCompare(b));
}
