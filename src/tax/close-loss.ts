import type { BrokerId, RealTaxFigures, TaxCertainty, TaxKind } from '../api/types.ts';
import type { Market } from '../book/market.ts';
import type { BookAccount, BookHolding, Lot } from '../book/types.ts';
import { valueOf } from '../book/value.ts';
import { dayIn, lastSellDay, zoneOf } from './dates.ts';
import { averagePrice, countryOf, kindOf, resultsOf } from './trades.ts';
import { round2 } from './round.ts';
import { computeYear, leiRate, type YearData } from './year.ts';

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
  /** What closing `units` of it would lose at today's price, on the cost the tax year uses, in lei. Positive. */
  loss: number;
  /** How much of it to close for that loss: all of it, unless a part alone loses more */
  units: number;
  /** "average": the average price paid. "broker": the broker's oldest purchases first, as the history isn't whole. */
  basis: 'average' | 'broker';
  /** The last day a sale still counts for this year */
  lastDay: string;
  /** Calls you sold that would be left without the shares: buy them back first */
  uncoversCalls: boolean;
  /** Bought at the same time for different prices: for some amounts, which goes first isn't known and matters */
  orderUnknown?: true;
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
  | 'unknownFigures'
  /** The broker shows a loss, but on the average price the tax uses it would be a gain */
  | 'notALoss'
  /** Closing it wouldn't lower this year's tax or CASS */
  | 'savesNothing';

export interface Outcome {
  taxDue: number;
  cass: number;
  /** Of the tax */
  certainty: TaxCertainty;
  cassCertainty: TaxCertainty;
  /** The tax rests on a gain or loss that can be another figure */
  unsure: boolean;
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

/** A part of a holding is closed in whole units; the last fraction only goes with all of it */
export const canClose = (held: number, units: number) => units > 0 && units <= held && (held < 1 || units === held || Number.isInteger(units));

/** Dividends that aren't here can only add to the tax. Other income and XTB touch CASS alone. */
const missingIncome = (f: RealTaxFigures) => f.leftOut.length > 0 || f.gaps.some((g) => g.code === 'etoroNoDividends' && !g.typed);

const outcome = (f: RealTaxFigures): Outcome => ({
  taxDue: f.totals.taxDue,
  cass: f.cass.contribution,
  // A gain that can be another figure leaves the tax worked out, but not final
  certainty: f.countries.some((c) => c.carryUnknown) || (f.cass.certainty === 'unknown' && !f.cass.gainsOnly) ? 'unknown' : missingIncome(f) ? 'atLeast' : 'estimate',
  cassCertainty: f.countries.some((c) => c.carryUnknown) ? 'unknown' : f.cass.certainty,
  unsure: !!f.crypto.unsure || f.countries.some((c) => c.unsure) || f.gaps.some((g) => g.code === 'unknownKind' || g.code === 'unknownCountry'),
});

/** Oldest first, as the broker counts a part sale. Those together in a group have no known order. */
function inOrder(lots: Lot[]): Lot[][] {
  if (lots.some((l) => !l.boughtOn)) return [lots];
  const days = new Map<string, Lot[]>();
  for (const l of lots) days.set(l.boughtOn!, [...(days.get(l.boughtOn!) ?? []), l]);
  return [...days].sort(([a], [b]) => a.localeCompare(b)).flatMap(([, day]) => {
    if (day.some((l) => !l.boughtAt)) return [day];
    const times = new Map<number, Lot[]>();
    for (const l of day) times.set(Date.parse(l.boughtAt!), [...(times.get(Date.parse(l.boughtAt!)) ?? []), l]);
    return [...times].sort(([a], [b]) => a - b).map(([, same]) => same);
  });
}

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

  const lowers = (f: RealTaxFigures) =>
    f.totals.taxDue <= base.totals.taxDue && f.cass.contribution <= base.cass.contribution &&
    f.totals.taxDue + f.cass.contribution < base.totals.taxDue + base.cass.contribution;

  // Countries whose gain isn't fully known. "*": all of them.
  const blocked = new Set<string>();
  for (const r of base.results) {
    if (r.kind === 'crypto') continue;
    if (r.lei === null) blocked.add(r.country === '?' ? '*' : r.country);
    // It could be crypto, whose gain a share loss can't reduce
    if (r.kind === null) blocked.add(r.country);
  }
  for (const c of base.countries) if (c.carryUnknown) blocked.add(c.country);
  if (base.gaps.some((g) => g.code === 'coverage' && (g.status === 'part' || g.status === 'none'))) blocked.add('*');

  // Things a statement and the connection list differently, and the countries their sales count in
  const unsure = new Set(base.gaps.flatMap((g) => (g.code === 'tradesToCheck' || g.code === 'cancelUnclear' ? g.items.map((i) => i.holding) : [])));
  if (unsure.size) for (const r of resultsOf(data.trades, data.accounts, data.rule, data.inputs)) if (unsure.has(r.holding)) blocked.add(r.country);

