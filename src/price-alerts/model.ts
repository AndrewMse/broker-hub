import type { BookAccount } from '../book/types.ts';
import { halfSplit } from '../book/value.ts';
import { validDay } from '../copies/format.ts';
import { inZone } from '../prices/parse.ts';
import type { StockFacts } from '../prices/types.ts';
import { cleanCode, validCode } from '../watchlist/model.ts';

export type AlertStatus =
  | { is: 'on' }
  /** `jump`: the price moved so far in a day that it may be a split Yahoo hasn't listed yet */
  | { is: 'reached'; price: number; priceAt: string; jump?: true }
  | { is: 'split'; on: string }
  | { is: 'expired' }
  | { is: 'tooOld' };

export interface PriceAlert {
  id: string;
  code: string;
  name: string;
  /** The listing's */
  currency: string;
  direction: 'above' | 'below';
  price: number;
  /** The listing's date of the price in view when the line was set: a later split makes the line meaningless */
  basis: string;
  /** Expiry of the sold option the line came from */
  until: string | null;
  status: AlertStatus;
}

export const alertLimit = 200;
/** Long enough for a market shut over a long weekend, short of a stock that stopped trading */
const oldPriceMs = 4 * 86_400_000;

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const daysBefore = (date: string, days: number) => day(Date.parse(`${date}T00:00:00Z`) - days * 86_400_000);
const zoneDay = (ms: number, facts: StockFacts) => inZone(ms / 1000, facts.listing.timezone ?? 'UTC').date;

/** The listing's date of a price */
export const priceDate = (facts: StockFacts) => zoneDay(Date.parse(facts.at), facts);

export const isOldFor = (facts: StockFacts, now: number) => !(now - Date.parse(facts.at) <= oldPriceMs);

export const crosses = (direction: PriceAlert['direction'], line: number, price: number) =>
  direction === 'above' ? price >= line : price <= line;

/** What a fresh look at the stock changes about an alert. Null when nothing does. */
export function decide(alert: PriceAlert, facts: StockFacts, now: number): PriceAlert | null {
  if (alert.status.is !== 'on') return null;
  const today = zoneDay(now, facts);
  const end = (status: AlertStatus) => ({ ...alert, status });
  if (alert.until !== null && alert.until < today) return end({ is: 'expired' });
  if (facts.listing.currency !== alert.currency) return null;
  const split = facts.splits.filter((s) => s.ratio !== 1 && s.date > alert.basis && s.date <= today).at(-1);
  if (split) return end({ is: 'split', on: split.date });
  // Yahoo's splits go back a year, so an older line can't be vouched for
  if (alert.basis < daysBefore(today, 360)) return end({ is: 'tooOld' });
  if (isOldFor(facts, now) || !(facts.price > 0)) return null;
  if (crosses(alert.direction, alert.price, facts.price)) {
    const jump = facts.listing.type !== 'crypto' && facts.listing.type !== 'index' && halfSplit(facts, facts);
    return end({ is: 'reached', price: facts.price, priceAt: facts.at, ...(jump && { jump }) });
  }
  const checked = daysBefore(today, 30);
  return alert.basis < checked ? { ...alert, basis: checked } : null;
}

export interface Strike {
  code: string;
  direction: 'above' | 'below';
  price: number;
  currency: string;
  until: string;
  /** The date of the holdings it was read from */
  dataDay: string;
}

/** One line for each sold option still running: below a put's strike, above a call's. */
export function strikesFrom(accounts: readonly BookAccount[], today: string): Strike[] {
  const found = new Map<string, Strike>();
  for (const account of accounts) {
    for (const holding of account.holdings) {
      const code = holding.code ? cleanCode(holding.code) : '';
      const { option } = holding;
      if (!option || holding.qty >= 0 || option.expiry < today || !validCode(code)) continue;
      // A split the owner confirmed is marked at the end of the id, and the strike is from then
      const confirmed = /~(\d{4}-\d{2}-\d{2})$/.exec(holding.id)?.[1] ?? '';
      const asOf = account.asOf.slice(0, 10);
      const strike: Strike = { code, direction: option.kind === 'put' ? 'below' : 'above', price: option.strike,
        currency: holding.currency, until: option.expiry, dataDay: confirmed > asOf ? confirmed : asOf };
      const key = `${code}:${strike.direction}:${strike.price}`;
      const same = found.get(key);
      if (!same || same.until < strike.until) found.set(key, strike);
    }
  }
  return [...found.values()];
}

