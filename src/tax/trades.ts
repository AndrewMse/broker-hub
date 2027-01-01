import type { BrokerId, CountryRule, RealTaxResult, TaxInputs, TaxKind } from '../api/types.ts';
import { isCancel, matchSources, withoutCancelled, type Answer } from '../book/cancelled.ts';
import type { BookAccount, BookHolding, BookTrade } from '../book/types.ts';
import { exchangeDay, lastSellDay, zoneOf } from './dates.ts';

/** The book's trades into results, one per sale, in the trade's own currency. Pure. */

export type TaxTrade = BookTrade;

export type Result = Omit<RealTaxResult, 'lei'> & {
  countYear: number;
  /** The fee wasn't given, so the result may be before fees */
  feeUnknown: boolean;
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

/**
 * Sale results on the average price paid, fees included, as Romania counts them. Only when the history
 * is provably complete: a connected account whose trades add up to exactly what it holds now, never
 * short, every fee known. Otherwise null, and the broker's own figures are used.
 */
function averageResults(trades: TaxTrade[], kind: TaxKind | null, account: BookAccount | undefined): { results: Map<TaxTrade, number>; price: number; currency: string } | null {
  // Options and CFDs have a multiplier or funding the trades don't carry
  if (account?.source !== 'connected' || (kind !== 'share' && kind !== 'fund' && kind !== 'crypto')) return null;
  // A cancellation of a trade that isn't here can't be averaged
  if (trades.some(isCancel)) return null;
  const ordered = [...trades].sort((a, b) => a.at.localeCompare(b.at) || b.qty - a.qty);
  const first = ordered[0];
  if (ordered.some((t) => t.fee === null || t.currency !== first.currency || t.at.slice(0, 10) > account.asOf.slice(0, 10))) return null;
  const held = account.holdings.filter((h) => h.id === first.holding).reduce((s, h) => s + h.qty, 0);
  let qty = 0;
  let cost = 0;
  const out = new Map<TaxTrade, number>();
  for (const t of ordered) {
    if (t.qty > 0) {
      qty += t.qty;
      cost += t.qty * t.price + t.fee!;
      continue;
    }
    const sold = -t.qty;
    if (sold > qty + tiny) return null;
    const part = (cost * sold) / qty;
    out.set(t, sold * t.price - t.fee! - part);
    qty -= sold;
    cost -= part;
  }
  // `price`: the average paid per unit of what is still held
  return Math.abs(qty - held) <= tiny ? { results: out, price: qty > tiny ? cost / qty : 0, currency: first.currency } : null;
}

/** One kind for the thing, from whichever of its trades says */
const groupKind = (group: TaxTrade[], accounts: BookAccount[], inputs: TaxInputs) => group.map((t) => kindOf(t, accounts, inputs)).find((k) => k !== null) ?? null;

/**
 * What the tax year would take as the cost of one unit of a holding sold now, fees included. Null when
 * the history isn't provably whole, and the broker's own purchases then stand in.
 */
export function averagePrice(trades: TaxTrade[], accounts: BookAccount[], inputs: TaxInputs, of: { broker: BrokerId; id: string; currency: string }) {
  const group = countedTrades(withoutCancelled(trades, inputs.answers), inputs.answers).filter((t) => t.broker === of.broker && t.holding === of.id);
  if (!group.length) return null;
  const average = averageResults(group, groupKind(group, accounts, inputs), accounts.find((a) => a.broker === of.broker));
  return average && average.price > 0 && average.currency === of.currency ? average.price : null;
}

export function resultsOf(trades: TaxTrade[], accounts: BookAccount[], rule: CountryRule, inputs: TaxInputs): Result[] {
  const groups = new Map<string, TaxTrade[]>();
  for (const t of countedTrades(withoutCancelled(trades, inputs.answers), inputs.answers)) {
    if (t.broker === 'xtb') continue;
    const key = `${t.broker}|${t.holding}`;
    groups.set(key, [...(groups.get(key) ?? []), t]);
  }
  return [...groups.values()].flatMap((group) => {
    const kind = groupKind(group, accounts, inputs);
    const average = averageResults(group, kind, accounts.find((a) => a.broker === group[0].broker));
    const country = group.find((t) => t.country)?.country ?? null;
    return group.flatMap((t): Result[] => {
      let amount: number | null;
      if (average) {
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
          basis: average ? 'average' : 'broker',
          feeUnknown: t.fee === null,
        },
      ];
    });
  });
}
