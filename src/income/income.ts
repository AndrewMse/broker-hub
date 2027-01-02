import type { BrokerId, Currency } from '../api/types.ts';
import { calendarDay } from '../book/answers/option-dates.ts';
import type { OptionBook, OptionEvent, OptionStock } from './events.ts';

/**
 * Option income from closed options: by month and per stock, and what the shares cost after it. Pure.
 * Income is the result of every option closed, bought back, expired or sold, after fees.
 */

export interface IncomeMonth {
  month: string;
  calls: number;
  puts: number;
  /** Options whose kind isn't known */
  other: number;
  /** The known results added up. Null when there were results and none of them can be used. */
  total: number | null;
  /** Some results of the month aren't in `total` */
  partial: boolean;
}

export interface AfterOptions {
  shares: number;
  paid: number | null;
  /** Option results since the oldest of these shares were bought */
  since: string | null;
  income: number | null;
  /** Per share, in the stock's currency */
  after: number | null;
  /** Why the figure isn't complete, empty when it is */
  missing: string[];
}

export interface IncomeStock {
  key: string;
  broker: BrokerId;
  name: string;
  currency: string;
  /** All option results on record, null when none of them is known */
  income: number | null;
  unknownResults: number;
  feeUnknown: boolean;
  /** Null when no shares are held */
  after: AfterOptions | null;
}

export interface RealIncome extends Pick<OptionBook, 'from' | 'asOf' | 'notes'> {
  kind: 'real';
  currency: Currency;
  /** In `currency` at today's rates. Null when the data doesn't reach the period. */
  thisMonth: number | null;
  thisYear: number | null;
  last12m: number | null;
  /** Which of those figures leave out results that aren't known or have no rate */
  partial: { thisMonth: boolean; thisYear: boolean; last12m: boolean };
  /** Oldest first, the months the history reaches, at most twelve */
  months: IncomeMonth[];
  /** Last twelve months in currencies there is no rate for: not in the figures above */
  unconverted: { currency: string; amount: number }[];
  /** Closed options whose result the broker doesn't give, and results that may be before fees */
  unknownResults: number;
  feeUnknown: boolean;
  /** No option trade or open sold option at all */
  empty: boolean;
  stocks: IncomeStock[];
  open: (OptionStock['open'][number] & { broker: BrokerId; currency: string })[];
}

const sum = (values: number[]) => values.reduce((s, v) => s + v, 0);
/** Opening a position gives no result yet */
const isResult = (e: OptionEvent) => e.what !== 'sold' && e.what !== 'bought';

export function afterOptions(s: OptionStock, allTied: boolean): AfterOptions | null {
  const held = s.shares;
  if (!held) return null;
  const since = held.since;
  const counted = since === null ? [] : s.options.filter((e) => e.on >= since);
  const missing: string[] = [];
  if (held.paid === null) missing.push('What you paid for all of these shares isn’t known.');
  if (since === null) missing.push('It isn’t known when these shares were bought, so no options are counted.');
  else if (!held.covered) missing.push('The trade history doesn’t reach back to when you bought them, so older options may be missing.');
  if (!allTied) missing.push('Some option trades at this broker don’t say which stock they were on.');
  if (counted.some((e) => e.result === null)) missing.push('The broker gives no result for some of these option trades.');
  if (counted.some((e) => e.feeUnknown && e.result !== 0)) missing.push('Some fees aren’t known.');
  // Nothing counted from a history with a hole in it says nothing, not that there was no income
  const unseen = !counted.length && (!held.covered || !allTied);
  const income = since === null || unseen || counted.some((e) => e.result === null) ? null : sum(counted.map((e) => e.result!));
  return {
    shares: held.qty,
    paid: held.paid,
    since,
    income,
    after: held.paid === null || income === null ? null : held.paid - income / held.qty,
    missing,
  };
}

/** Whether every option trade at this broker could be tied to a stock */
export const allTied = (book: OptionBook, broker: BrokerId) => !book.stocks.some((s) => s.broker === broker && s.key.endsWith('|') && s.options.length);

