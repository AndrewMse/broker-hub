import type { BrokerId } from '../api/types.ts';
import type { BookTrade } from './types.ts';

/** Which trades stand: copies of the same trade from two sources, and cancelled ones. Pure. */

/** What the owner said about a flagged pair. It stops applying when a trade in the pair changes or goes. */
export interface Answer {
  key: string;
  same: boolean;
}

/** A broker's line that takes an earlier trade back. */
export const isCancel = (t: Pick<BookTrade, 'id'>) => t.id.endsWith(':cancel');

/** Where a trade came from: a statement file and the connection can both list it. */
export const fromFile = (t: Pick<BookTrade, 'id'>) => t.id.startsWith('csv:');
/**
 * The mark on a file row that may be a second listing of a trade saved before it: it is then compared
 * with file rows too. Rows of one file are otherwise all different trades.
 */
const marked = /:again(?=(:cancel)?$)/;
export const isMarked = (t: Pick<BookTrade, 'id'>) => marked.test(t.id);
export const unmarked = (id: string) => id.replace(marked, '');
export const markedId = (id: string) => (isCancel({ id }) ? `${unmarked(id).slice(0, -':cancel'.length)}:again:cancel` : `${unmarked(id)}:again`);
const dayOf = (t: Pick<BookTrade, 'at'>) => t.at.slice(0, 10);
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

export interface Unsure<T = BookTrade> {
  broker: BrokerId;
  holding: string;
  /** The first day of the pair, as the broker wrote it */
  on: string;
  /** Names the pair and its figures, for the owner's answer */
  key: string;
  rows: T[];
}

export interface Matched<T> {
  /** Rows another row already stands for: not to be counted */
  copies: Set<T>;
  /** Those of `copies` that may not be copies after all */
  doubtful: Set<T>;
  /** For a row in a matched group, the other rows of that group */
  others: Map<T, T[]>;
  /** Pairs that can't be squared, waiting for the owner */
  unsure: Unsure<T>[];
  /** Pairs the owner settled */
  answered: (Unsure<T> & { same: boolean })[];
}

/** `drop`: the rows that go if both sides are the same trade */
interface Found<T> {
  keep: T[];
  drop: T[];
}

const keyOf = (rows: BookTrade[]) =>
  rows
    .map((t) => [unmarked(t.id), t.at, t.qty, t.price, t.fee, t.currency, t.realized].join(','))
    .sort()
    .join(' ');

/** The same size at the same price, on the next day, a whole number of hours apart: two clocks */
function nextDay(a: BookTrade, b: BookTrade) {
  if (dayOf(a) === dayOf(b) || clock(a) === null || clock(b) === null || !sameTotals([a], [b])) return false;
  const apart = Math.abs(Date.parse(`${a.at.slice(0, 19)}Z`) - Date.parse(`${b.at.slice(0, 19)}Z`));
  return apart < 86_400_000 && apart % 3_600_000 === 0;
}

/**
 * A statement and the connection can both list a trade, and a row of either can add up several of the
 * other's. Rows are matched by holding, direction, currency, day, time where known, quantity and
 * price. A matched group counts once, as the connection has it. Everything unmatched counts, unless a
 * bigger row may hold it: then only the bigger one does, and the pair is shown to check. A marked file
 * row is compared with the other file rows too. The owner's answers settle pairs either way.
 */
