import type { Currency, TaxInputs } from '../api/types.ts';
import type { BookAccount, BookDividend, BookTrade } from '../book/types.ts';
import { countedDividends } from '../tax/year.ts';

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
  /** The amounts leave something out */
  partial: boolean;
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
  /** Brokers whose accounts are typed in, so no payments can arrive from them */
  typedAccounts: BookAccount['broker'][];
}

interface Span {
  from: string;
  to: string;
}

const dayMs = 86_400_000;
const shift = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * dayMs).toISOString().slice(0, 10);
const quiet = (day: string) => [0, 6].includes(new Date(`${day}T00:00:00Z`).getUTCDay()) || /-(01-01|12-25)$/.test(day);
const trading = (day: string, step: 1 | -1 = 1) => {
  while (quiet(day)) day = shift(day, step);
  return day;
};

/**
 * The days the saved history really holds, by the rule the tax uses (`coverage` in tax/year.ts):
 * what the connection's reports held, and statements read whole. A weekend or holiday is no gap.
 */
export function coveredSpans(accounts: BookAccount[], trades: BookTrade[], dividends: BookDividend[], statements: TaxInputs['statements']): Span[] {
  const account = accounts.find((a) => a.broker === 'ibkr');
  const own = trades.filter((t) => t.broker === 'ibkr');
  if (!account && !own.length && !dividends.some((d) => d.broker === 'ibkr')) return [];
  const files = statements.filter((s) => !s.unreadable && (!s.trades || own.some((t) => t.at.slice(0, 10) >= s.from && t.at.slice(0, 10) <= s.to)));
  const merged: Span[] = [];
  for (const s of [...(account?.covered ?? []), ...files].sort((a, b) => a.from.localeCompare(b.from))) {
    const last = merged.at(-1);
    if (last && s.from <= trading(shift(last.to, 1))) {
      if (s.to > last.to) last.to = s.to;
    } else merged.push({ from: s.from, to: s.to });
  }
  return merged;
}

const monthsBefore = (month: string, n: number) => {
  const d = new Date(`${month}-15T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - n);
  return d.toISOString().slice(0, 7);
};

function heldOf(month: string, spans: Span[], today: string): Held {
  const first = `${month}-01`;
  const last = shift(`${monthsBefore(month, -1)}-01`, -1);
  const start = trading(first);
  const end = trading(last, -1);
  if (month === today.slice(0, 7)) {
    // Until a trading day of the month is over, a history up to the one before it is up to date
    const need = today <= start ? trading(shift(first, -1), -1) : first;
    if (spans.some((s) => s.from <= (need < start ? need : start) && s.to >= need)) return 'soFar';
  } else if (spans.some((s) => s.from <= start && s.to >= end)) return 'whole';
  return spans.some((s) => s.from <= last && s.to >= first) ? 'part' : 'none';
}

type Rates = ReadonlyMap<string, number>;
interface Money {
  currency: string;
  gross: number;
  withheld: number;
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
  const missing = rated < payments.length;
  if (!rated && (missing || !whole)) return { amounts: null, partial: false };
  return { amounts: { gross: round(gross), withheld: round(withheld), net: round(gross - withheld) }, partial: missing || !whole };
}

export interface ReceivedData {
  accounts: BookAccount[];
  trades: BookTrade[];
  dividends: BookDividend[];
  inputs: Pick<TaxInputs, 'dividends' | 'statements' | 'answers'>;
}

export function receivedOf(data: ReceivedData, currency: Currency, rates: Rates, today: string): Received {
  const thisMonth = today.slice(0, 7);
  const year = today.slice(0, 4);
  const names = [...Array(12).keys()].map((n) => monthsBefore(thisMonth, n));
  const spans = coveredSpans(data.accounts, data.trades, data.dividends, data.inputs.statements);
  const paid = countedDividends(data.dividends, data.inputs.answers).filter((d) => d.paidOn.slice(0, 7) >= names[11] && d.paidOn.slice(0, 7) <= thisMonth);

  const months = names.map((month): Month => {
    const held = heldOf(month, spans, today);
    return { month, held, ...figure(paid.filter((d) => d.paidOn.startsWith(month)), held === 'whole' || held === 'soFar', currency, rates) };
  });
  const full = (list: Month[]) => list.every((m) => m.held === 'whole' || m.held === 'soFar');
  const yearWhole = full(months.filter((m) => m.month.startsWith(year)));
  const allWhole = full(months);
  const inYear = (list: BookDividend[]) => list.filter((d) => d.paidOn.startsWith(year));

  const held = new Map<string, string>(data.accounts.flatMap((a) => a.holdings.map((h) => [`${h.broker}|${h.id}`, h.name] as const)));
  const groups = new Map<string, BookDividend[]>();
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
    typedAccounts: data.accounts.filter((a) => a.source === 'typed').map((a) => a.broker),
  };
}
