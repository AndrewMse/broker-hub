/**
 * What the fills add up to, always in `seq` order: the account rebuilt, trades for the journal,
 * reopened positions and the history file. Ported from the older `journal.js` and `reopened.py`.
 * Pure.
 */
import { applyFill } from './book.ts';
import { instrumentName, keyOf, multiplierOf } from './instruments.ts';
import { splitInstrument } from './state.ts';
import type { Fill, Instrument, Note, Position, PracticeState, SplitRecord, StockTerms } from './types.ts';

type Event = { fill: Fill; split?: never } | { split: SplitRecord; fill?: never };

const seqOf = (e: Event) => (e.fill ?? e.split).seq;

export function events(state: Pick<PracticeState, 'fills' | 'splits'>): Event[] {
  const all: Event[] = [...state.fills.map((fill): Event => ({ fill })), ...state.splits.map((split): Event => ({ split }))];
  return all.sort((a, b) => seqOf(a) - seqOf(b));
}

/** Moves the entries of a split stock to their new keys. */
function rekey<T>(map: Map<string, T>, split: SplitRecord, instrumentOf: (value: T) => Instrument, adjust: (value: T, next: Instrument) => void) {
  const moved = [...map].filter(([, value]) => instrumentOf(value).symbol === split.symbol);
  for (const [key] of moved) map.delete(key);
  for (const [, value] of moved) {
    const next = splitInstrument(instrumentOf(value), split.ratio);
    adjust(value, next);
    map.set(keyOf(next), value);
  }
}

/** Cash and positions rebuilt from the starting cash. Must equal what is saved. */
export function rebuild(state: Pick<PracticeState, 'startingCash' | 'fills' | 'splits'>) {
  let cash = state.startingCash;
  const positions = new Map<string, Position>();
  /** What each fill's closed part made, by `seq` */
  const realized = new Map<number, number>();
  /** What was held of its instrument just before each fill, by `seq` */
  const held = new Map<number, number>();
  /** And the average price of it, where something was held */
  const average = new Map<number, number>();
  for (const { fill, split } of events(state)) {
    if (split) {
      rekey(positions, split, (p) => p.instrument, (p, next) => {
        p.instrument = next;
        p.qty *= split.ratio;
        p.average /= split.ratio;
      });
      continue;
    }
    const key = keyOf(fill.instrument);
    const signed = fill.side === 'buy' ? fill.qty : -fill.qty;
    const before = positions.get(key);
    held.set(fill.seq, before?.qty ?? 0);
    if (before) average.set(fill.seq, before.average);
    const next = applyFill(before?.qty ?? 0, before?.average ?? 0, signed, fill.price);
    if (next.qty === 0) positions.delete(key);
    else positions.set(key, { instrument: fill.instrument, qty: next.qty, average: next.average });
    cash += -signed * fill.price * multiplierOf(fill.instrument) - fill.fee;
    realized.set(fill.seq, next.realized * multiplierOf(fill.instrument));
  }
  return { cash, positions, realized, held, average };
}

/**
 * The day the stock's present holding began: the first fill since nothing of it was held. Splits up
 * to then were already in the price paid. Null when nothing is held.
 */
export function openedOn(state: Pick<PracticeState, 'fills' | 'splits'>, symbol: string): string | null {
  const held = new Map<string, { instrument: Instrument; qty: number }>();
  let since: string | null = null;
  const all = events(state);
  all.forEach(({ fill, split }, index) => {
    if (split) {
      if (split.symbol === symbol) rekey(held, split, (p) => p.instrument, (p, next) => {
        p.instrument = next;
        p.qty *= split.ratio;
      });
      return;
    }
    if (fill.instrument.symbol !== symbol) return;
    since ??= fill.effectiveOn;
    const key = keyOf(fill.instrument);
    const qty = (held.get(key)?.qty ?? 0) + (fill.side === 'buy' ? fill.qty : -fill.qty);
    if (Math.abs(qty) < 1e-9) held.delete(key);
    else held.set(key, { instrument: fill.instrument, qty });
    // The two halves of an assignment belong together: in between, nothing was given up
    if (!held.size && all[index + 1]?.fill?.link !== fill.link) since = null;
  });
  return since;
}

/** Splits up to this day are already in what is held, and are never applied again. */
export function appliedThrough(state: Pick<PracticeState, 'fills' | 'splits'>, terms: StockTerms) {
  const days = [terms.splitsThrough, openedOn(state, terms.symbol) ?? '', ...state.splits.filter((s) => s.symbol === terms.symbol).map((s) => s.date)];
  return days.sort().at(-1)!;
}

