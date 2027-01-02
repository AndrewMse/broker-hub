import type { BrokerId, CountryRule, RealTaxResult, TaxInputs, TaxKind } from '../api/types.ts';
import { fromFile, isCancel, matchSources, settleCancelled, withoutCancelled, type Answer } from '../book/cancelled.ts';
import type { BookAccount, BookHolding, BookTrade } from '../book/types.ts';
import { coveredSpans, joinedSpans, type Span } from './covered.ts';
import { exchangeDay, lastSellDay, zoneOf } from './dates.ts';
import { premiumsOf, sameMoment, type Premiums } from './premiums.ts';

/** The book's trades into results, one per sale, in the trade's own currency. Pure. */

export type TaxTrade = BookTrade;

export type Result = Omit<RealTaxResult, 'lei'> & {
  countYear: number;
  /** The fee wasn't given, so the result may be before fees */
  feeUnknown: boolean;
  /** Why it is the broker's own figure */
  why?: Why;
};

export const brokerCountry: Record<BrokerId, string> = { ibkr: 'IE', etoro: 'CY', xtb: 'RO' };
const tiny = 1e-6;

/** Each trade once, though a statement and the connection may both list it. See `matchSources`. */
export function countedTrades<T extends BookTrade>(trades: T[], answers: Answer[] = []): T[] {
  const { copies } = matchSources(trades, answers);
  return trades.filter((t) => !copies.has(t));
}

/** The pairs that can't be squared, and those the owner settled */
export const tradesToCheck = (trades: TaxTrade[], answers: Answer[] = []) => {
  const { unsure, answered } = matchSources(withoutCancelled(trades, answers), answers);
  return { unsure, answered };
};

const kindOfForm: Record<BookHolding['form'], TaxKind | null> = { share: 'share', etf: 'fund', cfd: 'cfd', option: 'option', crypto: 'crypto', bond: null, other: null };

export function kindOf(t: TaxTrade, accounts: BookAccount[], inputs: TaxInputs): TaxKind | null {
  // A borrowed position can have the same number as the thing itself, whatever that was typed as
  if (t.form === 'cfd') return 'cfd';
  const typed = inputs.instruments.find((i) => i.holding === t.holding)?.kind;
  if (typed) return typed;
  if (t.form) return kindOfForm[t.form];
  const held = accounts.find((a) => a.broker === t.broker)?.holdings.find((h) => h.id === t.holding);
  return held ? kindOfForm[held.form] : null;
}

/** "?" when not known. A CFD is a contract with the broker, so it is always the broker's country. */
export function countryOf(holding: { broker: BrokerId; id: string; kind: TaxKind | null; country: string | null }, rule: CountryRule, inputs: TaxInputs) {
  if (rule === 'broker' || holding.kind === 'cfd') return brokerCountry[holding.broker];
  return inputs.instruments.find((i) => i.holding === holding.id)?.country ?? holding.country ?? '?';
}

/** Why the broker's own figure stands in for the average price */
export type Why = 'history' | 'assigned' | 'order' | 'differs';
type Average = {
  results: Map<TaxTrade, number>;
  price: number;
  currency: string;
  /** Whether the broker's cost of what is still held is explained by the trades. Null when it gives none. */
  costFits: boolean | null;
};

interface History {
  /** Days the book holds without a hole */
  spans: Span[];
  premiums: Premiums;
  /** Things with a cancelled trade that could be another one: see `settleCancelled` */
  either: Set<string>;
}

const sum = <T>(list: T[], of: (x: T) => number) => list.reduce((s, x) => s + of(x), 0);
/** How far rounding can put a trade's money off: a file rounds the price of a summed row */
const slack = (t: TaxTrade) => 0.011 + Math.abs(t.qty * t.price) * (fromFile(t) ? 5e-5 : 1e-6);

/** A file's row can add up purchases at prices a little apart: how far a part of it can be off */
const spread = (t: TaxTrade) => (fromFile(t) ? Math.abs(t.qty * t.price) * 0.002 + Math.abs(t.fee ?? 0) : 0);

/** Units bought, what each cost, and how far the cost of only some of them can be off */
interface Bought {
  qty: number;
  each: number;
  spread: number;
}

