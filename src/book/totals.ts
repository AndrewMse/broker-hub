import { displayCurrencies } from '../api/types.ts';
import type { Prices } from '../prices/types.ts';
import { loadMarket } from './market.ts';
import { portfolioOf } from './portfolio.ts';
import type { BookAccount } from './types.ts';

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
    if (totalBase === null || market.unreached) continue;
    totals.push({ currency, total: totalBase });
  }
  return totals;
}