export interface Reopened {
  /** When the earlier position was closed */
  closedAt: string;
  /** What it made, after fees */
  closedResult: number;
  /** Both together so far, after fees */
  bankedResult: number;
  /** The price per share at which both together are worth nothing; null if no price above 0 does */
  breakEven: number | null;
}

const reopenWindowMs = 300_000;

interface Leg {
  instrument: Instrument;
  openedAt: string;
  result: number;
}

/** Open positions that were opened within five minutes of closing the same thing, by key. */
export function reopened(state: Pick<PracticeState, 'fills' | 'splits'>) {
  const open = new Map<string, Leg & { qty: number; average: number }>();
  const closed = new Map<string, Leg & { closedAt: string }>();
  for (const { fill, split } of events(state)) {
    if (split) {
      rekey(open, split, (l) => l.instrument, (l, next) => {
        l.instrument = next;
        l.qty *= split.ratio;
        l.average /= split.ratio;
      });
      rekey(closed, split, (l) => l.instrument, (l, next) => {
        l.instrument = next;
      });
      continue;
    }
    const key = keyOf(fill.instrument);
    const signed = fill.side === 'buy' ? fill.qty : -fill.qty;
    const leg = open.get(key);
    const next = applyFill(leg?.qty ?? 0, leg?.average ?? 0, signed, fill.price);
    const realized = next.realized * multiplierOf(fill.instrument);
    const ends = leg !== undefined && (next.qty === 0 || leg.qty > 0 !== next.qty > 0);
    // A fill that crosses zero pays its fee to both positions, by quantity
    const opensWith = !leg ? 1 : ends ? Math.abs(next.qty) / fill.qty : 0;
    if (leg) leg.result += realized - fill.fee * (1 - opensWith);
    if (ends) {
      closed.set(key, { instrument: fill.instrument, openedAt: leg.openedAt, result: leg.result, closedAt: fill.at });
      open.delete(key);
    }
    if (next.qty === 0) continue;
    const current = open.get(key);
    if (current) {
      current.qty = next.qty;
      current.average = next.average;
    } else {
      open.set(key, { instrument: fill.instrument, openedAt: fill.at, result: -fill.fee * opensWith, qty: next.qty, average: next.average });
    }
  }
  const pairs = new Map<string, Reopened>();
  for (const [key, leg] of open) {
    const earlier = closed.get(key);
    if (!earlier || Date.parse(leg.openedAt) - Date.parse(earlier.closedAt) > reopenWindowMs) continue;
    const banked = earlier.result + leg.result;
    const breakEven = leg.average - banked / (leg.qty * multiplierOf(leg.instrument));
    pairs.set(key, { closedAt: earlier.closedAt, closedResult: earlier.result, bankedResult: banked, breakEven: breakEven > 0 ? breakEven : null });
  }
  return pairs;
}

export interface Trade {
  /** Where its note is kept: `trade:<link of the fill that opened it>` */
  key: string;
  instrument: Instrument;
  /** Opened by selling */
  short: boolean;
  opened: string;
  closed: string | null;
  /** Everything that was opened */
  size: number;
  /** Still open, below zero when sold */
  qty: number;
  /** What the open part was paid for, fees included; below zero when sold */
  cost: number;
  /** What the closed part made, fees included */
  result: number;
  entries: string[];
  exits: string[];
  reason: string;
  note: string;
  /** What was noted on the orders that closed it */
  exitNote: string;
}

