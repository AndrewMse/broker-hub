import type { Currency, TaxInputs } from '../api/types.ts';
import { isDoubtful } from '../book/payments.ts';
import type { BookAccount, BookDividend, BookTrade } from '../book/types.ts';
import { coveredSpans, joinedSpans, quiet, shift, trading, type Span } from '../tax/covered.ts';
import { matchDividends } from '../tax/year.ts';

/**
 * Dividends already paid, by month and by stock, in the display currency at today's rates. Pure.
 * Only Interactive Brokers reports them, through its connection or an added statement.
 */

export interface Amounts {
  gross: number;
  /** Tax withheld abroad */
  withheld: number;
  net: number;
}

export interface Figure {
  /** Null when not known */
  amounts: Amounts | null;
  /** The amounts leave something out, or may not be right */
  partial: boolean;
  /** Nothing can be shown because there is no exchange rate for what was paid */
  noRate?: true;
}

/** How much of a month the saved history holds. `soFar`: the running month, from its start. */
export type Held = 'whole' | 'soFar' | 'part' | 'none';

export interface Month extends Figure {
  /** "2027-01" */
  month: string;
  held: Held;
}

export interface Stock {
  key: string;
  name: string;
  thisYear: Figure;
  last12m: Figure;
}

export interface Typed extends Figure {
  year: number;
}

export interface Received {
  /** Newest first, the running month and the eleven before it */
  months: Month[];
  thisYear: Figure;
  last12m: Figure;
  stocks: Stock[];
  /** The last day the saved history holds, null when it holds none */
  until: string | null;
  /** Paid in the last 12 months in a currency there is no rate for: not in the figures */
  unconverted: { currency: string; gross: number }[];
  /** What was typed in for tax as eToro dividends, this year and last */
  typed: Typed[];
  hasEtoro: boolean;
  /** Some payments of the last 12 months are for the owner to look at under Tax */
  toCheck: boolean;
  /** Brokers whose accounts are typed in, so no payments can arrive from them */
  typedAccounts: BookAccount['broker'][];
}

/** The days the saved history really holds, by the tax's own rule: what the connection's reports held, and statements still whole. */
export function heldSpans({ accounts, trades, dividends, inputs }: ReceivedData): Span[] {
  const known = [...accounts, ...trades, ...dividends].some((x) => x.broker === 'ibkr');
  return known ? joinedSpans(coveredSpans('ibkr', accounts, trades, inputs, dividends).spans) : [];
}

