import type { Api } from '@/api/contract';
import { optionBook } from '../../income/events';
import { incomeOf } from '../../income/income';
import { pacedPrices } from '../../income/paced';
import { wheelsOf } from '../../income/wheel';
import { tax } from '@/tax/app';
import { loadMarket } from '../market';
import type { Book } from '../types';

export const incomeAnswers = (book: Book): Partial<Api> => ({
  async premiumIncome(currency) {
    const [accounts, trades, { answers }] = await Promise.all([book.accounts(), book.trades(), tax.inputs()]);
    const now = new Date();
    const options = optionBook(accounts, trades, now, answers);
    const market = await loadMarket([], currency, pacedPrices, [...new Set(options.stocks.map((s) => s.currency))]);
    return incomeOf(options, currency, market.rates, now);
  },
  async wheels() {
    const [accounts, trades, { answers }] = await Promise.all([book.accounts(), book.trades(), tax.inputs()]);
    return wheelsOf(optionBook(accounts, trades, new Date(), answers));
  },
});
