import type { Api } from '../../api/contract.ts';
import type { CalendarEvent } from '../../api/types.ts';
import type { StockFacts } from '../../prices/types.ts';
import type { Book, BookAccount } from '../types.ts';
import { calendarDay, calendarDistance } from './option-dates.ts';
import { openOptions } from './options.ts';

export function dividendCodes(accounts: BookAccount[]) {
  return [...new Set(accounts.flatMap((a) => a.holdings.flatMap((h) =>
    h.code && h.qty > 0 && (h.form === 'share' || h.form === 'etf') ? [h.code] : [],
  )))];
}

export function calendarEvents(accounts: BookAccount[], facts: StockFacts[], now: Date): CalendarEvent[] {
  const events: CalendarEvent[] = [];
  for (const position of openOptions(accounts, 'USD', now).openPositions) {
    const { broker, code, name, currency, id, expiry, right, strike, quantity, daysToExpiry } = position;
    if (!expiry || !right || strike === null || daysToExpiry === null || daysToExpiry < 0) continue;
    events.push({
      id: `expiry:${broker}:${id}`,
      instrument: { id, symbol: code ?? name, name, currency },
      kind: 'expiry', date: expiry, daysAway: daysToExpiry, held: true, affects: [],
      option: { broker, right, strike, quantity },
    });
  }
  for (const { listing, dividendNextGuess: date } of facts) {
    if (!date) continue;
    const daysAway = calendarDistance(calendarDay(now, listing.timezone ?? 'UTC'), date);
    if (!Number.isInteger(daysAway) || daysAway < 0) continue;
    events.push({
      id: `dividend:${listing.code}`,
      instrument: { id: listing.code, symbol: listing.code, name: listing.name, currency: listing.currency },
      kind: 'exDividend', date, daysAway, held: true, estimated: true, affects: [],
    });
  }
  return events.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
}

export const calendarAnswers = (book: Book): Partial<Api> => ({
  calendar: async () => {
    const { prices } = await import('../../prices/index');
    const accounts = await book.accounts();
    const codes = dividendCodes(accounts);
    const facts: StockFacts[] = [];
    for (let i = 0; i < codes.length; i += 6) {
      const batch = await Promise.all(codes.slice(i, i + 6).map((code) => prices.facts(code)));
      for (const result of batch) if (result.ok) facts.push(result.value);
    }
    return calendarEvents(accounts, facts, new Date());
  },
});
