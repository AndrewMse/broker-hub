import type { BrokerId, Currency } from '../api/types.ts';
import { calendarDay } from '../book/answers/option-dates.ts';
import type { OptionBook, OptionStock } from './events.ts';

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
  const start = book.from === null ? null : book.from.slice(0, 7) > first ? book.from.slice(0, 7) : first;
  const end = book.asOf === null || book.asOf.slice(0, 7) > thisMonth ? thisMonth : book.asOf.slice(0, 7);
  const months: IncomeMonth[] = [];
  for (let m = first; m <= thisMonth; m = monthsBefore(m, -1)) {
    if (start !== null && m >= start && m <= end) months.push({ month: m, calls: 0, puts: 0, other: 0 });
  }
  const byMonth = new Map(months.map((m) => [m.month, m]));

  const unconverted = new Map<string, number>();
  let unknownResults = 0;
  let feeUnknown = false;
  for (const s of book.stocks) {
    for (const e of s.options) {
      const month = e.on.slice(0, 7);
      const line = byMonth.get(month);
      if (e.result === null) {
        if (month >= first) unknownResults += 1;
        continue;
      }
      if (!line || e.result === 0) continue;
      if (e.feeUnknown) feeUnknown = true;
      const rate = s.currency === currency ? 1 : rates.get(s.currency);
      if (rate === undefined) {
        unconverted.set(s.currency, (unconverted.get(s.currency) ?? 0) + e.result);
        continue;
      }
      line[e.option?.kind === 'call' ? 'calls' : e.option?.kind === 'put' ? 'puts' : 'other'] += e.result * rate;
    }
  }
  const total = (list: IncomeMonth[]) => (list.length ? sum(list.map((m) => m.calls + m.puts + m.other)) : null);

  return {
    kind: 'real',
    currency,
    from: book.from,
    asOf: book.asOf,
    notes: book.notes,
    thisMonth: total(months.filter((m) => m.month === thisMonth)),
    thisYear: total(months.filter((m) => m.month.startsWith(thisMonth.slice(0, 4)))),
    last12m: total(months),
    months,
    unconverted: [...unconverted].map(([c, amount]) => ({ currency: c, amount })),
    unknownResults,
    feeUnknown,
    empty: !book.stocks.some((s) => s.options.length || s.open.length),
    stocks: book.stocks
      .filter((s) => s.options.length || s.open.length)
      .map((s) => {
        const known = s.options.flatMap((e) => (e.result === null ? [] : [e.result]));
        return {
          key: s.key,
          broker: s.broker,
          name: s.name,
          currency: s.currency,
          income: known.length ? sum(known) : null,
          unknownResults: s.options.length - known.length,
          feeUnknown: s.options.some((e) => e.feeUnknown && e.result !== 0),
          after: afterOptions(s, allTied(book, s.broker)),
        };
      }),
    open: book.stocks
      .flatMap((s) => s.open.map((o) => ({ ...o, broker: s.broker, currency: s.currency })))
      .sort((a, b) => a.expiry.localeCompare(b.expiry) || a.id.localeCompare(b.id)),
  };
}
