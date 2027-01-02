import { displayCurrencies } from '../api/types.ts';
import type { Prices } from '../prices/types.ts';
import { loadMarket, type Market } from './market.ts';
import { portfolioOf, valueAccounts } from './portfolio.ts';
import type { BookAccount } from './types.ts';

/** A price this old with nothing since is from a stock that stopped trading, not from the morning of a split. Longer than any weekend with holidays. */
const stoppedAfter = 6 * 86_400_000;

/** Something with a known amount can't be turned into the total's currency, may have split unnoticed, or its price is in the middle of a split. */
const partial = (accounts: BookAccount[], market: Market, now: Date) =>
  accounts.some((a) => a.cash.some((c) => c.amount !== 0 && !market.rates.has(c.currency))) ||
  valueAccounts(accounts, market).some(({ account, values }) =>
    values.some((v) => (v.value !== null && !market.rates.has(v.holding.currency)) || (v.unsettled && now.getTime() - Date.parse(v.quote!.at) < stoppedAfter) || (account.source === 'typed' && v.quote !== null && !market.facts.has(v.holding.code!))),
  );

/**
 * Today's total in each currency that can be chosen. Nothing is saved while a price, rate or split
 * couldn't be looked up: a holding left out, or valued at an older price, would show in the chart as
 * a change. The next run tries again. What never has a price is left out, as in the total.
 */
export async function todaysTotals(accounts: BookAccount[], prices: Prices, now: Date) {
  const totals: { currency: string; total: number }[] = [];
  if (!accounts.length) return totals;
  for (const currency of displayCurrencies) {
    const market = await loadMarket(accounts, currency, prices);
    const { totalBase } = portfolioOf(accounts, currency, market, now);
    if (totalBase === null || market.unreached || partial(accounts, market, now)) continue;
    totals.push({ currency, total: totalBase });
  }
  return totals;
}
