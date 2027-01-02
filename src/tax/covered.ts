import type { BrokerId, TaxInputs } from '../api/types.ts';
import type { BookAccount, BookDividend } from '../book/types.ts';
import type { TaxTrade } from './trades.ts';

/** Which days of a broker's history the book really holds. Pure. */

export interface Span {
  from: string;
  to: string;
  /** An added file is part of it */
  statement: boolean;
}

const dayMs = 86_400_000;
export const shift = (day: string, days: number) => new Date(Date.parse(`${day.slice(0, 10)}T00:00:00Z`) + days * dayMs).toISOString().slice(0, 10);

/** Nothing trades: a weekend, or a holiday everywhere */
export const quiet = (day: string) => [0, 6].includes(new Date(`${day}T00:00:00Z`).getUTCDay()) || /-(01-01|12-25)$/.test(day);

/** The first day from `day` on with any trading */
export function trading(day: string) {
  while (quiet(day)) day = shift(day, 1);
  return day;
}

/**
 * Only what is proven: the days the broker's answers really held, and added files that could be read
 * whole. `dividends` left out: only the trades a file brought must still be there.
 */
export function coveredSpans(broker: BrokerId, accounts: BookAccount[], trades: TaxTrade[], inputs: TaxInputs, dividends?: BookDividend[]) {
  const spans: Span[] = (accounts.find((a) => a.broker === broker)?.covered ?? []).map((s) => ({ ...s, statement: false }));
  // A statement covers nothing once anything it brought has gone. One saved without its ids can't show that
  // it hasn't, unless it had no trades.
  const ids = new Set([...trades, ...(dividends ?? [])].filter((x) => x.broker === broker).map((x) => x.id));
  const there = (id: string) => ids.has(id) || (!dividends && id.startsWith('div:'));
  const files = (broker === 'ibkr' ? inputs.statements : []).filter((s) => (s.ids ? s.ids.every(there) : !s.trades));
  spans.push(...files.filter((s) => !s.unreadable).map((s) => ({ from: s.from, to: s.to, statement: true })));
  return { spans, damaged: files.filter((s) => s.unreadable) };
}

/** As few spans as can be. A weekend or a holiday between two is no gap, except for what trades every day. */
export function joinedSpans(spans: Span[], everyDay = false): Span[] {
  const merged: Span[] = [];
  for (const s of [...spans].sort((a, b) => a.from.localeCompare(b.from))) {
    const last = merged.at(-1);
    const next = last && shift(last.to, 1);
    if (last && s.from <= (everyDay ? next! : trading(next!))) {
      if (s.to > last.to) last.to = s.to;
      last.statement ||= s.statement;
    } else merged.push({ ...s });
  }
  return merged;
}
