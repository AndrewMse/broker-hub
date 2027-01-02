import type { Prices, Quote, StockFacts } from '../prices/types.ts';
import type { BookAccount } from './types.ts';

/** Everything asked of Yahoo for one answer. What can't be had is simply not there. */
export interface Market {
  quotes: Map<string, Quote>;
  /** What one unit of a currency is worth in the currency asked for */
  rates: Map<string, number>;
  /** For every stock held or under an option: a split can hide behind an ordinary looking price */
  facts: Map<string, StockFacts>;
  /** Something failed that may work next time */
  unreached: boolean;
}

export async function loadMarket(accounts: BookAccount[], base: string, prices: Prices, alsoCurrencies: string[] = []): Promise<Market> {
  const holdings = accounts.flatMap((a) => a.holdings);
  const quoted = new Set(holdings.flatMap((h) => (h.code && !h.option ? [h.code] : [])));
  const detailed = new Set(holdings.flatMap((h) => (h.code ? [h.code] : [])));
  // An amount of 0 needs no rate
  const currencies = new Set([...holdings.map((h) => h.currency), ...accounts.flatMap((a) => a.cash.flatMap((c) => (c.amount ? [c.currency] : []))), ...alsoCurrencies]);

  const market: Market = { quotes: new Map(), rates: new Map([[base, 1]]), facts: new Map(), unreached: false };
  const keep = <T>(map: Map<string, T>, key: string) => (result: { ok: true; value: T } | { ok: false; problem: string }) => {
    if (result.ok) map.set(key, result.value);
    else if (result.problem !== 'notFound') market.unreached = true;
  };
  await Promise.all([
    ...[...quoted].map((code) => prices.quote(code).then(keep(market.quotes, code))),
    ...[...detailed].map((code) => prices.facts(code).then(keep(market.facts, code))),
    ...[...currencies]
      .filter((c) => c !== base)
      .map((c) =>
        prices.rate(c, base).then((result) => {
          if (result.ok) market.rates.set(c, result.value.rate);
          else if (result.problem !== 'notFound') market.unreached = true;
        }),
      ),
  ]);
  return market;
}
