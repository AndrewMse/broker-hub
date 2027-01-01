import type { Currency } from '../api/types.ts';
import type { Market } from '../book/market.ts';
import { splitsAfter } from '../book/splits.ts';
import type { BookAccount, BookHolding } from '../book/types.ts';
import { convert, valueOf } from '../book/value.ts';
import type { Result, StockFacts } from '../prices/types.ts';

/**
 * What the shares held now would pay in 12 months if the last 12 months' payments came again, before
 * tax, in the display currency. Pure.
 */

export type Why = 'none' | 'noHistory' | 'failed' | 'noCode' | 'currency' | 'rate' | 'notShares';

export interface Payer {
  code: string;
  name: string;
  /** Held now, after any split */
  shares: number;
  /** A year's payments for one share, in the stock's currency */
  perShare: number;
  currency: string;
  amount: number;
  /** What these shares are worth today, null when not known */
  value: number | null;
}

export interface Expected {
  /** Largest first */
  payers: Payer[];
  /** Null when no stock can be estimated */
  total: number | null;
  /** The payments as a fraction of the value, over the stocks where both are known */
  against: { fraction: number; amount: number; value: number; stocks: number } | null;
  leftOut: { name: string; why: Why }[];
  /** Names held as CFDs or sold short, which are never counted */
  cfds: string[];
  shorts: string[];
  /** Whether any share or fund is held at all */
  holds: boolean;
}

const sharesNow = (account: BookAccount, h: BookHolding, facts: Map<string, StockFacts>) => {
  // A broker's count from before a split is as old as its date. Typed-in ones wait for the owner's answer.
  const splits =
    account.source === 'typed'
      ? splitsAfter(account, h, facts)
      : (facts.get(h.code!)?.splits ?? []).filter((s) => s.date > account.asOf.slice(0, 10) && s.ratio > 0);
  return splits.reduce((qty, s) => qty * s.ratio, h.qty);
};

export function expectedOf(
  accounts: BookAccount[],
  found: ReadonlyMap<string, Result<StockFacts>>,
  market: Market,
  currency: Currency,
): Expected {
  const facts = new Map(market.facts);
  for (const [code, result] of found) if (result.ok) facts.set(code, result.value);
  const priced = { ...market, facts };

  const payers = new Map<string, Payer>();
  const leftOut = new Map<string, Expected['leftOut'][number]>();
  const cfds = new Set<string>();
  const shorts = new Set<string>();
  let holds = false;
  for (const account of accounts) {
    for (const h of account.holdings) {
      if (h.form === 'option' || h.form === 'crypto' || h.qty === 0) continue;
      if (h.form === 'cfd' || h.moneyIn !== null) {
        cfds.add(h.name);
        continue;
      }
      if (h.qty < 0) {
        shorts.add(h.name);
        continue;
      }
      holds = true;
      const skip = (why: Why) => leftOut.set(`${h.code ?? h.name}|${why}`, { name: h.name, why });
      if (h.form !== 'share' && h.form !== 'etf') {
        skip('notShares');
        continue;
      }
      if (!h.code) {
        skip('noCode');
        continue;
      }
      const result = found.get(h.code);
      if (!result?.ok) {
        skip(result?.problem === 'notFound' ? 'noHistory' : 'failed');
        continue;
      }
      const { listing, dividendYear } = result.value;
      if (listing.currency !== h.currency) {
        skip('currency');
        continue;
      }
      if (dividendYear === null || !(dividendYear > 0)) {
        skip('none');
        continue;
      }
      const shares = sharesNow(account, h, facts);
      const amount = convert(shares * dividendYear, h.currency, market);
      if (amount === null) {
        skip('rate');
        continue;
      }
      const value = convert(valueOf(account, h, priced).value, h.currency, market);
      const before = payers.get(h.code);
      payers.set(h.code, {
        code: h.code,
        name: before?.name ?? h.name,
        shares: (before?.shares ?? 0) + shares,
        perShare: dividendYear,
        currency: h.currency,
        amount: (before?.amount ?? 0) + amount,
        value: value === null || before?.value === null ? null : (before?.value ?? 0) + value,
      });
    }
  }
  const list = [...payers.values()].sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name));
  const both = list.filter((p) => p.value !== null && p.value > 0);
  const amount = both.reduce((s, p) => s + p.amount, 0);
  const value = both.reduce((s, p) => s + p.value!, 0);
  return {
    payers: list,
    total: list.length ? list.reduce((s, p) => s + p.amount, 0) : null,
    against: both.length ? { fraction: amount / value, amount, value, stocks: both.length } : null,
    leftOut: [...leftOut.values()],
    cfds: [...cfds],
    shorts: [...shorts],
    holds,
  };
}
