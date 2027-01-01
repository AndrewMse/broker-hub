import type { BrokerId } from '../api/types.ts';
import type { BookTrade } from './types.ts';

/** Which trades stand: copies of the same trade from two sources, and cancelled ones. Pure. */

/** A broker's line that takes an earlier trade back. */
export const isCancel = (t: Pick<BookTrade, 'id'>) => t.id.endsWith(':cancel');

/** Where a trade came from: a statement file and the connection can both list it. */
const fromFile = (t: BookTrade) => t.id.startsWith('csv:');
const near = (a: number, b: number) => Math.abs(a - b) <= 1e-6;
/** A file rounds the price it works out for a summed row */
const samePrice = (a: number, b: number) => Math.abs(a - b) <= Math.max(1e-4, Math.abs(a) * 5e-5);
const sum = <T>(list: T[], of: (x: T) => number) => list.reduce((s, x) => s + of(x), 0);
const size = (list: BookTrade[]) => sum(list, (t) => t.qty);
const value = (list: BookTrade[]) => sum(list, (t) => t.qty * t.price);
const sameTotals = (a: BookTrade[], b: BookTrade[]) => near(size(a), size(b)) && samePrice(value(a) / size(a), value(b) / size(b));

/** Seconds since midnight, null when only the day is known */
function clock(t: BookTrade) {
  const m = /T(\d\d):(\d\d):(\d\d)/.exec(t.at);
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : null;
}

/** "same": one and the same trade. "unsure": counted once, and shown to check. "other": two trades. */
type Verdict = 'same' | 'unsure' | 'other';

function judge(file: BookTrade[], connection: BookTrade[]): Verdict {
  if (!sameTotals(file, connection)) return 'other';
  const results = [file, connection].map((side) => (side.some((t) => t.realized === null) ? null : sum(side, (t) => t.realized!)));
  const agree = results[0] === null || results[1] === null ? null : Math.abs(results[0] - results[1]) <= 0.02 * Math.max(file.length, connection.length);

  const times = [file, connection].map((side) => side.map(clock));
  // A summed row carries the time of one of its parts, so it must fall within them
  const [few, many] = times[0].length <= times[1].length ? times : [times[1], times[0]];
  const known = times.flat().every((x) => x !== null);
  const within = known && few.every((x) => x! >= Math.min(...(many as number[])) - 60 && x! <= Math.max(...(many as number[])) + 60);
  if (!known || within) return agree === false ? 'unsure' : 'same';
  // Whole hours apart: the two clocks are set to different zones
  const zone = file.length === 1 && connection.length === 1 && (times[0][0]! - times[1][0]!) % 3600 === 0;
  if (agree === false) return 'other';
  return zone && agree ? 'same' : 'unsure';
}

/** Rows of one size at one price add up to `target`. Gives up rather than search for ever. */
function partsOf<T extends BookTrade>(target: T, rows: T[], verdict: Verdict): T[] | null {
  const sorted = [...rows].sort((a, b) => Math.abs(b.qty) - Math.abs(a.qty));
  const picked: T[] = [];
  let steps = 20_000;
  const search = (from: number, left: number): boolean => {
    for (let i = from; i < sorted.length && steps > 0; i++) {
      steps--;
      const next = left - Math.abs(sorted[i].qty);
      if (next < -1e-6) continue;
      picked.push(sorted[i]);
      if (Math.abs(next) <= 1e-6) {
        const [file, connection] = fromFile(target) ? [[target], picked] : [picked, [target]];
        if (picked.length > 1 && judge(file, connection) === verdict) return true;
      } else if (search(i + 1, next)) return true;
      picked.pop();
    }
    return false;
  };
  return search(0, Math.abs(target.qty)) ? picked : null;
}

export interface Unsure {
  broker: BrokerId;
  holding: string;
  /** The day, as the broker wrote it */
  on: string;
}

export interface Matched<T> {
  /** Rows another source's rows already stand for: not to be counted */
  copies: Set<T>;
  /** Those of `copies` that may not be copies after all */
  doubtful: Set<T>;
  /** For a row in a matched group, the other source's rows of that group */
  others: Map<T, T[]>;
  /** Where the two sources can't be squared */
  unsure: Unsure[];
}

/**
 * A statement and the connection can both list a trade, and a row of either can add up several of the
 * other's. Rows are matched by holding, direction, currency, day, time where known, quantity and
 * price. A matched group counts once, as the connection has it. Everything unmatched counts, unless a
 * bigger row may hold it: then only the bigger one does, and the day is shown to check.
 */