/**
 * The broker's own way of counting, oldest purchases first, to see whether its results follow from the
 * trades. They don't when a split, or anything else the trades don't show, changed what was held.
 * Purchases with nothing to tell which came first can go in any order, which leaves a range.
 */
function oldestFirst() {
  const steps: Bought[][] = [];
  let sold = 0;
  let given = 0;
  let off = 0.05;
  let fits: boolean | null = true;
  /** The least and the most that the first `sold` units can have cost */
  const range = () => {
    let left = sold;
    let [low, high] = [0, 0];
    for (const step of steps) {
      if (left <= tiny) break;
      const all = sum(step, (l) => l.qty);
      const loose = left < all - tiny ? sum(step, (l) => l.spread) : 0;
      const take = (list: Bought[]) => {
        let need = Math.min(left, all);
        return sum(list, (l) => {
          const part = Math.min(need, l.qty);
          need -= part;
          return part * l.each;
        });
      };
      const sorted = [...step].sort((a, b) => a.each - b.each);
      low += take(sorted) - loose;
      high += take(sorted.toReversed()) + loose;
      left -= Math.min(left, all);
    }
    return { low, high };
  };
  const within = (amount: number, { low, high }: { low: number; high: number }) => amount >= low - off && amount <= high + off;
  return {
    /** `result`: what the broker says the purchases themselves made. Nothing, unless something was sold short. */
    buy(lots: Bought[], slack: number, result: number) {
      if (!lots.length) return;
      steps.push(lots);
      off += slack;
      if (result > 0.02) fits = false;
    },
    /** `cost`: what the sold units cost, as the broker's result has it. Null when it gives none. */
    sell(qty: number, cost: number | null, slack: number) {
      if (qty <= tiny) return;
      sold += qty;
      off += slack;
      if (cost === null) fits &&= null;
      else if (fits) {
        given += cost;
        fits = within(given, range());
      }
    },
    fits: () => fits,
    /** Whether what is still held can have cost `amount` */
    leaves(amount: number) {
      const total = sum(steps, (step) => sum(step, (l) => l.qty * l.each));
      return within(total - amount, range());
    },
  };
}

/**
 * Sale results on the average price paid, fees included, as Romania counts them. Only when the history
 * is provably complete: a connected account whose trades add up to exactly what it holds now, never
 * short, every fee known, and every day covered since the first purchase. Trades can add up by chance
 * with a year missing, or with two splits that undo each other, so the broker's own results must follow
 * from the trades too. Otherwise the reason why not, and the broker's own figures are used.
 */
