import { prices } from '@/prices';
import type { Prices } from '@/prices/types';
import { askYahoo } from '@/watchlist/requests';

/** The price source with Yahoo requests spaced out, for the screens that ask for many at once. */
export const pacedPrices: Prices = {
  ...prices,
  quote: (code) => askYahoo(() => prices.quote(code)),
  facts: (code) => askYahoo(() => prices.facts(code)),
  rate: (from, to) => askYahoo(() => prices.rate(from, to)),
};