export function matchSources<T extends BookTrade>(trades: T[]): Matched<T> {
  const out: Matched<T> = { copies: new Set(), doubtful: new Set(), others: new Map(), unsure: [] };
  const groups = new Map<string, { file: T[]; connection: T[] }>();
  for (const t of trades) {
    const key = [t.broker, t.holding, t.at.slice(0, 10), Math.sign(t.qty), t.currency, isCancel(t)].join('|');
    const group = groups.get(key) ?? { file: [], connection: [] };
    (fromFile(t) ? group.file : group.connection).push(t);
    groups.set(key, group);
  }

  for (const group of groups.values()) {
    if (!group.file.length || !group.connection.length) continue;
    let { file, connection } = group;
    const note = () => {
      const t = group.file[0];
      if (!out.unsure.some((u) => u.broker === t.broker && u.holding === t.holding && u.on === t.at.slice(0, 10))) {
        out.unsure.push({ broker: t.broker, holding: t.holding, on: t.at.slice(0, 10) });
      }
    };
    const take = (f: T[], c: T[], verdict: Verdict) => {
      for (const t of f) {
        out.copies.add(t);
        if (verdict === 'unsure') out.doubtful.add(t);
        out.others.set(t, c);
      }
      for (const t of c) out.others.set(t, f);
      file = file.filter((t) => !f.includes(t));
      connection = connection.filter((t) => !c.includes(t));
      if (verdict === 'unsure') note();
    };

    for (const verdict of ['same', 'unsure'] as const) {
      // One row each
      for (const f of [...file]) {
        const found = connection.filter((c) => judge([f], [c]) === verdict);
        const gap = (c: T) => Math.abs((clock(f) ?? 0) - (clock(c) ?? 0));
        if (found.length) take([f], [found.sort((a, b) => gap(a) - gap(b))[0]], verdict);
      }
      // One row that adds up several
      for (const f of [...file].sort((a, b) => Math.abs(b.qty) - Math.abs(a.qty))) {
        const parts = partsOf(f, connection, verdict);
        if (parts) take([f], [...parts], verdict);
      }
      for (const c of [...connection].sort((a, b) => Math.abs(b.qty) - Math.abs(a.qty))) {
        const parts = partsOf(c, file, verdict);
        if (parts) take([...parts], [c], verdict);
      }
      // All that is left of both
      if (file.length && connection.length && judge(file, connection) === verdict) take([...file], [...connection], verdict);
    }

    if (!file.length || !connection.length) continue;
    note();
    // A bigger row at about the same time may be a total that holds the smaller ones
    const close = (a: T, b: T) => clock(a) === null || clock(b) === null || Math.abs(clock(a)! - clock(b)!) <= 3600;
    for (const [big, small] of [[file, connection], [connection, file]]) {
      for (const row of big) {
        if (out.copies.has(row)) continue;
        let room = Math.abs(row.qty);
        for (const part of small) {
          const qty = Math.abs(part.qty);
          if (out.copies.has(part) || qty >= Math.abs(row.qty) - 1e-6 || qty > room + 1e-6 || !close(row, part)) continue;
          room -= qty;
          out.copies.add(part);
          out.doubtful.add(part);
        }
      }
    }
  }
  return out;
}

/**
 * The trades without the cancelled ones: each cancellation goes together with the latest trade it
 * undoes, and with the other source's copies of both. A cancellation whose trade isn't there stays,
 * since only the broker knows what it changed. Pure.
 */
export function withoutCancelled<T extends BookTrade>(trades: T[]): T[] {
  if (!trades.some(isCancel)) return trades;
  const { copies, others } = matchSources(trades);
  const gone = new Set<T>();
  const drop = (t: T) => {
    gone.add(t);
    for (const other of others.get(t) ?? []) gone.add(other);
  };
  // The connection's first: a file's copy of one of its cancellations goes with it
  for (const cancel of trades.filter(isCancel).sort((a, b) => Number(copies.has(a)) - Number(copies.has(b)))) {
    if (gone.has(cancel)) continue;
    const undone = trades
      .filter(
        (t) =>
          !isCancel(t) && !gone.has(t) && !copies.has(t) && t.broker === cancel.broker && t.holding === cancel.holding && t.currency === cancel.currency &&
          near(t.qty, -cancel.qty) && near(t.price, cancel.price) && t.at.slice(0, 10) <= cancel.at.slice(0, 10),
      )
      // From the same source when it can be
      .sort((a, b) => Number(fromFile(b) === fromFile(cancel)) - Number(fromFile(a) === fromFile(cancel)) || b.at.localeCompare(a.at))[0];
    if (!undone) continue;
    drop(undone);
    drop(cancel);
  }
  return gone.size ? trades.filter((t) => !gone.has(t)) : trades;
}