const monthsBefore = (month: string, n: number) => {
  const d = new Date(`${month}-15T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - n);
  return d.toISOString().slice(0, 7);
};

function heldOf(month: string, spans: Span[], today: string): Held {
  const first = `${month}-01`;
  const last = shift(`${monthsBefore(month, -1)}-01`, -1);
  // The first and last days of the month with any trading
  const start = trading(first);
  let end = last;
  while (quiet(end)) end = shift(end, -1);
  const holds = (day: string) => spans.some((s) => s.from <= day && s.to >= day);
  const inMonth = spans.filter((s) => s.from <= end && s.to >= start);
  if (month === today.slice(0, 7)) {
    // Until the first trading day is over, a history up to the one before it is up to date
    let before = shift(first, -1);
    while (quiet(before)) before = shift(before, -1);
    if (inMonth.length <= 1 && (holds(start) || (today <= start && holds(before)))) return 'soFar';
  } else if (spans.some((s) => s.from <= start && s.to >= end)) return 'whole';
  return inMonth.length ? 'part' : 'none';
}

type Rates = ReadonlyMap<string, number>;
interface Money {
  currency: string;
  gross: number;
  withheld: number;
  /** May not be right: the owner has it to look at under Tax */
  check?: boolean;
}

const round = (x: number) => Math.round(x * 100) / 100;

/** What the payments add up to. Nothing paid is 0 only when the whole period is held. */
function figure(payments: Money[], whole: boolean, currency: Currency, rates: Rates): Figure {
  let gross = 0;
  let withheld = 0;
  let rated = 0;
  for (const p of payments) {
    const rate = p.currency === currency ? 1 : rates.get(p.currency);
    if (rate === undefined) continue;
    rated += 1;
    gross += p.gross * rate;
    withheld += p.withheld * rate;
  }
  const missing = rated < payments.length || payments.some((p) => p.check);
  if (!rated && (missing || !whole)) return { amounts: null, partial: false, ...(payments.length > 0 && { noRate: true }) };
  return { amounts: { gross: round(gross), withheld: round(withheld), net: round(gross - withheld) }, partial: missing || !whole };
}

export interface ReceivedData {
  accounts: BookAccount[];
  trades: BookTrade[];
  dividends: BookDividend[];
  inputs: TaxInputs;
}

export function receivedOf(data: ReceivedData, currency: Currency, rates: Rates, today: string): Received {
  const thisMonth = today.slice(0, 7);
  const year = today.slice(0, 4);
  const names = [...Array(12).keys()].map((n) => monthsBefore(thisMonth, n));
  const spans = heldSpans(data);
  // Only Interactive Brokers reports what was paid
  const reported = data.dividends.filter((d) => d.broker === 'ibkr');
  const { counted, unsure, differ } = matchDividends(reported, data.inputs.answers);
  // Both listings say it was cancelled in full: nothing to ask
  const cancelled = (key: string) => /,0,0 .*,0,0$/.test(key);
  // A pair the tax asks about counts once for now; its key ends with the payment that is counted
  const asked = (d: BookDividend) => unsure.some((p) => !cancelled(p.key) && p.key.endsWith(` ${[d.id, d.gross, d.withheld].join(',')}`));
  const paid = counted
    .filter((d) => d.paidOn.slice(0, 7) >= names[11] && d.paidOn.slice(0, 7) <= thisMonth)
    .map((d) => ({ ...d, check: isDoubtful(d) || differ.has(d) || asked(d) }))
    // One that was cancelled in full is as if it had never been paid
    .filter((d) => d.check || Math.abs(d.gross) >= 0.005 || Math.abs(d.withheld) >= 0.005);

  const months = names.map((month): Month => {
    const held = heldOf(month, spans, today);
    return { month, held, ...figure(paid.filter((d) => d.paidOn.startsWith(month)), held === 'whole' || held === 'soFar', currency, rates) };
  });
  const full = (list: Month[]) => list.every((m) => m.held === 'whole' || m.held === 'soFar');
  const yearWhole = full(months.filter((m) => m.month.startsWith(year)));
  const allWhole = full(months);
  const inYear = (list: typeof paid) => list.filter((d) => d.paidOn.startsWith(year));

  const held = new Map<string, string>(data.accounts.flatMap((a) => a.holdings.map((h) => [`${h.broker}|${h.id}`, h.name] as const)));
  const groups = new Map<string, typeof paid>();
  for (const d of paid) {
    const key = `${d.broker}|${d.holding}`;
    groups.set(key, [...(groups.get(key) ?? []), d]);
  }
  const stocks = [...groups].map(([key, list]) => ({
    key,
    name: held.get(key) ?? list.find((d) => d.name)?.name ?? 'Stock not known',
    thisYear: figure(inYear(list), yearWhole, currency, rates),
    last12m: figure(list, allWhole, currency, rates),
  }));

  const unconverted = new Map<string, number>();
  for (const d of paid) {
    if (d.currency !== currency && !rates.has(d.currency)) unconverted.set(d.currency, (unconverted.get(d.currency) ?? 0) + d.gross);
  }
  const typed = [Number(year), Number(year) - 1].flatMap((y): Typed[] => {
    const rows = data.inputs.dividends.filter((d) => d.year === y);
    return rows.length ? [{ year: y, ...figure(rows, true, currency, rates) }] : [];
  });

  return {
    months,
    thisYear: figure(inYear(paid), yearWhole, currency, rates),
    last12m: figure(paid, allWhole, currency, rates),
    stocks: stocks.sort((a, b) => (b.last12m.amounts?.net ?? -Infinity) - (a.last12m.amounts?.net ?? -Infinity) || a.name.localeCompare(b.name)),
    until: spans.map((s) => s.to).sort().at(-1) ?? null,
    unconverted: [...unconverted].map(([c, gross]) => ({ currency: c, gross: round(gross) })),
    typed,
    hasEtoro: typed.length > 0 || data.accounts.some((a) => a.broker === 'etoro') || data.trades.some((t) => t.broker === 'etoro'),
    toCheck: paid.some((d) => d.check),
    typedAccounts: data.accounts
      .filter((a) => a.source === 'typed' && !(a.broker === 'ibkr' && (reported.length || spans.length)))
      .map((a) => a.broker),
  };
}