/** From opening a position until nothing is left of it, oldest first. */
export function trades(state: Pick<PracticeState, 'fills' | 'splits' | 'notes'>): Trade[] {
  const open = new Map<string, Trade>();
  const all: Trade[] = [];
  for (const { fill, split } of events(state)) {
    if (split) {
      rekey(open, split, (t) => t.instrument, (t, next) => {
        t.instrument = next;
        t.qty *= split.ratio;
        t.size *= split.ratio;
      });
      continue;
    }
    const key = keyOf(fill.instrument);
    const multiplier = multiplierOf(fill.instrument);
    let left = fill.side === 'buy' ? fill.qty : -fill.qty;
    let fee = fill.fee;
    let trade = open.get(key);
    if (trade && trade.qty * left < 0) {
      const closing = Math.min(Math.abs(left), Math.abs(trade.qty)) * Math.sign(left);
      const share = closing / left;
      const paid = trade.cost * (-closing / trade.qty);
      trade.result += -closing * fill.price * multiplier - fee * share - paid;
      trade.cost -= paid;
      trade.qty += closing;
      trade.exits.push(fill.link);
      left -= closing;
      fee -= fee * share;
      if (Math.abs(trade.qty) < 1e-9) {
        trade.qty = 0;
        trade.cost = 0;
        trade.closed = fill.at;
        open.delete(key);
        trade = undefined;
      }
    }
    if (Math.abs(left) < 1e-9) continue;
    if (!trade) {
      trade = {
        key: `trade:${fill.link}`,
        instrument: fill.instrument,
        short: left < 0,
        opened: fill.at,
        closed: null,
        size: 0,
        qty: 0,
        cost: 0,
        result: 0,
        entries: [],
        exits: [],
        reason: '',
        note: '',
        exitNote: '',
      };
      open.set(key, trade);
      all.push(trade);
    }
    trade.qty += left;
    trade.cost += left * fill.price * multiplier + fee;
    trade.size += Math.abs(left);
    if (!trade.entries.includes(fill.link)) trade.entries.push(fill.link);
  }
  return withNotes(all, state.notes);
}

/** The first note while opening counts. */
function withNotes(list: Trade[], notes: Note[]) {
  const by = new Map(notes.map((n) => [n.key, n]));
  // Assignment closes an option and can open shares under one id: a note belongs to what it opened
  const opened = new Map<string, Trade>();
  for (const trade of list) for (const id of trade.entries) opened.set(id, trade);
  for (const trade of list) {
    const key = trade.entries.map((id) => `trade:${id}`).find((k) => by.has(k)) ?? trade.key;
    const own = by.get(key);
    trade.key = key;
    trade.reason = own?.reason ?? '';
    trade.note = own?.note ?? '';
    trade.exitNote = [
      ...new Set(
        trade.exits
          .filter((id) => !opened.has(id) || opened.get(id) === trade)
          .map((id) => by.get(`trade:${id}`))
          .flatMap((n) => (n ? [n.reason || n.note] : [])),
      ),
    ].join(', ');
  }
  return list;
}

export interface ReasonResult {
  reason: string;
  count: number;
  won: number;
  total: number;
  average: number;
  /** As a fraction */
  rate: number;
  worst: number;
  /** Fewer than ten finished trades say little */
  few: boolean;
}

/** Per reason, finished trades only. Upper and lower case are the same reason. */
export function perReason(list: { reason: string; result: number; closed: string | null }[]): ReasonResult[] {
  const groups = new Map<string, { reason: string; count: number; won: number; total: number; worst: number }>();
  for (const trade of list) {
    if (!trade.closed) continue;
    const key = trade.reason.toLowerCase();
    const group = groups.get(key) ?? { reason: trade.reason, count: 0, won: 0, total: 0, worst: 0 };
    groups.set(key, group);
    group.count++;
    group.total += trade.result;
    if (trade.result > 0) group.won++;
    group.worst = Math.min(group.worst, trade.result);
  }
  return [...groups.values()].map((g) => ({ ...g, average: g.total / g.count, rate: g.won / g.count, few: g.count < 10 }));
}

// A leading =, +, - or @ would be read as a formula by a spreadsheet
const cell = (value: string) => `"${(/^[=+@-]/.test(value) ? `'${value}` : value).replace(/"/g, '""')}"`;
const sources = { order: 'Order', expiry: 'Expiry', assignment: 'Assignment', frozen: 'Closed after a split', stopped: 'Closed after trading stopped' };

/** Every buy and sell, oldest first, as a CSV file. Amounts are dollars; prices are per share. */
export function historyCsv(state: Pick<PracticeState, 'fills'>) {
  const rows = [...state.fills]
    .sort((a, b) => a.seq - b.seq)
    .map((f) =>
      [
        cell(f.effectiveOn),
        cell(f.at),
        cell(sources[f.source]),
        cell(f.side === 'buy' ? 'Buy' : 'Sell'),
        cell(instrumentName(f.instrument)),
        f.qty,
        f.price,
        Number((f.qty * f.price * multiplierOf(f.instrument)).toFixed(2)),
        f.fee,
        Number(f.realized.toFixed(2)),
      ].join(','),
    );
  return ['Date,Booked at,Kind,Buy or sell,What,Quantity,Price a share,Amount,Fee,Result before fees', ...rows].join('\n') + '\n';
}
