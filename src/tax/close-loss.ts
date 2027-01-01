import type { BrokerId, RealTaxFigures, TaxCertainty, TaxKind } from '../api/types.ts';
import type { Market } from '../book/market.ts';
import type { BookAccount, BookHolding } from '../book/types.ts';
import { valueOf } from '../book/value.ts';
import { dayIn, lastSellDay, zoneOf } from './dates.ts';
import { countryOf, kindOf } from './trades.ts';
import { computeYear, leiRate, round2, type YearData } from './year.ts';

/** "What if I close a losing position before the year ends?" at Interactive Brokers and eToro. Pure. */

export interface LosingPosition {
  key: string;
  broker: BrokerId;
  holding: string;
  name: string;
  code: string | null;
  kind: TaxKind;
  country: string;
  /** Units or contracts held, negative when sold short */
  qty: number;
  currency: string;
  /** What closing all of it would lose at today's price, on the average price paid, in lei. Positive. */
  loss: number;
  /** The last day a sale still counts for this year */
  lastDay: string;
  /** Calls you sold that would be left without the shares: buy them back first */
  uncoversCalls: boolean;
}

export type Excluded =
  | 'unknownPrice'
  | 'unknownCost'
  | 'noRate'
  | 'unknownCountry'
  | 'unknownKind'
  | 'crypto'
  | 'tooLate'
  /** Something about this country's year isn't known, so nothing is suggested */
  | 'unknownFigures';

export interface Outcome {
  taxDue: number;
  cass: number;
  certainty: TaxCertainty;
}

export interface CloseLoss {
  year: number;
  /** Losing positions that can be picked */
  positions: LosingPosition[];
  /** Not offered, and why. Holdings in profit aren't listed. */
  excluded: { key: string; broker: BrokerId; name: string; reason: Excluded }[];
  /** Net gain still taxed, per country that has one, before picking anything */
  gains: { country: string; net: number }[];
  /** Units to close, biggest losses first, until no country has a gain left */
  toZero: Record<string, number>;
  picks: Record<string, number>;
  before: Outcome;
  after: Outcome;
  saved: { tax: number; cass: number };
  /** The part of `saved.tax` that is only put off: buying back lower means more gain later */
  delay: number;
  /** Loss beyond what this year's gain needs, carried to later years if declared */
  unusedLoss: number;
}

const outcome = (f: RealTaxFigures): Outcome => ({ taxDue: f.totals.taxDue, cass: f.cass.contribution, certainty: f.cass.certainty });

function countryFor(h: BookHolding, kind: TaxKind, data: YearData) {
  const sameStock = data.accounts.flatMap((a) => a.holdings).find((o) => h.option && h.code && o.code === h.code && o.isin);
  const isin = h.isin ?? sameStock?.isin ?? null;
  const known = isin && !isin.startsWith('XS') ? isin.slice(0, 2) : (data.trades.find((t) => t.holding === h.id && t.country)?.country ?? null);
  return countryOf({ broker: h.broker, id: h.id, kind, country: known }, data.rule, data.inputs);
}

