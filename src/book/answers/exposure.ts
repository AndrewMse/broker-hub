import type { Api } from '@/api/contract';
import { prices } from '@/prices';
import { askYahoo } from '@/watchlist/requests';
import { sectorLookup } from '@/watchlist/sectors';
import { exposureOf } from '../exposure';
import { loadMarket } from '../market';
import type { Book } from '../types';

const sectorFor = sectorLookup((code) => askYahoo(() => prices.search(code)), Date.now);
export const exposureAnswers = (book: Book): Partial<Api> => ({
  async exposure(currency) {
    const accounts = await book.accounts();
    const market = await loadMarket(accounts, currency, prices);
    const codes = new Set(accounts.flatMap((account) => account.holdings.flatMap((holding) => {
      if (!holding.code || (holding.form !== 'share' && holding.form !== 'cfd')) return [];
      const type = market.quotes.get(holding.code)?.listing.type;
      // A CFD can be on anything
      return type === 'stock' || (!type && holding.form === 'share') ? [holding.code] : [];
    })));
    const sectors = new Map<string, string>();
    await Promise.all([...codes].map(async (code) => {
      const sector = await sectorFor(code);
      if (sector) sectors.set(code, sector);
    }));
    return exposureOf(accounts, currency, market, new Date(), sectors);
  },
});
