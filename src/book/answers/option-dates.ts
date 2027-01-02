import type { BookHolding } from '../types.ts';

export function calendarDay(now: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  return ['year', 'month', 'day'].map((part) => parts.find((p) => p.type === part)!.value.padStart(part === 'year' ? 4 : 2, '0')).join('-');
}

export function calendarDistance(from: string, to: string) {
  return (Date.parse(to) - Date.parse(from)) / 86_400_000;
}

export function optionDays(h: BookHolding, now: Date) {
  if (!h.option) return null;
  // A US listing normally has an unsuffixed Yahoo code (class shares may use a dash).
  const us = h.currency === 'USD' && (h.isin?.startsWith('US') || (h.code && /^[A-Z][A-Z0-9-]*$/.test(h.code)));
  const distance = calendarDistance(calendarDay(now, us ? 'America/New_York' : 'UTC'), h.option.expiry);
  return Number.isInteger(distance) ? distance : null;
}