function averageResults(trades: TaxTrade[], kind: TaxKind | null, account: BookAccount | undefined, { spans, premiums, either }: History): Average | Why {
  // Options and CFDs have a multiplier or funding the trades don't carry
  if (account?.source !== 'connected' || (kind !== 'share' && kind !== 'fund' && kind !== 'crypto')) return 'history';
  // A cancellation of a trade that isn't here can't be averaged
  if (trades.some(isCancel)) return 'history';
  const ordered = [...trades].sort((a, b) => a.at.slice(0, 10).localeCompare(b.at.slice(0, 10)) || a.at.localeCompare(b.at));
  const first = ordered[0];
  const until = account.asOf.slice(0, 10);
  if (ordered.some((t) => t.fee === null || t.currency !== first.currency || t.at.slice(0, 10) > until)) return 'history';
  if (!joinedSpans(spans, kind === 'crypto').some((s) => s.from <= first.at.slice(0, 10) && s.to >= until)) return 'history';
  const assigned = premiums.loose.has(`${first.broker}|${first.holding}`);

  const holdings = account.holdings.filter((h) => h.id === first.holding);
  const held = holdings.reduce((s, h) => s + h.qty, 0);
  const added = (t: TaxTrade) => premiums.added.get(t) ?? 0;
  let qty = 0;
  let cost = 0;
  let clear = true;
  const check = oldestFirst();
  const out = new Map<TaxTrade, number>();
  for (let i = 0; i < ordered.length; ) {
    // Trades with nothing to tell which came first
    const group = [ordered[i++]];
    while (i < ordered.length && group.some((t) => sameMoment(t, ordered[i]))) group.push(ordered[i++]);
    const buys = group.filter((t) => t.qty > 0);
    const sales = group.filter((t) => t.qty < 0);
    const unit = (t: TaxTrade) => t.price + (t.fee! - added(t)) / t.qty;
    if (buys.length && sales.length) {
      const sold = -sales.reduce((s, t) => s + t.qty, 0);
      const costs = [...buys.map(unit), ...(qty > tiny ? [cost / qty] : [])];
      // More sold than was held: bought first, or sold short first. Buying back has a result, unless it is
      // at the very price of the sale.
      const even = (b: TaxTrade) => qty > tiny && sales.some((s) => Math.abs(unit(b) - s.price + (s.fee! - added(s)) / -s.qty) * b.qty <= 0.02);
      const crossing = sold > qty + tiny;
      if (crossing && buys.some((b) => b.realized !== 0 || even(b))) clear = false;
      const bought = buys.length === 1 && sales.length === 1 && crossing;
      if (!bought && (Math.max(...costs) - Math.min(...costs)) * sold > 0.005) clear = false;
    }
    for (const t of buys) {
      qty += t.qty;
      cost += t.qty * unit(t);
    }
    check.buy(buys.map((t) => ({ qty: t.qty, each: unit(t), spread: spread(t) })), sum(buys, slack), sum(buys, (t) => Math.abs(t.realized ?? 0)));
    for (const t of sales) {
      const sold = -t.qty;
      if (sold > qty + tiny) return 'history';
      const part = (cost * sold) / qty;
      out.set(t, sold * t.price - t.fee! + added(t) - part);
      qty -= sold;
      cost -= part;
    }
    check.sell(-sum(sales, (t) => t.qty), sales.some((t) => t.realized === null) ? null : sum(sales, (t) => -t.qty * t.price - t.fee! + added(t) - t.realized!), sum(sales, slack));
  }
  if (Math.abs(qty - held) > tiny) return 'history';
  if (assigned) return 'assigned';
  if (!clear) return 'order';
  if (either.has(`${first.broker}|${first.holding}`)) return 'differs';
  const lots = holdings.flatMap((h) => h.lots);
  const costFits = qty > tiny && Math.abs(sum(lots, (l) => l.qty) - qty) <= tiny ? check.leaves(sum(lots, (l) => l.qty * l.price)) : null;
  const fits = check.fits();
  // Without the broker's results, what it says the rest has cost must do
  if (fits === false || (fits === null && !costFits)) return fits === null && costFits === null ? 'history' : 'differs';
  // `price`: the average paid per unit of what is still held
  return { results: out, price: qty > tiny ? cost / qty : 0, currency: first.currency, costFits };
}

/** One kind for the thing, from whichever of its trades says */
const groupKind = (group: TaxTrade[], accounts: BookAccount[], inputs: TaxInputs) => group.map((t) => kindOf(t, accounts, inputs)).find((k) => k !== null) ?? null;

/**
 * The trades that count, by thing. eToro gives the owned and the borrowed position in something one
 * number, so the borrowed ones are a thing of their own.
 */
function grouped(trades: TaxTrade[], accounts: BookAccount[], inputs: TaxInputs) {
  const settled = settleCancelled(trades.filter((t) => t.broker !== 'xtb'), inputs.answers);
  const { standing, unclear, either } = settled;
  const { copies, unsure } = matchSources(standing, inputs.answers);
  const counted = standing.filter((t) => !copies.has(t));
  const groups = new Map<string, TaxTrade[]>();
  for (const t of counted) {
    const key = `${t.broker}|${t.holding}${t.form === 'cfd' ? '|cfd' : ''}`;
    const group = groups.get(key);
    if (group) group.push(t);
    else groups.set(key, [t]);
  }
  const spans = new Map((['ibkr', 'etoro'] as const).map((b) => [b as BrokerId, coveredSpans(b, accounts, trades, inputs).spans]));
  const whole = (broker: BrokerId, from: string) => {
    const until = accounts.find((a) => a.broker === broker)?.asOf.slice(0, 10);
    return !!until && joinedSpans(spans.get(broker) ?? []).some((s) => s.from <= from && s.to >= until);
  };
  const premiums = premiumsOf(counted, whole, new Set([...unsure.map((u) => u.holding), ...unclear.map((u) => u.cancel.holding)]));
  const historyOf = (broker: BrokerId): History => ({ spans: spans.get(broker) ?? [], premiums, either });
  return { groups, premiums, historyOf, unclear };
}

