import { displayCurrencies } from '../api/types.ts';
import type { Prices } from '../prices/types.ts';
import { loadMarket } from './market.ts';
import { portfolioOf } from './portfolio.ts';
import type { BookAccount } from './types.ts';

/**
 * Today's total in each currency that can be chosen. A total that is only lower because Yahoo
 * couldn't be reached isn't saved: it would show as a fall in the chart.
 */
export async function todaysTotals(accounts: BookAccount[], prices: Prices, now: Date) {
  const totals: { currency: string; total: number }[] = [];
  if (!accounts.length) return totals;
  for (const currency of displayCurrencies) {
    const market = await loadMarket(accounts, currency, prices);
    const p = portfolioOf(accounts, currency, market, now);
    if (p.totalBase === null || (market.unreached && p.leftOut + p.cashLeftOut > 0)) continue;
    totals.push({ currency, total: p.totalBase });
  }
  return totals;
}
