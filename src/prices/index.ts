import { createPrices } from './yahoo';

export type { Listing, Prices, Problem, Quote, Result, StockFacts, Story } from './types';

/** The app's one source of market prices. */
export const prices = createPrices({ fetch: (url, init) => fetch(url, init), now: () => Date.now() });
