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
  const zone = few.length === 1 && many.some((x) => (x! - few[0]!) % 3600 === 0);
  if (agree === false) return 'other';
  return zone && agree ? 'same' : 'unsure';
}

/** Rows that add up to `target` in size, and pass `fits`. Gives up rather than search for ever. */
function addingUp<T extends BookTrade>(target: T, rows: T[], fits: (picked: T[]) => boolean): T[] | null {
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
        if (picked.length > 1 && fits(picked)) return true;
      } else if (search(i + 1, next)) return true;
      picked.pop();
    }
    return false;
  };
  return search(0, Math.abs(target.qty)) ? picked : null;
}

const partsOf = <T extends BookTrade>(target: T, rows: T[], verdict: Verdict) =>
  addingUp(target, rows, (picked) => (fromFile(target) ? judge([target], picked) : judge(picked, [target])) === verdict);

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

const hour = 3600;
/** Seconds from `a` to `b`, null when a time isn't known */
const between = (a: BookTrade, b: BookTrade) =>
  clock(a) === null || clock(b) === null ? null : (Date.parse(`${b.at.slice(0, 19)}Z`) - Date.parse(`${a.at.slice(0, 19)}Z`)) / 1000;

/**
 * The rows that may be `row` on a neighbouring day: two clocks can put one trade on two days, whole
 * hours apart, give or take a minute. One row, or several that add up to it.
 */
function acrossDays<T extends BookTrade>(row: T, rows: T[]): T[] | null {
  const near = rows.flatMap((t) => {
    const apart = between(row, t);
    return apart !== null && Math.abs(apart) <= 24 * hour + 60 ? [{ t, apart }] : [];
  });
  const hoursOf = (apart: number) => Math.round(apart / hour);
  const whole = (apart: number) => Math.abs(apart - hoursOf(apart) * hour) <= 60;
  const one = near.find(({ t, apart }) => whole(apart) && dayOf(t) !== dayOf(row) && sameTotals([row], [t]));
  if (one) return [one.t];
  for (const hours of new Set(near.filter((n) => whole(n.apart)).map((n) => hoursOf(n.apart)))) {
    // The parts of one order can be filled over some time
    const parts = near.filter((n) => Math.abs(n.apart - hours * hour) <= hour).map((n) => n.t);
    const found = addingUp(row, parts, (picked) => picked.some((t) => dayOf(t) !== dayOf(row)) && picked.some((t) => whole(between(row, t)!)) && sameTotals([row], picked));
    if (found) return [...found];
  }
  return null;
}

const daysApart = (a: BookTrade, b: BookTrade) => Math.abs(Date.parse(dayOf(a)) - Date.parse(dayOf(b))) / 86_400_000;

/**
 * Rows of both sides that follow each other and add up to the same, with no single row that holds the
 * others: 44 and 3 here, 40 and 7 there. The two clocks are whole hours apart, give or take a minute, and
 * put at least one row on another day, unless `anyDay`. Without times, neighbouring days are all there is to go by.
 */
