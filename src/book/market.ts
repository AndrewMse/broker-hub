import type { Prices, Quote, StockFacts } from '../prices/types.ts';
import type { BookAccount } from './types.ts';
import { jumped } from './value.ts';

/** Everything asked of Yahoo for one answer. What can't be had is simply not there. */
export interface Market {
  quotes: Map<string, Quote>;
  /** What one unit of a currency is worth in the currency asked for */
  rates: Map<string, number>;
  /** Only for what needs them: typed-in stocks (splits) and stocks under options */
  facts: Map<string, StockFacts>;
  /** Something failed that may work next time */
  unreached: boolean;
}

export async function loadMarket(accounts: BookAccount[], base: string, prices: Prices, alsoCurrencies: string[] = []): Promise<Market> {
  const holdings = accounts.flatMap((a) => a.holdings.map((h) => ({ h, typed: a.source === 'typed' })));
  const quoted = new Set(holdings.flatMap(({ h }) => (h.code && !h.option ? [h.code] : [])));
  const detailed = new Set(holdings.flatMap(({ h, typed }) => (h.code && (typed || h.option) ? [h.code] : [])));
  const currencies = new Set([...holdings.map(({ h }) => h.currency), ...accounts.flatMap((a) => a.cash.map((c) => c.currency)), ...alsoCurrencies]);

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
  // A connected broker's numbers are usually a day old, so a split since then shows as a jump
  const jumps = new Set(holdings.flatMap(({ h, typed }) => {
    const quote = h.code && !h.option ? market.quotes.get(h.code) : undefined;
    return !typed && quote && h.stated && !detailed.has(h.code!) && jumped(quote.price, h.stated.price) ? [h.code!] : [];
  }));
  await Promise.all([...jumps].map((code) => prices.facts(code).then(keep(market.facts, code))));
  return market;
}
