import type { Api } from '@/api/contract';
import { NotAvailableError } from '@/api/errors';
import { brokerInfo } from '@/brokers/info';
import { prices } from '@/prices';
import { seriesOf } from '../history';
import { loadMarket } from '../market';
import { brokerAccountsOf, portfolioOf } from '../portfolio';
import { localDay } from '../sql-book';
import type { Book } from '../types';

/** Job B: real answers for portfolio, brokers and the portfolio chart. The rest comes later. */
export const portfolioAnswers = (book: Book): Partial<Api> => ({
  async portfolio(currency) {
    const accounts = await book.accounts();
    return portfolioOf(accounts, currency, await loadMarket(accounts, currency, prices), new Date());
  },
  async brokers(currency) {
    const accounts = await book.accounts();
    const own = accounts.map((a) => brokerInfo[a.broker].accountCurrency);
    return brokerAccountsOf(accounts, currency, await loadMarket(accounts, currency, prices, own), new Date());
  },
  async history(key, range, currency) {
    if (key !== 'portfolio') throw new NotAvailableError();
    return seriesOf((await book.everything()).totals, range, currency, localDay(new Date()));
  },
});
