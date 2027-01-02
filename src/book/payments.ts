import type { BookDividend, PaymentRow } from './types.ts';

/** Puts what a report lists for a dividend together with what is saved of it. Pure. */

const cents = (x: number) => Math.round(x * 1e8) / 1e8;
const near = (a: number, b: number) => Math.abs(a - b) < 0.005;
const always = { from: '', to: '9999-12-31' };
const sum = (rows: PaymentRow[], of: 'gross' | 'withheld') => cents(rows.reduce((s, r) => s + r[of], 0));
const sameSum = (a: PaymentRow[], b: PaymentRow[]) => near(sum(a, 'gross'), sum(b, 'gross')) && near(sum(a, 'withheld'), sum(b, 'withheld'));

/** The days a row can have been booked on */
const window = (r: PaymentRow) => (r.on ? { from: r.on, to: r.on } : { from: r.from, to: r.to });
const within = (a: { from: string; to: string }, b: { from: string; to: string }) => a.from >= b.from && a.to <= b.to;

/** Saved before the rows were kept: one row for the payment and one for the tax, booked no one knows when */
const unknownRows = (d: BookDividend): PaymentRow[] =>
  [{ gross: d.gross, withheld: 0, ...always }, { gross: 0, withheld: d.withheld, ...always }].filter((r) => r.gross || r.withheld);

const totalled = (d: BookDividend, rows: PaymentRow[], unsure: boolean): BookDividend => {
  const { unsure: _, ...rest } = d;
  return { ...rest, gross: sum(rows, 'gross'), withheld: sum(rows, 'withheld'), rows, ...(unsure && { unsure }) };
};

/**
 * A later report may list only a correction of a dividend, such as its tax given back and taken again at
 * another rate. Rows the saved dividend already has change nothing, and the others are added to it. A
 * report that covers the day of the payment lists all of it, so the connection's newest one stands.
 * `unsure`: the saved rows don't tell whether a row was counted before.
 */
export function mergePayment(old: BookDividend | undefined, next: BookDividend, from: 'connection' | 'file'): BookDividend {
  if (!old) return next;
  if (!next.rows) {
    if (next.gross || !old.gross) return next;
    const added = unknownRows(next);
    const saved = old.rows ?? unknownRows(old);
    if (old.unsure && added.every((a) => saved.some((s) => s.from === '' && near(s.gross, a.gross) && near(s.withheld, a.withheld)))) return old;
    return totalled(old, [...saved, ...added], true);
  }

  // Every account of a report has its own dates. These are the days all of them cover.
  const report = { from: next.rows.map((r) => r.from).sort().at(-1) ?? '', to: next.rows.map((r) => r.to).sort()[0] ?? '' };
  const day = { from: old.paidOn, to: old.paidOn };
  const lists = within(day, report);
  const saved = old.rows ?? unknownRows(old);
  const unknown = (r: PaymentRow) => r.from === '' && r.to === always.to && !r.on;

  let doubt = false;
  const left = new Set(saved);
  const kept: PaymentRow[] = [];
  const fresh: PaymentRow[] = [];
  for (const row of next.rows) {
    const mine = window(row);
    const found = [...left]
      .filter((s) => {
        if (!near(s.gross, row.gross) || !near(s.withheld, row.withheld)) return false;
        // Rows booked after the payment can't be the payment itself
        if (unknown(s)) return lists;
        return window(s).from <= mine.to && window(s).to >= mine.from;
      })
      .sort((a, b) => Number(within(window(b), mine)) - Number(within(window(a), mine)))[0];
    if (!found) {
      fresh.push(row);
      continue;
    }
    left.delete(found);
    const its = window(found);
    // Two reports that overlap in part, only one with the payment itself: it may be another row of the same amount
    if (!unknown(found) && !within(its, mine) && !within(mine, its) && within(day, its) !== within(day, mine)) doubt = true;
    const on = found.on ?? row.on;
    const narrow = { from: its.from > mine.from ? its.from : mine.from, to: its.to < mine.to ? its.to : mine.to };
    kept.push({ gross: found.gross, withheld: found.withheld, ...(on ? { from: row.from, to: row.to, on } : narrow) });
  }

  // Saved rows this report should have listed too
  const gone = [...left].filter((s) => (unknown(s) ? lists : within(window(s), report)));
  const others = [...left].filter((s) => !gone.includes(s));
  const named = from === 'connection' && next.gross ? { ...next, country: next.country ?? old.country } : old;
  if (gone.length) {
    // The same money in fewer or more rows
    if (sameSum(gone, fresh)) return totalled(named, [...others, ...kept, ...fresh], doubt);
    if (from === 'connection') return totalled(named, [...others, ...kept, ...fresh], doubt);
    return { ...old, unsure: true };
  }
  const guessed = [...others, ...kept].some(unknown) && fresh.length > 0;
  const settled = lists && next.rows.some((r) => r.gross);
  return totalled(named, [...others, ...kept, ...fresh], doubt || guessed || (!!old.unsure && !settled));
}

/** Money that can't be right by itself: a correction whose payment isn't here, or one that may count twice */
export const isDoubtful = (d: BookDividend) => !!d.unsure || d.gross < -0.005 || d.withheld < -0.005 || (Math.abs(d.gross) < 0.005 && d.withheld > 0.005);