/**
 * What the tax year would take as the cost of one unit of a holding sold now, fees included. Null when
 * the history isn't provably whole, and the broker's own purchases then stand in.
 */
export function averagePrice(trades: TaxTrade[], accounts: BookAccount[], inputs: TaxInputs, of: { broker: BrokerId; id: string; currency: string }) {
  const { groups, historyOf } = grouped(trades, accounts, inputs);
  const group = groups.get(`${of.broker}|${of.id}`);
  if (!group) return null;
  const average = averageResults(group, groupKind(group, accounts, inputs), accounts.find((a) => a.broker === of.broker), historyOf(of.broker));
  // A cost the broker changed without a trade, as when a part was split off, is its own again
  return typeof average !== 'string' && average.costFits !== false && average.price > 0 && average.currency === of.currency ? average.price : null;
}

export const resultsOf = (trades: TaxTrade[], accounts: BookAccount[], rule: CountryRule, inputs: TaxInputs): Result[] =>
  workedOut(trades, accounts, rule, inputs).results;

/**
 * Trades the broker gives a result of nought that did close something, and so came out even. The others
 * opened a position, or are options that ended in shares, whose money is in the result of those.
 */
function brokeEven(group: TaxTrade[], account: BookAccount | undefined) {
  const out = new Set<TaxTrade>();
  const into = (t: TaxTrade) => (t.form === 'option' || !!t.option) && (t.how ? t.how !== 'expired' : t.price === 0);
  const ordered = group.filter((t) => !isCancel(t)).sort((a, b) => a.at.localeCompare(b.at) || Number(into(a)) - Number(into(b)));
  // Counted back from what is held now, since the first purchases may be missing. Fewer shares than were
  // bought can also be a split, not something sold short.
  const now = account?.source === 'connected' ? sum(account.holdings.filter((h) => h.id === group[0].holding && (h.form === 'cfd') === (group[0].form === 'cfd')), (h) => h.qty) : null;
  const before = now === null ? 0 : now - sum(ordered, (t) => t.qty);
  let qty = group[0].form === 'option' || group[0].form === 'cfd' ? before : Math.max(0, before);
  for (const t of ordered) {
    const closes = t.broker === 'etoro' || !!t.closes || (Math.abs(qty) > tiny && Math.sign(qty) !== Math.sign(t.qty));
    if (t.realized === 0 && closes && !into(t)) out.add(t);
    qty += t.qty;
  }
  return out;
}

/** The results, the assigned options behind them, and the cancellations that can't be tied to a trade */
export function workedOut(trades: TaxTrade[], accounts: BookAccount[], rule: CountryRule, inputs: TaxInputs) {
  const { groups, premiums, historyOf, unclear } = grouped(trades, accounts, inputs);
  const results = [...groups.values()].flatMap((group) => {
    const kind = groupKind(group, accounts, inputs);
    const average = averageResults(group, kind, accounts.find((a) => a.broker === group[0].broker), historyOf(group[0].broker));
    const country = group.find((t) => t.country)?.country ?? null;
    const even = brokeEven(group, accounts.find((a) => a.broker === group[0].broker));
    return group.flatMap((t): Result[] => {
      let amount: number | null;
      if (typeof average !== 'string') {
        if (!average.results.has(t)) return [];
        amount = average.results.get(t)!;
      } else {
        // Nought is mostly an opening trade: there is no result yet
        if (t.realized === 0 && !even.has(t)) return [];
        amount = t.realized;
      }
      const on = exchangeDay(t.at, zoneOf(t.currency, kind === 'crypto'));
      const year = Number(on.slice(0, 4));
      // Shares count when they are paid for, everything else on the day of the trade
      const paidLate = (kind === 'share' || kind === null) && t.qty < 0 && on > lastSellDay(year, t.currency);
      return [
        {
          broker: t.broker,
          holding: t.holding,
          on,
          countYear: paidLate ? year + 1 : year,
          kind,
          country: countryOf({ broker: t.broker, id: t.holding, kind, country }, rule, inputs),
          currency: t.currency,
          amount,
          basis: typeof average === 'string' ? 'broker' : 'average',
          ...(typeof average === 'string' && { why: average }),
          feeUnknown: t.fee === null,
        },
      ];
    });
  });
  return { results, premiums, unclear };
}
