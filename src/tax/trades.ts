import type { BrokerId, CountryRule, RealTaxResult, TaxInputs, TaxKind } from '../api/types.ts';
import { fromFile, isCancel, matchSources, settleCancelled, type Answer } from '../book/cancelled.ts';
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
  /** Why it is the broker's own figure, when it isn't surely the right one */
  why?: Why;
  /** With `short`: what it is on the average instead */
  other?: number;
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
  const settled = settleCancelled(trades, answers);
  const found = matchSources(settled.standing, answers);
  const add = <P extends { key: string }>(list: P[], more: P[]) => [...list, ...more.filter((p) => !list.some((l) => l.key === p.key))];
  return { unsure: add(found.unsure, settled.asked), answered: add(found.answered, settled.answered) };
};

const kindOfForm: Record<BookHolding['form'], TaxKind | null> = { share: 'share', etf: 'fund', cfd: 'cfd', option: 'option', crypto: 'crypto', bond: null, other: null };

export function kindOf(t: TaxTrade, accounts: BookAccount[], inputs: TaxInputs): TaxKind | null {
  // A borrowed position can have the same number as the thing itself, whatever that was typed as,
  // and eToro's on gold or a currency have another form, but say what they are in their number
  if (t.form === 'cfd' || /^etoro:.*:cfd(:|$)/.test(t.holding)) return 'cfd';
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
/** `short`: sold short at several prices, where the average and the broker's oldest-first differ and no rule is known */
export type Why = 'history' | 'assigned' | 'order' | 'differs' | 'short';
type Average = {
  results: Map<TaxTrade, number>;
  /** Those of them where the broker's own result has to stand in */
  short: Set<TaxTrade>;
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

/** A file's row can add up fills at prices a little apart: how far a part of it can be off */
const spread = (t: TaxTrade) => (fromFile(t) ? Math.abs(t.qty * t.price) * 0.002 + Math.abs(t.fee ?? 0) : 0);

/** Opening cost or proceeds per unit, and how far the amount for part of the lot can be off */
interface OpeningLot {
  qty: number;
  each: number;
  spread: number;
}

/**
 * The broker's own way of counting, oldest opening trades first, to see whether its results follow from the
 * trades. They don't when a split, or anything else the trades don't show, changed what was held.
 * Opening trades with nothing to tell which came first can go in any order, which leaves a range.
 */
function oldestFirst() {
  const steps: OpeningLot[][] = [];
  let closed = 0;
  let given = 0;
  let off = 0.05;
  let fits: boolean | null = true;
  /** The range of opening costs or proceeds for the units already closed */
  const range = () => {
    let left = closed;
    let [low, high] = [0, 0];
    for (const step of steps) {
      if (left <= tiny) break;
      const all = sum(step, (l) => l.qty);
      const loose = left < all - tiny ? sum(step, (l) => l.spread) : 0;
      const take = (list: OpeningLot[]) => {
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
    /** Opening trades have no result of their own. */
    open(lots: OpeningLot[], slack: number, hasResult: boolean) {
      if (!lots.length) return;
      steps.push(lots);
      off += slack;
      if (hasResult) fits = false;
    },
    /** The opening cost or proceeds implied by the broker's result. */
    close(qty: number, basis: number | null, slack: number) {
      if (qty <= tiny) return;
      closed += qty;
      off += slack;
      if (basis === null) fits &&= null;
      else if (fits) {
        given += basis;
        fits = within(given, range());
      }
    },
    fits: () => fits,
    /** Whether the remaining position can have an opening basis of `amount` */
    leaves(amount: number) {
      const total = sum(steps, (step) => sum(step, (l) => l.qty * l.each));
      return within(total - amount, range());
    },
  };
}

/**
 * Closing results on the average opening price, fees included. Only when the history
 * is provably complete: a connected account whose trades add up to exactly what it holds now, every
 * fee known, and every day covered since the first opening trade. Trades can add up by chance
 * with a year missing, or with two splits that undo each other, so the broker's own results must follow
 * from the trades too. Otherwise the reason why not, and the broker's own figures are used.
 *
 * The average is the rule for what was bought. For what was sold short none is known, so there the average
 * stands only where the broker's results are the same. `short`: where they aren't, with the average.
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
  let basis = 0;
  let clear = true;
  const long = oldestFirst();
  const short = oldestFirst();
  const unit = (t: TaxTrade) => t.price + (t.fee! - added(t)) / t.qty;
  const lot = (t: TaxTrade, qty = Math.abs(t.qty)): OpeningLot => ({ qty, each: unit(t), spread: spread(t) });
  const hasResult = (t: TaxTrade) => Math.abs(t.realized ?? 0) > 0.02;
  const markedClose = (t: TaxTrade) => !!t.closes || hasResult(t);
  const out = new Map<TaxTrade, number>();
  // Each short sale from nothing held to nothing held, as the oldest sales of one don't reach into the next:
  // what closed it, the prices it was sold at after fees, and how far rounding can put it off
  const newTrip = () => ({ covers: [] as TaxTrade[], at: [] as number[], off: 0.02 });
  let trip = newTrip();
  const trips = [trip];
  for (let i = 0; i < ordered.length; ) {
    // Trades with nothing to tell which came first
    const group = [ordered[i++]];
    while (i < ordered.length && group.some((t) => sameMoment(t, ordered[i]))) group.push(ordered[i++]);
    const buys = group.filter((t) => t.qty > 0);
    const sales = group.filter((t) => t.qty < 0);
    let side = Math.sign(qty);
    if (!side) {
      // From flat, a reported close can identify which direction opened first.
      const shortRoundTrip = buys.length === 1 && sales.length === 1 && markedClose(buys[0]) && sales[0].realized === 0 && !sales[0].closes;
      const firstShort = !buys.length || shortRoundTrip;
      side = firstShort ? -1 : 1;
    }
    const [opens, closes, check, other] = side > 0 ? [buys, sales, long, short] as const : [sales, buys, short, long] as const;
    let size = Math.abs(qty);
    if (buys.length && sales.length) {
      const closed = sum(closes, (t) => Math.abs(t.qty));
      const prices = [...opens.map(unit), ...(size > tiny ? [basis / size] : [])];
      // If it could have crossed through zero, a trade on the opening side must have opened only.
      const even = (t: TaxTrade) => closes.some((c) => Math.abs(unit(t) - unit(c)) * Math.abs(t.qty) <= 0.02);
      const crossing = closed > size + tiny;
      const mayCloseEven = size > tiny || !closes.some(markedClose);
      if (crossing && opens.some((t) => t.realized !== 0 || t.closes || (mayCloseEven && even(t)))) clear = false;
      const openingFirst = opens.length === 1 && closes.length === 1 && crossing;
      if (!openingFirst && (Math.max(...prices) - Math.min(...prices)) * closed > 0.005) clear = false;
    }
    if (side < 0) {
      trip.at.push(...opens.map(unit));
      trip.off += sum(group, slack);
    }
    for (const t of opens) {
      size += Math.abs(t.qty);
      basis += Math.abs(t.qty) * unit(t);
    }
    check.open(opens.map((t) => lot(t)), sum(opens, slack), opens.some(hasResult));
    const flipped: OpeningLot[] = [];
    let closed = 0;
    let implied: number | null = 0;
    let flippedResult = false;
    for (const t of closes) {
      const units = Math.abs(t.qty);
      const part = Math.min(size, units);
      if (part > tiny) {
        const used = (basis * part) / size;
        // If the trade reverses the position, split its fee between the closing and opening units.
        const value = part === units ? units * t.price - side * (t.fee! - added(t)) : part * unit(t);
        out.set(t, side > 0 ? value - used : used - value);
        if (side < 0) trip.covers.push(t);
        size -= part;
        basis -= used;
        closed += part;
        implied = implied === null || t.realized === null ? null : implied + value - side * t.realized;
      }
      if (units - part > tiny) {
        flipped.push(lot(t, units - part));
        if (part <= tiny && hasResult(t)) flippedResult = true;
      }
    }
    check.close(closed, implied, sum(closes, slack));
    other.open(flipped, sum(closes, slack), flippedResult);
    if (flipped.length || size <= tiny) trips.push((trip = newTrip()));
    if (flipped.length) {
      if (side > 0) {
        trip.at = flipped.map((l) => l.each);
        trip.off += sum(closes, slack);
      }
      qty = -side * sum(flipped, (l) => l.qty);
      basis = sum(flipped, (l) => l.qty * l.each);
    } else {
      qty = size > tiny ? side * size : 0;
      if (!qty) basis = 0;
    }
  }
  if (Math.abs(qty - held) > tiny) return 'history';
  if (assigned) return 'assigned';
  if (!clear) return 'order';
  if (either.has(`${first.broker}|${first.holding}`)) return 'differs';
  const lots = holdings.flatMap((h) => h.lots);
  const [remaining, opposite] = qty < 0 ? [short, long] : [long, short];
  const costFits = qty && Math.abs(sum(lots, (l) => l.qty) - qty) <= tiny ? remaining.leaves(sum(lots, (l) => Math.abs(l.qty) * l.price)) : null;
  const [remainingFits, oppositeFits] = [remaining.fits(), opposite.fits()];
  // Missing results can be checked against the remaining lots on the same side.
  if (remainingFits === false || oppositeFits === false) return 'differs';
  if (oppositeFits === null || (remainingFits === null && costFits === null)) return 'history';
  if (remainingFits === null && !costFits) return 'differs';
  const apart = trips.filter(({ covers, off }) => !covers.every((t) => t.realized !== null && Math.abs(out.get(t)! - t.realized) <= off));
  // Nor is there one cost for what was sold short at several prices
  const several = qty < 0 && (Math.max(...trip.at) - Math.min(...trip.at)) * -qty > trip.off;
  return { results: out, short: new Set(apart.flatMap((t) => t.covers)), price: qty && !several ? basis / Math.abs(qty) : 0, currency: first.currency, costFits };
}

/** One kind for the thing, from whichever of its trades says */
const groupKind = (group: TaxTrade[], accounts: BookAccount[], inputs: TaxInputs) => group.map((t) => kindOf(t, accounts, inputs)).find((k) => k !== null) ?? null;

/**
 * The trades that count, by thing. eToro gives the owned and the borrowed position in something one
 * number, so the borrowed ones are a thing of their own.
 */
function grouped(trades: TaxTrade[], accounts: BookAccount[], inputs: TaxInputs) {
  const settled = settleCancelled(trades.filter((t) => t.broker !== 'xtb'), inputs.answers);
  const { standing, unclear, either, asked } = settled;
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
  const premiums = premiumsOf(counted, whole, new Set([...[...unsure, ...asked].map((u) => u.holding), ...unclear.map((u) => u.cancel.holding)]));
  const historyOf = (broker: BrokerId): History => ({ spans: spans.get(broker) ?? [], premiums, either });
  return { groups, premiums, historyOf, unclear };
}

/**
 * The average cost or short-sale proceeds per unit of the current position, fees included.
 * Null when the history doesn't prove the average.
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
function brokeEven(group: TaxTrade[], account: BookAccount | undefined, nothingLeft: Set<TaxTrade>) {
  const out = new Set<TaxTrade>();
  const into = (t: TaxTrade) => (t.form === 'option' || !!t.option) && (t.how ? t.how !== 'expired' : t.price === 0 && !nothingLeft.has(t));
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
    // Each contract is settled by the broker, so its own result is the answer
    const contract = kind === 'option' || kind === 'cfd';
    const country = group.find((t) => t.country)?.country ?? null;
    const even = brokeEven(group, accounts.find((a) => a.broker === group[0].broker), premiums.even);
    return group.flatMap((t): Result[] => {
      let amount: number | null;
      let why: Why | undefined;
      let other: number | undefined;
      if (typeof average !== 'string') {
        if (!average.results.has(t)) return [];
        amount = average.results.get(t)!;
        if (average.short.has(t)) [why, other, amount] = ['short', amount, t.realized];
      } else {
        if (!contract) why = average;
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
          basis: why || contract ? 'broker' : 'average',
          ...(why && { why }),
          ...(other !== undefined && { other }),
          feeUnknown: t.fee === null,
        },
      ];
    });
  });
  return { results, premiums, unclear };
}