export function matchSources<T extends BookTrade>(trades: T[], answers: Answer[] = []): Matched<T> {
  const out: Matched<T> = { copies: new Set(), doubtful: new Set(), others: new Map(), unsure: [], answered: [] };
  const found: Found<T>[] = [];
  const groups = new Map<string, T[]>();
  const kin = (t: T) => [t.broker, t.holding, Math.sign(t.qty), t.currency, isCancel(t)].join('|');
  for (const t of trades) {
    const key = `${kin(t)}|${dayOf(t)}`;
    const group = groups.get(key);
    if (group) group.push(t);
    else groups.set(key, [t]);
  }

  /** `keep` stands for `drop`; `doubtful`: the owner is asked */
  const take = (keep: T[], drop: T[], doubtful: boolean) => {
    for (const t of drop) {
      out.copies.add(t);
      if (doubtful) out.doubtful.add(t);
      out.others.set(t, keep);
    }
    for (const t of keep) out.others.set(t, [...(out.others.get(t) ?? []), ...drop]);
    if (doubtful) found.push({ keep, drop });
  };

  // A bigger row at about the same time may be a total that holds the smaller ones
  const close = (a: T, b: T) => clock(a) === null || clock(b) === null || Math.abs(clock(a)! - clock(b)!) <= 3600;
  const leftOver = (file: T[], other: T[]) => {
    const dropped: T[] = [];
    for (const [big, small] of [[file, other], [other, file]]) {
      for (const row of big) {
        if (out.copies.has(row)) continue;
        let room = Math.abs(row.qty);
        for (const part of small) {
          const qty = Math.abs(part.qty);
          if (out.copies.has(part) || qty >= Math.abs(row.qty) - 1e-6 || qty > room + 1e-6 || !close(row, part)) continue;
          room -= qty;
          out.copies.add(part);
          out.doubtful.add(part);
          dropped.push(part);
        }
      }
    }
    // With no row inside another, "the same" keeps the side with more
    const smaller = Math.abs(size(file)) <= Math.abs(size(other)) ? file : other;
    const drop = dropped.length ? dropped : smaller;
    found.push({ keep: [...file, ...other].filter((t) => !drop.includes(t)), drop });
  };

  for (const group of groups.values()) {
    let file = group.filter(fromFile);
    let connection = group.filter((t) => !fromFile(t));
    const settle = (f: T[], c: T[], verdict: Verdict) => {
      take(c, f, verdict === 'unsure');
      file = file.filter((t) => !f.includes(t));
      connection = connection.filter((t) => !c.includes(t));
    };

    if (file.length && connection.length) {
      for (const verdict of ['same', 'unsure'] as const) {
        // One row each
        for (const f of [...file]) {
          const matches = connection.filter((c) => judge([f], [c]) === verdict);
          const gap = (c: T) => Math.abs((clock(f) ?? 0) - (clock(c) ?? 0));
          if (matches.length) settle([f], [matches.sort((a, b) => gap(a) - gap(b))[0]], verdict);
        }
        // One row that adds up several
        for (const f of [...file].sort((a, b) => Math.abs(b.qty) - Math.abs(a.qty))) {
          const parts = partsOf(f, connection, verdict);
          if (parts) settle([f], [...parts], verdict);
        }
        for (const c of [...connection].sort((a, b) => Math.abs(b.qty) - Math.abs(a.qty))) {
          const parts = partsOf(c, file, verdict);
          if (parts) settle([...parts], [c], verdict);
        }
        // All that is left of both
        if (file.length && connection.length && judge(file, connection) === verdict) settle([...file], [...connection], verdict);
      }
      if (file.length && connection.length) leftOver(file, connection);
    }

    // Marked rows against everything else still counted: any likeness is a question
    const waiting = new Set(found.flatMap((p) => [...p.keep, ...p.drop]).filter(isMarked));
    let again = group.filter((t) => isMarked(t) && !out.copies.has(t) && !waiting.has(t));
    if (!again.length) continue;
    const rest = group.filter((t) => !isMarked(t) && !out.copies.has(t));
    const alike = (row: T, rows: T[]) => partsOf(row, rows, 'same') ?? partsOf(row, rows, 'unsure');
    for (const row of rest) {
      const parts = alike(row, again);
      if (!parts) continue;
      take([row], [...parts], true);
      again = again.filter((t) => !parts.includes(t));
    }
    again = again.filter((row) => {
      const one = rest.find((t) => judge([row], [t]) !== 'other');
      const parts = one ? [one] : alike(row, rest);
      if (parts) take([...parts], [row], true);
      return !parts;
    });
    const near = rest.filter((t) => again.some((row) => close(row, t)));
    if (near.length) leftOver(again, near);
  }

  // Two clocks can also put one trade on two days
  const inPair = new Set(found.flatMap((p) => [...p.keep, ...p.drop]));
  const kept = new Map<string, T[]>();
  for (const t of trades) {
    if (out.copies.has(t)) continue;
    const list = kept.get(kin(t));
    if (list) list.push(t);
    else kept.set(kin(t), [t]);
  }
  for (const list of kept.values()) {
    for (const row of list.filter(fromFile)) {
      if (out.others.has(row) || inPair.has(row) || out.copies.has(row)) continue;
      // Against the connection; a marked row also against an earlier file's. Only a marked row, known to be
      // a second listing of something, is set against a trade that already has its match.
      const other = list.find(
        (t) => (!fromFile(t) || (isMarked(row) && !isMarked(t))) && !out.copies.has(t) && (isMarked(row) || !out.others.has(t)) && nextDay(row, t),
      );
      if (other) take([other], [row], true);
    }
  }

  for (const { keep, drop } of found) {
    const rows = [...keep, ...drop];
    const key = keyOf(rows);
    const pair = { broker: rows[0].broker, holding: rows[0].holding, on: rows.map(dayOf).sort()[0], key, rows };
    const answer = answers.find((a) => a.key === key);
    if (!answer) {
      out.unsure.push(pair);
      continue;
    }
    out.answered.push({ ...pair, same: answer.same });
    for (const t of drop) {
      out.doubtful.delete(t);
      if (answer.same) {
        out.copies.add(t);
        out.others.set(t, keep);
      } else {
        out.copies.delete(t);
        out.others.delete(t);
      }
    }
    for (const t of keep) {
      const others = (out.others.get(t) ?? []).filter((o) => !drop.includes(o));
      out.others.set(t, answer.same ? [...others, ...drop] : others);
    }
  }
  return out;
}

/**
 * The trades without the cancelled ones: each cancellation goes together with the latest trade it
 * undoes, and with the other source's copies of both. A cancellation whose trade isn't there stays,
 * since only the broker knows what it changed. Pure.
 */
export function withoutCancelled<T extends BookTrade>(trades: T[], answers: Answer[] = []): T[] {
  if (!trades.some(isCancel)) return trades;
  const { copies, others } = matchSources(trades, answers);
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