/** The alert for a strike, or why there can't be one: no price, or a split the strike may not know about. */
export function strikeAlert(strike: Strike, facts: StockFacts, id: string, now: number): PriceAlert | 'noPrice' | 'split' {
  if (facts.listing.currency !== strike.currency || isOldFor(facts, now) || !(facts.price > 0)) return 'noPrice';
  if (facts.splits.some((s) => s.ratio !== 1 && s.date > strike.dataDay)) return 'split';
  const { code, direction, price, currency, until } = strike;
  return { id, code, name: facts.listing.name.slice(0, 200) || code, currency, direction, price, basis: priceDate(facts), until, status: { is: 'on' } };
}

export const sameLine = (a: Pick<PriceAlert, 'code' | 'direction' | 'price'>, b: Pick<PriceAlert, 'code' | 'direction' | 'price'>) =>
  a.code === b.code && a.direction === b.direction && a.price === b.price;

/**
 * Whether a strike needs no new alert: one is waiting at least as long as the option runs, or the owner was already told
 * about an option lasting that long. A roll to a later date is not covered by the old option's alert.
 */
export function covered(alerts: readonly PriceAlert[], line: Pick<PriceAlert, 'code' | 'direction' | 'price' | 'until'>) {
  const lasts = (a: PriceAlert) => a.until !== null && line.until !== null && a.until >= line.until;
  const same = alerts.filter((a) => sameLine(a, line));
  const waiting = same.filter((a) => a.status.is === 'on');
  return waiting.length ? waiting.some((a) => a.until === null || lasts(a)) : same.some((a) => a.status.is === 'reached' && lasts(a));
}

/**
 * What saving the editor means for `before`, the alert as it was when the editor opened. An unchanged line is left alone,
 * so a split since its date still stops it. A changed one takes a new date, which needs a current price.
 */
export function editedAlert(
  before: PriceAlert | undefined, line: Pick<PriceAlert, 'id' | 'code' | 'direction' | 'price'>, facts: StockFacts, now: number,
): PriceAlert | 'unchanged' | 'reached' | 'oldPrice' {
  // A stopped line's number no longer means what it did, so typing it again sets it afresh
  const kept = before && (before.status.is === 'on' || before.status.is === 'reached');
  if (kept && before.price === line.price && before.direction === line.direction) return before.status.is === 'on' ? 'unchanged' : 'reached';
  if (before && isOldFor(facts, now)) return 'oldPrice';
  return {
    ...line, name: facts.listing.name.slice(0, 200) || line.code, currency: facts.listing.currency ?? '',
    basis: priceDate(facts), until: null, status: { is: 'on' },
  };
}

type Check = (value: unknown) => boolean;
const shape = (fields: Record<string, Check>): Check => (v) =>
  typeof v === 'object' && v !== null && !Array.isArray(v) && Object.keys(v).length === Object.keys(fields).length &&
  Object.entries(fields).every(([key, check]) => Object.hasOwn(v, key) && check((v as Record<string, unknown>)[key]));
const text = (limit: number): Check => (v) => typeof v === 'string' && v.trim().length > 0 && v.length <= limit;
const amount: Check = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0;
/** A time of a real day, with its time zone */
const moment: Check = (v) => typeof v === 'string' && validDay(v.slice(0, 10)) &&
  /^.{10}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(v);
const one = (value: string): Check => (v) => v === value;
const statuses = [
  shape({ is: one('on') }), shape({ is: one('reached'), price: amount, priceAt: moment }),
  shape({ is: one('reached'), price: amount, priceAt: moment, jump: (v) => v === true }), shape({ is: one('split'), on: validDay }),
  shape({ is: one('expired') }), shape({ is: one('tooOld') }),
];
const isAlert = shape({
  id: text(80), code: (v) => typeof v === 'string' && validCode(v), name: text(200), currency: (v) => typeof v === 'string' && /^[A-Z]{3}$/.test(v),
  direction: (v) => v === 'above' || v === 'below', price: amount, basis: validDay, until: (v) => v === null || validDay(v),
  status: (v) => statuses.some((check) => check(v)),
});

export const isAlerts = (value: unknown): value is PriceAlert[] =>
  Array.isArray(value) && value.length <= alertLimit && value.every(isAlert) && new Set(value.map((a) => a.id)).size === value.length &&
  // Two waiting for the same price would tell the owner twice
  value.filter((a) => a.status.is === 'on').every((a, i, on) => on.findIndex((b) => sameLine(a, b)) === i);