function sameRun<T extends BookTrade>(one: T[], two: T[], anyDay = false): [T[], T[]] | null {
  const dayNumber = (t: T) => Date.parse(dayOf(t)) / 86_400_000;
  // Only rows with one of the other side within a day
  const inOrder = (rows: T[], others: T[]) => {
    const days = new Set(others.map(dayNumber).flatMap((d) => [d - 1, d, d + 1]));
    return rows.filter((t) => days.has(dayNumber(t))).sort((a, b) => a.at.localeCompare(b.at));
  };
  const [a, b] = [inOrder(one, two), inOrder(two, one)];
  for (let i = 0; i < a.length; i++) {
    for (let j = 0; j < b.length; j++) {
      const apart = between(a[i], b[j]);
      const shift = apart === null ? null : Math.round(apart / hour) * hour;
      if (apart === null ? daysApart(a[i], b[j]) > 1 : Math.abs(apart - shift!) > 60 || Math.abs(shift!) > 24 * hour) continue;
      const near = (t: T, from: T) => (shift === null ? daysApart(t, from) <= 1 : clock(t) !== null && Math.abs(between(from, t)!) <= hour);
      const [left, right] = [[a[i]], [b[j]]];
      for (;;) {
        if (sameTotals(left, right)) {
          // The last rows belong together as the first ones do
          const ends = shift === null ? 0 : between(left.at(-1)!, right.at(-1)!)! - shift;
          const days = (rows: T[]) => [...new Set(rows.map(dayOf))].join();
          if (Math.abs(ends) <= 60 && (anyDay || days(left) !== days(right))) return [left, right];
        }
        const short = Math.abs(size(left)) <= Math.abs(size(right)) ? left : right;
        const next = short === left ? a[i + left.length] : b[j + right.length];
        if (!next || !near(next, short[0])) break;
        short.push(next);
      }
    }
  }
  return null;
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

  const waitingFor = new Map<T[], { file: T[]; connection: T[] }>();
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
    }
    waitingFor.set(group, { file, connection });
  }

  const kinOf = new Map<string, T[]>();
  for (const t of trades) {
    const list = kinOf.get(kin(t));
    if (list) list.push(t);
    else kinOf.set(kin(t), [t]);
  }
  for (const list of kinOf.values()) {
    if (!list.some(fromFile) || list.every(fromFile)) continue;
    const free = (t: T) => !out.copies.has(t) && !out.others.has(t);
    for (const row of list) {
      if (!free(row)) continue;
      const found = acrossDays(row, list.filter((t) => free(t) && fromFile(t) !== fromFile(row)));
      if (!found) continue;
      if (fromFile(row)) take(found, [row], true);
      else take([row], found, true);
    }
    for (;;) {
      const run = sameRun(list.filter((t) => free(t) && fromFile(t)), list.filter((t) => free(t) && !fromFile(t)));
      if (!run) break;
      take(run[1], run[0], true);
    }
  }

  for (const [group, left] of waitingFor) {
    const free = (t: T) => !out.copies.has(t) && !out.others.has(t);
    const [file, connection] = [left.file.filter(free), left.connection.filter(free)];
    if (file.length && connection.length) leftOver(file, connection);

    // Marked rows, known to be a second listing of something, against everything else still counted, its match
    // or not: any likeness is a question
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
    // Two clocks can have put the parts on two days
    again = again.filter((row) => {
      const parts = acrossDays(row, kinOf.get(kin(row))!.filter((t) => !isMarked(t) && !out.copies.has(t)));
      if (parts) take(parts, [row], true);
      return !parts;
    });
    for (;;) {
      const run = again.length ? sameRun(again, kinOf.get(kin(again[0]))!.filter((t) => !isMarked(t) && !out.copies.has(t)), true) : null;
      if (!run) break;
      take(run[1], run[0], true);
      again = again.filter((t) => !run[0].includes(t));
    }
    const near = rest.filter((t) => again.some((row) => close(row, t)));
    if (near.length) leftOver(again, near);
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

/** Not later, as far as is known: the day alone counts when a time is missing */
function notAfter(a: BookTrade, b: BookTrade) {
  if (dayOf(a) !== dayOf(b)) return dayOf(a) < dayOf(b);
  return clock(a) === null || clock(b) === null || clock(a)! <= clock(b)!;
}

/** A cancellation that can't be tied to one trade, with the trades it may be about */
export interface UnclearCancel<T = BookTrade> {
  cancel: T;
  maybe: T[];
}

/**
 * Remove each cancellation, the trade it undoes, and confirmed copies of both. Match by number first
 * so a cancellation without a number can't take that trade. Other matches use the size, price, result,
 * fee and time. `unclear` records cancellations without a clear target. A row that may only be a copy of
 * one that went stays, and `asked` has the question about it, which can't be found again without the row
 * that went. `answered`: such questions once settled, so that the answer can be taken back.
 * `either` records holdings, as `broker|holding`, where choosing one of several like trades can still
 * affect the average price.
 */
export function settleCancelled<T extends BookTrade>(trades: T[], answers: Answer[] = []): { standing: T[]; unclear: UnclearCancel<T>[]; either: Set<string>; asked: Unsure<T>[]; answered: Matched<T>['answered'] } {
  if (!trades.some(isCancel)) return { standing: trades, unclear: [], either: new Set(), asked: [], answered: [] };
  const { copies, others, unsure, answered } = matchSources(trades, answers);
  const questions = new Map<T, Unsure<T>[]>();
  for (const pair of unsure) {
    for (const row of pair.rows) {
      const list = questions.get(row);
      if (list) list.push(pair);
      else questions.set(row, [pair]);
    }
  }
  const gone = new Set<T>();
  const either = new Set<string>();
  const possibleCopies = new Map<T, Set<T>>();
  const possibleCancels = new Set<T>();
  const drop = (cancel: T, undone: T) => {
    const maybe = new Set<T>();
    for (const t of [cancel, undone]) {
      gone.add(t);
      const doubtful = new Set((questions.get(t) ?? []).flatMap((pair) => pair.rows));
      doubtful.delete(t);
      for (const other of others.get(t) ?? []) {
        if (!doubtful.has(other)) gone.add(other);
      }
      for (const row of doubtful) {
        maybe.add(row);
        if (isCancel(row)) possibleCancels.add(row);
      }
    }
    if (maybe.size) possibleCopies.set(cancel, maybe);
  };
  const number = (t: T) => unmarked(t.id).replace(/:cancel$/, '');
  const alike = (cancel: T) =>
    trades.filter(
      (t) => !isCancel(t) && !gone.has(t) && t.broker === cancel.broker && t.holding === cancel.holding && t.currency === cancel.currency && near(t.qty, -cancel.qty) && near(t.price, cancel.price),
    );
  // The connection's first: a file's copy of one of its cancellations goes with it
  const cancels = trades.filter(isCancel).sort((a, b) => Number(copies.has(a)) - Number(copies.has(b)));
  for (const cancel of cancels) {
    const undone = gone.has(cancel) ? undefined : alike(cancel).find((t) => number(t) === number(cancel));
    if (!undone) continue;
    drop(cancel, undone);
  }

  const says = (x: number | null): x is number => x !== null && Math.abs(x) > 0.005;
  /** The trades it may be about, the nearest first */
  const choices = (cancel: T) => {
    const own = (t: T) => fromFile(t) === fromFile(cancel);
    let left = alike(cancel).filter((t) => (own(t) || !copies.has(t)) && notAfter(t, cancel));
    if (says(cancel.realized)) left = left.filter((t) => t.realized === null || Math.abs(t.realized + cancel.realized!) <= 0.02);
    // What only some of them have in common with it tells them apart
    for (const fits of [
      (t: T) => says(cancel.realized) && t.realized !== null,
      (t: T) => says(cancel.fee) && t.fee !== null && Math.abs(t.fee + cancel.fee) <= 0.005,
      (t: T) => clock(t) !== null && t.at === cancel.at,
      own,
    ]) {
      const some = left.filter(fits);
      if (some.length) left = some;
    }
    return left.sort((a, b) => b.at.localeCompare(a.at));
  };
  /** Whichever of them goes, the broker's own results stay the same */
  const equal = (list: T[]) => {
    const [first] = list;
    const same = (a: number | null, b: number | null) => a === b || (a !== null && b !== null && Math.abs(a - b) <= 0.005);
    // Sales of the last days of a year can count in the next one
    const time = (t: T) => (t.at.slice(5, 7) === '12' ? dayOf(t) : t.at.slice(0, 4));
    return list.every((t) => same(t.realized, first.realized) && same(t.fee, first.fee) && time(t) === time(first));
  };
  // A possible copy of a settled cancellation cannot cancel a second trade without its own number.
  // Settling one cancellation can leave a single choice for another.
  const ready = (c: T) => !gone.has(c) && !possibleCancels.has(c);
  let waiting = cancels.filter(ready);
  for (let before = -1; waiting.length && waiting.length !== before; ) {
    before = waiting.length;
    for (const cancel of waiting) {
      if (!ready(cancel)) continue;
      const left = choices(cancel);
      // As many cancellations as trades: all of them go
      const rivals = waiting.filter((c) => ready(c) && !copies.has(c) && near(c.qty, cancel.qty) && near(c.price, cancel.price) && c.holding === cancel.holding);
      const sets = rivals.length === left.length && rivals.every((c) => { const list = choices(c); return list.length === left.length && list.every((t) => left.includes(t)); });
      if (!left.length || !(sets || equal(left))) continue;
      if (!sets && left.some((t) => t.at !== left[0].at)) either.add(`${cancel.broker}|${cancel.holding}`);
      drop(cancel, left[0]);
    }
    waiting = waiting.filter(ready);
  }
  // When the other source has a cancellation of its own for the trade, nothing is left whatever the answer
  for (const rows of possibleCopies.values()) {
    for (const cancel of [...rows].filter((t) => isCancel(t) && !gone.has(t))) {
      const own = alike(cancel).find((t) => rows.has(t) && fromFile(t) === fromFile(cancel) && notAfter(t, cancel));
      if (own) for (const t of [cancel, own]) gone.add(t);
    }
  }
  const halfGone = (pair: Unsure<T>) => pair.rows.some((t) => gone.has(t));
  return {
    standing: gone.size ? trades.filter((t) => !gone.has(t)) : trades,
    unclear: waiting.filter((c) => !copies.has(c)).map((cancel) => ({ cancel, maybe: alike(cancel).filter((t) => notAfter(t, cancel)) })),
    either,
    asked: unsure.filter((pair) => halfGone(pair) && pair.rows.some((t) => !gone.has(t))),
    answered: answered.filter(halfGone),
  };
}

export const withoutCancelled = <T extends BookTrade>(trades: T[], answers: Answer[] = []): T[] => settleCancelled(trades, answers).standing;
