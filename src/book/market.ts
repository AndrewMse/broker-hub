import type { Prices, Quote, StockFacts } from '../prices/types.ts';
import { monthCovers } from './splits.ts';
import type { BookAccount } from './types.ts';

/** Everything asked of Yahoo for one answer. What can't be had is simply not there. */
export interface Market {
  quotes: Map<string, Quote>;
  /** What one unit of a currency is worth in the currency asked for */
  rates: Map<string, number>;
  /** Only for what needs a year of prices: typed-in stocks, stocks under options, and numbers older than the month that comes with a price */
  facts: Map<string, StockFacts>;
  /** Something failed that may work next time */
  unreached: boolean;
}

export async function loadMarket(accounts: BookAccount[], base: string, prices: Prices, alsoCurrencies: string[] = []): Promise<Market> {
  const holdings = accounts.flatMap((a) => a.holdings);
  const held = accounts.flatMap((a) => a.holdings.flatMap((h) => (h.code ? [{ account: a, code: h.code, option: !!h.option }] : [])));
  const quoted = new Set(holdings.flatMap((h) => (h.code && !h.option ? [h.code] : [])));
  const detailed = new Set(held.filter((h) => h.account.source === 'typed' || h.option).map((h) => h.code));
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
  const older = new Set(held.filter((h) => !detailed.has(h.code) && market.quotes.has(h.code) && !monthCovers(h.account, market.quotes.get(h.code))).map((h) => h.code));
  await Promise.all([...older].map((code) => prices.facts(code).then(keep(market.facts, code))));
  return market;
}
