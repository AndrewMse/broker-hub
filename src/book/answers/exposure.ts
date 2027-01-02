import type { Api } from '@/api/contract';
import { prices } from '@/prices';
import { exposureOf } from '../exposure';
import { loadMarket } from '../market';
import type { Book } from '../types';

/** Job B: real answers for exposure. */
export const exposureAnswers = (book: Book): Partial<Api> => ({
  async exposure(currency) {
    const accounts = await book.accounts();
    return exposureOf(accounts, currency, await loadMarket(accounts, currency, prices), new Date());
  },
});
