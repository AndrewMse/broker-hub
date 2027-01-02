import type { BrokerId, CountryRule, RealTaxResult, TaxInputs, TaxKind } from '../api/types.ts';
import { isCancel, matchSources, withoutCancelled, type Answer } from '../book/cancelled.ts';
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
export type Why = 'history' | 'assigned' | 'order';
type Average = { results: Map<TaxTrade, number>; price: number; currency: string };

interface History {
  /** Days the book holds without a hole */
  spans: Span[];
  premiums: Premiums;
}

/**
 * Sale results on the average price paid, fees included, as Romania counts them. Only when the history
 * is provably complete: a connected account whose trades add up to exactly what it holds now, never
 * short, every fee known, and every day covered since the first purchase. Trades can add up by chance
 * with a year missing. Otherwise the reason why not, and the broker's own figures are used.
 */
function averageResults(trades: TaxTrade[], kind: TaxKind | null, account: BookAccount | undefined, { spans, premiums }: History): Average | Why {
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

  const held = account.holdings.filter((h) => h.id === first.holding).reduce((s, h) => s + h.qty, 0);
  const added = (t: TaxTrade) => premiums.added.get(t) ?? 0;
  let qty = 0;
  let cost = 0;
  let clear = true;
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
      const bought = buys.length === 1 && sales.length === 1 && sold > qty + tiny;
      if (!bought && (Math.max(...costs) - Math.min(...costs)) * sold > 0.005) clear = false;
    }
    for (const t of buys) {
      qty += t.qty;
      cost += t.qty * unit(t);
    }
    for (const t of sales) {
      const sold = -t.qty;
      if (sold > qty + tiny) return 'history';
      const part = (cost * sold) / qty;
      out.set(t, sold * t.price - t.fee! + added(t) - part);
      qty -= sold;
      cost -= part;
    }
  }
  if (Math.abs(qty - held) > tiny) return 'history';
  if (assigned) return 'assigned';
  if (!clear) return 'order';
  // `price`: the average paid per unit of what is still held
  return { results: out, price: qty > tiny ? cost / qty : 0, currency: first.currency };
}

/** One kind for the thing, from whichever of its trades says */
const groupKind = (group: TaxTrade[], accounts: BookAccount[], inputs: TaxInputs) => group.map((t) => kindOf(t, accounts, inputs)).find((k) => k !== null) ?? null;

/**
 * The trades that count, by thing. eToro gives the owned and the borrowed position in something one
 * number, so the borrowed ones are a thing of their own.
 */
function grouped(trades: TaxTrade[], accounts: BookAccount[], inputs: TaxInputs) {
  const standing = withoutCancelled(trades, inputs.answers).filter((t) => t.broker !== 'xtb');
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
  const premiums = premiumsOf(counted, whole, new Set(unsure.map((u) => u.holding)));
  const historyOf = (broker: BrokerId): History => ({ spans: spans.get(broker) ?? [], premiums });
  return { groups, premiums, historyOf };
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
  return typeof average !== 'string' && average.price > 0 && average.currency === of.currency ? average.price : null;
}

export const resultsOf = (trades: TaxTrade[], accounts: BookAccount[], rule: CountryRule, inputs: TaxInputs): Result[] =>
  workedOut(trades, accounts, rule, inputs).results;

/** The results, and the assigned options behind them */
export function workedOut(trades: TaxTrade[], accounts: BookAccount[], rule: CountryRule, inputs: TaxInputs) {
  const { groups, premiums, historyOf } = grouped(trades, accounts, inputs);
  const results = [...groups.values()].flatMap((group) => {
    const kind = groupKind(group, accounts, inputs);
    const average = averageResults(group, kind, accounts.find((a) => a.broker === group[0].broker), historyOf(group[0].broker));
    const country = group.find((t) => t.country)?.country ?? null;
    return group.flatMap((t): Result[] => {
      let amount: number | null;
      if (typeof average !== 'string') {
        if (!average.results.has(t)) return [];
        amount = average.results.get(t)!;
      } else {
        // Nought is an opening trade: there is no result yet
        if (t.realized === 0) return [];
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
  return { results, premiums };
}