  const positions: LosingPosition[] = [];
  /** For each position, the result in lei of closing `n` units today, and where that result bends */
  const closing = new Map<string, { lei: (n: number) => number; extra: (n: number) => NonNullable<YearData['extra']>[number]; settled: (n: number) => boolean; steps: number[] }>();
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
      if (price === null) {
        skip('unknownPrice');
        continue;
      }
      const size = Math.abs(h.qty);
      const side = Math.sign(h.qty);
      const covered = h.lots.length > 0 && Math.abs(h.lots.reduce((s, l) => s + l.qty, 0) - h.qty) <= 1e-6 * Math.max(1, size);
      const kind = kindOf({ broker: h.broker, holding: h.id } as YearData['trades'][number], data.accounts, data.inputs);
      // The cost the tax year would use: the average when the history is whole, else the broker's lots
      const average = kind ? averagePrice(data.trades, data.accounts, data.inputs, h) : null;
      if (average === null && !covered) {
        skip('unknownCost');
        continue;
      }
      const groups = inOrder(h.lots);
      // With no known order, the one that loses least is counted on: the cheapest bought first
      const cheapest = groups.flatMap((g) => [...g].sort((a, b) => side * (a.price - b.price)));
      const dearest = groups.flatMap((g) => [...g].sort((a, b) => side * (b.price - a.price)));
      const costOf = (n: number, lots = cheapest) => {
        if (average !== null) return average * n;
        let left = n;
        return lots.reduce((cost, l) => {
          const take = Math.min(left, Math.abs(l.qty));
          left -= take;
          return cost + take * l.price;
        }, 0);
      };
      const result = (n: number) => side * (n * price - costOf(n)) * multiplier;
      let sum = 0;
      const steps = average !== null ? [size] : cheapest.map((l, i) => (i === cheapest.length - 1 ? size : Math.min(size, (sum += Math.abs(l.qty)))));
      // The result is straight between two steps, so the best amount that can be closed is next to one
      const rate = leiRate(data, h.currency, data.year);
      /** Whether the order, where it isn't known, makes no more than a leu of difference */
      const settled = (n: number) => average !== null || Math.abs(costOf(n, dearest) - costOf(n)) * multiplier * (rate ?? 1) <= 1;
      const near = [...(size >= 1 ? [1] : []), ...steps.flatMap((n) => [n, Math.floor(n), Math.ceil(n)])].filter((n) => canClose(size, n) && settled(n));
      const units = near.reduce((best, n) => (result(n) < result(best) || (result(n) === result(best) && n > best) ? n : best), near[0]);
      if (!(result(units) < -1e-9)) {
        // A holding in profit isn't listed, unless the broker makes it look like a loss
        if (covered && side * (h.qty * side * price - h.lots.reduce((s, l) => s + Math.abs(l.qty) * l.price, 0)) < 0) skip('notALoss');
        continue;
      }
      if (!kind) {
        skip('unknownKind');
        continue;
      }
      if (kind === 'crypto') {
        skip('crypto');
        continue;
      }
      const country = countryFor(h, kind, data);
      // A fund sold later may only count next year, which isn't settled
      const lastDay = (kind === 'share' || kind === 'fund') && h.qty > 0 ? lastSellDay(data.year, h.currency) : `${data.year}-12-31`;
      if (rate === null) skip('noRate');
      else if (country === '?') skip('unknownCountry');
      else if (today > lastDay || today.slice(0, 4) !== String(data.year)) skip('tooLate');
      else if (blocked.has('*') || blocked.has(country) || unsure.has(h.id)) skip('unknownFigures');
      else {
        const lei = (n: number) => round2(result(n) * rate);
        // On the broker's cost, tax can count another one. A contract's own result is the broker's.
        const byBroker = average === null && kind !== 'option' && kind !== 'cfd';
        const extra = (n: number) => ({ country, lei: lei(n), ...(byBroker ? { most: h.qty > 0 ? round2(n * price * multiplier * rate) : Infinity } : !settled(n) && { most: lei(n) }) });
        // The same year worked out with the sale and without it
        if (!lowers(computeYear({ ...data, extra: [extra(units)] })!)) {
          skip('savesNothing');
          continue;
        }
        closing.set(key, { lei, extra, settled, steps: [...steps.filter((n) => n < units), units] });
        const uncoversCalls = h.qty > 0 && !h.option && h.code !== null && calls.some((c) => c.broker === h.broker && c.code === h.code);
        const basis = average !== null ? ('average' as const) : ('broker' as const);
        positions.push({ key, broker: h.broker, holding: h.id, name: h.name, code: h.code, kind, country, qty: h.qty, currency: h.currency, loss: -lei(units), units, basis, lastDay, uncoversCalls, ...(steps.some((n) => !settled(n)) && { orderUnknown: true as const }) });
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
    const { lei, settled, steps } = closing.get(p.key)!;
    const size = Math.abs(p.qty);
    // Between two steps the loss grows evenly, so the amount that is enough can be worked out
    let from = 0;
    let lost = 0;
    let n = p.units;
    for (const to of steps) {
      const total = -lei(to);
      if (total >= need) {
        // Enough may have been reached before, at an amount where the order isn't known
        const enough = lost >= need ? from : from + ((need - lost) * (to - from)) / (total - lost);
        const closable = [enough, to].map((x) => {
          const whole = Math.ceil(x - 1e-9);
          return canClose(size, whole) ? whole : size < 1 ? Math.min(to, x) : p.units;
        });
        // Rounded up past a step, it may lose less again
        const fits = closable.find((x) => settled(x) && -lei(x) >= need - 0.01);
        if (fits) {
          n = fits;
          break;
        }
      }
      from = to;
      lost = total;
    }
    toZero[p.key] = n;
    left.set(p.country, need + lei(n));
  }

  const chosen: Record<string, number> = {};
  const extra = positions.flatMap((p) => {
    const n = Math.min(Math.max(0, picks[p.key] || 0), Math.abs(p.qty));
    if (!n) return [];
    chosen[p.key] = n;
    return [closing.get(p.key)!.extra(n)];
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