const monthsBefore = (month: string, n: number) => {
  const d = new Date(`${month}-15T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - n);
  return d.toISOString().slice(0, 7);
};

export function incomeOf(book: OptionBook, currency: Currency, rates: ReadonlyMap<string, number>, now: Date): RealIncome {
  const thisMonth = calendarDay(now, 'America/New_York').slice(0, 7);
  const first = monthsBefore(thisMonth, 11);
  // A month is only known when the history reaches it: before the first trade, and after the data's date, it isn't
  // An expiry can be booked in the month after the one it belongs to, before which nothing was traded
  const earliest = book.from === null ? null : [book.from, ...book.stocks.flatMap((s) => s.options.map((e) => e.on))].sort()[0].slice(0, 7);
  const start = earliest === null ? null : earliest > first ? earliest : first;
  const end = book.asOf === null || book.asOf.slice(0, 7) > thisMonth ? thisMonth : book.asOf.slice(0, 7);
  const months: IncomeMonth[] = [];
  for (let m = first; m <= thisMonth; m = monthsBefore(m, -1)) {
    if (start !== null && m >= start && m <= end) months.push({ month: m, calls: 0, puts: 0, other: 0, total: 0, partial: false });
  }
  const byMonth = new Map(months.map((m) => [m.month, m]));
  // How many closed options each month could add up, and how many it couldn't
  const counts = new Map(months.map((m) => [m.month, { known: 0, missing: 0 }]));

  const unconverted = new Map<string, number>();
  let unknownResults = 0;
  let feeUnknown = false;
  for (const s of book.stocks) {
    for (const e of s.options) {
      const month = e.on.slice(0, 7);
      const line = byMonth.get(month);
      const count = counts.get(month);
      if (e.result === null) {
        if (month >= first) unknownResults += 1;
        if (count) count.missing += 1;
        continue;
      }
      if (!line || !count || !isResult(e)) continue;
      if (e.result === 0) {
        count.known += 1;
        continue;
      }
      if (e.feeUnknown) feeUnknown = true;
      const rate = s.currency === currency ? 1 : rates.get(s.currency);
      if (rate === undefined) {
        unconverted.set(s.currency, (unconverted.get(s.currency) ?? 0) + e.result);
        count.missing += 1;
        continue;
      }
      count.known += 1;
      line[e.option?.kind === 'call' ? 'calls' : e.option?.kind === 'put' ? 'puts' : 'other'] += e.result * rate;
    }
  }
  const period = (list: IncomeMonth[]) => {
    const known = sum(list.map((m) => counts.get(m.month)!.known));
    const missing = sum(list.map((m) => counts.get(m.month)!.missing));
    const total = !list.length || (missing && !known) ? null : sum(list.map((m) => m.calls + m.puts + m.other));
    return { total, partial: (missing > 0 && known > 0) || (total !== null && list.some((m) => m.partial)) };
  };
  for (const m of months) {
    Object.assign(m, period([m]));
    // Known only from a result booked later: the trades of that month aren't on record
    if (book.from !== null && m.month < book.from.slice(0, 7) && m.total !== null) m.partial = true;
  }
  const inMonth = period(months.filter((m) => m.month === thisMonth));
  const inYear = period(months.filter((m) => m.month.startsWith(thisMonth.slice(0, 4))));
  const in12m = period(months);

  return {
    kind: 'real',
    currency,
    from: book.from,
    asOf: book.asOf,
    notes: book.notes,
    thisMonth: inMonth.total,
    thisYear: inYear.total,
    last12m: in12m.total,
    partial: { thisMonth: inMonth.partial, thisYear: inYear.partial, last12m: in12m.partial },
    months,
    unconverted: [...unconverted].map(([c, amount]) => ({ currency: c, amount })),
    unknownResults,
    feeUnknown,
    empty: !book.stocks.some((s) => s.options.length || s.open.length),
    stocks: book.stocks
      .filter((s) => s.options.length || s.open.length)
      .map((s) => {
        const known = s.options.flatMap((e) => (e.result === null ? [] : [e.result]));
        const unknownCount = s.options.length - known.length;
        // Opening trades are no result: with only those beside an unknown one, there is no figure
        const usable = known.length > 0 && (!unknownCount || s.options.some((e) => e.result !== null && isResult(e)));
        return {
          key: s.key,
          broker: s.broker,
          name: s.name,
          currency: s.currency,
          income: usable ? sum(known) : null,
          unknownResults: unknownCount,
          feeUnknown: s.options.some((e) => e.feeUnknown && e.result !== 0),
          after: afterOptions(s, allTied(book, s.broker)),
        };
      }),
    open: book.stocks
      .flatMap((s) => s.open.map((o) => ({ ...o, broker: s.broker, currency: s.currency })))
      .sort((a, b) => a.expiry.localeCompare(b.expiry) || a.id.localeCompare(b.id)),
  };
}