/** `data.year` must be the current year. Null when it has no rules. */
export function closeLoss(data: YearData, market: Market, now: Date, picks: Record<string, number> = {}): CloseLoss | null {
  const base = computeYear(data);
  if (!base) return null;

  // Countries whose gain isn't fully known. "*": all of them.
  const blocked = new Set<string>();
  for (const r of base.results) {
    if (r.kind === 'crypto') continue;
    if (r.lei === null) blocked.add(r.country === '?' ? '*' : r.country);
    // It could be crypto, whose gain a share loss can't reduce
    if (r.kind === null && r.broker === 'etoro') blocked.add(r.country);
  }
  if (base.gaps.some((g) => g.code === 'coverage' && (g.status === 'part' || g.status === 'none'))) blocked.add('*');

  const positions: LosingPosition[] = [];
  const excluded: CloseLoss['excluded'] = [];
  const calls = data.accounts.flatMap((a) => a.holdings).filter((h) => h.option?.kind === 'call' && h.qty < 0);
  for (const account of data.accounts as BookAccount[]) {
    if (account.broker === 'xtb') continue;
    for (const h of account.holdings) {
      const key = `${h.broker}:${h.id}`;
      const skip = (reason: Excluded) => excluded.push({ key, broker: h.broker, name: h.name, reason });
      const today = dayIn(now, zoneOf(h.currency));
      // Past its date: the result is whatever the broker books, not a choice any more
      if (!h.qty || (h.option && h.option.expiry < today)) continue;
      const multiplier = h.option?.multiplier ?? 1;
      const { price } = valueOf(account, h, market);
      const covered = h.lots.length > 0 && Math.abs(h.lots.reduce((s, l) => s + l.qty, 0) - h.qty) <= 1e-6 * Math.max(1, Math.abs(h.qty));
      if (price === null) {
        skip('unknownPrice');
        continue;
      }
      if (!covered) {
        skip('unknownCost');
        continue;
      }
      const result = (h.qty * price - h.lots.reduce((s, l) => s + l.qty * l.price, 0)) * multiplier;
      if (result >= 0) continue;
      const kind = kindOf({ broker: h.broker, holding: h.id } as YearData['trades'][number], data.accounts, data.inputs);
      if (!kind) {
        skip('unknownKind');
        continue;
      }
      if (kind === 'crypto') {
        skip('crypto');
        continue;
      }
      const rate = leiRate(data, h.currency, data.year);
      const country = countryFor(h, kind, data);
      const lastDay = kind === 'share' && h.qty > 0 ? lastSellDay(data.year, h.currency) : `${data.year}-12-31`;
      if (rate === null) skip('noRate');
      else if (country === '?') skip('unknownCountry');
      else if (today > lastDay || today.slice(0, 4) !== String(data.year)) skip('tooLate');
      else if (blocked.has('*') || blocked.has(country)) skip('unknownFigures');
      else {
        const uncoversCalls = h.qty > 0 && !h.option && h.code !== null && calls.some((c) => c.broker === h.broker && c.code === h.code);
        positions.push({ key, broker: h.broker, holding: h.id, name: h.name, code: h.code, kind, country, qty: h.qty, currency: h.currency, loss: round2(-result * rate), lastDay, uncoversCalls });
      }
    }
  }
  positions.sort((a, b) => b.loss - a.loss);

  const gains = base.countries.filter((c) => c.country !== '?' && c.net > 0 && !blocked.has('*') && !blocked.has(c.country)).map((c) => ({ country: c.country, net: c.net }));
  const left = new Map(gains.map((g) => [g.country, g.net]));
  const toZero: Record<string, number> = {};
  for (const p of positions) {
    const need = left.get(p.country) ?? 0;
    if (need <= 0) continue;
    const units = Math.abs(p.qty);
    const each = p.loss / units;
    // Whole units, unless only a fraction is held
    const n = Math.min(units, Math.ceil(need / each - 1e-9));
    toZero[p.key] = n;
    left.set(p.country, need - n * each);
  }

  const chosen: Record<string, number> = {};
  const extra = positions.flatMap((p) => {
    const n = Math.min(Math.max(0, picks[p.key] || 0), Math.abs(p.qty));
    if (!n) return [];
    chosen[p.key] = n;
    return [{ country: p.country, lei: -round2((p.loss * n) / Math.abs(p.qty)) }];
  });
  const then = computeYear({ ...data, extra })!;
  const before = outcome(base);
  const after = outcome(then);
  const saved = { tax: before.taxDue - after.taxDue, cass: before.cass - after.cass };
  return {
    year: data.year,
    positions,
    excluded,
    gains,
    toZero,
    picks: chosen,
    before,
    after,
    saved,
    delay: saved.tax,
    unusedLoss: round2(Math.max(0, then.totals.newLosses - base.totals.newLosses)),
  };
}
