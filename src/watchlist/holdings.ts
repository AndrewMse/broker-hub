import type { Market } from '../book/market.ts';
import type { BookAccount } from '../book/types.ts';
import { valueOf } from '../book/value.ts';
import type { StockFacts } from '../prices/types.ts';

export function holdingsFor(accounts: BookAccount[], code: string, facts?: StockFacts) {
  const isins = new Set(accounts.flatMap((account) => account.holdings.flatMap((holding) =>
    !holding.option && holding.code?.toUpperCase() === code && holding.isin ? [holding.isin] : [],
  )));
  const sameCompany = isins.size === 1 ? [...isins][0] : null;

  return accounts.flatMap((account) => {
    const holdings = account.holdings.filter((holding) => holding.qty !== 0 &&
      (holding.code?.toUpperCase() === code || (sameCompany !== null && holding.isin === sameCompany)));
    if (!holdings.length) return [];

    const market: Market = { quotes: new Map(), facts: new Map(), rates: new Map(), unreached: false };
    if (facts) {
      for (const holding of holdings) {
        if (holding.code?.toUpperCase() !== code) continue;
        market.quotes.set(holding.code, facts);
        market.facts.set(holding.code, facts);
      }
    }
    return [{ account, values: holdings.map((holding) => valueOf(account, holding, market)) }];
  });
}
